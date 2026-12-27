// Which project and which card an agent event lands on.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { loadAgentToken } from '../lib/agent-token.mjs';
import { createStore } from '../lib/store.mjs';
import { createServer } from '../server.mjs';
import { cleanups, git, project, tempDir, write } from './tracker-helpers.mjs';

/** A hub on `app`, with a second listed project `other` that nobody opened. */
async function hubWithTwoProjects({ before = () => {} } = {}) {
  const p = project();
  const other = { dir: join(p.base, 'other') };
  write(other.dir, '.specs/tasks/.gitkeep', '');
  other.store = createStore(other.dir);
  other.card = (title) => other.store.createTask({ title, files: ['src/b.js'], acceptanceCriteria: ['imprime 1'], assignee: '@developer' });
  const mine = p.card('Alfa', ['src/a.js']);
  const theirs = other.card('Beta');
  before({ p, other, mine, theirs });
  const agentToken = loadAgentToken(join(tempDir(), 'agent-token'));
  const hub = createServer({ rootDir: p.dir, workspacesDir: p.base, homeRootDir: p.base, pinnedRoots: [], port: 0, skipCliCheck: true, trackIntervalMs: 3600_000, agentToken });
  const { port } = await hub.start();
  cleanups.push(() => hub.stop());
  const post = (path, body) => new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Token': agentToken } }, (res) => {
      res.resume();
      res.on('end', () => ok(res.statusCode));
    });
    req.on('error', no);
    req.end(JSON.stringify(body));
  });
  const send = (body) => post('/api/agent-events', { root: p.dir, session: 's', agent: 'developer', ...body });
  return { p, other, mine, theirs, send, post };
}

/** A tracker fed by hand: `at` is seconds after a fixed time, `spooled` says it came from the hook's file. */
async function fedByHand() {
  const p = project();
  const a = p.card('Alfa', ['src/a.js']);
  const b = p.card('Beta', ['src/b.js']);
  await p.tracker.scan();
  const zero = Date.now();
  const send = (event, at, extra = {}, { spooled = false } = {}) => {
    const ts = new Date(zero + at * 1000).toISOString();
    return p.tracker.ingestAgentEvent({ event, agent: 'developer', session: 's', ...extra }, spooled ? { ts } : {});
  };
  return { p, a, b, send };
}

/** Agent events a project holds, oldest first, as "type agentId card". */
function seen(dir) {
  const file = join(dir, '.specs', 'logs', 'hub', 'events.jsonl');
  if (!existsSync(file)) return [];
  const byId = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const e = JSON.parse(line);
    byId.set(e.id, e);
  }
  return [...byId.values()].filter((e) => e.source === 'agent').map((e) => `${e.type} ${e.evidence.agentId} ${e.taskId ?? '-'}`);
}
const statusOf = (where, t) => where.store.getTask(t.id).status;

describe('the card of an agent event decides the project', () => {
  it('a card of a listed project that is not open takes the event there', async () => {
    const h = await hubWithTwoProjects();
    assert.equal(await h.send({ event: 'dispatch', taskIds: [h.theirs.id] }), 202);
    assert.equal(await h.send({ event: 'start', agentId: 'b1' }), 202);
    assert.equal(statusOf(h.other, h.theirs), 'IN_PROGRESS');
    assert.deepEqual(seen(h.other.dir), [`agent_start b1 ${h.theirs.id}`]);
    assert.deepEqual(seen(h.p.dir), []);
  });

  it('opens nothing the hub does not list, and the first card named wins', async () => {
    let hidden;
    const h = await hubWithTwoProjects({
      before: ({ p }) => {
        const dir = join(p.base, 'deep', 'er');
        write(dir, '.specs/tasks/.gitkeep', '');
        hidden = { dir, store: createStore(dir) };
        hidden.card = hidden.store.createTask({ title: 'Gama', files: ['x.js'], acceptanceCriteria: ['imprime 1'] });
      },
    });
    await h.send({ event: 'dispatch', taskIds: [hidden.card.id] });
    await h.send({ event: 'start', agentId: 'h1' });
    assert.equal(statusOf(hidden, hidden.card), 'PLANNING');
    assert.deepEqual(seen(hidden.dir), []);
    assert.deepEqual(seen(h.p.dir), ['agent_start h1 -']);

    await h.send({ event: 'dispatch', agent: 'designer', taskIds: [h.theirs.id, h.mine.id] });
    await h.send({ event: 'start', agent: 'designer', agentId: 'd1' });
    assert.deepEqual(seen(h.other.dir), [`agent_start d1 ${h.theirs.id}`]);
  });
});

