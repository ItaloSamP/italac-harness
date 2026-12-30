// F1c: grouping the loose cards of a board from a written plan, with a rehearsal and a way back.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { applyRegroup, planRegroup, undoRegroup } from '../lib/regroup.mjs';
import { StoreError, createStore } from '../lib/store.mjs';
import { base, repo, runNode, temp, write } from './helpers.mjs';

const family = (key, children, extra = {}) => ({ key, title: `Entrega ${key}`, problem: `Os cartões de ${key} estão soltos`, proof: 'teste do conjunto', acceptanceCriteria: ['o conjunto responde 200'], children, ...extra });
const makePlan = (families, leaveAlone = []) => ({ version: 1, families, leaveAlone });

/** Every file under .specs, by path and hash. */
function snapshot(dir, filter = () => true) {
  const out = {};
  for (const e of readdirSync(join(dir, '.specs'), { recursive: true, withFileTypes: true })) {
    const path = join(e.parentPath, e.name);
    if (e.isFile() && filter(path)) out[path.slice(dir.length)] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return out;
}
const parents = (store) => Object.fromEntries(store.listTasks().map((t) => [t.id, t.meta.parentTaskId]));
const cards = (dir) => snapshot(dir, (p) => p.endsWith('.md'));
const codeIs = (code) => (err) => err instanceof StoreError && err.code === code;

/** a, b, c loose; mid holds kid1 and kid2, as core-01 does in the real board; note stays loose. */
function project() {
  const dir = temp();
  const store = createStore(dir);
  const make = (title, extra) => store.createTask(base(title, extra)).id;
  const ids = { a: make('A'), b: make('B'), c: make('C'), mid: make('Mid'), note: make('Note') };
  ids.kid1 = make('Kid1', { parentTaskId: ids.mid, dependsOn: [ids.mid] });
  ids.kid2 = make('Kid2', { parentTaskId: ids.mid });
  const plan = makePlan([family('contas', [ids.a, ids.b]), family('base', [ids.c, ids.mid, ids.kid1, ids.kid2])], [ids.note]);
  return { dir, store, ids, plan };
}

describe('regroup, rehearsal', () => {
  it('changes no byte and shows column, moves and the new count', () => {
    const { dir, store, ids, plan } = project();
    store.moveTask(ids.a, { toStatus: 'IN_PROGRESS' });
    const before = snapshot(dir);
    const r = planRegroup(store, plan);
    assert.deepEqual(snapshot(dir), before);
    assert.deepEqual([r.before, r.after], [7, 3]);
    const [contas, core] = r.families;
    assert.deepEqual([contas.mainId, contas.lane, contas.join.length], [null, 'in_progress', 2]);
    assert.equal(core.lane, 'planned');
    assert.deepEqual(core.join.find((c) => c.id === ids.kid1), { id: ids.kid1, from: ids.mid });
    assert.deepEqual(core.skipped, [], 'a card whose subtasks come along can become a subtask');
  });

  it('refuses the plan with every reason at once', () => {
    const { store, ids } = project();
    const reasons = (plan) => {
      try {
        planRegroup(store, plan);
      } catch (err) {
        assert.equal(err.code, 'REGROUP_INVALID');
        return err.details.errors.join('\n');
      }
      return assert.fail('accepted');
    };
    const text = reasons(makePlan([family('x', [ids.a, 'task-ghost']), family('y', [ids.a], { acceptanceCriteria: [] }), family('z', [ids.b], { acceptanceCriteria: ['  '] }), family('z', [])]));
    assert.match(text, /task-ghost não existe/);
    assert.match(text, new RegExp(`${ids.a} aparece duas vezes`));
    assert.match(text, /y: falta ao menos um critério/);
    assert.match(text, /z: um critério está vazio/);
    assert.match(text, /z: chave repetida/);
    assert.match(text, /nenhum cartão listado/);
    assert.match(reasons(makePlan([family('x', [ids.a])])), new RegExp(`${ids.b} está no quadro e não está no plano`));
    assert.match(reasons(makePlan([family('x', [ids.a], { problem: 'texto\n## Files\n- x' })])), /problema tem marcação/);
    assert.match(reasons(makePlan([family('x', [ids.a], { proof: 'TBD' })])), /prova ainda está por definir/);
    assert.match(reasons({ families: [] }), /O plano precisa ser/);
    assert.match(reasons(makePlan([family('../x', [ids.a])])), /a chave usa/);
  });

  it('refuses a main card that cannot hold subtasks', () => {
    const { store, plan } = project();
    const main = store.createTask(base('Main', { labels: ['familia-contas'] }));
    store.moveTask(main.id, { toStatus: 'CANCELLED' });
    assert.throws(() => planRegroup(store, plan), (err) => codeIs('REGROUP_INVALID')(err) && /não pode receber subtarefas/.test(err.message));
  });

  it('an unreadable board is never taken for an empty one', () => {
    const { store, plan } = project();
    writeFileSync(store.boardPath, '<<<<<<<');
    assert.throws(() => planRegroup(store, plan), codeIs('BOARD_UNREADABLE'));
  });
});

describe('regroup, apply', () => {
  it('links the cards, keeps every existing task file and writes two activity lines per family', () => {
    const { dir, store, ids, plan } = project();
    const files = cards(dir);
    const board = readFileSync(store.boardPath, 'utf8');
    const activity = store.readBoard().activity.length;
    const r = applyRegroup(store, plan);
    const now = cards(dir);
    for (const [path, hash] of Object.entries(files)) assert.equal(now[path], hash, path);
    assert.equal(Object.keys(now).length, Object.keys(files).length + 2);
    assert.equal(store.readBoard().activity.length - activity, 4);
    assert.equal(readFileSync(join(dir, r.backup), 'utf8'), board);
    assert.deepEqual([r.before, r.after], [7, 3]);

    const [contas, core] = r.families.map((f) => store.getTask(f.mainId));
    assert.deepEqual([store.getTask(ids.a).meta.parentTaskId, store.getTask(ids.kid1).meta.parentTaskId, store.getTask(ids.mid).meta.parentTaskId], [contas.id, core.id, core.id]);
    assert.deepEqual(store.getTask(ids.kid1).meta.dependsOn, [ids.mid], 'the dependency between siblings stays');
    assert.equal(store.getTask(ids.note).meta.parentTaskId, null);
    assert.equal(contas.valid, true);
    assert.deepEqual(contas.files, [`.specs/tasks/${contas.id}.md`]);
    assert.deepEqual(contas.meta.labels, ['familia-contas']);
  });

  it('a second run changes nothing', () => {
    const { dir, store, plan } = project();
    applyRegroup(store, plan);
    const before = snapshot(dir);
    const r = applyRegroup(store, plan);
    assert.equal(r.code, null);
    assert.deepEqual([r.before, r.after], [3, 3]);
    assert.deepEqual(snapshot(dir), before);
  });

  it('applies one family at a time', () => {
    const { store, ids, plan } = project();
    applyRegroup(store, plan, { family: 'contas' });
    assert.equal(store.getTask(ids.c).meta.parentTaskId, null);
    assert.ok(store.getTask(ids.a).meta.parentTaskId);
    assert.equal(applyRegroup(store, plan).families[0].join.length, 0);
    assert.throws(() => applyRegroup(store, plan, { family: 'nada' }), codeIs('REGROUP_INVALID'));
  });

  it('leaves a claimed card out, and its parent with it; the next run includes them', () => {
    const { store, ids, plan } = project();
    store.acquireLock(ids.b, { agent: '@developer' });
    store.acquireLock(ids.kid1, { agent: '@developer' });
    const r = applyRegroup(store, plan);
    assert.deepEqual(r.families.map((f) => f.skipped.map((s) => s.id)), [[ids.b], [ids.kid1, ids.mid]]);
    assert.match(r.families[0].skipped[0].reason, /em uso por @developer/);
    for (const id of [ids.b, ids.kid1]) store.releaseLock(id, { force: true });
    const again = applyRegroup(store, plan);
    assert.deepEqual(again.families.map((f) => f.mainId), r.families.map((f) => f.mainId), 'no main card is repeated');
    assert.deepEqual([again.before, again.after], [6, 3]);
  });

  it('creates no main card when every card of the family is in use', () => {
    const { dir, store, ids, plan } = project();
    for (const id of [ids.a, ids.b]) store.acquireLock(id, { agent: '@developer' });
    const count = Object.keys(cards(dir)).length;
    applyRegroup(store, plan, { family: 'contas' });
    assert.equal(Object.keys(cards(dir)).length, count);
  });

  it('an interruption between creating the main card and linking is settled by running again', () => {
    const { store, ids, plan } = project();
    const broken = { ...store, assignFamily: () => { throw new Error('power cut'); } };
    assert.throws(() => applyRegroup(broken, plan), /power cut/);
    const before = store.listTasks().length;
    assert.equal(store.getTask(ids.a).meta.parentTaskId, null);
    const r = applyRegroup(store, plan);
    assert.equal(store.listTasks().length, before + 1, 'only the second family is new');
    assert.equal(store.getTask(ids.a).meta.parentTaskId, r.families[0].mainId);
    const undone = undoRegroup(store, r.code);
    assert.equal(undone.archived.length, 2, 'the one made by the interrupted run too');
  });

  it('refuses while another live hub tracks the project; an old lock does not count', () => {
    const { dir, store, plan } = project();
    const lock = (at) => write(dir, '.specs/logs/hub/tracker.lock', JSON.stringify({ pid: process.ppid, at }));
    lock(new Date().toISOString());
    const before = snapshot(dir);
    assert.throws(() => applyRegroup(store, plan), codeIs('HUB_RUNNING'));
    assert.throws(() => undoRegroup(store, '1'), codeIs('HUB_RUNNING'));
    assert.equal(planRegroup(store, plan).hubPid, process.ppid);
    assert.deepEqual(snapshot(dir), before);
    lock(new Date(Date.now() - 3600_000).toISOString());
    assert.ok(applyRegroup(store, plan).code);
  });
});

describe('regroup, undo', () => {
  it('gives back the same parent to every card and archives the empty main cards', () => {
    const { store, plan } = project();
    const before = parents(store);
    const { code, families } = applyRegroup(store, plan);
    const r = undoRegroup(store, code);
    assert.deepEqual(r.archived, families.map((f) => f.mainId));
    const now = parents(store);
    for (const [id, parent] of Object.entries(before)) assert.equal(now[id], parent, id);
    assert.deepEqual(undoRegroup(store, code), { returned: [], skipped: [], archived: [], kept: [] });
    assert.notEqual(applyRegroup(store, plan).code, null, 'the plan can be applied again');
  });

  it('skips the card that moved later and keeps an edited main card', () => {
    const { store, ids, plan } = project();
    const { code, families } = applyRegroup(store, plan);
    const [contas, core] = families.map((f) => f.mainId);
    store.updateTask(ids.a, { parentTaskId: core });
    store.updateTask(contas, { problem: 'Outro texto' });
    const r = undoRegroup(store, code);
    assert.deepEqual(r.skipped, [{ id: ids.a, reason: `mudou depois: está em ${core}` }]);
    assert.deepEqual(r.kept.map((k) => k.id), [contas, core]);
    assert.equal(store.getTask(ids.a).meta.parentTaskId, core);
    assert.equal(store.getTask(ids.b).meta.parentTaskId, null);
  });

  it('refuses an unknown code and never replaces an unreadable undo file', () => {
    const { dir, store, plan } = project();
    assert.throws(() => undoRegroup(store, '1'), codeIs('UNDO_NOT_FOUND'));
    write(dir, '.specs/logs/regroup-undo.json', '{');
    assert.throws(() => applyRegroup(store, plan), codeIs('UNDO_UNREADABLE'));
    unlinkSync(join(dir, '.specs/logs/regroup-undo.json'));
    assert.ok(applyRegroup(store, plan).code);
  });
});

describe('hub.mjs regroup', () => {
  const run = (dir, ...args) => runNode(join(repo, 'scripts/hub.mjs'), 'regroup', '--root', dir, ...args);

  it('rehearses by default, applies on request and undoes by code', async () => {
    const { dir, store, plan } = project();
    write(dir, '.specs/hub/regroup.json', JSON.stringify(plan));
    const file = ['--file', '.specs/hub/regroup.json'];
    const before = snapshot(dir);
    const dry = await run(dir, ...file);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /7 -> 3 cartões/);
    assert.match(dry.stdout, /nada foi gravado/);
    assert.equal((await run(dir, ...file, '--apply', '--dry-run')).status, 0);
    assert.deepEqual(snapshot(dir), before);

    const links = parents(store);
    const done = JSON.parse((await run(dir, ...file, '--apply', '--json')).stdout);
    assert.equal(done.applied, true);
    assert.ok(existsSync(join(dir, done.backup)));
    const undone = await run(dir, '--undo', done.code);
    assert.equal(undone.status, 0, undone.stderr);
    for (const [id, parent] of Object.entries(links)) assert.equal(parents(store)[id], parent);
  });

  it('fails with the reasons when the plan is wrong', async () => {
    const { dir, ids } = project();
    write(dir, 'plan.json', JSON.stringify(makePlan([family('x', [ids.a])])));
    const r = await run(dir, '--file', 'plan.json');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /não está no plano/);
    assert.equal((await run(dir)).status, 1);
  });
});
