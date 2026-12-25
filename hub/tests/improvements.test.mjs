import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { assertClosable, cardStateIn, createImprovementCard, listImprovements } from '../lib/improvements.mjs';
import { createStore } from '../lib/store.mjs';
import { createServer } from '../server.mjs';
import { base, cleanups, commitAll, git, harnessAndProject, rule, runNode, temp, write } from './helpers.mjs';

describe('improvement loop', () => {
  it('turns an incident of a project into one harness card, and closes it only with proof in both places', async () => {
    const { harness, app, sync, workspaces } = harnessAndProject();
    write(app, '.specs/harness/incidents.jsonl', `${JSON.stringify({ type: 'occurrence', key: 'rule-gap', layer: 'rule', what: 'A regra deixou passar', where: rule, date: '2026-12-20' })}\n`);
    createStore(app).createTask(base('Produto'));
    const hub = createServer({ rootDir: app, workspacesDir: dirname(app), pinnedRoots: [], harnessRootDir: harness, port: 0, tracking: false, skipCliCheck: true });
    const { port } = await hub.start();
    cleanups.push(() => hub.stop());
    const call = (method, path, body) => new Promise((ok, fail) => {
      const req = http.request({ host: '127.0.0.1', port, method, path, headers: { 'content-type': 'application/json' } }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => ok({ status: res.statusCode, body: JSON.parse(text) }));
      });
      req.on('error', fail);
      req.end(body ? JSON.stringify(body) : undefined);
    });

    // a second worktree of the same project carries the same log
    cpSync(app, join(dirname(app), 'app-v2'), { recursive: true });
    const shared = (await call('GET', '/api/improvements')).body.items[0];
    assert.deepEqual([shared.projects, shared.count], [['app', 'app-v2'], 1]);
    // a worktree of the harness is not a project to sync
    mkdirSync(join(dirname(app), 'app-v2', 'evals', 'scripts'), { recursive: true });
    writeFileSync(join(dirname(app), 'app-v2', 'evals', 'scripts', 'selftest.mjs'), '');
    assert.deepEqual((await call('GET', '/api/improvements')).body.targets.map((t) => t.name), ['app']);
    rmSync(join(dirname(app), 'app-v2'), { recursive: true, force: true });

    const first = (await call('GET', '/api/improvements')).body;
    assert.deepEqual(first.items.map((i) => [i.key, i.projects, i.card]), [['rule-gap', ['app'], null]]);
    const made = await call('POST', '/api/improvements', { key: 'rule-gap' });
    assert.equal(made.status, 201);
    assert.deepEqual(made.body.task.files, [rule]);
    assert.match(made.body.task.source, /Incidente: rule-gap[\s\S]*app \(1x/);
    assert.equal((await call('POST', '/api/improvements', { key: 'rule-gap' })).status, 409);
    assert.ok(existsSync(join(harness, made.body.task.filePath)), 'the card lives in the harness project');

    const id = made.body.task.id;
    const store = createStore(harness);
    store.moveTask(id, { toStatus: 'IN_PROGRESS' });
    store.moveTask(id, { toStatus: 'IN_REVIEW' });
    [0, 1].forEach((i) => store.toggleAc(id, i, { done: true, evidence: 'exit 0' }));
    store.updateTask(id, { reviewersApproved: ['@code-reviewer'] });
    store.moveTask(id, { toStatus: 'READY_TO_COMMIT' });
    write(harness, rule, 'v2\n');
    commitAll(harness, 'fix');
    store.moveTask(id, { toStatus: 'COMMITTED', actor: '@committer' });

    await call('POST', '/api/workspaces/select', { id: 'harness' });
    const ship = () => call('POST', `/api/tasks/${id}/move`, { toStatus: 'SHIPPED', confirmLevelC: true });
    const early = await ship();
    assert.equal(early.status, 422);
    assert.match(early.body.message, /gates do harness.*app: pendente/);
    assert.equal((await runNode(join(harness, 'scripts/gate.mjs'), '--root', harness)).status, 0);
    assert.match((await ship()).body.message, /app: pendente/);
    const synced = await sync();
    assert.equal(synced.status, 0, synced.stdout + synced.stderr);
    const item = (await call('GET', '/api/improvements')).body.items[0];
    assert.deepEqual([item.targets, item.canClose], [[{ name: 'app', state: 'in_sync' }], true]);
    assert.equal((await ship()).body.task.status, 'SHIPPED');

    const board = (await call('GET', '/api/board')).body.projects;
    assert.deepEqual(board.map((p) => p.name).sort(), ['app', 'harness']);
    assert.equal(board.find((p) => p.name === 'app').tasks[0].project.name, 'app');
    assert.equal((await call('GET', '/api/timeline')).status, 200);
  });

  it('a project change on a file of the card is a conflict; hub-only fixes need no sync', () => {
    const target = { files: [{ path: rule, kind: 'changed_in_target' }], lastSync: { ok: true } };
    assert.equal(cardStateIn({ status: 'COMMITTED', files: [rule] }, target), 'conflict');
    assert.equal(cardStateIn({ status: 'COMMITTED', files: ['hub/server.mjs'] }, target), 'not_applicable');
    assert.throws(() => createImprovementCard({ harnessRoot: temp(), workspaces: [], key: 'nada' }), { code: 'NOT_FOUND' });
  });

  it('a gate or a sync older than the fix does not close the card', async () => {
    const { harness, app, sync, workspaces } = harnessAndProject();
    const gate = () => runNode(join(harness, 'scripts/gate.mjs'), '--root', harness);
    const card = { status: 'COMMITTED', files: [rule] };
    const why = () => {
      try {
        assertClosable(card, { harnessRoot: harness, workspaces });
        return null;
      } catch (e) {
        assert.equal(e.code, 'NOT_PROVEN_EVERYWHERE');
        return e.message;
      }
    };
    assert.equal((await gate()).status, 0);
    assert.equal((await sync()).status, 0);
    assert.equal(why(), null);

    // The fix is committed and copied by hand: no drift, but nothing ran on it.
    write(harness, rule, 'v2\n');
    commitAll(harness, 'fix');
    write(app, rule, 'v2\n');
    assert.match(why() ?? 'closed', /gates do harness.*ok.*app: pendente/);
    assert.equal((await sync()).status, 0);
    assert.match(why() ?? 'closed', /^(?!.*app: pendente).*gates do harness.*ok/);
    write(harness, 'scripts/validate-task.mjs', '// not committed\n');
    assert.equal((await gate()).status, 0);
    assert.match(why() ?? 'closed', /gates do harness/, 'a run with uncommitted changes proves no commit');
    git(harness, 'checkout', '-q', '--', 'scripts');
    assert.equal((await gate()).status, 0);
    assert.equal(why(), null);

    // A later commit elsewhere does not make the proof old.
    write(harness, 'hub/lib/other.mjs', '// other\n');
    commitAll(harness, 'other');
    assert.equal(why(), null);
    // Files that no commit touches have no fix to prove.
    assert.throws(() => assertClosable({ status: 'COMMITTED', files: ['hub/never.mjs'] }, { harnessRoot: harness, workspaces }), { code: 'NOT_PROVEN_EVERYWHERE' });
  });

  it('a change in a pack file is seen by the card that names it by its harness path', async () => {
    const { harness, app, workspaces } = harnessAndProject();
    const source = 'optional/packs/demo/skills/demo/SKILL.md';
    write(harness, 'optional/packs/demo/pack.json', '{}\n');
    write(harness, source, 'v1\n');
    commitAll(harness, 'pack');
    write(app, '.claude/packs/demo.json', '{}\n');
    write(app, '.claude/skills/demo/SKILL.md', 'changed here\n');
    const [target] = listImprovements({ harnessRoot: harness, workspaces }).targets;
    assert.equal(cardStateIn({ status: 'COMMITTED', files: [source] }, target), 'conflict');
  });
});