describe('which waiting dispatch a start takes', () => {
  it('a recent one before an older one that never started; the old one still serves when it is alone', async () => {
    const h = await fedByHand();
    h.send('dispatch', -300, { taskIds: [h.a.id] }, { spooled: true }); // refused
    h.send('dispatch', -20, { taskIds: [h.b.id] }, { spooled: true });
    h.send('dispatch', -10, { taskIds: [] }, { spooled: true });
    assert.equal(h.send('start', 0, { agentId: 'x' })[0].taskId, h.b.id, 'oldest of the recent ones');
    assert.equal(h.send('start', 0, { agentId: 'y' })[0].taskId, null);
    assert.equal(h.send('start', 0, { agentId: 'z' })[0].taskId, h.a.id, 'a start may wait long for a permission');
  });

  it('the one with its dispatch id, and a dispatch id is counted once', async () => {
    const h = await fedByHand();
    h.send('dispatch', 0, { taskIds: [h.a.id], dispatchId: 'toolu_1' });
    h.send('dispatch', 0, { taskIds: [h.b.id], dispatchId: 'toolu_2' });
    assert.equal(h.send('start', 0, { agentId: 'x', dispatchId: 'toolu_2' })[0].taskId, h.b.id);
    h.send('dispatch', 0, { taskIds: [h.b.id], dispatchId: 'toolu_2' }, { spooled: true }); // late copy
    assert.equal(h.send('start', 0, { agentId: 'y', dispatchId: 'toolu_9' })[0].taskId, null, 'another dispatch is not borrowed');
    assert.equal(h.send('start', 0, { agentId: 'z' })[0].taskId, h.a.id);
    assert.equal(h.send('start', 0, { agentId: 'w' })[0].taskId, null);
  });

  it('one reported as failed or denied waits no longer, even if its spool copy comes after', async () => {
    const h = await fedByHand();
    h.send('dispatch', 0, { taskIds: [h.a.id], dispatchId: 'toolu_1' });
    h.send('dispatch', 0, { taskIds: [h.b.id], dispatchId: 'toolu_2' });
    h.send('dispatch_failed', 0, { dispatchId: 'toolu_1' });
    h.send('dispatch_failed', 0, { dispatchId: 'toolu_3' });
    h.send('dispatch', 0, { taskIds: [h.a.id], dispatchId: 'toolu_3' }, { spooled: true });
    h.send('dispatch_failed', 0); // no id: nothing to drop
    assert.equal(h.send('start', 0, { agentId: 'x' })[0].taskId, h.b.id);
    assert.equal(h.send('start', 0, { agentId: 'y' })[0].taskId, null);
    assert.equal(h.p.tracker.list().filter((e) => e.source === 'agent').length, 2, 'a dropped dispatch is not an event');
  });

  it('a failed dispatch is dropped in the project of its card', async () => {
    const h = await hubWithTwoProjects();
    await h.send({ event: 'dispatch', taskIds: [h.theirs.id], dispatchId: 'toolu_1' });
    assert.equal(await h.send({ event: 'dispatch_failed', dispatchId: 'toolu_1' }), 202);
    await h.send({ event: 'start', agentId: 'n' });
    assert.deepEqual(seen(h.other.dir), []);
    assert.deepEqual(seen(h.p.dir), ['agent_start n -']);
  });

  it('a start that arrives before the spool was read still finds its dispatch in another project', async () => {
    const h = await hubWithTwoProjects({
      before: ({ p, theirs }) => write(p.dir, '.specs/logs/hub/agent-spool.jsonl', `${JSON.stringify({ event: 'dispatch', session: 's', agent: 'developer', taskIds: [theirs.id], ts: new Date().toISOString() })}\n`),
    });
    await h.send({ event: 'start', agentId: 'n' });
    assert.deepEqual(seen(h.other.dir), [`agent_start n ${h.theirs.id}`]);
  });

  it('a dispatch that came by request and by spool waits once; two alike by the same way are two agents', async () => {
    const h = await fedByHand();
    h.send('dispatch', 0, { taskIds: [h.a.id] });
    h.send('dispatch', 0, { taskIds: [h.a.id] }, { spooled: true });
    assert.equal(h.send('start', 1, { agentId: 'x' })[0].taskId, h.a.id);
    assert.equal(h.send('start', 1, { agentId: 'y' })[0].taskId, null);
    h.send('dispatch', 2, { taskIds: [h.b.id] });
    h.send('dispatch', 2, { taskIds: [h.b.id] }); // parallel slices of one card
    assert.equal(h.send('start', 3, { agentId: 'z' })[0].taskId, h.b.id);
    assert.equal(h.send('start', 3, { agentId: 'w' })[0].taskId, h.b.id);
  });

  it('a recent one in one project before an older one in another', async () => {
    const h = await hubWithTwoProjects({
      before: ({ p, mine, theirs }) => {
        const line = (seconds, taskIds) => `${JSON.stringify({ event: 'dispatch', session: 's', agent: 'developer', taskIds, ts: new Date(Date.now() - seconds * 1000).toISOString() })}\n`;
        write(p.dir, '.specs/logs/hub/agent-spool.jsonl', line(300, [theirs.id]) + line(1, [mine.id]));
      },
    });
    const state = join(h.other.dir, '.specs', 'logs', 'hub', 'tracker-state.json');
    const holds = () => existsSync(state) && readFileSync(state, 'utf8').includes('"taskIds":["task-beta"]');
    for (let i = 0; i < 100 && !holds(); i += 1) await new Promise((r) => setTimeout(r, 50));
    assert.ok(holds(), 'the old dispatch waits in the other project');
    await h.send({ event: 'start', agentId: 'n' });
    assert.deepEqual(seen(h.p.dir), [`agent_start n ${h.mine.id}`]);
    assert.deepEqual(seen(h.other.dir), []);
  });

  it('a linked worktree left open does not take the card of its main checkout', async () => {
    const h = await hubWithTwoProjects();
    const main = join(h.p.base, 'lib');
    const linked = join(h.p.base, 'lib-wt');
    write(main, '.gitignore', '.specs/\n');
    for (const args of [['init', '-q'], ['add', '.gitignore'], ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'chore: init'], ['worktree', 'add', '-q', '-b', 'side', linked]]) git(main, ...args);
    write(main, '.specs/tasks/.gitkeep', '');
    const lib = { dir: main, store: createStore(main) };
    const card = lib.store.createTask({ title: 'Delta', files: ['x.js'], acceptanceCriteria: ['imprime 1'] });
    write(linked, `.specs/tasks/${card.id}.md`, readFileSync(join(main, '.specs', 'tasks', `${card.id}.md`), 'utf8'));
    assert.equal(await h.post('/api/workspaces/open', { path: linked }), 200);

    await h.send({ event: 'dispatch', taskIds: [card.id] });
    await h.send({ event: 'start', agentId: 'm' });
    assert.deepEqual(seen(main), [`agent_start m ${card.id}`]);
    assert.deepEqual(seen(linked), []);
  });
});

