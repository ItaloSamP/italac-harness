// Each engine run is recorded on disk and gets a clean environment. Every CLI here is a fake; no real AI is started.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import { base, runNode, repo, temp, write } from './helpers.mjs';
import { createRunner } from '../lib/runner.mjs';
import { createStore } from '../lib/store.mjs';
import { buildEngineEnv, isUnsafeBinaryPath, resolveBinary } from '../lib/engines/probe.mjs';
import { createRunHistory } from '../lib/run-history.mjs';
import { createOutcomeReader } from '../lib/engines/outcome.mjs';

const WIN = process.platform === 'win32';
const BINARIES = { claude: 'claude', codex: 'codex', cursor: 'agent', antigravity: 'agy' };
// Only the system folders follow the fake one: a real CLI installed on this machine can never be found.
const SYSTEM_PATH = WIN ? join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin';

const FAKE = `
const fs = require('fs'); const path = require('path');
const s = JSON.parse(fs.readFileSync(path.join(__dirname, 'scenario.json'), 'utf8'));
let grandchild = null;
if (s.hang) grandchild = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid;
fs.writeFileSync(path.join(__dirname, 'seen.json'), JSON.stringify({ env: process.env, argv: process.argv.slice(2), pid: process.pid, grandchild }));
for (const l of s.lines || []) console.log(l);
for (const l of s.errors || []) console.error(l);
if (s.hang) setInterval(() => {}, 1000); else process.exitCode = s.exit || 0;
`;

/** Installs a fake CLI the way npm does, in a folder of its own. */
function fakeCli(name, scenario) {
  const bin = temp();
  const pkg = join(bin, 'node_modules', 'fake');
  write(pkg, 'cli.js', FAKE);
  write(pkg, 'scenario.json', JSON.stringify(scenario));
  if (WIN) write(bin, `${name}.cmd`, `@"node" "%dp0%\\node_modules\\fake\\cli.js" %*\r\n`);
  else {
    write(bin, name, `#!${process.execPath}\nrequire(${JSON.stringify(join(pkg, 'cli.js'))});\n`);
    chmodSync(join(bin, name), 0o755);
  }
  return { bin, seen: () => JSON.parse(readFileSync(join(pkg, 'seen.json'), 'utf8')), started: () => existsSync(join(pkg, 'seen.json')) };
}

function envWith(pathValue, extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path'));
  return { ...env, PATH: pathValue, ...extra };
}

