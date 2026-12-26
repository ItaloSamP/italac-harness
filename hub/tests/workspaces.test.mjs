import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  createWorkspaceManager,
  readGitBranch,
  validateNewWorkspaceName,
  validateWorkspaceId,
} from '../lib/workspaces.mjs';
import { createServer } from '../server.mjs';

function setupWorkspaceFixture() {
  const outer = mkdtempSync(join(tmpdir(), 'harness-ws-outer-'));
  const workspacesDir = join(outer, 'projects');
  const outsideDir = join(outer, 'secret-outside');
  mkdirSync(workspacesDir, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });

  // Workspace 1: primary repo ("workflow") with harness + git branch main
  const wsPrimary = join(workspacesDir, 'workflow');
  mkdirSync(join(wsPrimary, '.git'), { recursive: true });
  mkdirSync(join(wsPrimary, '.specs', 'tasks'), { recursive: true });
  mkdirSync(join(wsPrimary, '.specs', 'hub'), { recursive: true });
  mkdirSync(join(wsPrimary, '.specs', 'logs'), { recursive: true });
  mkdirSync(join(wsPrimary, '.claude', 'rules'), { recursive: true });
  mkdirSync(join(wsPrimary, '.claude', 'agents'), { recursive: true });
  mkdirSync(join(wsPrimary, 'scripts'), { recursive: true });
  writeFileSync(join(wsPrimary, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
  writeFileSync(
    join(wsPrimary, 'CLAUDE.md'),
    '# Harness Constitution\n\nRule 1: Evidence or nothing.\n\n# Project\n\nPRIMARY_ONLY_SECRET_NOTES\n',
    'utf8',
  );
  writeFileSync(join(wsPrimary, 'AGENTS.md'), '# Agents\n\n| @developer | dev |\n', 'utf8');
  writeFileSync(
    join(wsPrimary, '.claude', 'rules', '80-prompt-amplifier.md'),
    '# Prompt Amplifier\n\n4-part protocol.\n',
    'utf8',
  );
  writeFileSync(
    join(wsPrimary, '.claude', 'agents', 'developer.md'),
    '---\nname: developer\ndescription: Implements tasks\nmodel: inherit\n---\n\nDeveloper agent.\n',
    'utf8',
  );
  // Local secrets & logs that must NEVER be copied into newly created projects
  writeFileSync(
    join(wsPrimary, '.claude', 'settings.json'),
    JSON.stringify({ env: { SECRET_TOKEN: 'DO_NOT_COPY_ME' } }),
    'utf8',
  );
  writeFileSync(join(wsPrimary, '.specs', 'logs', 'stale.log'), 'old log\n', 'utf8');
  writeFileSync(join(wsPrimary, 'scripts', 'helper.mjs'), 'export const ok = true;\n', 'utf8');

  // Workspace 2: sibling project ("REQ-2026.2-T02-RedeCafuringa") with git branch feat/api, no harness yet
  const wsSibling = join(workspacesDir, 'REQ-2026.2-T02-RedeCafuringa');
  mkdirSync(join(wsSibling, '.git'), { recursive: true });
  writeFileSync(join(wsSibling, '.git', 'HEAD'), 'ref: refs/heads/feat/api\n', 'utf8');

  // Workspace 3: detached HEAD git repo
  const wsDetached = join(workspacesDir, 'detached-repo');
  mkdirSync(join(wsDetached, '.git'), { recursive: true });
  writeFileSync(
    join(wsDetached, '.git', 'HEAD'),
    'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678\n',
    'utf8',
  );

  // Workspace 4: plain non-git folder
  const wsPlain = join(workspacesDir, 'notes-plain');
  mkdirSync(wsPlain, { recursive: true });

  // Hidden dot-folder (must be excluded & blocked)
  mkdirSync(join(workspacesDir, '.hidden-folder'), { recursive: true });
  mkdirSync(join(workspacesDir, '.git'), { recursive: true });

  // Regular file inside workspacesDir (must be excluded)
  writeFileSync(join(workspacesDir, 'README.txt'), 'not a workspace\n', 'utf8');

  // Escaping symlink / junction pointing outside workspacesDir (must be excluded & blocked with 403)
  const escapingLink = join(workspacesDir, 'evil-escape');
  symlinkSync(outsideDir, escapingLink, process.platform === 'win32' ? 'junction' : 'dir');

  // Static web fixture
  const webDir = join(outer, 'web-fixture');
  mkdirSync(webDir, { recursive: true });
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><html><body>Hub</body></html>\n', 'utf8');
  writeFileSync(join(webDir, 'styles.css'), 'body { color: #fff; }\n', 'utf8');

  return {
    outer,
    workspacesDir,
    outsideDir,
    wsPrimary,
    wsSibling,
    wsDetached,
    wsPlain,
    escapingLink,
    webDir,
  };
}

function apiRequest(port, method, path, body = null) {
  return new Promise((resolveReq, rejectReq) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          Host: `127.0.0.1:${port}`,
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload, 'utf8'),
              }
            : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch {
            // non-JSON response
          }
          resolveReq({
            status: res.statusCode,
            headers: res.headers,
            text: raw,
            json,
          });
        });
      },
    );
    req.on('error', rejectReq);
    if (payload) req.write(payload);
    req.end();
  });
}

