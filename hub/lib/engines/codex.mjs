// OpenAI Codex CLI adapter (`codex`).
// Slice 1: read-only detect with safe Windows npm shim handling (never cmd.exe /c).
// Reports `broken` when the native `codex.exe` binary or shim target is missing.

import {
  resolveBinary,
  runExecFile,
  sanitizeReason,
  sanitizeVersion,
} from './probe.mjs';

const AUTH_ERROR_RE =
  /not\s+logged\s+in|not\s+authenticated|unauthenticated|sign(?:ed)?[\s_-]*out|please\s+login|login\s+required|unauthorized|\b401\b/i;

const MISSING_NATIVE_BIN_RE = /codex\.exe[\s\S]*enoent|enoent[\s\S]*codex\.exe|vendor[\\/].*codex/i;

export const codexEngine = Object.freeze({
  id: 'codex',
  module: 'codex',
  label: 'Codex',
  provider: 'OpenAI',
  binary: 'codex',
  receivesData: 'OpenAI',
  capabilities: Object.freeze({
    stream: false,
    resume: false,
    quota: false,
    models: false,
    terminal: false,
    writes: true,
  }),

  async detect(ctx = {}) {
    const resolved = ctx.resolved || (await resolveBinary('codex', ctx));
    if (!resolved.found) {
      return {
        state: 'missing',
        version: null,
        reason: sanitizeReason(resolved.reason) || 'CLI "codex" não encontrada no PATH.',
      };
    }
    if (resolved.kind === 'broken-shim' || !resolved.binary) {
      return {
        state: 'broken',
        version: null,
        reason: sanitizeReason(resolved.reason) || 'Shim da CLI "codex" está quebrado ou incompleto.',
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

    const combined = `${res.stderr}\n${res.stdout}\n${res.errorMessage || ''}`;
    if (MISSING_NATIVE_BIN_RE.test(combined) || res.code === 'ENOENT') {
      return {
        state: 'broken',
        version: null,
        reason: sanitizeReason('Binário nativo do Codex ausente (codex.exe ENOENT). Reinstale a CLI do Codex.'),
      };
    }

    if (AUTH_ERROR_RE.test(combined)) {
      return {
        state: 'signed_out',
        version: null,
        reason: 'Sessão do Codex não autenticada. Faça login no terminal.',
      };
    }

    return {
      state: 'broken',
      version: null,
      reason: sanitizeReason(res.stderr || res.stdout || res.errorMessage) || 'Falha ao executar a CLI "codex".',
    };
  },

  async listModels() {
    return null;
  },

  async quota() {
    return null;
  },
});
