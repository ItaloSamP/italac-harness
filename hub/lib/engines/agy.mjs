// Antigravity (Gemini) CLI adapter (`agy`).
// Slice 1: read-only detect (`--version`), listModels (`models`), and quota (`usage --json`).
// Enforces D7: hides Claude / 3p models and 3p quota groups.

import {
  isValidModelId,
  resolveBinary,
  runExecFile,
  sanitizeReason,
  sanitizeVersion,
  stripAnsiAndControl,
} from './probe.mjs';

const AUTH_ERROR_RE =
  /not\s+logged\s+in|not\s+authenticated|unauthenticated|sign(?:ed)?[\s_-]*out|please\s+login|login\s+required|auth(?:entication)?\s+(?:required|failed|expired)|token\s+expired|unauthorized|\b401\b/i;

const OFFLINE_ERROR_RE =
  /enotfound|econnrefused|econnreset|etimedout|enetunreach|offline|network\s+(?:error|unavailable|unreachable)|failed\s+to\s+fetch|dial\s+tcp|no\s+such\s+host|getaddrinfo|connection\s+(?:refused|reset|timed\s*out)/i;

const RECOMMENDED_MODEL_IDS = new Set([
  'gemini-4-neon-medium',
  'gemini-helium-medium',
  'gemini-2.5-pro',
]);

function classifyAgyFailure(result, fallbackMessage) {
  const combined = `${result?.stderr || ''}\n${result?.stdout || ''}\n${result?.errorMessage || ''}`;
  if (AUTH_ERROR_RE.test(combined)) {
    return {
      code: 'signed_out',
      message: 'Sessão do Antigravity expirada ou usuário não autenticado. Faça login no terminal.',
    };
  }
  if (result?.timedOut || OFFLINE_ERROR_RE.test(combined)) {
    return {
      code: 'offline',
      message: 'Sem conexão com o Antigravity (offline ou tempo esgotado).',
    };
  }
  return {
    code: 'probe_error',
    message: sanitizeReason(result?.stderr || result?.stdout || result?.errorMessage) || fallbackMessage,
  };
}

/**
 * Parses `agy models` stdout into validated model entries, dropping `claude-*` per D7
 * and ignoring progress lines such as `Fetching available models...`.
 *
 * @param {string} output
 * @returns {Array<{ id: string, label: string, provider: string, recommended: boolean }>}
 */
export function parseAgyModels(output) {
  const cleaned = stripAnsiAndControl(output);
  const lines = cleaned.split(/\r?\n/);
  const seen = new Set();
  const models = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^fetching\b/i.test(line)) continue;

    let id = '';
    let label = '';
    const tabIdx = line.indexOf('\t');
    if (tabIdx > 0) {
      id = line.slice(0, tabIdx).trim();
      label = line.slice(tabIdx + 1).trim();
    } else {
      const m = /^([a-z0-9][a-z0-9.-]*-[a-z0-9.-]*)(?:\s+(.+))?$/.exec(line);
      if (!m) continue;
      id = m[1].trim();
      label = (m[2] || '').trim();
    }

    if (!isValidModelId(id)) continue;
    // D7: Claude models offered by agy are hidden.
    if (/^claude-/i.test(id) || /\bclaude\b/i.test(label)) continue;
    if (seen.has(id)) continue;
    seen.add(id);

    const safeLabel = sanitizeVersion(label) || id;
    models.push({
      id,
      label: safeLabel,
      provider: 'Google',
      recommended: RECOMMENDED_MODEL_IDS.has(id),
    });
  }

  return models;
}

/**
 * Parses `agy usage --json` stdout into normalized quota buckets, dropping `3p-*`
 * buckets and the `"Claude and GPT models"` group per D7.
 *
 * @param {string} output
 * @returns {{ quota: Array<{ id: string | null, group: string, window: string, remaining: number, resetsAt: string | null }> | null, error: { code: string, message: string } | null }}
 */
export function parseAgyUsage(output) {
  const cleaned = stripAnsiAndControl(output).trim();
  if (!cleaned) {
    return {
      quota: null,
      error: { code: 'parse_error', message: 'Resposta vazia ao consultar cota do Antigravity.' },
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      quota: null,
      error: { code: 'parse_error', message: 'JSON inválido na saída de cota do Antigravity.' },
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      quota: null,
      error: { code: 'parse_error', message: 'Formato inesperado na resposta de cota do Antigravity.' },
    };
  }

  if (typeof parsed.status === 'string' && parsed.status.toUpperCase() !== 'SUCCESS') {
    const errText = parsed.error || parsed.message || parsed.response || parsed.status;
    return {
      quota: null,
      error: classifyAgyFailure({ stderr: String(errText) }, 'Antigravity retornou erro ao consultar cota.'),
    };
  }

  const groups =
    parsed.command?.data?.groups ??
    parsed.data?.groups ??
    parsed.groups;

  if (!Array.isArray(groups)) {
    return {
      quota: null,
      error: { code: 'parse_error', message: 'Grupos de cota ausentes na saída do Antigravity.' },
    };
  }

  const items = [];
  for (const group of groups) {
    if (!group || typeof group !== 'object') continue;
    const groupName = sanitizeVersion(group.name) || 'Gemini Models';
    // D7: hide "Claude and GPT models" / any 3p Claude group
    if (/claude/i.test(groupName)) continue;

    const buckets = Array.isArray(group.buckets) ? group.buckets : [];
    for (const bucket of buckets) {
      if (!bucket || typeof bucket !== 'object') continue;
      const bucketId = typeof bucket.id === 'string' ? sanitizeVersion(bucket.id) : null;
      // D7: drop 3p-* buckets
      if (bucketId && /^3p-/i.test(bucketId)) continue;

      if (typeof bucket.remaining_fraction !== 'number' || !Number.isFinite(bucket.remaining_fraction)) {
        continue;
      }
      const clampedRemaining = Math.min(1, Math.max(0, bucket.remaining_fraction));
      const windowName = sanitizeVersion(bucket.window) || 'unknown';
      const rawReset = typeof bucket.reset_time === 'string' ? bucket.reset_time.trim() : '';
      const resetsAt = rawReset ? sanitizeVersion(rawReset) : null;

      items.push({
        id: bucketId,
        group: groupName,
        window: windowName,
        remaining: clampedRemaining,
        resetsAt,
      });
    }
  }

  return { quota: items, error: null };
}