function openSseCollector(port) {
  const events = [];
  let buffer = '';
  const req = http.get(
    {
      hostname: '127.0.0.1',
      port,
      path: '/api/events',
      headers: { Host: `127.0.0.1:${port}` },
    },
    (res) => {
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';
        for (const frame of frames) {
          let eventName = 'message';
          let dataLine = '';
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (dataLine) {
            try {
              events.push({ event: eventName, data: JSON.parse(dataLine) });
            } catch {
              events.push({ event: eventName, data: dataLine });
            }
          }
        }
      });
    },
  );
  req.on('error', () => {});
  return {
    events,
    close() {
      req.destroy();
    },
  };
}

async function waitFor(predicate, timeoutMs = 4000, intervalMs = 25) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

describe('hub/lib/workspaces.mjs — Unit Tests', () => {
  let fx;

  before(() => {
    fx = setupWorkspaceFixture();
  });

  after(() => {
    rmSync(fx.outer, { recursive: true, force: true });
  });

  it('readGitBranch parses branch refs, detached SHA, gitdir pointers, and non-git dirs', () => {
    assert.deepEqual(readGitBranch(fx.wsPrimary), { isGit: true, gitBranch: 'main' });
    assert.deepEqual(readGitBranch(fx.wsSibling), { isGit: true, gitBranch: 'feat/api' });
    assert.deepEqual(readGitBranch(fx.wsDetached), { isGit: true, gitBranch: 'a1b2c3d' });
    assert.deepEqual(readGitBranch(fx.wsPlain), { isGit: false, gitBranch: null });

    // Test gitdir file pointer (worktree/submodule style)
    const wtRepo = join(fx.outer, 'wt-repo');
    const actualGit = join(fx.outer, 'actual-git-dir');
    mkdirSync(wtRepo, { recursive: true });
    mkdirSync(actualGit, { recursive: true });
    writeFileSync(join(actualGit, 'HEAD'), 'ref: refs/heads/worktree-branch\n', 'utf8');
    writeFileSync(join(wtRepo, '.git'), `gitdir: ${actualGit}\n`, 'utf8');
    assert.deepEqual(readGitBranch(wtRepo), { isGit: true, gitBranch: 'worktree-branch' });
  });

  it('validateWorkspaceId accepts valid sibling folder names and rejects traversal / hidden folders', () => {
    assert.equal(validateWorkspaceId('workflow'), 'workflow');
    assert.equal(
      validateWorkspaceId('REQ-2026.2-T02-RedeCafuringa'),
      'REQ-2026.2-T02-RedeCafuringa',
    );
    assert.equal(validateWorkspaceId('my project_1'), 'my project_1');

    const badIds = ['', '   ', '.', '..', '../workflow', 'a/b', 'a\\b', '.git', '.hidden', 'a\0b'];
    for (const bad of badIds) {
      assert.throws(() => validateWorkspaceId(bad), { code: 'INVALID_WORKSPACE_ID' });
    }
  });

  it('discovers direct children, excludes hidden/files/escaping symlinks, and sorts primary first', () => {
    const mgr = createWorkspaceManager({
      primaryRootDir: fx.wsPrimary,
      workspacesDir: fx.workspacesDir,
    });

    const listed = mgr.listWorkspaces();
    assert.equal(listed.workspacesDir, fx.workspacesDir);
    assert.equal(listed.activeId, 'workflow');

    const ids = listed.workspaces.map((w) => w.id);
    assert.equal(ids[0], 'workflow', 'primary workspace should be first');
    assert.ok(ids.includes('REQ-2026.2-T02-RedeCafuringa'));
    assert.ok(ids.includes('detached-repo'));
    assert.ok(ids.includes('notes-plain'));
    assert.ok(!ids.includes('.hidden-folder'), 'hidden folders must be excluded');
    assert.ok(!ids.includes('.git'), '.git must be excluded');
    assert.ok(!ids.includes('README.txt'), 'files must be excluded');
    assert.ok(!ids.includes('evil-escape'), 'escaping symlinks/junctions must be excluded');

    const primaryMeta = listed.workspaces.find((w) => w.id === 'workflow');
    assert.equal(primaryMeta.isPrimary, true);
    assert.equal(primaryMeta.isGit, true);
    assert.equal(primaryMeta.gitBranch, 'main');
    assert.equal(primaryMeta.hasHarness, true);
    assert.equal(primaryMeta.taskCount, 0);
    assert.equal(primaryMeta.activeRunCount, 0);

    const siblingMeta = listed.workspaces.find((w) => w.id === 'REQ-2026.2-T02-RedeCafuringa');
    assert.equal(siblingMeta.isPrimary, false);
    assert.equal(siblingMeta.isGit, true);
    assert.equal(siblingMeta.gitBranch, 'feat/api');
    assert.equal(siblingMeta.hasHarness, false);
  });

  it('pinned roots outside workspacesDir are listed and selectable (way back to the harness repo)', () => {
    const home = join(fx.outer, 'italac-harness');
    mkdirSync(home, { recursive: true });
    const mgr = createWorkspaceManager({
      primaryRootDir: fx.wsSibling,
      workspacesDir: fx.workspacesDir,
      pinnedRoots: [home],
    });

    const pinned = mgr.listWorkspaces().workspaces.find((w) => w.id === 'italac-harness');
    assert.ok(pinned, 'pinned root must be listed');
    assert.equal(pinned.isPinned, true);
    assert.equal(pinned.path, home);

    const { workspace } = mgr.selectWorkspace('italac-harness');
    assert.equal(workspace.id, 'italac-harness');
    assert.equal(mgr.listWorkspaces().activeId, 'italac-harness');
  });

  it('selectWorkspace enforces strict security and caches isolated contexts per workspace', () => {
    const mgr = createWorkspaceManager({
      primaryRootDir: fx.wsPrimary,
      workspacesDir: fx.workspacesDir,
    });

    assert.throws(() => mgr.selectWorkspace('../secret-outside'), {
      code: 'INVALID_WORKSPACE_ID',
    });
    assert.throws(() => mgr.selectWorkspace('.git'), { code: 'INVALID_WORKSPACE_ID' });
    assert.throws(() => mgr.selectWorkspace('evil-escape'), { code: 'PATH_TRAVERSAL' });
    assert.throws(() => mgr.selectWorkspace('does-not-exist'), { code: 'WORKSPACE_NOT_FOUND' });

    const ctxA1 = mgr.getActiveContext();
    assert.equal(ctxA1.id, 'workflow');

    const { workspace, context: ctxB } = mgr.selectWorkspace('REQ-2026.2-T02-RedeCafuringa');
    assert.equal(workspace.id, 'REQ-2026.2-T02-RedeCafuringa');
    assert.equal(ctxB.id, 'REQ-2026.2-T02-RedeCafuringa');
    assert.notEqual(ctxA1.store, ctxB.store);
    assert.notEqual(ctxA1.runner, ctxB.runner);

    // Switching back returns the exact same cached context instance
    const { context: ctxA2 } = mgr.selectWorkspace('workflow');
    assert.equal(ctxA2, ctxA1);
  });

  it('validateNewWorkspaceName validates format, length, traversal, and Windows reserved names', () => {
    assert.equal(validateNewWorkspaceName('novo-projeto'), 'novo-projeto');
    assert.equal(validateNewWorkspaceName('Projeto 2026_v1.0'), 'Projeto 2026_v1.0');
    assert.equal(validateNewWorkspaceName('  trimmed-ok  '), 'trimmed-ok');
    assert.equal(validateNewWorkspaceName('A'.repeat(64)), 'A'.repeat(64));

    const badNames = [
      '',
      '   ',
      null,
      123,
      'A'.repeat(65),
      '.hidden',
      '-starts-dash',
      '_starts-underscore',
      'trailing-dot.',
      '..',
      '../escape',
      'a..b',
      'a/b',
      'a\\b',
      'a\0b',
      'CON',
      'con',
      'PRN',
      'AUX',
      'NUL',
      'COM1',
      'com9',
      'LPT1',
      'lpt9',
      'CON.txt',
      'bad@name',
      'bad:name',
    ];
    for (const bad of badNames) {
      assert.throws(() => validateNewWorkspaceName(bad), {
        code: 'INVALID_WORKSPACE_NAME',
        statusCode: 400,
      });
    }
  });

  it('createWorkspace creates project with harness ON, excludes secrets/logs, and syncs Multi-AI adapters', () => {
    const mgr = createWorkspaceManager({
      primaryRootDir: fx.wsPrimary,
      workspacesDir: fx.workspacesDir,
    });

    const res = mgr.createWorkspace({
      name: 'app-com-harness',
      initGit: true,
      installHarness: true,
    });

    assert.equal(res.installedHarness, true);
    assert.equal(res.workspace.id, 'app-com-harness');
    assert.equal(res.workspace.hasHarness, true);
    assert.equal(res.workspace.isPrimary, false);
    assert.equal(mgr.activeId, 'workflow', 'openAfterCreate defaults to false');

    const targetDir = join(fx.workspacesDir, 'app-com-harness');
    assert.ok(existsSync(join(targetDir, '.claude', 'rules', '80-prompt-amplifier.md')));
    assert.ok(existsSync(join(targetDir, '.claude', 'agents', 'developer.md')));
    assert.ok(
      !existsSync(join(targetDir, '.claude', 'settings.json')),
      '.claude/settings.json local secrets must be excluded',
    );
    assert.ok(existsSync(join(targetDir, 'AGENTS.md')));
    assert.ok(existsSync(join(targetDir, 'CLAUDE.md')));
    const copiedClaude = readFileSync(join(targetDir, 'CLAUDE.md'), 'utf8');
    assert.ok(copiedClaude.includes('Rule 1: Evidence or nothing.'));
    assert.ok(
      !copiedClaude.includes('PRIMARY_ONLY_SECRET_NOTES'),
      'primary project-specific notes must not leak into new project CLAUDE.md',
    );
    assert.ok(existsSync(join(targetDir, 'scripts', 'helper.mjs')));
    assert.ok(existsSync(join(targetDir, '.specs', 'tasks')));
    assert.ok(existsSync(join(targetDir, '.specs', 'docs')));
    assert.ok(existsSync(join(targetDir, '.specs', 'logs')));
    assert.ok(existsSync(join(targetDir, '.specs', 'harness')));
    assert.deepEqual(
      readdirSync(join(targetDir, '.specs', 'logs')),
      [],
      '.specs/logs/* from primary must not be copied',
    );

    // Multi-AI adapter projections synced immediately
    assert.ok(!existsSync(join(targetDir, '.gemini')));
    assert.ok(existsSync(join(targetDir, '.agents', 'rules', 'harness.md')));
    assert.ok(existsSync(join(targetDir, '.cursor', 'rules', 'harness.mdc')));
    assert.ok(existsSync(join(targetDir, '.specs', 'hub', 'adapters-manifest.json')));

    if (res.initializedGit) {
      assert.ok(existsSync(join(targetDir, '.git')));
      assert.equal(res.workspace.isGit, true);
    }

    // Duplicate name rejected with 409 WORKSPACE_EXISTS
    assert.throws(
      () => mgr.createWorkspace({ name: 'app-com-harness' }),
      { code: 'WORKSPACE_EXISTS', statusCode: 409 },
    );
  });

  it('createWorkspace creates clean empty folder when installHarness=false and initGit=false', () => {
    const mgr = createWorkspaceManager({
      primaryRootDir: fx.wsPrimary,
      workspacesDir: fx.workspacesDir,
    });

    const res = mgr.createWorkspace({
      name: 'pasta-limpa',
      initGit: false,
      installHarness: false,
    });

    assert.equal(res.installedHarness, false);
    assert.equal(res.initializedGit, false);
    assert.equal(res.workspace.id, 'pasta-limpa');
    assert.equal(res.workspace.hasHarness, false);
    assert.equal(res.workspace.isGit, false);

    const targetDir = join(fx.workspacesDir, 'pasta-limpa');
    assert.deepEqual(readdirSync(targetDir), [], 'folder must be completely empty');
  });
});

