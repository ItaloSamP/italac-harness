// What is running now in every listed project: agents the trackers saw start, runs of this hub or of another one, and cards
// claimed from a terminal. Reads files only, so a project nobody opened, or one tracked by another hub process, counts too.
// Only checked fields leave here: no path but the file of a tool, relative to its project; no session id, no text of an event.
// The short texts of an agent (what it was asked, how it ended) are cleaned again and leave here for 30 days at most.
// Zero dependencies — Node.js v24 native ESM.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { indexFamilies } from './families.mjs';
import { findUnmetDependencies } from './state-machine.mjs';
import { TASK_ID_RE, createStore } from './store.mjs';
import { AGENT_RE, AGENT_TTL_MS, QUIET_MS, REVIEWERS, cleanAgentText, cleanAgentTexts, isTextFresh, startsElsewhere } from './tracker.mjs';

export { QUIET_MS };
const CLOCK_SLACK_MS = 60_000; // a date further ahead than this is not believed
const MAX_AGENTS = 200;
const MAX_CARDS = 5; // the same as the tracker keeps for an agent
const FINISHED_MS = 24 * 3600_000;
const MAX_FINISHED = 100;
const PROBLEM_CHARS = 300;
const CARD_TEXT_CHARS = 1000;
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
const roleOf = (agent) => (REVIEWERS.has(agent) ? 'reviews' : 'builds');
const numberOf = (v) => (Number.isInteger(v) && v > 0 ? v : null);
/** What an agent did, as far as this hub saw since it opened. */
const trailOf = (activity, id) => {
  const { steps = [], readOnlySince = null, filesWritten = [], filesRead = [] } = activity?.trails?.get(id) ?? {};
  return { steps, readOnlySince, filesWritten, filesRead };
};

const NOTHING_SAVED = { agents: [], texts: new Map(), worktrees: [] };

