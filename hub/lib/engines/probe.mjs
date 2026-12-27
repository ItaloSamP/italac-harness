// Safe, read-only CLI probing primitives for Multi-AI engines.
// Enforces:
// - Minimal env allowlist (never passes raw process.env; always sets NoDefaultCurrentDirectoryInExePath=1)
// - Async execFile with shell: false, windowsHide: true, bounded timeout and 512 KB maxBuffer
// - Safe binary resolution via `where $PATH:<bin>` / `which <bin>` rejecting UNC, rootDir, and cwd binaries
// - Safe Windows npm .cmd / POSIX shim resolution to sibling JS entry inside node_modules (never cmd.exe /c)
// - ANSI/control-char stripping, secret redaction, truncation, and strict model ID validation.

import { execFile } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, posix, win32 } from 'node:path';
import { locatorArgs } from '../no-cwd-exec.mjs';
import { redactSecrets } from '../runner.mjs';

export const SAFE_ENV_KEYS = Object.freeze([
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'ComSpec',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'ProgramFiles',
  'USERNAME',
  'HOME',
  'LANG',
]);

const SAFE_ENV_CANONICAL = new Map(SAFE_ENV_KEYS.map((k) => [k.toLowerCase(), k]));

export const MAX_PROBE_BUFFER_BYTES = 512 * 1024;
export const DEFAULT_PROBE_TIMEOUT_MS = 8_000;
export const MAX_VERSION_LEN = 120;
export const MAX_REASON_LEN = 240;
export const MODEL_ID_RE = /^[a-z0-9.-]+$/;

const SAFE_BINARY_NAME_RE = /^[a-zA-Z0-9._-]+$/;
const ANSI_ESCAPE_RE = /\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\)|[@-Z\\-_])/g;
const CONTROL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
const MAX_SHIM_BYTES = 64 * 1024;

/**
 * Validates a model ID against strict lowercase alphanumeric/dot/hyphen rules.
 * @param {unknown} id
 * @returns {boolean}
 */
export function isValidModelId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 120 && MODEL_ID_RE.test(id);
}

/**
 * Strips ANSI escape sequences and non-printable ASCII control characters.
 * Preserves \t, \n, \r for multi-line parsing; callers that want single-line output collapse whitespace.
 * @param {unknown} input
 * @returns {string}
 */
export function stripAnsiAndControl(input) {
  return String(input ?? '')
    .replace(ANSI_ESCAPE_RE, '')
    .replace(CONTROL_CHARS_RE, '');
}

/**
 * Sanitizes a CLI version string: strips ANSI/control chars, keeps first non-empty line,
 * redacts secrets, and truncates to <= 120 chars.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function sanitizeVersion(raw) {
  const cleaned = stripAnsiAndControl(raw);
  const firstLine = cleaned
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .find(Boolean);
  if (!firstLine) return null;
  const redacted = redactSecrets(firstLine).trim();
  if (!redacted) return null;
  return redacted.slice(0, MAX_VERSION_LEN);
}

/**
 * Sanitizes a status/error reason: strips ANSI/control chars, collapses whitespace to a single line,
 * redacts secrets, and truncates to <= 240 chars.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function sanitizeReason(raw) {
  const cleaned = stripAnsiAndControl(raw).replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  const redacted = redactSecrets(cleaned).trim();
  if (!redacted) return null;
  return redacted.slice(0, MAX_REASON_LEN);
}

/**
 * Builds a minimal child-process environment from SAFE_ENV_KEYS only.
 * Never passes raw process.env; always sets NoDefaultCurrentDirectoryInExePath='1'.
 *
 * @param {Record<string, string>} [extraEnv]
 * @param {Record<string, string | undefined>} [baseEnv]
 * @returns {Record<string, string>}
 */
export function buildCleanEnv(extraEnv = {}, baseEnv = process.env) {
  const out = {};
  if (baseEnv && typeof baseEnv === 'object') {
    for (const [key, value] of Object.entries(baseEnv)) {
      if (typeof value !== 'string') continue;
      const canonical = SAFE_ENV_CANONICAL.get(key.toLowerCase());
      if (!canonical) continue;
      if (!(canonical in out) || key === canonical) {
        out[canonical] = value;
      }
    }
  }
  if (extraEnv && typeof extraEnv === 'object') {
    for (const [key, value] of Object.entries(extraEnv)) {
      if (typeof value === 'string') {
        out[key] = value;
      }
    }
  }
  out.NoDefaultCurrentDirectoryInExePath = '1';
  return out;
}

