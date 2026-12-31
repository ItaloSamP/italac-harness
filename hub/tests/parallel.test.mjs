// T3a: which cards can run at the same time without touching the same files.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { planParallel } from '../lib/parallel.mjs';
import { collidingFiles, scopeMatch } from '../lib/scope.mjs';
import { findFileOverlaps, validateTransition } from '../lib/state-machine.mjs';
import { createStore, StoreError } from '../lib/store.mjs';
import { base, temp } from './helpers.mjs';

const collide = (a, b) => {
  const there = collidingFiles([a], [b]).length > 0;
  assert.equal(collidingFiles([b], [a]).length > 0, there, `${a} x ${b} must not depend on the order`);
  return there;
};
const card = (id, files, extra = {}) => {
  const { meta, ...rest } = extra;
  return { id, title: `Card ${id}`, status: 'PLANNING', files, ...rest, meta: { assignee: '@developer', priority: 'P2', createdAt: `2026-01-01T00:00:0${id.length}Z`, ...meta } };
};

describe('collidingFiles', () => {
  it('a folder and a glob collide with what is inside them', () => {
    for (const [a, b] of [
      ['apps/web/', 'apps/web/src/app/**'],
      ['apps/web', 'apps/web/src/a.ts'],
      ['hub/**', 'hub/lib/store.mjs'],
      ['src/*.js', 'src/a.js'],
      ['**/*.test.mjs', 'hub/tests/a.test.mjs'],
      ['app/{models,services}/audit/**', 'app/services/audit/x.rb'],
      ['ops/outbox_*', 'ops/outbox_relay.rb'],
      ['./src\\a.js', '`src/a.js` — entrada'],
    ]) assert.ok(collide(a, b), `${a} x ${b}`);
  });

  it('separate places do not collide', () => {
    for (const [a, b] of [
      ['apps/web/', 'apps/website/a.ts'],
      ['src/a.js', 'src/a.json'],
      ['src/*.js', 'src/lib/a.mjs'],
      ['src/*.js', 'src/*.css'],
      ['app/{models,services}/audit/**', 'app/{models,services}/ops/**'],
      ['alerts/{raise,auto_resolve}*', 'alerts/resolve*'],
      ['app/[id]/page.tsx', 'app/new/page.tsx'],
    ]) assert.equal(collide(a, b), false, `${a} x ${b}`);
  });

  it('two patterns that could meet collide, and what cannot be read exactly is read wider', () => {
    const many = `{${Array.from({ length: 40 }, (_, i) => `f${i}`).join(',')}}`;
    for (const [a, b] of [
      ['src/**/a.js', 'src/lib/**'],
      ['src/a*', 'src/*b'],
      ['src/*', 'src/lib/a.js'],
      ['src/foo**bar.js', 'src/foo/x/bar.js'],
      ['src/{a, b}/**', 'src/b/x.js'],
      [`src/${many}.js`, 'src/f39.js'],
      [`src/{${'x'.repeat(400)},b}`, 'src/b'],
      ['Src/A.js', 'src/a.js'],
      ['src/lib/../a.js', 'src/a.js'],
      ['.', 'src/a.js'],
      ['`src/a.js` (novo), `src/b.js`', 'src/b.js'],
      ['src/a.js (novo)', 'src/a.js'],
      ['src/a.js, src/b.js', 'src/b.js'],
      ['src/a.js:10-20', 'src/a.js'],
      ['src/{a,b', 'src/a'],
      ['src/{a,b/{c,d}}/x', 'src/b/d/x'],
    ]) assert.ok(collide(a, b), `${a} x ${b}`);
  });

  it('never calls two patterns free when one real path belongs to both', () => {
    const parts = ['a', 'b', '*', '**', 'a*', '{a,b}', '{a,{b,ab}}', '?'];
    const patterns = parts.flatMap((x) => [x, ...parts.flatMap((y) => [`${x}/${y}`, `${x}/${y}/b`])]);
    const names = ['a', 'b', 'ab'];
    const paths = names.flatMap((x) => [x, ...names.flatMap((y) => [`${x}/${y}`, ...names.map((z) => `${x}/${y}/${z}`)])]);
    const covers = patterns.map((p) => paths.filter((path) => scopeMatch([p], path) >= 0));
    let shared = 0;
    patterns.forEach((p, i) => patterns.forEach((q, j) => {
      const meet = covers[i].find((path) => covers[j].includes(path));
      if (!meet) return;
      shared += 1;
      assert.ok(collidingFiles([p], [q]).length > 0, `${p} x ${q} meet in ${meet}`);
    }));
    assert.ok(shared > 1000);
  });

  it('a declared file that is only a note collides with nothing', () => {
    assert.deepEqual(collidingFiles(['TBD: @tech-lead', ''], ['src/**']), []);
    assert.deepEqual(collidingFiles(undefined, ['src/**']), []);
  });
});

