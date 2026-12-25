// MCP Server Catalog & Optional Skill Pack Manager for Harness Hub and CLI.
// Strictly enforces secret-free .mcp.json / .cursor/mcp.json configs (env placeholders only),
// atomic writes, path containment, and zero secret-value exposure in API responses.
// Zero dependencies — Node.js v24 native ESM.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { locatorArgs } from './no-cwd-exec.mjs';
import { StoreError } from './store.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_HARNESS_ROOT = resolve(__dirname, '..', '..');

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,48}$/;
const ENV_PLACEHOLDER_RE = /^\$\{[A-Z][A-Z0-9_]*\}$/;
const SENSITIVE_KEY_RE = /(token|secret|password|passwd|api[_-]?key|dsn|auth|credential|private[_-]?key)/i;
const ALLOWED_AUTH_HEADER_RE = /^(?:(?:Bearer|Basic|Token|ApiKey|Api-Key)\s+)?\$\{[A-Z][A-Z0-9_]*\}$/i;
const LITERAL_SECRET_VALUE_RE =
  /(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sbp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN\s+[A-Z ]*PRIVATE KEY-----|Bearer\s+(?!\$\{[A-Z][A-Z0-9_]*\})[^\s]{8,}|Basic\s+(?!\$\{[A-Z][A-Z0-9_]*\})[A-Za-z0-9+/=]{8,}|:\/\/[^:/\s$]+:[^@\s$]+@)/i;

const binaryCache = new Map();

function normalizeCase(p) {
  const r = resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

function assertContainedInWorkspace(wsPath, targetPath) {
  const realRoot = existsSync(wsPath) ? realpathSync(wsPath) : resolve(wsPath);
  let probe = resolve(targetPath);
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  const realProbe = existsSync(probe) ? realpathSync(probe) : probe;
  const rootNorm = normalizeCase(realRoot);
  const probeNorm = normalizeCase(realProbe);
  const rootWithSep = rootNorm.endsWith(sep) ? rootNorm : rootNorm + sep;
  if (probeNorm !== rootNorm && !probeNorm.startsWith(rootWithSep)) {
    throw new StoreError(
      'PATH_TRAVERSAL',
      'Caminho ou symlink apontando para fora do workspace bloqueado.',
      403,
    );
  }
}

function writeFileAtomic(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    writeFileSync(tmpPath, content, 'utf8');
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore cleanup failure
    }
    throw err;
  }
}

export function validateId(id, label = 'ID') {
  if (typeof id !== 'string' || !ID_RE.test(id)) {
    throw new StoreError(
      'INVALID_ID',
      `${label} inválido: "${String(id)}". Use apenas letras minúsculas, números, '-' e '_'.`,
      400,
    );
  }
  return id;
}

function checkBinaryAvailable(binary, skipCliCheck = false) {
  if (!binary) return true;
  if (skipCliCheck) return null;
  if (binaryCache.has(binary)) return binaryCache.get(binary);
  const probe = process.platform === 'win32' ? 'where' : 'which';
  let found = false;
  try {
    execFileSync(probe, locatorArgs(binary), {
      stdio: ['ignore', 'ignore', 'ignore'],
      shell: false,
      timeout: 3000,
    });
    found = true;
  } catch {
    found = false;
  }
  binaryCache.set(binary, found);
  return found;
}

/**
 * Detects literal secrets in an MCP server config object.
 * Returns an array of offending field descriptors (never returning the secret value).
 */
