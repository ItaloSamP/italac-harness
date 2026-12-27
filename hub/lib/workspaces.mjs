// Multi-Workspace manager for Harness Hub.
// Discovers direct child project folders inside `workspacesDir` (default: parent of primaryRootDir),
// detects Git branch via fast direct `.git/HEAD` reads (zero subprocesses), enforces strict
// containment / symlink / dot-folder security, and caches isolated per-workspace stores & runners.
// Zero dependencies — Node.js v24 native ESM.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import './no-cwd-exec.mjs';
import { syncAdapters } from './adapters.mjs';
import { applyMcpPreset, togglePack } from './mcp.mjs';
import { createRunner } from './runner.mjs';
import { createStore, StoreError, TASK_ID_RE } from './store.mjs';

const IS_WIN = process.platform === 'win32';
const SHORT_SHA_RE = /^[0-9a-f]{7,40}$/i;
const NEW_WORKSPACE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._ -]{0,63}$/;
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

const CLAUDE_PROJECT_TEMPLATE = `# Project

<!-- Project-specific. Filled in on the first task; correct what is wrong. -->

## What this is

## Commands
| Purpose | Command |
|---------|---------|
| Dev | |
| Test (scoped) | |
| Build | |

## Verification
Kind: <web | mobile | dashboard | pipeline | analysis | cli-lib | infra>

| Gate | Command | Baseline |
|------|---------|----------|

| Surface | Proves it | Command or step |
|---------|-----------|-----------------|

Delivered means:

## Conventions

## Standing instructions
<!-- Empty = solo default: gated work lands on the local main line, one commit per task; push asks once. Write "always push when green" to push without asking, or "collaboration mode" for branch + PR with layered commits. -->

## Context index

## Lessons learned
`;

const HARNESS_GITIGNORE_ENTRIES = [
  '.specs/logs/',
  'prototypes/**/node_modules/',
  '.taste-skill/',
  '.env',
  '.env.*',
  '!.env.example',
  '.mcp.local.json',
  'data/raw/',
  'dados/',
  '*.parquet',
  '*.pkl',
  '*.joblib',
  '*.pbix',
];

function writeFileAtomic(filePath, content) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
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

function normalizeForCompare(p) {
  const resolved = resolve(p);
  return IS_WIN ? resolved.toLowerCase() : resolved;
}

function isStrictChildPath(baseDir, candidatePath) {
  const base = normalizeForCompare(baseDir);
  const target = normalizeForCompare(candidatePath);
  const baseWithSep = base.endsWith(sep) ? base : base + sep;
  return target !== base && target.startsWith(baseWithSep);
}

function isWithin(root, candidatePath) {
  return normalizeForCompare(root) === normalizeForCompare(candidatePath) || isStrictChildPath(root, candidatePath);
}

function isHiddenOrIgnoredName(name) {
  return !name || name.startsWith('.') || name === 'node_modules';
}

const BROWSE_MAX_ENTRIES = 300;
const BROWSE_MAX_CHILD_SCAN = 200;
const MAX_PATH_LENGTH = 1024;

/**
 * Validates a workspace folder ID against traversal, path separators, and hidden dot-folders.
 *
 * @param {string} id
 * @returns {string}
 */
export function validateWorkspaceId(id) {
  if (typeof id !== 'string') {
    throw new StoreError('INVALID_WORKSPACE_ID', 'ID de workspace inválido ou ausente.', 400);
  }
  const trimmed = id.trim();
  if (
    !trimmed ||
    trimmed !== id ||
    trimmed.startsWith('.') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    trimmed.includes('..') ||
    basename(trimmed) !== trimmed
  ) {
    throw new StoreError(
      'INVALID_WORKSPACE_ID',
      `ID de workspace inválido: "${id}". Selecione uma pasta direta válida.`,
      400,
    );
  }
  return trimmed;
}

/**
 * Validates a new workspace folder name against strict character, length, traversal,
 * path separator, and Windows reserved device name rules.
 *
 * @param {string} name
 * @returns {string}
 */
export function validateNewWorkspaceName(name) {
  if (typeof name !== 'string') {
    throw new StoreError(
      'INVALID_WORKSPACE_NAME',
      'Nome do projeto inválido ou ausente.',
      400,
    );
  }
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed.length > 64 ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    trimmed.endsWith('.') ||
    basename(trimmed) !== trimmed ||
    !NEW_WORKSPACE_NAME_RE.test(trimmed) ||
    WINDOWS_RESERVED_NAME_RE.test(trimmed)
  ) {
    throw new StoreError(
      'INVALID_WORKSPACE_NAME',
      `Nome de projeto inválido: "${name}". Use 1 a 64 caracteres alfanuméricos, '.', '_', '-' ou espaço (sem '..', separadores ou nomes reservados).`,
      400,
    );
  }
  return trimmed;
}

