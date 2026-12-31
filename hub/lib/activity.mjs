// The latest tool each agent and each session used, plus a short list of the most recent ones. Of an agent also its last
// steps and the files it changed or read: only those the tools name, so a file changed by a terminal command is not there.
// Memory only and with fixed limits: it never reaches the event history and starts empty with the hub.
// Holds a tool name, a file path relative to the project and, of a terminal command, the short description of what it is
// for (never the command); nothing else of a tool call is accepted.
// Zero dependencies — Node.js v24 native ESM.

import { StoreError } from './store.mjs';
import { AGENT_RE, NOTE_CHARS, QUIET_MS, cleanAgentText, isTextFresh } from './tracker.mjs';

const MAX_ACTORS = 200;
const MAX_RECENT = 30;
const MAX_STEPS = 20;
const MAX_FILES = 40;
const MAX_ROOTS = 200;
const ROOT_TTL_MS = 10 * 60_000;
const NOTED_TOOLS = new Set(['Bash', 'PowerShell']);
const WRITING_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const READING_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'WebSearch', 'WebFetch']); // a command may change something
const CALLING_TOOLS = new Set(['Task', 'Agent']);
const TOOL_RE = /^[A-Za-z][\w.-]{0,119}$/;
const ID_RE = /^[\w.:-]{1,80}$/;

/** A path inside the project, with forward slashes; anything else is dropped. */
function insidePath(v) {
  if (typeof v !== 'string' || !v || v.length > 300 || /[\0-\x1f\x7f\\]/.test(v)) return null;
  return v.startsWith('/') || /^[A-Za-z]:/.test(v) || v.split('/').includes('..') ? null : v;
}

/** Steps and files of an agent after one more tool use, the newest first. A file it changed is not repeated among those it read. */
function trail(before, root, { tool, path, note, at }) {
  const files = before?.root === root ? before : null; // the same path in another worktree is another file
  let { filesWritten = [], filesRead = [] } = files ?? {};
  const first = (list) => [path, ...list.filter((f) => f !== path)].slice(0, MAX_FILES);
  if (path && WRITING_TOOLS.has(tool)) {
    filesWritten = first(filesWritten);
    filesRead = filesRead.filter((f) => f !== path);
  } else if (path && tool === 'Read' && !filesWritten.includes(path)) {
    filesRead = first(filesRead);
  }
  // Since its last step that was not a reading one or, when none was seen, since the first step seen.
  const lastOtherAt = READING_TOOLS.has(tool) ? before?.lastOtherAt ?? null : at;
  const firstSeenAt = before?.firstSeenAt ?? at;
  const readOnlySince = READING_TOOLS.has(tool) ? lastOtherAt ?? firstSeenAt : null;
  return { root, firstSeenAt, lastOtherAt, readOnlySince, steps: [{ tool, path, note, at }, ...(before?.steps ?? [])].slice(0, MAX_STEPS), filesWritten, filesRead };
}

export function createActivity({ now = Date.now } = {}) {
  const actors = new Map(); // least recently seen first
  const roots = new Map();
  let recent = []; // newest first
  let sessions = 0;
  const since = new Date(now()).toISOString(); // no step from before this is known
  const reporting = new Set(); // projects that ever reported a tool; the limits below never forget them

  return {
    /** Project id of a folder. Looking it up reads every listed project, too slow for each tool call, so it is remembered. */
    projectOf(root, lookup) {
      const known = roots.get(root);
      if (known && now() - known.at < ROOT_TTL_MS) return known.id;
      const id = lookup();
      roots.delete(root);
      roots.set(root, { id, at: now() });
      if (roots.size > MAX_ROOTS) roots.delete(roots.keys().next().value);
      return id;
    },

    record(input, projectId) {
      const isAgent = input?.agentId !== undefined; // only the main session comes without one
      const key = isAgent ? input.agentId : input?.session;
      if (typeof input?.tool !== 'string' || !TOOL_RE.test(input.tool) || typeof key !== 'string' || !ID_RE.test(key)) {
        throw new StoreError('INVALID_AGENT_EVENT', 'Uso de ferramenta inválido: informe tool e session ou agentId.', 400);
      }
      const mapKey = `${isAgent ? 'agent' : 'session'}:${key}`;
      // The page receives a number, never the session.
      const before = actors.get(mapKey);
      const id = isAgent ? mapKey : before?.id ?? `session:${(sessions += 1)}`;
      const agent = isAgent && typeof input.agent === 'string' && AGENT_RE.test(input.agent) ? `@${input.agent.replace(/^@/, '')}` : null;
      const at = new Date(now()).toISOString();
      const cameBack = before && Date.parse(at) - Date.parse(before.activity.at) >= QUIET_MS;
      const entry = { id, projectId, agent, resumedAt: cameBack ? at : before?.resumedAt ?? null, activity: { tool: input.tool, path: insidePath(input.path), note: NOTED_TOOLS.has(input.tool) ? cleanAgentText(input.note, NOTE_CHARS) || null : null, at } };
      if (projectId) reporting.add(projectId);
      actors.delete(mapKey);
      actors.set(mapKey, isAgent ? { ...entry, ...trail(before, typeof input.root === 'string' ? input.root : '', entry.activity) } : { ...entry, firstSeenAt: before?.firstSeenAt ?? at, agentsCalled: (before?.agentsCalled ?? 0) + (CALLING_TOOLS.has(input.tool) ? 1 : 0) });
      if (actors.size > MAX_ACTORS) actors.delete(actors.keys().next().value);
      recent = [entry, ...recent].slice(0, MAX_RECENT);
    },

    /** When this agent last used a tool; null when that was not seen. */
    lastToolAt: (agentId) => actors.get(`agent:${agentId}`)?.activity.at ?? null,

    snapshot() {
      for (const e of [...actors.values(), ...recent]) if (!isTextFresh(e.activity.at, now())) e.activity.note = null;
      for (const a of actors.values()) for (const step of a.steps ?? []) if (!isTextFresh(step.at, now())) step.note = null;
      const all = [...actors.values()].reverse();
      return {
        agents: new Map(all.filter((a) => a.id.startsWith('agent:')).map((a) => [a.id, a.activity])),
        resumed: new Map(all.filter((a) => a.id.startsWith('agent:') && a.resumedAt).map((a) => [a.id, a.resumedAt])),
        // `root` is only for telling whether two agents changed the same file; it never leaves the hub.
        trails: new Map(all.filter((a) => a.steps).map((a) => [a.id, { root: a.root, steps: a.steps, readOnlySince: a.readOnlySince, filesWritten: a.filesWritten, filesRead: a.filesRead }])),
        since,
        sessions: all.filter((a) => a.id.startsWith('session:')),
        recent,
        reporting: new Set(reporting),
      };
    },
  };
}