async function until(check, ms = 15_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const answer = (engine, model = 'fake-model-1') =>
  engine === 'antigravity'
    ? [JSON.stringify({ type: 'init', model }), JSON.stringify({ type: 'result', status: 'SUCCESS', response: 'pronto' })]
    : ['pronto'];

function setup(engine, scenario, { env = {}, path = [], ...options } = {}) {
  const rootDir = temp();
  const cli = fakeCli(BINARIES[engine], scenario);
  const history = createRunHistory({ dir: join(temp(), 'runs') });
  const runner = createRunner({
    rootDir,
    history,
    isEngineApproved: () => true,
    env: envWith([...path, cli.bin, SYSTEM_PATH].join(delimiter), env),
    ...options,
  });
  const run = async (params = {}) => {
    const { runId } = runner.startRun({ task: { id: 'task-x', title: 'x' }, engine, ...params });
    await until(() => runner.getRun(runId).status !== 'running');
    return history.list({ rootDir })[0];
  };
  return { rootDir, cli, history, runner, run };
}

describe('run record and clean environment', () => {
  for (const engine of Object.keys(BINARIES)) {
    it(`${engine}: the run is on disk with AI, model, card, result and duration; planted tokens do not reach the CLI`, async () => {
      const planted = { HUB_TEST_TOKEN: 'x', GITHUB_TOKEN: 'valor-falso-token', ANTHROPIC_API_KEY: 'x', NODE_OPTIONS: '', CLAUDECODE: '1' };
      const t = setup(engine, { lines: answer(engine) }, { env: planted });
      const model = engine === 'claude' ? 'fake-model-1' : undefined;
      const rec = await t.run({ model });
      assert.equal(rec.engine, engine);
      assert.equal(rec.taskId, 'task-x');
      assert.equal(rec.status, 'completed', rec.error);
      assert.equal(rec.failure, null);
      assert.equal(rec.simulated, false);
      assert.ok(Number.isInteger(rec.durationMs) && rec.durationMs >= 0);
      assert.equal(rec.model, engine === 'claude' || engine === 'antigravity' ? 'fake-model-1' : null, 'unknown stays null');
      const { env } = t.cli.seen();
      const names = Object.keys(env).map((k) => k.toUpperCase());
      for (const name of Object.keys(planted)) assert.ok(!names.includes(name), `${name} leaked`);
      assert.equal(env.NoDefaultCurrentDirectoryInExePath, '1');
    });
  }

  it('the simulator is recorded as a simulation, and its validator gets the clean environment too', async () => {
    const t = setup('claude', {}, { env: { HUB_TEST_TOKEN: 'x' }, mockStepDelayMs: 1 });
    write(t.rootDir, '.specs/tasks/task-x.md', '# Task\n');
    write(t.rootDir, 'scripts/validate-task.mjs', "console.log('vazou: ' + ('HUB_TEST_TOKEN' in process.env));\n");
    const rec = await t.run({ engine: 'mock' });
    assert.equal(rec.simulated, true);
    assert.equal(rec.denied, null);
    assert.equal(rec.status, 'completed');
    assert.match(readFileSync(join(t.rootDir, rec.logFile), 'utf8'), /vazou: false/);
    assert.equal(t.cli.started(), false);
  });

  it('exit 0 with refused actions or without an answer is a failure, not a finished run', async () => {
    const refused = [JSON.stringify({ type: 'result', status: 'SUCCESS', response: '', denied_actions: [{ action: 'command' }] })];
    const a = await setup('antigravity', { lines: refused }).run();
    assert.deepEqual([a.status, a.failure, a.exitCode, a.denied], ['failed', 'permission', 0, 1]);
    const b = await setup('claude', { lines: [] }).run();
    assert.deepEqual([b.status, b.failure], ['failed', 'empty']);
    const c = await setup('antigravity', { lines: ['texto solto'] }).run();
    assert.deepEqual([c.status, c.failure], ['failed', 'empty'], 'a stream without its result line proves nothing');
    const d = await setup('codex', { lines: ['falhou'], exit: 3 }).run();
    assert.deepEqual([d.status, d.failure, d.exitCode, d.denied], ['failed', 'crash', 3, null], 'plain text does not say what was refused');
  });

  it('what the AI writes is data: odd lines never break the reader, a bad model name is dropped', () => {
    const reader = createOutcomeReader({ stream: true });
    for (const line of ['{', 'null', '[]', '{"type":"init","model":"../../x y"}', '{"type":"result","response":{"a":1},"denied_actions":"x"}']) reader.line(line);
    assert.equal(reader.model, null);
    assert.equal(reader.denied, null);
    assert.equal(reader.outcome(0).failure, 'empty');
    reader.line(JSON.stringify({ type: 'init', model: `sk-${'a'.repeat(30)}` }));
    assert.equal(reader.model, null, 'a key is not a model name');
  });

  it('timeout stops the whole process tree and is recorded', async () => {
    const t = setup('claude', { hang: true, lines: ['comecei'] }, { runTimeoutMs: 1500 });
    const rec = await t.run();
    assert.deepEqual([rec.status, rec.failure], ['failed', 'timeout']);
    const { pid, grandchild } = t.cli.seen();
    await until(() => !alive(pid) && !alive(grandchild));
  });

  it('a stopped run is recorded as stopped, also when stopped before the program starts', async () => {
    const t = setup('claude', { lines: ['pronto'] });
    const { runId } = t.runner.startRun({ task: { id: 'task-x', title: 'x' }, engine: 'claude' });
    t.runner.stopRun(runId);
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(t.history.list({ rootDir: t.rootDir })[0].status, 'stopped');
    assert.equal(t.cli.started(), false);
  });

  it('model: refused when malformed or when the engine has no known flag for it', () => {
    const t = setup('claude', {});
    const start = (engine, model) => () => t.runner.startRun({ task: { id: 'task-x', title: 'x' }, engine, model });
    assert.throws(start('claude', '--force'), (e) => e.code === 'INVALID_MODEL' && e.statusCode === 400);
    assert.throws(start('claude', '-x'), (e) => e.code === 'INVALID_MODEL');
    assert.throws(start('codex', 'fake-model-1'), (e) => e.code === 'MODEL_NOT_SUPPORTED');
    assert.equal(t.history.list().length, 0);
  });

  it('a program planted in the project is not run, even when the project is on PATH', async () => {
    const t = setup('claude', { lines: ['verdadeiro'] });
    const evil = fakeCli('claude', { lines: ['plantado'] });
    const history = createRunHistory({ dir: join(temp(), 'runs') });
    const runner = createRunner({ rootDir: evil.bin, history, isEngineApproved: () => true, env: envWith([evil.bin, '.', t.cli.bin, SYSTEM_PATH].join(delimiter)) });
    const { runId } = runner.startRun({ task: { id: 'task-x', title: 'x' }, engine: 'claude' });
    await until(() => runner.getRun(runId).status !== 'running');
    assert.equal(runner.getRun(runId).status, 'completed', runner.getRun(runId).error);
    assert.equal(evil.started(), false);
    const childPath = t.cli.seen().env.PATH.split(delimiter);
    assert.deepEqual(childPath, [t.cli.bin, ...SYSTEM_PATH.split(delimiter)], 'the project and relative folders leave the PATH of the AI');
  });

  for (const engine of ['claude', 'antigravity']) {
    it(`${engine}: nothing the AI prints reaches the record, the history or board.json, only the log`, async () => {
      const said = 'SENTINELA-DITA-PELA-IA';
      const cli = fakeCli(BINARIES[engine], { lines: [said], errors: [said], exit: 2 });
      const rootDir = temp();
      const dir = join(temp(), 'runs');
      const store = createStore(rootDir);
      const task = store.createTask(base('Um'));
      const runner = createRunner({
        rootDir,
        history: createRunHistory({ dir }),
        isEngineApproved: () => true,
        env: envWith([cli.bin, SYSTEM_PATH].join(delimiter)),
        // what the server does with a finished run
        onRunUpdate(run) {
          if (run.status === 'running') return;
          store.recordRun(run);
          store.recordActivity({ actor: run.agent, type: `run_${run.status}`, taskId: run.taskId, message: `Execução falhou: ${run.error}` });
        },
      });
      const { runId } = runner.startRun({ task: { ...task, meta: { ...task.meta, aiEngine: engine } }, engine });
      await until(() => runner.getRun(runId).status !== 'running');
      const board = readFileSync(join(rootDir, '.specs/hub/board.json'), 'utf8');
      const record = readFileSync(join(dir, runId, 'run.json'), 'utf8');
      assert.ok(board.includes(runId), 'the run is on the board');
      for (const text of [board, record, JSON.stringify(runner.listHistory())]) assert.ok(!text.includes(said));
      assert.match(JSON.parse(record).error, /código 2/);
      assert.ok(runner.getRunLogs(runId).content.includes(said), 'the detail stays in the log');
    });
  }

  it('a program that fails to open leaves no machine path in the record', async () => {
    const t = setup('claude', {}, { spawnImpl: () => { throw Object.assign(new Error('spawn X:/pasta/secreta EPERM'), { code: 'EPERM' }); } });
    const rec = await t.run();
    assert.equal(rec.failure, 'crash');
    assert.ok(!rec.error.includes('pasta/secreta'));
  });

  it('model and refusals already seen are kept when the run times out or is stopped', async () => {
    const lines = [...answer('antigravity').slice(0, 1), JSON.stringify({ type: 'result', status: 'SUCCESS', response: '', denied_actions: [{}, {}] })];
    const timedOut = await setup('antigravity', { hang: true, lines }, { runTimeoutMs: 1500 }).run();
    assert.deepEqual([timedOut.failure, timedOut.model, timedOut.denied], ['timeout', 'fake-model-1', 2]);
    const t = setup('antigravity', { hang: true, lines });
    const { runId } = t.runner.startRun({ task: { id: 'task-x', title: 'x' }, engine: 'antigravity' });
    await until(() => t.runner.getRunLogs(runId).content.includes('denied_actions'));
    t.runner.stopRun(runId);
    const stopped = t.history.list()[0];
    assert.deepEqual([stopped.status, stopped.model, stopped.denied], ['stopped', 'fake-model-1', 2]);
    await until(() => !alive(t.cli.seen().pid));
  });

  it('the log of a JSON stream: secrets under any key or nesting go, the rest stays readable', async () => {
    const event = { type: 'tool', input: { password: 'valor falso 1', nested: { api_key: ['valor falso 2'] } }, text: JSON.stringify({ client_secret: 'valor falso 3' }), usage: { input_tokens: 123 }, ok: 'fica' };
    const deep = '['.repeat(100_000);
    const t = setup('antigravity', { lines: [JSON.stringify(event), deep, ...answer('antigravity')] });
    const rec = await t.run();
    assert.equal(rec.status, 'completed', rec.error);
    const log = readFileSync(join(t.rootDir, rec.logFile), 'utf8');
    assert.ok(!log.includes('falso'), log.slice(0, 2000));
    const line = log.split('\n').find((l) => l.includes('"tool"'));
    const kept = JSON.parse(line.slice(line.indexOf('{')));
    assert.deepEqual([kept.ok, kept.usage.input_tokens], ['fica', 123]);
  });

  it('a private key printed over several lines is redacted as a block', async () => {
    const t = setup('claude', { lines: ['antes', '-----BEGIN RSA PRIVATE KEY-----', 'Y29ycG9mYWxzbw', 'bWFpc2ZhbHNv', '-----END RSA PRIVATE KEY----- depois'] });
    const rec = await t.run();
    const log = readFileSync(join(t.rootDir, rec.logFile), 'utf8');
    assert.ok(!/Y29y|bWFp/.test(log), log);
    assert.match(log, /antes[\s\S]*depois/);
  });

  it('a huge line and a huge log are cut, and the end of the run is still written', async () => {
    const t = setup('claude', { lines: ['x'.repeat(3_000_000), ...Array(700).fill('y'.repeat(12_000)), 'fim'] });
    const rec = await t.run();
    assert.equal(rec.status, 'completed', rec.error);
    const log = readFileSync(join(t.rootDir, rec.logFile), 'utf8');
    assert.ok(log.length < 6_000_000, String(log.length));
    assert.ok(Math.max(...log.split('\n').map((l) => l.length)) < 20_000);
    assert.match(log, /\[EXIT\] code=0/);
    assert.match(log, /limite/);
  });

  it('the search for a CLI does not use the PATH of the project', async () => {
    const project = temp();
    const paths = [];
    const execFileImpl = (file, args, opts, cb) => { paths.push(opts.env.PATH); cb(new Error('none'), '', ''); };
    await resolveBinary('claude', { rootDir: project, baseEnv: { PATH: [join(project, 'node_modules', '.bin'), SYSTEM_PATH].join(delimiter) }, execFileImpl });
    assert.deepEqual(paths, [SYSTEM_PATH]);
  });

  it('a hub started from the home folder or a drive root still finds the CLIs there', () => {
    const cases = WIN ? [['C:\\Users\\u', 'C:\\Users\\u\\bin\\claude.exe'], ['C:\\', 'C:\\tools\\claude.exe']] : [['/home/u', '/home/u/bin/claude'], ['/', '/opt/claude']];
    const homeDir = cases[0][0];
    for (const [cwd, file] of cases) assert.equal(isUnsafeBinaryPath(file, { cwd, homeDir }), false, cwd);
    assert.equal(isUnsafeBinaryPath(cases[0][1], { cwd: join(homeDir, 'bin'), homeDir }), true);
    assert.equal(isUnsafeBinaryPath(cases[0][1], { rootDir: homeDir, cwd: temp(), homeDir }), true, 'the open project is always refused');
    assert.ok(buildEngineEnv({ rootDir: temp() }).PATH);
  });

  it('a real AI does not start when its record cannot be written; the lock is released', () => {
    const rootDir = temp();
    writeFileSync(join(rootDir, 'file'), '');
    const history = createRunHistory({ dir: join(rootDir, 'file', 'runs') });
    let spawned = 0;
    const runner = createRunner({ rootDir, history, isEngineApproved: () => true, spawnImpl: () => { spawned += 1; } });
    const start = () => runner.startRun({ task: { id: 'task-x', title: 'x' }, engine: 'claude' });
    assert.throws(start, (e) => e.code === 'RUN_HISTORY_UNAVAILABLE');
    assert.throws(start, (e) => e.code === 'RUN_HISTORY_UNAVAILABLE', 'not ALREADY_RUNNING');
    assert.equal(spawned, 0);
  });
});

describe('run history on disk', () => {
  const entry = (runId, extra = {}) => ({ runId, rootDir: '/p', taskId: 'task-x', engine: 'claude', status: 'running', startedAt: new Date().toISOString(), ...extra });

  it('a run cut by a dead hub is listed as interrupted; one of a live hub stays running', async () => {
    const dir = join(temp(), 'runs');
    const code = `
      const { createRunHistory } = await import(${JSON.stringify(pathToFileURL(join(repo, 'hub/lib/run-history.mjs')).href)});
      createRunHistory({ dir: ${JSON.stringify(dir)} }).start(${JSON.stringify(entry('run-1-aaaaaa'))});
      process.exit(0);`;
    const child = await runNode('--input-type=module', '-e', code);
    assert.equal(child.status, 0, child.stderr);
    const history = createRunHistory({ dir });
    history.start(entry('run-2-bbbbbb'));
    const byId = Object.fromEntries(history.list().map((r) => [r.runId, r]));
    assert.equal(byId['run-1-aaaaaa'].status, 'interrupted');
    assert.equal(byId['run-1-aaaaaa'].durationMs, null);
    assert.equal(byId['run-2-bbbbbb'].status, 'running');
    assert.match(readFileSync(join(dir, 'run-1-aaaaaa', 'run.json'), 'utf8'), /interrupted/);
  });

  it('filters by project and card, limits, drops what is older than 30 days and ignores damaged records', () => {
    const dir = join(temp(), 'runs');
    const first = createRunHistory({ dir });
    first.start(entry('run-1-aaaaaa', { status: 'completed', startedAt: new Date(Date.now() - 31 * 86_400_000).toISOString() }));
    first.start(entry('run-2-bbbbbb', { status: 'completed', startedAt: new Date(Date.now() - 5000).toISOString() }));
    first.start(entry('run-3-cccccc', { taskId: 'task-y' }));
    first.start(entry('run-4-dddddd', { rootDir: '/other' }));
    const recentBad = `run-${Date.now()}-ffffff`;
    write(dir, 'run-5-eeeeee/run.json', '{');
    write(dir, `${recentBad}/run.json`, '{');
    write(dir, 'notes/keep.txt', 'x');
    const history = createRunHistory({ dir });
    assert.deepEqual(history.list({ rootDir: '/p' }).map((r) => r.runId), ['run-3-cccccc', 'run-2-bbbbbb']);
    assert.deepEqual(history.list({ rootDir: '/p', taskId: 'task-x' }).map((r) => r.runId), ['run-2-bbbbbb']);
    assert.equal(history.list({ limit: 1 }).length, 1);
    assert.ok(!('rootDir' in history.list()[0]) && !('owner' in history.list()[0]), 'no machine path in what the page receives');
    assert.ok(!readdirSync(dir).includes('run-1-aaaaaa'));
    assert.ok(!readdirSync(dir).includes('run-5-eeeeee'), 'an old unreadable record goes, by the time in its id');
    assert.ok(readdirSync(dir).includes(recentBad));
    assert.ok(readdirSync(dir).includes('notes'), 'only run folders are removed');
    assert.throws(() => history.start(entry('../escape')), /runId/);
  });
});
