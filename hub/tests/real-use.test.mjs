// Defects found by using the hub for real: each test failed before its fix.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createRunner } from '../lib/runner.mjs';
import { createStore } from '../lib/store.mjs';
import { createTracker } from '../lib/tracker.mjs';
import { createServer } from '../server.mjs';
import * as ui from '../web/components.js';
import { computeDoR, toCreatePayload } from '../web/issue-template.js';
import { cleanups, git, project, repo, tempDir, write } from './tracker-helpers.mjs';

const web = join(repo, 'hub', 'web');
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
};

/** Boot id of the first event a page receives; null when the server is not answering. */
const bootIdOf = (url) =>
  new Promise((ok) => {
    const req = http.get(`${url}/api/events`, (res) => {
      let text = '';
      res.on('data', (c) => {
        text += c;
        const data = text.match(/event: connected\ndata: (.*)\n\n/);
        if (!data) return;
        req.destroy();
        ok(JSON.parse(data[1]).bootId);
      });
    });
    req.on('error', () => ok(null));
  });

async function hub(options = {}) {
  const dir = options.rootDir || tempDir();
  const server = createServer({ rootDir: dir, port: 0, skipCliCheck: true, githubToken: null, mockStepDelayMs: 1, tracking: false, ...options });
  const { url } = await server.start();
  cleanups.push(() => server.stop());
  const call = async (method, path, body) => {
    const res = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { dir, server, url, store: server.store, call };
}
const newCard = (store, extra = {}) =>
  store.createTask({ title: 'Um card', files: ['src/a.js'], acceptanceCriteria: ['imprime 1', 'imprime 2'], assignee: '@developer', problem: 'Falta imprimir', proof: 'node a.js', ...extra });
const inReview = (store, extra) => {
  const t = newCard(store, extra);
  store.moveTask(t.id, { toStatus: 'IN_PROGRESS' });
  store.moveTask(t.id, { toStatus: 'IN_REVIEW' });
  return t;
};
const page = { kanbanFilters: { quick: 'all' }, kanbanMode: 'pipeline', runs: {} };
const stateOf = (server, extra = {}) => ({ tasks: server.store.listTasks(), roster: [], config: {}, ...extra });

describe('1. the page follows the server', () => {
  it('each server start has its own boot id, the same for every page', async () => {
    const a = await hub();
    const b = await hub({ rootDir: a.dir });
    const [a1, a2, b1] = [await bootIdOf(a.url), await bootIdOf(a.url), await bootIdOf(b.url)];
    assert.ok(a1);
    assert.equal(a1, a2);
    assert.notEqual(a1, b1);
  });

  it('reloads after a restart, but waits for what is being typed and for a server that answers', async () => {
    const { createReloadGuard } = await import('../web/session.js');
    const log = [];
    const timers = [];
    let unsaved = true;
    let up = false;
    const onBoot = createReloadGuard({
      hasUnsaved: () => unsaved, isUp: async () => up, reload: () => log.push('reload'), announce: () => log.push('announce'), wait: (fn) => timers.push(fn),
    });
    const tick = () => timers.shift()();
    onBoot('a');
    onBoot('a');
    assert.equal(timers.length, 0, 'a reconnection to the same server reloads nothing');
    onBoot('b');
    onBoot('c');
    assert.equal(timers.length, 1, 'several restarts in a row are one reload');
    await tick();
    await tick();
    assert.deepEqual(log, ['announce'], 'said once, nothing lost');
    unsaved = false;
    await tick();
    assert.deepEqual(log, ['announce'], 'the server is still starting');
    up = true;
    await tick();
    assert.deepEqual(log, ['announce', 'reload']);
  });

  it('knows a field that was changed from one that was only rendered', async () => {
    const { fieldIsDirty } = await import('../web/session.js');
    const select = (index, marked) => ({ tagName: 'SELECT', selectedIndex: index, options: [0, 1, 2].map((i) => ({ defaultSelected: i === marked })) });
    assert.equal(fieldIsDirty({ tagName: 'INPUT', type: 'text', value: 'a', defaultValue: 'a' }), false);
    assert.equal(fieldIsDirty({ tagName: 'TEXTAREA', type: 'textarea', value: 'a', defaultValue: '' }), true);
    assert.equal(fieldIsDirty({ tagName: 'INPUT', type: 'checkbox', checked: true, defaultChecked: false, value: 'on', defaultValue: 'on' }), true);
    assert.equal(fieldIsDirty({ tagName: 'INPUT', type: 'search', value: 'x', defaultValue: '' }), false);
    assert.deepEqual([fieldIsDirty(select(1, 1)), fieldIsDirty(select(0, -1)), fieldIsDirty(select(2, 1))], [false, false, true]);
  });

  it('serve --watch restarts the server when hub code changes', { skip: !['win32', 'darwin'].includes(process.platform) && 'node --watch-path does not exist here' }, async () => {
    const copy = tempDir();
    for (const d of ['hub', 'scripts']) cpSync(join(repo, d), join(copy, d), { recursive: true });
    const rootDir = tempDir();
    const port = await new Promise((ok) => {
      const s = createNetServer().listen(0, '127.0.0.1', () => {
        const { port: p } = s.address();
        s.close(() => ok(p));
      });
    });
    const child = spawn(process.execPath, [join(copy, 'scripts', 'hub.mjs'), 'serve', '--watch', '--port', String(port), '--root', rootDir], { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let out = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (c) => (out += c));
    const exited = new Promise((ok) => child.on('exit', ok));
    cleanups.push(async () => {
      if (child.exitCode !== null) return;
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-child.pid, 'SIGKILL');
      await exited;
    });
    const url = `http://127.0.0.1:${port}`;
    const next = (known) => until(async () => {
      if (child.exitCode !== null) throw new Error(`serve ended: ${out}`);
      const id = await bootIdOf(url);
      return id && id !== known && id;
    }, 30_000);
    const first = await next();
    appendFileSync(join(copy, 'hub', 'web', 'styles.css'), '\n/* changed */\n');
    assert.notEqual(await next(first), first);
  });
});

describe('2. a card can start from the screen', () => {
  const model = (values = {}) => ({
    type: 'feature', title: 'Tarefa nova',
    values: { problem: 'Quem usa não vê o total da fatura', acceptance: ['Dado x, quando y, então z'], out_of_scope: 'nada mais', proof: 'node --test a', risks: { ids: ['none'], note: 'só texto' }, ...values },
    meta: { priority: 'P2', tier: 'T2', assignee: '@developer', environment: 'work', aiEngine: 'mock', labels: [], dependsOn: [], boardLane: 'planned' },
  });

  it('the form says ready only for a card that can start, and has the field that was missing', async () => {
    const { store } = await hub();
    for (const m of [model(), model({ files: 'src/a.js\n- src/b/**' })]) {
      const dor = computeDoR(m, []);
      const t = store.createTask(toCreatePayload(m));
      assert.equal(dor.done === dor.total, !t.filesPending);
    }
    const t = store.listTasks().find((x) => !x.filesPending);
    assert.deepEqual(t.files, ['src/a.js', 'src/b/**']);
    assert.equal(store.moveTask(t.id, { toStatus: 'IN_PROGRESS' }).status, 'IN_PROGRESS');
    for (const draft of ['feature', 'bug', 'spike', 'docs']) assert.match(ui.renderNewTaskModal({ roster: [] }, { type: draft }), /name="f_files"/);
  });

  it('an existing card without files has the field, and no path offers to run it before that', async () => {
    const { server, store, call } = await hub();
    const t = newCard(store, { files: [] });
    const drawer = () => ui.renderTaskDrawer(store.getTask(t.id), stateOf(server), page);
    assert.match(drawer(), /data-task-text="files"/);
    assert.match(drawer(), /data-action="run-task-now"[^>]*disabled/);
    assert.equal(ui.isTransitionAllowed(store.getTask(t.id), 'in_progress', 'IN_PROGRESS').allowed, false);
    const refused = await call('POST', `/api/tasks/${t.id}/run`, {});
    assert.deepEqual([refused.status, refused.body.error], [422, 'FILES_PENDING']);
    assert.equal((await call('PATCH', `/api/tasks/${t.id}`, { files: ['src/a.js'] })).status, 200);
    assert.doesNotMatch(drawer(), /data-action="run-task-now"[^>]*disabled/);
    assert.equal(ui.isTransitionAllowed(store.getTask(t.id), 'in_progress', 'IN_PROGRESS').allowed, true);
    assert.equal((await call('POST', `/api/tasks/${t.id}/run`, {})).status, 202);
  });
});

describe('3. the user approves a review', () => {
  it('approves once every criterion has evidence, and does not commit by itself', async () => {
    const { server, store, call } = await hub();
    const t = inReview(store, { sensitiveSurface: true });
    const button = () => ui.renderTaskDrawer(store.getTask(t.id), stateOf(server), page).match(/<button[^>]*data-action="approve-task"[^>]*>/)?.[0];
    assert.match(button(), /disabled/);
    const early = await call('POST', `/api/tasks/${t.id}/approve`, { by: 'user' });
    assert.deepEqual([early.status, early.body.error], [422, 'INCOMPLETE_ACS']);
    assert.deepEqual(store.getTask(t.id).meta.reviewersApproved, [], 'a refused approval leaves nothing behind');
    store.toggleAc(t.id, 0, { done: true, evidence: 'vi 1' });
    store.toggleAc(t.id, 1, { done: true, evidence: 'vi 2' });
    assert.doesNotMatch(button(), /disabled/);
    const done = await call('POST', `/api/tasks/${t.id}/approve`, { by: 'user' });
    assert.equal(done.status, 200);
    assert.deepEqual([done.body.task.status, done.body.task.meta.reviewersApproved], ['READY_TO_COMMIT', ['user']]);
  });

  it('the approval is for what was reviewed: work sent back needs a new one', async () => {
    const { store, call } = await hub();
    const t = inReview(store);
    for (const i of [0, 1]) store.toggleAc(t.id, i, { done: true, evidence: 'ok' });
    assert.equal((await call('POST', `/api/tasks/${t.id}/approve`, {})).status, 400, 'a call that names nobody is not the user');
    assert.equal((await call('POST', `/api/tasks/${t.id}/approve`, { by: 'user' })).status, 200);
    store.moveTask(t.id, { toStatus: 'IN_PROGRESS' });
    assert.deepEqual(store.getTask(t.id).meta.reviewersApproved, []);
    store.moveTask(t.id, { toStatus: 'IN_REVIEW' });
    assert.throws(() => store.moveTask(t.id, { toStatus: 'READY_TO_COMMIT' }), (e) => e.code === 'MISSING_APPROVALS');
  });

  it('a card that is not in review cannot be approved', async () => {
    const { store, call } = await hub();
    const t = newCard(store);
    assert.equal((await call('POST', `/api/tasks/${t.id}/approve`, { by: 'user' })).status, 422);
    assert.equal(store.getTask(t.id).status, 'PLANNING');
  });
});

describe('4. runs and gates say what happened', () => {
  const failing = "console.log('motivo real da falha'); process.exit(1);\n";

  it('a failed run stays on the card with its reason and log, also after a restart', async () => {
    const first = await hub();
    write(first.dir, 'scripts/validate-task.mjs', failing);
    const t = newCard(first.store);
    const { runId } = (await first.call('POST', `/api/tasks/${t.id}/run`, {})).body.run;
    await until(() => first.store.getTask(t.id).meta.lastRun);
    first.store.updateTask(t.id, { priority: 'P1' });
    const again = await hub({ rootDir: first.dir });
    const { body: state } = await again.call('GET', '/api/state');
    const card = state.tasks.find((x) => x.id === t.id);
    assert.deepEqual([card.meta.lastRun.status, card.meta.lastRun.runId], ['failed', runId]);
    assert.match(card.meta.lastRun.error, /motivo real da falha/);
    for (const html of [ui.renderTaskCard(card, state, page), ui.renderTaskDrawer(card, state, page)]) assert.match(html, /falhou[\s\S]*motivo real da falha/);
    const logs = await again.call('GET', `/api/runs/${runId}/logs`);
    assert.equal(logs.status, 200);
    assert.match(logs.body.content, /motivo real da falha/);
  });

  it('a log path written by hand in board.json does not read another file', async () => {
    const { dir, store, call } = await hub();
    const t = newCard(store);
    write(dir, '.specs/secret.log', 'segredo');
    const boardPath = join(dir, '.specs', 'hub', 'board.json');
    const board = JSON.parse(readFileSync(boardPath, 'utf8'));
    board.tasks[t.id].lastRun = { runId: 'run-1-abc', status: 'failed', logFile: '.specs/logs/../secret.log' };
    writeFileSync(boardPath, JSON.stringify(board));
    assert.equal((await call('GET', '/api/runs/run-1-abc/logs')).status, 404);
  });

  it('the reason of a real CLI is its exit code; what it said stays in the log, because the board goes to Git', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, '.specs', 'tasks'), { recursive: true });
    let spawned = 0;
    const spawnImpl = () => {
      spawned += 1;
      return spawn(process.execPath, ['-e', "console.error('credito esgotado'); process.exit(3)"], { stdio: ['pipe', 'pipe', 'pipe'] });
    };
    const locked = createRunner({ rootDir: dir, spawnImpl });
    assert.throws(
      () => locked.startRun({ task: { id: 'task-x', title: 'x' }, engine: 'claude' }),
      (e) => e.code === 'ENGINE_NOT_APPROVED' && e.statusCode === 403,
    );
    assert.equal(spawned, 0);
    const runner = createRunner({ rootDir: dir, spawnImpl, isEngineApproved: () => true, resolveBinaryImpl: async (binary) => ({ found: true, binary, prefixArgs: [] }) });
    const { runId } = runner.startRun({ task: { id: 'task-x', title: 'x' }, engine: 'claude' });
    await until(() => runner.getRun(runId).status !== 'running');
    assert.match(runner.getRun(runId).error, /código 3.*log/);
    assert.doesNotMatch(runner.getRun(runId).error, /credito/);
    assert.match(runner.getRunLogs(runId).content, /credito esgotado/);
  });

  it('the simulator never reads as finished work', async () => {
    const { runOutcome } = await import('../web/session.js');
    const { store, call } = await hub();
    const t = newCard(store);
    const { run } = (await call('POST', `/api/tasks/${t.id}/run`, {})).body;
    await until(() => store.getTask(t.id).meta.lastRun);
    const { body: state } = await call('GET', '/api/state');
    const { message } = state.activity.find((a) => a.type === 'run_completed');
    const outcome = runOutcome({ engine: 'mock', exitCode: 0, status: 'completed' });
    const text = ui.renderExecConsole(state, { ...page, consoleMode: 'expanded', runs: { [run.runId]: { ...run, status: 'finished', exitCode: 0, logs: [] } } });
    for (const said of [message, outcome.title, text]) {
      assert.match(said, /Simulação/);
      assert.doesNotMatch(said, /concluíd|is-done|badge-pass/i);
    }
    assert.notEqual(outcome.type, 'success');
    assert.equal(runOutcome({ engine: 'claude', exitCode: 0 }).type, 'success');
    assert.equal(runOutcome({ engine: 'mock', exitCode: 1 }).type, 'error');
  });

  it('no gate configured is not a success, and a failing gate is not either', async () => {
    const { gateOutcome } = await import('../web/session.js');
    const { dir, call } = await hub();
    cpSync(join(repo, 'scripts', 'gate.mjs'), join(dir, 'scripts', 'gate.mjs'));
    const none = await call('POST', '/api/gates/run', {});
    assert.deepEqual([none.status, none.body.error], [422, 'NO_GATES']);
    write(dir, 'CLAUDE.md', '## Verification\n\n| Gate | Command | Baseline |\n|---|---|---|\n| bom | `node -e 0` | exit0 |\n| ruim | `node -e "process.exit(1)"` | exit0 |\n');
    const both = gateOutcome((await call('POST', '/api/gates/run', {})).body);
    assert.equal(both.type, 'error');
    assert.match(both.message, /ruim/);
    assert.equal(gateOutcome((await call('POST', '/api/gates/run', { only: 'bom' })).body, 'bom').type, 'success');
  });
});

