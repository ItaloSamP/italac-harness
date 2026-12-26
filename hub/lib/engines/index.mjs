// Multi-AI Engine Registry, argument safety guard, fail-closed approval check,
// TTL caching, single-flight coalescing, and per-engine refresh rate limiting.

import { agyEngine } from './agy.mjs';
import { claudeEngine } from './claude.mjs';
import { codexEngine } from './codex.mjs';
import { cursorEngine } from './cursor.mjs';
import { mockEngine } from './mock.mjs';
import { resolveBinary } from './probe.mjs';

export const ENGINE_IDS = Object.freeze([
  'mock',
  'claude',
  'codex',
  'cursor',
  'antigravity',
]);

const ADAPTERS = Object.freeze([
  mockEngine,
  claudeEngine,
  codexEngine,
  cursorEngine,
  agyEngine,
]);

const ADAPTER_MAP = new Map(ADAPTERS.map((a) => [a.id, a]));

export const DETECT_TTL_MS = 10 * 60 * 1000;
export const MODELS_TTL_MS = 10 * 60 * 1000;
export const QUOTA_TTL_MS = 5 * 60 * 1000;
export const ERROR_TTL_MS = 30 * 1000;
export const REFRESH_COOLDOWN_MS = 10 * 1000;

const FORBIDDEN_ARG_PATTERNS = Object.freeze([
  /^--(?:allow-)?dangerously-/i,
  /^(?:--?(?:[a-z0-9_-]+=)?)?(?:bypasspermissions|danger-full-access)$/i,
  /^-s=?danger-full-access$/i,
  /^--?(?:force|yolo|full-auto)(?:=|$)/i,
  /^-[a-z]*[fy][a-z]*(?:=|$)/,
  /^--(?:approval-)?mode=yolo$/i,
  /^--no-sandbox$/i,
  /^--sandbox=(?:false|none|off)$/i,
  /^(?:--ask-for-approval|-a)=never$/i,
  /^(?:sandbox_mode=["']?danger-full-access["']?|approval_policy=["']?never["']?)$/i,
]);

const FORBIDDEN_ARG_PAIRS = Object.freeze([
  { flag: /^--(?:approval-)?mode$/i, value: /^yolo$/i },
  { flag: /^(?:--ask-for-approval|-a)$/i, value: /^never$/i },
  { flag: /^--sandbox$/i, value: /^(?:false|none|off)$/i },
]);

function makeEngineError(code, message, statusCode = 400, details = undefined) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  if (details !== undefined) err.details = details;
  return err;
}

/**
 * Single shared guard rejecting permission-skipping or unsafe CLI flags.
 * Throws `FORBIDDEN_ENGINE_ARG` (400) if any argument matches a forbidden pattern.
 *
 * @param {string[]} args
 * @returns {string[]}
 */
export function assertSafeArgs(args) {
  if (!Array.isArray(args)) {
    throw makeEngineError('INVALID_ARGS', 'Os argumentos da engine devem ser um array.', 400);
  }
  for (let i = 0; i < args.length; i += 1) {
    const rawArg = args[i];
    if (typeof rawArg !== 'string') {
      throw makeEngineError('INVALID_ARGS', 'Todos os argumentos da engine devem ser strings.', 400);
    }
    const arg = rawArg.trim();
    for (const pattern of FORBIDDEN_ARG_PATTERNS) {
      if (pattern.test(arg)) {
        throw makeEngineError(
          'FORBIDDEN_ENGINE_ARG',
          `Argumento proibido recusado por política de segurança: "${arg}".`,
          400,
          { arg },
        );
      }
    }
    if (i + 1 < args.length && typeof args[i + 1] === 'string') {
      const nextArg = args[i + 1].trim();
      for (const pair of FORBIDDEN_ARG_PAIRS) {
        if (pair.flag.test(arg) && pair.value.test(nextArg)) {
          const combined = `${arg} ${nextArg}`;
          throw makeEngineError(
            'FORBIDDEN_ENGINE_ARG',
            `Argumento proibido recusado por política de segurança: "${combined}".`,
            400,
            { arg: combined },
          );
        }
      }
    }
  }
  return args;
}

/**
 * Fail-closed engine approval check (D6).
 * By default allows ONLY `'mock'`. Every real AI engine is rejected with 403 `ENGINE_NOT_APPROVED`.
 *
 * @param {{
 *   engine: string,
 *   task?: object | null,
 *   mode?: string | null,
 *   isEngineApproved?: ((engine: string, ctx?: object) => boolean) | null,
 * }} params
 */
export function checkEngineApproval(params = {}) {
  const { engine, task = null, mode = null, isEngineApproved = null } = params || {};

  if (typeof engine !== 'string' || !ENGINE_IDS.includes(engine)) {
    throw makeEngineError(
      'INVALID_ENGINE',
      `Engine inválida: "${String(engine)}". Use: ${ENGINE_IDS.join(', ')}.`,
      400,
    );
  }

  const approveCheck =
    typeof isEngineApproved === 'function'
      ? isEngineApproved
      : (eng) => eng === 'mock';

  if (!approveCheck(engine, { task, mode })) {
    throw makeEngineError(
      'ENGINE_NOT_APPROVED',
      `Engine "${engine}" bloqueada: execuções com IA real exigem aprovação explícita do usuário. Use "mock" para simular.`,
      403,
      { engine },
    );
  }
}

/**
 * Computes quota severity across all returned windows:
 * - `null` when no quota data exists
 * - `'critical'` when min remaining < 0.05
 * - `'low'` when 0.05 <= min remaining < 0.15
 * - `'ok'` when min remaining >= 0.15
 *
 * @param {Array<{ remaining: number }> | null} quota
 * @returns {'ok' | 'low' | 'critical' | null}
 */
export function computeQuotaLevel(quota) {
  if (!Array.isArray(quota) || quota.length === 0) return null;
  const values = quota
    .map((item) => item?.remaining)
    .filter((n) => typeof n === 'number' && Number.isFinite(n));
  if (values.length === 0) return null;

  const minRemaining = Math.min(...values);
  if (minRemaining < 0.05) return 'critical';
  if (minRemaining < 0.15) return 'low';
  return 'ok';
}

/**
 * Creates a Multi-AI engine registry with TTL caching, single-flight Promise coalescing,
 * per-engine 10s manual refresh cooldown, and skipCliCheck mode.
 *
 * @param {{
 *   rootDir?: string | (() => string),
 *   skipCliCheck?: boolean,
 *   execFileImpl?: Function,
 *   now?: () => number,
 *   platform?: string,
 *   isEngineApproved?: ((engine: string, ctx?: object) => boolean) | null,
 * }} [options]
 */
export function createEngineRegistry(options = {}) {
  const {
    rootDir = null,
    skipCliCheck = false,
    execFileImpl,
    now = () => Date.now(),
    platform,
    isEngineApproved = null,
  } = options || {};

  const approveCheck =
    typeof isEngineApproved === 'function'
      ? isEngineApproved
      : (eng) => eng === 'mock';

  function currentRootDir() {
    return typeof rootDir === 'function' ? rootDir() : rootDir;
  }

  /** @type {Map<string, { detect?: any, models?: any, quota?: any, lastRefreshAt: number | null }>} */
  const cache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const inFlight = new Map();

  function getBucket(id) {
    let bucket = cache.get(id);
    if (!bucket) {
      bucket = { detect: null, models: null, quota: null, lastRefreshAt: null };
      cache.set(id, bucket);
    }
    return bucket;
  }

  function isFresh(entry) {
    return Boolean(entry && now() < entry.expiresAt);
  }

  function isDetectFresh(entry) {
    return Boolean(entry && now() < entry.expiresAt && entry.rootDir === currentRootDir());
  }

  function singleFlight(key, fn) {
    const existing = inFlight.get(key);
    if (existing) return existing;
    const promise = Promise.resolve()
      .then(fn)
      .finally(() => {
        if (inFlight.get(key) === promise) {
          inFlight.delete(key);
        }
      });
    inFlight.set(key, promise);
    return promise;
  }

  function assertKnownEngine(id) {
    if (typeof id !== 'string' || !ADAPTER_MAP.has(id)) {
      throw makeEngineError(
        'INVALID_ENGINE',
        `Engine inválida: "${String(id)}". Use: ${ENGINE_IDS.join(', ')}.`,
        400,
      );
    }
    return ADAPTER_MAP.get(id);
  }

  function buildProbeContext(resolved) {
    return {
      rootDir: currentRootDir(),
      execFileImpl,
      platform,
      ...(resolved ? { resolved } : {}),
    };
  }

  async function probeDetect(adapter) {
    const bucket = getBucket(adapter.id);
    if (isDetectFresh(bucket.detect)) return bucket.detect;

    const targetRoot = currentRootDir();
    return singleFlight(`${adapter.id}:detect:${targetRoot ?? ''}`, async () => {
      if (isDetectFresh(bucket.detect)) return bucket.detect;
      const baseCtx = buildProbeContext(null);
      const resolved = adapter.binary ? await resolveBinary(adapter.binary, baseCtx) : null;
      const value = await adapter.detect({ ...baseCtx, resolved });
      const ts = now();
      const ttl =
        value.state === 'broken' || value.state === 'signed_out'
          ? ERROR_TTL_MS
          : DETECT_TTL_MS;
      const entry = {
        value,
        resolved,
        rootDir: baseCtx.rootDir,
        checkedAt: new Date(ts).toISOString(),
        expiresAt: ts + ttl,
      };
      if (currentRootDir() === baseCtx.rootDir) {
        const prevPath = bucket.detect?.resolved?.resolvedPath ?? null;
        const nextPath = resolved?.resolvedPath ?? null;
        if (bucket.detect && prevPath !== nextPath) {
          bucket.models = null;
          bucket.quota = null;
        }
        bucket.detect = entry;
      }
      return entry;
    });
  }

  async function probeModels(adapter, resolved) {
    if (!adapter.capabilities?.models || typeof adapter.listModels !== 'function') {
      return { value: null, error: null };
    }
    const bucket = getBucket(adapter.id);
    if (isFresh(bucket.models)) return bucket.models;

    return singleFlight(`${adapter.id}:models`, async () => {
      if (isFresh(bucket.models)) return bucket.models;
      let capturedError = null;
      const ctx = {
        ...buildProbeContext(resolved),
        onError: (err) => {
          capturedError = err;
        },
      };
      const value = await adapter.listModels(ctx);
      const ts = now();
      const entry = {
        value,
        error: capturedError,
        checkedAt: new Date(ts).toISOString(),
        expiresAt: ts + (capturedError ? ERROR_TTL_MS : MODELS_TTL_MS),
      };
      bucket.models = entry;
      return entry;
    });
  }

  async function probeQuota(adapter, resolved) {
    if (!adapter.capabilities?.quota || typeof adapter.quota !== 'function') {
      return { value: null, error: null };
    }
    const bucket = getBucket(adapter.id);
    if (isFresh(bucket.quota)) return bucket.quota;

    return singleFlight(`${adapter.id}:quota`, async () => {
      if (isFresh(bucket.quota)) return bucket.quota;
      let capturedError = null;
      const ctx = {
        ...buildProbeContext(resolved),
        onError: (err) => {
          capturedError = err;
        },
      };
      const value = await adapter.quota(ctx);
      const ts = now();
      const entry = {
        value,
        error: capturedError,
        checkedAt: new Date(ts).toISOString(),
        expiresAt: ts + (capturedError ? ERROR_TTL_MS : QUOTA_TTL_MS),
      };
      bucket.quota = entry;
      return entry;
    });
  }

  function buildSnapshot(adapter, { state, version, reason, models, modelsError, quota, quotaError, checkedAt }) {
    return {
      id: adapter.id,
      module: adapter.module || adapter.id,
      label: adapter.label,
      provider: adapter.provider,
      binary: adapter.binary ?? null,
      receivesData: adapter.receivesData || adapter.provider,
      capabilities: { ...adapter.capabilities },
      state,
      version: version ?? null,
      reason: reason ?? null,
      models: models ?? null,
      modelsError: modelsError ?? null,
      quota: quota ?? null,
      quotaError: quotaError ?? null,
      quotaLevel: computeQuotaLevel(quota),
      approved: Boolean(approveCheck(adapter.id)),
      canary: null,
      checkedAt,
    };
  }

  async function getEngine(id) {
    const adapter = assertKnownEngine(id);

    if (adapter.id === 'mock') {
      const det = await adapter.detect();
      return buildSnapshot(adapter, {
        state: det.state,
        version: det.version,
        reason: det.reason,
        models: null,
        modelsError: null,
        quota: null,
        quotaError: null,
        checkedAt: new Date(now()).toISOString(),
      });
    }

    if (skipCliCheck) {
      return buildSnapshot(adapter, {
        state: 'unknown',
        version: null,
        reason: 'Verificação de CLI desativada (skipCliCheck).',
        models: null,
        modelsError: null,
        quota: null,
        quotaError: null,
        checkedAt: new Date(now()).toISOString(),
      });
    }

    const detectEntry = await probeDetect(adapter);
    const det = detectEntry.value;

    let modelsEntry = { value: null, error: null };
    let quotaEntry = { value: null, error: null };

    if (det.state === 'ready') {
      [modelsEntry, quotaEntry] = await Promise.all([
        probeModels(adapter, detectEntry.resolved),
        probeQuota(adapter, detectEntry.resolved),
      ]);
    }

    let state = det.state;
    let reason = det.reason;

    if (state === 'ready') {
      const signedOutErr =
        modelsEntry.error?.code === 'signed_out'
          ? modelsEntry.error
          : quotaEntry.error?.code === 'signed_out'
            ? quotaEntry.error
            : null;
      if (signedOutErr) {
        state = 'signed_out';
        reason = signedOutErr.message;
      } else if (!reason) {
        const subErr = modelsEntry.error || quotaEntry.error;
        if (subErr?.message) reason = subErr.message;
      }
    }

    return buildSnapshot(adapter, {
      state,
      version: det.version,
      reason,
      models: modelsEntry.value,
      modelsError: modelsEntry.error,
      quota: quotaEntry.value,
      quotaError: quotaEntry.error,
      checkedAt: detectEntry.checkedAt,
    });
  }

  async function listEngines() {
    return Promise.all(ADAPTERS.map((adapter) => getEngine(adapter.id)));
  }

  async function refresh(id) {
    assertKnownEngine(id);
    const bucket = getBucket(id);
    const ts = now();
    if (bucket.lastRefreshAt !== null) {
      const elapsed = ts - bucket.lastRefreshAt;
      if (elapsed < REFRESH_COOLDOWN_MS) {
        const retryAfterMs = Math.max(1, REFRESH_COOLDOWN_MS - elapsed);
        throw makeEngineError(
          'RATE_LIMITED',
          `Aguarde ${Math.ceil(retryAfterMs / 1000)}s antes de atualizar "${id}" novamente.`,
          429,
          { engine: id, retryAfterMs },
        );
      }
    }
    bucket.lastRefreshAt = ts;
    bucket.detect = null;
    bucket.models = null;
    bucket.quota = null;
    return getEngine(id);
  }

  return {
    listEngines,
    getEngine,
    refresh,
    getAdapter: (id) => ADAPTER_MAP.get(id) || null,
    isApproved: (id, ctx) => Boolean(approveCheck(id, ctx)),
  };
}
