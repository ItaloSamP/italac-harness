// The latest tool of each agent and session: what the hook sends, what the hub keeps and what /api/live answers.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { buildEvent } from '../../.claude/hooks/hub-events.mjs';
import { createActivity } from '../lib/activity.mjs';
import { loadAgentToken } from '../lib/agent-token.mjs';
import { listLive } from '../lib/live.mjs';
import { createRunHistory } from '../lib/run-history.mjs';
import { createServer } from '../server.mjs';
import { cleanups, project, repo, tempDir } from './tracker-helpers.mjs';

const NOW = Date.parse('2026-12-26T12:00:00.000Z');
const HOOK = join(repo, '.claude', 'hooks', 'hub-events.mjs');
const enabled = Boolean(JSON.parse(readFileSync(join(repo, '.claude', 'settings.json'), 'utf8')).hooks.PostToolUse);

describe('hook on each tool use', { skip: !enabled && 'PostToolUse is not in settings.json' }, () => {
  const root = resolve('/work/app');
  const use = (tool_name, tool_input, extra = {}) =>
    buildEvent({ hook_event_name: 'PostToolUse', session_id: 'raw-session', cwd: '/x', transcript_path: '/x/PRIVATE', tool_use_id: 'toolu_PRIVATE', tool_name, tool_input, tool_response: { content: 'PRIVATE' }, ...extra }, { CLAUDE_PROJECT_DIR: root });

  it('sends nothing beyond tool, path, identifiers and the description of a command', () => {
    const inputs = {
      Bash: { command: 'PRIVATE --token x' },
      PowerShell: { command: 'PRIVATE' },
      WebFetch: { url: 'https://PRIVATE', prompt: 'PRIVATE' },
      WebSearch: { query: 'PRIVATE' },
      Grep: { pattern: 'PRIVATE', path: join(root, 'PRIVATE') },
      Glob: { pattern: 'PRIVATE' },
      Agent: { subagent_type: 'developer', prompt: 'PRIVATE task-v2-core-01' },
      mcp__server__query: { file_path: join(root, 'PRIVATE'), sql: 'PRIVATE' },
    };
    for (const [tool, input] of Object.entries(inputs)) {
      const e = use(tool, input);
      assert.deepEqual(Object.keys(e).sort(), ['event', 'root', 'session', 'tool'], tool);
      assert.deepEqual([e.event, e.tool, e.root], ['tool', tool, root]);
      assert.match(e.session, /^[0-9a-f]{12}$/);
      assert.ok(!JSON.stringify(e).includes('PRIVATE') && !JSON.stringify(e).includes('raw-session'), tool);
    }
    const e = use('Edit', { file_path: join(root, 'src', 'a.js'), old_string: 'PRIVATE', new_string: 'PRIVATE' }, { agent_id: 'a1', agent_type: 'developer' });
    assert.deepEqual(Object.keys(e).sort(), ['agent', 'agentId', 'event', 'path', 'root', 'session', 'tool']);
    assert.deepEqual([e.path, e.agent, e.agentId], ['src/a.js', 'developer', 'a1']);
    assert.ok(!JSON.stringify(e).includes('PRIVATE'));
    assert.equal(use('NotebookEdit', { notebook_path: join(root, 'n.ipynb'), new_source: 'PRIVATE' }).path, 'n.ipynb');
    assert.equal(use('a tool; with text', {}), null);
  });

  it('drops a path outside the project and the name of a secret', () => {
    for (const file of ['../other/a.js', '../app-2/a.js', '.']) assert.ok(!('path' in use('Read', { file_path: join(root, file) })), file);
    for (const file of ['src/a.js', 7, null, `${root}/a\nb`]) assert.ok(!('path' in use('Read', { file_path: file })), String(file));
    for (const file of ['.env', '.env.local', 'a/.ENV', 'prod.env', '.mcp.local.json', 'k/server.pem', 'x.key', 'x.pfx', 'x.p12', 'x.jks', 'x.kdbx', 'gcp-credentials.json', 'secrets/a.txt', 'data/raw/a.csv', 'dados/a.csv', '.ssh/config', 'id_rsa', '.npmrc', 'agent-token', 'token.txt']) {
      assert.ok(!('path' in use('Read', { file_path: join(root, file) })), file);
    }
    assert.equal(use('Read', { file_path: join(root, 'lib', 'agent-token.mjs') }).path, 'lib/agent-token.mjs');
    assert.equal(use('Read', { file_path: join(root, '..notes', 'environment.md') }).path, '..notes/environment.md');
  });

  it('hub down: exits 0, silent, and keeps nothing', async () => {
    const p = project();
    const hook = spawn(process.execPath, [HOOK], { env: { ...process.env, CLAUDE_PROJECT_DIR: p.dir, HARNESS_HUB_PORT: '1', HARNESS_HUB_TOKEN_FILE: join(p.base, 'none') } });
    let out = '';
    for (const s of [hook.stdout, hook.stderr]) s.on('data', (c) => (out += c));
    hook.stdin.end(JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash', tool_input: { command: 'x' } }));
    assert.equal(await new Promise((r) => hook.on('close', r)), 0);
    assert.equal(out, '');
    assert.equal(existsSync(join(p.dir, '.specs', 'logs', 'hub', 'agent-spool.jsonl')), false);
  });
});

describe('createActivity', () => {
  it('keeps only the latest of each and a short recent list, whatever the number of calls', () => {
    const a = createActivity({ now: () => NOW });
    for (let i = 0; i < 500; i += 1) a.record({ session: 's', agentId: `a${i}`, agent: 'developer', tool: 'Read', path: `src/${i}.js` }, 'app');
    a.record({ session: 's', tool: 'Bash', command: 'PRIVATE' }, 'app');
    a.record({ session: 's', tool: 'Edit', path: 'b.js' }, 'app');
    const s = a.snapshot();
    assert.equal(s.agents.size + s.sessions.length, 200);
    assert.equal(s.recent.length, 30);
    assert.deepEqual(s.agents.get('agent:a499'), { tool: 'Read', path: 'src/499.js', note: null, at: new Date(NOW).toISOString() });
    assert.equal(s.agents.has('agent:a0'), false);
    assert.deepEqual(s.sessions.map((x) => [x.id, x.activity.tool]), [['session:1', 'Edit']]);
    assert.ok(!JSON.stringify(s.recent).includes('PRIVATE'));
  });

  it('refuses a malformed event and drops a path that leaves the project', () => {
    const a = createActivity();
    for (const bad of [null, {}, { session: 's' }, { session: 's', tool: 'rm -rf x' }, { tool: 'Read' }, { session: 's', agentId: null, tool: 'Read' }, { session: 's', agentId: 'a b', tool: 'Read' }]) {
      assert.throws(() => a.record(bad, 'app'), (e) => e.statusCode === 400, JSON.stringify(bad));
    }
    for (const path of ['/etc/x', 'C:/x', 'C:x', '../x', 'a/../../x', '..\\x', 'a\nb', '', 7, 'x'.repeat(301)]) {
      a.record({ session: 's', tool: 'Read', path }, 'app');
      assert.equal(a.snapshot().recent[0].activity.path, null, String(path));
    }
  });

  it('looks a folder up once, listed or not, and again after ten minutes', () => {
    let now = NOW;
    let lookups = 0;
    const a = createActivity({ now: () => now });
    const ask = (root, id) => a.projectOf(root, () => { lookups += 1; return id; });
    assert.deepEqual([ask('/a', 'a'), ask('/a', 'a'), ask('/b', null), ask('/b', null), lookups], ['a', 'a', null, null, 2]);
    now += 10 * 60_000;
    ask('/a', 'a');
    assert.equal(lookups, 3);
  });

  it('a tool used after 30 min of silence says when the agent or the session came back, and later uses keep the date', () => {
    let now = NOW;
    const a = createActivity({ now: () => now });
    const use = (minutes) => {
      now = NOW + minutes * 60_000;
      a.record({ session: 's', agentId: 'a1', agent: 'developer', tool: 'Read' }, 'app');
      a.record({ session: 's', tool: 'Bash' }, 'app');
      const s = a.snapshot();
      return [s.resumed.get('agent:a1') ?? null, s.sessions[0].resumedAt];
    };
    const at = (minutes) => new Date(NOW + minutes * 60_000).toISOString();
    assert.deepEqual(use(0), [null, null]);
    assert.deepEqual(use(29), [null, null]);
    assert.deepEqual(use(60), [at(60), at(60)]); // 31 min of silence
    assert.deepEqual(use(61), [at(60), at(60)]);
    assert.deepEqual(use(100), [at(100), at(100)]);
    assert.deepEqual(a.snapshot().agents.get('agent:a1'), { tool: 'Read', path: null, note: null, at: at(100) });
  });

  it('a session goes quiet, then leaves; one of an unlisted project is never told', () => {
    let now = NOW;
    const a = createActivity({ now: () => now });
    a.record({ session: 's', tool: 'Bash' }, 'app');
    a.record({ session: 'other', tool: 'Bash' }, 'gone');
    const at = (minutes) => listLive({ projects: [{ id: 'app', name: 'App', path: tempDir() }], activity: a.snapshot(), now: NOW + minutes * 60_000 });
    assert.deepEqual(at(1).sessions.map((s) => [s.project.name, s.state]), [['App', 'working']]);
    assert.deepEqual(at(30).sessions.map((s) => s.state), ['no_signal']);
    assert.deepEqual(at(360).sessions, []);
    assert.equal(at(1).recent.length, 1);
  });
});

describe('API', () => {
  async function hubOn(p, extra = {}) {
    const tokenFile = join(tempDir(), 'agent-token');
    const agentToken = loadAgentToken(tokenFile);
    const hub = createServer({ rootDir: p.dir, workspacesDir: p.base, homeRootDir: p.base, pinnedRoots: [], port: 0, skipCliCheck: true, trackIntervalMs: 3600_000, agentToken, ...extra });
    const { port } = await hub.start();
    cleanups.push(() => hub.stop());
    const call = (method, path, body, headers = { 'X-Hub-Token': agentToken }) => new Promise((ok, no) => {
      const req = http.request({ host: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
        let text = '';
        res.setEncoding('utf8').on('data', (c) => (text += c));
        res.on('end', () => ok({ code: res.statusCode, text, body: JSON.parse(text) }));
      });
      req.on('error', no);
      req.end(body && JSON.stringify(body));
    });
    return { call, port, tokenFile };
  }

  it('a tool use reaches /api/live for the agent and the session, and never the event history', async () => {
    const p = project();
    const { call } = await hubOn(p);
    const send = (extra, headers) => call('POST', '/api/agent-events', { root: p.dir, session: 'hash-of-session', ...extra }, headers);
    await send({ event: 'start', agent: 'developer', agentId: 'a1' });
    const before = (await call('GET', '/api/timeline')).body.events.length;
    assert.equal((await send({ event: 'tool', tool: 'Edit', path: 'src/a.js', agent: 'developer', agentId: 'a1' })).code, 202);
    assert.equal((await send({ event: 'tool', tool: 'Bash', command: 'PRIVATE', root: p.v2 })).code, 202, 'a linked worktree');
    assert.equal((await send({ event: 'tool', tool: 'Bash' }, {})).code, 401);
    assert.equal((await send({ event: 'tool', tool: 'Bash', root: tempDir() })).code, 404);
    assert.equal((await send({ event: 'tool' })).code, 400);

    const { text, body } = await call('GET', '/api/live');
    const { at, ...latest } = body.running[0].activity;
    assert.deepEqual([body.running[0].id, latest], ['agent:a1', { tool: 'Edit', path: 'src/a.js', note: null }]);
    assert.equal(body.running[0].lastSignalAt, at);
    assert.deepEqual(body.sessions, [{ id: 'session:1', project: { id: 'app', name: 'app' }, state: 'working', resumedAt: null, activity: { tool: 'Bash', path: null, note: null, at: body.sessions[0].activity.at } }]);
    assert.deepEqual(body.recent.map((r) => [r.id, r.agent, r.tool, r.path]), [['session:1', null, 'Bash', null], ['agent:a1', '@developer', 'Edit', 'src/a.js']]);
    assert.ok(!text.includes('PRIVATE') && !text.includes('hash-of-session'));
    assert.equal((await call('GET', '/api/timeline')).body.events.length, before);
  });

  it('GET /api/runs/history lists the recorded runs of this project, by card, without machine paths', async () => {
    const p = project();
    const runsDir = join(tempDir(), 'runs');
    const history = createRunHistory({ dir: runsDir });
    const run = (runId, taskId, rootDir = p.dir) => history.start({ runId, taskId, rootDir, engine: 'claude', status: 'completed', startedAt: new Date().toISOString() });
    run('run-1-aaaaaa', 'task-x');
    run('run-2-bbbbbb', 'task-y');
    run('run-3-cccccc', 'task-x', join(p.base, 'other'));
    const { call } = await hubOn(p, { runsDir });
    const all = await call('GET', '/api/runs/history');
    assert.equal(all.code, 200);
    assert.deepEqual(all.body.runs.map((r) => r.runId).sort(), ['run-1-aaaaaa', 'run-2-bbbbbb']);
    assert.ok(!all.text.includes('rootDir'));
    assert.deepEqual((await call('GET', '/api/runs/history?taskId=task-x')).body.runs.map((r) => r.runId), ['run-1-aaaaaa']);
    const without = await hubOn(project());
    assert.deepEqual((await without.call('GET', '/api/runs/history')).body, { ok: true, runs: [] });
  });
});