async function ensureResolved(ctx) {
  if (ctx?.resolved) return ctx.resolved;
  return resolveBinary('agy', ctx);
}

export const agyEngine = Object.freeze({
  id: 'antigravity',
  module: 'agy',
  label: 'Gemini (Antigravity)',
  provider: 'Google',
  binary: 'agy',
  receivesData: 'Google',
  capabilities: Object.freeze({
    stream: true,
    resume: true,
    quota: true,
    models: true,
    terminal: true,
    writes: true,
  }),

  async detect(ctx = {}) {
    const resolved = await ensureResolved(ctx);
    if (!resolved.found) {
      return {
        state: 'missing',
        version: null,
        reason: sanitizeReason(resolved.reason) || 'CLI "agy" não encontrada no PATH.',
      };
    }
    if (resolved.kind === 'broken-shim' || !resolved.binary) {
      return {
        state: 'broken',
        version: null,
        reason: sanitizeReason(resolved.reason) || 'Instalação da CLI "agy" está quebrada.',
      };
    }

    const res = await runExecFile(resolved.binary, [...resolved.prefixArgs, '--version'], {
      execFileImpl: ctx.execFileImpl,
      baseEnv: ctx.baseEnv,
      rootDir: ctx.rootDir,
      timeoutMs: ctx.timeoutMs ?? 5_000,
    });

    if (res.ok) {
      return {
        state: 'ready',
        version: sanitizeVersion(res.stdout || res.stderr),
        reason: null,
      };
    }

    const failure = classifyAgyFailure(res, 'Falha ao consultar versão da CLI "agy".');
    if (failure.code === 'signed_out') {
      return { state: 'signed_out', version: null, reason: failure.message };
    }
    return { state: 'broken', version: null, reason: failure.message };
  },

  async listModels(ctx = {}) {
    const resolved = await ensureResolved(ctx);
    if (!resolved.found || resolved.kind === 'broken-shim' || !resolved.binary) {
      ctx.onError?.({
        code: resolved.found ? 'broken' : 'missing',
        message: sanitizeReason(resolved.reason) || 'CLI "agy" indisponível para listar modelos.',
      });
      return null;
    }

    const res = await runExecFile(resolved.binary, [...resolved.prefixArgs, 'models'], {
      execFileImpl: ctx.execFileImpl,
      baseEnv: ctx.baseEnv,
      rootDir: ctx.rootDir,
      timeoutMs: ctx.timeoutMs ?? 8_000,
    });

    if (!res.ok) {
      ctx.onError?.(classifyAgyFailure(res, 'Falha ao listar modelos do Antigravity.'));
      return null;
    }

    const models = parseAgyModels(res.stdout);
    const nonStatusLines = stripAnsiAndControl(res.stdout)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^fetching\b/i.test(l));

    if (models.length === 0 && nonStatusLines.length > 0) {
      // Check if stdout actually contained a login/network message despite exit 0
      const classified = classifyAgyFailure(res, 'Não foi possível interpretar a lista de modelos do Antigravity.');
      if (classified.code === 'signed_out' || classified.code === 'offline') {
        ctx.onError?.(classified);
      } else if (!nonStatusLines.every((l) => /^claude-/i.test(l))) {
        ctx.onError?.({
          code: 'parse_error',
          message: 'Não foi possível interpretar a lista de modelos do Antigravity.',
        });
      } else {
        return [];
      }
      return null;
    }

    return models;
  },

  async quota(ctx = {}) {
    const resolved = await ensureResolved(ctx);
    if (!resolved.found || resolved.kind === 'broken-shim' || !resolved.binary) {
      ctx.onError?.({
        code: resolved.found ? 'broken' : 'missing',
        message: sanitizeReason(resolved.reason) || 'CLI "agy" indisponível para consultar cota.',
      });
      return null;
    }

    const res = await runExecFile(resolved.binary, [...resolved.prefixArgs, 'usage', '--json'], {
      execFileImpl: ctx.execFileImpl,
      baseEnv: ctx.baseEnv,
      rootDir: ctx.rootDir,
      timeoutMs: ctx.timeoutMs ?? 8_000,
    });

    if (!res.ok) {
      ctx.onError?.(classifyAgyFailure(res, 'Falha ao consultar cota do Antigravity.'));
      return null;
    }

    const parsed = parseAgyUsage(res.stdout);
    if (parsed.error) {
      ctx.onError?.(parsed.error);
      return null;
    }

    return parsed.quota;
  },
});