describe('Multi-Workspace HTTP + SSE API & Isolation', () => {
  let fx;
  let hub;
  let port;

  before(async () => {
    fx = setupWorkspaceFixture();
    hub = createServer({
      rootDir: fx.wsPrimary,
      workspacesDir: fx.workspacesDir,
      webDir: fx.webDir,
      port: 0,
      skipCliCheck: true,
      mockStepDelayMs: 60,
      heartbeatMs: 60_000,
    });
    const info = await hub.start();
    port = info.port;
  });

  after(async () => {
    await hub.stop();
    rmSync(fx.outer, { recursive: true, force: true });
  });

  it('serves static assets with Cache-Control: no-store, max-age=0', async () => {
    const htmlRes = await apiRequest(port, 'GET', '/');
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers['cache-control'], 'no-store, max-age=0');

    const cssRes = await apiRequest(port, 'GET', '/styles.css');
    assert.equal(cssRes.status, 200);
    assert.equal(cssRes.headers['cache-control'], 'no-store, max-age=0');
  });

  it('GET /api/workspaces and GET /api/state expose active workspace and sibling list', async () => {
    const wsRes = await apiRequest(port, 'GET', '/api/workspaces');
    assert.equal(wsRes.status, 200);
    assert.equal(wsRes.json.ok, true);
    assert.equal(wsRes.json.activeId, 'workflow');
    assert.equal(wsRes.json.workspacesDir, fx.workspacesDir);
    assert.ok(wsRes.json.workspaces.some((w) => w.id === 'REQ-2026.2-T02-RedeCafuringa'));

    const stateRes = await apiRequest(port, 'GET', '/api/state');
    assert.equal(stateRes.status, 200);
    assert.equal(stateRes.json.workspace.id, 'workflow');
    assert.equal(stateRes.json.repoRoot, fx.wsPrimary);
    assert.ok(Array.isArray(stateRes.json.workspaces));
    assert.ok(stateRes.json.workspaces.length >= 4);
  });

  it('isolates tasks per workspace while sharing the global Private Calendar on primaryRootDir', async () => {
    const sse = openSseCollector(port);
    await new Promise((r) => setTimeout(r, 80));

    try {
      // 1. Create a task in primary workspace ("workflow")
      const taskARes = await apiRequest(port, 'POST', '/api/tasks', {
        title: 'Task exclusiva do Workflow',
        quickCreate: true,
      });
      assert.equal(taskARes.status, 201);
      const taskAId = taskARes.json.task.id;

      // 2. Create a global Private Calendar event
      const calCreate = await apiRequest(port, 'POST', '/api/calendar', {
        title: 'Revisar entrega T02',
        date: '2026-11-25',
        workspace: 'study',
        kind: 'deadline',
      });
      assert.equal(calCreate.status, 201);
      const calEventId = calCreate.json.event.id;

      // 3. Switch to sibling workspace ("REQ-2026.2-T02-RedeCafuringa")
      const switchRes = await apiRequest(port, 'POST', '/api/workspaces/select', {
        id: 'REQ-2026.2-T02-RedeCafuringa',
      });
      assert.equal(switchRes.status, 200);
      assert.equal(switchRes.json.ok, true);
      assert.equal(switchRes.json.activeWorkspace.id, 'REQ-2026.2-T02-RedeCafuringa');
      assert.equal(switchRes.json.state.workspace.id, 'REQ-2026.2-T02-RedeCafuringa');
      assert.equal(switchRes.json.state.repoRoot, fx.wsSibling);
      assert.equal(switchRes.json.state.tasks.length, 0, 'sibling workspace starts with 0 tasks');

      // Verify SSE broadcast for workspace:changed and state:changed
      const gotWsChanged = await waitFor(() =>
        sse.events.some(
          (e) =>
            e.event === 'workspace:changed' && e.data?.id === 'REQ-2026.2-T02-RedeCafuringa',
        ),
      );
      assert.equal(gotWsChanged, true, 'expected workspace:changed SSE event');

      // 4. Create a task in sibling workspace
      const taskBRes = await apiRequest(port, 'POST', '/api/tasks', {
        title: 'Task exclusiva da RedeCafuringa',
        quickCreate: true,
      });
      assert.equal(taskBRes.status, 201);
      const taskBId = taskBRes.json.task.id;
      assert.ok(existsSync(join(fx.wsSibling, '.specs', 'tasks', `${taskBId}.md`)));
      assert.ok(!existsSync(join(fx.wsPrimary, '.specs', 'tasks', `${taskBId}.md`)));

      // 5. Private Calendar must still return the global event from primaryRootDir
      const calList = await apiRequest(port, 'GET', '/api/calendar');
      assert.equal(calList.status, 200);
      assert.ok(
        calList.json.events.some((e) => e.id === calEventId),
        'global calendar event must remain visible after switching workspaces',
      );

      // 6. Switch back to workflow and verify task isolation
      const backRes = await apiRequest(port, 'POST', '/api/workspaces/select', {
        id: 'workflow',
      });
      assert.equal(backRes.status, 200);
      assert.equal(backRes.json.state.tasks.length, 1);
      assert.equal(backRes.json.state.tasks[0].id, taskAId);
    } finally {
      sse.close();
    }
  });

  it('keeps background runs alive in Workspace A after switching UI to Workspace B', async () => {
    // Ensure we are on workflow
    await apiRequest(port, 'POST', '/api/workspaces/select', { id: 'workflow' });

    const createRes = await apiRequest(port, 'POST', '/api/tasks', {
      title: 'Background Run Continuity Task',
      quickCreate: true,
      files: ['src/run.js'],
    });
    assert.equal(createRes.status, 201);
    const taskId = createRes.json.task.id;

    // Start mock run in Workspace A (workflow)
    const runRes = await apiRequest(port, 'POST', `/api/tasks/${taskId}/run`, {
      engine: 'mock',
      mode: 'impl',
    });
    assert.equal(runRes.status, 202);
    const runId = runRes.json.run.runId;

    // Immediately switch to Workspace B while Workspace A is running
    const switchRes = await apiRequest(port, 'POST', '/api/workspaces/select', {
      id: 'REQ-2026.2-T02-RedeCafuringa',
    });
    assert.equal(switchRes.status, 200);
    assert.equal(switchRes.json.state.runs.length, 0, 'Workspace B has its own isolated runs');

    // Workspace A's run must finish cleanly in the background while Workspace B remains active
    const finishedInBg = await waitFor(() => {
      const wsList = hub.workspaceManager.listWorkspaces();
      const wfMeta = wsList.workspaces.find((w) => w.id === 'workflow');
      return wfMeta && wfMeta.activeRunCount === 0;
    }, 3000);
    assert.equal(finishedInBg, true, 'Workspace A run must complete in background');
    assert.equal(hub.workspaceManager.activeId, 'REQ-2026.2-T02-RedeCafuringa');

    // Switch back to Workspace A and confirm run completed with exitCode 0
    await apiRequest(port, 'POST', '/api/workspaces/select', { id: 'workflow' });
    const runsRes = await apiRequest(port, 'GET', '/api/runs');
    assert.equal(runsRes.status, 200);
    const finishedRun = runsRes.json.runs.find((r) => r.runId === runId);
    assert.ok(finishedRun, 'run record must be preserved in Workspace A');
    assert.equal(finishedRun.status, 'completed');
    assert.equal(finishedRun.exitCode, 0);
  });

  it('rejects traversal, hidden folders, unknown workspaces, and escaping symlinks via HTTP', async () => {
    const rTraversal = await apiRequest(port, 'POST', '/api/workspaces/select', {
      id: '../secret-outside',
    });
    assert.equal(rTraversal.status, 400);
    assert.equal(rTraversal.json.error, 'INVALID_WORKSPACE_ID');

    const rHidden = await apiRequest(port, 'POST', '/api/workspaces/select', {
      id: '.git',
    });
    assert.equal(rHidden.status, 400);
    assert.equal(rHidden.json.error, 'INVALID_WORKSPACE_ID');

    const rSymlink = await apiRequest(port, 'POST', '/api/workspaces/select', {
      id: 'evil-escape',
    });
    assert.equal(rSymlink.status, 403);
    assert.equal(rSymlink.json.error, 'PATH_TRAVERSAL');

    const rMissing = await apiRequest(port, 'POST', '/api/workspaces/select', {
      id: 'non-existent-project',
    });
    assert.equal(rMissing.status, 404);
    assert.equal(rMissing.json.error, 'WORKSPACE_NOT_FOUND');
  });

  it('POST /api/workspaces creates a project with harness ON, opens it, and broadcasts SSE events', async () => {
    await apiRequest(port, 'POST', '/api/workspaces/select', { id: 'workflow' });
    const sse = openSseCollector(port);
    await new Promise((r) => setTimeout(r, 80));

    try {
      const res = await apiRequest(port, 'POST', '/api/workspaces', {
        name: 'http-harness-project',
        initGit: true,
        installHarness: true,
        openAfterCreate: true,
      });

      assert.equal(res.status, 201);
      assert.equal(res.json.ok, true);
      assert.equal(res.json.installedHarness, true);
      assert.equal(typeof res.json.initializedGit, 'boolean');
      assert.equal(res.json.workspace.id, 'http-harness-project');
      assert.equal(res.json.workspace.hasHarness, true);
      assert.equal(res.json.state.workspace.id, 'http-harness-project');
      assert.ok(
        res.json.state.workspaces.some((w) => w.id === 'http-harness-project'),
        'state.workspaces must include the newly created workspace',
      );

      const targetDir = join(fx.workspacesDir, 'http-harness-project');
      assert.ok(existsSync(join(targetDir, '.claude', 'rules', '80-prompt-amplifier.md')));
      assert.ok(!existsSync(join(targetDir, '.claude', 'settings.json')));
      assert.ok(existsSync(join(targetDir, 'AGENTS.md')));
      assert.ok(existsSync(join(targetDir, 'CLAUDE.md')));
      assert.ok(!existsSync(join(targetDir, '.gemini')));
      assert.ok(existsSync(join(targetDir, '.cursor', 'rules', 'harness.mdc')));
      assert.ok(existsSync(join(targetDir, '.agents', 'rules', 'harness.md')));

      const gotWsChanged = await waitFor(() =>
        sse.events.some(
          (e) =>
            e.event === 'workspace:changed' && e.data?.id === 'http-harness-project',
        ),
      );
      assert.equal(gotWsChanged, true, 'expected workspace:changed SSE event');

      const gotStateChanged = await waitFor(() =>
        sse.events.some(
          (e) =>
            e.event === 'state:changed' &&
            e.data?.reason === 'workspace_created' &&
            e.data?.workspaceId === 'http-harness-project',
        ),
      );
      assert.equal(gotStateChanged, true, 'expected state:changed SSE event');
    } finally {
      sse.close();
    }
  });

  it('POST /api/workspaces creates a clean empty project with harness OFF and rejects duplicates & invalid names', async () => {
    await apiRequest(port, 'POST', '/api/workspaces/select', { id: 'workflow' });

    const resEmpty = await apiRequest(port, 'POST', '/api/workspaces', {
      name: 'http-empty-project',
      initGit: false,
      installHarness: false,
      openAfterCreate: false,
    });
    assert.equal(resEmpty.status, 201);
    assert.equal(resEmpty.json.ok, true);
    assert.equal(resEmpty.json.installedHarness, false);
    assert.equal(resEmpty.json.initializedGit, false);
    assert.equal(resEmpty.json.workspace.id, 'http-empty-project');
    assert.equal(resEmpty.json.workspace.hasHarness, false);
    assert.equal(resEmpty.json.state.workspace.id, 'workflow', 'active workspace must stay workflow');
    assert.deepEqual(readdirSync(join(fx.workspacesDir, 'http-empty-project')), []);

    // Duplicate name -> 409 WORKSPACE_EXISTS
    const resDup = await apiRequest(port, 'POST', '/api/workspaces', {
      name: 'http-empty-project',
    });
    assert.equal(resDup.status, 409);
    assert.equal(resDup.json.error, 'WORKSPACE_EXISTS');

    // Invalid / traversal / reserved names -> 400 INVALID_WORKSPACE_NAME
    for (const badName of ['../evil', 'a/b', 'a\\b', '.hidden', 'CON', 'NUL', '']) {
      const resBad = await apiRequest(port, 'POST', '/api/workspaces', {
        name: badName,
      });
      assert.equal(resBad.status, 400, `expected 400 for "${badName}"`);
      assert.equal(resBad.json.error, 'INVALID_WORKSPACE_NAME');
    }
  });
});