describe('who holds the files', () => {
  it('a card holds its files from the start until it is committed', () => {
    const mine = card('b', ['hub/lib/store.mjs']);
    const holds = (status) => findFileOverlaps(mine, [mine, card('a', ['hub/**'], { status })]);
    for (const status of ['IN_PROGRESS', 'IN_REVIEW', 'READY_TO_COMMIT']) {
      assert.deepEqual(holds(status), [{ taskId: 'a', title: 'Card a', files: ['hub/**'] }], status);
    }
    for (const status of ['PLANNING', 'COMMITTED', 'SHIPPED', 'CANCELLED', 'SUPERSEDED']) assert.deepEqual(holds(status), [], status);
  });

  it('an archived card holds nothing, whatever its status', () => {
    for (const status of ['IN_PROGRESS', 'IN_REVIEW', 'READY_TO_COMMIT']) {
      const gone = card('a', ['src/a.js'], { status, meta: { archived: true } });
      assert.deepEqual(findFileOverlaps(card('bb', ['src/a.js']), [gone]), []);
    }
  });

  it('a parent card and its child do not hold each other', () => {
    const parent = card('pai', ['hub/**'], { status: 'IN_PROGRESS' });
    const child = card('filho', ['hub/lib/a.mjs'], { status: 'IN_PROGRESS', meta: { parentTaskId: 'pai' } });
    assert.deepEqual(findFileOverlaps(child, [parent, child]), []);
    assert.deepEqual(findFileOverlaps(parent, [parent, child]), []);
  });

  it('a main card holds no file of another family and waits for none, but its subtasks hold each other', () => {
    const main = card('pai', ['hub/**'], { status: 'IN_REVIEW' });
    const one = card('um', ['hub/lib/a.mjs'], { status: 'IN_PROGRESS', meta: { parentTaskId: 'pai' } });
    const two = card('dois', ['hub/lib/**'], { meta: { parentTaskId: 'pai' } });
    const outside = card('fora', ['hub/web/a.js'], { status: 'IN_PROGRESS' });
    const all = [main, one, two, outside];
    assert.deepEqual(findFileOverlaps(outside, all), []);
    assert.deepEqual(findFileOverlaps(main, all), []);
    assert.deepEqual(findFileOverlaps(two, all).map((o) => o.taskId), ['um']);
  });

  it('a card somebody works on keeps its files when it gets a subtask, but not from that subtask', () => {
    const child = card('um', ['hub/lib/a.mjs'], { status: 'IN_PROGRESS', meta: { parentTaskId: 'pai' } });
    const outside = card('fora', ['hub/web/a.js'], { status: 'IN_PROGRESS' });
    for (const work of [{ lock: { agent: '@developer' } }, { activeRun: { runId: 'run-1' } }]) {
      const main = card('pai', ['hub/**'], { status: 'IN_PROGRESS', ...work });
      const all = [main, child, outside];
      assert.deepEqual(findFileOverlaps(outside, all).map((o) => o.taskId), ['pai']);
      assert.deepEqual(findFileOverlaps(main, all).map((o) => o.taskId), ['fora']);
      assert.deepEqual(findFileOverlaps(child, all), []);
    }
  });

  it('a card does not come back to review while another one holds its files', () => {
    const back = card('a', ['hub/lib/'], { status: 'BLOCKED', blockedFrom: 'IN_REVIEW' });
    const other = card('b', ['hub/lib/a.mjs'], { status: 'IN_PROGRESS' });
    assert.equal(validateTransition(back, { toStatus: 'IN_REVIEW' }, { allTasks: [back, other] }).code, 'FILE_CONFLICT');
    assert.equal(validateTransition(back, { toStatus: 'IN_REVIEW' }, { allTasks: [back] }).ok, true);
  });
});

