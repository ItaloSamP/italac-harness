// Claude Code CLI adapter (`claude`).
// Slice 1: read-only detect via `--version`. listModels and quota return null.

import {
  resolveBinary,
  runExecFile,
  sanitizeReason,
  sanitizeVersion,
} from './probe.mjs';

const AUTH_ERROR_RE =
  /not\s+logged\s+in|not\s+authenticated|unauthenticated|sign(?:ed)?[\s_-]*out|please\s+login|login\s+required|unauthorized|\b401\b/i;

export const claudeEngine = Object.freeze({
  id: 'claude',
  module: 'claude',
  label: 'Claude Code',
  provider: 'Anthropic',
  binary: 'claude',
  receivesData: 'Anthropic',
  capabilities: Object.freeze({
    stream: true,
    resume: true,
    quota: false,
    models: false,
    terminal: true,
    writes: true,
  }),

  async detect(ctx = {}) {
    const resolved = ctx.resolved || (await resolveBinary('claude', ctx));
    if (!resolved.found) {
      return {
        state: 'missing',
        version: null,
        reason: sanitizeReason(resolved.reason) || 'CLI "claude" não encontrada no PATH.',
      };
    }
    if (resolved.kind === 'broken-shim' || !resolved.binary) {
      return {
        state: 'broken',
        version: null,
        reason: sanitizeReason(resolved.reason) || 'Instalação da CLI "claude" está quebrada.',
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
        reason: 'Sessão do Claude Code não autenticada. Faça login no terminal.',
      };
    }

    return {
      state: 'broken',
      version: null,
      reason: sanitizeReason(res.stderr || res.stdout || res.errorMessage) || 'Falha ao consultar versão da CLI "claude".',
    };
  },

  async listModels() {
    return null;
  },

  async quota() {
    return null;
  },
});
