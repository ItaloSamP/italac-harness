// What is running now, across every project the hub lists.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { loadAgentToken } from '../lib/agent-token.mjs';
import { createActivity } from '../lib/activity.mjs';
import { listLive, trackingOf } from '../lib/live.mjs';
import { createStore } from '../lib/store.mjs';
import { createServer } from '../server.mjs';
import { cleanups, project, tempDir, write } from './tracker-helpers.mjs';

const NOW = Date.parse('2026-12-26T12:00:00.000Z');
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const STATE = '.specs/logs/hub/tracker-state.json';
const EVENTS = '.specs/logs/hub/events.jsonl';

/** A project folder with a store, and a way to say which agents its tracker saw start. */
function folder(name) {
  const dir = join(tempDir(), name);
  write(dir, '.specs/tasks/.gitkeep', '');
  const store = createStore(dir);
  return {
    dir,
    store,
    entry: { id: name, name, path: dir },
    card: (title, extra = {}) => store.createTask({ title, files: [`src/${title}.js`], acceptanceCriteria: ['imprime 1', 'imprime 2'], assignee: '@developer', ...extra }),
    agents: (agents) => write(dir, STATE, JSON.stringify({ agents })),
  };
}
const live = (...projects) => listLive({ projects, now: NOW });

describe('listLive', () => {
  it('says project, agent, card, start and what is missing, newest first', () => {
    const a = folder('alfa');
    const b = folder('beta');
    const card = a.card('Um');
    a.store.toggleAc(card.id, 0, { done: true, evidence: 'ok' });
    a.agents({ a1: { agent: '@developer', session: 'secret-session', taskIds: [card.id], startedAt: ago(10) } });
    b.agents({ b1: { agent: '@explorer', session: 's', taskIds: [], startedAt: ago(5) } });
    const { running, unreadable } = live(a.entry, b.entry);
    assert.deepEqual(unreadable, []);
    assert.deepEqual(running.map((r) => [r.project.id, r.agent, r.startedAt]), [['beta', '@explorer', ago(5)], ['alfa', '@developer', ago(10)]]);
    assert.deepEqual(running[0].cards, []);
    assert.deepEqual(running[1], {
      id: 'agent:a1', project: { id: 'alfa', name: 'alfa' }, agent: '@developer', number: null, role: 'builds', title: null, goal: null, titleSure: null, origin: 'terminal', runId: null,
      startedAt: ago(10), resumedAt: null, lastSignalAt: ago(10), state: 'working', activity: null,
      steps: [], readOnlySince: null, filesWritten: [], filesRead: [], sameFiles: [],
      cards: [{ id: card.id, title: 'Um', status: 'PLANNING', main: null, problem: null, criteria: [{ text: 'imprime 1', state: 'proven' }, { text: 'imprime 2', state: 'open' }], acDone: 1, acTotal: 2, missing: ['imprime 2'], waitingFor: null }],
    });
  });

  it('an agent that went quiet is never shown as working, and one that never finished leaves the list', () => {
    const p = folder('alfa');
    const card = p.card('Um');
    const other = p.card('Dois');
    p.agents({
      active: { agent: '@developer', session: 's', taskIds: [card.id], startedAt: ago(120) },
      quiet: { agent: '@designer', session: 's', taskIds: [other.id], startedAt: ago(90) },
      lost: { agent: '@developer', session: 's', taskIds: [], startedAt: ago(361) },
    });
    const event = (extra) => JSON.stringify({ id: extra.ts, source: 'files', undoneAt: null, ...extra });
    write(p.dir, EVENTS, [
      event({ taskId: card.id, ts: ago(3) }),
      event({ taskId: other.id, ts: ago(40) }),
      event({ taskId: other.id, ts: ago(2), source: 'agent' }), // another agent starting is not a sign of this one
      event({ taskId: other.id, ts: ago(1), undoneAt: ago(1) }),
      '{torn',
    ].join('\n'));
    assert.deepEqual(live(p.entry).running.map((r) => [r.agent, r.state, r.lastSignalAt]), [
      ['@designer', 'no_signal', ago(40)],
      ['@developer', 'working', ago(3)],
    ]);
  });

  it('where tool use is reported, only it says an agent is alive: a resumed one returns, a stopped one is quiet', () => {
    const p = folder('alfa');
    const card = p.card('Um');
    const started = (agent, minutes) => ({ agent, session: 's', taskIds: [card.id], startedAt: ago(minutes) });
    p.agents({
      resumed: started('@designer', 2000), // cut by a usage limit, never reported its end, sent back to work
      stopped: started('@developer', 90),
      silent: started('@explorer', 60),
    });
    write(p.dir, EVENTS, JSON.stringify({ id: 'e', source: 'files', undoneAt: null, taskId: card.id, ts: ago(1) })); // someone else
    const used = (minutes) => ({ tool: 'Read', path: null, at: ago(minutes) });
    const agents = new Map([['agent:resumed', used(2)], ['agent:stopped', used(50)]]);
    const activity = { agents, sessions: [], recent: [], reporting: new Set(['alfa']) };
    const { running } = listLive({ projects: [p.entry], activity, now: NOW });
    assert.deepEqual(running.map((r) => [r.agent, r.state, r.lastSignalAt]), [
      ['@explorer', 'no_signal', ago(60)],
      ['@developer', 'no_signal', ago(50)],
      ['@designer', 'working', ago(2)],
    ]);
  });

  it('a busy second project never brings a stopped agent back, and the 6 h count from its last tool use', () => {
    const p = folder('alfa');
    const card = p.card('Um');
    let clock = NOW - 50 * 60_000;
    const activity = createActivity({ now: () => clock });
    activity.record({ tool: 'Read', agentId: 'stopped', agent: 'developer' }, 'alfa');
    clock = NOW - 361 * 60_000;
    activity.record({ tool: 'Read', agentId: 'gone', agent: 'designer' }, 'alfa');
    clock = NOW;
    for (let i = 0; i < 250; i += 1) activity.record({ tool: 'Read', agentId: `busy${i}`, agent: 'developer' }, 'beta');
    const started = (agent, minutes) => ({ agent, session: 's', taskIds: [card.id], startedAt: ago(minutes) });
    p.agents({ stopped: started('@developer', 90), gone: started('@designer', 400), silent: started('@explorer', 60) });
    write(p.dir, EVENTS, JSON.stringify({ id: 'e', source: 'files', undoneAt: null, taskId: card.id, ts: ago(1) }));
    const { running } = listLive({ projects: [p.entry], activity: activity.snapshot(), now: NOW });
    assert.deepEqual(running.map((r) => [r.agent, r.state]), [['@explorer', 'no_signal'], ['@developer', 'no_signal']]);
  });

  it('an agent whose last tool use is older than 6 h leaves the list', () => {
    const p = folder('alfa');
    const activity = createActivity({ now: () => NOW - 361 * 60_000 });
    activity.record({ tool: 'Read', agentId: 'gone', agent: 'designer' }, 'alfa');
    p.agents({ gone: { agent: '@designer', session: 's', taskIds: [], startedAt: ago(400) } });
    assert.deepEqual(listLive({ projects: [p.entry], activity: activity.snapshot(), now: NOW }).running, []);
  });

  it('says when an agent came back: the latest date seen, never an invalid or future one, and coming back is a sign of life', () => {
    const p = folder('alfa');
    const agent = (resumedAt, startedAt = ago(100)) => ({ agent: '@developer', session: 's', taskIds: [], startedAt, resumedAt });
    p.agents({
      tracker: agent(ago(10)), tool: agent(ago(50)), long: agent(ago(1), ago(2000)),
      future: agent(ago(-60)), bad: agent('C:/Users/x'), none: agent(undefined),
    });
    const activity = {
      agents: new Map([['agent:tool', { tool: 'Read', path: null, at: ago(2) }]]),
      resumed: new Map([['agent:tool', ago(5)], ['agent:tracker', ago(40)]]),
      sessions: [{ id: 'session:1', projectId: 'alfa', resumedAt: ago(3), activity: { tool: 'Bash', path: null, at: ago(1) } }],
      recent: [], reporting: new Set(['alfa']),
    };
    const { running, sessions } = listLive({ projects: [p.entry], activity, now: NOW });
    assert.deepEqual(Object.fromEntries(running.map((r) => [r.id.slice(6), [r.resumedAt, r.lastSignalAt, r.state]])), {
      tracker: [ago(10), ago(10), 'working'],
      tool: [ago(5), ago(2), 'working'],
      long: [ago(1), ago(1), 'working'],
      future: [null, ago(100), 'no_signal'],
      bad: [null, ago(100), 'no_signal'],
      none: [null, ago(100), 'no_signal'],
    });
    assert.equal(sessions[0].resumedAt, ago(3));
  });

  it('an agent on the books of two projects is listed once, with its card', () => {
    const a = folder('alfa');
    const b = folder('beta');
    const card = b.card('Um');
    a.agents({ x1: { agent: '@developer', session: 's', taskIds: [], startedAt: ago(5) } });
    b.agents({ x1: { agent: '@developer', session: 's', taskIds: [card.id], startedAt: ago(1) } });
    const out = live(a.entry, b.entry);
    assert.deepEqual(out.running.map((r) => [r.project.id, r.cards.length]), [['beta', 1]]);
    assert.deepEqual(out.busy.sort(), ['alfa', 'beta'], 'both still count as busy, so neither loses its tracking warning');
  });

  it('agents of two projects whose id is only a position are never taken for one', () => {
    const [a, b] = ['alfa', 'beta'].map((name) => {
      const p = folder(name);
      p.agents({ 's:@developer:x': { agent: '@developer', session: 's', taskIds: [], startedAt: ago(5) } });
      return p;
    });
    for (const p of [a, b]) write(p.dir, '.specs/hub/locks/task-um.lock', JSON.stringify({ taskId: 'task-um', agent: '@designer', acquiredAt: ago(1) }));
    const { running } = live(a.entry, b.entry);
    const of = (agent) => running.filter((r) => r.agent === agent).map((r) => r.project.id).sort();
    assert.deepEqual([of('@developer'), of('@designer')], [['alfa', 'beta'], ['alfa', 'beta']]);
  });

  it('tells what an agent was asked and how one ended, cleaned again, and nothing after 30 days', () => {
    const p = folder('alfa');
    const text = (extra) => ({ agent: '@developer', at: ago(10), sure: true, title: 'Capturar telas', goal: 'as telas existem', dispatchId: 'toolu_private', ...extra });
    write(p.dir, STATE, JSON.stringify({
      agents: { a1: { agent: '@developer', session: 's', taskIds: [], startedAt: ago(9) }, old: { agent: '@developer', session: 's', taskIds: [], startedAt: ago(8) } },
      texts: {
        a1: text({ sure: false }),
        old: text({ at: ago(30 * 24 * 60 + 1) }),
        e1: text({ endedAt: ago(2), status: 'BLOCKED', summary: 'parou em C:/Users/x/y.md', userDecision: 'Pode publicar?', extra: 'PRIVATE' }),
        e2: text({ endedAt: ago(24 * 60 + 1), at: ago(24 * 60 + 9), status: 'DONE' }),
        e3: 'torn',
      },
    }));
    const out = live(p.entry);
    assert.deepEqual(out.running.map((r) => [r.id, r.title, r.goal, r.titleSure]), [['agent:old', null, null, null], ['agent:a1', 'Capturar telas', 'as telas existem', false]]);
    assert.deepEqual(out.finished, [{
      id: 'agent:e1', project: { id: 'alfa', name: 'alfa' }, agent: '@developer', number: null, role: 'builds', startedAt: null, endedAt: ago(2), status: 'BLOCKED',
      title: 'Capturar telas', goal: 'as telas existem', titleSure: true, summary: 'parou em [REDACTED]', userDecision: 'Pode publicar?',
      filesFound: [], filesMissing: [], filesOutside: 0, filesHidden: 0, needs: [], confirmed: null, steps: [], readOnlySince: null, filesWritten: [], filesRead: [], cards: [],
    }]);
    assert.doesNotMatch(JSON.stringify(out), /PRIVATE|toolu_private|Users/);
  });

  it('everyone who ended is told, once and with all its cards, also without any text', () => {
    const p = folder('alfa');
    const [one, two] = [p.card('Um'), p.card('Dois')];
    const end = (id, agentId, minutes, taskId, evidence = {}, extra = {}) => JSON.stringify({
      id, ts: ago(minutes), source: 'agent', type: 'agent_finish', taskId, undoneAt: null,
      evidence: { agent: '@developer', agentId, status: 'DONE', filesFound: [], filesMissing: [], needs: [], durationMs: 60_000, ...evidence }, ...extra,
    });
    const files = { filesFound: [join(p.dir, 'src', 'Um.js'), join(p.dir, '..', 'fora.js'), 'src/a.js'], filesMissing: ['src/sumiu.js', '~/x', '../y'], filesOutside: ['C:/Users/x/z.md'] };
    write(p.dir, EVENTS, [
      end('ev-1', 'mute', 30, one.id, { status: 'BLOCKED' }), // before it came back
      end('ev-2', 'mute', 5, one.id, { number: 2, needs: ['@tech-lead', 'C:/Users/x'], ...files }),
      end('ev-3', 'mute', 5, two.id, { number: 2, confirmed: true, ...files }),
      end('ev-4', '', 6, null, { agent: '@code-reviewer' }),
      end('ev-5', 'old', 24 * 60 + 1, null),
      end('ev-6', 'back', 7, null),
      end('ev-7', 'noStart', 8, null, { durationMs: null, confirmed: false }),
    ].join('\n'));
    write(p.dir, STATE, JSON.stringify({
      agents: { back: { agent: '@developer', session: 's', taskIds: [], startedAt: ago(1) } },
      texts: { 's:@code-reviewer:x': { agent: '@code-reviewer', at: ago(9), endedAt: ago(6), status: 'DONE', summary: 'nada grave' } },
    }));
    const { finished, finishedTotal } = live(p.entry);
    assert.equal(finishedTotal, 3);
    assert.deepEqual(finished.map((f) => [f.id, f.role, f.number, f.status, f.startedAt, f.confirmed, f.summary, f.cards.map((c) => c.id)]), [
      ['agent:mute', 'builds', 2, 'DONE', ago(6), true, null, [one.id, two.id]],
      ['agent:ev-4', 'reviews', null, 'DONE', ago(7), null, 'nada grave', []],
      ['agent:noStart', 'builds', null, 'DONE', null, false, null, []],
    ]);
    const { filesFound, filesMissing, filesOutside, needs } = finished[0];
    assert.deepEqual({ filesFound, filesMissing, filesOutside, needs }, { filesFound: ['src/Um.js', 'src/a.js'], filesMissing: ['src/sumiu.js'], filesOutside: 4, needs: ['@tech-lead'] });
    assert.ok(!JSON.stringify(finished).includes(JSON.stringify(p.dir).slice(1, -1)));

    p.agents({});
    write(p.dir, EVENTS, Array.from({ length: 120 }, (_, i) => end(`ev-${i}`, `m${i}`, i + 1, null)).join('\n'));
    const many = live(p.entry);
    assert.deepEqual([many.finished.length, many.finishedTotal, many.finished[0].id], [100, 120, 'agent:m0'], 'the newest, and how many there are');
  });

  it('a file in a linked worktree is told by its path there, and one with a private-looking name is hidden, not "outside"', () => {
    const p = folder('alfa');
    const beside = join(p.dir, '..', 'alfa-v2');
    const within = join(p.dir, '.claude', 'worktrees', 'v3');
    const files = [join(beside, 'src', 'a.js'), join(within, 'src', 'b.js'), join(p.dir, 'notas', 'fulano@exemplo.com.md'), join(p.dir, '..', 'alfa-v20', 'c.js'), '$HOME/x', '%TEMP%\\x', 'file:///c/x', 'routes/$id.tsx'];
    write(p.dir, STATE, JSON.stringify({ agents: {}, worktrees: { [p.dir]: {}, [beside]: {}, [within]: {} } }));
    write(p.dir, EVENTS, JSON.stringify({ id: 'ev-1', ts: ago(1), source: 'agent', type: 'agent_finish', taskId: null, evidence: { agent: '@developer', agentId: 'a1', status: 'DONE', filesFound: files, filesMissing: [], needs: [] } }));
    const [f] = live(p.entry).finished;
    assert.deepEqual([f.filesFound, f.filesOutside, f.filesHidden], [['src/a.js', 'src/b.js', 'routes/$id.tsx'], 4, 1]);
    assert.doesNotMatch(JSON.stringify(f), /fulano|HOME/);
  });

  it('the texts of a card leave without machine paths or what looks private', () => {
    const p = folder('alfa');
    const bad = (what) => `${what} em C:/Users/fulano/x.md com senha: segredo9`;
    const main = p.card(bad('Familia'));
    const child = p.card(bad('Parte'), { parentTaskId: main.id, problem: bad('Quebra'), acceptanceCriteria: [bad('imprime')] });
    const next = p.card('Depois', { dependsOn: [main.id] });
    const stuck = p.card('Parado');
    p.store.blockTask(stuck.id, { reason: bad('Falta algo') });
    p.agents({ a: { agent: '@developer', session: 's', taskIds: [child.id, next.id, stuck.id], startedAt: ago(1) } });
    const { cards } = live(p.entry).running[0];
    assert.match(cards[0].title, /^Parte em \[REDACTED\]/);
    assert.match(cards[0].problem, /^Quebra em/);
    assert.match(cards[0].criteria[0].text, /^imprime em/);
    assert.equal(cards[0].missing[0], cards[0].criteria[0].text);
    assert.match(cards[1].waitingFor.cards[0].title, /^Familia em/);
    assert.match(cards[2].waitingFor.reason, /^Falta algo em/);
    assert.doesNotMatch(JSON.stringify(cards.map(({ id, ...c }) => ({ ...c, main: c.main?.title, waitingFor: { ...c.waitingFor, cards: c.waitingFor?.cards.map((x) => x.title) } }))), /fulano|segredo9|Users/);
  });

  it('a card tells its problem, its main card and which criteria are proven, only said or open', () => {
    const p = folder('alfa');
    const main = p.card('Familia');
    const child = p.card('Parte', { parentTaskId: main.id, problem: `Falta  isto\n${'x'.repeat(400)}`, acceptanceCriteria: ['a', 'b', 'c'] });
    p.store.toggleAc(child.id, 0, { done: true, evidence: 'teste x' });
    const file = join(p.dir, '.specs/tasks', `${child.id}.md`);
    writeFileSync(file, readFileSync(file, 'utf8').replace('- [ ] b', '- [x] b'));
    p.agents({ a: { agent: '@developer', session: 's', taskIds: [child.id, main.id], startedAt: ago(1) } });
    const [told, own] = live(p.entry).running[0].cards;
    assert.deepEqual(told.main, { id: main.id, title: 'Familia' });
    assert.deepEqual(told.criteria, [{ text: 'a', state: 'proven' }, { text: 'b', state: 'claimed' }, { text: 'c', state: 'open' }]);
    assert.match(told.problem, /^Falta isto x+$/);
    assert.equal(told.problem.length, 300);
    assert.deepEqual([own.main, own.problem], [null, null]);
  });

  it('warns the two that changed the same file, not who only read it nor one in another worktree', () => {
    const p = folder('alfa');
    const activity = createActivity({ now: () => NOW });
    const use = (agentId, tool, path, root = 'C:/Users/x') => activity.record({ tool, agentId, agent: 'developer', path, root }, 'alfa');
    use('a', 'Edit', 'q.ts');
    use('a', 'Write', 'only-a.ts');
    use('b', 'Write', 'q.ts');
    use('reader', 'Read', 'q.ts');
    use('elsewhere', 'Edit', 'q.ts', 'C:/Users/y');
    use('gone', 'Edit', 'q.ts'); // ended: not on the list of running
    const agent = (number) => ({ agent: '@developer', session: 's', taskIds: [], startedAt: ago(number), number });
    p.agents({ a: agent(1), b: agent(2), reader: agent(3), elsewhere: agent(4) });
    const out = listLive({ projects: [p.entry], activity: activity.snapshot(), now: NOW });
    assert.deepEqual(Object.fromEntries(out.running.map((r) => [r.id, r.sameFiles])), {
      'agent:a': [{ id: 'agent:b', agent: '@developer', number: 2, files: ['q.ts'] }],
      'agent:b': [{ id: 'agent:a', agent: '@developer', number: 1, files: ['q.ts'] }],
      'agent:reader': [],
      'agent:elsewhere': [],
    });
    assert.deepEqual([out.running[0].filesWritten, out.running[0].steps.length, out.stepsSince], [['only-a.ts', 'q.ts'], 2, ago(0)]);
    assert.doesNotMatch(JSON.stringify(out), /Users/);
  });

  it('tells waiting for the user from waiting for another card', () => {
    const p = folder('alfa');
    const first = p.card('Base');
    const next = p.card('Depois', { dependsOn: [first.id] });
    const asks = p.card('Pergunta');
    const stuck = p.card('Parado');
    p.store.blockTask(asks.id, { reason: 'Qual plano pagar?', blockedNeedsUser: true });
    p.store.blockTask(stuck.id, { reason: 'Serviço fora do ar' });
    p.agents({ a: { agent: '@developer', session: 's', taskIds: [next.id, asks.id, stuck.id], startedAt: ago(1) } });
    assert.deepEqual(live(p.entry).running[0].cards.map((c) => c.waitingFor), [
      { who: 'card', reason: null, cards: [{ id: first.id, title: 'Base', status: 'PLANNING' }] },
      { who: 'user', reason: 'Qual plano pagar?', cards: [] },
      { who: 'other', reason: 'Serviço fora do ar', cards: [] },
    ]);
  });

  it('shows runs of the hub and claims made in a terminal, each once', () => {
    const p = folder('alfa');
    const ran = p.card('Um');
    const claimed = p.card('Dois');
    const both = p.card('Tres');
    const expired = p.card('Quatro');
    const at = Date.now();
    p.store.acquireLock(ran.id, { agent: '@developer', runId: 'run-1' });
    p.store.acquireLock(claimed.id, { agent: '@qa-engineer' });
    p.store.acquireLock(both.id, { agent: '@designer' });
    write(p.dir, `.specs/hub/locks/${expired.id}.lock`, JSON.stringify({ agent: '@developer', ttlMs: 1000, acquiredAt: new Date(at - 5000).toISOString() }));
    p.agents({ a: { agent: '@designer', session: 's', taskIds: [both.id], startedAt: new Date(at).toISOString() } });
    const runs = [
      { runId: 'run-1', taskId: ran.id, agent: '@developer', status: 'running', startedAt: new Date(at - 7200_000).toISOString(), logFile: 'C:/x.log', error: 'free text' },
      { runId: 'run-0', taskId: ran.id, agent: '@developer', status: 'completed', startedAt: new Date(at).toISOString() },
    ];
    const { running } = listLive({ projects: [{ ...p.entry, runs }], now: at + 100 });
    assert.deepEqual(running.map((r) => [r.origin, r.runId, r.agent, r.state, r.cards[0].id]).sort(), [
      ['hub', 'run-1', '@developer', 'working', ran.id],
      ['terminal', null, '@designer', 'working', both.id],
      ['terminal', null, '@qa-engineer', 'working', claimed.id],
    ]);
    assert.doesNotMatch(JSON.stringify(running), /x\.log|free text/);
  });

  it('a damaged tracker state cannot freeze the hub: repeated ids once, 5 cards an agent, 200 agents', () => {
    const p = folder('alfa');
    const ids = Array.from({ length: 7 }, (_, i) => p.card(`C${i}`).id);
    p.agents({
      ...Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`x${i}`, { agent: '@developer', session: 's', taskIds: [], startedAt: ago(3) }])),
      many: { agent: '@designer', session: 's', taskIds: ids, startedAt: ago(1) },
      repeated: { agent: '@explorer', session: 's', taskIds: Array(500).fill(ids[0]), startedAt: ago(2) },
    });
    const { running } = live(p.entry);
    assert.equal(running.length, 200);
    assert.deepEqual(running.slice(0, 2).map((r) => r.cards.map((c) => c.id)), [ids.slice(0, 5), [ids[0]]]);
  });

  it('believes no date from the future', () => {
    const p = folder('alfa');
    const card = p.card('Um');
    p.agents({
      real: { agent: '@developer', session: 's', taskIds: [card.id], startedAt: ago(60) },
      future: { agent: '@designer', session: 's', taskIds: [], startedAt: ago(-60) },
    });
    write(p.dir, EVENTS, JSON.stringify({ id: 'e', source: 'files', undoneAt: null, taskId: card.id, ts: ago(-60) }));
    assert.deepEqual(live(p.entry).running.map((r) => [r.agent, r.state, r.lastSignalAt]), [['@developer', 'no_signal', ago(60)]]);
  });

  it('shows a run of another hub while its process lives', () => {
    const p = folder('alfa');
    const lock = (title, extra) => p.store.acquireLock(p.card(title).id, { agent: '@developer', ...extra });
    lock('Vivo', { runId: 'run-8', pid: process.ppid });
    lock('Morto', { runId: 'run-9', pid: 2 ** 30 });
    lock('Acabou aqui', { runId: 'run-7' });
    const runs = [{ runId: 'run-7', taskId: 'task-x', agent: '@developer', status: 'completed', startedAt: ago(1) }];
    const { running } = listLive({ projects: [{ ...p.entry, runs }], now: Date.now() + 60 * 60_000 });
    assert.deepEqual(running.map((r) => [r.cards[0].title, r.origin, r.runId, r.state]), [['Vivo', 'terminal', null, 'working']]);
  });

  it('events that cannot be read make the project unreadable, never quiet', () => {
    const p = folder('alfa');
    p.agents({ a: { agent: '@developer', session: 's', taskIds: [], startedAt: ago(1) } });
    write(p.dir, `${EVENTS}/x`, ''); // a folder in its place
    assert.deepEqual(live(p.entry), { running: [], finishedTotal: 0, stepsSince: null, finished: [], unreadable: [{ id: 'alfa', name: 'alfa' }], busy: [], sessions: [], recent: [] });
  });

  it('drops what is not a checked field, and names a project it cannot read', () => {
    const p = folder('alfa');
    const broken = folder('beta');
    write(broken.dir, STATE, '{"agents":');
    p.agents({
      ok: { agent: '@developer', session: 's', taskIds: ['../../../etc/passwd', 'task-gone', 7], startedAt: ago(1), note: 'C:/Users/x' },
      'C:/Users/x': { agent: '@explorer', session: 's', taskIds: 'x', startedAt: ago(2) },
      badName: { agent: 'rm -rf C:/Users/x', session: 's', taskIds: [], startedAt: ago(1) },
      badDate: { agent: '@developer', session: 's', taskIds: [], startedAt: 'C:/Users/x' },
      nothing: null,
    });
    const out = live(p.entry, broken.entry);
    assert.deepEqual(out.running.map((r) => [r.agent, r.cards]), [['@developer', []], ['@explorer', []]]);
    assert.deepEqual(out.unreadable, [{ id: 'beta', name: 'beta' }]);
    assert.doesNotMatch(JSON.stringify(out), /Users|passwd/);
  });
});

