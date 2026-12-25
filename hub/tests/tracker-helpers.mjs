// Shared by the tracker and committer tests. Not a test file itself.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStore } from '../lib/store.mjs';
import { createTracker } from '../lib/tracker.mjs';

export const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const cleanups = [];
after(async () => {
  for (const fn of cleanups.reverse()) await fn();
});

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
export function write(dir, rel, content = `${Math.random()}\n`) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), content);
}

export const tempDir = () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'hub-track-')));
  cleanups.push(() => rmSync(base, { recursive: true, force: true }));
  return base;
};
let template = null; // copied by each test: cheaper than running git again
function templateRepo() {
  const dir = join(tempDir(), 'app');
  mkdirSync(join(dir, '.specs', 'tasks'), { recursive: true });
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  write(dir, '.gitignore', '.specs/logs/\n');
  git(dir, 'add', '.gitignore');
  git(dir, 'commit', '-q', '-m', 'chore: init');
  return dir;
}

/** A project with one commit, plus a sibling worktree on branch v2. */
export function project() {
  const base = tempDir();
  const dir = join(base, 'app');
  cpSync((template ??= templateRepo()), dir, { recursive: true });
  const v2 = join(base, 'app-v2');
  git(dir, 'worktree', 'add', '-q', '-b', 'v2', v2);
  const store = createStore(dir);
  const tracker = createTracker({ store });
  cleanups.push(() => tracker.stop());
  const card = (title, files, extra = {}) => store.createTask({ title, files, acceptanceCriteria: ['imprime 1'], assignee: '@developer', ...extra });
  return { base, dir, v2, store, tracker, card };
}
export const status = (p, t) => p.store.getTask(t.id).status;

/** A card with everything done except the commit. */
export function ready(p, title, files) {
  const t = p.card(title, files);
  p.store.toggleAc(t.id, 0, { done: true, evidence: 'ok' });
  p.store.moveTask(t.id, { toStatus: 'IN_PROGRESS' });
  p.store.moveTask(t.id, { toStatus: 'IN_REVIEW' });
  p.store.updateTask(t.id, { reviewersApproved: ['@code-reviewer'] });
  p.store.moveTask(t.id, { toStatus: 'READY_TO_COMMIT' });
  return t;
}

/** Runs the tests with a system git config that has nothing but this text, whatever the machine has. */
export function withSystemConfig(text) {
  const saved = { system: process.env.GIT_CONFIG_SYSTEM, global: process.env.GIT_CONFIG_GLOBAL };
  before(() => {
    const dir = tempDir();
    write(dir, 'system', text);
    write(dir, 'global', '');
    process.env.GIT_CONFIG_SYSTEM = join(dir, 'system');
    process.env.GIT_CONFIG_GLOBAL = join(dir, 'global');
  });
  after(() => {
    for (const [key, value] of [['GIT_CONFIG_SYSTEM', saved.system], ['GIT_CONFIG_GLOBAL', saved.global]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}