export function findLiteralSecretIssues(serverId, cfg) {
  const issues = [];
  if (!cfg || typeof cfg !== 'object') return issues;

  if (cfg.env && typeof cfg.env === 'object') {
    for (const [k, v] of Object.entries(cfg.env)) {
      if (typeof v !== 'string') continue;
      if (LITERAL_SECRET_VALUE_RE.test(v)) {
        issues.push(`${serverId}.env.${k}`);
      } else if (SENSITIVE_KEY_RE.test(k) && v.trim() !== '' && !ENV_PLACEHOLDER_RE.test(v.trim())) {
        issues.push(`${serverId}.env.${k}`);
      }
    }
  }

  if (cfg.headers && typeof cfg.headers === 'object') {
    for (const [k, v] of Object.entries(cfg.headers)) {
      if (typeof v !== 'string') continue;
      const trimmed = v.trim();
      if (LITERAL_SECRET_VALUE_RE.test(trimmed)) {
        issues.push(`${serverId}.headers.${k}`);
      } else if (SENSITIVE_KEY_RE.test(k) && trimmed !== '' && !ALLOWED_AUTH_HEADER_RE.test(trimmed)) {
        issues.push(`${serverId}.headers.${k}`);
      }
    }
  }

  if (Array.isArray(cfg.args)) {
    for (let i = 0; i < cfg.args.length; i += 1) {
      const a = cfg.args[i];
      if (typeof a !== 'string') continue;
      if (LITERAL_SECRET_VALUE_RE.test(a)) {
        issues.push(`${serverId}.args[${i}]`);
        continue;
      }
      const eqMatch = a.match(/^(--?[a-zA-Z0-9_-]+)=(.+)$/);
      if (eqMatch && SENSITIVE_KEY_RE.test(eqMatch[1]) && !ENV_PLACEHOLDER_RE.test(eqMatch[2].trim())) {
        issues.push(`${serverId}.args[${i}]`);
        continue;
      }
      if (/^--?[a-zA-Z0-9_-]+$/.test(a) && SENSITIVE_KEY_RE.test(a) && i + 1 < cfg.args.length) {
        const nextVal = String(cfg.args[i + 1] ?? '').trim();
        if (nextVal && !ENV_PLACEHOLDER_RE.test(nextVal)) {
          issues.push(`${serverId}.args[${i + 1}]`);
        }
      }
    }
  }

  if (typeof cfg.url === 'string' && LITERAL_SECRET_VALUE_RE.test(cfg.url)) {
    issues.push(`${serverId}.url`);
  }

  return issues;
}

export function assertNoLiteralSecrets(mcpServers) {
  const issues = [];
  if (mcpServers && typeof mcpServers === 'object') {
    for (const [id, cfg] of Object.entries(mcpServers)) {
      issues.push(...findLiteralSecretIssues(id, cfg));
    }
  }
  if (issues.length > 0) {
    throw new StoreError(
      'LITERAL_SECRET_FORBIDDEN',
      `Segredo literal detectado em configuração MCP (${issues.join(', ')}). Use placeholders \${VAR_DE_AMBIENTE} e defina o valor via $env:VAR no terminal.`,
      422,
      { fields: issues },
    );
  }
}

function readJsonFileSafe(filePath) {
  if (!existsSync(filePath)) return { exists: false, data: null, error: null };
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { exists: true, data: null, error: 'JSON raiz não é um objeto.' };
    }
    return { exists: true, data: parsed, error: null };
  } catch (err) {
    return { exists: true, data: null, error: err?.message || 'JSON inválido.' };
  }
}

export function loadMcpCatalog(harnessRootDir = DEFAULT_HARNESS_ROOT) {
  const catalogPath = join(resolve(harnessRootDir), 'optional', 'mcp', 'catalog.json');
  const res = readJsonFileSafe(catalogPath);
  if (!res.exists || !res.data) {
    return { version: 1, presets: [], servers: [] };
  }
  return {
    version: res.data.version ?? 1,
    presets: Array.isArray(res.data.presets) ? res.data.presets : [],
    servers: Array.isArray(res.data.servers) ? res.data.servers : [],
  };
}

function redactConfigForUi(cfg) {
  if (!cfg || typeof cfg !== 'object') return {};
  const out = {};
  if (cfg.type) out.type = String(cfg.type);
  if (cfg.url) {
    const rawUrl = String(cfg.url);
    if (LITERAL_SECRET_VALUE_RE.test(rawUrl)) {
      out.url = '[REDACTED_URL]';
    } else {
      const qIdx = rawUrl.indexOf('?');
      out.url = qIdx > -1 ? `${rawUrl.slice(0, qIdx)}?[REDACTED]` : rawUrl;
    }
  }
  if (cfg.command) out.command = String(cfg.command);
  if (Array.isArray(cfg.args)) {
    const redactedArgs = [];
    for (let i = 0; i < cfg.args.length; i += 1) {
      const a = String(cfg.args[i]);
      const prev = i > 0 ? String(cfg.args[i - 1]) : '';
      const eqMatch = a.match(/^(--?[a-zA-Z0-9_-]+)=(.+)$/);
      if (LITERAL_SECRET_VALUE_RE.test(a)) {
        redactedArgs.push('[REDACTED]');
      } else if (eqMatch && SENSITIVE_KEY_RE.test(eqMatch[1]) && !ENV_PLACEHOLDER_RE.test(eqMatch[2].trim())) {
        redactedArgs.push(`${eqMatch[1]}=[REDACTED]`);
      } else if (/^--?[a-zA-Z0-9_-]+$/.test(prev) && SENSITIVE_KEY_RE.test(prev) && !ENV_PLACEHOLDER_RE.test(a.trim())) {
        redactedArgs.push('[REDACTED]');
      } else {
        redactedArgs.push(a);
      }
    }
    out.args = redactedArgs;
  }
  if (cfg.env && typeof cfg.env === 'object') {
    out.envKeys = Object.keys(cfg.env);
  }
  return out;
}