/**
 * Fast Git branch detection by reading `<dir>/.git/HEAD` directly (no subprocess spawning).
 * Supports standard `.git/HEAD` directories as well as `.git` gitdir pointer files (worktrees/submodules).
 *
 * @param {string} dirPath
 * @returns {{ isGit: boolean, gitBranch: string | null }}
 */
export function readGitBranch(dirPath) {
  const dotGitPath = join(dirPath, '.git');
  if (!existsSync(dotGitPath)) {
    return { isGit: false, gitBranch: null };
  }

  let headPath = null;
  try {
    const stat = lstatSync(dotGitPath);
    if (stat.isDirectory()) {
      headPath = join(dotGitPath, 'HEAD');
    } else if (stat.isFile()) {
      // Git worktree or submodule pointer: `gitdir: <relative-or-abs-path>`
      const pointer = readFileSync(dotGitPath, 'utf8').trim();
      const match = /^gitdir:\s*(.+)$/i.exec(pointer);
      if (match && match[1]) {
        const gitDir = resolve(dirPath, match[1].trim());
        headPath = join(gitDir, 'HEAD');
      }
    } else {
      return { isGit: false, gitBranch: null };
    }
  } catch {
    return { isGit: false, gitBranch: null };
  }

  if (!headPath || !existsSync(headPath)) {
    return { isGit: true, gitBranch: null };
  }

  try {
    const headContent = readFileSync(headPath, 'utf8').trim();
    if (!headContent) return { isGit: true, gitBranch: null };
    if (headContent.startsWith('ref: refs/heads/')) {
      return {
        isGit: true,
        gitBranch: headContent.slice('ref: refs/heads/'.length).trim() || null,
      };
    }
    if (headContent.startsWith('ref: ')) {
      return {
        isGit: true,
        gitBranch: headContent.slice('ref: '.length).trim() || null,
      };
    }
    if (SHORT_SHA_RE.test(headContent)) {
      return {
        isGit: true,
        gitBranch: headContent.slice(0, 7),
      };
    }
    return { isGit: true, gitBranch: null };
  } catch {
    return { isGit: true, gitBranch: null };
  }
}

function countTasksFast(dirPath) {
  const tasksDir = join(dirPath, '.specs', 'tasks');
  if (!existsSync(tasksDir)) return 0;
  try {
    const entries = readdirSync(tasksDir);
    let count = 0;
    for (const file of entries) {
      if (!file.endsWith('.md')) continue;
      const id = file.slice(0, -3);
      if (TASK_ID_RE.test(id)) count += 1;
    }
    return count;
  } catch {
    return 0;
  }
}

function detectHasHarness(dirPath) {
  try {
    return (
      existsSync(join(dirPath, '.specs')) ||
      existsSync(join(dirPath, 'AGENTS.md')) ||
      existsSync(join(dirPath, 'CLAUDE.md')) ||
      existsSync(join(dirPath, '.claude'))
    );
  } catch {
    return false;
  }
}

/**
 * Creates a multi-workspace manager with lazy cached stores and runners per workspace.
 *
 * @param {{
 *   primaryRootDir: string,
 *   workspacesDir?: string,
 *   homeRootDir?: string,
 *   sse?: { broadcast: (event: string, data: unknown) => void } | null,
 *   onRunUpdate?: (run: object, ctx: object) => void,
 *   mockStepDelayMs?: number,
 *   isEngineApproved?: (engine: string, ctx?: object) => boolean,
 *   stateFile?: string,
 * }} options
 */
