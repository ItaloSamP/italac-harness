// Local HTTP + SSE server for Harness Hub.
// Strictly binds to 127.0.0.1 with DNS-rebinding protection, path-traversal protection,
// security headers, 1 MB JSON body limit, and full REST + SSE integration of S1/S2/S3.
// Zero dependencies — Node.js v24 native ESM.

import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import './lib/no-cwd-exec.mjs';
import { createActivity } from './lib/activity.mjs';
import { getAdaptersStatus, syncAdapters } from './lib/adapters.mjs';
import { loadAgentToken } from './lib/agent-token.mjs';
import { createCalendarStore, validateEventId } from './lib/calendar.mjs';
import { commitTask } from './lib/committer.mjs';
import { ENGINE_IDS, checkEngineApproval, createEngineRegistry } from './lib/engines/index.mjs';
import { DEMO_ISSUES, fetchAssignedIssues, mapIssueToTaskInput } from './lib/github.mjs';
import {
  applyMcpPreset,
  getMcpState,
  getPacksState,
  toggleMcpServer,
  togglePack,
} from './lib/mcp.mjs';
import { assertClosable, createImprovementCard, isImprovement, listImprovements } from './lib/improvements.mjs';
import { describeFamily, indexFamilies } from './lib/families.mjs';
import { diagnose } from './lib/keeper.mjs';
import { QUIET_MS, listLive, trackingOf } from './lib/live.mjs';
import { applyReconciliation, detectDivergence, undoReconciliation } from './lib/reconcile.mjs';
import { createRunHistory } from './lib/run-history.mjs';
import { createSseHub } from './lib/sse.mjs';
import { FILES_PENDING_MESSAGE, READ_ONLY_AGENTS, TYPES } from './lib/state-machine.mjs';
import { StoreError, createStore, validateTaskId } from './lib/store.mjs';
import { createTracker, mainCheckoutOf } from './lib/tracker.mjs';
import { createWorkspaceManager } from './lib/workspaces.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const DEFAULT_PORT = 7331;
const ALLOWED_HOST = '127.0.0.1';
const ALLOWED_HOST_HEADER_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i;
const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const GATE_NAME_RE = /^[a-zA-Z0-9._ -]{1,60}$/;

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
});

const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
});

const ALLOWED_BUCKETS = new Set(['build', 'review', 'commit']);

function sendJson(res, statusCode, payload) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body, 'utf8'),
  });
  res.end(body);
}

function sendError(res, err) {
  if (err instanceof StoreError || (err && typeof err.statusCode === 'number')) {
    const status = err.statusCode || 400;
    const payload = {
      error: err.code || 'ERROR',
      message: err.message || 'Erro ao processar requisição.',
    };
    if (err.details !== undefined) {
      payload.details = err.details;
      if (err.code === 'CONFLICT' && err.details && typeof err.details === 'object') {
        if (err.details.diskTask !== undefined) payload.diskTask = err.details.diskTask;
        if (err.details.currentMtimeMs !== undefined) payload.currentMtimeMs = err.details.currentMtimeMs;
      }
    } else if (err.holder !== undefined) {
      payload.details = { holder: err.holder };
    }
    sendJson(res, status, payload);
    return;
  }

  sendJson(res, 500, {
    error: 'INTERNAL_ERROR',
    message: 'Erro interno no servidor.',
  });
}

function readJsonBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      rejectBody(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        req.destroy();
        fail(
          new StoreError(
            'PAYLOAD_TOO_LARGE',
            'Corpo da requisição excede o limite de 1 MB.',
            413,
          ),
        );
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) {
        resolveBody({});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolveBody({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          rejectBody(
            new StoreError('INVALID_JSON', 'O corpo JSON deve ser um objeto.', 400),
          );
          return;
        }
        resolveBody(parsed);
      } catch {
        rejectBody(
          new StoreError('INVALID_JSON', 'JSON inválido no corpo da requisição.', 400),
        );
      }
    });

    req.on('error', (err) => {
      fail(new StoreError('REQUEST_ERROR', err?.message || 'Erro de leitura do corpo.', 400));
    });
  });
}

function execFileAsync(cmd, args, options) {
  return new Promise((resolveExec) => {
    execFile(cmd, args, options, (error, stdout, stderr) => {
      const exitCode = error
        ? typeof error.code === 'number'
          ? error.code
          : 1
        : 0;
      resolveExec({
        exitCode,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        timedOut: Boolean(error?.killed && error?.signal),
      });
    });
  });
}

/** Where a card comes from: parent card, front (title prefix such as CORE-01) and milestone label. */
export function deriveOrigin(task, byId) {
  const parentId = task.meta?.parentTaskId || null;
  const front = (String(task.title || '').match(/^([A-Z][A-Z0-9]{1,9})-\d+\b/) || [])[1] || null;
  const milestone = (task.meta?.labels || []).find((l) => /^(m\d+[a-z]?|fase-\d+)$/.test(l)) || null;
  return { parentId, parentTitle: parentId ? byId.get(parentId)?.title || parentId : null, front, milestone };
}

/** `families` and `familyProblems` of one project. Without `running` (null) nothing is said about who works. */
function familiesOf(tasks, running = null) {
  const index = indexFamilies(tasks);
  return {
    families: Object.fromEntries([...index.mains].map(([id, children]) => [id, describeFamily(index.byId.get(id), children, { running, index })])),
    familyProblems: Object.fromEntries(index.problems),
  };
}

function hasTraversalAttempt(rawUrlPath, decodedPath) {
  const candidates = [rawUrlPath, decodedPath];
  for (const p of candidates) {
    if (!p) continue;
    if (p.includes('\0') || p.includes('\\')) return true;
    const lowered = p.toLowerCase();
    if (lowered.includes('%2e') || lowered.includes('%5c') || lowered.includes('%00')) {
      return true;
    }
    const segments = p.split('/');
    if (segments.some((seg) => seg === '..')) return true;
  }
  return false;
}

/**
 * Creates a Harness Hub HTTP + SSE server bound strictly to 127.0.0.1.
 *
 * @param {{
 *   rootDir?: string,
 *   workspacesDir?: string,
 *   homeRootDir?: string,
 *   agentToken?: string,
 *   port?: number,
 *   host?: string,
 *   webDir?: string,
 *   githubFetchImpl?: typeof fetch,
 *   githubToken?: string | null,
 *   skipCliCheck?: boolean,
 *   engineExecFileImpl?: Function,
 *   engineNow?: () => number,
 *   isEngineApproved?: (engine: string, ctx?: object) => boolean,
 *   mockStepDelayMs?: number,
 *   runsDir?: string,
 *   heartbeatMs?: number,
 *   tracking?: boolean,
 *   trackIntervalMs?: number,
 *   harnessRootDir?: string,
 * }} [options]
 */