export function getMcpState(workspacePath, options = {}) {
  const wsPath = resolve(workspacePath);
  const harnessRoot = resolve(options.harnessRootDir || DEFAULT_HARNESS_ROOT);
  const skipCliCheck = Boolean(options.skipCliCheck);
  const envSource = options.env || process.env;

  const catalog = loadMcpCatalog(harnessRoot);
  const claudeMcpPath = join(wsPath, '.mcp.json');
  const cursorMcpPath = join(wsPath, '.cursor', 'mcp.json');

  const claudeFile = readJsonFileSafe(claudeMcpPath);
  const cursorFile = readJsonFileSafe(cursorMcpPath);

  const configuredServers =
    claudeFile.data && claudeFile.data.mcpServers && typeof claudeFile.data.mcpServers === 'object'
      ? claudeFile.data.mcpServers
      : {};
  const cursorServers =
    cursorFile.data && cursorFile.data.mcpServers && typeof cursorFile.data.mcpServers === 'object'
      ? cursorFile.data.mcpServers
      : {};

  const catalogIds = new Set(catalog.servers.map((s) => s.id));
  const enabledIds = Object.keys(configuredServers);

  const servers = catalog.servers.map((entry) => {
    const enabled = Object.prototype.hasOwnProperty.call(configuredServers, entry.id);
    const cursorEnabled = Object.prototype.hasOwnProperty.call(cursorServers, entry.id);
    const requiredEnv = Array.isArray(entry.requiredEnv) ? entry.requiredEnv : [];
    const envStatus = requiredEnv.map((varName) => ({
      name: varName,
      present: Boolean(envSource[varName] && String(envSource[varName]).trim() !== ''),
    }));
    const missingEnv = envStatus.filter((e) => !e.present).map((e) => e.name);
    const binaryOk = checkBinaryAvailable(entry.binary, skipCliCheck);
    const secretIssues = enabled ? findLiteralSecretIssues(entry.id, configuredServers[entry.id]) : [];

    let status = 'available';
    if (enabled) {
      if (secretIssues.length > 0) status = 'secret_warning';
      else if (missingEnv.length > 0) status = 'missing_env';
      else if (binaryOk === false) status = 'missing_binary';
      else status = 'ready';
    }

    return {
      id: entry.id,
      name: entry.name,
      category: entry.category,
      description: entry.description,
      transport: entry.transport,
      readOnlyDefault: Boolean(entry.readOnlyDefault),
      binary: entry.binary || null,
      binaryAvailable: binaryOk,
      pairsWithSkill: entry.pairsWithSkill || null,
      securityNote: entry.securityNote || '',
      // Catalog launch line for the detail modal; the catalog only holds ${VAR} placeholders, never secrets.
      launch: entry.config?.command
        ? [entry.config.command, ...(Array.isArray(entry.config.args) ? entry.config.args : [])].join(' ')
        : String(entry.config?.url || ''),
      requiredEnv: envStatus,
      missingEnv,
      enabled,
      cursorSynced: enabled === cursorEnabled,
      secretWarningFields: secretIssues,
      status,
    };
  });

  const customServers = [];
  for (const [id, cfg] of Object.entries(configuredServers)) {
    if (catalogIds.has(id)) continue;
    const secretIssues = findLiteralSecretIssues(id, cfg);
    customServers.push({
      id,
      enabled: true,
      cursorSynced: Object.prototype.hasOwnProperty.call(cursorServers, id),
      secretWarningFields: secretIssues,
      configPreview: redactConfigForUi(cfg),
    });
  }

  const readyCount = servers.filter((s) => s.enabled && s.status === 'ready').length;
  const warningCount =
    servers.filter((s) => s.enabled && s.status !== 'ready').length +
    customServers.filter((c) => c.secretWarningFields.length > 0).length;

  return {
    catalogVersion: catalog.version,
    presets: catalog.presets,
    servers,
    customServers,
    enabledIds,
    files: {
      claudeMcp: { path: '.mcp.json', exists: claudeFile.exists, error: claudeFile.error },
      cursorMcp: { path: '.cursor/mcp.json', exists: cursorFile.exists, error: cursorFile.error },
    },
    summary: {
      totalCatalog: servers.length,
      enabledCount: enabledIds.length,
      readyCount,
      warningCount,
    },
  };
}

