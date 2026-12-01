import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyMcpPreset,
  assertNoLiteralSecrets,
  getMcpState,
  getPacksState,
  toggleMcpServer,
  togglePack,
} from '../lib/mcp.mjs';
import { createServer } from '../server.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..');

const tempDirs = [];
function makeTmp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const d of tempDirs) {
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
});

describe('hub/lib/mcp.mjs — Secret-Free MCP & Optional Skill Packs', () => {
  it('loads curated catalog, toggles MCPs into .mcp.json + .cursor/mcp.json, and never leaks env values', () => {
    const ws = makeTmp('hub-mcp-unit-');
    const fakeSecret = 'sbp_super_secret_token_do_not_leak_999999';

    const initial = getMcpState(ws, {
      harnessRootDir: REPO_ROOT,
      skipCliCheck: true,
      env: { SUPABASE_ACCESS_TOKEN: fakeSecret },
    });
    assert.ok(initial.servers.length >= 10);
    assert.equal(initial.summary.enabledCount, 0);
    assert.ok(!JSON.stringify(initial).includes(fakeSecret), 'must never echo secret env values');

    const afterEnable = toggleMcpServer(ws, {
      id: 'supabase',
      enabled: true,
      harnessRootDir: REPO_ROOT,
      skipCliCheck: true,
    });
    assert.equal(afterEnable.summary.enabledCount, 1);
    assert.ok(existsSync(join(ws, '.mcp.json')));
    assert.ok(existsSync(join(ws, '.cursor', 'mcp.json')));

    const mcpJson = readFileSync(join(ws, '.mcp.json'), 'utf8');
    assert.ok(mcpJson.includes('${SUPABASE_ACCESS_TOKEN}'));
    assert.ok(!mcpJson.includes(fakeSecret));

    const checkedWithEnv = getMcpState(ws, {
      harnessRootDir: REPO_ROOT,
      skipCliCheck: true,
      env: { SUPABASE_ACCESS_TOKEN: fakeSecret },
    });
    const supa = checkedWithEnv.servers.find((s) => s.id === 'supabase');
    assert.equal(supa.status, 'ready');
    assert.equal(supa.missingEnv.length, 0);
    assert.ok(!JSON.stringify(checkedWithEnv).includes(fakeSecret));

    const afterDisable = toggleMcpServer(ws, {
      id: 'supabase',
      enabled: false,
      harnessRootDir: REPO_ROOT,
      skipCliCheck: true,
    });
    assert.equal(afterDisable.summary.enabledCount, 0);
  });

  it('rejects literal secrets in MCP configs with LITERAL_SECRET_FORBIDDEN (422)', () => {
    assert.throws(
      () =>
        assertNoLiteralSecrets({
          n8n: {
            command: 'npx',
            args: ['-y', 'n8n-mcp'],
            env: { N8N_API_KEY: 'real-hardcoded-api-key-12345' },
          },
        }),
      (err) => err?.code === 'LITERAL_SECRET_FORBIDDEN' && err?.statusCode === 422,
    );

    assert.throws(
      () =>
        assertNoLiteralSecrets({
          pg: {
            command: 'npx',
            args: ['--dsn', 'postgresql://admin:hunter2@prod.db:5432/bank'],
          },
        }),
      (err) => err?.code === 'LITERAL_SECRET_FORBIDDEN' && err?.statusCode === 422,
    );

    assert.throws(
      () =>
        assertNoLiteralSecrets({
          hdrBypass: {
            type: 'http',
            url: 'https://example.internal/mcp',
            headers: { Authorization: 'Basic dXNlcjpwYXNz${X}' },
          },
        }),
      (err) => err?.code === 'LITERAL_SECRET_FORBIDDEN' && err?.statusCode === 422,
    );

    assert.throws(
      () =>
        assertNoLiteralSecrets({
          argBypass: {
            command: 'npx',
            args: ['--api-key', 'my-secret-value-123'],
          },
        }),
      (err) => err?.code === 'LITERAL_SECRET_FORBIDDEN' && err?.statusCode === 422,
    );

    // Placeholder syntax is allowed
    assert.doesNotThrow(() =>
      assertNoLiteralSecrets({
        n8n: {
          command: 'npx',
          args: ['-y', 'n8n-mcp'],
          env: { N8N_API_KEY: '${N8N_API_KEY}', N8N_API_URL: '${N8N_API_URL}' },
          headers: { Authorization: 'Bearer ${N8N_API_KEY}' },
        },
      }),
    );
  });

  it('applies data preset with recommended data pack and toggles pack install/remove cleanly', () => {
    const ws = makeTmp('hub-pack-unit-');
    const res = applyMcpPreset(ws, {
      presetId: 'data',
      includeRecommendedPack: true,
      harnessRootDir: REPO_ROOT,
      skipCliCheck: true,
    });
    assert.equal(res.packInstalled, 'data');
    assert.ok(res.mcp.enabledIds.includes('powerbi-modeling'));
    assert.ok(res.mcp.enabledIds.includes('microsoft-learn'));
    assert.ok(existsSync(join(ws, '.claude', 'packs', 'data.json')));
    assert.ok(existsSync(join(ws, '.claude', 'skills', 'banking-data-security', 'SKILL.md')));
    assert.ok(existsSync(join(ws, '.claude', 'skills', 'pbi-modelo-review', 'SKILL.md')));

    const packsAfter = getPacksState(ws, { harnessRootDir: REPO_ROOT });
    const dataPack = packsAfter.packs.find((p) => p.id === 'data');
    assert.equal(dataPack.installed, true);
    assert.equal(dataPack.installedSkillCount, 13);

    const afterRemove = togglePack(ws, { id: 'data', enabled: false, harnessRootDir: REPO_ROOT });
    assert.equal(afterRemove.packs.find((p) => p.id === 'data').installed, false);
    assert.equal(existsSync(join(ws, '.claude', 'skills', 'banking-data-security')), false);
  });

  it('CLI scripts/mcp.mjs supports list, enable, preset and disable', () => {
    const ws = makeTmp('hub-mcp-cli-');
    const cli = join(REPO_ROOT, 'scripts', 'mcp.mjs');
    const out1 = execFileSync(process.execPath, [cli, 'enable', 'powerbi-modeling,figma', '--root', ws], {
      encoding: 'utf8',
    });
    assert.ok(out1.includes('enabled  powerbi-modeling'));
    assert.ok(out1.includes('enabled  figma'));

    const out2 = execFileSync(process.execPath, [cli, 'list', '--root', ws], { encoding: 'utf8' });
    assert.ok(out2.includes('2/10 enabled'));

    const out3 = execFileSync(process.execPath, [cli, 'disable', 'figma', '--root', ws], { encoding: 'utf8' });
    assert.ok(out3.includes('disabled figma'));
  });

  it('honours syncCursor: false even when .cursor/ exists and refuses to overwrite malformed .mcp.json', () => {
    const ws = makeTmp('hub-mcp-edge-');
    mkdirSync(join(ws, '.cursor'), { recursive: true });
    toggleMcpServer(ws, {
      id: 'figma',
      enabled: true,
      syncCursor: false,
      harnessRootDir: REPO_ROOT,
      skipCliCheck: true,
    });
    assert.equal(existsSync(join(ws, '.mcp.json')), true);
    assert.equal(existsSync(join(ws, '.cursor', 'mcp.json')), false);

    const broken = '{ "mcpServers": { "custom": ';
    writeFileSync(join(ws, '.mcp.json'), broken, 'utf8');
    assert.throws(
      () =>
        toggleMcpServer(ws, {
          id: 'n8n',
          enabled: true,
          harnessRootDir: REPO_ROOT,
          skipCliCheck: true,
        }),
      (err) => err?.code === 'INVALID_MCP_JSON' && err?.statusCode === 422,
    );
    assert.equal(readFileSync(join(ws, '.mcp.json'), 'utf8'), broken);
  });
});