describe('5. what was typed is kept', () => {
  it('two criteria ticked at once from the same page are both saved', async () => {
    const { api } = await import('../web/api.js');
    const { url, store } = await hub();
    const t = newCard(store);
    const acs = t.acceptanceCriteria; // the page has not refreshed between the two clicks
    const real = globalThis.fetch;
    globalThis.fetch = (path, init) => real(url + path, init);
    try {
      await Promise.all([0, 1].map((i) => api.toggleCriterion(t.id, { index: i, done: true, evidence: `prova ${i}`, expectedText: acs[i].text })));
      assert.deepEqual(store.getTask(t.id).acceptanceCriteria.map((a) => [a.done, a.evidence]), [[true, 'prova 0'], [true, 'prova 1']]);
      store.updateTask(t.id, { acceptanceCriteria: ['outro critério', 'imprime 2'] });
      await assert.rejects(api.toggleCriterion(t.id, { index: 0, done: true, evidence: 'x', expectedText: acs[0].text }), (e) => e.status === 409);
      assert.equal(store.getTask(t.id).acceptanceCriteria[0].done, false);
    } finally {
      globalThis.fetch = real;
    }
  });

  it('a redraw of the card shows the evidence and the files being typed', async () => {
    const { draftKey } = await import('../web/session.js');
    const { server, store } = await hub();
    const t = newCard(store);
    const drafts = { [draftKey(t.id, 'ac', 'imprime 2')]: 'digitado <agora>', [draftKey(t.id, 'files')]: 'src/novo.js' };
    const html = ui.renderTaskDrawer(t, stateOf(server), { ...page, drafts });
    assert.match(html, /value="digitado &lt;agora&gt;" data-ac-evidence="1"/);
    assert.match(html, /data-task-text="files"[^>]*>src\/novo\.js</);
  });

  it('Esc, the backdrop and Cancel all go through the question', () => {
    const app = readFileSync(join(web, 'app.js'), 'utf8');
    const body = (start) => app.slice(app.indexOf(start), app.indexOf(start) + 260);
    for (const start of ["} else if (!el.modalBackdrop.hidden) {", "if (e.target === el.modalBackdrop) {", "case 'close-modal':"]) {
      assert.ok(app.includes(start), start);
      assert.match(body(start).split('\n').slice(0, 2).join('\n'), /dismissModal\(\)/);
    }
  });
});

