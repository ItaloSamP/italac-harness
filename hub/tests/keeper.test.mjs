import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { diagnose, explainError } from '../lib/keeper.mjs';
import { createStore, validateTaskContent } from '../lib/store.mjs';
import { createTracker } from '../lib/tracker.mjs';
import { createReloadGuard } from '../web/session.js';
import { base, cleanups, git, repo, temp } from './helpers.mjs';

const tasksOf = (dir) => diagnose({ tasks: createStore(dir).listTasks(), fileExists: (p) => existsSync(join(dir, p)) });

describe('a card cannot be created broken', () => {
  it('refuses a card the validator would reject and writes nothing', () => {
    const dir = temp();
    const store = createStore(dir);
    assert.throws(() => store.createTask(base('Alfa', { problem: 'usar <nome do arquivo>' })), { code: 'TASK_INVALID' });
    assert.throws(() => store.createTask(base('Alfa', { acceptanceCriteria: ['TODO decidir'] })), { code: 'TASK_INVALID' });
    assert.equal(existsSync(join(dir, '.specs/tasks')) ? readdirSync(join(dir, '.specs/tasks')).length : 0, 0);
  });

  it('refuses an edit that would break a valid card', () => {
    const store = createStore(temp());
    const t = store.createTask(base('Alfa'));
    assert.throws(() => store.updateTask(t.id, { files: [] }), { code: 'TASK_INVALID' });
    assert.deepEqual(store.getTask(t.id).files, ['src/alfa.js']);
  });

  it('files not known yet: the card is valid, says so, and cannot start until they are named', () => {
    const dir = temp();
    const store = createStore(dir);
    const t = store.createTask(base('Alfa', { files: [] }));
    assert.equal(t.valid, true);
    assert.deepEqual(t.files, []);
    assert.match(t.filesPending, /@tech-lead/);
    assert.throws(() => store.moveTask(t.id, { toStatus: 'IN_PROGRESS' }), { code: 'FILES_PENDING' });
    assert.throws(() => store.claimTask(t.id, { agent: '@developer' }), { code: 'FILES_PENDING' });
    assert.equal(tasksOf(dir)[0].code, 'files_pending');
    const cli = spawnSync(process.execPath, [join(repo, 'scripts/validate-task.mjs'), join(dir, t.filePath)], { encoding: 'utf8' });
    assert.equal(cli.status, 1, 'the check that runs before /build still refuses it');
    assert.match(cli.stdout, /is TBD/);
    const byHand = readFileSync(join(dir, t.filePath), 'utf8').replace(/## Files\n[^\n]*\n/, '## Files\nA definir no /blueprint.\n');
    assert.deepEqual([validateTaskContent(byHand).valid, validateTaskContent(byHand).filesPending], [true, 'A definir no /blueprint.']);
    store.updateTask(t.id, { files: ['src/a.js'] });
    assert.equal(store.moveTask(t.id, { toStatus: 'IN_PROGRESS' }).status, 'IN_PROGRESS');
    const started = readFileSync(join(dir, t.filePath), 'utf8').replace('- `src/a.js`', '- TBD: alguém');
    assert.equal(validateTaskContent(started).valid, false, 'TBD is only for planned cards');
  });
});

describe('board keeper', () => {
  it('explains each card: why, what is missing, who acts', () => {
    const dir = temp();
    const store = createStore(dir);
    const a = store.createTask(base('Alfa'));
    const twin = store.createTask(base('alfa!', { files: ['src/z.js'] }));
    const b = store.createTask(base('Beta', { dependsOn: [a.id] }));
    const lost = store.createTask(base('Gama', { dependsOn: ['task-nao-existe'] }));
    const alone = store.createTask(base('Delta', { assignee: null }));
    const empty = store.createTask({ title: 'Vazio', quickCreate: true, assignee: '@developer' });
    const bad = store.createTask(base('Quebrado'));
    writeFileSync(join(dir, bad.filePath), readFileSync(join(dir, bad.filePath), 'utf8').replace(/## Files\n[\s\S]*?\n\n/, '## Files\n\n'));
    const by = new Map(tasksOf(dir).map((d) => [d.taskId, d]));
    assert.equal(by.get(a.id).code, 'ready');
    assert.equal(by.get(twin.id).code, 'duplicate');
    assert.equal(by.get(b.id).code, 'dep_waiting');
    assert.equal(by.get(b.id).kind, 'wait');
    assert.equal(by.get(b.id).who, '@developer');
    assert.equal(by.get(lost.id).code, 'dep_missing');
    assert.equal(by.get(lost.id).options[0].dep, 'task-nao-existe');
    assert.equal(by.get(alone.id).code, 'no_agent');
    assert.equal(by.get(empty.id).code, 'empty');
    assert.equal(by.get(bad.id).code, 'invalid');
    assert.match(by.get(bad.id).missing, /Files/);
    for (const d of by.values()) for (const k of ['why', 'missing', 'who', 'action']) assert.ok(d[k], `${d.code}.${k}`);
  });

  it('sees dependencies in a circle', () => {
    const dir = temp();
    const store = createStore(dir);
    const a = store.createTask(base('Alfa'));
    const b = store.createTask(base('Beta', { dependsOn: [a.id] }));
    store.updateTask(a.id, { dependsOn: [b.id] });
    assert.deepEqual(tasksOf(dir).map((d) => d.code), ['dep_cycle', 'dep_cycle']);
  });

  it('every validator message has a plain Portuguese version', () => {
    for (const file of ['', '# Task: x\n## Status: NADA\n## Files\n- TBD: x\n', '# Task: x\n## Status: COMMITTED\n## Problem\n<por fazer>\n## Acceptance criteria\n- [ ] TODO\n- [x] a — evidence:\n## Files\n- a.js\n## Slices\n| S1 | a.js |\n| S2 | a.js |\n']) {
      for (const e of validateTaskContent(file).errors) assert.notEqual(explainError(e), e);
    }
  });

  it('applies the safe fix once, records it, and undo is final', async () => {
    const dir = temp();
    git(dir, 'init', '-q');
    const store = createStore(dir);
    const old = store.createTask(base('Velho'));
    const next = store.createTask(base('Novo'));
    const user = store.createTask(base('Depende', { dependsOn: [old.id] }));
    const held = store.createTask(base('Preso'));
    store.claimTask(held.id, { agent: '@developer' });
    store.updateTask(held.id, { dependsOn: [old.id] });
    store.moveTask(old.id, { toStatus: 'SUPERSEDED', supersededBy: next.id });
    const tracker = createTracker({ store });
    cleanups.push(() => tracker.stop());
    await tracker.scan();
    assert.deepEqual(store.getTask(user.id).meta.dependsOn, [next.id]);
    assert.deepEqual(store.getTask(held.id).meta.dependsOn, [old.id], 'a card somebody holds is not edited');
    const [e] = tracker.list({ taskId: user.id });
    assert.equal(e.source, 'keeper');
    tracker.undo(e.id);
    await tracker.scan();
    assert.deepEqual(store.getTask(user.id).meta.dependsOn, [old.id]);
  });
});

describe('web modules', () => {
  it('every file of the page parses', () => {
    for (const f of readdirSync(join(repo, 'hub/web')).filter((x) => x.endsWith('.js'))) {
      const r = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: readFileSync(join(repo, 'hub/web', f), 'utf8'), encoding: 'utf8' });
      assert.equal(r.status, 0, `${f}: ${r.stderr}`);
    }
  });

  it('createReloadGuard re-checks hasUnsaved() after await isUp() before reloading', async () => {
    let dirty = false;
    let reloads = 0;
    let announcements = 0;
    const queued = [];
    let resolveUp;
    const guard = createReloadGuard({
      hasUnsaved: () => dirty,
      isUp: () => new Promise((r) => { resolveUp = r; }),
      reload: () => { reloads += 1; },
      announce: () => { announcements += 1; },
      wait: (fn) => queued.push(fn),
    });

    guard('boot-1');
    guard('boot-2');
    assert.equal(queued.length, 1);

    // Start attempt while clean; user starts typing before isUp() resolves
    const firstAttempt = queued.shift()();
    dirty = true;
    resolveUp(true);
    await firstAttempt;

    assert.equal(reloads, 0, 'must not reload when form became dirty during isUp()');
    assert.equal(announcements, 1);
    assert.equal(queued.length, 1);

    // Once saved, the next attempt reloads cleanly
    dirty = false;
    const secondAttempt = queued.shift()();
    resolveUp(true);
    await secondAttempt;
    assert.equal(reloads, 1);
  });
});