describe('Harness Hub HTTP API — /api/mcp & /api/packs', () => {
  it('exposes GET /api/mcp, POST /api/mcp/toggle, POST /api/mcp/preset, and POST /api/packs/toggle', async () => {
    const baseDir = makeTmp('hub-mcp-http-');
    const wsDir = join(baseDir, 'demo-ds');
    const srv = createServer({
      rootDir: REPO_ROOT,
      workspacesDir: baseDir,
      port: 0,
      skipCliCheck: true,
    });
    const { url } = await srv.start();
    try {
      // Create a clean workspace via API with data pack + data MCP preset
      const createdRes = await fetch(`${url}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'demo-ds',
          initGit: false,
          installHarness: true,
          packs: ['data'],
          mcpPreset: 'bi',
          openAfterCreate: true,
        }),
      });
      assert.equal(createdRes.status, 201);
      const created = await createdRes.json();
      assert.equal(created.ok, true);
      assert.ok(existsSync(join(wsDir, '.mcp.json')));
      assert.ok(existsSync(join(wsDir, '.claude', 'packs', 'data.json')));
      assert.ok(existsSync(join(wsDir, '.claude', 'settings.json')), 'Hub-created workspace must activate settings.harness.json');

      // CSRF protection: cross-origin POST must return 403, non-JSON Content-Type must return 415
      const csrfRes = await fetch(`${url}/api/mcp/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        body: JSON.stringify({ id: 'n8n', enabled: true }),
      });
      assert.equal(csrfRes.status, 403);

      const textRes = await fetch(`${url}/api/mcp/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ id: 'n8n', enabled: true }),
      });
      assert.equal(textRes.status, 415);

      const mcpGet = await (await fetch(`${url}/api/mcp`)).json();
      assert.equal(mcpGet.ok, true);
      assert.ok(mcpGet.mcp.enabledIds.includes('powerbi-modeling'));
      assert.equal(mcpGet.packs.summary.installedCount, 1);

      const packsGet = await (await fetch(`${url}/api/packs`)).json();
      assert.equal(packsGet.ok, true);
      assert.equal(packsGet.packs.summary.installedCount, 1);

      const toggleRes = await fetch(`${url}/api/mcp/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'n8n', enabled: true }),
      });
      assert.equal(toggleRes.status, 200);
      const toggled = await toggleRes.json();
      assert.ok(toggled.mcp.enabledIds.includes('n8n'));

      const packOff = await fetch(`${url}/api/packs/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'data', enabled: false }),
      });
      assert.equal(packOff.status, 200);
      const packOffJson = await packOff.json();
      assert.equal(packOffJson.packs.summary.installedCount, 0);
    } finally {
      await srv.stop();
    }
  });
});