describe('Folder browser: navigate up to home root and open any project', () => {
  let fx;
  let home;
  let group;
  let mgr;

  function mk(dir, { git = false, harness = false } = {}) {
    mkdirSync(dir, { recursive: true });
    if (git) {
      mkdirSync(join(dir, '.git'), { recursive: true });
      writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
    }
    if (harness) mkdirSync(join(dir, '.specs', 'tasks'), { recursive: true });
  }

  before(() => {
    fx = setupWorkspaceFixture();
    // home root = outer; workspacesDir (outer/projects) is a "group" below it; primary inside.
    home = fx.outer;
    group = join(home, 'EDA-like');
    mk(join(group, 'lab1'), { git: true });
    mk(join(group, 'lab2'), { git: true });
    mk(join(group, 'notes'));
    mk(join(home, 'solo-proj'), { git: true, harness: true });
    mk(join(home, 'node_modules', 'x'));
    // same basename as a project in workspacesDir -> collision on open
    mk(join(group, 'notes-plain'), { git: true });
    mgr = createWorkspaceManager({
      primaryRootDir: fx.wsPrimary,
      workspacesDir: fx.workspacesDir,
      homeRootDir: home,
    });
  });

  after(() => {
    mgr.stopAll();
    rmSync(fx.outer, { recursive: true, force: true });
  });

  it('browse at home root has parent null and sorts harness project, groups, then the rest', () => {
    const r = mgr.browse();
    assert.equal(r.parent, null);
    assert.equal(r.path, home);
    assert.equal(r.breadcrumb.length, 1);
    const names = r.entries.map((e) => e.name);
    assert.equal(names[0], 'solo-proj');
    assert.ok(!names.includes('node_modules'));
    assert.ok(names.includes('secret-outside'));
    const g = r.entries.find((e) => e.name === 'EDA-like');
    assert.equal(g.childProjectCount, 3);
    assert.equal(g.isProject, false);
    assert.ok(names.indexOf('EDA-like') < names.indexOf('secret-outside'));
  });

  it('browse a group reports projects, and parent goes back up to the root', () => {
    const r = mgr.browse(group);
    assert.equal(r.parent, home);
    assert.deepEqual(r.breadcrumb.map((b) => b.name).slice(-1), ['EDA-like']);
    const lab = r.entries.find((e) => e.name === 'lab1');
    assert.equal(lab.isGit, true);
    assert.equal(lab.gitBranch, 'main');
    assert.equal(lab.isProject, true);
    const up = mgr.browse(r.parent);
    assert.equal(up.parent, null);
  });

  it('rejects ".." and absolute paths outside the root with 403 PATH_TRAVERSAL', () => {
    for (const bad of ['..', join(home, '..'), join(group, '..', '..'), fx.outer + '-evil', process.platform === 'win32' ? '\\\\server\\share' : '//etc']) {
      assert.throws(
        () => mgr.browse(bad),
        (e) => e.statusCode === 403 && e.code === 'PATH_TRAVERSAL',
        `browse(${bad})`,
      );
    }
    assert.throws(() => mgr.openPath(join(home, '..')), (e) => e.statusCode === 403);
    assert.throws(() => mgr.setBase(join(home, '..')), (e) => e.statusCode === 403);
  });

  it('missing path is 404 and a file is 400', () => {
    assert.throws(() => mgr.browse(join(home, 'nope')), (e) => e.statusCode === 404);
    assert.throws(() => mgr.browse(join(fx.workspacesDir, 'README.txt')), (e) => e.statusCode === 400);
  });

  it('junction/symlink escaping the root is excluded from listings and 403 when browsed', () => {
    const link = join(home, 'evil-link');
    const target = mkdtempSync(join(tmpdir(), 'harness-ws-escape-'));
    try {
      symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
      assert.ok(!mgr.browse().entries.some((e) => e.name === 'evil-link'));
      assert.throws(() => mgr.browse(link), (e) => e.statusCode === 403);
      assert.throws(() => mgr.openPath(link), (e) => e.statusCode === 403);
    } finally {
      rmSync(link, { force: true, recursive: true });
      rmSync(target, { recursive: true, force: true });
    }
  });

  it('openPath selects a project outside workspacesDir and isolates its store', () => {
    const { workspace, context } = mgr.openPath(join(home, 'solo-proj'));
    assert.equal(workspace.id, 'solo-proj');
    assert.equal(mgr.activeId, 'solo-proj');
    assert.equal(context.path, join(home, 'solo-proj'));
    assert.ok(mgr.listWorkspaces().workspaces.some((w) => w.id === 'solo-proj'));
    assert.equal(mgr.getActiveContext().path, join(home, 'solo-proj'));
    assert.notEqual(mgr.getActiveContext().store, mgr.selectWorkspace('workflow').context.store);
  });

  it('openPath gives a distinct id on name collision', () => {
    const { workspace } = mgr.openPath(join(group, 'notes-plain'));
    assert.equal(workspace.id, 'notes-plain~EDA-like');
    assert.equal(workspace.path, join(group, 'notes-plain'));
    assert.equal(mgr.openPath(join(group, 'notes-plain')).workspace.id, 'notes-plain~EDA-like');
  });

  it('setBase changes the listed level and keeps the active workspace reachable', () => {
    mgr.openPath(join(group, 'lab1'));
    const list = mgr.setBase(group);
    assert.equal(list.workspacesDir, group);
    assert.equal(mgr.workspacesDir, group);
    const ids = list.workspaces.map((w) => w.id);
    assert.ok(ids.includes('lab1') && ids.includes('lab2'));
    assert.equal(list.activeId, 'lab1');
    assert.equal(mgr.selectWorkspace('lab2').workspace.path, join(group, 'lab2'));
    assert.throws(() => mgr.selectWorkspace('evil-escape'), (e) => e.statusCode === 404 || e.statusCode === 403);
  });
});

