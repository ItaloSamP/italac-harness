// Main cards on the server: what /api/state and /api/board say of each family, the queue and the keeper.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { diagnose } from '../lib/keeper.mjs';
import { computeQueue } from '../lib/state-machine.mjs';
import { createStore } from '../lib/store.mjs';
import { createServer } from '../server.mjs';
import { base, cleanups, temp, write } from './helpers.mjs';

const card = (id, status, extra = {}) => ({
  id, title: `Card ${id}`, status, valid: true, files: [`src/${id}.js`], acceptanceCriteria: [], problem: 'Um problema', ...extra,
  meta: { assignee: '@developer', priority: 'P2', createdAt: '2026-01-01T00:00:00Z', ...extra.meta },
});
const inside = (id, status, extra = {}) => card(id, status, { ...extra, meta: { parentTaskId: 'main', ...extra.meta } });

async function hub(dir) {
  const app = createServer({ port: 0, rootDir: dir, workspacesDir: dir, homeRootDir: dir, pinnedRoots: [], workspaceStateFile: join(dir, 'ws.json'), tracking: false, skipCliCheck: true });
  const { url } = await app.start();
  cleanups.push(() => app.stop());
  return async (path) => (await fetch(`${url}${path}`)).json();
}

describe('a main card is nobody\'s work', () => {
  it('never enters the queue, whatever its status, even with every subtask archived', () => {
    for (const status of ['PLANNING', 'IN_REVIEW', 'READY_TO_COMMIT']) {
      for (const archived of [false, true]) {
        const { eligible, ineligible } = computeQueue([card('main', status), inside('a', 'COMMITTED', { meta: { archived } }), card('b', 'IN_REVIEW')]);
        assert.deepEqual([...eligible, ...ineligible].map((i) => i.taskId), ['b'], `${status} ${archived}`);
      }
    }
  });

  it('a card with a bad link stays in the queue as a simple one', () => {
    const { eligible } = computeQueue([card('a', 'PLANNING', { meta: { parentTaskId: 'gone' } })]);
    assert.deepEqual(eligible.map((i) => i.taskId), ['a']);
  });

  it('the keeper only says that it groups others, and still tells an error in its file', () => {
    const say = (main) => diagnose({ tasks: [main, inside('a', 'IN_PROGRESS')] }).find((d) => d.taskId === 'main');
    for (const status of ['PLANNING', 'IN_PROGRESS', 'IN_REVIEW']) {
      const d = say(card('main', status, { meta: { assignee: null } }));
      assert.deepEqual([d.why, d.kind, d.others], ['Agrupa outros cards.', 'ok', []], status);
    }
    assert.equal(say(card('main', 'PLANNING', { valid: false, validationErrors: ['"## Files" lists no files'] })).code, 'invalid');
  });
});

describe('families in the API', () => {
  it('describes each family in /api/state and /api/board, without any absolute path', async () => {
    const dir = temp();
    const store = createStore(dir);
    const main = store.createTask(base('Principal'));
    const saved = store.createTask(base('Um', { parentTaskId: main.id }));
    const doing = store.createTask(base('Dois', { parentTaskId: main.id }));
    const asks = store.createTask(base('Tres', { parentTaskId: main.id }));
    const third = store.createTask(base('Neta', { parentTaskId: doing.id }));
    store.moveTask(asks.id, { toStatus: 'BLOCKED', reason: 'Qual plano?', blockedNeedsUser: true });
    store.updateTask(saved.id, { archived: true });
    const startedAt = new Date(Date.now() - 60_000).toISOString();
    write(dir, '.specs/logs/hub/tracker-state.json', JSON.stringify({ agents: { a1: { agent: '@developer', session: 's', taskIds: [doing.id], startedAt } } }));

    const get = await hub(dir);
    const state = await get('/api/state');
    const family = state.families[main.id];
    assert.deepEqual(Object.keys(state.families), [main.id]);
    assert.deepEqual(state.familyProblems, { [third.id]: 'PARENT_IS_SUBTASK' });
    assert.deepEqual(Object.keys(family).sort(), ['agents', 'allCancelled', 'blockedReason', 'children', 'done', 'lane', 'moreNotices', 'notice', 'ownAcs', 'status', 'total', 'waitsFor']);
    assert.deepEqual([family.status, family.lane, family.done, family.total], ['PLANNING', 'planned', 0, 3]);
    assert.deepEqual(family.agents, [{ agent: '@developer', taskId: doing.id, startedAt }]);
    assert.deepEqual(family.notice, { kind: 'waiting_user', taskId: asks.id, reason: 'Qual plano?' });
    assert.equal(family.children.find((c) => c.id === saved.id).archived, true);

    const [project] = (await get('/api/board')).projects;
    assert.deepEqual(project.families[main.id], { ...family, agents: [] });
    assert.deepEqual(project.familyProblems, state.familyProblems);
    for (const part of [state.families, project]) {
      const text = JSON.stringify(part).replaceAll('\\\\', '/');
      assert.ok(!text.includes(dir.replaceAll('\\', '/')) && !/[A-Za-z]:\//.test(text));
    }
  });

  it('says that nobody works only where it can know it', async () => {
    const dir = temp();
    const store = createStore(dir);
    const main = store.createTask(base('Principal'));
    const child = store.createTask(base('Um', { parentTaskId: main.id }));
    store.moveTask(child.id, { toStatus: 'IN_PROGRESS' });
    const get = await hub(dir);
    assert.equal((await get('/api/state')).families[main.id].notice.kind, 'idle');
    assert.equal((await get('/api/board')).projects[0].families[main.id].notice, null);
    write(dir, '.specs/logs/hub/tracker-state.json', '{ broken');
    const state = await get('/api/state');
    assert.equal(state.families[main.id].notice, null);
    assert.equal(state.families[main.id].status, 'IN_PROGRESS');
  });
});