describe('6. nothing invented, counters that agree', () => {
  it('what was left empty is written as a gap, and the board says so', async () => {
    const { dir, call } = await hub();
    const payload = toCreatePayload({ type: 'feature', title: 'Só o título', values: { acceptance: ['Dado x, quando y, então z'] }, meta: { labels: [], dependsOn: [], priority: 'P2', tier: 'T2', environment: 'work' } });
    const { body } = await call('POST', '/api/tasks', { ...payload, assignee: '@developer', files: ['a.js'] });
    const text = readFileSync(join(dir, body.task.filePath), 'utf8');
    assert.doesNotMatch(text, /Resolver:|Entregar "|validate-harness|node --test|Implementar alterações/);
    for (const s of ['Problem', 'Proof', 'Approach', 'Test scope']) assert.match(text, new RegExp(`## ${s}\\nTBD: `));
    assert.equal(body.task.valid, true);
    const { body: state } = await call('GET', '/api/state');
    assert.match(state.keeper.find((k) => k.taskId === body.task.id).missing, /problema/i);
    assert.match(ui.renderTaskDrawer(state.tasks[0], state, page), /data-task-text="problem"[\s\S]*data-task-text="proof"/);
  });

  it('the form calls mandatory only what stops the creation', () => {
    const html = ui.renderNewTaskModal({ roster: [] }, {});
    assert.equal(html.match(/>obrigatório</g).length, 2);
  });

  it('the waiting counters equal the list below them, without archived or delivered cards', () => {
    const card = (id, extra = {}) => ({ id, title: id, status: 'IN_PROGRESS', acceptanceCriteria: [], needsFromUser: '', ...extra, meta: { ...extra.meta } });
    const tasks = [
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => card(id, { needsFromUser: 'Qual formato?' })),
      card('parado', { status: 'BLOCKED', blockedFrom: 'PLANNING' }),
      card('nada', { needsFromUser: 'Nenhum.' }),
      card('velho', { needsFromUser: 'Qual?', meta: { archived: true } }),
      card('entregue', { needsFromUser: 'Qual?', status: 'SHIPPED' }),
    ];
    const html = ui.renderMissionControl({ tasks }, page);
    const panel = html.slice(html.indexOf('aria-label="Bloqueadas e aguardando decisão"'), html.indexOf('mc-gates'));
    assert.match(panel, /mono">7</);
    assert.match(panel, /mais 1/);
    assert.match(html, /Aguardando você<\/span>\s*<span class="stat-value is-warn">6</);
    const board = ui.renderKanban({ tasks, roster: [] }, { ...page, kanbanFilters: { quick: 'waiting' } });
    assert.match(board, /Aguardando você \(6\)/);
  });

  const drafts = (p) => p.store.listTasks().filter((t) => t.title.startsWith('Trabalho sem card'));
  const openDrafts = (p) => drafts(p).filter((t) => !t.meta.archived);
  const commit = (dir) => {
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'chore: work');
  };

  it('a draft is closed when its branch is merged, not before', async () => {
    const p = project();
    await p.tracker.scan();
    write(p.v2, 'lib/one.js');
    await p.tracker.scan();
    commit(p.v2);
    await p.tracker.scan();
    assert.equal(openDrafts(p).length, 1, 'committed on the branch, still not merged');
    git(p.dir, 'merge', '-q', '--ff-only', 'v2');
    write(p.v2, 'lib/one.js');
    await p.tracker.scan();
    assert.equal(openDrafts(p).length, 1, 'there is work left in those files');
    git(p.v2, 'checkout', '-q', '--', '.');
    await p.tracker.scan();
    const [t] = drafts(p);
    assert.equal(t.meta.archived, true);
    assert.ok(p.tracker.list({ taskId: t.id }).some((e) => e.type === 'draft_closed'));
    p.store.unarchiveTask(t.id);
    await p.tracker.scan();
    assert.equal(openDrafts(p).length, 1, 'brought back by the user: it stays');
  });

  it('a draft is closed when its branch is gone, and one that somebody completed is not', async () => {
    const p = project();
    await p.tracker.scan();
    write(p.v2, 'lib/one.js');
    await p.tracker.scan();
    const [t] = drafts(p);
    p.store.updateTask(t.id, { problem: 'Agora tem dono' });
    git(p.dir, 'worktree', 'remove', '--force', p.v2);
    git(p.dir, 'branch', '-D', 'v2');
    await p.tracker.scan();
    assert.equal(openDrafts(p).length, 1);
    p.store.updateTask(t.id, { problem: t.problem });
    await p.tracker.scan();
    assert.equal(openDrafts(p).length, 0);
  });

  it('a draft of the main branch is closed a day after the commit, and new work there reopens the same card', async () => {
    const p = project();
    let ahead = 0;
    const tracker = createTracker({ store: p.store, now: () => Date.now() + ahead });
    cleanups.push(() => tracker.stop());
    await tracker.scan();
    for (const file of ['lib/one.js', 'lib/two.js']) {
      write(p.dir, file);
      await tracker.scan();
      assert.deepEqual(openDrafts(p).map((t) => t.files), [[file]]);
      ahead += 25 * 3600_000;
      await tracker.scan();
      assert.equal(openDrafts(p).length, 1, 'old, but not committed');
      commit(p.dir);
      await tracker.scan();
      assert.equal(openDrafts(p).length, 1, 'just committed: still shown');
      ahead += 25 * 3600_000;
      await tracker.scan();
      assert.equal(openDrafts(p).length, 0);
    }
    assert.equal(drafts(p).length, 1);
  });

  it('a squash merge closes the draft too', async () => {
    const p = project();
    await p.tracker.scan();
    write(p.v2, 'lib/one.js');
    await p.tracker.scan();
    commit(p.v2);
    git(p.dir, 'merge', '-q', '--squash', 'v2');
    git(p.dir, 'commit', '-q', '-m', 'chore: squashed');
    await p.tracker.scan();
    assert.equal(openDrafts(p).length, 0);
  });

  it('one draft for each branch, also after the tracking state is lost', async () => {
    const p = project();
    await p.tracker.scan();
    write(p.v2, 'lib/one.js');
    await p.tracker.scan();
    await p.tracker.stop();
    rmSync(join(p.dir, '.specs', 'logs', 'hub'), { recursive: true });
    const tracker = createTracker({ store: createStore(p.dir) });
    cleanups.push(() => tracker.stop());
    await tracker.scan();
    write(p.v2, 'lib/two.js');
    await tracker.scan();
    assert.equal(drafts(p).length, 1);
    assert.deepEqual(drafts(p)[0].files, ['lib/one.js', 'lib/two.js']);
    git(p.v2, 'checkout', '-q', '-b', 'outro');
    write(p.v2, 'lib/three.js');
    await tracker.scan();
    assert.deepEqual(drafts(p).map((t) => t.title).sort(), ['Trabalho sem card em outro', 'Trabalho sem card em v2']);
  });
});

