import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createWorkspaceManager } from '../lib/workspaces.mjs';
import { createServer } from '../server.mjs';

describe('selected project survives a restart', () => {
  let outer;
  let primary;
  let other;
  let stateFile;
  const open = () => createWorkspaceManager({ primaryRootDir: primary, stateFile });

  beforeEach(() => {
    outer = mkdtempSync(join(tmpdir(), 'hub-state-'));
    primary = join(outer, 'projects', 'harness');
    other = join(outer, 'projects', 'streamgate');
    mkdirSync(join(primary, '.specs', 'tasks'), { recursive: true });
    mkdirSync(join(other, '.specs', 'tasks'), { recursive: true });
    stateFile = join(outer, 'home', 'workspaces.json');
  });
  afterEach(() => rmSync(outer, { recursive: true, force: true }));

  it('reopens the selected project and every project that was open', () => {
    open().selectWorkspace('streamgate');

    const restarted = open();

    assert.equal(restarted.activeId, 'streamgate');
    assert.deepEqual(restarted.openContexts().map((c) => c.id).sort(), ['harness', 'streamgate']);
  });

  it('keeps the other projects open after going back to the first one', () => {
    const first = open();
    first.selectWorkspace('streamgate');
    first.selectWorkspace('harness');

    const restarted = open();

    assert.equal(restarted.activeId, 'harness');
    assert.ok(restarted.openContexts().some((c) => c.id === 'streamgate'));
  });

  it('starts on the primary project when the remembered one is gone', () => {
    open().selectWorkspace('streamgate');
    rmSync(other, { recursive: true, force: true });

    assert.equal(open().activeId, 'harness');
  });

  it('ignores a damaged file and a file written for another primary project', () => {
    mkdirSync(join(outer, 'home'), { recursive: true });
    writeFileSync(stateFile, '{not json', 'utf8');
    assert.equal(open().activeId, 'harness');

    writeFileSync(stateFile, JSON.stringify({ [join(outer, 'elsewhere')]: { active: other, open: [other] } }), 'utf8');
    assert.equal(open().activeId, 'harness');
  });

  it('restarts when the first project sits in a folder switching would refuse', () => {
    primary = join(outer, 'projects', '.dotted');
    mkdirSync(join(primary, '.specs', 'tasks'), { recursive: true });
    open().selectWorkspace('streamgate');

    assert.equal(open().activeId, 'streamgate');
  });

  it('keeps one memory per first project when two hubs share the file', () => {
    open().selectWorkspace('streamgate');
    createWorkspaceManager({ primaryRootDir: other, stateFile }).selectWorkspace('harness');

    assert.equal(open().activeId, 'streamgate');
  });

  it('remembers a project that only an agent event opened', () => {
    open().getContextByPath(other);

    assert.ok(open().openContexts().some((c) => c.id === 'streamgate'));
  });

  it('reopens only the five most recently used projects', () => {
    const names = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
    for (const name of names) mkdirSync(join(outer, 'projects', name, '.specs', 'tasks'), { recursive: true });
    const first = open();
    for (const name of names) first.selectWorkspace(name);

    const ids = open().openContexts().map((c) => c.id);

    assert.deepEqual(ids.filter((id) => id !== 'harness').sort(), ['p2', 'p3', 'p4', 'p5', 'p6']);
  });

  it('writes nothing when no state file is given', () => {
    createWorkspaceManager({ primaryRootDir: primary }).selectWorkspace('streamgate');

    assert.equal(existsSync(stateFile), false);
  });
});

describe('reopened projects are tracked again', () => {
  it('starts the tracker of a project that is open but not selected', async () => {
    const outer = mkdtempSync(join(tmpdir(), 'hub-track-'));
    const primary = join(outer, 'projects', 'harness');
    const other = join(outer, 'projects', 'streamgate');
    const stateFile = join(outer, 'home', 'workspaces.json');
    for (const dir of [primary, other]) {
      mkdirSync(join(dir, '.specs', 'tasks'), { recursive: true });
      execFileSync('git', ['init', '-q'], { cwd: dir });
    }
    const before = createWorkspaceManager({ primaryRootDir: primary, stateFile });
    before.selectWorkspace('streamgate');
    before.selectWorkspace('harness');
    const hub = createServer({ rootDir: primary, port: 0, workspaceStateFile: stateFile, pinnedRoots: [], skipCliCheck: true, trackIntervalMs: 50 });
    const written = join(other, '.specs', 'logs', 'hub', 'tracker-state.json');
    try {
      await hub.start();
      for (let i = 0; i < 100 && !existsSync(written); i += 1) await delay(50);

      assert.equal(existsSync(written), true);
    } finally {
      await hub.stop();
      rmSync(outer, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