describe('Folder browser HTTP routes', () => {
  let fx;
  let hub;
  let port;
  before(async () => {
    fx = setupWorkspaceFixture();
    mkdirSync(join(fx.outer, 'other', '.git'), { recursive: true });
    writeFileSync(join(fx.outer, 'other', '.git', 'HEAD'), 'ref: refs/heads/dev\n', 'utf8');
    hub = createServer({
      rootDir: fx.wsPrimary,
      workspacesDir: fx.workspacesDir,
      homeRootDir: fx.outer,
      webDir: fx.webDir,
      port: 0,
      skipCliCheck: true,
      heartbeatMs: 60_000,
    });
    port = (await hub.start()).port;
  });
  after(async () => {
    await hub.stop();
    rmSync(fx.outer, { recursive: true, force: true });
  });

  it('GET browse, POST base, POST open and traversal errors leak no paths or stacks', async () => {
    const root = await apiRequest(port, 'GET', '/api/workspaces/browse');
    assert.equal(root.status, 200);
    assert.equal(root.json.parent, null);
    assert.ok(root.json.entries.some((e) => e.name === 'other' && e.isGit));

    const q = encodeURIComponent(fx.workspacesDir);
    const sub = await apiRequest(port, 'GET', `/api/workspaces/browse?path=${q}`);
    assert.equal(sub.json.parent, fx.outer);

    const bad = await apiRequest(port, 'GET', `/api/workspaces/browse?path=${encodeURIComponent(join(fx.outer, '..'))}`);
    assert.equal(bad.status, 403);
    assert.equal(bad.json.error, 'PATH_TRAVERSAL');
    assert.ok(!/\bat .*\.mjs/.test(bad.text));
    assert.ok(!bad.text.includes(fx.outer));

    const base = await apiRequest(port, 'POST', '/api/workspaces/base', { path: fx.outer });
    assert.equal(base.status, 200);
    assert.equal(base.json.workspacesDir, fx.outer);
    assert.ok(base.json.workspaces.some((w) => w.id === 'other'));

    const opened = await apiRequest(port, 'POST', '/api/workspaces/open', { path: join(fx.outer, 'other') });
    assert.equal(opened.status, 200);
    assert.equal(opened.json.activeWorkspace.id, 'other');
    assert.equal(opened.json.state.workspace.id, 'other');

    const evil = await apiRequest(port, 'POST', '/api/workspaces/open', { path: join(fx.outer, '..') });
    assert.equal(evil.status, 403);
  });
});