/**
 * Environment of an engine run: the clean one, and a PATH without relative folders or folders of the project.
 * `npm run` puts node_modules/.bin first on PATH, so a cloned project could bring its own `claude`, `git` or `where`.
 *
 * @param {{ rootDir?: string | null, baseEnv?: Record<string, string | undefined> }} [options]
 * @returns {Record<string, string>}
 */
export function buildEngineEnv({ rootDir = null, baseEnv = process.env } = {}) {
  const env = buildCleanEnv({}, baseEnv);
  if (env.PATH !== undefined) {
    env.PATH = env.PATH.split(delimiter)
      .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
      .filter((entry) => !isUnsafeBinaryPath(entry, { rootDir }))
      .join(delimiter);
  }
  return env;
}

function isUncPath(candidate) {
  return /^(?:\\\\|\/\/)/.test(candidate) || /^\\\\\?\\UNC\\/i.test(candidate);
}

function isAbsoluteForPlatform(candidate, platform) {
  if (platform === 'win32') {
    return win32.isAbsolute(candidate) && !isUncPath(candidate) && /^[a-zA-Z]:[\\/]/.test(candidate);
  }
  return posix.isAbsolute(candidate) && !isUncPath(candidate);
}

function normalizeForPlatform(p, platform) {
  const mod = platform === 'win32' ? win32 : posix;
  const resolved = mod.resolve(p);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPathInsideBase(baseDir, candidatePath, platform) {
  if (!baseDir || !candidatePath) return false;
  const mod = platform === 'win32' ? win32 : posix;
  const base = normalizeForPlatform(baseDir, platform);
  const target = normalizeForPlatform(candidatePath, platform);
  const baseWithSep = base.endsWith(mod.sep) ? base : base + mod.sep;
  return target === base || target.startsWith(baseWithSep);
}

function tryRealpath(targetPath, realpathSyncImpl) {
  try {
    return realpathSyncImpl(targetPath);
  } catch {
    return null;
  }
}

/**
 * Checks whether a candidate binary path is unsafe:
 * - empty or contains NUL bytes
 * - UNC network path (\\server\share, //server/share, \\?\UNC\...)
 * - non-absolute path
 * - inside rootDir or process.cwd() (checked both lexically and via realpath when on disk); a cwd that is
 *   the home folder or a drive root does not count, or every CLI installed there would be refused
 *
 * @param {string} candidate
 * @param {{
 *   rootDir?: string | null,
 *   cwd?: string,
 *   homeDir?: string,
 *   platform?: string,
 *   realpathSyncImpl?: typeof realpathSync,
 * }} [options]
 * @returns {boolean}
 */
export function isUnsafeBinaryPath(candidate, options = {}) {
  if (typeof candidate !== 'string') return true;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.includes('\0')) return true;
  if (isUncPath(trimmed)) return true;

  const platform = options.platform || process.platform;
  if (!isAbsoluteForPlatform(trimmed, platform)) return true;

  // native: also resolves Windows short names and substituted drives
  const realpathSyncImpl = options.realpathSyncImpl || realpathSync.native;
  const realCandidate = tryRealpath(trimmed, realpathSyncImpl);
  if (realCandidate && isUncPath(realCandidate)) return true;

  const forbiddenBases = [];
  if (typeof options.rootDir === 'string' && options.rootDir.trim()) {
    forbiddenBases.push(options.rootDir);
  }
  const cwd = typeof options.cwd === 'string' && options.cwd.trim() ? options.cwd : process.cwd();
  const same = (a, b) => normalizeForPlatform(a, platform) === normalizeForPlatform(b, platform);
  const driveRoot = (platform === 'win32' ? win32 : posix).parse(cwd).root;
  if (!same(cwd, options.homeDir || homedir()) && !same(cwd, driveRoot || cwd + '/..')) forbiddenBases.push(cwd);

  for (const base of forbiddenBases) {
    if (isPathInsideBase(base, trimmed, platform)) return true;
    const realBase = tryRealpath(base, realpathSyncImpl);
    if (realBase && isPathInsideBase(realBase, trimmed, platform)) return true;
    if (realCandidate && isPathInsideBase(base, realCandidate, platform)) return true;
    if (realBase && realCandidate && isPathInsideBase(realBase, realCandidate, platform)) return true;
  }

  return false;
}