function readExistingMcpFileOrThrow(filePath, label) {
  const res = readJsonFileSafe(filePath);
  if (res.exists && res.error) {
    throw new StoreError(
      'INVALID_MCP_JSON',
      `${label} contém JSON inválido (${res.error}). Corrija o arquivo antes de alterar MCPs para evitar perda de configurações existentes.`,
      422,
    );
  }
  return res;
}

function writeWorkspaceMcpFiles(wsPath, nextMcpServers, { syncCursor = true } = {}) {
  assertNoLiteralSecrets(nextMcpServers);
  const claudeMcpPath = join(wsPath, '.mcp.json');
  assertContainedInWorkspace(wsPath, claudeMcpPath);
  const existingClaude = readExistingMcpFileOrThrow(claudeMcpPath, '.mcp.json');
  const baseClaude =
    existingClaude.data && typeof existingClaude.data === 'object' ? { ...existingClaude.data } : {};
  baseClaude.mcpServers = nextMcpServers;

  let cursorUpdated = false;
  const cursorDir = join(wsPath, '.cursor');
  const cursorMcpPath = join(cursorDir, 'mcp.json');
  let baseCursor = null;
  if (syncCursor) {
    assertContainedInWorkspace(wsPath, cursorMcpPath);
    const existingCursor = readExistingMcpFileOrThrow(cursorMcpPath, '.cursor/mcp.json');
    baseCursor =
      existingCursor.data && typeof existingCursor.data === 'object' ? { ...existingCursor.data } : {};
    baseCursor.mcpServers = nextMcpServers;
  }

  writeFileAtomic(claudeMcpPath, `${JSON.stringify(baseClaude, null, 2)}\n`);
  if (syncCursor && baseCursor) {
    writeFileAtomic(cursorMcpPath, `${JSON.stringify(baseCursor, null, 2)}\n`);
    cursorUpdated = true;
  }

  return { claudeMcpPath, cursorUpdated };
}

export function toggleMcpServer(workspacePath, options = {}) {
  const wsPath = resolve(workspacePath);
  const harnessRoot = resolve(options.harnessRootDir || DEFAULT_HARNESS_ROOT);
  const id = validateId(options.id, 'MCP server ID');
  const enabled = Boolean(options.enabled);
  const syncCursor = options.syncCursor !== false;

  const catalog = loadMcpCatalog(harnessRoot);
  const entry = catalog.servers.find((s) => s.id === id);

  const claudeFile = readExistingMcpFileOrThrow(join(wsPath, '.mcp.json'), '.mcp.json');
  const currentServers =
    claudeFile.data && claudeFile.data.mcpServers && typeof claudeFile.data.mcpServers === 'object'
      ? { ...claudeFile.data.mcpServers }
      : {};

  if (enabled) {
    if (!entry) {
      throw new StoreError('UNKNOWN_MCP_SERVER', `Servidor MCP não encontrado no catálogo: "${id}".`, 404);
    }
    currentServers[id] = structuredClone(entry.config);
  } else {
    delete currentServers[id];
  }

  writeWorkspaceMcpFiles(wsPath, currentServers, { syncCursor });
  return getMcpState(wsPath, { harnessRootDir: harnessRoot, skipCliCheck: options.skipCliCheck });
}

export function applyMcpPreset(workspacePath, options = {}) {
  const wsPath = resolve(workspacePath);
  const harnessRoot = resolve(options.harnessRootDir || DEFAULT_HARNESS_ROOT);
  const presetId = validateId(options.presetId, 'MCP preset ID');
  const syncCursor = options.syncCursor !== false;

  const catalog = loadMcpCatalog(harnessRoot);
  const preset = catalog.presets.find((p) => p.id === presetId);
  if (!preset) {
    throw new StoreError('UNKNOWN_MCP_PRESET', `Preset MCP não encontrado: "${presetId}".`, 404);
  }

  const claudeFile = readExistingMcpFileOrThrow(join(wsPath, '.mcp.json'), '.mcp.json');
  const currentServers =
    claudeFile.data && claudeFile.data.mcpServers && typeof claudeFile.data.mcpServers === 'object'
      ? { ...claudeFile.data.mcpServers }
      : {};

  for (const serverId of preset.servers || []) {
    const entry = catalog.servers.find((s) => s.id === serverId);
    if (entry) {
      currentServers[serverId] = structuredClone(entry.config);
    }
  }

  writeWorkspaceMcpFiles(wsPath, currentServers, { syncCursor });

  let packInstalled = null;
  if (options.includeRecommendedPack && preset.recommendedPack) {
    togglePack(wsPath, { id: preset.recommendedPack, enabled: true, harnessRootDir: harnessRoot });
    packInstalled = preset.recommendedPack;
  }

  return {
    preset,
    packInstalled,
    mcp: getMcpState(wsPath, { harnessRootDir: harnessRoot, skipCliCheck: options.skipCliCheck }),
  };
}