export function createServer(options = {}) {
  const rootDir = resolve(options.rootDir || resolve(__dirname, '..'));
  const workspacesDir = options.workspacesDir
    ? resolve(options.workspacesDir)
    : dirname(rootDir);
  // The harness that owns the improvement cards: the repository this hub runs from.
  const harnessRoot = resolve(options.harnessRootDir || resolve(__dirname, '..'));
  const webDir = resolve(options.webDir || resolve(__dirname, 'web'));
  const requestedHost = options.host ?? ALLOWED_HOST;
  if (requestedHost !== ALLOWED_HOST) {
    throw new Error(
      `Harness Hub must bind strictly to ${ALLOWED_HOST} (received "${requestedHost}")`,
    );
  }
  const requestedPort =
    options.port !== undefined && options.port !== null
      ? Number(options.port)
      : Number(process.env.PORT || DEFAULT_PORT);

  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error(`Invalid port: ${String(options.port)}`);
  }

  const skipCliCheck = Boolean(options.skipCliCheck);
  const githubFetchImpl = options.githubFetchImpl;
  const githubToken = options.githubToken;

  // Private Calendar stays anchored to primaryRootDir so personal/study/work events are shared across workspaces
  const calendar = createCalendarStore(rootDir);
  const sse = createSseHub({ heartbeatMs: options.heartbeatMs });

  let watcher = null;
  let watcherActive = false;
  let gateRunning = false;
  let boundPort = requestedPort;
  let started = false;

  const workspaceManager = createWorkspaceManager({
    primaryRootDir: rootDir,
    workspacesDir,
    homeRootDir: options.homeRootDir
      ? resolve(options.homeRootDir)
      : dirname(resolve(__dirname, '..')),
    // The harness repo itself (parent of hub/) must stay reachable when the Hub was started on another project.
    pinnedRoots: options.pinnedRoots ?? [resolve(__dirname, '..')],
    ...(options.workspaceStateFile ? { stateFile: options.workspaceStateFile } : {}),
    sse,
    mockStepDelayMs: options.mockStepDelayMs ?? 200,
    ...(typeof options.isEngineApproved === 'function' ? { isEngineApproved: options.isEngineApproved } : {}),
    ...(options.runsDir ? { runHistory: createRunHistory({ dir: options.runsDir }) } : {}),
    onRunUpdate(run, ctx) {
      if (run.status === 'completed' || run.status === 'failed' || run.status === 'stopped') {
        try {
          ctx.store.recordRun(run);
          ctx.store.recordActivity({
            actor: run.agent || 'system',
            engine: run.engine || null,
            type: `run_${run.status}`,
            taskId: run.taskId,
            message:
              run.status === 'completed'
                ? run.engine === 'mock'
                  ? 'Simulação terminada: nenhum arquivo foi alterado (mock)'
                  : `Execução concluída (${run.engine})`
                : run.status === 'stopped'
                  ? `Execução interrompida (${run.engine})`
                  : `Execução falhou (${run.engine}): ${run.error || `exit ${run.exitCode}`}`,
          });
        } catch {
          // ignore activity write failure during teardown
        }
        sse.broadcast('state:changed', {
          reason: `run_${run.status}`,
          workspaceId: ctx.id,
          taskId: run.taskId,
          runId: run.runId,
        });
      }
    },
  });

  // Multi-AI Engine Registry (read-only probes with TTL cache, single-flight coalescing & 10s refresh cooldown)
  const engineRegistry = createEngineRegistry({
    rootDir: () => workspaceManager.getActiveContext().path,
    skipCliCheck,
    execFileImpl: options.engineExecFileImpl,
    now: options.engineNow,
    isEngineApproved: options.isEngineApproved,
  });

  function assertEngineApprovedOrRecord({ engine, task = null, mode = 'impl', actor = 'user', store = null }) {
    try {
      checkEngineApproval({
        engine,
        task,
        mode,
        isEngineApproved: options.isEngineApproved,
      });
    } catch (err) {
      if (err?.code === 'ENGINE_NOT_APPROVED' && store && task?.id) {
        try {
          store.recordActivity({
            actor: actor || 'user',
            engine,
            type: 'run_blocked',
            taskId: task.id,
            message: err.message,
          });
          sse.broadcast('state:changed', { reason: 'run_blocked', taskId: task.id });
        } catch {
          // ignore activity write failure if board is unreadable
        }
      }
      throw err;
    }
  }

  function resolveRequestedEngine(body, taskEngine, defaultEngine, approvalCtx = null) {
    const hasExplicitEngine = Boolean(
      body && Object.prototype.hasOwnProperty.call(body, 'engine') && body.engine !== undefined && body.engine !== null,
    );
    const explicitEngine = hasExplicitEngine ? body.engine : undefined;
    if (hasExplicitEngine && (typeof explicitEngine !== 'string' || !ENGINE_IDS.includes(explicitEngine))) {
      throw new StoreError(
        'INVALID_ENGINE',
        `Engine inválida: "${String(explicitEngine)}". Use: ${ENGINE_IDS.join(', ')}.`,
        400,
      );
    }
    if (hasExplicitEngine) {
      assertEngineApprovedOrRecord({
        engine: explicitEngine,
        ...(approvalCtx || {}),
      });
    }
    if (hasExplicitEngine && taskEngine && explicitEngine !== taskEngine) {
      throw new StoreError(
        'ENGINE_MISMATCH',
        `Engine solicitada ("${explicitEngine}") difere da engine configurada no card ("${taskEngine}").`,
        409,
        { requestedEngine: explicitEngine, taskEngine },
      );
    }
    const effectiveEngine = hasExplicitEngine ? explicitEngine : (taskEngine || defaultEngine || 'mock');
    if (typeof effectiveEngine !== 'string' || !ENGINE_IDS.includes(effectiveEngine)) {
      throw new StoreError(
        'INVALID_ENGINE',
        `Engine inválida: "${String(effectiveEngine)}". Use: ${ENGINE_IDS.join(', ')}.`,
        400,
      );
    }
    return { hasExplicitEngine, explicitEngine, effectiveEngine };
  }

  // One tracker per opened project; it keeps working when another project is the active one.
  const trackers = new Map();
  const activity = createActivity();
  function getTracker(ctx) {
    let tracker = trackers.get(ctx.path);
    if (!tracker) {
      tracker = createTracker({
        store: ctx.store,
        lastToolAt: activity.lastToolAt,
        onChange: (reason) => sse.broadcast('state:changed', { reason: `tracker_${reason}`, workspaceId: ctx.id }),
        route: (event, ts) => {
          const owner = projectOfAgentEvent(event, ctx);
          if (owner.path === ctx.path) return false;
          getTracker(owner).ingestAgentEvent(event, { ts });
          return true;
        },
      });
      trackers.set(ctx.path, tracker);
    }
    if (started && options.tracking !== false) tracker.start(options.trackIntervalMs ?? 15_000);
    return tracker;
  }

  /** A linked worktree carries a copy of the cards of its main checkout: that is not a board of its own. */
  const hasOwnBoard = (path) => {
    const main = mainCheckoutOf(path);
    return !(main && existsSync(join(main, '.specs', 'tasks')));
  };

  /**
   * The project an agent event belongs to. `own` is the one the session was opened in (null when not listed), but a
   * session may work on the cards of another: the first card named decides, then whoever knows the agent.
   */
  function projectOfAgentEvent(event, own) {
    const ids = Array.isArray(event?.taskIds) ? event.taskIds : [];
    const holder = ids.length && workspaceManager.getContextByTasks(ids, { accept: hasOwnBoard, first: own });
    if (holder) return holder;
    if (event?.event === 'dispatch') return own;
    if (own) getTracker(own).claim(event); // reads its spool first: a dispatch there may open the project of its card
    const claims = workspaceManager.openContexts()
      .map((ctx) => ({ ctx, claim: getTracker(ctx).claim(event) }))
      .filter((c) => c.claim)
      .sort((a, b) => b.claim.rank - a.claim.rank || a.claim.since - b.claim.since);
    return claims[0]?.ctx ?? own;
  }

  function attachWatcher(targetStore) {
    if (watcher) {
      try {
        watcher.close();
      } catch {
        // ignore close error
      }
      watcher = null;
    }
    watcherActive = false;
    if (!started) return;
    getTracker(workspaceManager.getActiveContext());
    try {
      watcher = targetStore.watch(
        ({ reason }) => {
          sse.broadcast('state:changed', { reason });
        },
        (err) => {
          watcherActive = false;
          sse.broadcast('watcher:error', {
            message: err?.message || 'Erro no monitoramento de arquivos',
          });
        },
      );
      watcherActive = true;
    } catch {
      watcherActive = false;
    }
  }

  function getMergedConfig(activeStore = workspaceManager.getActiveContext().store) {
    const boardConfig = activeStore.readBoard().config;
    return {
      ...boardConfig,
      maxConcurrency: boardConfig.maxConcurrentRuns,
    };
  }

  function attachActiveRuns(tasks, activeRunner = workspaceManager.getActiveContext().runner) {
    const runningByTask = new Map();
    for (const run of activeRunner.listRuns()) {
      if (run.status === 'running') {
        runningByTask.set(run.taskId, run);
      }
    }
    return tasks.map((t) => ({
      ...t,
      activeRun: runningByTask.get(t.id) || null,
    }));
  }

  function enrichTask(task, activeRunner = workspaceManager.getActiveContext().runner) {
    if (!task) return null;
    const activeRun =
      activeRunner.listRuns().find((r) => r.taskId === task.id && r.status === 'running') || null;
    return { ...task, activeRun };
  }

  function buildFullState() {
    const ctx = workspaceManager.getActiveContext();
    const { store: activeStore, runner: activeRunner, path: activePath } = ctx;
    activeStore.cleanupStaleLocks();
    if (!activeStore.boardProblem()) activeStore.pruneTasks({ actor: 'system' });
    const base = activeStore.getState();
    const tracker = getTracker(ctx);
    const tracking = tracker.summarize(base.tasks);
    const byId = new Map(base.tasks.map((t) => [t.id, t]));
    const project = { id: ctx.id, name: ctx.name };
    const tasks = attachActiveRuns(base.tasks, activeRunner).map((t) => ({
      ...t,
      project,
      origin: deriveOrigin(t, byId),
      tracking: tracking.get(t.id),
    }));
    // Agents seen working by the tracker count as active, not only the ones that hold a lock.
    const roster = base.roster.map((a) => {
      const task = a.status === 'idle' && tasks.find((t) => t.tracking?.agents.some((x) => x.agent === a.name));
      return task ? { ...a, status: 'active', currentTaskId: task.id } : a;
    });
    const allRuns = activeRunner.listRuns();
    const activeRuns = allRuns.filter((r) => r.status === 'running');
    const adapters = getAdaptersStatus(activePath, { skipCliCheck: true });
    const mcp = getMcpState(activePath, { harnessRootDir: rootDir, skipCliCheck: true });
    const packs = getPacksState(activePath, { harnessRootDir: rootDir });
    const config = {
      ...base.config,
      maxConcurrency: base.config.maxConcurrentRuns,
    };
    const wsList = workspaceManager.listWorkspaces();
    const activeWorkspace =
      wsList.workspaces.find((w) => w.id === ctx.id) || workspaceManager.getActiveWorkspace();

    return {
      ok: true,
      watching: watcherActive,
      repoRoot: base.repoRoot,
      boardProblem: base.boardProblem,
      workspace: activeWorkspace,
      workspaces: wsList.workspaces,
      workspacesDir: wsList.workspacesDir,
      config,
      tasks,
      ...familiesOf(base.tasks, runningInProject(ctx)),
      queue: base.queue,
      roster,
      agents: roster,
      gates: base.gates,
      incidents: base.incidents,
      adapters,
      mcp,
      packs,
      activeRuns,
      runs: allRuns,
      activity: base.activity,
      tracker: tracker.status(),
      keeper: diagnose({ tasks: base.tasks, tracking, fileExists: (p) => existsSync(join(activePath, p)) }),
      meta: {
        version: 1,
        host: ALLOWED_HOST,
        port: boundPort,
        watching: watcherActive,
      },
    };
  }

  /** Projects shown together on the all-projects board. A linked worktree is part of its main checkout. */
  function boardOfAllProjects() {
    return workspaceManager
      .listWorkspaces()
      .workspaces.filter((w) => w.taskCount && hasOwnBoard(w.path))
      .map((w) => {
        const all = createStore(w.path).listTasks();
        const byId = new Map(all.map((t) => [t.id, t]));
        const project = { id: w.id, name: w.name };
        const tasks = all
          .filter((t) => !t.meta?.archived)
          .map((t) => ({
            id: t.id, title: t.title, status: t.status, valid: t.valid, filesPending: t.filesPending, blockedReason: t.blockedReason,
            assignee: t.meta?.assignee || null, priority: t.meta?.priority || 'P2',
            acDone: t.acceptanceCriteria.filter((a) => a.done).length, acTotal: t.acceptanceCriteria.length,
            project, origin: deriveOrigin(t, byId),
          }));
        return { ...project, isActive: w.id === workspaceManager.activeId, tasks, ...familiesOf(all) };
      })
      .filter((p) => p.tasks.length);
  }

  /** Who works now in an open project; null when that cannot be known: a linked worktree, or records that cannot be read. */
  function runningInProject({ id, name, path, runner }) {
    if (!hasOwnBoard(path)) return null;
    const { running, unreadable } = listLive({ activity: activity.snapshot(), projects: [{ id, name, path, runs: runner.listRuns() }] });
    return unreadable.length ? null : running;
  }

  /** What runs now in every listed project, and whether each is being watched. Opens none of them and starts no tracker. */
  function liveInAllProjects() {
    const open = workspaceManager.openContexts();
    const projects = workspaceManager.listWorkspaces().workspaces.map((w) => ({
      id: w.id, name: w.name, path: w.path, ownBoard: hasOwnBoard(w.path),
      runs: open.find((c) => c.path === w.path)?.runner.listRuns(),
      tracker: trackers.get(w.path)?.status(),
    }));
    const { busy, ...live } = listLive({ activity: activity.snapshot(), projects });
    return { quietAfterMs: QUIET_MS, ...live, tracking: trackingOf({ projects, busy }) };
  }

  function serveStatic(req, res, rawPathname, decodedPath) {
    if (hasTraversalAttempt(rawPathname, decodedPath)) {
      sendJson(res, 403, {
        error: 'PATH_TRAVERSAL',
        message: 'Acesso fora do diretório hub/web bloqueado.',
      });
      return;
    }

    const rel = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const absWeb = resolve(webDir);
    const absTarget = resolve(absWeb, rel);

    if (absTarget !== absWeb && !absTarget.startsWith(absWeb + sep)) {
      sendJson(res, 403, {
        error: 'PATH_TRAVERSAL',
        message: 'Acesso fora do diretório hub/web bloqueado.',
      });
      return;
    }

    if (!existsSync(absTarget)) {
      sendJson(res, 404, {
        error: 'NOT_FOUND',
        message: `Arquivo não encontrado: ${decodedPath}`,
      });
      return;
    }

    try {
      const lstat = lstatSync(absTarget);
      if (lstat.isDirectory()) {
        sendJson(res, 404, {
          error: 'NOT_FOUND',
          message: `Arquivo não encontrado: ${decodedPath}`,
        });
        return;
      }
      // Guard against symlinks pointing outside hub/web
      const realWeb = realpathSync(absWeb);
      const realTarget = realpathSync(absTarget);
      if (realTarget !== realWeb && !realTarget.startsWith(realWeb + sep)) {
        sendJson(res, 403, {
          error: 'PATH_TRAVERSAL',
          message: 'Acesso via symlink fora de hub/web bloqueado.',
        });
        return;
      }

      const ext = extname(absTarget).toLowerCase();
      const mime = MIME_TYPES[ext];
      if (!mime) {
        sendJson(res, 403, {
          error: 'UNSUPPORTED_MEDIA',
          message: 'Tipo de arquivo não permitido.',
        });
        return;
      }

      const content = readFileSync(absTarget);
      const stat = statSync(absTarget);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': mime,
        'Content-Length': stat.size,
        'Cache-Control': 'no-store, max-age=0',
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(content);
      }
    } catch {
      sendJson(res, 500, {
        error: 'STATIC_READ_ERROR',
        message: 'Erro ao ler arquivo estático.',
      });
    }
  }

  async function handleRequest(req, res) {
    // 1. DNS Rebinding protection
    const hostHeader = req.headers?.host;
    if (!hostHeader || !ALLOWED_HOST_HEADER_RE.test(hostHeader)) {
      sendJson(res, 403, {
        error: 'FORBIDDEN_HOST',
        message: 'Acesso negado: cabeçalho Host fora de 127.0.0.1 ou localhost.',
      });
      return;
    }

    const method = (req.method || 'GET').toUpperCase();
    // 1b. CSRF protection on state-mutating API endpoints
    if (MUTATING_METHODS.has(method)) {
      const originHeader = req.headers?.origin;
      // Only the hub's own page: another app on localhost is another origin.
      if (originHeader !== undefined && originHeader.toLowerCase() !== `http://${hostHeader.toLowerCase()}`) {
        sendJson(res, 403, {
          error: 'FORBIDDEN_ORIGIN',
          message: 'Acesso negado: a requisição veio de outra página.',
        });
        return;
      }
      const contentType = String(req.headers?.['content-type'] || '').trim().toLowerCase();
      const contentLength = Number(req.headers?.['content-length'] || 0);
      if (contentType && !contentType.startsWith('application/json') && (contentLength > 0 || req.headers?.['transfer-encoding'])) {
        sendJson(res, 415, {
          error: 'UNSUPPORTED_MEDIA_TYPE',
          message: 'Use Content-Type: application/json em requisições de escrita.',
        });
        return;
      }
    }
    const rawUrl = req.url || '/';
    const rawPathname = rawUrl.split('?')[0];

    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl, `http://${ALLOWED_HOST}`);
    } catch {
      sendJson(res, 400, { error: 'INVALID_URL', message: 'URL inválida.' });
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(parsedUrl.pathname);
    } catch {
      sendJson(res, 400, { error: 'INVALID_URL', message: 'Codificação de URL inválida.' });
      return;
    }

    // 2. Non-API routes -> static files from hub/web/
    if (!pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: 'Método não permitido.' });
        return;
      }
      serveStatic(req, res, rawPathname, pathname);
      return;
    }

    // 3. SSE Stream
    if (method === 'GET' && pathname === '/api/events') {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      sse.addClient(req, res);
      return;
    }

    try {
      // ---- Multi-Workspace Discovery, Creation & Switching ----
      if (method === 'GET' && pathname === '/api/workspaces') {
        sendJson(res, 200, { ok: true, ...workspaceManager.listWorkspaces() });
        return;
      }

      if (method === 'POST' && pathname === '/api/workspaces') {
        const body = await readJsonBody(req);
        const openAfterCreate = body.openAfterCreate === true;
        const created = workspaceManager.createWorkspace({
          name: body.name,
          initGit: Boolean(body.initGit),
          installHarness: Boolean(body.installHarness),
          packs: Array.isArray(body.packs) ? body.packs : [],
          mcpPreset: body.mcpPreset ? String(body.mcpPreset) : null,
          openAfterCreate,
        });

        if (openAfterCreate && created.context) {
          attachWatcher(created.context.store);
        }

        const state = buildFullState();
        const activeWs = state.workspace;

        sse.broadcast('workspace:changed', {
          id: activeWs.id,
          name: activeWs.name,
          path: activeWs.path,
          workspace: activeWs,
          createdWorkspace: created.workspace,
          opened: openAfterCreate,
        });
        sse.broadcast('state:changed', {
          reason: 'workspace_created',
          workspaceId: created.workspace.id,
        });

        sendJson(res, 201, {
          ok: true,
          workspace: created.workspace,
          installedHarness: created.installedHarness,
          initializedGit: created.initializedGit,
          ...(created.gitWarning ? { gitWarning: created.gitWarning } : {}),
          state,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/workspaces/browse') {
        sendJson(res, 200, {
          ok: true,
          ...workspaceManager.browse(parsedUrl.searchParams.get('path') || undefined),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/workspaces/open') {
        const body = await readJsonBody(req);
        const { workspace, context } = workspaceManager.openPath(body.path);
        attachWatcher(context.store);
        const state = buildFullState();
        sse.broadcast('workspace:changed', {
          id: workspace.id,
          name: workspace.name,
          path: workspace.path,
          workspace,
        });
        sse.broadcast('state:changed', {
          reason: 'workspace_changed',
          workspaceId: workspace.id,
        });
        sendJson(res, 200, { ok: true, activeWorkspace: workspace, state });
        return;
      }

      if (method === 'POST' && pathname === '/api/workspaces/base') {
        const body = await readJsonBody(req);
        const list = workspaceManager.setBase(body.path);
        sse.broadcast('state:changed', { reason: 'workspaces_base_changed' });
        sendJson(res, 200, { ok: true, ...list, state: buildFullState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/workspaces/select') {
        const body = await readJsonBody(req);
        const { workspace, context } = workspaceManager.selectWorkspace(body.id);
        attachWatcher(context.store);
        const state = buildFullState();
        sse.broadcast('workspace:changed', {
          id: workspace.id,
          name: workspace.name,
          path: workspace.path,
          workspace,
        });
        sse.broadcast('state:changed', {
          reason: 'workspace_changed',
          workspaceId: workspace.id,
        });
        sendJson(res, 200, { ok: true, activeWorkspace: workspace, state });
        return;
      }

      // ---- Agent dispatch events (Claude Code hook) ----
      if (method === 'POST' && pathname === '/api/agent-events') {
        // Browsers always send Origin on POST and the hook never does, so no page can report, not even the hub's own.
        if (req.headers.origin !== undefined) throw new StoreError('FORBIDDEN_ORIGIN', 'Esta rota não aceita páginas.', 403);
        if (!isAgentToken(req.headers['x-hub-token'])) throw new StoreError('INVALID_TOKEN', 'Token do hook ausente ou inválido.', 401);
        const body = await readJsonBody(req);
        // A network path would make Windows authenticate against that server.
        const local = (p) => (typeof p === 'string' && isAbsolute(p) && !/^[\\/]{2}/.test(p) ? p : null);
        const projectDir = local(body.root);
        const ownProject = () => {
          const main = projectDir && local(mainCheckoutOf(resolve(projectDir)));
          return (main && workspaceManager.getContextByPath(main)) || (projectDir && workspaceManager.getContextByPath(projectDir)) || null;
        };
        if (body.event === 'tool') {
          const projectId = projectDir && activity.projectOf(projectDir, () => ownProject()?.id ?? null);
          if (!projectId) throw new StoreError('UNKNOWN_PROJECT', 'Projeto não listado no Hub.', 404);
          activity.record(body, projectId);
          if (body.launched && typeof body.launched === 'object') {
            const link = { event: 'dispatch_linked', session: body.session, agent: body.launched.agent, agentId: body.launched.agentId, dispatchId: body.launched.dispatchId };
            const linkCtx = projectOfAgentEvent(link, ownProject());
            if (linkCtx) getTracker(linkCtx).ingestAgentEvent(link);
          }
          sendJson(res, 202, { ok: true });
          return;
        }
        const own = ownProject();
        const ctx = projectOfAgentEvent(body, own);
        if (!ctx) throw new StoreError('UNKNOWN_PROJECT', 'Projeto não listado no Hub.', 404);
        const recorded = getTracker(ctx).ingestAgentEvent(body);
        sendJson(res, 202, { ok: true, recorded: recorded.length });
        return;
      }

      // ---- State & Queue ----
      if (method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, buildFullState());
        return;
      }

      // ---- Multi-AI Engines ----
      if (method === 'GET' && pathname === '/api/engines') {
        const engines = await engineRegistry.listEngines();
        sendJson(res, 200, { ok: true, engines });
        return;
      }

      const engineRefreshMatch = pathname.match(/^\/api\/engines\/([^/]+)\/refresh$/);
      if (method === 'POST' && engineRefreshMatch) {
        await readJsonBody(req);
        const engineId = engineRefreshMatch[1];
        const engine = await engineRegistry.refresh(engineId);
        sse.broadcast('engines:updated', { engineId, engine });
        sendJson(res, 200, { ok: true, engine });
        return;
      }

      const { store, runner, path: activeRootDir } = workspaceManager.getActiveContext();

      if (method === 'GET' && pathname === '/api/queue') {
        store.cleanupStaleLocks();
        const agent = parsedUrl.searchParams.get('agent') || null;
        const today = parsedUrl.searchParams.get('today') || null;
        const bucket = parsedUrl.searchParams.get('bucket') || null;
        if (bucket && !ALLOWED_BUCKETS.has(bucket)) {
          throw new StoreError(
            'INVALID_BUCKET',
            `Bucket inválido: "${bucket}". Use build, review ou commit.`,
            400,
          );
        }
        const queue = store.getQueue({ agent, today });
        const result = bucket
          ? {
              eligible: queue.eligible.filter((i) => i.kind === bucket),
              ineligible: queue.ineligible.filter((i) => i.kind === bucket),
            }
          : queue;
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      // ---- Activity timeline (self-tracking) ----
      if (method === 'GET' && pathname === '/api/timeline') {
        const tracker = getTracker(workspaceManager.getActiveContext());
        sendJson(res, 200, { ok: true, events: tracker.list({ limit: parsedUrl.searchParams.get('limit') }), tracker: tracker.status() });
        return;
      }

      const undoMatch = pathname.match(/^\/api\/events\/(ev-[a-z0-9-]{1,60})\/undo$/);
      if (method === 'POST' && undoMatch) {
        await readJsonBody(req);
        const event = getTracker(workspaceManager.getActiveContext()).undo(undoMatch[1]);
        sendJson(res, 200, { ok: true, event });
        return;
      }

      const timelineMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/timeline$/);
      if (method === 'GET' && timelineMatch) {
        validateTaskId(timelineMatch[1]);
        const events = getTracker(workspaceManager.getActiveContext()).list({ taskId: timelineMatch[1], limit: 100 });
        sendJson(res, 200, { ok: true, events });
        return;
      }

      // ---- All projects, read-only ----
      if (method === 'GET' && pathname === '/api/board') {
        sendJson(res, 200, { ok: true, projects: boardOfAllProjects() });
        return;
      }

      if (method === 'GET' && pathname === '/api/live') {
        sendJson(res, 200, { ok: true, ...liveInAllProjects() });
        return;
      }

      // ---- Improvement loop (harness incidents -> cards -> projects) ----
      if (method === 'GET' && pathname === '/api/improvements') {
        const { workspaces } = workspaceManager.listWorkspaces();
        sendJson(res, 200, { ok: true, ...listImprovements({ harnessRoot, workspaces }) });
        return;
      }

      if (method === 'POST' && pathname === '/api/improvements') {
        const body = await readJsonBody(req);
        const { workspaces } = workspaceManager.listWorkspaces();
        const task = createImprovementCard({ harnessRoot, workspaces, key: body.key, actor: 'user' });
        sse.broadcast('state:changed', { reason: 'improvement_created', taskId: task.id });
        sendJson(res, 201, { ok: true, task });
        return;
      }

      // ---- Reconcile board with git ----
      if (method === 'GET' && pathname === '/api/reconcile') {
        sendJson(res, 200, await detectDivergence(store));
        return;
      }

      if (method === 'POST' && pathname === '/api/reconcile/apply') {
        const body = await readJsonBody(req);
        const result = await applyReconciliation(store, body.taskIds, {
          actor: typeof body.actor === 'string' && body.actor.trim() ? body.actor.trim().slice(0, 60) : 'reconcile',
        });
        if (result.applied.length > 0) {
          sse.broadcast('state:changed', { reason: 'reconciled' });
        }
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (method === 'POST' && pathname === '/api/reconcile/undo') {
        const body = await readJsonBody(req);
        const result = undoReconciliation(store, body.undoToken, {
          actor: typeof body.actor === 'string' && body.actor.trim() ? body.actor.trim().slice(0, 60) : 'reconcile',
        });
        if (result.restored.length > 0) {
          sse.broadcast('state:changed', { reason: 'reconcile_undone' });
        }
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      // ---- Tasks Collection ----
      if (method === 'GET' && pathname === '/api/tasks') {
        store.cleanupStaleLocks();
        let tasks = attachActiveRuns(store.listTasks());
        const statusFilter = parsedUrl.searchParams.get('status');
        const laneFilter = parsedUrl.searchParams.get('lane');
        const assigneeFilter = parsedUrl.searchParams.get('assignee');
        const environmentFilter = parsedUrl.searchParams.get('environment');
        const labelFilter = parsedUrl.searchParams.get('label');
        const archivedFilter = parsedUrl.searchParams.get('archived');
        if (statusFilter) tasks = tasks.filter((t) => t.status === statusFilter);
        if (laneFilter) tasks = tasks.filter((t) => t.meta?.boardLane === laneFilter);
        if (assigneeFilter) tasks = tasks.filter((t) => t.meta?.assignee === assigneeFilter);
        if (environmentFilter) tasks = tasks.filter((t) => t.meta?.environment === environmentFilter);
        if (labelFilter) {
          const needle = labelFilter.trim().toLowerCase();
          tasks = tasks.filter((t) => Array.isArray(t.meta?.labels) && t.meta.labels.includes(needle));
        }
        if (archivedFilter === 'true') tasks = tasks.filter((t) => Boolean(t.meta?.archived));
        else if (archivedFilter === 'false') tasks = tasks.filter((t) => !t.meta?.archived);
        sendJson(res, 200, { ok: true, tasks });
        return;
      }

      if (method === 'POST' && pathname === '/api/tasks') {
        const body = await readJsonBody(req);
        const created = store.createTask(body);
        const task = enrichTask(created);
        sse.broadcast('state:changed', { reason: 'task_created', taskId: task.id });
        sendJson(res, 201, { ok: true, task });
        return;
      }

      if (method === 'POST' && pathname === '/api/tasks/chain') {
        const body = await readJsonBody(req);
        const chain = store.createTaskChain(body);
        const parent = enrichTask(chain.parent);
        const tasks = attachActiveRuns(chain.tasks);
        sse.broadcast('state:changed', {
          reason: 'chain_created',
          taskId: parent?.id || tasks[0]?.id || null,
        });
        sendJson(res, 201, { ok: true, parent, tasks, idMap: chain.idMap });
        return;
      }

      if (method === 'POST' && pathname === '/api/tasks/prune') {
        const body = await readJsonBody(req);
        const result = store.pruneTasks({ actor: body.actor || 'user' });
        if (result.archived.length > 0 || result.deleted.length > 0) {
          sse.broadcast('state:changed', { reason: 'tasks_pruned' });
        }
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      // ---- Single Task & Actions ----
      const taskActionMatch = pathname.match(
        /^\/api\/tasks\/([^/]+)(?:\/(move|block|unblock|approve|claim|release|run|archive|unarchive|commit))?$/,
      );
      if (taskActionMatch) {
        const taskId = taskActionMatch[1];
        const action = taskActionMatch[2] || null;
        validateTaskId(taskId);

        if (!action && method === 'GET') {
          const task = enrichTask(store.getTask(taskId));
          if (!task) {
            throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
          }
          sendJson(res, 200, { ok: true, task });
          return;
        }

        if (!action && method === 'PATCH') {
          const body = await readJsonBody(req);
          let updated;
          if (body.toggleAc && typeof body.toggleAc === 'object') {
            const idx = Number(body.toggleAc.index);
            if (!Number.isInteger(idx) || idx < 0) {
              throw new StoreError('INVALID_AC_INDEX', 'Índice de AC inválido.', 400);
            }
            updated = store.toggleAc(taskId, idx, {
              done: body.toggleAc.done,
              evidence: body.toggleAc.evidence,
              text: body.toggleAc.text,
              expectedText: body.toggleAc.expectedText,
              actor: body.actor || 'user',
              expectedMtimeMs: body.expectedMtimeMs,
            });
          } else {
            const patch =
              body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta)
                ? { ...body, ...body.meta }
                : body;
            updated = store.updateTask(taskId, patch, {
              actor: body.actor || 'user',
              expectedMtimeMs: body.expectedMtimeMs,
            });
          }
          const task = enrichTask(updated);
          sse.broadcast('state:changed', { reason: 'task_updated', taskId });
          sendJson(res, 200, { ok: true, task });
          return;
        }

        if (action === 'move' && method === 'POST') {
          const body = await readJsonBody(req);
          const existing = store.getTask(taskId);
          const closing = body.toStatus === 'SHIPPED' || body.toLane === 'done' ? existing : null;
          if (closing?.status === 'COMMITTED' && isImprovement(closing)) {
            assertClosable(closing, { harnessRoot, workspaces: workspaceManager.listWorkspaces().workspaces });
          }

          const preConfig = store.readBoard().config;
          const targetIsInProgress = body.toStatus === 'IN_PROGRESS' || body.toLane === 'in_progress';
          const preShouldAutoRun =
            Boolean(existing) &&
            targetIsInProgress &&
            body.skipAutoRun !== true &&
            (body.autoRun ?? preConfig.autoRunOnInProgress) === true;

          let preResolvedEngine = null;
          if (preShouldAutoRun) {
            const moveApprovalCtx = {
              task: existing,
              mode: body.mode || preConfig.defaultMode || 'impl',
              actor: body.actor || 'user',
              store,
            };
            preResolvedEngine = resolveRequestedEngine(
              body,
              existing.meta?.aiEngine || null,
              preConfig.defaultEngine,
              moveApprovalCtx,
            );
            assertEngineApprovedOrRecord({
              engine: preResolvedEngine.effectiveEngine,
              ...moveApprovalCtx,
            });
          }

          const moved = store.moveTask(taskId, body);
          const config = store.readBoard().config;
          let run = null;
          let autoRunError = null;

          const shouldAutoRun =
            moved.status === 'IN_PROGRESS' &&
            body.skipAutoRun !== true &&
            (body.autoRun ?? config.autoRunOnInProgress) === true;

          if (shouldAutoRun) {
            const resolved =
              preResolvedEngine ||
              resolveRequestedEngine(body, moved.meta?.aiEngine || null, config.defaultEngine);
            try {
              run = runner.startRun({
                task: moved,
                engine: resolved.hasExplicitEngine ? resolved.explicitEngine : resolved.effectiveEngine,
                mode: body.mode || config.defaultMode || 'impl',
                agent: body.agent || moved.meta?.assignee || '@developer',
                maxConcurrentRuns: config.maxConcurrentRuns || 2,
              });
            } catch (err) {
              if (
                err?.code === 'ENGINE_NOT_APPROVED' ||
                err?.code === 'ENGINE_MISMATCH' ||
                err?.code === 'INVALID_ENGINE'
              ) {
                throw err;
              }
              autoRunError = {
                code: err.code || 'AUTO_RUN_FAILED',
                message: err.message || 'Não foi possível iniciar o Runner automaticamente.',
              };
            }
          }

          let commit = null;
          let autoCommitError = null;
          const shouldAutoCommit =
            moved.status === 'READY_TO_COMMIT' &&
            body.skipAutoCommit !== true &&
            (body.autoCommit ?? config.autoCommitOnReady) === true;

          if (shouldAutoCommit) {
            try {
              commit = commitTask(activeRootDir, store, taskId, {
                runGate: body.runGate !== false,
                message: body.message || null,
              });
            } catch (err) {
              autoCommitError = {
                code: err.code || 'AUTO_COMMIT_FAILED',
                message: err.message || 'Não foi possível comitar automaticamente.',
              };
            }
          }

          const task = enrichTask(store.getTask(taskId) || moved);
          sse.broadcast('state:changed', {
            reason: commit ? 'task_committed' : 'task_moved',
            taskId,
            status: task.status,
          });
          sendJson(res, 200, { ok: true, task, run, autoRunError, commit, autoCommitError });
          return;
        }

        if (action === 'block' && method === 'POST') {
          const body = await readJsonBody(req);
          const blocked = store.blockTask(taskId, body);
          const task = enrichTask(blocked);
          sse.broadcast('state:changed', { reason: 'task_blocked', taskId });
          sendJson(res, 200, { ok: true, task });
          return;
        }

        if (action === 'unblock' && method === 'POST') {
          const body = await readJsonBody(req);
          const unblocked = store.unblockTask(taskId, body);
          const task = enrichTask(unblocked);
          sse.broadcast('state:changed', { reason: 'task_unblocked', taskId });
          sendJson(res, 200, { ok: true, task });
          return;
        }

        if (action === 'archive' && method === 'POST') {
          const body = await readJsonBody(req);
          const archivedTask = store.archiveTask(taskId, { actor: body.actor || 'user' });
          const task = enrichTask(archivedTask);
          sse.broadcast('state:changed', { reason: 'task_archived', taskId });
          sendJson(res, 200, { ok: true, task });
          return;
        }

        if (action === 'unarchive' && method === 'POST') {
          const body = await readJsonBody(req);
          const unarchivedTask = store.unarchiveTask(taskId, { actor: body.actor || 'user' });
          const task = enrichTask(unarchivedTask);
          sse.broadcast('state:changed', { reason: 'task_unarchived', taskId });
          sendJson(res, 200, { ok: true, task });
          return;
        }

        if (action === 'commit' && method === 'POST') {
          const body = await readJsonBody(req);
          const result = commitTask(activeRootDir, store, taskId, {
            runGate: body.runGate !== false,
            message: body.message || null,
          });
          const task = enrichTask(result.task);
          sse.broadcast('state:changed', { reason: 'task_committed', taskId });
          sendJson(res, 200, {
            ok: true,
            task,
            commitHash: result.commitHash,
            stagedFiles: result.stagedFiles,
            skippedFiles: result.skippedFiles,
          });
          return;
        }

        if (action === 'approve' && method === 'POST') {
          const body = await readJsonBody(req);
          const reviewer = String(body.reviewer || body.agent || '').trim();
          if (!reviewer && body.by !== 'user') {
            throw new StoreError('REVIEWER_REQUIRED', 'Informe o revisor para aprovar.', 400);
          }
          if (!reviewer) {
            if (req.headers['x-hub-token'] !== undefined || req.headers['x-hub-agent-token'] !== undefined) {
              throw new StoreError('AGENT_CANNOT_USER_APPROVE', 'Agentes não podem aprovar como usuário.', 403);
            }
            // The user approves in the page, and the card is ready. The commit is another decision.
            const task = enrichTask(store.approveTask(taskId, { expectedMtimeMs: body.expectedMtimeMs }));
            sse.broadcast('state:changed', { reason: 'task_approved', taskId });
            sendJson(res, 200, { ok: true, task });
            return;
          }
          const existing = store.getTask(taskId);
          if (!existing) {
            throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
          }
          if (
            existing.meta?.tier !== 'Prototype' &&
            existing.meta?.assignee &&
            existing.meta.assignee === reviewer
          ) {
            throw new StoreError(
              'SELF_REVIEW_FORBIDDEN',
              'O autor não revisa o próprio trabalho T2+',
              422,
            );
          }
          const currentApproved = Array.isArray(existing.meta?.reviewersApproved)
            ? existing.meta.reviewersApproved
            : [];
          const nextApproved = [...new Set([...currentApproved, reviewer])];
          const updated = store.updateTask(
            taskId,
            { reviewersApproved: nextApproved },
            { actor: reviewer, expectedMtimeMs: body.expectedMtimeMs },
          );
          const task = enrichTask(updated);
          sse.broadcast('state:changed', { reason: 'task_approved', taskId });
          sendJson(res, 200, { ok: true, task });
          return;
        }

        if (action === 'claim' && method === 'POST') {
          const body = await readJsonBody(req);
          const config = store.readBoard().config;
          const result = store.claimTask(taskId, {
            agent: body.agent,
            engine: body.engine || body.ai || config.defaultEngine || 'mock',
            runId: body.runId || null,
            ttlMs: body.ttlMs || 0,
          });
          const task = enrichTask(result.task);
          sse.broadcast('state:changed', { reason: 'task_claimed', taskId });
          sendJson(res, 200, { ok: true, task, lock: result.lock });
          return;
        }

        if (action === 'release' && method === 'POST') {
          const body = await readJsonBody(req);
          const result = store.releaseClaim(taskId, {
            agent: body.agent || null,
            runId: body.runId || null,
            force: Boolean(body.force),
            reason: body.reason || null,
          });
          const task = enrichTask(result.task);
          sse.broadcast('state:changed', { reason: 'task_released', taskId });
          sendJson(res, 200, { ok: true, released: result.released, task });
          return;
        }

        if (action === 'run' && method === 'POST') {
          const body = await readJsonBody(req);
          const existing = store.getTask(taskId);
          if (!existing) {
            throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
          }
          if (existing.filesPending) {
            throw new StoreError('FILES_PENDING', FILES_PENDING_MESSAGE, 422);
          }
          const config = store.readBoard().config;
          const mode = body.mode || config.defaultMode || 'impl';
          const runApprovalCtx = {
            task: existing,
            mode,
            actor: body.actor || 'user',
            store,
          };
          const { hasExplicitEngine, explicitEngine, effectiveEngine } = resolveRequestedEngine(
            body,
            existing.meta?.aiEngine || null,
            config.defaultEngine,
            runApprovalCtx,
          );
          assertEngineApprovedOrRecord({
            engine: effectiveEngine,
            ...runApprovalCtx,
          });
          const run = runner.startRun({
            task: existing,
            engine: hasExplicitEngine ? explicitEngine : effectiveEngine,
            mode,
            agent: body.agent || existing.meta?.assignee || '@developer',
            maxConcurrentRuns: config.maxConcurrentRuns || 2,
          });
          sse.broadcast('state:changed', {
            reason: 'run_started',
            taskId,
            runId: run.runId,
          });
          sendJson(res, 202, { ok: true, run });
          return;
        }
      }

      // ---- Runs ----
      if (method === 'GET' && pathname === '/api/runs') {
        sendJson(res, 200, { ok: true, runs: runner.listRuns() });
        return;
      }

      if (method === 'GET' && pathname === '/api/runs/history') {
        sendJson(res, 200, { ok: true, runs: runner.listHistory({ taskId: parsedUrl.searchParams.get('taskId') || undefined }) });
        return;
      }

      const runLogsMatch = pathname.match(/^\/api\/runs\/([^/]+)\/logs$/);
      if (method === 'GET' && runLogsMatch) {
        const runId = runLogsMatch[1];
        const logs = runner.getRunLogs(runId) || store.readRunLog(runId);
        if (!logs) {
          throw new StoreError('NOT_FOUND', `Execução não encontrada: ${runId}`, 404);
        }
        sendJson(res, 200, { ok: true, ...logs });
        return;
      }

      const runStopMatch = pathname.match(/^\/api\/runs\/([^/]+)\/stop$/);
      if (method === 'POST' && runStopMatch) {
        const runId = runStopMatch[1];
        const body = await readJsonBody(req);
        const result = runner.stopRun(runId, body.reason || 'Cancelado pelo usuário');
        if (!result.ok) {
          throw new StoreError('NOT_FOUND', `Execução não encontrada: ${runId}`, 404);
        }
        sse.broadcast('state:changed', { reason: 'run_stopped', runId });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      // ---- GitHub ----
      if (method === 'GET' && pathname === '/api/github/issues') {
        const repo = parsedUrl.searchParams.get('repo') || null;
        const fetchOpts = { repo };
        if (githubFetchImpl) fetchOpts.fetchImpl = githubFetchImpl;
        if (githubToken !== undefined) fetchOpts.token = githubToken;
        const gh = await fetchAssignedIssues(fetchOpts);

        const existingTasks = store.listTasks();
        const importedMap = new Map();
        for (const t of existingTasks) {
          const gi = t.meta?.githubIssue;
          if (gi && gi.number) {
            const key = `${gi.repo || ''}#${gi.number}`;
            importedMap.set(key, t.id);
          }
        }

        const issues = (gh.issues || []).map((item) => {
          const key = `${item.repo || ''}#${item.number}`;
          const linkedTaskId = importedMap.get(key) || null;
          return {
            ...item,
            imported: Boolean(linkedTaskId),
            taskId: linkedTaskId,
          };
        });

        sendJson(res, 200, { ok: true, ...gh, issues });
        return;
      }

      if (method === 'POST' && pathname === '/api/github/import') {
        const body = await readJsonBody(req);
        const issue = body.issue && typeof body.issue === 'object' ? body.issue : body;
        if (issue.demo || DEMO_ISSUES.some((d) => d.repo === issue.repo && d.number === Number(issue.number))) {
          throw new StoreError('EXAMPLE_ITEM', 'Este item é um exemplo e não existe no GitHub. Configure o GitHub para importar itens reais.', 422);
        }
        const requestedLane = body.boardLane || undefined;
        const startInProgress = requestedLane === 'in_progress';

        const mapped = mapIssueToTaskInput(issue, {
          boardLane: startInProgress ? 'queued' : requestedLane,
          priority: body.priority,
          tier: body.tier,
          assignee: body.assignee,
          reviewer: body.reviewer,
          type: body.type,
        });

        // Prevent duplicate imports for same repo + issue number
        const existingTasks = store.listTasks();
        const duplicate = existingTasks.find((t) => {
          const gi = t.meta?.githubIssue;
          return (
            gi &&
            Number(gi.number) === Number(mapped.githubIssue.number) &&
            (gi.repo || '') === (mapped.githubIssue.repo || '')
          );
        });
        if (duplicate) {
          throw new StoreError(
            'ALREADY_IMPORTED',
            `Issue #${mapped.githubIssue.number} já importada como ${duplicate.id}`,
            409,
            { taskId: duplicate.id },
          );
        }

        if (body.aiEngine !== undefined && (typeof body.aiEngine !== 'string' || !ENGINE_IDS.includes(body.aiEngine))) {
          throw new StoreError(
            'INVALID_ENGINE',
            `Engine inválida: "${String(body.aiEngine)}". Use: ${ENGINE_IDS.join(', ')}.`,
            400,
          );
        }

        const preConfig = store.readBoard().config;
        const shouldAutoRunOnImport =
          startInProgress &&
          body.skipAutoRun !== true &&
          (body.autoRun ?? preConfig.autoRunOnInProgress) === true;

        let resolvedImportEngine = null;
        if (shouldAutoRunOnImport) {
          const effectiveCardEngine = body.aiEngine ?? preConfig.defaultEngine ?? 'mock';
          const importMode = body.mode || preConfig.defaultMode || 'impl';
          resolvedImportEngine = resolveRequestedEngine(
            body,
            effectiveCardEngine,
            preConfig.defaultEngine,
            { mode: importMode },
          );
          checkEngineApproval({
            engine: resolvedImportEngine.effectiveEngine,
            mode: importMode,
            isEngineApproved: options.isEngineApproved,
          });
        }

        // Normalize mapped fields to satisfy store invariants (TYPES & READ_ONLY_AGENTS)
        const safeType = TYPES.includes(mapped.type) ? mapped.type : 'Feature';
        const safeAssignee =
          mapped.assignee && !READ_ONLY_AGENTS.has(mapped.assignee)
            ? mapped.assignee
            : '@developer';
        const safeReviewer =
          mapped.reviewer && mapped.reviewer !== safeAssignee
            ? mapped.reviewer
            : '@code-reviewer';
        const idPrefix =
          mapped.githubIssue?.kind === 'pr_review'
            ? `task-gh-pr-${mapped.githubIssue.number}`
            : `task-gh-${mapped.githubIssue.number}`;

        let task = store.createTask({
          title: mapped.title,
          idPrefix,
          source: mapped.sourceDetail || mapped.source,
          boardLane: mapped.boardLane,
          priority: mapped.priority,
          tier: mapped.tier,
          type: safeType,
          assignee: safeAssignee,
          reviewer: safeReviewer,
          sensitiveSurface: mapped.sensitiveSurface,
          problem: mapped.problem,
          proof: mapped.proof,
          acceptanceCriteria: mapped.acceptanceCriteria,
          outOfScope: mapped.outOfScope,
          approach: mapped.approach,
          files: mapped.files,
          githubIssue: mapped.githubIssue,
          ...(body.aiEngine !== undefined ? { aiEngine: body.aiEngine } : {}),
          actor: body.actor || 'user',
        });

        let run = null;
        let autoRunError = null;
        if (startInProgress) {
          task = store.moveTask(task.id, {
            toLane: 'in_progress',
            toStatus: 'IN_PROGRESS',
            actor: body.actor || 'user',
          });
          const config = store.readBoard().config;
          const shouldAutoRun =
            body.skipAutoRun !== true &&
            (body.autoRun ?? config.autoRunOnInProgress) === true;
          if (shouldAutoRun) {
            const resolved =
              resolvedImportEngine ||
              resolveRequestedEngine(body, task.meta?.aiEngine || null, config.defaultEngine);
            try {
              run = runner.startRun({
                task,
                engine: resolved.hasExplicitEngine ? resolved.explicitEngine : resolved.effectiveEngine,
                mode: body.mode || config.defaultMode || 'impl',
                agent: body.agent || task.meta?.assignee || '@developer',
                maxConcurrentRuns: config.maxConcurrentRuns || 2,
              });
            } catch (err) {
              if (
                err?.code === 'ENGINE_NOT_APPROVED' ||
                err?.code === 'ENGINE_MISMATCH' ||
                err?.code === 'INVALID_ENGINE'
              ) {
                throw err;
              }
              autoRunError = {
                code: err.code || 'AUTO_RUN_FAILED',
                message: err.message,
              };
            }
          }
        }

        const enriched = enrichTask(store.getTask(task.id) || task);
        sse.broadcast('state:changed', { reason: 'github_imported', taskId: enriched.id });
        sendJson(res, 201, { ok: true, task: enriched, run, autoRunError });
        return;
      }

      // ---- Multi-AI Adapters ----
      if (method === 'GET' && pathname === '/api/adapters/status') {
        const status = getAdaptersStatus(activeRootDir, { skipCliCheck });
        sendJson(res, 200, { ok: true, ...status });
        return;
      }

      if (method === 'POST' && pathname === '/api/adapters/sync') {
        const body = await readJsonBody(req);
        const result = syncAdapters(activeRootDir, {
          platforms: body.platforms,
          targets: body.targets,
          dryRun: Boolean(body.dryRun),
          confirmOverwrite: Boolean(body.confirmOverwrite),
          force: Boolean(body.force),
          skipCliCheck,
        });

        if (!result.ok && result.error === 'CONFIRM_OVERWRITE') {
          sendJson(res, 409, {
            error: 'CONFIRM_OVERWRITE',
            message: result.message,
            overwriteManual: result.overwriteManual,
            preview: result.preview,
            status: result.status,
          });
          return;
        }

        if (!body.dryRun) {
          sse.broadcast('adapter:updated', {
            inParityCount: result.status.inParityCount,
            total: result.status.total,
          });
          sse.broadcast('adapters:synced', {
            inParityCount: result.status.inParityCount,
            total: result.status.total,
            written: result.written,
          });
          sse.broadcast('state:changed', { reason: 'adapters_synced' });
        }

        sendJson(res, 200, result);
        return;
      }

      // ---- MCP Servers & Optional Skill Packs ----
      if (method === 'GET' && pathname === '/api/mcp') {
        const mcp = getMcpState(activeRootDir, { harnessRootDir: rootDir, skipCliCheck });
        const packs = getPacksState(activeRootDir, { harnessRootDir: rootDir });
        sendJson(res, 200, { ok: true, mcp, packs });
        return;
      }

      if (method === 'POST' && pathname === '/api/mcp/toggle') {
        const body = await readJsonBody(req);
        const mcp = toggleMcpServer(activeRootDir, {
          id: body.id,
          enabled: Boolean(body.enabled),
          syncCursor: body.syncCursor !== false,
          harnessRootDir: rootDir,
          skipCliCheck,
        });
        sse.broadcast('state:changed', { reason: 'mcp_updated', serverId: body.id });
        sendJson(res, 200, { ok: true, mcp });
        return;
      }

      if (method === 'POST' && pathname === '/api/mcp/preset') {
        const body = await readJsonBody(req);
        const result = applyMcpPreset(activeRootDir, {
          presetId: body.presetId,
          syncCursor: body.syncCursor !== false,
          includeRecommendedPack: Boolean(body.includeRecommendedPack),
          harnessRootDir: rootDir,
          skipCliCheck,
        });
        const packs = getPacksState(activeRootDir, { harnessRootDir: rootDir });
        sse.broadcast('state:changed', { reason: 'mcp_preset_applied', presetId: body.presetId });
        sendJson(res, 200, { ok: true, ...result, packs });
        return;
      }

      if (method === 'GET' && pathname === '/api/packs') {
        const packs = getPacksState(activeRootDir, { harnessRootDir: rootDir });
        sendJson(res, 200, { ok: true, packs });
        return;
      }

      if (method === 'POST' && pathname === '/api/packs/toggle') {
        const body = await readJsonBody(req);
        const packs = togglePack(activeRootDir, {
          id: body.id,
          enabled: Boolean(body.enabled),
          harnessRootDir: rootDir,
        });
        sse.broadcast('state:changed', { reason: 'pack_updated', packId: body.id });
        sendJson(res, 200, { ok: true, packs });
        return;
      }

      // ---- Quality Gates ----
      if (method === 'POST' && pathname === '/api/gates/run') {
        if (gateRunning) {
          throw new StoreError(
            'GATE_ALREADY_RUNNING',
            'Já existe uma execução de gate em andamento.',
            409,
          );
        }
        const body = await readJsonBody(req);
        const only = body.only ? String(body.only).trim() : null;
        if (only && !GATE_NAME_RE.test(only)) {
          throw new StoreError('INVALID_GATE_NAME', `Nome de gate inválido: "${only}"`, 400);
        }
        const gateScript = join(activeRootDir, 'scripts', 'gate.mjs');
        if (!existsSync(gateScript)) {
          throw new StoreError(
            'GATE_SCRIPT_NOT_FOUND',
            'scripts/gate.mjs não encontrado no repositório.',
            404,
          );
        }

        if (store.readGates().length === 0) {
          throw new StoreError('NO_GATES', 'Nenhuma verificação configurada: falta a tabela de gates em "## Verification" no CLAUDE.md do projeto.', 422);
        }

        const timeoutSec = Math.min(Math.max(Number(body.timeout) || 300, 1), 300);
        const args = [gateScript, '--root', activeRootDir];
        if (only) args.push('--only', only);

        gateRunning = true;
        try {
          const execRes = await execFileAsync(process.execPath, args, {
            cwd: activeRootDir,
            shell: false,
            timeout: timeoutSec * 1000,
            maxBuffer: 2 * 1024 * 1024,
          });

          const gates = store.readGates();
          const finishedAt = new Date().toISOString();

          for (const g of gates) {
            if (!only || g.name === only) {
              sse.broadcast('gate:updated', {
                name: g.name,
                status: g.status,
                warnings: g.warnings,
                tail: g.tail,
                finishedAt,
              });
            }
          }
          sse.broadcast('gate:finished', {
            exitCode: execRes.exitCode,
            only,
            gates,
            finishedAt,
          });
          sse.broadcast('state:changed', { reason: 'gates_run' });

          sendJson(res, 200, {
            ok: execRes.exitCode === 0,
            exitCode: execRes.exitCode,
            stdout: execRes.stdout,
            stderr: execRes.stderr,
            timedOut: execRes.timedOut,
            gates,
          });
        } finally {
          gateRunning = false;
        }
        return;
      }

      // ---- Private Calendar & Planner ----
      if (method === 'GET' && pathname === '/api/calendar') {
        const workspace = parsedUrl.searchParams.get('workspace') || undefined;
        const month = parsedUrl.searchParams.get('month') || undefined;
        const from = parsedUrl.searchParams.get('from') || undefined;
        const to = parsedUrl.searchParams.get('to') || undefined;
        const today = parsedUrl.searchParams.get('today') || undefined;
        const result = calendar.listEvents({ workspace, month, from, to, today });
        // The calendar is shared by all projects, so the linked card may live in any open one.
        const contexts = workspaceManager.openContexts();
        const events = result.events.map((ev) => {
          const owner = ev.linkedTaskId && contexts.find((c) => c.store.getTask(ev.linkedTaskId));
          if (!owner) return ev;
          const byId = new Map(owner.store.listTasks().map((t) => [t.id, t]));
          return { ...ev, linkedTask: { project: { id: owner.id, name: owner.name }, origin: deriveOrigin(byId.get(ev.linkedTaskId), byId) } };
        });
        sendJson(res, 200, { ok: true, ...result, events });
        return;
      }

      if (method === 'POST' && pathname === '/api/calendar') {
        const body = await readJsonBody(req);
        const event = calendar.createEvent(body);
        sse.broadcast('calendar:updated', {
          reason: 'event_created',
          eventId: event.id,
          event,
        });
        sendJson(res, 201, { ok: true, event });
        return;
      }

      const calendarMatch = pathname.match(/^\/api\/calendar\/([^/]+)(?:\/(promote))?$/);
      if (calendarMatch) {
        const eventId = calendarMatch[1];
        const action = calendarMatch[2] || null;
        validateEventId(eventId);

        if (!action && method === 'PATCH') {
          const body = await readJsonBody(req);
          const event = calendar.updateEvent(eventId, body);
          sse.broadcast('calendar:updated', {
            reason: 'event_updated',
            eventId: event.id,
            event,
          });
          sendJson(res, 200, { ok: true, event });
          return;
        }

        if (!action && method === 'DELETE') {
          const result = calendar.deleteEvent(eventId);
          sse.broadcast('calendar:updated', {
            reason: 'event_deleted',
            eventId,
          });
          sendJson(res, 200, { ok: true, ...result });
          return;
        }

        if (action === 'promote' && method === 'POST') {
          const body = await readJsonBody(req);
          const existing = calendar.getEvent(eventId);
          if (!existing) {
            throw new StoreError('NOT_FOUND', `Evento não encontrado: ${eventId}`, 404);
          }
          if (existing.linkedTaskId && store.getTask(existing.linkedTaskId)) {
            throw new StoreError(
              'ALREADY_PROMOTED',
              `Evento já promovido para a tarefa ${existing.linkedTaskId}`,
              409,
              { taskId: existing.linkedTaskId },
            );
          }

          const timeLabel = existing.startTime
            ? `${existing.startTime}${existing.endTime ? `-${existing.endTime}` : ''}`
            : '';
          const problemParts = [];
          if (existing.notes) problemParts.push(existing.notes);
          if (existing.subject) problemParts.push(`Matéria/Projeto: ${existing.subject}`);
          problemParts.push(
            `Calendário privado (${existing.workspace}/${existing.kind}) — ${existing.date}${timeLabel ? ` ${timeLabel}` : ''}`,
          );

          const taskTitle =
            typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title;
          const taskProblem =
            typeof body.problem === 'string' && body.problem.trim()
              ? body.problem.trim()
              : problemParts.join('\n');

          const created = store.createTask({
            title: taskTitle,
            problem: taskProblem,
            boardLane: body.boardLane || 'scheduled',
            priority:
              body.priority ||
              (existing.kind === 'deadline' || existing.kind === 'delivery' ? 'P1' : 'P2'),
            tier: body.tier || 'T2',
            type: body.type || 'Feature',
            assignee: body.assignee || '@developer',
            reviewer: body.reviewer || '@code-reviewer',
            source: `Calendário privado (${existing.workspace}/${existing.kind}) — ${existing.date}`,
            acceptanceCriteria:
              Array.isArray(body.acceptanceCriteria) && body.acceptanceCriteria.length > 0
                ? body.acceptanceCriteria
                : [`Entrega "${taskTitle}" concluída até ${existing.date} com evidência verificada`],
            quickCreate: true,
            schedule: {
              date: existing.date,
              startTime: existing.startTime,
              endTime: existing.endTime,
              workspace: existing.workspace,
              calendarEventId: existing.id,
            },
            actor: body.actor || 'user',
          });

          const updatedEvent = calendar.updateEvent(eventId, { linkedTaskId: created.id });
          const task = enrichTask(created);

          sse.broadcast('state:changed', {
            reason: 'calendar_promoted',
            taskId: task.id,
            eventId: updatedEvent.id,
          });
          sse.broadcast('calendar:updated', {
            reason: 'event_promoted',
            eventId: updatedEvent.id,
            taskId: task.id,
            event: updatedEvent,
          });

          sendJson(res, 201, { ok: true, event: updatedEvent, task });
          return;
        }
      }

      // ---- Config ----
      if (method === 'PATCH' && pathname === '/api/config') {
        const body = await readJsonBody(req);
        const storePatch = {};
        if (body.autoRunOnInProgress !== undefined) {
          storePatch.autoRunOnInProgress = body.autoRunOnInProgress;
        }
        if (body.autoCommitOnReady !== undefined) {
          storePatch.autoCommitOnReady = body.autoCommitOnReady;
        }
        if (body.maxConcurrentRuns !== undefined) {
          storePatch.maxConcurrentRuns = body.maxConcurrentRuns;
        } else if (body.maxConcurrency !== undefined) {
          storePatch.maxConcurrentRuns = body.maxConcurrency;
        }
        if (body.defaultEngine !== undefined) {
          storePatch.defaultEngine = body.defaultEngine;
        }
        if (body.defaultMode !== undefined) {
          storePatch.defaultMode = body.defaultMode;
        }
        if (body.theme !== undefined) {
          storePatch.theme = body.theme;
        }
        if (body.boardViewMode !== undefined) {
          storePatch.boardViewMode = body.boardViewMode;
        }
        if (body.autoArchiveDays !== undefined) {
          storePatch.autoArchiveDays = body.autoArchiveDays;
        }
        if (body.autoExpireDays !== undefined) {
          storePatch.autoExpireDays = body.autoExpireDays;
        }

        if (Object.keys(storePatch).length > 0) {
          store.updateConfig(storePatch);
        }

        const config = getMergedConfig();
        sse.broadcast('state:changed', { reason: 'config_updated' });
        sendJson(res, 200, { ok: true, config });
        return;
      }

      // ---- Fallback 404 for unknown API routes ----
      sendJson(res, 404, {
        error: 'NOT_FOUND',
        message: `Endpoint não encontrado: ${method} ${pathname}`,
      });
    } catch (err) {
      sendError(res, err);
    }
  }

  const server = createHttpServer((req, res) => {
    handleRequest(req, res).catch((err) => sendError(res, err));
  });

  // Without a token (tests, embedding) nobody can report agent events.
  const agentToken = Buffer.from(String(options.agentToken || randomBytes(32).toString('hex')));
  function isAgentToken(value) {
    const given = Buffer.from(String(value || ''));
    return given.length === agentToken.length && timingSafeEqual(given, agentToken);
  }

  function start() {
    if (started) {
      return Promise.resolve({
        port: boundPort,
        host: ALLOWED_HOST,
        url: `http://${ALLOWED_HOST}:${boundPort}`,
      });
    }
    return new Promise((resolveStart, rejectStart) => {
      const onError = (err) => {
        server.off('listening', onListening);
        rejectStart(err);
      };
      const onListening = () => {
        server.off('error', onError);
        started = true;
        const addr = server.address();
        boundPort = typeof addr === 'object' && addr ? addr.port : requestedPort;

        attachWatcher(workspaceManager.getActiveContext().store);
        // Projects reopened from the last run are tracked again, not only the selected one.
        for (const ctx of workspaceManager.openContexts()) getTracker(ctx);

        resolveStart({
          port: boundPort,
          host: ALLOWED_HOST,
          url: `http://${ALLOWED_HOST}:${boundPort}`,
        });
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(requestedPort, ALLOWED_HOST);
    });
  }

  function stop() {
    const trackersStopped = Promise.all([...trackers.values()].map((t) => t.stop()));
    return new Promise((resolveStop) => {
      watcherActive = false;
      if (watcher) {
        try {
          watcher.close();
        } catch {
          // ignore
        }
        watcher = null;
      }
      workspaceManager.stopAll('Servidor encerrado');
      sse.closeAll();

      if (!started && !server.listening) {
        trackersStopped.then(() => resolveStop());
        return;
      }
      started = false;
      server.close(() => trackersStopped.then(() => resolveStop()));
    });
  }

  return {
    server,
    start,
    stop,
    get port() {
      return boundPort;
    },
    get url() {
      return `http://${ALLOWED_HOST}:${boundPort}`;
    },
    get store() {
      return workspaceManager.getActiveContext().store;
    },
    get runner() {
      return workspaceManager.getActiveContext().runner;
    },
    calendar,
    engines: engineRegistry,
    workspaceManager,
    sse,
  };
}

// Allow direct execution: `node hub/server.mjs [--port 7331] [--root <path>] [--workspaces-dir <path>]`
const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  let port;
  let rootDir;
  let workspacesDir;
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) port = Number(argv[++i]);
    else if (argv[i] === '--root' && argv[i + 1]) rootDir = resolve(argv[++i]);
    else if (argv[i] === '--workspaces-dir' && argv[i + 1]) workspacesDir = resolve(argv[++i]);
  }
  const hub = createServer({ rootDir, workspacesDir, port, agentToken: loadAgentToken(), runsDir: join(homedir(), '.harness-hub', 'runs') });
  const info = await hub.start();
  console.log(`Harness Hub rodando em ${info.url} (root: ${resolve(rootDir || resolve(__dirname, '..'))})`);

  const shutdown = async () => {
    await hub.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