/**
 * Safely inspects a Windows npm `.cmd` or sibling POSIX shim to locate its JS entry
 * strictly inside `<shimDir>/node_modules` without traversal, UNC paths, or `cmd.exe`.
 *
 * @param {string} shimPath
 * @param {{
 *   rootDir?: string | null,
 *   cwd?: string,
 *   platform?: string,
 *   readFileSyncImpl?: typeof readFileSync,
 *   existsSyncImpl?: typeof existsSync,
 *   realpathSyncImpl?: typeof realpathSync,
 *   statSyncImpl?: typeof statSync,
 * }} [options]
 * @returns {{ ok: true, scriptPath: string } | { ok: false, reason: string }}
 */
export function resolveWindowsNpmShim(shimPath, options = {}) {
  const platform = options.platform || process.platform;
  const pathMod = platform === 'win32' ? win32 : posix;
  const readFileSyncImpl = options.readFileSyncImpl || readFileSync;
  const existsSyncImpl = options.existsSyncImpl || existsSync;
  const realpathSyncImpl = options.realpathSyncImpl || realpathSync.native;
  const statSyncImpl = options.statSyncImpl || statSync;

  if (isUnsafeBinaryPath(shimPath, { ...options, platform })) {
    return { ok: false, reason: 'Shim em caminho não confiável foi rejeitado.' };
  }

  let content;
  try {
    const st = statSyncImpl(shimPath);
    if (!st.isFile() || st.size > MAX_SHIM_BYTES) {
      return { ok: false, reason: 'Arquivo shim inválido ou acima do tamanho permitido.' };
    }
    content = readFileSyncImpl(shimPath, 'utf8');
  } catch {
    return { ok: false, reason: 'Não foi possível ler o shim da CLI.' };
  }

  // Extract relative JS path anchored at %dp0% / %~dp0 (Windows .cmd) or $basedir (npm sh shim)
  const patterns = [
    /["'](?:%dp0%|%~dp0)[\\/]?(node_modules[\\/][^"'\r\n]+?\.(?:m?c?js))["']/i,
    /(?:%dp0%|%~dp0)[\\/]?(node_modules[\\/][^\s"'\r\n]+?\.(?:m?c?js))/i,
    /["']\$basedir\/(node_modules\/[^"'\r\n]+?\.(?:m?c?js))["']/i,
  ];

  let relJs = null;
  for (const re of patterns) {
    const match = re.exec(content);
    if (match && match[1]) {
      relJs = match[1].trim();
      break;
    }
  }

  if (!relJs) {
    return {
      ok: false,
      reason: 'Shim não aponta para uma entrada JS segura em node_modules.',
    };
  }

  if (relJs.includes('\0') || isUncPath(relJs) || /^[a-zA-Z]:/.test(relJs) || pathMod.isAbsolute(relJs)) {
    return { ok: false, reason: 'Caminho de entrada JS no shim é inválido.' };
  }

  const segments = relJs.split(/[\\/]+/);
  if (segments.length < 2 || segments[0].toLowerCase() !== 'node_modules') {
    return { ok: false, reason: 'Entrada JS do shim fora de node_modules foi rejeitada.' };
  }
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return { ok: false, reason: 'Tentativa de travessia de diretório no shim foi rejeitada.' };
    }
  }

  const shimDir = pathMod.dirname(shimPath);
  const nodeModulesDir = pathMod.resolve(shimDir, 'node_modules');
  const scriptPath = pathMod.resolve(shimDir, ...segments);

  if (!isPathInsideBase(nodeModulesDir, scriptPath, platform)) {
    return { ok: false, reason: 'Entrada JS do shim escapou de node_modules.' };
  }

  if (isUnsafeBinaryPath(scriptPath, { ...options, platform })) {
    return { ok: false, reason: 'Entrada JS do shim está em caminho não confiável.' };
  }

  if (!existsSyncImpl(scriptPath)) {
    return { ok: false, reason: 'Entrada JS referenciada pelo shim não existe no disco.' };
  }

  const realNodeModules = tryRealpath(nodeModulesDir, realpathSyncImpl);
  const realScript = tryRealpath(scriptPath, realpathSyncImpl);
  if (!realNodeModules || !realScript) {
    return { ok: false, reason: 'Não foi possível resolver o caminho real da entrada JS do shim.' };
  }
  if (isUncPath(realScript)) {
    return { ok: false, reason: 'Entrada JS do shim aponta para caminho UNC.' };
  }
  if (isUnsafeBinaryPath(realScript, { ...options, platform })) {
    return { ok: false, reason: 'Caminho real da entrada JS do shim está em caminho não confiável.' };
  }
  if (!isPathInsideBase(realNodeModules, realScript, platform)) {
    return { ok: false, reason: 'Link simbólico do shim escapou de node_modules.' };
  }

  try {
    const scriptStat = statSyncImpl(realScript);
    if (!scriptStat.isFile()) {
      return { ok: false, reason: 'Entrada JS referenciada pelo shim não é um arquivo regular.' };
    }
  } catch {
    return { ok: false, reason: 'Não foi possível verificar o arquivo JS referenciado pelo shim.' };
  }

  return { ok: true, scriptPath: realScript };
}