describe('trackingOf', () => {
  it('tells the health of each tracker, and not_watched only where somebody runs without one', () => {
    const named = (id, extra) => ({ id, name: id.toUpperCase(), path: `C:/Users/${id}`, ...extra });
    const projects = [
      named('a', { tracker: { health: 'passive', since: ago(5), mode: 'passive', reason: 'C:/Users/x' } }),
      named('b', { tracker: { health: 'ok', since: null } }),
      named('c'),
      named('d'),
    ];
    assert.deepEqual(trackingOf({ projects, busy: ['b', 'c'] }), [
      { project: { id: 'a', name: 'A' }, health: 'passive', since: ago(5) },
      { project: { id: 'b', name: 'B' }, health: 'ok', since: null },
      { project: { id: 'c', name: 'C' }, health: 'not_watched', since: null },
    ]);
  });
});

describe('GET /api/live', () => {
  it('covers the open project and one nobody opened, without paths or folders outside the list', async () => {
    const p = project();
    const mine = p.card('Alfa', ['src/a.js']);
    const agent = (id) => JSON.stringify({ agents: { [id]: { agent: '@developer', session: 's', taskIds: [], startedAt: new Date().toISOString() } } });
    write(join(p.base, 'other'), STATE, agent('listed'));
    write(join(p.base, 'other'), '.specs/tasks/.gitkeep', '');
    write(join(p.base, 'deep', 'er'), STATE, agent('hidden'));
    const agentToken = loadAgentToken(join(tempDir(), 'agent-token'));
    const hub = createServer({ rootDir: p.dir, workspacesDir: p.base, homeRootDir: p.base, pinnedRoots: [], port: 0, skipCliCheck: true, trackIntervalMs: 3600_000, agentToken });
    const { port } = await hub.start();
    cleanups.push(() => hub.stop());
    const call = (method, path, body) => new Promise((ok, no) => {
      const req = http.request({ host: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json', 'X-Hub-Token': agentToken } }, (res) => {
        let text = '';
        res.setEncoding('utf8').on('data', (c) => (text += c));
        res.on('end', () => ok({ status: res.statusCode, text }));
      });
      req.on('error', no);
      req.end(body && JSON.stringify(body));
    });
    const event = (extra) => call('POST', '/api/agent-events', { root: p.dir, session: 'secret-session', agent: 'developer', agentId: 'mine', ...extra });
    await event({ event: 'start', taskIds: [mine.id] });

    const first = await call('GET', '/api/live');
    assert.equal(first.status, 200);
    const body = JSON.parse(first.text);
    assert.equal(body.ok, true);
    assert.deepEqual(body.running.map((r) => [r.project.id, r.id, r.cards.map((c) => c.id)]).sort(), [
      ['app', 'agent:mine', [mine.id]],
      ['other', 'agent:listed', []],
    ]);
    assert.ok(!first.text.includes(JSON.stringify(p.base).slice(1, -1)));
    assert.doesNotMatch(first.text, /secret-session|"(session|pid|path|reason)":(?!null)/);
    assert.equal(body.quietAfterMs, 30 * 60_000);
    const health = (b) => Object.fromEntries(b.tracking.map((t) => [t.project.id, t.health]));
    assert.match(health(body).app, /^(starting|ok)$/);
    assert.equal(health(body).other, 'not_watched');
    const again = JSON.parse((await call('GET', '/api/live')).text);
    assert.equal(health(again).other, 'not_watched', 'asking did not open it');
    assert.equal(existsSync(join(p.base, 'other', '.specs/logs/hub/tracker.lock')), false);

    await event({ event: 'finish', status: 'DONE' });
    assert.deepEqual(JSON.parse((await call('GET', '/api/live')).text).running.map((r) => r.id), ['agent:listed']);
  });
});
