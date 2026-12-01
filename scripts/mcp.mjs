#!/usr/bin/env node
// CLI for managing secret-free MCP configs (.mcp.json + .cursor/mcp.json) and optional packs.
// Usage:
//   node scripts/mcp.mjs list [--root <dir>]
//   node scripts/mcp.mjs enable <id...> [--root <dir>] [--no-cursor]
//   node scripts/mcp.mjs disable <id...> [--root <dir>] [--no-cursor]
//   node scripts/mcp.mjs preset <name> [--root <dir>] [--with-pack] [--no-cursor]

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMcpPreset, getMcpState, getPacksState, toggleMcpServer } from '../hub/lib/mcp.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const harnessRoot = resolve(__dirname, '..');

const rawArgs = process.argv.slice(2);
let root = process.cwd();
let syncCursor = true;
let withPack = false;
const positional = [];

for (let i = 0; i < rawArgs.length; i += 1) {
  const a = rawArgs[i];
  if (a === '--root') {
    root = resolve(rawArgs[++i] || '.');
  } else if (a === '--no-cursor') {
    syncCursor = false;
  } else if (a === '--with-pack') {
    withPack = true;
  } else if (a === '--help' || a === '-h') {
    console.log(`Usage:
  node scripts/mcp.mjs list [--root <dir>]
  node scripts/mcp.mjs enable <id...> [--root <dir>] [--no-cursor]
  node scripts/mcp.mjs disable <id...> [--root <dir>] [--no-cursor]
  node scripts/mcp.mjs preset <data|bi|automation|design|core> [--root <dir>] [--with-pack] [--no-cursor]`);
    process.exit(0);
  } else {
    positional.push(a);
  }
}

const [cmd, ...rest] = positional;

try {
  if (!cmd || cmd === 'list') {
    const state = getMcpState(root, { harnessRootDir: harnessRoot });
    const packs = getPacksState(root, { harnessRootDir: harnessRoot });
    console.log(`Workspace: ${root}`);
    console.log(`MCPs: ${state.summary.enabledCount}/${state.summary.totalCatalog} enabled (${state.summary.readyCount} ready, ${state.summary.warningCount} warnings)`);
    for (const s of state.servers) {
      const mark = s.enabled ? (s.status === 'ready' ? '✔' : '!') : '·';
      const envNote = s.missingEnv.length ? ` [missing env: ${s.missingEnv.join(', ')}]` : '';
      const binNote = s.enabled && s.binaryAvailable === false ? ` [missing binary: ${s.binary}]` : '';
      console.log(`  ${mark} ${s.id.padEnd(18)} ${s.category.padEnd(18)} ${s.status}${envNote}${binNote}`);
    }
    console.log(`\nPresets: ${state.presets.map((p) => p.id).join(', ')}`);
    console.log(`Packs:   ${packs.packs.map((p) => `${p.id}(${p.installed ? 'installed' : 'available'})`).join(', ')}`);
    process.exit(0);
  }

  if (cmd === 'enable' || cmd === 'disable') {
    if (!rest.length) {
      console.error(`usage: node scripts/mcp.mjs ${cmd} <id...> [--root <dir>]`);
      process.exit(1);
    }
    const ids = rest.flatMap((x) => x.split(',')).filter(Boolean);
    let state = null;
    for (const id of ids) {
      state = toggleMcpServer(root, { id, enabled: cmd === 'enable', syncCursor, harnessRootDir: harnessRoot });
      console.log(`${cmd === 'enable' ? 'enabled ' : 'disabled'} ${id}`);
    }
    if (state) {
      const missing = state.servers.filter((s) => s.enabled && s.missingEnv.length > 0);
      for (const s of missing) {
        console.log(`note    ${s.id} requires env var(s): ${s.missingEnv.join(', ')} (set via $env:VAR="..." — never put tokens in .mcp.json)`);
      }
    }
    process.exit(0);
  }

  if (cmd === 'preset') {
    const presetId = rest[0];
    if (!presetId) {
      console.error('usage: node scripts/mcp.mjs preset <data|bi|automation|design|core> [--root <dir>] [--with-pack]');
      process.exit(1);
    }
    const res = applyMcpPreset(root, {
      presetId,
      syncCursor,
      includeRecommendedPack: withPack,
      harnessRootDir: harnessRoot,
    });
    console.log(`preset  ${res.preset.id}: enabled ${res.preset.servers.join(', ')}`);
    if (res.packInstalled) console.log(`pack    ${res.packInstalled} installed`);
    for (const s of res.mcp.servers.filter((x) => x.enabled && x.missingEnv.length > 0)) {
      console.log(`note    ${s.id} requires env var(s): ${s.missingEnv.join(', ')}`);
    }
    process.exit(0);
  }

  console.error(`Unknown command: ${cmd}. Run with --help.`);
  process.exit(1);
} catch (err) {
  console.error(`ERROR ${err?.message || err}`);
  process.exit(1);
}