describe('7. light theme', () => {
  it('every colour token of the light theme is the one the page ends up with', () => {
    const css = readFileSync(join(web, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const matches = { ':root': [1, 1], '[data-theme="light"]': [1, 1], '[data-theme="dark"]': null, ':root:not([data-theme="light"])': null };
    const won = {};
    const light = {};
    for (const [, selectors, body] of css.matchAll(/((?::root|\[data-theme)[^{}]*)\{([^{}]*)\}/g)) {
      const list = selectors.split(',').map((s) => s.trim());
      if (!list.every((s) => s in matches)) continue; // rules for elements inside the theme
      if (!list.some((s) => matches[s])) continue;
      for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
        won[name] = value;
        if (list.includes('[data-theme="light"]')) light[name] = value;
      }
    }
    assert.ok(Object.keys(light).length > 40);
    for (const [name, value] of Object.entries(light)) assert.equal(won[name], value, name);
  });
});

describe('8. hardening and regressions (Wave 2A)', () => {
  it('readRunLog redacts secrets, caps huge logs to 512 KB trailing window, and rejects symlinks / escaping logsDir', async () => {
    const { dir, store, call } = await hub();
    const t = newCard(store);
    const boardPath = join(dir, '.specs', 'hub', 'board.json');
    const setLastRun = (runId, logFile) => {
      const board = JSON.parse(readFileSync(boardPath, 'utf8'));
      board.tasks[t.id].lastRun = { runId, status: 'failed', logFile };
      writeFileSync(boardPath, JSON.stringify(board));
    };

    // 1. Secret redaction in content and lines
    const secretTok = 'ghp_123456789012345678901234567890';
    write(dir, '.specs/logs/run-sec-1.log', `line1 token=${secretTok}\nAuthorization: Bearer supersecretvalue12345\n`);
    setLastRun('run-sec-1', '.specs/logs/run-sec-1.log');
    const red = await call('GET', '/api/runs/run-sec-1/logs');
    assert.equal(red.status, 200);
    assert.doesNotMatch(red.body.content, new RegExp(secretTok));
    assert.doesNotMatch(red.body.content, /supersecretvalue12345/);
    assert.match(red.body.content, /\[REDACTED\]/);
    assert.ok(red.body.lines.every((l) => !l.includes(secretTok) && !l.includes('supersecretvalue12345')));

    // 2. Size cap (reads trailing <= 512 KB window so huge logs cannot OOM)
    const hugeLines = ['HEAD_LINE_TRIMMED_OUT'];
    const pad = 'x'.repeat(200);
    for (let i = 0; i < 3200; i++) hugeLines.push(`row-${i} ${pad}`);
    hugeLines.push('TAIL_SENTINEL_PRESENT');
    write(dir, '.specs/logs/run-huge-1.log', `${hugeLines.join('\n')}\n`);
    setLastRun('run-huge-1', '.specs/logs/run-huge-1.log');
    const huge = await call('GET', '/api/runs/run-huge-1/logs');
    assert.equal(huge.status, 200);
    assert.ok(Buffer.byteLength(huge.body.content, 'utf8') <= 512 * 1024);
    assert.match(huge.body.content, /TAIL_SENTINEL_PRESENT/);
    assert.doesNotMatch(huge.body.content, /HEAD_LINE_TRIMMED_OUT/);

    // 3. Symlink file inside .specs/logs pointing outside is rejected (when OS permits file symlinks)
    const outside = join(tempDir(), 'outside-secret.txt');
    writeFileSync(outside, 'OUTSIDE_SECRET_PAYLOAD');
    const symPath = join(dir, '.specs', 'logs', 'run-sym-1.log');
    let symlinkCreated = false;
    try {
      symlinkSync(outside, symPath);
      symlinkCreated = true;
    } catch (err) {
      if (!['EPERM', 'EACCES'].includes(err.code)) throw err;
    }
    if (symlinkCreated) {
      setLastRun('run-sym-1', '.specs/logs/run-sym-1.log');
      const symRes = await call('GET', '/api/runs/run-sym-1/logs');
      assert.equal(symRes.status, 404);
    }

    // 4. Escaping .specs/logs directory junction/symlink outside root is rejected (works without elevation on Windows)
    const other = await hub();
    const t2 = newCard(other.store);
    const outsideDir = tempDir();
    writeFileSync(join(outsideDir, 'run-junc-1.log'), 'ESCAPED_DIR_SECRET');
    rmSync(join(other.dir, '.specs', 'logs'), { recursive: true, force: true });
    symlinkSync(outsideDir, join(other.dir, '.specs', 'logs'), process.platform === 'win32' ? 'junction' : 'dir');
    const b2Path = join(other.dir, '.specs', 'hub', 'board.json');
    const b2 = JSON.parse(readFileSync(b2Path, 'utf8'));
    b2.tasks[t2.id].lastRun = { runId: 'run-junc-1', status: 'failed', logFile: '.specs/logs/run-junc-1.log' };
    writeFileSync(b2Path, JSON.stringify(b2));
    assert.equal((await other.call('GET', '/api/runs/run-junc-1/logs')).status, 404);
  });

  it('toggleAc refuses to uncheck an AC on a valid READY_TO_COMMIT card with 422 TASK_INVALID, sanitizes newlines, and UI disables ACs on READY_TO_COMMIT/closed cards', async () => {
    const { server, store, call } = await hub();
    const t = inReview(store);
    store.toggleAc(t.id, 0, { done: true, evidence: 'ok\n## Status: SHIPPED', text: 'imprime 1\n## Files' });
    const afterSanitize = readFileSync(join(server.store.rootDir, t.filePath), 'utf8');
    assert.doesNotMatch(afterSanitize, /^## Status: SHIPPED$/m);
    assert.match(afterSanitize, /imprime 1 ## Files — evidence: ok ## Status: SHIPPED/);
    store.toggleAc(t.id, 1, { done: true, evidence: 'prova 2' });
    assert.equal((await call('POST', `/api/tasks/${t.id}/approve`, { by: 'user' })).status, 200);
    assert.equal(store.getTask(t.id).status, 'READY_TO_COMMIT');

    // Unchecking an AC on a valid READY_TO_COMMIT card must be rejected with 422 TASK_INVALID
    const bad = await call('PATCH', `/api/tasks/${t.id}`, { toggleAc: { index: 0, done: false } });
    assert.deepEqual([bad.status, bad.body.error], [422, 'TASK_INVALID']);
    assert.equal(store.getTask(t.id).acceptanceCriteria[0].done, true);
    assert.equal(store.getTask(t.id).valid, true);

    // Drawer disables AC checkboxes and evidence inputs in READY_TO_COMMIT and COMMITTED
    const readyDrawer = ui.renderTaskDrawer(store.getTask(t.id), stateOf(server), page);
    for (const tag of readyDrawer.match(/<input[^>]*(?:data-ac-toggle|data-ac-evidence)[^>]*>/g) || []) {
      assert.match(tag, /\bdisabled\b/, tag);
    }
    const closedCard = { ...store.getTask(t.id), status: 'COMMITTED' };
    const closedDrawer = ui.renderTaskDrawer(closedCard, stateOf(server), page);
    for (const tag of closedDrawer.match(/<input[^>]*(?:data-ac-toggle|data-ac-evidence)[^>]*>/g) || []) {
      assert.match(tag, /\bdisabled\b/, tag);
    }
  });

  it('hasDirtyDrafts detects unsaved card drafts even after a redraw, and sse connected guards bootId without wiping work', async () => {
    const { draftKey, hasDirtyDrafts } = await import('../web/session.js');
    const tasks = [
      {
        id: 'task-1',
        problem: 'TBD: falta',
        proof: 'node test.js',
        files: ['src/a.js'],
        acceptanceCriteria: [{ text: 'funciona | com pipe', done: false, evidence: '' }],
      },
    ];
    assert.equal(hasDirtyDrafts({}, tasks), false);
    assert.equal(hasDirtyDrafts({ [draftKey('task-1', 'files')]: 'src/a.js' }, tasks), false);
    assert.equal(hasDirtyDrafts({ [draftKey('task-1', 'problem')]: '' }, tasks), false);
    assert.equal(hasDirtyDrafts({ [draftKey('task-1', 'problem')]: 'Bug real' }, tasks), true);
    assert.equal(hasDirtyDrafts({ [draftKey('task-1', 'files')]: 'src/a.js\nsrc/b.js' }, tasks), true);
    assert.equal(hasDirtyDrafts({ [draftKey('task-1', 'ac', 'funciona | com pipe')]: 'rodou ok' }, tasks), true);
    assert.equal(hasDirtyDrafts({ [draftKey('task-missing', 'files')]: 'x.js' }, tasks), false);

    const appSrc = readFileSync(join(web, 'app.js'), 'utf8');
    assert.match(appSrc, /const restarted = Boolean\(lastBootId && data\?\.bootId && data\.bootId !== lastBootId\);/);
    assert.match(appSrc, /hasDirtyDrafts\(ui\.drafts, state\.tasks\)/);
    assert.match(appSrc, /if \(restarted\) \{\r?\n\s*if \(hasUnsavedWork\(\)\) scheduleRefresh\(\);/);
    assert.match(appSrc, /sse\.on\('workspace:changed'[\s\S]{0,260}ui\.drafts = \{\};\r?\n\s*ui\.runs = \{\};/);
    assert.match(appSrc, /if \(ac\?\.done && !evidence\) \{[\s\S]{0,220}Evidência obrigatória[\s\S]{0,160}delete ui\.drafts/);
    assert.match(appSrc, /api\.updateTask\(taskId, \{ \[textField\]: value, expectedMtimeMs: task\?\.mtimeMs \}\)/);
    assert.match(appSrc, /if \(!ui\.runs\[runId\]\?\.logsHydrated\)/);
  });

  it('tracker does not hijack a user-unarchived draft, protects metadata-edited drafts, and survives malformed state.drafts', async () => {
    const p = project();
    await p.tracker.scan();
    write(p.v2, 'lib/one.js');
    await p.tracker.scan();
    git(p.v2, 'add', '-A');
    git(p.v2, 'commit', '-q', '-m', 'chore: one');
    git(p.dir, 'merge', '-q', '--ff-only', 'v2');
    await p.tracker.scan();
    const [orig] = p.store.listTasks().filter((t) => t.title.startsWith('Trabalho sem card'));
    assert.equal(orig.meta.archived, true);

    // User unarchives the closed draft (even before editing) and edits metadata: next unowned file must NOT hijack it
    p.store.unarchiveTask(orig.id);
    write(p.v2, 'lib/two.js');
    await p.tracker.scan();
    const reloadedOrig = p.store.getTask(orig.id);
    assert.deepEqual(reloadedOrig.files, ['lib/one.js'], 'unarchived draft kept its own files');
    const allDrafts = p.store.listTasks().filter((t) => t.title.startsWith('Trabalho sem card'));
    assert.equal(allDrafts.length, 2, 'new unowned work got a separate draft');

    // Editing assignee/proof/schedule/dependsOn/labels protects a draft from closeDrafts when branch is deleted
    const second = allDrafts.find((t) => t.id !== orig.id);
    p.store.updateTask(second.id, { assignee: '@developer' });
    git(p.dir, 'worktree', 'remove', '--force', p.v2);
    git(p.dir, 'branch', '-D', 'v2');
    await p.tracker.scan();
    assert.equal(p.store.getTask(second.id).meta.archived, false, 'draft with assignee is no longer untouched');

    // Malformed state.drafts in tracker-state.json does not crash load()
    await p.tracker.stop();
    const statePath = join(p.dir, '.specs', 'logs', 'hub', 'tracker-state.json');
    writeFileSync(statePath, JSON.stringify({ drafts: { broken: null, bad: 'str' }, closedDrafts: 'nope' }));
    const t2 = createTracker({ store: p.store });
    cleanups.push(() => t2.stop());
    await t2.scan();
    writeFileSync(statePath, JSON.stringify({ drafts: null }));
    const t3 = createTracker({ store: p.store });
    cleanups.push(() => t3.stop());
    await t3.scan();
  });

  it('runner surfaces real validate-task ERROR line, recordRun persists startedAt/step, and console sorts by finishedAt fallback', async () => {
    const first = await hub();
    cpSync(join(repo, 'scripts', 'validate-task.mjs'), join(first.dir, 'scripts', 'validate-task.mjs'));
    const t = newCard(first.store);
    // Corrupt the task markdown to remove ## Proof so real validate-task.mjs prints ERROR ... before Task file: FAIL ...
    const taskFile = join(first.dir, t.filePath);
    const brokenMd = readFileSync(taskFile, 'utf8').replace(/## Proof\r?\n[\s\S]*?(?=## )/, '');
    writeFileSync(taskFile, brokenMd);

    const { runId } = (await first.call('POST', `/api/tasks/${t.id}/run`, {})).body.run;
    await until(() => first.store.getTask(t.id).meta.lastRun);
    const lastRun = first.store.getTask(t.id).meta.lastRun;
    assert.equal(lastRun.status, 'failed');
    assert.match(lastRun.error, /ERROR no external oracle named/);
    assert.ok(lastRun.startedAt, 'startedAt persisted');
    assert.ok(lastRun.step, 'step persisted');

    // Console falls back to finishedAt when startedAt is missing
    const html = ui.renderExecConsole(
      { tasks: [] },
      {
        ...page,
        consoleMode: 'expanded',
        runs: {
          older: { runId: 'older', taskId: 'task-old', status: 'failed', finishedAt: '2026-01-01T10:00:00.000Z', logs: [] },
          newer: { runId: 'newer', taskId: 'task-new', status: 'failed', finishedAt: '2026-01-02T10:00:00.000Z', logs: [] },
        },
      },
    );
    assert.match(html, /task-new/);
  });

  it('scope edits on READY_TO_COMMIT clear user approval, and agent-token callers cannot user-approve', async () => {
    const { store, url, call } = await hub();
    const t = inReview(store);
    for (const i of [0, 1]) store.toggleAc(t.id, i, { done: true, evidence: 'ok' });

    // Agent-token headers are rejected on by: 'user'
    for (const hdr of ['X-Hub-Token', 'X-Hub-Agent-Token']) {
      const res = await fetch(`${url}/api/tasks/${t.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [hdr]: 'fake-agent-token' },
        body: JSON.stringify({ by: 'user' }),
      });
      assert.equal(res.status, 403);
      assert.equal((await res.json()).error, 'AGENT_CANNOT_USER_APPROVE');
    }

    // Normal user approval succeeds
    assert.equal((await call('POST', `/api/tasks/${t.id}/approve`, { by: 'user' })).status, 200);
    assert.deepEqual(store.getTask(t.id).meta.reviewersApproved, ['user']);

    // Non-scope metadata edit keeps user approval
    store.updateTask(t.id, { priority: 'P1' });
    assert.deepEqual(store.getTask(t.id).meta.reviewersApproved, ['user']);

    // Scope edits (files, problem, tier, acceptanceCriteria) clear 'user' from reviewersApproved
    for (const patch of [
      { files: ['src/a.js', 'src/b.js'] },
      { problem: 'Novo escopo pós-aprovação' },
      { tier: 'T3' },
      { acceptanceCriteria: [{ done: true, text: 'novo critério', evidence: 'ok' }] },
    ]) {
      store.updateTask(t.id, { reviewersApproved: ['user', '@code-reviewer'] });
      assert.ok(store.getTask(t.id).meta.reviewersApproved.includes('user'));
      store.updateTask(t.id, patch);
      assert.deepEqual(store.getTask(t.id).meta.reviewersApproved, ['@code-reviewer'], JSON.stringify(patch));
    }

    // Stale expectedMtimeMs on inline text update returns 409 CONFLICT
    const fresh = store.getTask(t.id);
    const conflict = await call('PATCH', `/api/tasks/${t.id}`, { problem: 'Conflito', expectedMtimeMs: fresh.mtimeMs - 5000 });
    assert.deepEqual([conflict.status, conflict.body.error], [409, 'CONFLICT']);
  });
});