/** What the tracker saved: agents that started and did not finish, and the short texts. A missing file means none; an unreadable one throws. */
function trackerState(root) {
  let text;
  try {
    text = readFileSync(join(root, '.specs', 'logs', 'hub', 'tracker-state.json'), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return NOTHING_SAVED;
    throw err;
  }
  const saved = JSON.parse(text);
  const agents = Object.entries(isObject(saved?.agents) ? saved.agents : {})
    .filter(([, a]) => isObject(a))
    .slice(-MAX_AGENTS) // the newest are the last ones written
    .map(([key, a]) => ({ key, agent: a.agent, taskIds: Array.isArray(a.taskIds) ? [...new Set(a.taskIds)].slice(0, MAX_CARDS) : [], startedAt: a.startedAt, resumedAt: a.resumedAt, number: a.number }));
  return { agents, texts: new Map(Object.entries(isObject(saved?.texts) ? saved.texts : {}).filter(([, t]) => isObject(t))), worktrees: Object.keys(isObject(saved?.worktrees) ? saved.worktrees : {}) };
}

/** What an agent was asked. `titleSure` is false when two alike were sent at once and it may be the text of the other. */
function askedOf(saved, now) {
  const { title = null, goal = null } = saved && isTextFresh(saved.at, now) ? cleanAgentTexts(saved) : {};
  return { title, goal, titleSure: title || goal ? saved.sure === true : null };
}

/** Paths an agent listed in its handoff, relative to the worktree they are in. Those outside the project, and those whose name looks private, are only counted. */
function listedFiles(roots, listed) {
  const files = [];
  let outside = 0;
  let hidden = 0;
  for (const f of Array.isArray(listed) ? listed : []) {
    if (typeof f !== 'string' || !f) continue;
    const [rel] = (startsElsewhere(f) ? [] : isAbsolute(f) ? roots.map((root) => relative(root, f)) : [f])
      .map((p) => p.replaceAll('\\', '/'))
      .filter((p) => p && !/^[A-Za-z]:|^\//.test(p) && !p.split('/').includes('..'))
      .sort((a, b) => a.length - b.length); // a worktree may be inside the project
    if (!rel) outside += 1;
    else if (cleanAgentText(rel, 300) !== rel) hidden += 1;
    else files.push(rel);
  }
  return { files: [...new Set(files)], outside, hidden };
}

/** How each agent ended, from its events: one for each card it had, all of the same moment. The last ending wins. */
function endingsIn(events) {
  const endings = new Map();
  for (const e of events) {
    if (e.type !== 'agent_finish' || !isObject(e.evidence)) continue;
    const key = e.evidence.agentId || `${e.evidence.agent}|${e.ts}`;
    const known = endings.get(key);
    if (known?.ts === e.ts) known.events.push(e);
    else if (!known || known.ts < e.ts) endings.set(key, { key, ts: e.ts, events: [e] });
  }
  return [...endings.values()];
}

/** Agents of the last 24 h that ended, with or without a text. */
function finishedIn({ id, name, path }, { agents, texts, worktrees }, { events, cardOf }, now, activity) {
  const roots = [path, ...worktrees];
  const running = new Set(agents.map((a) => a.key));
  const left = new Map(texts); // those whose event is gone still count
  const endings = endingsIn(events()).map(({ key, ts, events: [first, ...rest] }) => {
    // Without an id of its own, an agent has its text under another key.
    const textKey = first.evidence.agentId ? key : [...left].find(([, t]) => t.endedAt === ts && agentName(t.agent) === agentName(first.evidence.agent))?.[0];
    const saved = left.get(textKey) ?? null;
    left.delete(textKey);
    return { key: first.evidence.agentId || first.id, agent: first.evidence.agent, endedAt: ts, saved, evidence: first.evidence, all: [first, ...rest] };
  });
  const textOnly = [...left].map(([key, saved], i) => ({ key: ID_RE.test(key) ? key : `done-${i}`, own: key, agent: saved.agent, endedAt: saved.endedAt, saved, evidence: {}, all: [] }));
  return [...endings, ...textOnly].flatMap(({ key, own = key, agent: rawAgent, endedAt, saved, evidence, all }) => {
    const agent = agentName(rawAgent);
    const ended = pastTime(endedAt, now);
    if (!agent || !ended || running.has(own) || !ID_RE.test(key) || now - ended >= FINISHED_MS) return [];
    if (!all.length && !isTextFresh(saved.at, now)) return [];
    const { summary = null, userDecision = null } = saved && isTextFresh(saved.at, now) ? cleanAgentTexts(saved) : {};
    const status = evidence.status ?? saved?.status;
    const found = listedFiles(roots, evidence.filesFound);
    const missing = listedFiles(roots, evidence.filesMissing);
    const checks = all.map((e) => e.evidence.confirmed);
    const entry = {
      id: `agent:${key}`, project: { id, name }, agent, number: numberOf(evidence.number), role: roleOf(agent),
      startedAt: evidence.durationMs >= 0 && Number.isFinite(evidence.durationMs) ? new Date(ended - evidence.durationMs).toISOString() : null,
      endedAt: new Date(ended).toISOString(),
      status: FINISH_STATUSES.has(status) ? status : 'UNKNOWN', ...askedOf(saved, now), summary, userDecision,
      filesFound: found.files, filesMissing: missing.files, filesOutside: found.outside + missing.outside + (Array.isArray(evidence.filesOutside) ? evidence.filesOutside.length : 0),
      filesHidden: found.hidden + missing.hidden,
      needs: (Array.isArray(evidence.needs) ? evidence.needs : []).map(agentName).filter(Boolean),
      confirmed: checks.includes(true) || (checks.includes(false) ? false : null), // null: the hub had nothing to check
      ...trailOf(activity, `agent:${key}`),
      cards: [...new Set(all.map((e) => e.taskId))].map(cardOf).filter(Boolean),
    };
    return [{ key: own === key ? entry.id : `${id}|${entry.id}`, entry }];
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

const eventsRead = new Map(); // file -> what it held, kept until it changes: the page asks again every few seconds

/** The event history of a project. */
function readEvents(root) {
  const file = join(root, '.specs', 'logs', 'hub', 'events.jsonl');
  const byId = new Map(); // a later line with the same id replaces the earlier one
  let text = '';
  let version = null;
  try {
    const { mtimeMs, size } = statSync(file);
    version = `${mtimeMs}:${size}`;
    if (eventsRead.get(file)?.version === version) return eventsRead.get(file).events;
    text = readFileSync(file, 'utf8');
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
  const events = [...byId.values()];
  if (version) eventsRead.set(file, { version, events });
  return events;
}

/** Card id -> when the hub last saw its work change. */
function lastSignals(events, now) {
  const signals = new Map();
  for (const e of events) {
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

/** A text somebody wrote on a card, with machine paths and what looks private hidden. */
const cardText = (text) => cleanAgentText(text, CARD_TEXT_CHARS);

function waitingFor(task, getTask) {
  if (task.status === 'BLOCKED') return { who: task.meta.blockedNeedsUser ? 'user' : 'other', reason: cardText(task.blockedReason) || null, cards: [] };
  const known = task.meta.dependsOn.filter((id) => TASK_ID_RE.test(id)).map(getTask);
  const cards = findUnmetDependencies(task, known).map((d) => ({ id: d.taskId, title: cardText(d.title), status: d.status }));
  return cards.length ? { who: 'card', reason: null, cards } : null;
}

/** The card this one is a subtask of; null too when the link is bad, by the rules of the families. */
function mainOf(task, getTask) {
  const parentId = task.meta.parentTaskId;
  const parent = parentId && TASK_ID_RE.test(parentId) ? getTask(parentId) : null;
  return parent && indexFamilies([parent, task]).parentOf.has(task.id) ? { id: parent.id, title: cardText(parent.title) } : null;
}

/** Marked with an evidence is proven; marked without one is only what somebody said. */
const criterionState = (ac) => (!ac.done ? 'open' : String(ac.evidence || '').trim() ? 'proven' : 'claimed');

function describeCard(id, getTask) {
  const task = typeof id === 'string' && TASK_ID_RE.test(id) ? getTask(id) : null;
  if (!task) return null;
  const criteria = task.acceptanceCriteria.map((a) => ({ text: cardText(a.text), state: criterionState(a) }));
  const open = criteria.filter((c) => c.state === 'open');
  const problem = cleanAgentText(task.problem, PROBLEM_CHARS);
  return {
    id: task.id,
    title: cardText(task.title),
    status: task.status,
    main: mainOf(task, getTask),
    problem: problem && !/^TBD\b/i.test(problem) ? problem : null,
    criteria,
    acDone: criteria.length - open.length,
    acTotal: criteria.length,
    missing: open.map((c) => c.text),
    waitingFor: waitingFor(task, getTask),
  };
}

/** Entries as { key, entry }: the id of an agent is its own everywhere, any other id only inside its project. */
function runningIn({ id, name, runs = [], ownBoard = true }, { agents, texts }, { store, events, cardOf }, now, activity) {
  const claims = (ownBoard ? otherClaims(store, runs, now) : [])
    .filter((c) => !agents.some((a) => agentName(a.agent) === agentName(c.agent) && a.taskIds.includes(c.taskIds[0])));
  const found = [
    ...runs.filter((r) => r.status === 'running').map((r) => ({ id: `run:${r.runId}`, runId: r.runId, agent: r.agent, taskIds: [r.taskId], startedAt: r.startedAt })),
    ...agents.map((a, i) => ({ ...a, id: `agent:${ID_RE.test(a.key) ? a.key : i}`, everywhere: ID_RE.test(a.key), asked: texts.get(a.key) })),
    ...claims.map((c) => ({ ...c, id: `claim:${c.taskIds[0]}` })),
  ];
  if (!found.length) return [];
  const signals = lastSignals(events(), now);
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
      number: numberOf(f.number),
      role: roleOf(agent),
      ...askedOf(f.asked, now),
      origin: f.runId ? 'hub' : 'terminal', // the hub can only stop what it started
      runId: f.runId ?? null,
      startedAt: new Date(started).toISOString(),
      resumedAt: resumed ? new Date(resumed).toISOString() : null,
      lastSignalAt: new Date(last).toISOString(),
      state: now - last >= QUIET_MS ? 'no_signal' : 'working',
      activity: used,
      ...trailOf(activity, f.id),
      cards: f.taskIds.map(cardOf).filter(Boolean),
    };
    return [{ key: f.everywhere ? f.id : `${id}|${f.id}`, entry }];
  });
}

/** For each agent, the others now on the list that changed a file it changed too. Only reading is not a reason to warn. */
function sameFiles(running, activity) {
  const writers = new Map();
  const trails = running.map((r) => ({ r, trail: activity?.trails?.get(r.id) })).filter(({ trail }) => trail?.filesWritten.length);
  const keyOf = (trail, file) => `${trail.root}\0${file}`;
  for (const { r, trail } of trails) for (const f of trail.filesWritten) writers.set(keyOf(trail, f), [...(writers.get(keyOf(trail, f)) ?? []), r]);
  const shared = new Map();
  for (const { r, trail } of trails) {
    const others = new Map();
    for (const f of trail.filesWritten) {
      for (const o of writers.get(keyOf(trail, f))) if (o !== r) others.set(o.id, { id: o.id, agent: o.agent, number: o.number, files: [...(others.get(o.id)?.files ?? []), f] });
    }
    shared.set(r.id, [...others.values()]);
  }
  return running.map((r) => ({ ...r, sameFiles: shared.get(r.id) ?? [] }));
}

/** Tool use of the sessions and the latest of everyone, only of listed projects. */
function toolUse(projects, activity, now) {
  const names = new Map(projects.map((p) => [p.id, { id: p.id, name: p.name }]));
  const listed = (entries = []) => entries.filter((e) => names.has(e.projectId));
  return {
    sessions: listed(activity?.sessions)
      .filter((s) => now - Date.parse(s.activity.at) < AGENT_TTL_MS)
      .map((s) => ({ id: s.id, project: names.get(s.projectId), state: now - Date.parse(s.activity.at) >= QUIET_MS ? 'no_signal' : 'working', resumedAt: s.resumedAt ?? null, firstSeenAt: s.firstSeenAt ?? null, agentsCalled: s.agentsCalled ?? 0, activity: s.activity })),
    recent: listed(activity?.recent).map((r) => ({ id: r.id, project: names.get(r.projectId), agent: r.agent, ...r.activity })),
  };
}

/**
 * @param {{ projects: { id: string, name: string, path: string, runs?: object[], ownBoard?: boolean }[], activity?: object, now?: number }} options
 *   `ownBoard: false` for a linked worktree, whose cards and events are those of its main checkout.
 *   `finishedTotal`: how many ended, when more than the list holds. `stepsSince`: no step or file from before it is known.
 *   `busy`: ids of the projects with somebody running, before an agent on two of them is told once.
 */
export function listLive({ projects, activity = null, now = Date.now() }) {
  const running = [];
  const finished = [];
  const unreadable = [];
  for (const p of projects) {
    try {
      const saved = p.ownBoard === false ? NOTHING_SAVED : trackerState(p.path);
      const store = createStore(p.path);
      const getTask = once((taskId) => store.getTask(taskId));
      const read = {
        store,
        events: () => (p.ownBoard === false ? [] : readEvents(p.path)),
        cardOf: once((taskId) => describeCard(taskId, getTask)),
      };
      const found = [runningIn(p, saved, read, now, activity), finishedIn(p, saved, read, now, activity)]; // both or none
      running.push(...found[0]);
      finished.push(...found[1]);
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
    running: sameFiles(unique, activity),
    finishedTotal: ended.size,
    stepsSince: activity?.since ?? null,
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
