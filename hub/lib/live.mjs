// What is running now in every listed project: agents the trackers saw start, runs of this hub or of another one, and cards
// claimed from a terminal. Reads files only, so a project nobody opened, or one tracked by another hub process, counts too.
// Only checked fields leave here: no path but the file of a tool, relative to its project; no session id, no text of an event.
// The short texts of an agent (what it was asked, how it ended) are cleaned again and leave here for 30 days at most.
// Zero dependencies — Node.js v24 native ESM.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { findUnmetDependencies } from './state-machine.mjs';
import { TASK_ID_RE, createStore } from './store.mjs';
import { AGENT_RE, AGENT_TTL_MS, QUIET_MS, cleanAgentTexts, isTextFresh } from './tracker.mjs';

export { QUIET_MS };
const CLOCK_SLACK_MS = 60_000; // a date further ahead than this is not believed
const MAX_AGENTS = 200;
const MAX_CARDS = 5; // the same as the tracker keeps for an agent
const FINISHED_MS = 24 * 3600_000;
const MAX_FINISHED = 50;
const FINISH_STATUSES = new Set(['DONE', 'DONE_WITH_CONCERNS', 'NEEDS_HELP', 'BLOCKED']);
const SIGNAL_SOURCES = new Set(['files', 'git', 'gate']); // an agent event on a card may be of another agent
const ID_RE = /^[\w.:-]{1,120}$/;

