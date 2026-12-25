// Shared by keeper, sync and improvements tests. Not a test file itself.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

export const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const cleanups = [];
after(async () => {
  for (const fn of cleanups.reverse()) await fn();
});
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
export function write(dir, rel, content) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), content);
}
export function temp() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hub-keeper-')));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}
export function commitAll(dir, message) {
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message);
}
export const base = (title, extra = {}) => ({ title, files: [`src/${title.toLowerCase()}.js`], acceptanceCriteria: ['imprime 1'], assignee: '@developer', problem: `Problema de ${title}`, ...extra });

/** Runs a script without blocking this process: a hub served here would lose its idle connections meanwhile. */
export function runNode(...args) {
  return new Promise((ok, fail) => {
    const child = spawn(process.execPath, args);
    const out = { status: null, stdout: '', stderr: '' };
    child.stdout.setEncoding('utf8').on('data', (c) => (out.stdout += c));
    child.stderr.setEncoding('utf8').on('data', (c) => (out.stderr += c));
    child.on('error', fail);
    child.on('close', (status) => ok({ ...out, status }));
  });
}

/** A small harness with the real installers and scripts, and a project that has it installed. */
let template = null; // built once per test file, copied by each test: the installer is the slow part
function buildTemplate() {
  const root = temp();
  const harness = join(root, 'harness');
  const app = join(root, 'app');
  mkdirSync(join(harness, 'optional'), { recursive: true });
  for (const f of ['install.ps1', 'install.sh', 'scripts', 'hub/lib', '.claude/templates', 'AGENTS.md']) cpSync(join(repo, f), join(harness, f), { recursive: true });
  write(harness, '.gitignore', '.specs/logs/\n');
  write(harness, '.claude/hooks/session-start.mjs', '// hook\n');
  write(harness, '.claude/agents/developer.md', '---\nname: developer\n---\nv1\n');
  write(harness, '.claude/skills/build/SKILL.md', 'v1\nline\n');
  write(harness, '.claude/rules/00-core.md', 'v1\nline\n');
  write(harness, 'CLAUDE.md', '# Constitution\n\n# Project\n\n## Verification\n\n| Gate | Command | Baseline |\n|------|---------|----------|\n| ok | `node -e 0` | exit0 |\n');
  // The validator is a real process here, but it checks only what this fixture has.
  write(harness, 'scripts/validate-harness.mjs', "import { existsSync } from 'node:fs';\nif (existsSync('BREAK')) { console.log('Validator: FAIL'); process.exit(1); }\nconsole.log('Validator: PASS');\n");
  git(harness, 'init', '-q');
  git(harness, 'config', 'core.autocrlf', 'false');
  commitAll(harness, 'v1');
  mkdirSync(app);
  const inst = process.platform === 'win32'
    ? spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(harness, 'install.ps1'), '-Target', app], { encoding: 'utf8' })
    : spawnSync('bash', [join(harness, 'install.sh'), app], { encoding: 'utf8' });
  assert.equal(inst.status, 0, inst.stderr);
  return root;
}

export function harnessAndProject() {
  const root = temp();
  cpSync((template ??= buildTemplate()), root, { recursive: true });
  const harness = join(root, 'harness');
  const app = join(root, 'app');
  const sync = (...args) => runNode(join(harness, 'scripts/sync-harness.mjs'), '--target', app, ...args);
  return { harness, app, sync, workspaces: [{ name: 'harness', path: harness }, { name: 'app', path: app }] };
}
export const rule = '.claude/rules/00-core.md';

/** The installers this machine can run. On Windows the bash of Git, because the one on PATH may be WSL. */
export function installers(harness, app) {
  const sh = process.platform === 'win32' ? join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe') : 'bash';
  const list = [];
  if (process.platform === 'win32') list.push(['install.ps1', 'powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(harness, 'install.ps1'), '-Target', app]]);
  if (process.platform !== 'win32' || existsSync(sh)) list.push(['install.sh', sh, [join(harness, 'install.sh').replaceAll('\\', '/'), app.replaceAll('\\', '/')]]);
  return list.map(([name, cmd, args]) => ({ name, run: (...extra) => spawnSync(cmd, [...args, ...extra], { encoding: 'utf8', env: { ...process.env, MSYS: 'noglob' } }) })); // Git Bash expands [ ] in arguments itself
}
