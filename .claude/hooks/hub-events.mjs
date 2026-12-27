#!/usr/bin/env node
// Tells the local Harness Hub when an agent is dispatched, starts and finishes, or when its dispatch fails or is denied.
// NOT enabled by default: it runs only when settings.json lists it (see .specs/docs/spec-hub-self-tracking.md).
//
// Sends only structured fields: event, agent name, agent id, dispatch id (the tool use id), a hash of the session
// id, the project folder, card ids found in the brief, and from the handoff block its STATUS, the paths under FILES
// and the agent names under NEEDS. Never sends free text: no brief, reply, evidence, error, denial reason, tool
// input or file contents.
// Localhost only, with the token the hub keeps in the user's home. Always exits 0 and prints nothing; hub down means one line in a local spool file.
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const TIMEOUT_MS = 300;
const MAX_SPOOL_BYTES = 512 * 1024;
const TAIL_BYTES = 256 * 1024;
const STATUSES = ['DONE_WITH_CONCERNS', 'NEEDS_HELP', 'BLOCKED', 'DONE'];

export function findTaskIds(text) {
  return [...new Set(String(text ?? '').match(/\btask-[a-z0-9][a-z0-9-]{2,110}/g) ?? [])].slice(0, 5);
}

/** Reads the "## Handoff" block; returns only the fields that are sent. */
export function parseHandoff(text) {
  const block = String(text ?? '').split(/^## Handoff[ \t]*$/m).pop();
  if (block === undefined || !/^STATUS:/m.test(block)) return { status: 'UNKNOWN', files: [], needs: [] };
  const field = (name) => (block.match(new RegExp(`^${name}:[ \\t]*([\\s\\S]*?)(?=^[A-Z][A-Z-]+:|$(?![\\s\\S]))`, 'm')) || [])[1]?.trim() ?? '';
  const status = STATUSES.find((s) => field('STATUS').startsWith(s)) ?? 'UNKNOWN';
  const files = field('FILES')
    .split(/[\n,;]+/)
    .map((f) => f.replace(/^[\s*-]+/, '').replace(/`/g, '').replace(/\s+\(.*$|\s+[—–-]\s.*$|\s+[+-]\d.*$/, '').trim())
    .filter((f) => f.length <= 300 && /^[\w@~()[\]{}+*.\\/:-]+$/.test(f) && /[./\\]/.test(f)); // a path, not a sentence or NAME=value
  const needs = [...block.matchAll(/^NEEDS:[^\n@]*(@[a-z][a-z-]+)/gm)].map((m) => m[1]);
  return { status, files: [...new Set(files)].slice(0, 50), needs: [...new Set(needs)].slice(0, 5) };
}

/** Last part of the agent transcript, for agents whose report is a tool call instead of a message. */
function handoffFromTranscript(path) {
  if (typeof path !== 'string' || !path.endsWith('.jsonl') || !existsSync(path)) return '';
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    for (const line of buffer.toString('utf8').split('\n').reverse()) {
      if (!line.includes('## Handoff')) continue;
      try {
        const content = JSON.parse(line)?.message?.content;
        for (const part of Array.isArray(content) ? content : []) {
          const text = part?.text ?? part?.input?.message;
          if (typeof text === 'string' && /^## Handoff/m.test(text)) return text;
        }
      } catch {
        // first line of the tail is usually cut
      }
    }
  } finally {
    closeSync(fd);
  }
  return '';
}

export function buildEvent(input, env = process.env) {
  const base = {
    session: createHash('sha256').update(String(input.session_id ?? '')).digest('hex').slice(0, 12),
    root: env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd(),
  };
  const agentName = (v) => (typeof v === 'string' && /^@?[a-z0-9][a-z0-9-]*$/.test(v) ? v : null);
  if (['PreToolUse', 'PostToolUseFailure', 'PermissionDenied'].includes(input.hook_event_name) && ['Task', 'Agent'].includes(input.tool_name)) {
    const agent = agentName(input.tool_input?.subagent_type);
    if (!agent) return null;
    const id = typeof input.tool_use_id === 'string' && /^[\w.:-]{1,80}$/.test(input.tool_use_id) ? input.tool_use_id : '';
    // A dispatch that will not start: only the id goes, never the error or the reason.
    if (input.hook_event_name !== 'PreToolUse') return id ? { ...base, event: 'dispatch_failed', agent, dispatchId: id } : null;
    return { ...base, event: 'dispatch', agent, ...(id && { dispatchId: id }), taskIds: findTaskIds(`${input.tool_input?.description ?? ''}\n${input.tool_input?.prompt ?? ''}`) };
  }
  if (input.hook_event_name === 'SubagentStart') {
    const agent = agentName(input.agent_type);
    return agent && { ...base, event: 'start', agent, agentId: String(input.agent_id ?? '').slice(0, 80) };
  }
  if (input.hook_event_name === 'SubagentStop') {
    const agent = agentName(input.agent_type);
    if (!agent) return null;
    let handoff = parseHandoff(input.last_assistant_message);
    if (handoff.status === 'UNKNOWN') handoff = parseHandoff(handoffFromTranscript(input.agent_transcript_path));
    return { ...base, event: 'finish', agent, agentId: String(input.agent_id ?? '').slice(0, 80), ...handoff };
  }
  return null;
}

/** Same path as in hub/lib/agent-token.mjs. */
function readToken() {
  try {
    const token = readFileSync(process.env.HARNESS_HUB_TOKEN_FILE || join(homedir(), '.harness-hub', 'agent-token'), 'utf8').trim();
    return /^[0-9a-f]{64}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

function send(event, port) {
  const token = readToken();
  if (!token) return false;
  return new Promise((done) => {
    const body = JSON.stringify(event);
    const req = request(
      { host: '127.0.0.1', port, path: '/api/agent-events', method: 'POST', timeout: TIMEOUT_MS, headers: { 'Content-Type': 'application/json', 'X-Hub-Token': token, 'Content-Length': Buffer.byteLength(body) } },
      (res) => {
        res.resume();
        // 4xx: the hub answered and refused (unknown project); keeping it would not help
        done(res.statusCode < 500 && res.statusCode !== 401);
      },
    );
    const timer = setTimeout(() => req.destroy(), TIMEOUT_MS);
    req.on('close', () => { clearTimeout(timer); done(false); });
    req.on('error', () => done(false));
    req.end(body);
  });
}

function spool(event) {
  // Only in projects that already keep cards; never create folders in someone else's repository.
  if (!existsSync(join(event.root, '.specs', 'tasks'))) return;
  const dir = join(event.root, '.specs', 'logs', 'hub');
  const file = join(dir, 'agent-spool.jsonl');
  // A repository could ship these as links to make the hook write somewhere else.
  const isLink = (p) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink();
  if ([join(event.root, '.specs'), join(event.root, '.specs', 'logs'), dir, file].some(isLink)) return;
  mkdirSync(dir, { recursive: true });
  if (existsSync(file) && statSync(file).size > MAX_SPOOL_BYTES) return;
  appendFileSync(file, `${JSON.stringify({ ...event, ts: new Date().toISOString() })}\n`, 'utf8');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const event = buildEvent(JSON.parse(readFileSync(0, 'utf8')));
    const port = Number(process.env.HARNESS_HUB_PORT) || 7331;
    if (event && !(await send(event, port))) spool(event);
  } catch {
    // a tracking problem must never reach the session
  }
  process.exit(0);
}