const agentName = (v) => (typeof v === 'string' && AGENT_RE.test(v) ? `@${v.replace(/^@/, '')}` : null);
/** A date in ms; 0 when it is missing, invalid or in the future. */
const pastTime = (v, now) => {
  const at = Date.parse(v);
  return at <= now + CLOCK_SLACK_MS ? at : 0;
};
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** What the tracker saved: agents that started and did not finish, and the short texts. A missing file means none; an unreadable one throws. */
function trackerState(root) {
  let text;
  try {
    text = readFileSync(join(root, '.specs', 'logs', 'hub', 'tracker-state.json'), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { agents: [], texts: new Map() };
    throw err;
  }
  const saved = JSON.parse(text);
  const agents = Object.entries(isObject(saved?.agents) ? saved.agents : {})
    .filter(([, a]) => isObject(a))
    .slice(-MAX_AGENTS) // the newest are the last ones written
    .map(([key, a]) => ({ key, agent: a.agent, taskIds: Array.isArray(a.taskIds) ? [...new Set(a.taskIds)].slice(0, MAX_CARDS) : [], startedAt: a.startedAt, resumedAt: a.resumedAt }));
  return { agents, texts: new Map(Object.entries(isObject(saved?.texts) ? saved.texts : {}).filter(([, t]) => isObject(t))) };
}

/** What an agent was asked. `titleSure` is false when two alike were sent at once and it may be the text of the other. */
function askedOf(saved, now) {
  const { title = null, goal = null } = saved && isTextFresh(saved.at, now) ? cleanAgentTexts(saved) : {};
  return { title, goal, titleSure: title || goal ? saved.sure === true : null };
}

/** Agents of the last 24 h that ended and left a text; the newest first. */
function finishedIn({ id, name }, { agents, texts }, now) {
  const running = new Set(agents.map((a) => a.key));
  return [...texts].flatMap(([key, saved], i) => {
    const agent = agentName(saved.agent);
    const ended = pastTime(saved.endedAt, now);
    if (!agent || !ended || running.has(key) || now - ended >= FINISHED_MS || !isTextFresh(saved.at, now)) return [];
    const { summary = null, userDecision = null } = cleanAgentTexts(saved);
    const entry = {
      id: `agent:${ID_RE.test(key) ? key : `done-${i}`}`, project: { id, name }, agent, endedAt: new Date(ended).toISOString(),
      status: FINISH_STATUSES.has(saved.status) ? saved.status : 'UNKNOWN', ...askedOf(saved, now), summary, userDecision,
    };
    return [{ key: ID_RE.test(key) ? entry.id : `${id}|${entry.id}`, entry }];
  });
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/** Cards claimed with no run of this hub behind them: from a terminal, or by a run of another hub that is still alive. */
function otherClaims(store, runs, now) {
  if (!existsSync(store.locksDir)) return [];
  return readdirSync(store.locksDir)
    .filter((f) => f.endsWith('.lock') && TASK_ID_RE.test(f.slice(0, -5)))
    .map((f) => ({ taskId: f.slice(0, -5), lock: store.getLock(f.slice(0, -5)) }))
    .filter(({ lock }) => isObject(lock) && (!lock.runId || (!runs.some((r) => r.runId === lock.runId) && isAlive(lock.pid))) && !(lock.ttlMs > 0 && now - Date.parse(lock.acquiredAt) > lock.ttlMs))
    .map(({ taskId, lock }) => ({ agent: lock.agent, taskIds: [taskId], startedAt: lock.acquiredAt, alive: Boolean(lock.runId) }));
}

/** Card id -> when the hub last saw its work change. */
function lastSignals(root, now) {
  const byId = new Map(); // a later line with the same id replaces the earlier one
  let text = '';
  try {
    text = readFileSync(join(root, '.specs', 'logs', 'hub', 'events.jsonl'), 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err; // no events yet
  }
  for (const line of text.split('\n')) {
    try {
      const e = JSON.parse(line);
      if (e?.id) byId.set(e.id, e);
    } catch {
      // a torn line never hides the others
    }
  }
  const signals = new Map();
  for (const e of byId.values()) {
    const at = Date.parse(e.ts);
    if (e.taskId && !e.undoneAt && SIGNAL_SOURCES.has(e.source) && at <= now + CLOCK_SLACK_MS && at > (signals.get(e.taskId) ?? 0)) signals.set(e.taskId, at);
  }
  return signals;
}

/** Reads each card once, however many agents and cards name it. */
function once(read) {
  const seen = new Map();
  return (id) => {
    if (!seen.has(id)) seen.set(id, read(id));
    return seen.get(id);
  };
}

function waitingFor(task, getTask) {
  if (task.status === 'BLOCKED') return { who: task.meta.blockedNeedsUser ? 'user' : 'other', reason: task.blockedReason || null, cards: [] };
  const known = task.meta.dependsOn.filter((id) => TASK_ID_RE.test(id)).map(getTask);
  const cards = findUnmetDependencies(task, known).map((d) => ({ id: d.taskId, title: d.title, status: d.status }));
  return cards.length ? { who: 'card', reason: null, cards } : null;
}

function describeCard(id, getTask) {
  const task = typeof id === 'string' && TASK_ID_RE.test(id) ? getTask(id) : null;
  if (!task) return null;
  const open = task.acceptanceCriteria.filter((a) => !a.done);
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    acDone: task.acceptanceCriteria.length - open.length,
    acTotal: task.acceptanceCriteria.length,
    missing: open.map((a) => a.text),
    waitingFor: waitingFor(task, getTask),
  };
}

/** Entries as { key, entry }: the id of an agent is its own everywhere, any other id only inside its project. */
function runningIn({ id, name, path, runs = [], ownBoard = true }, { agents, texts }, now, activity) {
  const store = createStore(path);
  const getTask = once((taskId) => store.getTask(taskId));
  const cardOf = once((taskId) => describeCard(taskId, getTask));
  const claims = (ownBoard ? otherClaims(store, runs, now) : [])
    .filter((c) => !agents.some((a) => agentName(a.agent) === agentName(c.agent) && a.taskIds.includes(c.taskIds[0])));
  const found = [
    ...runs.filter((r) => r.status === 'running').map((r) => ({ id: `run:${r.runId}`, runId: r.runId, agent: r.agent, taskIds: [r.taskId], startedAt: r.startedAt })),
    ...agents.map((a, i) => ({ ...a, id: `agent:${ID_RE.test(a.key) ? a.key : i}`, everywhere: ID_RE.test(a.key), asked: texts.get(a.key) })),
    ...claims.map((c) => ({ ...c, id: `claim:${c.taskIds[0]}` })),
  ];
  if (!found.length) return [];
  const signals = lastSignals(path, now);
  // Empty after a restart, and in a project without the hook: card changes are then the only sign there is.
  const toolsReported = Boolean(activity?.reporting?.has(id));
  return found.flatMap((f) => {
    const agent = agentName(f.agent);
    const started = Date.parse(f.startedAt);
    if (!agent || !Number.isFinite(started) || started > now + CLOCK_SLACK_MS) return [];
    const used = activity?.agents.get(f.id) ?? null;
    // The process of a run is a child of this hub, or was just found alive.
    const resumed = Math.max(pastTime(f.resumedAt, now), pastTime(activity?.resumed?.get(f.id), now));
    const seen = Math.max(started, resumed, used ? Date.parse(used.at) : 0);
    // Where tool use is reported, only it says an agent is alive: others change the same card.
    const others = used || (toolsReported && f.id.startsWith('agent:')) ? [] : f.taskIds.map((t) => signals.get(t) ?? 0);
    const last = f.runId || f.alive ? now : Math.max(seen, ...others);
    // Counted from its own last sign, not its start: an agent cut by a usage limit can be sent back to work days later.
    if (!f.runId && now - seen >= AGENT_TTL_MS) return []; // its end was never reported (the board counts from the start)
    const entry = {
      id: f.id,
      project: { id, name },
      agent,
      ...askedOf(f.asked, now),
      origin: f.runId ? 'hub' : 'terminal', // the hub can only stop what it started
      runId: f.runId ?? null,
      startedAt: new Date(started).toISOString(),
      resumedAt: resumed ? new Date(resumed).toISOString() : null,
      lastSignalAt: new Date(last).toISOString(),
      state: now - last >= QUIET_MS ? 'no_signal' : 'working',
      activity: used,
      cards: f.taskIds.map(cardOf).filter(Boolean),
    };
    return [{ key: f.everywhere ? f.id : `${id}|${f.id}`, entry }];
  });
}

/** Tool use of the sessions and the latest of everyone, only of listed projects. */
function toolUse(projects, activity, now) {
  const names = new Map(projects.map((p) => [p.id, { id: p.id, name: p.name }]));
  const listed = (entries = []) => entries.filter((e) => names.has(e.projectId));
  return {
    sessions: listed(activity?.sessions)
      .filter((s) => now - Date.parse(s.activity.at) < AGENT_TTL_MS)
      .map((s) => ({ id: s.id, project: names.get(s.projectId), state: now - Date.parse(s.activity.at) >= QUIET_MS ? 'no_signal' : 'working', resumedAt: s.resumedAt ?? null, activity: s.activity })),
    recent: listed(activity?.recent).map((r) => ({ id: r.id, project: names.get(r.projectId), agent: r.agent, ...r.activity })),
  };
}

/**
 * @param {{ projects: { id: string, name: string, path: string, runs?: object[], ownBoard?: boolean }[], activity?: object, now?: number }} options
 *   `ownBoard: false` for a linked worktree, whose cards and events are those of its main checkout.
 *   `busy`: ids of the projects with somebody running, before an agent on two of them is told once.
 */
export function listLive({ projects, activity = null, now = Date.now() }) {
  const running = [];
  const finished = [];
  const unreadable = [];
  for (const p of projects) {
    try {
      const saved = p.ownBoard === false ? { agents: [], texts: new Map() } : trackerState(p.path);
      running.push(...runningIn(p, saved, now, activity));
      finished.push(...finishedIn(p, saved, now));
    } catch {
      unreadable.push({ id: p.id, name: p.name }); // said, never taken for "nobody working"
    }
  }
  // One agent can be on the books of two projects (the session's and the one of its card): the card wins.
  const one = new Map();
  for (const { key, entry } of running) {
    const kept = one.get(key);
    if (!kept || (!kept.cards.length && entry.cards.length)) one.set(key, entry);
  }
  const unique = [...one.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const ended = new Map(finished.filter(({ key }) => !one.has(key)).map(({ key, entry }) => [key, entry]));
  return {
    running: unique,
    finished: [...ended.values()].sort((a, b) => b.endedAt.localeCompare(a.endedAt)).slice(0, MAX_FINISHED),
    unreadable,
    busy: [...new Set(running.map(({ entry }) => entry.project.id))],
    ...toolUse(projects, activity, now),
  };
}

/**
 * Is each project being watched? One with somebody running and no tracker in this hub is `not_watched`; any other without a tracker is left out.
 * @param {{ projects: { id: string, name: string, tracker?: { health: string, since: string | null } | null }[], busy: string[] }} options
 */
export function trackingOf({ projects, busy: ids }) {
  const busy = new Set(ids);
  return projects
    .filter((p) => p.tracker || busy.has(p.id))
    .map((p) => ({ project: { id: p.id, name: p.name }, health: p.tracker?.health ?? 'not_watched', since: p.tracker?.since ?? null }));
}
