import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStore } from '../lib/store.mjs';
import { createServer } from '../server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..', '..');
const HUB_CLI = join(REPO_ROOT, 'scripts', 'hub.mjs');

/** Runs the CLI without blocking this process: the hub under test lives here, and its idle connections expire while it is blocked. */
function runCli(file, args, { input = '', ...options } = {}) {
  return new Promise((ok, fail) => {
    const child = execFile(file, args, options, (err, stdout) => (err ? fail(Object.assign(err, { status: err.code })) : ok(stdout)));
    child.stdin.end(input);
  });
}

function createTempRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'harness-hub-s4-'));

  mkdirSync(join(dir, '.claude', 'rules'), { recursive: true });
  mkdirSync(join(dir, '.claude', 'agents'), { recursive: true });
  mkdirSync(join(dir, '.specs', 'tasks'), { recursive: true });
  mkdirSync(join(dir, '.specs', 'hub'), { recursive: true });
  mkdirSync(join(dir, '.specs', 'logs'), { recursive: true });
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'web-fixture'), { recursive: true });

  writeFileSync(
    join(dir, 'CLAUDE.md'),
    [
      '# Harness Constitution',
      '',
      'Always verify with real commands.',
      '',
      '# Project',
      '',
      '## Verification',
      '',
      '| Gate | Command | Baseline |',
      '|---|---|---|',
      '| smoke | `node -e "console.log(\'PASS smoke\')"` | exit0 |',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(dir, 'AGENTS.md'),
    [
      '# AGENTS',
      '',
      '## Roster',
      '',
      '| Agent | Role | Writes | Model |',
      '|---|---|---|---|',
      '| `@developer` | Implements tasks with tests | product code + tests | inherit |',
      '| `@code-reviewer` | Independent review | review report only | inherit |',
      '| `@qa-engineer` | Verifies ACs | test files | sonnet |',
      '| `@committer` | Commits and opens PRs | git history | sonnet |',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(dir, '.claude', 'rules', '80-prompt-amplifier.md'),
    [
      '# Prompt Amplifier',
      '',
      '1. Unasked expertise',
      '2. Rawest material',
      '3. Methods and tools',
      '4. External proof',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(dir, '.claude', 'agents', 'developer.md'),
    '---\nname: developer\ndescription: Implements slices with tests\nmodel: inherit\n---\n\nStay in scope.\n',
    'utf8',
  );

  // Copy real scripts/validate-task.mjs and scripts/gate.mjs so runner + gate tests exercise real scripts
  for (const scriptName of ['validate-task.mjs', 'gate.mjs']) {
    const src = join(REPO_ROOT, 'scripts', scriptName);
    if (existsSync(src)) {
      copyFileSync(src, join(dir, 'scripts', scriptName));
    }
  }

  // Self-contained static web fixture for deterministic static/traversal tests
  writeFileSync(
    join(dir, 'web-fixture', 'index.html'),
    '<!doctype html><html><head><title>Harness Hub</title></head><body><h1>Harness Hub</h1></body></html>\n',
    'utf8',
  );
  writeFileSync(
    join(dir, 'web-fixture', 'styles.css'),
    'body { background: #111; color: #eee; }\n',
    'utf8',
  );
  writeFileSync(join(dir, 'secret.txt'), 'TOP_SECRET_OUTSIDE_WEB\n', 'utf8');

  return dir;
}

function rawHttpRequest({ port, method = 'GET', path = '/', headers = {}, body = null }) {
  return new Promise((resolveReq, rejectReq) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // non-JSON
          }
          resolveReq({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', rejectReq);
    if (body !== null) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

function connectSse(port) {
  return new Promise((resolveConn, rejectConn) => {
    const events = [];
    const waiters = [];
    let buffer = '';

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method: 'GET',
        path: '/api/events',
        headers: {
          Host: `127.0.0.1:${port}`,
          Accept: 'text/event-stream',
        },
      },
      (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buffer += chunk;
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (!frame.trim() || frame.startsWith(':')) continue;
            let eventName = 'message';
            const dataLines = [];
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            let data = dataLines.join('\n');
            try {
              data = JSON.parse(data);
            } catch {
              // raw string
            }
            const evt = { event: eventName, data };
            events.push(evt);
            for (let i = waiters.length - 1; i >= 0; i--) {
              if (waiters[i].predicate(evt)) {
                const w = waiters.splice(i, 1)[0];
                clearTimeout(w.timer);
                w.resolve(evt);
              }
            }
          }
        });

        resolveConn({
          events,
          waitFor(predicate, timeoutMs = 5000) {
            const existing = events.find(predicate);
            if (existing) return Promise.resolve(existing);
            return new Promise((resWait, rejWait) => {
              const timer = setTimeout(() => {
                rejWait(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`));
              }, timeoutMs);
              waiters.push({ predicate, resolve: resWait, timer });
            });
          },
          close() {
            res.destroy();
            req.destroy();
          },
        });
      },
    );
    req.on('error', rejectConn);
    req.end();
  });
}

describe('Harness Hub Server (S4) & CLI E2E', () => {
  let tmpDir;
  let hub;
  let baseUrl;
  let port;

  before(async () => {
    tmpDir = createTempRepo();
    hub = createServer({
      rootDir: tmpDir,
      webDir: join(tmpDir, 'web-fixture'),
      port: 0,
      githubToken: null, // Force demo mode deterministically
      skipCliCheck: true,
      mockStepDelayMs: 25,
    });
    const info = await hub.start();
    baseUrl = info.url;
    port = info.port;
  });

  after(async () => {
    if (hub) await hub.stop();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves static index.html with security headers and blocks path traversal & bad Host', async () => {
    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type') || '', /text\/html/);
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(home.headers.get('referrer-policy'), 'no-referrer');
    assert.match(home.headers.get('content-security-policy') || '', /default-src 'self'/);
    const html = await home.text();
    assert.match(html, /Harness Hub/);

    // Path traversal attempts must be rejected and never leak secret.txt
    for (const badPath of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt']) {
      const res = await rawHttpRequest({
        port,
        path: badPath,
        headers: { Host: `127.0.0.1:${port}` },
      });
      assert.ok([400, 403, 404].includes(res.status), `Expected 400/403/404 for ${badPath}, got ${res.status}`);
      assert.doesNotMatch(res.text, /TOP_SECRET_OUTSIDE_WEB/);
    }

    // DNS rebinding Host header protection
    const evil = await rawHttpRequest({
      port,
      path: '/api/state',
      headers: { Host: 'evil.example:7331' },
    });
    assert.equal(evil.status, 403);
    assert.equal(evil.json?.error, 'FORBIDDEN_HOST');
  });

  it('GET /api/state returns full snapshot with all expected keys', async () => {
    const res = await fetch(`${baseUrl}/api/state`);
    assert.equal(res.status, 200);
    const state = await res.json();
    assert.equal(state.ok, true);
    assert.ok(Array.isArray(state.tasks));
    assert.ok(state.queue && Array.isArray(state.queue.eligible));
    assert.ok(Array.isArray(state.roster) && state.roster.length >= 4);
    assert.ok(Array.isArray(state.agents) && state.agents.length >= 4);
    assert.ok(state.incidents && Array.isArray(state.incidents.open));
    assert.ok(Array.isArray(state.gates) && state.gates.length === 1);
    assert.ok(state.adapters && state.adapters.total === 4);
    assert.ok(Array.isArray(state.runs));
    assert.ok(Array.isArray(state.activeRuns));
    assert.ok(state.config && state.config.autoRunOnInProgress === true);
    assert.ok(state.meta && state.meta.host === '127.0.0.1' && state.meta.port === port);
  });

  it('creates task, rejects invalid transition with 422, and triggers auto-run + SSE on move to in_progress', async () => {
    // 1. Create task
    const createRes = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Implementar cache local com TTL',
        boardLane: 'queued',
        priority: 'P1',
        tier: 'T2',
        assignee: '@developer',
        reviewer: '@code-reviewer',
        problem: 'Leituras repetidas de disco aumentam latência.',
        proof: 'node --test hub/tests/server.test.mjs',
        acceptanceCriteria: ['Cache expira em 60 segundos com 0 erros nos testes'],
        files: ['hub/server.mjs'],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const taskId = created.task.id;
    assert.ok(taskId.startsWith('task-'));
    assert.equal(created.task.status, 'PLANNING');

    // 2. Invalid transition PLANNING -> COMMITTED returns 422
    const badMove = await fetch(`${baseUrl}/api/tasks/${taskId}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toStatus: 'COMMITTED' }),
    });
    assert.equal(badMove.status, 422);
    const badMoveBody = await badMove.json();
    assert.equal(badMoveBody.error, 'INVALID_TRANSITION');

    // 3. Connect SSE stream and move to in_progress -> triggers mock auto-run
    const sse = await connectSse(port);
    try {
      await sse.waitFor((e) => e.event === 'connected');

      const moveRes = await fetch(`${baseUrl}/api/tasks/${taskId}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toLane: 'in_progress', engine: 'mock' }),
      });
      assert.equal(moveRes.status, 200);
      const moved = await moveRes.json();
      assert.equal(moved.task.status, 'IN_PROGRESS');
      assert.ok(moved.run && moved.run.runId, 'Auto-run should have started');
      assert.equal(moved.autoRunError, null);

      const logEvt = await sse.waitFor(
        (e) => e.event === 'run:log' && e.data?.runId === moved.run.runId,
      );
      assert.equal(logEvt.data.taskId, taskId);

      const finishEvt = await sse.waitFor(
        (e) => e.event === 'run:finished' && e.data?.runId === moved.run.runId,
      );
      assert.equal(finishEvt.data.exitCode, 0);
      assert.equal(finishEvt.data.status, 'completed');

      // Verify /api/runs and /api/runs/:runId/logs
      const runsRes = await fetch(`${baseUrl}/api/runs`);
      assert.equal(runsRes.status, 200);
      const runsBody = await runsRes.json();
      assert.ok(runsBody.runs.some((r) => r.runId === moved.run.runId));

      const logsRes = await fetch(`${baseUrl}/api/runs/${moved.run.runId}/logs`);
      assert.equal(logsRes.status, 200);
      const logsBody = await logsRes.json();
      assert.ok(Array.isArray(logsBody.lines) && logsBody.lines.length >= 3);
    } finally {
      sse.close();
    }

    // 4. Block & Unblock roundtrip + Approve
    const blockRes = await fetch(`${baseUrl}/api/tasks/${taskId}/block`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Aguardando definição de TTL' }),
    });
    assert.equal(blockRes.status, 200);
    assert.equal((await blockRes.json()).task.status, 'BLOCKED');

    const unblockRes = await fetch(`${baseUrl}/api/tasks/${taskId}/unblock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unblockRes.status, 200);
    assert.equal((await unblockRes.json()).task.status, 'IN_PROGRESS');

    const approveRes = await fetch(`${baseUrl}/api/tasks/${taskId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reviewer: '@code-reviewer' }),
    });
    assert.equal(approveRes.status, 200);
    const approved = await approveRes.json();
    assert.ok(approved.task.meta.reviewersApproved.includes('@code-reviewer'));
  });

  it('GET /api/github/issues returns demo fallback and POST /api/github/import creates task, blocks duplicates & refuses examples', async () => {
    const listRes = await fetch(`${baseUrl}/api/github/issues`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.mode, 'demo');
    assert.ok(listBody.issues.length >= 3);

    // The examples do not exist on GitHub: no card, with or without the flag.
    const tasksBefore = (await (await fetch(`${baseUrl}/api/state`)).json()).tasks.length;
    const { demo, ...unflagged } = listBody.issues[0];
    assert.equal(demo, true);
    for (const issue of [...listBody.issues, unflagged]) {
      const refused = await fetch(`${baseUrl}/api/github/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ issue }),
      });
      assert.equal(refused.status, 422);
      assert.equal((await refused.json()).error, 'EXAMPLE_ITEM');
    }
    assert.equal((await (await fetch(`${baseUrl}/api/state`)).json()).tasks.length, tasksBefore);

    // Real items have the same shape.
    const real = (kind) => ({ ...listBody.issues.find((i) => i.kind === kind), demo: false, repo: 'acme/app' });
    const regularIssue = real('issue');
    const prReview = real('pr_review');

    // Import regular issue
    const imp1 = await fetch(`${baseUrl}/api/github/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issue: regularIssue, boardLane: 'to_fix' }),
    });
    assert.equal(imp1.status, 201);
    const imp1Body = await imp1.json();
    assert.ok(imp1Body.task.id.startsWith(`task-gh-${regularIssue.number}-`));
    assert.equal(imp1Body.task.valid, true);

    // Duplicate import returns 409 ALREADY_IMPORTED
    const dup = await fetch(`${baseUrl}/api/github/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issue: regularIssue }),
    });
    assert.equal(dup.status, 409);
    assert.equal((await dup.json()).error, 'ALREADY_IMPORTED');

    // Import PR review item cleanly
    const impPr = await fetch(`${baseUrl}/api/github/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issue: prReview }),
    });
    assert.equal(impPr.status, 201);
    const impPrBody = await impPr.json();
    assert.ok(impPrBody.task.id.startsWith(`task-gh-pr-${prReview.number}-`));
    assert.equal(impPrBody.task.valid, true);
  });

  it('GET /api/adapters/status and POST /api/adapters/sync bring all 4 platforms into parity', async () => {
    const beforeStatus = await (await fetch(`${baseUrl}/api/adapters/status`)).json();
    assert.equal(beforeStatus.total, 4);
    assert.equal(beforeStatus.inParityCount, 1);

    const dryRes = await fetch(`${baseUrl}/api/adapters/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dryRun: true }),
    });
    assert.equal(dryRes.status, 200);
    const dryBody = await dryRes.json();
    assert.equal(dryBody.dryRun, true);
    assert.equal(dryBody.preview.create.length, 2);

    const syncRes = await fetch(`${baseUrl}/api/adapters/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(syncRes.status, 200);
    const syncBody = await syncRes.json();
    assert.equal(syncBody.ok, true);
    assert.equal(syncBody.status.inParityCount, 4);
  });

  it('POST /api/gates/run executes scripts/gate.mjs and PATCH /api/config updates preferences', async () => {
    const gateRes = await fetch(`${baseUrl}/api/gates/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ only: 'smoke' }),
    });
    assert.equal(gateRes.status, 200);
    const gateBody = await gateRes.json();
    assert.equal(gateBody.ok, true);
    assert.equal(gateBody.exitCode, 0);
    assert.match(gateBody.stdout, /PASS smoke/);

    const cfgRes = await fetch(`${baseUrl}/api/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        autoRunOnInProgress: false,
        defaultEngine: 'mock',
        maxConcurrency: 3,
        theme: 'light',
        boardViewMode: 'unified',
      }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgBody = await cfgRes.json();
    assert.equal(cfgBody.config.autoRunOnInProgress, false);
    assert.equal(cfgBody.config.maxConcurrentRuns, 3);
    assert.equal(cfgBody.config.maxConcurrency, 3);
    assert.equal(cfgBody.config.theme, 'light');
    assert.equal(cfgBody.config.boardViewMode, 'unified');

    // Verify theme & boardViewMode persisted to board.json across fresh store.getState() calls
    const boardJson = JSON.parse(
      readFileSync(join(tmpDir, '.specs', 'hub', 'board.json'), 'utf8'),
    );
    assert.equal(boardJson.config.theme, 'light');
    assert.equal(boardJson.config.boardViewMode, 'unified');

    const freshStore = createStore(tmpDir);
    const freshState = freshStore.getState();
    assert.equal(freshState.config.theme, 'light');
    assert.equal(freshState.config.boardViewMode, 'unified');
  });

  it('PATCH /api/tasks/:id flattens nested meta payload and persists priority & schedule', async () => {
    const createRes = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Nested meta patch regression',
        quickCreate: true,
        boardLane: 'planned',
        priority: 'P2',
        assignee: '@developer',
        reviewer: '@code-reviewer',
        files: ['hub/nested-meta-test.mjs'],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).task;

    const patchRes = await fetch(`${baseUrl}/api/tasks/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedMtimeMs: created.mtimeMs,
        meta: {
          priority: 'P0',
          schedule: { day: '2026-11-23', destination: 'local_commit' },
        },
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()).task;
    assert.equal(patched.meta.priority, 'P0');
    assert.equal(patched.meta.schedule?.day, '2026-11-23');
    assert.equal(patched.meta.schedule?.destination, 'local_commit');

    // Verify persistence via GET and a fresh store instance
    const getRes = await fetch(`${baseUrl}/api/tasks/${created.id}`);
    assert.equal(getRes.status, 200);
    const fetched = (await getRes.json()).task;
    assert.equal(fetched.meta.priority, 'P0');
    assert.equal(fetched.meta.schedule?.day, '2026-11-23');
    assert.equal(fetched.meta.schedule?.destination, 'local_commit');

    const freshTask = createStore(tmpDir).getTask(created.id);
    assert.equal(freshTask.meta.priority, 'P0');
    assert.equal(freshTask.meta.schedule?.day, '2026-11-23');
    assert.equal(freshTask.meta.schedule?.destination, 'local_commit');
  });

  it('GET /api/queue sorts queued lane ahead of planned and to_fix within the same priority', async () => {
    const createOne = async (title, boardLane, file) => {
      const res = await fetch(`${baseUrl}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          quickCreate: true,
          boardLane,
          priority: 'P1',
          assignee: '@qa-engineer',
          reviewer: '@code-reviewer',
          files: [file],
        }),
      });
      assert.equal(res.status, 201);
      return (await res.json()).task.id;
    };

    const plannedId = await createOne('Queue sort planned', 'planned', 'hub/q-planned.mjs');
    const toFixId = await createOne('Queue sort to_fix', 'to_fix', 'hub/q-tofix.mjs');
    const queuedId = await createOne('Queue sort queued', 'queued', 'hub/q-queued.mjs');

    const qRes = await fetch(`${baseUrl}/api/queue?agent=${encodeURIComponent('@qa-engineer')}&bucket=build`);
    assert.equal(qRes.status, 200);
    const qBody = await qRes.json();
    const ids = qBody.eligible.map((i) => i.taskId);
    const qIdx = ids.indexOf(queuedId);
    const pIdx = ids.indexOf(plannedId);
    const fIdx = ids.indexOf(toFixId);
    assert.ok(qIdx >= 0 && pIdx >= 0 && fIdx >= 0, 'All three tasks should be eligible');
    assert.ok(qIdx < pIdx, `Expected queued (${qIdx}) before planned (${pIdx})`);
    assert.ok(qIdx < fIdx, `Expected queued (${qIdx}) before to_fix (${fIdx})`);
  });

  it('CLI scripts/hub.mjs supports --help, status, queue, claim, duplicate conflict (exit 2), release, and sync --check', async () => {
    // Create a clean PLANNING task for CLI queue/claim/release
    const res = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'CLI claim test task',
        quickCreate: true,
        boardLane: 'queued',
        assignee: '@developer',
        reviewer: '@code-reviewer',
        files: ['scripts/cli-only.mjs'],
      }),
    });
    assert.equal(res.status, 201);
    const cliTaskId = (await res.json()).task.id;

    // --help
    const helpOut = await runCli(process.execPath, [HUB_CLI, '--help'], { encoding: 'utf8' });
    assert.match(helpOut, /Harness Hub CLI/);

    // status
    const statusOut = await runCli(process.execPath, [HUB_CLI, 'status', '--root', tmpDir, '--json'], {
      encoding: 'utf8',
    });
    const statusJson = JSON.parse(statusOut);
    assert.ok(statusJson.tasksTotal >= 1);

    // queue --bucket build --json
    const queueOut = await runCli(
      process.execPath,
      [HUB_CLI, 'queue', '--bucket', 'build', '--root', tmpDir, '--json'],
      { encoding: 'utf8' },
    );
    const queueJson = JSON.parse(queueOut);
    assert.ok(queueJson.eligible.some((i) => i.taskId === cliTaskId));

    // claim
    const claimOut = await runCli(
      process.execPath,
      [HUB_CLI, 'claim', cliTaskId, '--agent', '@developer', '--ai', 'mock', '--root', tmpDir, '--json'],
      { encoding: 'utf8' },
    );
    const claimJson = JSON.parse(claimOut);
    assert.equal(claimJson.ok, true);
    assert.equal(claimJson.task.status, 'IN_PROGRESS');

    // Duplicate claim fails (task is now IN_PROGRESS / claimed)
    let dupStatus = 0;
    try {
      await runCli(
        process.execPath,
        [HUB_CLI, 'claim', cliTaskId, '--agent', '@developer', '--ai', 'mock', '--root', tmpDir],
        { encoding: 'utf8', stdio: 'pipe' },
      );
    } catch (err) {
      dupStatus = err.status;
    }
    assert.ok(dupStatus === 1 || dupStatus === 2, `Expected non-zero exit code, got ${dupStatus}`);

    // release
    const relOut = await runCli(
      process.execPath,
      [HUB_CLI, 'release', cliTaskId, '--agent', '@developer', '--root', tmpDir, '--json'],
      { encoding: 'utf8' },
    );
    const relJson = JSON.parse(relOut);
    assert.equal(relJson.ok, true);
    assert.equal(relJson.released, true);
    assert.equal(relJson.task.status, 'PLANNING');

    // sync --check (already synced in previous test -> exit 0)
    const syncOut = await runCli(
      process.execPath,
      [HUB_CLI, 'sync', '--check', '--root', tmpDir, '--json'],
      { encoding: 'utf8' },
    );
    const syncJson = JSON.parse(syncOut);
    assert.equal(syncJson.ok, true);
  });

  it('POST /api/tasks/chain, GET /api/tasks filters, and CLI create / plan --stdin work end-to-end', async () => {
    const chainRes = await fetch(`${baseUrl}/api/tasks/chain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        environment: 'company',
        labels: ['sprint-1', 'backend'],
        tasks: [
          {
            key: 'S1',
            title: 'API endpoint chain S1',
            priority: 'P1',
            assignee: '@developer',
            acceptanceCriteria: ['Endpoint responde 200'],
            files: ['hub/chain-s1.mjs'],
          },
          {
            key: 'S2',
            title: 'API endpoint chain S2',
            priority: 'P1',
            assignee: '@qa-engineer',
            dependsOn: ['S1'],
            acceptanceCriteria: ['Teste E2E passa'],
            files: ['hub/chain-s2.mjs'],
          },
        ],
      }),
    });
    assert.equal(chainRes.status, 201);
    const chainBody = await chainRes.json();
    assert.equal(chainBody.ok, true);
    assert.equal(chainBody.tasks.length, 2);
    assert.deepEqual(chainBody.tasks[1].meta.dependsOn, [chainBody.idMap.S1]);

    const filteredRes = await fetch(`${baseUrl}/api/tasks?environment=company&label=backend`);
    assert.equal(filteredRes.status, 200);
    const filteredBody = await filteredRes.json();
    assert.ok(filteredBody.tasks.some((t) => t.id === chainBody.idMap.S1));
    assert.ok(filteredBody.tasks.some((t) => t.id === chainBody.idMap.S2));

    // CLI create
    const cliCreateOut = await runCli(
      process.execPath,
      [
        HUB_CLI,
        'create',
        '--title',
        'CLI orchestrated card',
        '--agent',
        '@developer',
        '--priority',
        'P0',
        '--env',
        'personal',
        '--labels',
        'estudo,automacao',
        '--ac',
        'Arquivo criado com metadados',
        '--file',
        'scripts/cli-created.mjs',
        '--root',
        tmpDir,
        '--json',
      ],
      { encoding: 'utf8' },
    );
    const cliCreated = JSON.parse(cliCreateOut);
    assert.equal(cliCreated.ok, true);
    assert.equal(cliCreated.task.meta.environment, 'personal');
    assert.deepEqual(cliCreated.task.meta.labels, ['estudo', 'automacao']);

    // CLI plan --stdin
    const planPayload = JSON.stringify({
      environment: 'work',
      labels: ['cli-chain'],
      tasks: [
        {
          key: 'A',
          title: 'CLI Plan Step A',
          assignee: '@tech-lead',
          quickCreate: true,
          files: ['scripts/plan-a.mjs'],
        },
        {
          key: 'B',
          title: 'CLI Plan Step B',
          assignee: '@developer',
          dependsOn: ['A'],
          quickCreate: true,
          files: ['scripts/plan-b.mjs'],
        },
      ],
    });
    const cliPlanOut = await runCli(
      process.execPath,
      [HUB_CLI, 'plan', '--stdin', '--root', tmpDir, '--json'],
      { encoding: 'utf8', input: planPayload },
    );
    const cliPlanJson = JSON.parse(cliPlanOut);
    assert.equal(cliPlanJson.ok, true);
    assert.equal(cliPlanJson.tasks.length, 2);
    assert.deepEqual(cliPlanJson.tasks[1].meta.dependsOn, [cliPlanJson.idMap.A]);
  });

  it('supports POST /api/tasks/:id/archive, unarchive, prune, ?archived=, TTL config, and CLI archive/unarchive/prune', async () => {
    const createRes = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'HTTP Archive Lifecycle',
        quickCreate: true,
        assignee: '@developer',
        files: ['hub/archive-http.mjs'],
      }),
    });
    assert.equal(createRes.status, 201);
    const taskId = (await createRes.json()).task.id;

    // Update TTL config
    const cfgRes = await fetch(`${baseUrl}/api/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoArchiveDays: 5, autoExpireDays: 14 }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgBody = await cfgRes.json();
    assert.equal(cfgBody.config.autoArchiveDays, 5);
    assert.equal(cfgBody.config.autoExpireDays, 14);

    // Archive via HTTP
    const archRes = await fetch(`${baseUrl}/api/tasks/${taskId}/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: 'user' }),
    });
    assert.equal(archRes.status, 200);
    const archBody = await archRes.json();
    assert.equal(archBody.task.meta.archived, true);
    assert.ok(archBody.task.meta.expiresAt);

    // ?archived=true / ?archived=false
    const onlyArchived = await (await fetch(`${baseUrl}/api/tasks?archived=true`)).json();
    assert.ok(onlyArchived.tasks.some((t) => t.id === taskId));
    const onlyActive = await (await fetch(`${baseUrl}/api/tasks?archived=false`)).json();
    assert.equal(onlyActive.tasks.some((t) => t.id === taskId), false);

    // Unarchive via HTTP
    const unarchRes = await fetch(`${baseUrl}/api/tasks/${taskId}/unarchive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: 'user' }),
    });
    assert.equal(unarchRes.status, 200);
    assert.equal((await unarchRes.json()).task.meta.archived, false);

    // Prune via HTTP
    const pruneRes = await fetch(`${baseUrl}/api/tasks/prune`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: 'user' }),
    });
    assert.equal(pruneRes.status, 200);
    const pruneBody = await pruneRes.json();
    assert.equal(pruneBody.ok, true);
    assert.equal(pruneBody.autoArchiveDays, 5);
    assert.equal(pruneBody.autoExpireDays, 14);

    // CLI archive / unarchive / prune
    const cliArch = JSON.parse(
      await runCli(process.execPath, [HUB_CLI, 'archive', taskId, '--root', tmpDir, '--json'], {
        encoding: 'utf8',
      }),
    );
    assert.equal(cliArch.task.meta.archived, true);

    const cliUnarch = JSON.parse(
      await runCli(process.execPath, [HUB_CLI, 'unarchive', taskId, '--root', tmpDir, '--json'], {
        encoding: 'utf8',
      }),
    );
    assert.equal(cliUnarch.task.meta.archived, false);

    const cliPrune = JSON.parse(
      await runCli(process.execPath, [HUB_CLI, 'prune', '--root', tmpDir, '--json'], {
        encoding: 'utf8',
      }),
    );
    assert.equal(cliPrune.ok, true);
  });

  it('auto-commits locally on READY_TO_COMMIT and supports POST /api/tasks/:id/commit', async () => {
    const gitRepo = createTempRepo();
    const gitHub = createServer({
      rootDir: gitRepo,
      port: 0,
      skipCliCheck: true,
      mockStepDelayMs: 5,
    });
    const info = await gitHub.start();
    const gitBaseUrl = info.url;
    try {
      execFileSync('git', ['init', '-q'], { cwd: gitRepo });
      execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: gitRepo });
      execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: gitRepo });
      execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: gitRepo });
      writeFileSync(join(gitRepo, 'README.md'), 'init\n', 'utf8');
      execFileSync('git', ['add', 'README.md'], { cwd: gitRepo });
      execFileSync('git', ['commit', '-q', '-m', 'chore: init'], { cwd: gitRepo });

      // 1. Auto-commit when moving IN_REVIEW -> READY_TO_COMMIT
      mkdirSync(join(gitRepo, 'src'), { recursive: true });
      writeFileSync(join(gitRepo, 'src', 'feature.mjs'), 'export const x = 1;\n', 'utf8');

      const c1 = await (
        await fetch(`${gitBaseUrl}/api/tasks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Auto commit feature',
            assignee: '@developer',
            reviewer: '@code-reviewer',
            acceptanceCriteria: ['Feature exporta x'],
            files: ['src/feature.mjs'],
          }),
        })
      ).json();
      assert.equal(c1.ok, true);
      const t1 = c1.task.id;

      await fetch(`${gitBaseUrl}/api/tasks/${t1}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toStatus: 'IN_PROGRESS', actor: '@developer', skipAutoRun: true }),
      });
      await fetch(`${gitBaseUrl}/api/tasks/${t1}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toggleAc: { index: 0, done: true, evidence: 'ok' } }),
      });
      await fetch(`${gitBaseUrl}/api/tasks/${t1}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toStatus: 'IN_REVIEW', actor: '@developer' }),
      });
      await fetch(`${gitBaseUrl}/api/tasks/${t1}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewer: '@code-reviewer' }),
      });

      const readyRes = await fetch(`${gitBaseUrl}/api/tasks/${t1}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toStatus: 'READY_TO_COMMIT', actor: '@code-reviewer' }),
      });
      assert.equal(readyRes.status, 200);
      const readyBody = await readyRes.json();
      assert.ok(readyBody.commit?.commitHash, 'Expected automatic commitHash');
      assert.equal(readyBody.task.status, 'COMMITTED');
      assert.ok(readyBody.commit.stagedFiles.includes('src/feature.mjs'));

      // 2. Manual POST /api/tasks/:id/commit when moved with skipAutoCommit: true
      writeFileSync(join(gitRepo, 'src', 'manual.mjs'), 'export const y = 2;\n', 'utf8');
      const c2 = await (
        await fetch(`${gitBaseUrl}/api/tasks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Manual commit button flow',
            assignee: '@developer',
            reviewer: '@code-reviewer',
            acceptanceCriteria: ['Manual exporta y'],
            files: ['src/manual.mjs'],
          }),
        })
      ).json();
      const t2 = c2.task.id;

      await fetch(`${gitBaseUrl}/api/tasks/${t2}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toStatus: 'IN_PROGRESS', actor: '@developer', skipAutoRun: true }),
      });
      await fetch(`${gitBaseUrl}/api/tasks/${t2}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toggleAc: { index: 0, done: true, evidence: 'ok' } }),
      });
      await fetch(`${gitBaseUrl}/api/tasks/${t2}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toStatus: 'IN_REVIEW', actor: '@developer' }),
      });
      await fetch(`${gitBaseUrl}/api/tasks/${t2}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewer: '@code-reviewer' }),
      });
      const skipRes = await (
        await fetch(`${gitBaseUrl}/api/tasks/${t2}/move`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            toStatus: 'READY_TO_COMMIT',
            actor: '@code-reviewer',
            skipAutoCommit: true,
          }),
        })
      ).json();
      assert.equal(skipRes.task.status, 'READY_TO_COMMIT');

      const manualCommitRes = await fetch(`${gitBaseUrl}/api/tasks/${t2}/commit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(manualCommitRes.status, 200);
      const manualBody = await manualCommitRes.json();
      assert.ok(manualBody.commitHash);
      assert.equal(manualBody.task.status, 'COMMITTED');
    } finally {
      await gitHub.stop();
      rmSync(gitRepo, { recursive: true, force: true });
    }
  });

  it('an unreadable board.json is reported in the state, refuses writes with 409 and is not replaced', async () => {
    const file = join(tmpDir, '.specs', 'hub', 'board.json');
    const good = readFileSync(file);
    const [task] = (await (await fetch(`${baseUrl}/api/state`)).json()).tasks;
    try {
      writeFileSync(file, '<<<<<<< HEAD');
      const res = await fetch(`${baseUrl}/api/state`);
      assert.equal(res.status, 200);
      const state = await res.json();
      assert.match(state.boardProblem, /board\.json/);
      assert.equal(state.tracker.reason, state.boardProblem);
      const patch = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priority: 'P0' }),
      });
      assert.equal(patch.status, 409);
      assert.equal(readFileSync(file, 'utf8'), '<<<<<<< HEAD');
    } finally {
      writeFileSync(file, good);
    }
    assert.equal((await (await fetch(`${baseUrl}/api/state`)).json()).boardProblem, null);
  });

  it('Multi-AI Slice 1: GET /api/engines, POST /api/engines/:id/refresh (200/400/415/429/403), and zero live CLI spawns in /api/state', async () => {
    const modelsFixture = readFileSync(join(__dirname, 'fixtures', 'engines', 'agy-models.txt'), 'utf8');
    const usageFixture = readFileSync(join(__dirname, 'fixtures', 'engines', 'agy-usage.json'), 'utf8');

    const isolatedRepo = createTempRepo();
    const binDir = mkdtempSync(join(tmpdir(), 'hub-srv-bins-'));
    const isWin = process.platform === 'win32';
    const agyExe = join(binDir, isWin ? 'agy.exe' : 'agy');
    const claudeExe = join(binDir, isWin ? 'claude.exe' : 'claude');
    const codexDir = join(binDir, 'node_modules', '@openai', 'codex', 'bin');
    mkdirSync(codexDir, { recursive: true });
    const codexJs = join(codexDir, 'codex.js');
    const codexCmd = join(binDir, isWin ? 'codex.cmd' : 'codex');
    writeFileSync(agyExe, 'stub');
    writeFileSync(claudeExe, 'stub');
    writeFileSync(codexJs, '// stub\n');
    writeFileSync(codexCmd, '@ECHO off\r\n"%_prog%" "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
    const realCodexJs = realpathSync(codexJs);

    let probeCalls = 0;
    let fakeNow = 1_700_000_000_000;
    const engineExecFileImpl = (file, args, opts, cb) => {
      probeCalls += 1;
      assert.equal(opts.shell, false);
      if (file === 'where' || file === 'which') {
        const bin = args[0].replace(/^\$PATH:/, '');
        if (bin === 'agy') return cb(null, `${agyExe}\n`, '');
        if (bin === 'claude') return cb(null, `${claudeExe}\n`, '');
        if (bin === 'codex') return cb(null, `${codexCmd}\n`, '');
        return cb(Object.assign(new Error('not found'), { code: 1 }), '', '');
      }
      if (file === agyExe && args.includes('--version')) return cb(null, '1.6.4\n', '');
      if (file === agyExe && args.includes('models')) return cb(null, modelsFixture, '');
      if (file === agyExe && args.includes('usage')) return cb(null, usageFixture, '');
      if (file === claudeExe && args.includes('--version')) return cb(null, '2.1.353 (Claude Code)\n', '');
      if ((file === process.execPath && args[0] === realCodexJs) || file === codexCmd) {
        return cb(
          Object.assign(new Error('exit 1'), { code: 1 }),
          '',
          'Error: spawn codex.exe ENOENT\n',
        );
      }
      return cb(new Error(`Unexpected probe call: ${file} ${args.join(' ')}`));
    };

    const engHub = createServer({
      rootDir: isolatedRepo,
      workspacesDir: isolatedRepo,
      homeRootDir: isolatedRepo,
      pinnedRoots: [],
      tracking: false,
      port: 0,
      skipCliCheck: false,
      engineExecFileImpl,
      engineNow: () => fakeNow,
      mockStepDelayMs: 5,
    });
    const info = await engHub.start();
    try {
      // H1: GET /api/state must NEVER spawn live CLIs (engines, adapters, or mcp) even when skipCliCheck: false
      const stRes = await fetch(`${info.url}/api/state`);
      assert.equal(stRes.status, 200);
      const stBody = await stRes.json();
      assert.equal(probeCalls, 0);
      assert.ok(
        stBody.adapters.platforms.every((p) => p.installed === null && p.version === null),
        'GET /api/state must return null (not false) for unchecked adapter CLIs',
      );
      assert.ok(
        stBody.mcp.servers.every((s) => (!s.binary ? s.binaryAvailable === true : s.binaryAvailable === null)),
        'GET /api/state must skip live MCP binary checks',
      );

      // GET /api/engines probes all 4 CLIs read-only and returns normalized data
      const engRes = await fetch(`${info.url}/api/engines`);
      assert.equal(engRes.status, 200);
      const engBody = await engRes.json();
      assert.equal(engBody.ok, true);
      assert.deepEqual(
        engBody.engines.map((e) => e.id),
        ['mock', 'claude', 'codex', 'cursor', 'antigravity'],
      );
      const byId = Object.fromEntries(engBody.engines.map((e) => [e.id, e]));
      assert.equal(byId.mock.state, 'ready');
      assert.equal(byId.mock.approved, true);
      assert.equal(byId.claude.state, 'ready');
      assert.equal(byId.claude.version, '2.1.353 (Claude Code)');
      assert.equal(byId.claude.approved, false);
      assert.equal(byId.codex.state, 'broken');
      assert.equal(byId.cursor.state, 'missing');
      assert.equal(byId.antigravity.state, 'ready');
      assert.equal(byId.antigravity.version, '1.6.4');
      assert.equal(byId.antigravity.models.some((m) => m.id.startsWith('claude-')), false);
      assert.equal(byId.antigravity.quota.length, 2);
      assert.equal(byId.antigravity.quotaLevel, 'ok');

      // POST /api/engines/:id/refresh -> 200
      const ref1 = await fetch(`${info.url}/api/engines/antigravity/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(ref1.status, 200);
      const ref1Body = await ref1.json();
      assert.equal(ref1Body.ok, true);
      assert.equal(ref1Body.engine.id, 'antigravity');

      // Immediate second refresh within 10s -> 429 RATE_LIMITED
      fakeNow += 2000;
      const ref2 = await fetch(`${info.url}/api/engines/antigravity/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(ref2.status, 429);
      const ref2Body = await ref2.json();
      assert.equal(ref2Body.error, 'RATE_LIMITED');
      assert.equal(ref2Body.details.retryAfterMs, 8000);

      // Invalid engine id -> 400 INVALID_ENGINE
      const badEng = await fetch(`${info.url}/api/engines/unknown-ai/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(badEng.status, 400);
      assert.equal((await badEng.json()).error, 'INVALID_ENGINE');

      // Cross-origin POST -> 403 FORBIDDEN_ORIGIN
      const badOrigin = await rawHttpRequest({
        port: info.port,
        method: 'POST',
        path: '/api/engines/antigravity/refresh',
        headers: {
          Host: `127.0.0.1:${info.port}`,
          Origin: 'http://evil.example:9999',
          'Content-Type': 'application/json',
          Connection: 'close',
        },
        body: '{}',
      });
      assert.equal(badOrigin.status, 403);
      assert.equal(badOrigin.json?.error, 'FORBIDDEN_ORIGIN');

      // Non-JSON Content-Type -> 415 UNSUPPORTED_MEDIA_TYPE (no probe triggered)
      const callsBefore415 = probeCalls;
      const badContentType = await rawHttpRequest({
        port: info.port,
        method: 'POST',
        path: '/api/engines/antigravity/refresh',
        headers: {
          Host: `127.0.0.1:${info.port}`,
          'Content-Type': 'text/plain',
          'Content-Length': '9',
          Connection: 'close',
        },
        body: 'refresh=1',
      });
      assert.equal(badContentType.status, 415);
      assert.equal(badContentType.json?.error, 'UNSUPPORTED_MEDIA_TYPE');
      assert.equal(probeCalls, callsBefore415);
    } finally {
      await engHub.stop();
      rmSync(isolatedRepo, { recursive: true, force: true });
      rmSync(binDir, { recursive: true, force: true });
    }
  });

  it('Multi-AI Slice 1: enforces 403 ENGINE_NOT_APPROVED on all 3 run routes, 409 ENGINE_MISMATCH, and 400 INVALID_ENGINE', async () => {
    const isolatedRepo = createTempRepo();
    const lockHub = createServer({
      rootDir: isolatedRepo,
      port: 0,
      skipCliCheck: true,
      mockStepDelayMs: 5,
    });
    const info = await lockHub.start();
    const apiUrl = info.url;
    try {
      // 1. Store validation: 400 INVALID_ENGINE on POST /api/tasks, POST /api/tasks/chain, and PATCH /api/tasks/:id
      const badCreate = await fetch(`${apiUrl}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Invalid engine card',
          acceptanceCriteria: ['Deve recusar engine inválida'],
          files: ['hub/server.mjs'],
          aiEngine: 'gpt-99',
        }),
      });
      assert.equal(badCreate.status, 400);
      assert.equal((await badCreate.json()).error, 'INVALID_ENGINE');

      const badChain = await fetch(`${apiUrl}/api/tasks/chain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tasks: [
            {
              key: 'S1',
              title: 'Invalid chain engine',
              acceptanceCriteria: ['Recusa engine inválida'],
              files: ['hub/chain-bad.mjs'],
              aiEngine: 'bogus',
            },
          ],
        }),
      });
      assert.equal(badChain.status, 400);
      assert.equal((await badChain.json()).error, 'INVALID_ENGINE');

      // Create valid card configured for antigravity
      const createRes = await fetch(`${apiUrl}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Card para Gemini bloqueado',
          boardLane: 'queued',
          assignee: '@developer',
          reviewer: '@code-reviewer',
          acceptanceCriteria: ['Bloqueia execução sem aprovação'],
          files: ['hub/gemini-card.mjs'],
          aiEngine: 'antigravity',
        }),
      });
      assert.equal(createRes.status, 201);
      const agyTask = (await createRes.json()).task;
      assert.equal(agyTask.meta.aiEngine, 'antigravity');

      // PATCH /api/tasks/:id with invalid aiEngine -> 400 INVALID_ENGINE
      for (const badVal of ['unknown', '', null]) {
        const badPatch = await fetch(`${apiUrl}/api/tasks/${agyTask.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ aiEngine: badVal }),
        });
        assert.equal(badPatch.status, 400, `Expected 400 for aiEngine=${JSON.stringify(badVal)}`);
        assert.equal((await badPatch.json()).error, 'INVALID_ENGINE');
      }

      // 2. Route 1: POST /api/tasks/:id/run
      // 2a. Explicit empty or unknown body.engine -> 400 INVALID_ENGINE
      for (const badBodyEngine of ['', 'nope']) {
        const res = await fetch(`${apiUrl}/api/tasks/${agyTask.id}/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ engine: badBodyEngine }),
        });
        assert.equal(res.status, 400);
        assert.equal((await res.json()).error, 'INVALID_ENGINE');
      }

      // 2a-null. engine: null is treated as not given (falls back to task engine -> 403 ENGINE_NOT_APPROVED, not 400)
      const nullEngineRun = await fetch(`${apiUrl}/api/tasks/${agyTask.id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: null }),
      });
      assert.equal(nullEngineRun.status, 403);
      assert.equal((await nullEngineRun.json()).error, 'ENGINE_NOT_APPROVED');

      // 2b. Explicit body.engine differing from task.meta.aiEngine -> 409 ENGINE_MISMATCH
      const mismatchRun = await fetch(`${apiUrl}/api/tasks/${agyTask.id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: 'mock' }),
      });
      assert.equal(mismatchRun.status, 409);
      assert.equal((await mismatchRun.json()).error, 'ENGINE_MISMATCH');

      // 2c. Real engine without approval -> 403 ENGINE_NOT_APPROVED, records run_blocked activity, does NOT mutate status
      const blockedRun = await fetch(`${apiUrl}/api/tasks/${agyTask.id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(blockedRun.status, 403);
      assert.equal((await blockedRun.json()).error, 'ENGINE_NOT_APPROVED');
      const afterRun = lockHub.store.getTask(agyTask.id);
      assert.equal(afterRun.status, 'PLANNING');
      assert.equal(afterRun.lock, null);
      const blockedActivity = lockHub.store.readBoard().activity.find(
        (a) => a.type === 'run_blocked' && a.taskId === agyTask.id && a.engine === 'antigravity',
      );
      assert.ok(blockedActivity, 'Expected run_blocked activity on card');
      assert.equal(lockHub.runner.listRuns().length, 0);

      // 3. Route 2: POST /api/tasks/:id/move when shouldAutoRun
      // 3a. Engine mismatch on move -> 409 BEFORE moving
      const mismatchMove = await fetch(`${apiUrl}/api/tasks/${agyTask.id}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toLane: 'in_progress', engine: 'mock' }),
      });
      assert.equal(mismatchMove.status, 409);
      assert.equal((await mismatchMove.json()).error, 'ENGINE_MISMATCH');
      assert.equal(lockHub.store.getTask(agyTask.id).status, 'PLANNING');

      // 3b. Unapproved real engine on move -> 403 BEFORE moving (card remains PLANNING) and records run_blocked
      const blockedBeforeMove = lockHub.store
        .readBoard()
        .activity.filter((a) => a.type === 'run_blocked' && a.taskId === agyTask.id).length;
      const blockedMove = await fetch(`${apiUrl}/api/tasks/${agyTask.id}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toLane: 'in_progress' }),
      });
      assert.equal(blockedMove.status, 403);
      assert.equal((await blockedMove.json()).error, 'ENGINE_NOT_APPROVED');
      assert.equal(lockHub.store.getTask(agyTask.id).status, 'PLANNING');
      assert.equal(lockHub.runner.listRuns().length, 0);
      const blockedAfterMove = lockHub.store
        .readBoard()
        .activity.filter((a) => a.type === 'run_blocked' && a.taskId === agyTask.id).length;
      assert.equal(blockedAfterMove, blockedBeforeMove + 1, 'Expected blocked move to record run_blocked activity');

      // 4. Route 3: POST /api/github/import when startInProgress && shouldAutoRun
      const tasksBeforeImport = lockHub.store.listTasks().length;
      const sampleImportIssue = {
        number: 901,
        kind: 'issue',
        repo: 'acme/app',
        title: 'Issue real bloqueada antes de criar',
        body: 'Corrigir `hub/lib/x.mjs`\n- [ ] Critério verificável',
        url: 'https://github.com/acme/app/issues/901',
        labels: ['bug'],
        demo: false,
      };

      // 4a. Unapproved explicit body.engine ('claude') rejects with 403 ENGINE_NOT_APPROVED BEFORE store.createTask (0 orphan tasks)
      const mismatchImportDefault = await fetch(`${apiUrl}/api/github/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardLane: 'in_progress',
          engine: 'claude',
          issue: sampleImportIssue,
        }),
      });
      assert.equal(mismatchImportDefault.status, 403);
      assert.equal((await mismatchImportDefault.json()).error, 'ENGINE_NOT_APPROVED');
      assert.equal(lockHub.store.listTasks().length, tasksBeforeImport, '403 unapproved engine must write 0 orphan tasks');
      assert.equal(lockHub.runner.listRuns().length, 0);

      // 4b. Regression M2: configured defaultEngine ('antigravity') vs body.engine ('mock') also rejects with 409 BEFORE store.createTask
      await fetch(`${apiUrl}/api/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultEngine: 'antigravity' }),
      });
      const mismatchImportCustomDefault = await fetch(`${apiUrl}/api/github/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardLane: 'in_progress',
          engine: 'mock',
          issue: sampleImportIssue,
        }),
      });
      assert.equal(mismatchImportCustomDefault.status, 409);
      assert.equal((await mismatchImportCustomDefault.json()).error, 'ENGINE_MISMATCH');
      assert.equal(lockHub.store.listTasks().length, tasksBeforeImport, '409 mismatch must write 0 orphan tasks');
      await fetch(`${apiUrl}/api/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultEngine: 'mock' }),
      });

      // 4c. Matching card aiEngine + body.engine for an unapproved real engine rejects with 403 BEFORE store.createTask
      const blockedImport = await fetch(`${apiUrl}/api/github/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardLane: 'in_progress',
          aiEngine: 'claude',
          engine: 'claude',
          issue: sampleImportIssue,
        }),
      });
      assert.equal(blockedImport.status, 403);
      assert.equal((await blockedImport.json()).error, 'ENGINE_NOT_APPROVED');
      assert.equal(lockHub.store.listTasks().length, tasksBeforeImport, 'Import must fail BEFORE creating task');
      assert.equal(lockHub.runner.listRuns().length, 0);

      // 5. Unapproved explicit engine on a mock card returns 403 (not 409) and records run_blocked;
      // mock engine and the page's move payload (both with engine: null and with engine omitted) succeed.
      const mockCard = (
        await (
          await fetch(`${apiUrl}/api/tasks`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: 'Card mock funcional',
              boardLane: 'queued',
              assignee: '@developer',
              reviewer: '@code-reviewer',
              acceptanceCriteria: ['Mock continua executando'],
              files: ['hub/mock-ok.mjs'],
              aiEngine: 'mock',
            }),
          })
        ).json()
      ).task;

      const unapprovedOnMockRun = await fetch(`${apiUrl}/api/tasks/${mockCard.id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: 'claude' }),
      });
      assert.equal(unapprovedOnMockRun.status, 403);
      assert.equal((await unapprovedOnMockRun.json()).error, 'ENGINE_NOT_APPROVED');

      const unapprovedOnMockMove = await fetch(`${apiUrl}/api/tasks/${mockCard.id}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toLane: 'in_progress', toStatus: 'IN_PROGRESS', engine: 'claude' }),
      });
      assert.equal(unapprovedOnMockMove.status, 403);
      assert.equal((await unapprovedOnMockMove.json()).error, 'ENGINE_NOT_APPROVED');
      assert.equal(lockHub.store.getTask(mockCard.id).status, 'PLANNING');
      const mockBlockedEvents = lockHub.store
        .readBoard()
        .activity.filter((a) => a.type === 'run_blocked' && a.taskId === mockCard.id && a.engine === 'claude');
      assert.equal(mockBlockedEvents.length, 2);

      // Page's own move request body (api.moveTask arguments from handleMoveTask) with engine: null
      const pageMoveCard = (
        await (
          await fetch(`${apiUrl}/api/tasks`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: 'Card arrastado com engine null',
              boardLane: 'queued',
              assignee: '@developer',
              reviewer: '@code-reviewer',
              acceptanceCriteria: ['Arrastar para Em Execucao inicia mock'],
              files: ['hub/mock-move-null.mjs'],
              aiEngine: 'mock',
            }),
          })
        ).json()
      ).task;
      const pageMoveNullRes = await fetch(`${apiUrl}/api/tasks/${pageMoveCard.id}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toLane: 'in_progress',
          toStatus: 'IN_PROGRESS',
          actor: 'user',
          reason: null,
          blockedNeedsUser: false,
          confirmLevelC: false,
          autoRun: true,
          engine: null,
          expectedMtimeMs: pageMoveCard.mtimeMs,
        }),
      });
      assert.equal(pageMoveNullRes.status, 200);
      const pageMoveNullBody = await pageMoveNullRes.json();
      assert.equal(pageMoveNullBody.task.status, 'IN_PROGRESS');
      assert.equal(pageMoveNullBody.run?.engine, 'mock');
      lockHub.runner.stopRun(pageMoveNullBody.run.runId, 'cleanup');

      // Page's own move request body with engine omitted when unset
      const pageMoveOmittedCard = (
        await (
          await fetch(`${apiUrl}/api/tasks`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: 'Card arrastado sem engine',
              boardLane: 'queued',
              assignee: '@developer',
              reviewer: '@code-reviewer',
              acceptanceCriteria: ['Arrastar sem engine inicia mock'],
              files: ['hub/mock-move-omitted.mjs'],
              aiEngine: 'mock',
            }),
          })
        ).json()
      ).task;
      const pageMoveOmittedRes = await fetch(`${apiUrl}/api/tasks/${pageMoveOmittedCard.id}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toLane: 'in_progress',
          toStatus: 'IN_PROGRESS',
          actor: 'user',
          reason: null,
          blockedNeedsUser: false,
          confirmLevelC: false,
          autoRun: true,
          expectedMtimeMs: pageMoveOmittedCard.mtimeMs,
        }),
      });
      assert.equal(pageMoveOmittedRes.status, 200);
      const pageMoveOmittedBody = await pageMoveOmittedRes.json();
      assert.equal(pageMoveOmittedBody.task.status, 'IN_PROGRESS');
      assert.equal(pageMoveOmittedBody.run?.engine, 'mock');
      lockHub.runner.stopRun(pageMoveOmittedBody.run.runId, 'cleanup');

      const mockRun = await fetch(`${apiUrl}/api/tasks/${mockCard.id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(mockRun.status, 202);
      const mockRunBody = await mockRun.json();
      assert.equal(mockRunBody.run.engine, 'mock');
    } finally {
      await lockHub.stop();
      rmSync(isolatedRepo, { recursive: true, force: true });
    }
  });
});