export function createWorkspaceManager(options = {}) {
  if (!options || !options.primaryRootDir) {
    throw new Error('createWorkspaceManager requires primaryRootDir');
  }

  const resolvedPrimary = resolve(options.primaryRootDir);
  let resolvedWorkspacesDir = options.workspacesDir
    ? resolve(options.workspacesDir)
    : dirname(resolvedPrimary);
  const initialWorkspacesDir = resolvedWorkspacesDir;
  // Ceiling for all folder browsing. A workspacesDir outside it is its own extra ceiling (union).
  const homeRootDir = options.homeRootDir ? resolve(options.homeRootDir) : dirname(resolvedPrimary);
  const allowedRoots = [homeRootDir];
  if (!isWithin(homeRootDir, initialWorkspacesDir)) allowedRoots.push(initialWorkspacesDir);
  const primaryId = basename(resolvedPrimary);
  const primaryNorm = normalizeForCompare(resolvedPrimary);

  // Pinned roots that live outside workspacesDir (e.g. the harness repo itself) stay navigable.
  /** @type {Map<string, string>} id -> absolute path */
  const pinnedRoots = new Map();
  for (const raw of options.pinnedRoots || []) {
    const abs = resolve(raw);
    if (normalizeForCompare(abs) === primaryNorm) continue;
    let id = basename(abs);
    if (!id || id === primaryId || pinnedRoots.has(id)) id = `${id || 'home'}~home`;
    pinnedRoots.set(id, abs);
  }

  const sse = options.sse || null;
  const onRunUpdate = typeof options.onRunUpdate === 'function' ? options.onRunUpdate : null;
  const mockStepDelayMs = options.mockStepDelayMs ?? 200;
  const isEngineApproved = typeof options.isEngineApproved === 'function' ? options.isEngineApproved : undefined;

  let activeId = primaryId;

  /** @type {Map<string, { id: string, name: string, path: string, store: any, runner: any }>} */
  const contexts = new Map();

  function getSafeRealBase() {
    try {
      return realpathSync(resolvedWorkspacesDir);
    } catch {
      return resolvedWorkspacesDir;
    }
  }

  function getActiveRunCount(id) {
    const ctx = contexts.get(id);
    if (!ctx) return 0;
    let count = 0;
    for (const run of ctx.runner.listRuns()) {
      if (run.status === 'running') count += 1;
    }
    return count;
  }

  function inspectWorkspace(id, dirPath) {
    const { isGit, gitBranch } = readGitBranch(dirPath);
    const hasHarness = detectHasHarness(dirPath);
    const taskCount = countTasksFast(dirPath);
    const activeRunCount = getActiveRunCount(id);
    const isPrimary = normalizeForCompare(dirPath) === primaryNorm;

    return {
      id,
      name: id,
      path: dirPath,
      isGit,
      gitBranch,
      hasHarness,
      taskCount,
      activeRunCount,
      isPrimary,
    };
  }

  function discoverWorkspaces() {
    const discovered = new Map();
    const realBase = getSafeRealBase();

    if (existsSync(resolvedWorkspacesDir)) {
      let entries = [];
      try {
        entries = readdirSync(resolvedWorkspacesDir, { withFileTypes: true });
      } catch {
        entries = [];
      }

      for (const entry of entries) {
        const name = entry.name;
        if (!name || name.startsWith('.')) continue;

        const candidatePath = resolve(resolvedWorkspacesDir, name);
        if (!isStrictChildPath(resolvedWorkspacesDir, candidatePath)) continue;

        try {
          const lstat = lstatSync(candidatePath);
          if (!lstat.isDirectory() && !lstat.isSymbolicLink()) continue;

          // Resolve symlinks / Windows junctions and enforce strict containment inside workspacesDir
          const realTarget = realpathSync(candidatePath);
          if (!isStrictChildPath(realBase, realTarget)) continue;

          const targetStat = statSync(realTarget);
          if (!targetStat.isDirectory()) continue;

          discovered.set(name, inspectWorkspace(name, candidatePath));
        } catch {
          // Skip unreadable or broken entries gracefully
        }
      }
    }

    // Ensure primaryRootDir is always available even if workspacesDir was overridden to a separate directory
    if (!discovered.has(primaryId) && existsSync(resolvedPrimary)) {
      discovered.set(primaryId, inspectWorkspace(primaryId, resolvedPrimary));
    }

    for (const [id, abs] of pinnedRoots) {
      if (!discovered.has(id) && existsSync(abs)) {
        discovered.set(id, { ...inspectWorkspace(id, abs), isPinned: true });
      }
    }

    const workspaces = Array.from(discovered.values()).sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    return { discovered, workspaces };
  }

  function getOrCreateContext(wsMeta) {
    const existing = contexts.get(wsMeta.id);
    if (existing) {
      if (normalizeForCompare(existing.path) === normalizeForCompare(wsMeta.path)) return existing;
      // Same id now points to another folder (base switched): drop the stale context.
      try {
        existing.runner.stopAll('Workspace alterado');
      } catch {
        // ignore teardown errors
      }
      contexts.delete(wsMeta.id);
    }

    const store = createStore(wsMeta.path);
    const ctx = {
      id: wsMeta.id,
      name: wsMeta.name,
      path: wsMeta.path,
      store,
      runner: null,
    };

    ctx.runner = createRunner({
      rootDir: wsMeta.path,
      sse,
      maxConcurrentRuns: store.readBoard().config.maxConcurrentRuns || 2,
      lockManager: {
        acquireLock: store.acquireLock,
        releaseLock: store.releaseLock,
      },
      mockStepDelayMs,
      ...(isEngineApproved ? { isEngineApproved } : {}),
      onRunUpdate(run) {
        if (onRunUpdate) {
          onRunUpdate(run, ctx);
        }
      },
    });

    contexts.set(wsMeta.id, ctx);
    return ctx;
  }

  function listWorkspaces() {
    const { workspaces } = discoverWorkspaces();
    return {
      workspacesDir: resolvedWorkspacesDir,
      activeId,
      workspaces,
    };
  }

  function getActiveWorkspace() {
    const { discovered } = discoverWorkspaces();
    const found = discovered.get(activeId);
    if (found) return found;
    const activeCtx = contexts.get(activeId);
    if (activeCtx && existsSync(activeCtx.path)) return inspectWorkspace(activeId, activeCtx.path);
    return inspectWorkspace(primaryId, resolvedPrimary);
  }

  function getActiveContext() {
    const existing = contexts.get(activeId);
    if (existing) return existing;

    const ws = getActiveWorkspace();
    return getOrCreateContext(ws);
  }

  /** Context of a project the hub already lists, found by path, without making it the active one. */
  function getContextByPath(dirPath) {
    if (typeof dirPath !== 'string' || !dirPath || dirPath.length > MAX_PATH_LENGTH || dirPath.includes('\0')) return null;
    const wanted = normalizeForCompare(resolve(dirPath));
    const { workspaces } = discoverWorkspaces();
    return openListed(workspaces.find((w) => normalizeForCompare(w.path) === wanted));
  }

  /**
   * Context that holds the first of these cards: `first`, then the open ones, then the listed ones, which are looked
   * up once and only the one needed is opened. `accept` leaves folders out.
   */
  function getContextByTasks(taskIds, { accept = () => true, first = null } = {}) {
    const holds = (path, id) => existsSync(join(path, '.specs', 'tasks', `${id}.md`)) && accept(path);
    const open = [first, ...contexts.values()].filter(Boolean);
    let listed = null;
    for (const id of taskIds.filter((v) => typeof v === 'string' && TASK_ID_RE.test(v))) {
      const context = open.find((c) => holds(c.path, id));
      if (context) return context;
      listed ??= discoverWorkspaces().workspaces;
      const ws = listed.find((w) => holds(w.path, id));
      if (ws) return openListed(ws);
    }
    return null;
  }

  function openListed(ws) {
    if (!ws) return null;
    const opened = !contexts.has(ws.id);
    const context = getOrCreateContext(ws);
    if (opened) remember(ws.id);
    return context;
  }

  function selectWorkspace(id) {
    const selected = switchTo(id);
    remember();
    return selected;
  }

  function switchTo(id) {
    const safeId = validateWorkspaceId(id);

    // Explicit symlink escape check on direct candidate before falling back to 404
    const candidatePath = resolve(resolvedWorkspacesDir, safeId);
    if (pinnedRoots.has(safeId) && !existsSync(candidatePath)) {
      const { discovered: found } = discoverWorkspaces();
      const pinned = found.get(safeId);
      if (!pinned) {
        throw new StoreError('WORKSPACE_NOT_FOUND', `Workspace não encontrado: "${safeId}"`, 404);
      }
      activeId = pinned.id;
      const pinnedContext = getOrCreateContext(pinned);
      return {
        workspace: { ...pinned, activeRunCount: getActiveRunCount(pinned.id) },
        context: pinnedContext,
      };
    }
    if (!isStrictChildPath(resolvedWorkspacesDir, candidatePath)) {
      throw new StoreError(
        'PATH_TRAVERSAL',
        'Acesso fora do diretório de workspaces bloqueado.',
        403,
      );
    }

    if (existsSync(candidatePath) || (() => {
      try {
        lstatSync(candidatePath);
        return true;
      } catch {
        return false;
      }
    })()) {
      try {
        const lstat = lstatSync(candidatePath);
        if (lstat.isSymbolicLink() || lstat.isDirectory()) {
          const realBase = getSafeRealBase();
          const realTarget = realpathSync(candidatePath);
          if (!isStrictChildPath(realBase, realTarget)) {
            throw new StoreError(
              'PATH_TRAVERSAL',
              'Symlink apontando para fora do diretório de workspaces bloqueado.',
              403,
            );
          }
        }
      } catch (err) {
        if (err instanceof StoreError) throw err;
      }
    }

    const { discovered } = discoverWorkspaces();
    const target = discovered.get(safeId);
    if (!target) {
      throw new StoreError(
        'WORKSPACE_NOT_FOUND',
        `Workspace não encontrado em ${resolvedWorkspacesDir}: "${safeId}"`,
        404,
      );
    }

    activeId = target.id;
    const context = getOrCreateContext(target);
    const workspace = {
      ...target,
      activeRunCount: getActiveRunCount(target.id),
    };

    return { workspace, context };
  }

  function pathError(code, message, status) {
    return new StoreError(code, message, status);
  }

  /**
   * Resolves a user-supplied path (absolute or relative to homeRoot) and proves it is a real
   * directory confined to an allowed ceiling (lexically and after resolving symlinks/junctions).
   */
  function resolveBrowsePath(input, { allowCeiling = true } = {}) {
    if (input !== undefined && input !== null && typeof input !== 'string') {
      throw pathError('INVALID_PATH', 'Caminho inválido.', 400);
    }
    const raw = input ?? '';
    if (raw.length > MAX_PATH_LENGTH || raw.includes('\0')) {
      throw pathError('INVALID_PATH', 'Caminho inválido.', 400);
    }
    if (/^[\\/]{2}/.test(raw)) {
      throw pathError('PATH_TRAVERSAL', 'Acesso fora da raiz de projetos bloqueado.', 403);
    }
    const abs = resolve(homeRootDir, raw);
    const ceiling = allowedRoots.find((r) => isWithin(r, abs));
    if (!ceiling || (!allowCeiling && normalizeForCompare(ceiling) === normalizeForCompare(abs))) {
      throw pathError('PATH_TRAVERSAL', 'Acesso fora da raiz de projetos bloqueado.', 403);
    }
    let real;
    try {
      real = realpathSync(abs);
    } catch {
      throw pathError('PATH_NOT_FOUND', 'Pasta não encontrada.', 404);
    }
    let realCeiling;
    try {
      realCeiling = realpathSync(ceiling);
    } catch {
      throw pathError('PATH_NOT_FOUND', 'Pasta não encontrada.', 404);
    }
    if (!isWithin(realCeiling, real)) {
      throw pathError('PATH_TRAVERSAL', 'Atalho apontando para fora da raiz de projetos bloqueado.', 403);
    }
    let isDir = false;
    try {
      isDir = statSync(real).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) throw pathError('NOT_A_DIRECTORY', 'O caminho não é uma pasta.', 400);
    return { abs, ceiling, realCeiling };
  }

  function isProjectDir(dirPath) {
    return existsSync(join(dirPath, '.git')) || detectHasHarness(dirPath);
  }

  function countChildProjects(dirPath) {
    let count = 0;
    let dirents;
    try {
      dirents = readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return 0;
    }
    let scanned = 0;
    for (const d of dirents) {
      if (!d.isDirectory() || isHiddenOrIgnoredName(d.name)) continue;
      if (++scanned > BROWSE_MAX_CHILD_SCAN) break;
      if (isProjectDir(join(dirPath, d.name))) count += 1;
    }
    return count;
  }

  /**
   * Lists sub-folders of `path` (default: homeRoot), confined to the allowed ceilings.
   * Shallow: never recurses beyond one level (childProjectCount).
   */
  function browse(inputPath) {
    const { abs, ceiling, realCeiling } = resolveBrowsePath(inputPath);
    const activeNorm = normalizeForCompare(getActiveWorkspace().path);

    let dirents = [];
    try {
      dirents = readdirSync(abs, { withFileTypes: true });
    } catch {
      dirents = [];
    }
    const names = dirents
      .filter((d) => !isHiddenOrIgnoredName(d.name) && (d.isDirectory() || d.isSymbolicLink()))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    const truncated = names.length > BROWSE_MAX_ENTRIES;

    const entries = [];
    for (const name of names.slice(0, BROWSE_MAX_ENTRIES)) {
      const childPath = join(abs, name);
      try {
        const realChild = realpathSync(childPath);
        if (!isStrictChildPath(realCeiling, realChild) || !statSync(realChild).isDirectory()) continue;
      } catch {
        continue;
      }
      const { isGit, gitBranch } = readGitBranch(childPath);
      const hasHarness = detectHasHarness(childPath);
      const isProject = isGit || hasHarness;
      entries.push({
        name,
        path: childPath,
        isGit,
        gitBranch,
        hasHarness,
        taskCount: hasHarness ? countTasksFast(childPath) : 0,
        isProject,
        childProjectCount: isProject ? 0 : countChildProjects(childPath),
        isActive: normalizeForCompare(childPath) === activeNorm,
      });
    }
    const rank = (e) => (e.isProject && e.hasHarness ? 0 : e.isProject ? 1 : e.childProjectCount > 0 ? 2 : 3);
    entries.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    const atCeiling = normalizeForCompare(abs) === normalizeForCompare(ceiling);
    const breadcrumb = [{ name: basename(ceiling) || ceiling, path: ceiling }];
    if (!atCeiling) {
      const rel = abs.slice(ceiling.length).split(/[\\/]+/).filter(Boolean);
      let cur = ceiling;
      for (const seg of rel) {
        cur = join(cur, seg);
        breadcrumb.push({ name: seg, path: cur });
      }
    }

    return {
      root: homeRootDir,
      path: abs,
      parent: atCeiling ? null : dirname(abs),
      breadcrumb,
      entries,
      truncated,
    };
  }

  /** Registers any folder inside the ceiling as a (in-memory) workspace, selects it and returns it. */
  function openPath(inputPath) {
    const { abs } = resolveBrowsePath(inputPath, { allowCeiling: false });
    const name = basename(abs);
    if (isHiddenOrIgnoredName(name)) {
      throw pathError('INVALID_WORKSPACE_PATH', 'Pasta oculta não pode ser aberta como projeto.', 400);
    }
    const absNorm = normalizeForCompare(abs);

    let id = null;
    if (absNorm === primaryNorm) {
      id = primaryId;
    } else if (normalizeForCompare(dirname(abs)) === normalizeForCompare(resolvedWorkspacesDir)) {
      id = name;
    } else {
      for (const [pid, ppath] of pinnedRoots) {
        if (normalizeForCompare(ppath) === absNorm) id = pid;
      }
      if (!id) {
        const taken = (c) =>
          c === primaryId || pinnedRoots.has(c) || existsSync(join(resolvedWorkspacesDir, c));
        let candidate = name;
        if (taken(candidate)) candidate = `${name}~${basename(dirname(abs)) || 'root'}`;
        for (let n = 2; taken(candidate); n += 1) {
          candidate = `${name}~${basename(dirname(abs)) || 'root'}~${n}`;
        }
        id = candidate;
        pinnedRoots.set(id, abs);
      }
    }
    return selectWorkspace(id);
  }

  /** Changes the folder whose direct children the switcher lists. Must stay inside the ceiling. */
  function setBase(inputPath) {
    const { abs } = resolveBrowsePath(inputPath);
    // Keep the active workspace reachable if it is not a direct child of the new base.
    const activeCtx = contexts.get(activeId);
    resolvedWorkspacesDir = abs;
    if (
      activeCtx &&
      normalizeForCompare(activeCtx.path) !== primaryNorm &&
      normalizeForCompare(dirname(activeCtx.path)) !== normalizeForCompare(abs) &&
      ![...pinnedRoots.values()].some((p) => normalizeForCompare(p) === normalizeForCompare(activeCtx.path))
    ) {
      pinnedRoots.set(activeId, activeCtx.path);
    }
    return listWorkspaces();
  }

  function installHarnessIntoTarget(targetPath) {
    // 1. Copy .claude/ excluding local settings.json / settings.local.json
    const srcClaude = join(resolvedPrimary, '.claude');
    const dstClaude = join(targetPath, '.claude');
    if (existsSync(srcClaude)) {
      const blockedSettings = normalizeForCompare(join(srcClaude, 'settings.json'));
      const blockedLocalSettings = normalizeForCompare(join(srcClaude, 'settings.local.json'));
      cpSync(srcClaude, dstClaude, {
        recursive: true,
        force: true,
        filter(src) {
          const norm = normalizeForCompare(src);
          return norm !== blockedSettings && norm !== blockedLocalSettings;
        },
      });
    } else {
      mkdirSync(dstClaude, { recursive: true });
    }

    // 1b. Activate harness settings template (banking/data deny & ask guards)
    const srcSettingsTpl = join(srcClaude, 'templates', 'settings.harness.json');
    const dstSettings = join(dstClaude, 'settings.json');
    if (existsSync(srcSettingsTpl) && !existsSync(dstSettings)) {
      cpSync(srcSettingsTpl, dstSettings, { force: false });
    }

    // 2. Copy AGENTS.md
    const srcAgents = join(resolvedPrimary, 'AGENTS.md');
    if (existsSync(srcAgents)) {
      cpSync(srcAgents, join(targetPath, 'AGENTS.md'), { force: true });
    }

    // 3. Copy CLAUDE.md (constitution only + clean # Project template)
    const srcClaudeMd = join(resolvedPrimary, 'CLAUDE.md');
    if (existsSync(srcClaudeMd)) {
      const raw = readFileSync(srcClaudeMd, 'utf8').replace(/\r\n/g, '\n');
      const head = raw.split(/^# Project[ \t]*$/m)[0].trimEnd();
      const nextClaudeMd = head ? `${head}\n\n${CLAUDE_PROJECT_TEMPLATE}` : CLAUDE_PROJECT_TEMPLATE;
      writeFileAtomic(join(targetPath, 'CLAUDE.md'), nextClaudeMd);
    }

    // 4. Copy scripts/
    const srcScripts = join(resolvedPrimary, 'scripts');
    const dstScripts = join(targetPath, 'scripts');
    if (existsSync(srcScripts)) {
      cpSync(srcScripts, dstScripts, {
        recursive: true,
        force: true,
        filter(src) {
          const base = basename(src);
          return base !== 'node_modules' && !base.endsWith('.tmp');
        },
      });
    } else {
      mkdirSync(dstScripts, { recursive: true });
    }

    // 5. Create clean .specs/ skeleton (never copying .specs/logs/* or existing tasks)
    for (const sub of ['tasks', 'docs', 'logs', 'harness']) {
      mkdirSync(join(targetPath, '.specs', sub), { recursive: true });
    }

    // 6. Ensure .gitignore includes harness ignore entries
    const gitignorePath = join(targetPath, '.gitignore');
    const existingLines = existsSync(gitignorePath)
      ? readFileSync(gitignorePath, 'utf8').replace(/\r\n/g, '\n').split('\n')
      : [];
    const nextLines = existingLines.filter((line, idx) => !(idx === existingLines.length - 1 && line === ''));
    for (const entry of HARNESS_GITIGNORE_ENTRIES) {
      if (!nextLines.includes(entry)) {
        nextLines.push(entry);
      }
    }
    writeFileAtomic(gitignorePath, `${nextLines.join('\n')}\n`);

    // 7. Sync Multi-AI adapters (Claude, Antigravity, Codex, Cursor)
    return syncAdapters(targetPath, { skipCliCheck: true });
  }

  /**
   * Creates a new project folder directly inside `workspacesDir` with optional
   * Git initialization, optional italac-harness installation + Multi-AI adapter sync,
   * and optional immediate workspace switch.
   *
   * @param {{
   *   name: string,
   *   initGit?: boolean,
   *   installHarness?: boolean,
   *   openAfterCreate?: boolean,
   * }} [createOptions]
   */
  function createWorkspace(createOptions = {}) {
    const safeName = validateNewWorkspaceName(createOptions?.name);
    const shouldInitGit = Boolean(createOptions?.initGit);
    const shouldInstallHarness = Boolean(createOptions?.installHarness);
    const shouldOpenAfterCreate = Boolean(createOptions?.openAfterCreate);

    mkdirSync(resolvedWorkspacesDir, { recursive: true });

    const targetPath = resolve(resolvedWorkspacesDir, safeName);
    if (
      !isStrictChildPath(resolvedWorkspacesDir, targetPath) ||
      normalizeForCompare(dirname(targetPath)) !== normalizeForCompare(resolvedWorkspacesDir)
    ) {
      throw new StoreError(
        'PATH_TRAVERSAL',
        'Caminho fora do diretório de workspaces bloqueado.',
        403,
      );
    }

    let alreadyExists = existsSync(targetPath);
    if (!alreadyExists) {
      try {
        lstatSync(targetPath);
        alreadyExists = true;
      } catch {
        alreadyExists = false;
      }
    }
    if (alreadyExists) {
      throw new StoreError(
        'WORKSPACE_EXISTS',
        `Já existe um workspace com o nome "${safeName}".`,
        409,
      );
    }

    try {
      mkdirSync(targetPath, { recursive: false });
    } catch (err) {
      if (err?.code === 'EEXIST') {
        throw new StoreError(
          'WORKSPACE_EXISTS',
          `Já existe um workspace com o nome "${safeName}".`,
          409,
        );
      }
      throw new StoreError(
        'WORKSPACE_CREATE_FAILED',
        `Não foi possível criar a pasta do projeto: ${err?.message || 'erro desconhecido'}`,
        500,
      );
    }

    const realBase = getSafeRealBase();
    const realTarget = realpathSync(targetPath);
    if (!isStrictChildPath(realBase, realTarget)) {
      throw new StoreError(
        'PATH_TRAVERSAL',
        'Caminho fora do diretório de workspaces bloqueado.',
        403,
      );
    }

    let initializedGit = false;
    let gitWarning = null;
    if (shouldInitGit) {
      try {
        execFileSync('git', ['init'], {
          cwd: targetPath,
          stdio: ['ignore', 'pipe', 'pipe'],
          shell: false,
          timeout: 10000,
        });
        initializedGit = true;
      } catch (err) {
        initializedGit = false;
        gitWarning =
          err?.code === 'ENOENT'
            ? 'Git não encontrado no PATH; pasta criada sem repositório Git.'
            : `Falha ao inicializar Git: ${err?.message || 'erro desconhecido'}`;
      }
    }

    let installedHarness = false;
    let adaptersSync = null;
    if (shouldInstallHarness) {
      adaptersSync = installHarnessIntoTarget(targetPath);
      installedHarness = true;
    }

    const installedPacks = [];
    const requestedPacks = Array.isArray(createOptions?.packs) ? createOptions.packs : [];
    for (const packId of requestedPacks) {
      if (!packId) continue;
      togglePack(targetPath, { id: String(packId), enabled: true, harnessRootDir: resolvedPrimary });
      installedPacks.push(String(packId));
    }

    let appliedMcpPreset = null;
    if (createOptions?.mcpPreset) {
      applyMcpPreset(targetPath, {
        presetId: String(createOptions.mcpPreset),
        syncCursor: true,
        harnessRootDir: resolvedPrimary,
        skipCliCheck: true,
      });
      appliedMcpPreset = String(createOptions.mcpPreset);
    }

    let workspace = inspectWorkspace(safeName, targetPath);
    let context = null;

    if (shouldOpenAfterCreate) {
      const selected = selectWorkspace(safeName);
      workspace = selected.workspace;
      context = selected.context;
    }

    return {
      workspace,
      context,
      installedHarness,
      initializedGit,
      installedPacks,
      ...(appliedMcpPreset ? { appliedMcpPreset } : {}),
      ...(gitWarning ? { gitWarning } : {}),
      ...(adaptersSync ? { adaptersSync } : {}),
    };
  }

  function stopAll(reason = 'Servidor encerrado') {
    for (const ctx of contexts.values()) {
      try {
        ctx.runner.stopAll(reason);
      } catch {
        // ignore teardown errors
      }
    }
  }

  // Which projects were open and which one was selected, so a restart does not fall back to the first.
  // One entry per first project: several Hubs may share the file.
  const REMEMBERED = 5;
  const recent = [];
  let restoring = false;

  function readMemory() {
    try {
      const data = JSON.parse(readFileSync(options.stateFile, 'utf8'));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch {
      return {};
    }
  }

  function remember(usedId = activeId) {
    const used = contexts.get(usedId)?.path;
    if (used) {
      if (recent.includes(used)) recent.splice(recent.indexOf(used), 1);
      recent.push(used);
    }
    if (!options.stateFile || restoring) return;
    const active = contexts.get(activeId)?.path ?? resolvedPrimary;
    const open = recent.filter((path) => normalizeForCompare(path) !== primaryNorm).slice(-REMEMBERED);
    try {
      writeFileAtomic(options.stateFile, JSON.stringify({ ...readMemory(), [primaryNorm]: { active, open } }));
    } catch {
      // remembering is a convenience: it never blocks switching projects
    }
  }

  function restore() {
    const data = readMemory()[primaryNorm];
    if (!data || typeof data !== 'object') return;
    const reopen = (path) => {
      try {
        openPath(path); // same containment checks as opening it by hand
      } catch {
        // moved, deleted or no longer allowed
      }
    };
    restoring = true;
    try {
      getActiveContext(); // the first project needs no checks: it is how the Hub was started
      for (const path of (Array.isArray(data.open) ? data.open : []).slice(-REMEMBERED)) reopen(path);
      activeId = primaryId;
      reopen(data.active);
    } finally {
      restoring = false;
    }
  }

  if (options.stateFile) restore();

  return {
    get activeId() {
      return activeId;
    },
    primaryRootDir: resolvedPrimary,
    get workspacesDir() {
      return resolvedWorkspacesDir;
    },
    homeRootDir,
    listWorkspaces,
    browse,
    openPath,
    setBase,
    getActiveWorkspace,
    getActiveContext,
    getContextByPath,
    getContextByTasks,
    openContexts: () => [...contexts.values()],
    selectWorkspace,
    createWorkspace,
    stopAll,
  };
}