function normalizeExecResult(error, stdout, stderr) {
  const out = String(stdout ?? '');
  const err = String(stderr ?? '');
  if (!error) {
    return {
      ok: true,
      exitCode: 0,
      code: null,
      timedOut: false,
      stdout: out,
      stderr: err,
      errorMessage: null,
    };
  }
  const timedOut = Boolean(error.killed && error.signal) || error.code === 'ETIMEDOUT';
  const exitCode = typeof error.code === 'number' ? error.code : null;
  const code = typeof error.code === 'string' ? error.code : timedOut ? 'ETIMEDOUT' : null;
  return {
    ok: false,
    exitCode,
    code,
    timedOut,
    stdout: out,
    stderr: err,
    errorMessage: error.message || String(error),
  };
}

/**
 * Runs a single subprocess via async `execFile` with strict security defaults:
 * `shell: false`, `windowsHide: true`, minimal clean env, bounded `maxBuffer` and `timeout`.
 *
 * @param {string} file
 * @param {string[]} args
 * @param {{
 *   timeoutMs?: number,
 *   maxBuffer?: number,
 *   extraEnv?: Record<string, string>,
 *   baseEnv?: Record<string, string | undefined>,
 *   cwd?: string,
 *   rootDir?: string | null,
 *   execFileImpl?: typeof execFile,
 * }} [options]
 */
export function runExecFile(file, args, options = {}) {
  const execFileImpl = options.execFileImpl || execFile;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_PROBE_TIMEOUT_MS;
  const maxBuffer =
    typeof options.maxBuffer === 'number' && options.maxBuffer > 0
      ? Math.min(options.maxBuffer, MAX_PROBE_BUFFER_BYTES)
      : MAX_PROBE_BUFFER_BYTES;

  const execOpts = {
    shell: false,
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer,
    encoding: 'utf8',
    cwd: options.cwd || tmpdir(),
    env: { ...buildEngineEnv({ rootDir: options.rootDir, baseEnv: options.baseEnv }), ...options.extraEnv },
  };

  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };

    try {
      const ret = execFileImpl(file, args, execOpts, (error, stdout, stderr) => {
        finish(normalizeExecResult(error, stdout, stderr));
      });
      if (ret && typeof ret.then === 'function') {
        ret.then(
          (res) => {
            if (res && typeof res === 'object') {
              finish({
                ok: res.ok !== undefined ? Boolean(res.ok) : true,
                exitCode: res.exitCode ?? 0,
                code: res.code ?? null,
                timedOut: Boolean(res.timedOut),
                stdout: String(res.stdout ?? ''),
                stderr: String(res.stderr ?? ''),
                errorMessage: res.errorMessage ?? null,
              });
            } else {
              finish(normalizeExecResult(null, String(res ?? ''), ''));
            }
          },
          (err) => finish(normalizeExecResult(err, err?.stdout, err?.stderr)),
        );
      }
    } catch (err) {
      finish(normalizeExecResult(err, err?.stdout, err?.stderr));
    }
  });
}