describe('start and finish inherit the card of the dispatch', () => {
  it('an agent of the same name still running elsewhere does not take them', async () => {
    const h = await hubWithTwoProjects();
    await h.send({ event: 'start', agentId: 'old' }); // never finished
    await h.send({ event: 'dispatch', taskIds: [h.theirs.id] });
    await h.send({ event: 'start', agentId: 'new' });
    await h.send({ event: 'finish', agentId: 'new', status: 'DONE' });
    assert.deepEqual(seen(h.other.dir), [`agent_start new ${h.theirs.id}`, `agent_finish new ${h.theirs.id}`]);
    assert.deepEqual(seen(h.p.dir), ['agent_start old -']);
  });

  it('two agents of the same name dispatched to two projects get their own card', async () => {
    const h = await hubWithTwoProjects();
    await h.send({ event: 'dispatch', taskIds: [h.theirs.id] });
    await new Promise((r) => setTimeout(r, 5));
    await h.send({ event: 'dispatch', taskIds: [h.mine.id] });
    await h.send({ event: 'start', agentId: 'one' });
    await h.send({ event: 'start', agentId: 'two' });
    await h.send({ event: 'finish', agentId: 'two', status: 'DONE' });
    await h.send({ event: 'finish', agentId: 'one', status: 'DONE' });
    assert.deepEqual(seen(h.other.dir), [`agent_start one ${h.theirs.id}`, `agent_finish one ${h.theirs.id}`]);
    assert.deepEqual(seen(h.p.dir), [`agent_start two ${h.mine.id}`, `agent_finish two ${h.mine.id}`]);
  });

  it('a resumed agent, which has no new dispatch, keeps its card while the card is open', async () => {
    const h = await hubWithTwoProjects();
    await h.send({ event: 'dispatch', taskIds: [h.theirs.id] });
    await h.send({ event: 'start', agentId: 'r' });
    await h.send({ event: 'finish', agentId: 'r', status: 'DONE' });
    await h.send({ event: 'dispatch', taskIds: [h.mine.id] }); // another agent, not started yet
    await new Promise((r) => setTimeout(r, 5100)); // closer than 5 s is taken for the same event sent twice
    await h.send({ event: 'start', agentId: 'r' });
    await h.send({ event: 'finish', agentId: 'r', status: 'BLOCKED' });
    assert.deepEqual(seen(h.other.dir).slice(2), [`agent_start r ${h.theirs.id}`, `agent_finish r ${h.theirs.id}`]);
    await h.send({ event: 'start', agentId: 'fresh' });
    assert.deepEqual(seen(h.p.dir), [`agent_start fresh ${h.mine.id}`], 'the waiting dispatch was not used up');
  });

  it('a resumed agent whose card was closed meanwhile starts without one', async () => {
    const p = project();
    const t = p.card('Alfa', ['src/a.js']);
    await p.tracker.scan();
    const send = (event, minute) => p.tracker.ingestAgentEvent(
      { event, agent: 'developer', session: 's', agentId: 'r', taskIds: event === 'start' && minute === 0 ? [t.id] : [], status: 'DONE' },
      { ts: new Date(Date.UTC(2026, 11, 26, 12, minute)).toISOString() },
    );
    send('start', 0);
    send('finish', 1);
    p.store.archiveTask(t.id, { actor: 'user' });
    assert.equal(send('start', 2)[0].taskId, null);
  });

  it('a finish of an agent the hub never saw takes no card from a running one', async () => {
    const h = await hubWithTwoProjects();
    await h.send({ event: 'dispatch', taskIds: [h.mine.id] });
    await h.send({ event: 'start', agentId: 'live' });
    await h.send({ event: 'finish', agentId: 'ghost', status: 'DONE' });
    await h.send({ event: 'finish', agentId: 'live', status: 'DONE' });
    assert.deepEqual(seen(h.p.dir), [`agent_start live ${h.mine.id}`, 'agent_finish ghost -', `agent_finish live ${h.mine.id}`]);
  });

  it('events left in the spool while the hub was away reach the project of the card', async () => {
    const h = await hubWithTwoProjects({
      before: ({ p, theirs }) => {
        const line = (e) => `${JSON.stringify({ session: 's', agent: 'developer', root: p.dir, ts: new Date().toISOString(), ...e })}\n`;
        write(p.dir, '.specs/logs/hub/agent-spool.jsonl', line({ event: 'dispatch', taskIds: [theirs.id] }) + line({ event: 'start', agentId: 'sp' }));
      },
    });
    for (let i = 0; i < 100 && statusOf(h.other, h.theirs) !== 'IN_PROGRESS'; i += 1) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(seen(h.other.dir), [`agent_start sp ${h.theirs.id}`]);
    assert.deepEqual(seen(h.p.dir), []);
  });
});