// ---- Optional Skill Packs ---------------------------------------------------

export function listAvailablePacks(harnessRootDir = DEFAULT_HARNESS_ROOT) {
  const packsDir = join(resolve(harnessRootDir), 'optional', 'packs');
  if (!existsSync(packsDir)) return [];
  const packs = [];
  for (const entry of readdirSync(packsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(packsDir, entry.name, 'pack.json');
    const parsed = readJsonFileSafe(manifestPath);
    if (!parsed.data) continue;
    packs.push({
      id: entry.name,
      name: parsed.data.name || entry.name,
      description: parsed.data.description || '',
      descBudget: Number(parsed.data.descBudget || 0),
      skills: Array.isArray(parsed.data.skills) ? parsed.data.skills : [],
      dirPath: join(packsDir, entry.name),
    });
  }
  return packs.sort((a, b) => a.id.localeCompare(b.id));
}

export function getPacksState(workspacePath, options = {}) {
  const wsPath = resolve(workspacePath);
  const harnessRoot = resolve(options.harnessRootDir || DEFAULT_HARNESS_ROOT);
  const available = listAvailablePacks(harnessRoot);

  const packs = available.map((pack) => {
    const installedManifest = readJsonFileSafe(join(wsPath, '.claude', 'packs', `${pack.id}.json`));
    const installed = Boolean(installedManifest.exists && installedManifest.data);
    const installedSkillCount = pack.skills.filter((s) =>
      existsSync(join(wsPath, '.claude', 'skills', s, 'SKILL.md')),
    ).length;

    return {
      id: pack.id,
      name: pack.name,
      description: pack.description,
      descBudget: pack.descBudget,
      skills: pack.skills,
      installed,
      installedSkillCount,
      totalSkills: pack.skills.length,
      upToDate: installed && installedSkillCount === pack.skills.length,
    };
  });

  return {
    packs,
    summary: {
      total: packs.length,
      installedCount: packs.filter((p) => p.installed).length,
    },
  };
}

export function togglePack(workspacePath, options = {}) {
  const wsPath = resolve(workspacePath);
  const harnessRoot = resolve(options.harnessRootDir || DEFAULT_HARNESS_ROOT);
  const id = validateId(options.id, 'Pack ID');
  const enabled = Boolean(options.enabled);

  const available = listAvailablePacks(harnessRoot);
  const pack = available.find((p) => p.id === id);
  if (!pack) {
    throw new StoreError('UNKNOWN_PACK', `Pack opcional não encontrado: "${id}".`, 404);
  }

  const packsDir = join(wsPath, '.claude', 'packs');
  const skillsDir = join(wsPath, '.claude', 'skills');
  const manifestDst = join(packsDir, `${id}.json`);
  assertContainedInWorkspace(wsPath, packsDir);
  assertContainedInWorkspace(wsPath, skillsDir);

  if (enabled) {
    mkdirSync(packsDir, { recursive: true });
    mkdirSync(skillsDir, { recursive: true });
    const srcSkillsDir = join(pack.dirPath, 'skills');
    if (existsSync(srcSkillsDir)) {
      cpSync(srcSkillsDir, skillsDir, { recursive: true, force: true });
    }
    const manifestRaw = readFileSync(join(pack.dirPath, 'pack.json'), 'utf8');
    writeFileAtomic(manifestDst, manifestRaw);
  } else {
    // Keep any skill still claimed by another installed pack
    const keepSkills = new Set();
    for (const other of available) {
      if (other.id === id) continue;
      if (existsSync(join(packsDir, `${other.id}.json`))) {
        for (const s of other.skills) keepSkills.add(s);
      }
    }
    for (const skill of pack.skills) {
      if (keepSkills.has(skill)) continue;
      const skillDst = join(skillsDir, skill);
      if (existsSync(skillDst)) {
        rmSync(skillDst, { recursive: true, force: true });
      }
    }
    if (existsSync(manifestDst)) {
      unlinkSync(manifestDst);
    }
  }

  return getPacksState(wsPath, { harnessRootDir: harnessRoot });
}
