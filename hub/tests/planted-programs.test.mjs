// Windows looks for a program in the working folder before PATH: a cloned project could bring its own git.exe.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { before, describe, it } from 'node:test';
import { commitAll, git, harnessAndProject, repo, temp, write } from './helpers.mjs';

const PLANTED = ['git', 'powershell', 'node', 'where', 'taskkill', 'claude', 'npx', 'agy', 'codex', 'agent'];

describe('programs planted in a project folder', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  let marker;
  let log;
  let app;
  let harness;
  let lastOutput = '';
  before(() => {
    const dir = temp();
    marker = join(dir, 'marker.exe');
    log = join(dir, 'ran.txt');
    // It only writes down its own name: in the log, or next to itself when it gets a cleaned environment.
    execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -OutputType ConsoleApplication -OutputAssembly '${marker}' -TypeDefinition 'class M { static void Main() { string me = System.Diagnostics.Process.GetCurrentProcess().MainModule.FileName; System.IO.File.AppendAllText(System.Environment.GetEnvironmentVariable("HUB_TEST_MARKER") ?? me + ".ran", me + "\\n"); } }'`]);
    ({ app, harness } = harnessAndProject());
    write(app, 'CLAUDE.md', '# Constitution\n\n# Project\n\n## Verification\n\n| Gate | Command | Baseline |\n|---|---|---|\n| g | `git --version` | exit0 |\n');
    git(app, 'init', '-q');
    commitAll(app, 'installed');
    for (const name of PLANTED) copyFileSync(marker, join(app, `${name}.exe`));
  });

  const ranInApp = () => readdirSync(app).filter((f) => f.endsWith('.ran'));

  /** Runs node as a hub started from a plain console, where the variable is not set. */
  function planted(cwd, ...args) {
    rmSync(log, { force: true });
    for (const f of ranInApp()) rmSync(join(app, f));
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'));
    try {
      lastOutput = execFileSync(process.execPath, args, { cwd, env: { ...env, HUB_TEST_MARKER: log }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
    } catch (err) {
      if (err.signal || typeof err.status !== 'number') throw err; // an exit code is a normal answer of these scripts
    }
    return [...(existsSync(log) ? new Set(readFileSync(log, 'utf8').trim().split('\n')) : []), ...ranInApp()];
  }
  const url = (f) => JSON.stringify(pathToFileURL(join(repo, f)).href);

  it('the marker works: without protection Windows does run it', () => {
    assert.equal(planted(app, '-e', "require('child_process').spawnSync('git', ['--version'])").length, 1);
    assert.equal(planted(app, '-e', "require('child_process').spawnSync('agy', [], { env: { SystemRoot: process.env.SystemRoot } })").length, 1, 'also with a cleaned environment');
  });

  it('opening the project in the hub runs none, also when the hub starts inside it', () => {
    const open = `
      const { createServer } = await import(${url('hub/server.mjs')});
      const { getAdaptersStatus } = await import(${url('hub/lib/adapters.mjs')});
      const root = ${JSON.stringify(app)};
      const hub = createServer({ rootDir: root, workspacesDir: root, homeRootDir: root, pinnedRoots: [], port: 0, trackIntervalMs: 200, agentToken: '0'.repeat(64) });
      const { url } = await hub.start();
      await fetch(url + '/api/state');
      await fetch(url + '/api/reconcile');
      getAdaptersStatus(root, {});
      await new Promise((r) => setTimeout(r, 1500));
      await hub.stop();
      process.exit(0);`;
    assert.deepEqual(planted(temp(), '--input-type=module', '-e', open), []);
    assert.deepEqual(planted(app, '--input-type=module', '-e', open), []);
  });

  it('running, timing out and stopping an AI engine runs none, even with the project first on PATH', () => {
    // Only the system folder is left on PATH, so no real CLI can be started either.
    const run = `
      const { createRunner } = await import(${url('hub/lib/runner.mjs')});
      const root = ${JSON.stringify(app)};
      const env = { SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT, PATH: root + ';.;' + process.env.SystemRoot + '\\\\System32' };
      for (const engine of ['claude', 'codex', 'cursor', 'antigravity']) {
        const runner = createRunner({ rootDir: root, isEngineApproved: () => true, env });
        const { runId } = runner.startRun({ task: { id: 'task-planted', title: 'x' }, engine });
        while (runner.getRun(runId).status === 'running') await new Promise((r) => setTimeout(r, 20));
        if (runner.getRun(runId).failure !== 'not_found') throw new Error(engine + ': ' + JSON.stringify(runner.getRun(runId)));
      }
      const hang = createRunner({ rootDir: root, isEngineApproved: () => true, env, runTimeoutMs: 300,
        resolveBinaryImpl: async () => ({ found: true, binary: process.execPath, prefixArgs: ['-e', 'setInterval(() => {}, 1000)', '--'] }) });
      const { runId } = hang.startRun({ task: { id: 'task-planted', title: 'x' }, engine: 'claude' });
      while (hang.getRun(runId).status === 'running') await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 1000));
      console.log('finished');
      process.exit(0);`;
    assert.deepEqual(planted(app, '--input-type=module', '-e', run), []);
    assert.match(lastOutput, /finished/);
  });

  it('gate, task-diff, the hub command line and sync run none', () => {
    assert.deepEqual(planted(app, join(repo, 'scripts/gate.mjs'), '--root', app), [], 'gate');
    assert.deepEqual(planted(app, join(repo, 'scripts/task-diff.mjs')), [], 'task-diff');
    assert.deepEqual(planted(app, join(repo, 'scripts/hub.mjs'), 'status', '--root', app), [], 'hub');
    assert.deepEqual(planted(app, join(harness, 'scripts/sync-harness.mjs'), '--target', app), [], 'sync');
  });
});
