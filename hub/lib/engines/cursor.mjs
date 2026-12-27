// Cursor CLI adapter (`agent`).
// Slice 1: read-only detect (`missing` if absent). listModels and quota return null.

import {
  resolveBinary,
  runExecFile,
  sanitizeReason,
  sanitizeVersion,
} from './probe.mjs';

const AUTH_ERROR_RE =
  /not\s+logged\s+in|not\s+authenticated|unauthenticated|sign(?:ed)?[\s_-]*out|please\s+login|login\s+required|unauthorized|\b401\b/i;

export const cursorEngine = Object.freeze({
  id: 'cursor',
  module: 'cursor',
  label: 'Cursor',
  provider: 'Cursor',
  binary: 'agent',
  receivesData: 'Cursor',
  capabilities: Object.freeze({
    stream: false,
    resume: false,
    quota: false,
    models: false,
    terminal: false,
    writes: false,
  }),

  async detect(ctx = {}) {
    const resolved = ctx.resolved || (await resolveBinary('agent', ctx));
    if (!resolved.found) {
      return {
        state: 'missing',
        version: null,
        reason: sanitizeReason(resolved.reason) || 'CLI do Cursor ("agent") não encontrada no PATH.',
      };
    }
    if (resolved.kind === 'broken-shim' || !resolved.binary) {
      return {
        state: 'broken',
        version: null,
        reason: sanitizeReason(resolved.reason) || 'Instalação da CLI do Cursor ("agent") está quebrada.',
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
    if (AUTH_ERROR_RE.test(combined)) {
      return {
        state: 'signed_out',
        version: null,
        reason: 'Sessão do Cursor não autenticada. Faça login no terminal.',
      };
    }

    return {
      state: 'broken',
      version: null,
      reason: sanitizeReason(res.stderr || res.stdout || res.errorMessage) || 'Falha ao consultar versão da CLI do Cursor.',
    };
  },

  async listModels() {
    return null;
  },

  async quota() {
    return null;
  },
});