/**
 * Resolves a CLI binary safely via `where $PATH:<binary>` (Windows) or `which <binary>` (POSIX).
 * Rejects UNC paths and binaries inside `rootDir` or `process.cwd()`.
 * On Windows, prefers `.exe` and safely resolves npm `.cmd`/sh shims to `process.execPath` + sibling JS entry.
 *
 * @param {string} binary
 * @param {{
 *   rootDir?: string | null,
 *   cwd?: string,
 *   platform?: string,
 *   timeoutMs?: number,
 *   execFileImpl?: typeof execFile,
 *   baseEnv?: Record<string, string | undefined>,
 *   readFileSyncImpl?: typeof readFileSync,
 *   existsSyncImpl?: typeof existsSync,
 *   realpathSyncImpl?: typeof realpathSync,
 *   statSyncImpl?: typeof statSync,
 * }} [options]
 */
export async function resolveBinary(binary, options = {}) {
  if (typeof binary !== 'string' || !SAFE_BINARY_NAME_RE.test(binary)) {
    return {
      found: false,
      rejectedUnsafe: false,
      kind: 'invalid',
      binary: null,
      prefixArgs: [],
      resolvedPath: null,
      reason: 'Nome de binário inválido.',
    };
  }

  const platform = options.platform || process.platform;
  const locator = platform === 'win32' ? 'where' : 'which';
  const args = platform === 'win32' ? [`$PATH:${binary}`] : [binary];

  // Keep locatorArgs imported & aligned with no-cwd-exec.mjs when on native platform
  const effectiveArgs = platform === process.platform ? locatorArgs(binary) : args;

  const located = await runExecFile(locator, effectiveArgs, {
    execFileImpl: options.execFileImpl,
    baseEnv: options.baseEnv,
    rootDir: options.rootDir,
    timeoutMs: Math.min(options.timeoutMs ?? 3_000, 5_000),
  });

  const rawLines = located.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!located.ok && rawLines.length === 0) {
    return {
      found: false,
      rejectedUnsafe: false,
      kind: 'missing',
      binary: null,
      prefixArgs: [],
      resolvedPath: null,
      reason: null,
    };
  }

  const safeCandidates = [];
  let rejectedAny = false;
  for (const candidate of rawLines) {
    if (isUnsafeBinaryPath(candidate, { ...options, platform })) {
      rejectedAny = true;
      continue;
    }
    safeCandidates.push(candidate);
  }

  if (safeCandidates.length === 0) {
    return {
      found: false,
      rejectedUnsafe: rejectedAny,
      kind: rejectedAny ? 'rejected' : 'missing',
      binary: null,
      prefixArgs: [],
      resolvedPath: null,
      reason: rejectedAny
        ? `Binário "${binary}" encontrado apenas em caminho não confiável (pasta do projeto, diretório atual ou rede UNC) e ignorado.`
        : null,
    };
  }

  if (platform !== 'win32') {
    const chosen = safeCandidates[0];
    return {
      found: true,
      rejectedUnsafe: false,
      kind: 'binary',
      binary: chosen,
      prefixArgs: [],
      resolvedPath: chosen,
      reason: null,
    };
  }

  // Windows: prefer native .exe / .com executables first
  const exeCandidate = safeCandidates.find((p) => /\.(exe|com)$/i.test(p));
  if (exeCandidate) {
    return {
      found: true,
      rejectedUnsafe: false,
      kind: 'exe',
      binary: exeCandidate,
      prefixArgs: [],
      resolvedPath: exeCandidate,
      reason: null,
    };
  }

  // Otherwise inspect .cmd / .bat first, then extensionless npm shims (never cmd.exe /c)
  const orderedShims = [
    ...safeCandidates.filter((p) => /\.(cmd|bat)$/i.test(p)),
    ...safeCandidates.filter((p) => !/\.(cmd|bat)$/i.test(p)),
  ];

  let lastShimReason = 'Shim Windows não suportado sem execução de shell.';
  for (const shimPath of orderedShims) {
    const shimResult = resolveWindowsNpmShim(shimPath, { ...options, platform });
    if (shimResult.ok) {
      return {
        found: true,
        rejectedUnsafe: false,
        kind: 'node-shim',
        binary: process.execPath,
        prefixArgs: [shimResult.scriptPath],
        resolvedPath: shimPath,
        scriptPath: shimResult.scriptPath,
        reason: null,
      };
    }
    lastShimReason = shimResult.reason;
  }

  return {
    found: true,
    rejectedUnsafe: false,
    kind: 'broken-shim',
    binary: null,
    prefixArgs: [],
    resolvedPath: orderedShims[0],
    reason: lastShimReason,
  };
}