describe('planParallel', () => {
  it('groups the free cards in queue order and says what holds each of the others', () => {
    const plan = planParallel([
      card('running', ['infra/'], { status: 'IN_REVIEW' }),
      card('low', ['apps/web/src/app/**'], { meta: { priority: 'P3' } }),
      card('high', ['apps/web/'], { meta: { priority: 'P0' } }),
      card('api', ['apps/api/**']),
      card('infra', ['infra/aws/**']),
      card('later', ['docs/a.md'], { meta: { dependsOn: ['api'] } }),
    ]);
    assert.deepEqual(plan.group.map((c) => c.taskId), ['high', 'api']);
    const out = Object.fromEntries(plan.out.map((c) => [c.taskId, c]));
    assert.deepEqual(Object.keys(out).sort(), ['infra', 'later', 'low']);
    assert.deepEqual(out.low.heldBy, [{ taskId: 'high', title: 'Card high', files: ['apps/web/'] }]);
    assert.match(out.low.reasons[0], /Card high.*apps\/web\//);
    assert.deepEqual(out.infra.heldBy, [{ taskId: 'running', title: 'Card running', files: ['infra/'] }]);
    assert.deepEqual(out.later.heldBy, [{ taskId: 'api', title: 'Card api', files: [] }]);
    for (const c of plan.out) assert.ok(c.reasons.length > 0 && c.reasons.every(Boolean), c.taskId);
  });

  it('a card without files never enters, even alone', () => {
    const plan = planParallel([
      card('none', []),
      card('note', ['TBD: @tech-lead']),
      card('pending', [], { filesPending: '@tech-lead' }),
    ]);
    assert.deepEqual(plan.group, []);
    assert.deepEqual(plan.out.map((c) => [c.taskId, c.reasons]).sort(), [
      ['none', ['Nenhum arquivo declarado']],
      ['note', ['Nenhum arquivo declarado']],
      ['pending', ['Falta detalhar os arquivos']],
    ]);
  });
});

describe('store', () => {
  it('refuses to start or claim a card whose folder is held by a card in review, and frees it after', () => {
    const store = createStore(temp());
    const a = store.createTask(base('Alfa', { files: ['apps/web/'] }));
    const b = store.createTask(base('Beta', { files: ['apps/web/src/app/**'] }));
    assert.deepEqual(store.getParallel().group.map((c) => c.taskId), [a.id]);

    store.moveTask(a.id, { toStatus: 'IN_PROGRESS', actor: '@developer' });
    store.moveTask(a.id, { toStatus: 'IN_REVIEW', actor: '@developer' });
    const conflict = (err) => err instanceof StoreError && err.code === 'FILE_CONFLICT' && err.message.includes(a.id);
    assert.throws(() => store.moveTask(b.id, { toStatus: 'IN_PROGRESS', actor: '@developer' }), conflict);
    assert.throws(() => store.claimTask(b.id, { agent: '@developer' }), conflict);
    assert.equal(store.getParallel().out[0].heldBy[0].taskId, a.id);

    store.moveTask(a.id, { toStatus: 'CANCELLED', actor: 'user' });
    assert.deepEqual(store.getParallel().group.map((c) => c.taskId), [b.id]);
  });
});
