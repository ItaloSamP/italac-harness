import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  MODEL_ID_RE,
  SAFE_ENV_KEYS,
  buildCleanEnv,
  isUnsafeBinaryPath,
  isValidModelId,
  resolveBinary,
  resolveWindowsNpmShim,
  runExecFile,
  sanitizeReason,
  sanitizeVersion,
  stripAnsiAndControl,
} from '../lib/engines/probe.mjs';
import { agyEngine, parseAgyModels, parseAgyUsage } from '../lib/engines/agy.mjs';
import { claudeEngine } from '../lib/engines/claude.mjs';
import { codexEngine } from '../lib/engines/codex.mjs';
import { cursorEngine } from '../lib/engines/cursor.mjs';
import { mockEngine } from '../lib/engines/mock.mjs';
import {
  DETECT_TTL_MS,
  ENGINE_IDS,
  ERROR_TTL_MS,
  MODELS_TTL_MS,
  QUOTA_TTL_MS,
  assertSafeArgs,
  checkEngineApproval,
  computeQuotaLevel,
  createEngineRegistry,
} from '../lib/engines/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, 'fixtures', 'engines');
const AGY_MODELS_FIXTURE = readFileSync(join(FIXTURES_DIR, 'agy-models.txt'), 'utf8');
const AGY_USAGE_FIXTURE = readFileSync(join(FIXTURES_DIR, 'agy-usage.json'), 'utf8');

const tempDirs = [];
function makeTempDir(prefix = 'hub-engines-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows cleanup race
    }
  }
});

describe('probe.mjs — environment allowlist, execFile safety, binary resolution & sanitization', () => {
  it('buildCleanEnv copies only allowlisted keys, normalizes case, always sets NoDefaultCurrentDirectoryInExePath=1, and leaks zero secrets', () => {
    const fakeEnv = {
      Path: 'C:\\Windows\\System32;C:\\Tools',
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
      SystemRoot: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\demo',
      TEMP: 'C:\\Temp',
      GITHUB_TOKEN: 'ghp_secret12345678901234567890',
      HUB_AGENT_TOKEN: 'hub_secret_agent_token_999',
      HUB_TEST_TOKEN: 'hub_canary_secret_value',
      ANTHROPIC_API_KEY: 'sk-ant-secret12345678901234',
      OPENAI_API_KEY: 'sk-openai-secret12345678901234',
      GEMINI_API_KEY: 'AIzaSyFakeKey123456789012345678901234',
      AWS_SECRET_ACCESS_KEY: 'aws_secret_value',
      CLAUDECODE: '1',
      CUSTOM_PRIVATE_VAR: 'never-pass',
    };

    const clean = buildCleanEnv({}, fakeEnv);

    assert.equal(clean.NoDefaultCurrentDirectoryInExePath, '1');
    assert.equal(clean.PATH, 'C:\\Windows\\System32;C:\\Tools');
    assert.equal(clean.SystemRoot, 'C:\\Windows');
    assert.equal(clean.USERPROFILE, 'C:\\Users\\demo');
    assert.equal(clean.TEMP, 'C:\\Temp');

    for (const forbidden of [
      'GITHUB_TOKEN',
      'HUB_AGENT_TOKEN',
      'HUB_TEST_TOKEN',
      'ANTHROPIC_API_KEY',
      'OPENAI_API_KEY',
      'GEMINI_API_KEY',
      'AWS_SECRET_ACCESS_KEY',
      'CLAUDECODE',
      'CUSTOM_PRIVATE_VAR',
    ]) {
      assert.equal(forbidden in clean, false, `Expected ${forbidden} to be stripped`);
    }

    const serialized = JSON.stringify(clean);
    assert.doesNotMatch(serialized, /ghp_secret|hub_secret|hub_canary|sk-ant|sk-openai|AIzaSy|aws_secret|never-pass/);

    // Every non-NoDefault key must come from SAFE_ENV_KEYS
    const safeSet = new Set([...SAFE_ENV_KEYS, 'NoDefaultCurrentDirectoryInExePath']);
    for (const key of Object.keys(clean)) {
      assert.ok(safeSet.has(key), `Unexpected env key "${key}"`);
    }
  });

  it('runExecFile always enforces shell: false, windowsHide: true, maxBuffer <= 512 KB, and clean env', async () => {
    const calls = [];
    const fakeExecFile = (file, args, opts, cb) => {
      calls.push({ file, args, opts });
      cb(null, '1.2.3\n', '');
    };

    const res = await runExecFile('C:\\Tools\\agy.exe', ['--version'], {
      execFileImpl: fakeExecFile,
      timeoutMs: 3000,
      baseEnv: {
        PATH: 'C:\\Tools',
        GITHUB_TOKEN: 'ghp_mustnotleak123456789012345',
        HUB_SECRET: 'mustnotleak',
      },
    });

    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout, '1.2.3\n');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].opts.shell, false);
    assert.equal(calls[0].opts.windowsHide, true);
    assert.equal(calls[0].opts.maxBuffer, 512 * 1024);
    assert.equal(calls[0].opts.timeout, 3000);
    assert.equal(calls[0].opts.env.NoDefaultCurrentDirectoryInExePath, '1');
    assert.equal('GITHUB_TOKEN' in calls[0].opts.env, false);
    assert.equal('HUB_SECRET' in calls[0].opts.env, false);
  });

  it('rejects UNC paths, rootDir binaries, and process.cwd() binaries in binary resolution', async () => {
    const projectRoot = makeTempDir('hub-proj-');
    const safeDir = makeTempDir('hub-safe-bin-');
    const binName = process.platform === 'win32' ? 'agy.exe' : 'agy';
    const safeBin = join(safeDir, binName);
    writeFileSync(safeBin, 'stub');

    // Cross-platform virtual Windows checks (explicit platform: 'win32' with Windows-style paths)
    const winProject = 'C:\\Workspaces\\my-app';
    const winCwd = 'C:\\Workspaces\\hub-cwd';
    const winSafe = 'C:\\Tools\\agy.exe';
    const identityRealpath = (p) => p;
    assert.equal(
      isUnsafeBinaryPath('\\\\evil-server\\share\\agy.exe', { rootDir: winProject, cwd: winCwd, platform: 'win32', realpathSyncImpl: identityRealpath }),
      true,
    );
    assert.equal(
      isUnsafeBinaryPath('//evil-server/share/agy.exe', { rootDir: winProject, cwd: winCwd, platform: 'win32', realpathSyncImpl: identityRealpath }),
      true,
    );
    assert.equal(
      isUnsafeBinaryPath('\\\\?\\UNC\\evil-server\\share\\agy.exe', { rootDir: winProject, cwd: winCwd, platform: 'win32', realpathSyncImpl: identityRealpath }),
      true,
    );
    assert.equal(
      isUnsafeBinaryPath('C:\\Workspaces\\my-app\\agy.exe', { rootDir: winProject, cwd: winCwd, platform: 'win32', realpathSyncImpl: identityRealpath }),
      true,
    );
    assert.equal(
      isUnsafeBinaryPath('C:\\Workspaces\\hub-cwd\\agy.exe', { rootDir: winProject, cwd: winCwd, platform: 'win32', realpathSyncImpl: identityRealpath }),
      true,
    );
    assert.equal(
      isUnsafeBinaryPath('relative\\agy.exe', { rootDir: winProject, cwd: winCwd, platform: 'win32', realpathSyncImpl: identityRealpath }),
      true,
    );
    assert.equal(
      isUnsafeBinaryPath(winSafe, { rootDir: winProject, cwd: winCwd, platform: 'win32', realpathSyncImpl: identityRealpath }),
      false,
    );

    // Native host platform checks with real temp directories
    assert.equal(isUnsafeBinaryPath(join(projectRoot, binName), { rootDir: projectRoot }), true);
    assert.equal(isUnsafeBinaryPath(join(projectRoot, 'sub', binName), { rootDir: projectRoot }), true);
    assert.equal(isUnsafeBinaryPath(join(process.cwd(), binName), { rootDir: projectRoot }), true);
    assert.equal(isUnsafeBinaryPath(safeBin, { rootDir: projectRoot }), false);

    // When locator returns only planted/UNC binaries, resolveBinary rejects them all
    const onlyUnsafe = await resolveBinary('agy', {
      rootDir: projectRoot,
      execFileImpl: (_file, _args, _opts, cb) => {
        cb(
          null,
          [
            join(projectRoot, binName),
            join(process.cwd(), binName),
            '\\\\evil\\share\\agy.exe',
          ].join('\n'),
          '',
        );
      },
    });
    assert.equal(onlyUnsafe.found, false);
    assert.equal(onlyUnsafe.rejectedUnsafe, true);

    // When locator returns a planted binary first and a safe binary second, picks the safe binary
    const withSafeFallback = await resolveBinary('agy', {
      rootDir: projectRoot,
      execFileImpl: (_file, _args, _opts, cb) => {
        cb(null, [join(projectRoot, binName), safeBin].join('\n'), '');
      },
    });
    assert.equal(withSafeFallback.found, true);
    assert.equal(withSafeFallback.kind, process.platform === 'win32' ? 'exe' : 'binary');
    assert.equal(withSafeFallback.binary, safeBin);
  });

  it('safely resolves Windows npm .cmd shims to sibling JS inside node_modules and blocks traversal/UNC/symlinks/dirs', () => {
    const npmDir = 'C:\\Users\\demo\\AppData\\Roaming\\npm';
    const nodeModulesDir = `${npmDir}\\node_modules`;
    const jsEntry = `${nodeModulesDir}\\@openai\\codex\\bin\\codex.js`;
    const dirNamedJs = `${nodeModulesDir}\\@openai\\codex\\bin\\dir-as.js`;
    const goodCmd = `${npmDir}\\codex.cmd`;
    const dp0NoSlashCmd = `${npmDir}\\codex-dp0.cmd`;
    const evilTraversalCmd = `${npmDir}\\evil-traversal.cmd`;
    const evilUncCmd = `${npmDir}\\evil-unc.cmd`;
    const missingTargetCmd = `${npmDir}\\broken.cmd`;
    const dirTargetCmd = `${npmDir}\\dir-target.cmd`;
    const projectRoot = 'C:\\Projects\\untrusted-repo';
    const cwd = 'C:\\Work\\hub';

    const virtualFiles = new Map([
      [goodCmd, '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n'],
      [dp0NoSlashCmd, '@ECHO off\r\nnode "%~dp0node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n'],
      [evilTraversalCmd, '"%_prog%" "%dp0%\\node_modules\\..\\..\\outside.js" %*\r\n'],
      [evilUncCmd, '"%_prog%" "\\\\attacker\\share\\node_modules\\pkg\\index.js" %*\r\n'],
      [missingTargetCmd, '"%_prog%" "%dp0%\\node_modules\\@openai\\codex\\bin\\does-not-exist.js" %*\r\n'],
      [dirTargetCmd, '"%_prog%" "%dp0%\\node_modules\\@openai\\codex\\bin\\dir-as.js" %*\r\n'],
      [jsEntry, 'console.log("ok");\n'],
    ]);
    const virtualDirs = new Set([npmDir, nodeModulesDir, dirNamedJs]);

    const makeMockFs = (overrides = {}) => ({
      rootDir: projectRoot,
      cwd,
      platform: 'win32',
      existsSyncImpl: (p) => virtualFiles.has(p) || virtualDirs.has(p),
      readFileSyncImpl: (p) => {
        if (!virtualFiles.has(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        return virtualFiles.get(p);
      },
      statSyncImpl: (p) => {
        if (virtualFiles.has(p)) return { isFile: () => true, size: virtualFiles.get(p).length };
        if (virtualDirs.has(p)) return { isFile: () => false, size: 0 };
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      },
      realpathSyncImpl: (p) => {
        if (virtualFiles.has(p) || virtualDirs.has(p)) return p;
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      },
      ...overrides,
    });

    const resolved = resolveWindowsNpmShim(goodCmd, makeMockFs());
    assert.equal(resolved.ok, true);
    assert.equal(resolved.scriptPath, jsEntry);

    // Also support %~dp0 without trailing backslash or closing %
    const resolvedDp0 = resolveWindowsNpmShim(dp0NoSlashCmd, makeMockFs());
    assert.equal(resolvedDp0.ok, true);
    assert.equal(resolvedDp0.scriptPath, jsEntry);

    // Path traversal inside .cmd must be rejected
    assert.equal(resolveWindowsNpmShim(evilTraversalCmd, makeMockFs()).ok, false);

    // UNC path inside .cmd must be rejected
    assert.equal(resolveWindowsNpmShim(evilUncCmd, makeMockFs()).ok, false);

    // Missing JS target -> fails cleanly without falling back to cmd.exe
    assert.equal(resolveWindowsNpmShim(missingTargetCmd, makeMockFs()).ok, false);

    // Regression M3: symlink escaping node_modules must be rejected
    const symlinkEscape = resolveWindowsNpmShim(
      goodCmd,
      makeMockFs({
        realpathSyncImpl: (p) => (p === jsEntry ? 'C:\\Evil\\outside.js' : p),
      }),
    );
    assert.equal(symlinkEscape.ok, false);
    assert.match(symlinkEscape.reason, /simbólico|node_modules/i);

    // Regression M3: symlink pointing into untrusted project rootDir must be rejected
    const symlinkIntoProject = resolveWindowsNpmShim(
      goodCmd,
      makeMockFs({
        realpathSyncImpl: (p) => (p === jsEntry ? `${projectRoot}\\planted.js` : p),
      }),
    );
    assert.equal(symlinkIntoProject.ok, false);

    // Regression M3: missing/failing realpathSync on node_modules or script fails CLOSED
    const missingRealpathScript = resolveWindowsNpmShim(
      goodCmd,
      makeMockFs({
        realpathSyncImpl: (p) => {
          if (p === jsEntry) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
          return p;
        },
      }),
    );
    assert.equal(missingRealpathScript.ok, false);

    const missingRealpathNodeModules = resolveWindowsNpmShim(
      goodCmd,
      makeMockFs({
        realpathSyncImpl: (p) => {
          if (p === nodeModulesDir) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
          return p;
        },
      }),
    );
    assert.equal(missingRealpathNodeModules.ok, false);

    // Regression M3: directory named foo.js must be rejected (statSync.isFile() === false)
    const dirNamedJsRes = resolveWindowsNpmShim(dirTargetCmd, makeMockFs());
    assert.equal(dirNamedJsRes.ok, false);
    assert.match(dirNamedJsRes.reason, /arquivo regular/i);

    // Native Windows on-disk sanity check
    if (process.platform === 'win32') {
      const diskNpmDir = makeTempDir('hub-npm-disk-');
      const diskJsDir = join(diskNpmDir, 'node_modules', '@openai', 'codex', 'bin');
      mkdirSync(diskJsDir, { recursive: true });
      const diskJsEntry = join(diskJsDir, 'codex.js');
      writeFileSync(diskJsEntry, 'console.log("ok");\n', 'utf8');
      const diskCmd = join(diskNpmDir, 'codex.cmd');
      writeFileSync(
        diskCmd,
        '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n',
        'utf8',
      );
      const diskDirJs = join(diskJsDir, 'fake-dir.js');
      mkdirSync(diskDirJs, { recursive: true });
      const diskDirCmd = join(diskNpmDir, 'dir-fake.cmd');
      writeFileSync(
        diskDirCmd,
        '@ECHO off\r\n"%_prog%" "%dp0%\\node_modules\\@openai\\codex\\bin\\fake-dir.js" %*\r\n',
        'utf8',
      );

      const diskRes = resolveWindowsNpmShim(diskCmd, { rootDir: makeTempDir('hub-other-') });
      assert.equal(diskRes.ok, true);
      assert.equal(resolve(diskRes.scriptPath).toLowerCase(), resolve(diskJsEntry).toLowerCase());
      assert.equal(resolveWindowsNpmShim(diskDirCmd, { rootDir: makeTempDir('hub-other-') }).ok, false);
    }
  });

  it('strips ANSI and control characters, redacts secrets, and truncates version <= 120 and reason <= 240', () => {
    const dirty = '\x1b[31m1.6.4\x1b[0m \x07token=ghp_123456789012345678901234567890 ' + 'x'.repeat(300);
    const stripped = stripAnsiAndControl(dirty);
    assert.doesNotMatch(stripped, /\x1b|\x07/);

    const version = sanitizeVersion(dirty);
    assert.ok(version.length <= 120, `version length was ${version.length}`);
    assert.doesNotMatch(version, /ghp_1234567890/);
    assert.match(version, /\[REDACTED\]/);

    const reason = sanitizeReason(`\x1b[1;33mBearer supersecrettoken99999\x1b[0m\n${'r'.repeat(400)}`);
    assert.ok(reason.length <= 240, `reason length was ${reason.length}`);
    assert.doesNotMatch(reason, /supersecrettoken99999/);
    assert.doesNotMatch(reason, /\x1b|\n/);
    assert.match(reason, /\[REDACTED\]/);
  });

  it('validates model IDs strictly against /^[a-z0-9.-]+$/', () => {
    assert.equal(MODEL_ID_RE.test('gemini-4-neon-high'), true);
    assert.equal(isValidModelId('gemini-2.5-pro'), true);
    assert.equal(isValidModelId('gemini-helium-low'), true);
    for (const bad of ['', 'Gemini-Pro', 'gemini pro', '../etc', 'gemini;rm', 'gemini/1', null, undefined]) {
      assert.equal(isValidModelId(bad), false, `Expected "${String(bad)}" to be rejected`);
    }
  });
});

describe('index.mjs — assertSafeArgs, checkEngineApproval & computeQuotaLevel', () => {
  it('assertSafeArgs rejects every forbidden permission-skipping flag & bypass variant and permits safe args', () => {
    const forbiddenCases = [
      ['--dangerously-skip-permissions'],
      ['--allow-dangerously-skip-permissions'],
      ['--dangerously-bypass-approvals-and-sandbox'],
      ['-p', '--permission-mode', 'bypassPermissions'],
      ['--permission-mode=bypassPermissions'],
      ['--permission_mode=bypassPermissions'],
      ['exec', '--sandbox', 'danger-full-access'],
      ['--sandbox=danger-full-access'],
      ['-s=danger-full-access'],
      ['-sdanger-full-access'],
      ['--force'],
      ['-force'],
      ['--force=true'],
      ['-f'],
      ['-f=true'],
      ['-y'],
      ['-pf'],
      ['-fp'],
      ['-py'],
      ['-yp'],
      ['--yolo'],
      ['-yolo'],
      ['--yolo=1'],
      ['--full-auto'],
      ['-full-auto'],
      ['--full-auto=true'],
      ['--mode=yolo'],
      ['--approval-mode=yolo'],
      ['--mode', 'yolo'],
      ['--mode', 'YOLO'],
      ['--approval-mode', 'yolo'],
      ['--no-sandbox'],
      ['--sandbox=false'],
      ['--sandbox=none'],
      ['--sandbox=off'],
      ['--sandbox', 'false'],
      ['--sandbox', 'none'],
      ['--sandbox', 'off'],
      ['--ask-for-approval=never'],
      ['-a=never'],
      ['--ask-for-approval', 'never'],
      ['--ask-for-approval', 'NEVER'],
      ['-a', 'never'],
      ['-a', 'NEVER'],
      ['-c', 'sandbox_mode=danger-full-access'],
      ['-c', 'approval_policy=never'],
    ];

    for (const args of forbiddenCases) {
      assert.throws(
        () => assertSafeArgs(args),
        (err) => err.code === 'FORBIDDEN_ENGINE_ARG' && err.statusCode === 400,
        `Expected forbidden args to throw: ${JSON.stringify(args)}`,
      );
    }

    const safeCases = [
      ['--no-server', '--mode', 'plan', '--model', 'gemini-helium-low', '--output-format', 'stream-json'],
      ['-p', 'hello', '--output-format', 'text'],
      ['-p', 'hello', '--mode', 'accept-edits', '--sandbox', '--output-format', 'text'],
      ['exec', '--sandbox', 'read-only', 'hello'],
      ['exec', '--sandbox', 'workspace-write', 'hello'],
      ['-a', 'on-request'],
    ];
    for (const safe of safeCases) {
      assert.deepEqual(assertSafeArgs(safe), safe);
    }
  });

  it('checkEngineApproval is fail-closed: allows only mock by default and blocks every real engine with 403', () => {
    assert.deepEqual(ENGINE_IDS, ['mock', 'claude', 'codex', 'cursor', 'antigravity']);
    assert.doesNotThrow(() => checkEngineApproval({ engine: 'mock' }));

    for (const realEngine of ['claude', 'codex', 'cursor', 'antigravity']) {
      assert.throws(
        () => checkEngineApproval({ engine: realEngine }),
        (err) => err.code === 'ENGINE_NOT_APPROVED' && err.statusCode === 403,
        `Expected ${realEngine} to be blocked by default`,
      );
    }

    assert.throws(
      () => checkEngineApproval({ engine: 'nonexistent' }),
      (err) => err.code === 'INVALID_ENGINE' && err.statusCode === 400,
    );

    assert.doesNotThrow(() =>
      checkEngineApproval({ engine: 'antigravity', isEngineApproved: (e) => e === 'antigravity' }),
    );
  });

  it('computeQuotaLevel computes ok (>= 0.15), low (0.05..0.15), critical (< 0.05), and null', () => {
    assert.equal(computeQuotaLevel(null), null);
    assert.equal(computeQuotaLevel([]), null);
    assert.equal(computeQuotaLevel([{ remaining: 0.72 }, { remaining: 0.15 }]), 'ok');
    assert.equal(computeQuotaLevel([{ remaining: 0.72 }, { remaining: 0.149 }]), 'low');
    assert.equal(computeQuotaLevel([{ remaining: 0.5 }, { remaining: 0.05 }]), 'low');
    assert.equal(computeQuotaLevel([{ remaining: 0.8 }, { remaining: 0.049 }]), 'critical');
    assert.equal(computeQuotaLevel([{ remaining: 0 }]), 'critical');
  });
});

describe('Engine adapters — mock, agy, claude, codex, cursor', () => {
  it('mock adapter is ready/builtin with listModels=null, quota=null and 0 spawns', async () => {
    let spawns = 0;
    const execFileImpl = () => {
      spawns += 1;
      throw new Error('mock must never spawn');
    };
    const ctx = { rootDir: makeTempDir(), execFileImpl };

    assert.equal(mockEngine.id, 'mock');
    assert.equal(mockEngine.provider, 'Local');
    const det = await mockEngine.detect(ctx);
    assert.equal(det.state, 'ready');
    assert.equal(det.version, 'builtin');
    assert.equal(await mockEngine.listModels(ctx), null);
    assert.equal(await mockEngine.quota(ctx), null);
    assert.equal(spawns, 0);
  });

  it('agy parser & adapter: D7 drops claude-* models and 3p-* / Claude quota groups, handles optional reset_time', async () => {
    const models = parseAgyModels(AGY_MODELS_FIXTURE);
    assert.ok(models.length > 0);
    assert.ok(models.every((m) => m.id.startsWith('gemini-')));
    assert.ok(models.every((m) => MODEL_ID_RE.test(m.id)));
    assert.equal(models.some((m) => m.id.includes('claude')), false);
    assert.equal(models.some((m) => m.label.toLowerCase().includes('fetching')), false);

    const parsedUsage = parseAgyUsage(AGY_USAGE_FIXTURE);
    assert.equal(parsedUsage.error, null);
    assert.equal(parsedUsage.quota.length, 2);
    assert.deepEqual(
      parsedUsage.quota.map((q) => q.window).sort(),
      ['5h', 'weekly'],
    );
    assert.ok(parsedUsage.quota.every((q) => q.group === 'Gemini Models'));
    assert.equal(parsedUsage.quota.some((q) => String(q.id).startsWith('3p-')), false);
    assert.equal(parsedUsage.quota[0].resetsAt, '2027-01-01T16:50:47Z');

    // Missing reset_time on a Gemini bucket degrades cleanly to resetsAt: null
    const noResetPayload = JSON.stringify({
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: 0.42 }],
            },
          ],
        },
      },
    });
    const noReset = parseAgyUsage(noResetPayload);
    assert.equal(noReset.error, null);
    assert.equal(noReset.quota.length, 1);
    assert.equal(noReset.quota[0].remaining, 0.42);
    assert.equal(noReset.quota[0].resetsAt, null);

    // Regression L1: ignore null/""/boolean/non-finite remaining_fraction (never coerce to 0) and sanitize bucket.id
    const trickyUsagePayload = JSON.stringify({
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                { id: 'drop-null', window: '5h', remaining_fraction: null },
                { id: 'drop-empty', window: '5h', remaining_fraction: '' },
                { id: 'drop-bool-false', window: '5h', remaining_fraction: false },
                { id: 'drop-bool-true', window: '5h', remaining_fraction: true },
                { id: 'drop-string-num', window: '5h', remaining_fraction: '0.5' },
                { id: '\x1b[31m3p-sneaky\x1b[0m', window: '5h', remaining_fraction: 0.9 },
                { id: '\x1b[32mgemini-zero\x1b[0m\x07', window: '5h', remaining_fraction: 0 },
                {
                  id: 'gemini-secret token=ghp_12345678901234567890123456 ' + 'z'.repeat(180),
                  window: 'weekly',
                  remaining_fraction: 0.75,
                },
              ],
            },
          ],
        },
      },
    });
    const trickyParsed = parseAgyUsage(trickyUsagePayload);
    assert.equal(trickyParsed.error, null);
    assert.equal(trickyParsed.quota.length, 2);
    assert.equal(trickyParsed.quota[0].id, 'gemini-zero');
    assert.equal(trickyParsed.quota[0].remaining, 0);
    assert.equal(trickyParsed.quota[1].remaining, 0.75);
    assert.ok(trickyParsed.quota[1].id.length <= 120);
    assert.doesNotMatch(trickyParsed.quota[1].id, /ghp_1234567890|\x1b|\x07/);
    assert.match(trickyParsed.quota[1].id, /\[REDACTED\]/);

    // Full agy adapter roundtrip via mocked execFileImpl
    const binDir = makeTempDir('hub-agy-bin-');
    const agyBin = join(binDir, process.platform === 'win32' ? 'agy.exe' : 'agy');
    writeFileSync(agyBin, 'stub');
    const seenArgs = [];
    const execFileImpl = (file, args, opts, cb) => {
      assert.equal(opts.shell, false);
      seenArgs.push({ file, args });
      if (file === 'where' || file === 'which') return cb(null, `${agyBin}\n`, '');
      if (args.includes('--version')) return cb(null, '1.6.4\n', '');
      if (args.includes('models')) return cb(null, AGY_MODELS_FIXTURE, 'Fetching available models...\n');
      if (args.includes('usage')) return cb(null, AGY_USAGE_FIXTURE, '');
      return cb(new Error(`Unexpected call: ${file} ${args.join(' ')}`));
    };

    const ctx = { rootDir: makeTempDir(), execFileImpl };
    assert.equal(agyEngine.id, 'antigravity');
    assert.equal(agyEngine.module, 'agy');
    assert.equal(agyEngine.provider, 'Google');

    const det = await agyEngine.detect(ctx);
    assert.equal(det.state, 'ready');
    assert.equal(det.version, '1.6.4');

    const listed = await agyEngine.listModels(ctx);
    assert.ok(Array.isArray(listed) && listed.length === 7);
    assert.equal(listed.some((m) => m.id.startsWith('claude-')), false);

    const quota = await agyEngine.quota(ctx);
    assert.ok(Array.isArray(quota) && quota.length === 2);
    assert.equal(computeQuotaLevel(quota), 'ok');

    // Only locator, --version, models, and usage --json calls occurred (zero AI runs)
    for (const c of seenArgs) {
      if (c.file !== 'where' && c.file !== 'which') {
        assert.ok(
          c.args.includes('--version') || c.args.includes('models') || c.args.includes('usage'),
          `Unexpected CLI call: ${JSON.stringify(c)}`,
        );
      }
    }
  });

  it('agy degrades gracefully to null + structured error on offline, signed_out, and malformed JSON', async () => {
    const binDir = makeTempDir('hub-agy-deg-');
    const agyBin = join(binDir, process.platform === 'win32' ? 'agy.exe' : 'agy');
    writeFileSync(agyBin, 'stub');

    // 1. Offline
    const offlineErrors = [];
    const offlineExec = (file, args, _opts, cb) => {
      if (file === 'where' || file === 'which') return cb(null, `${agyBin}\n`, '');
      if (args.includes('--version')) return cb(null, '1.6.4\n', '');
      const err = Object.assign(new Error('getaddrinfo ENOTFOUND api.google.com'), { code: 1 });
      return cb(err, '', 'Error: dial tcp: lookup failed: ENOTFOUND\n');
    };
    const offlineCtx = {
      rootDir: makeTempDir(),
      execFileImpl: offlineExec,
      onError: (e) => offlineErrors.push(e),
    };
    assert.equal(await agyEngine.listModels(offlineCtx), null);
    assert.equal(await agyEngine.quota(offlineCtx), null);
    assert.equal(offlineErrors.length, 2);
    assert.equal(offlineErrors[0].code, 'offline');
    assert.equal(offlineErrors[1].code, 'offline');

    // 2. Signed out (via registry: elevates state to signed_out)
    const signedOutExec = (file, args, _opts, cb) => {
      if (file === 'where' || file === 'which') return cb(null, `${agyBin}\n`, '');
      if (args.includes('--version')) return cb(null, '1.6.4\n', '');
      const err = Object.assign(new Error('not authenticated'), { code: 1 });
      return cb(err, '', 'Error: User is not logged in. Please login first.\n');
    };
    const regSignedOut = createEngineRegistry({
      rootDir: makeTempDir(),
      execFileImpl: signedOutExec,
    });
    const agySnap = await regSignedOut.getEngine('antigravity');
    assert.equal(agySnap.state, 'signed_out');
    assert.equal(agySnap.models, null);
    assert.equal(agySnap.quota, null);
    assert.equal(agySnap.modelsError?.code, 'signed_out');
    assert.equal(agySnap.quotaError?.code, 'signed_out');
    assert.equal(agySnap.quotaLevel, null);

    // 3. Malformed JSON on usage --json
    const parseErrors = [];
    const badJsonExec = (file, args, _opts, cb) => {
      if (file === 'where' || file === 'which') return cb(null, `${agyBin}\n`, '');
      if (args.includes('usage')) return cb(null, '{not valid json', '');
      return cb(null, '1.6.4\n', '');
    };
    const badQuota = await agyEngine.quota({
      rootDir: makeTempDir(),
      execFileImpl: badJsonExec,
      onError: (e) => parseErrors.push(e),
    });
    assert.equal(badQuota, null);
    assert.equal(parseErrors[0]?.code, 'parse_error');
  });

  it('codex runs sibling JS shim via process.execPath (never cmd.exe) and reports broken when native codex.exe is missing', async () => {
    const npmDir = 'C:\\Users\\demo\\AppData\\Roaming\\npm';
    const nodeModulesDir = `${npmDir}\\node_modules`;
    const jsEntry = `${nodeModulesDir}\\@openai\\codex\\bin\\codex.js`;
    const codexCmd = `${npmDir}\\codex.cmd`;
    const codexSh = `${npmDir}\\codex`;

    const files = new Map([
      [jsEntry, '// codex wrapper\n'],
      [codexSh, '#!/bin/sh\nexec node "$basedir/node_modules/@openai/codex/bin/codex.js" "$@"\n'],
      [codexCmd, '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n'],
    ]);
    const dirs = new Set([npmDir, nodeModulesDir]);

    const calls = [];
    const execFileImpl = (file, args, opts, cb) => {
      calls.push({ file, args, shell: opts.shell });
      assert.equal(opts.shell, false);
      assert.notEqual(file.toLowerCase(), 'cmd.exe');
      assert.notEqual(file.toLowerCase(), 'cmd');
      if (file === 'where') return cb(null, `${codexSh}\r\n${codexCmd}\r\n`, '');
      if (file === process.execPath && args[0] === jsEntry && args[1] === '--version') {
        const err = Object.assign(new Error('exit 1'), { code: 1 });
        return cb(
          err,
          '',
          'Error: spawn C:\\Users\\demo\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\vendor\\codex.exe ENOENT\n',
        );
      }
      return cb(new Error(`Unexpected exec: ${file} ${args.join(' ')}`));
    };

    const ctx = {
      rootDir: 'C:\\Projects\\sample-app',
      cwd: 'C:\\Work\\hub',
      execFileImpl,
      platform: 'win32',
      existsSyncImpl: (p) => files.has(p) || dirs.has(p),
      readFileSyncImpl: (p) => files.get(p),
      statSyncImpl: (p) => ({ isFile: () => files.has(p), size: files.has(p) ? files.get(p).length : 0 }),
      realpathSyncImpl: (p) => {
        if (files.has(p) || dirs.has(p)) return p;
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      },
    };
    const det = await codexEngine.detect(ctx);
    assert.equal(det.state, 'broken');
    assert.equal(det.version, null);
    assert.match(det.reason, /codex\.exe|nativo|ausente/i);
    assert.equal(await codexEngine.listModels(ctx), null);
    assert.equal(await codexEngine.quota(ctx), null);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].file, process.execPath);
    assert.deepEqual(calls[1].args, [jsEntry, '--version']);
  });

  it('cursor reports missing when agent binary is absent and claude reports ready with version', async () => {
    const binDir = makeTempDir('hub-claude-bin-');
    const claudeBin = join(binDir, process.platform === 'win32' ? 'claude.exe' : 'claude');
    writeFileSync(claudeBin, 'stub');

    const execFileImpl = (file, args, _opts, cb) => {
      if (file === 'where' || file === 'which') {
        const target = args[0].replace(/^\$PATH:/, '');
        if (target === 'claude') return cb(null, `${claudeBin}\n`, '');
        return cb(Object.assign(new Error('not found'), { code: 1 }), '', '');
      }
      if (file === claudeBin && args.includes('--version')) {
        return cb(null, '2.1.353 (Claude Code)\n', '');
      }
      return cb(new Error(`Unexpected: ${file}`));
    };

    const ctx = { rootDir: makeTempDir(), execFileImpl };
    const cursorDet = await cursorEngine.detect(ctx);
    assert.equal(cursorDet.state, 'missing');
    assert.equal(cursorDet.version, null);
    assert.ok(cursorDet.reason);
    assert.equal(await cursorEngine.listModels(ctx), null);
    assert.equal(await cursorEngine.quota(ctx), null);

    const claudeDet = await claudeEngine.detect(ctx);
    assert.equal(claudeDet.state, 'ready');
    assert.equal(claudeDet.version, '2.1.353 (Claude Code)');
    assert.equal(await claudeEngine.listModels(ctx), null);
    assert.equal(await claudeEngine.quota(ctx), null);
  });
});

describe('createEngineRegistry — single-flight coalescing, TTL cache, 10s refresh cooldown & skipCliCheck', () => {
  it('coalesces concurrent probes (single-flight), honors 5m quota / 10m detect+models TTLs, and enforces 10s per-engine refresh cooldown', async () => {
    const binDir = makeTempDir('hub-reg-bin-');
    const agyBin = join(binDir, process.platform === 'win32' ? 'agy.exe' : 'agy');
    const claudeBin = join(binDir, process.platform === 'win32' ? 'claude.exe' : 'claude');
    writeFileSync(agyBin, 'stub');
    writeFileSync(claudeBin, 'stub');

    let currentMs = 1_700_000_000_000;
    const counts = { where: 0, agyVersion: 0, agyModels: 0, agyUsage: 0, claudeVersion: 0 };

    const execFileImpl = (file, args, _opts, cb) => {
      // Delay slightly so concurrent callers overlap in-flight
      setTimeout(() => {
        if (file === 'where' || file === 'which') {
          counts.where += 1;
          const bin = args[0].replace(/^\$PATH:/, '');
          if (bin === 'agy') return cb(null, `${agyBin}\n`, '');
          if (bin === 'claude') return cb(null, `${claudeBin}\n`, '');
          return cb(Object.assign(new Error('missing'), { code: 1 }), '', '');
        }
        if (file === agyBin && args.includes('--version')) {
          counts.agyVersion += 1;
          return cb(null, '1.6.4\n', '');
        }
        if (file === agyBin && args.includes('models')) {
          counts.agyModels += 1;
          return cb(null, AGY_MODELS_FIXTURE, '');
        }
        if (file === agyBin && args.includes('usage')) {
          counts.agyUsage += 1;
          return cb(null, AGY_USAGE_FIXTURE, '');
        }
        if (file === claudeBin && args.includes('--version')) {
          counts.claudeVersion += 1;
          return cb(null, '2.1.353\n', '');
        }
        return cb(new Error(`Unexpected: ${file}`));
      }, 15);
    };

    const registry = createEngineRegistry({
      rootDir: makeTempDir(),
      execFileImpl,
      now: () => currentMs,
    });

    // 1. Single-flight coalescing: 5 concurrent calls trigger only 1 probe each
    const concurrent = await Promise.all([
      registry.getEngine('antigravity'),
      registry.getEngine('antigravity'),
      registry.getEngine('antigravity'),
      registry.getEngine('antigravity'),
      registry.getEngine('antigravity'),
    ]);
    assert.equal(counts.agyVersion, 1);
    assert.equal(counts.agyModels, 1);
    assert.equal(counts.agyUsage, 1);
    assert.ok(concurrent.every((e) => e.state === 'ready' && e.models.length === 7 && e.quota.length === 2));

    // 2. Within 5 min TTL: 0 additional spawns
    currentMs += 4 * 60 * 1000;
    await registry.getEngine('antigravity');
    assert.equal(counts.agyVersion, 1);
    assert.equal(counts.agyModels, 1);
    assert.equal(counts.agyUsage, 1);

    // 3. Past 5 min (< 10 min): only quota re-probes; detect & models stay cached
    currentMs += 2 * 60 * 1000; // total +6 min
    await registry.getEngine('antigravity');
    assert.equal(counts.agyVersion, 1);
    assert.equal(counts.agyModels, 1);
    assert.equal(counts.agyUsage, 2);

    // 4. Past 10 min: detect, models, and quota all re-probe
    currentMs += 6 * 60 * 1000; // total +12 min
    await registry.getEngine('antigravity');
    assert.equal(counts.agyVersion, 2);
    assert.equal(counts.agyModels, 2);
    assert.equal(counts.agyUsage, 3);

    // 5. Manual refresh busts cache immediately and enforces 10s per-engine cooldown
    const refreshed = await registry.refresh('antigravity');
    assert.equal(refreshed.state, 'ready');
    assert.equal(counts.agyVersion, 3);
    assert.equal(counts.agyModels, 3);
    assert.equal(counts.agyUsage, 4);

    // Immediate second refresh on same engine -> 429 RATE_LIMITED with retryAfterMs
    currentMs += 3000;
    await assert.rejects(
      () => registry.refresh('antigravity'),
      (err) => err.code === 'RATE_LIMITED' && err.statusCode === 429 && err.details?.retryAfterMs === 7000,
    );

    // Cooldown is per-engine: refreshing claude still works immediately
    const refreshedClaude = await registry.refresh('claude');
    assert.equal(refreshedClaude.state, 'ready');
    assert.equal(counts.claudeVersion, 1);

    // After 10s elapses, refreshing antigravity works again
    currentMs += 7000;
    await registry.refresh('antigravity');
    assert.equal(counts.agyVersion, 4);

    // Unknown engine id -> 400 INVALID_ENGINE
    await assert.rejects(
      () => registry.refresh('invalid-engine'),
      (err) => err.code === 'INVALID_ENGINE' && err.statusCode === 400,
    );
  });

  it('skipCliCheck: true returns state: unknown for CLI engines and ready for mock with 0 spawns', async () => {
    let spawns = 0;
    const registry = createEngineRegistry({
      rootDir: makeTempDir(),
      skipCliCheck: true,
      execFileImpl: () => {
        spawns += 1;
        throw new Error('skipCliCheck must never spawn');
      },
    });

    const all = await registry.listEngines();
    assert.deepEqual(all.map((e) => e.id), ENGINE_IDS);

    const mock = all.find((e) => e.id === 'mock');
    assert.equal(mock.state, 'ready');
    assert.equal(mock.version, 'builtin');
    assert.equal(mock.approved, true);

    for (const id of ['claude', 'codex', 'cursor', 'antigravity']) {
      const eng = all.find((e) => e.id === id);
      assert.equal(eng.state, 'unknown', `Expected ${id} to be unknown when skipCliCheck=true`);
      assert.equal(eng.version, null);
      assert.equal(eng.models, null);
      assert.equal(eng.quota, null);
      assert.equal(eng.quotaLevel, null);
      assert.equal(eng.approved, false);
    }

    assert.equal(spawns, 0);
  });

  it('uses short negative cache TTL (ERROR_TTL_MS = 30s) on transient errors vs 5m/10m on success', async () => {
    assert.equal(ERROR_TTL_MS, 30_000);
    assert.equal(DETECT_TTL_MS, 10 * 60 * 1000);
    assert.equal(MODELS_TTL_MS, 10 * 60 * 1000);
    assert.equal(QUOTA_TTL_MS, 5 * 60 * 1000);

    const binDir = makeTempDir('hub-err-ttl-');
    const agyBin = join(binDir, process.platform === 'win32' ? 'agy.exe' : 'agy');
    const claudeBin = join(binDir, process.platform === 'win32' ? 'claude.exe' : 'claude');
    writeFileSync(agyBin, 'stub');
    writeFileSync(claudeBin, 'stub');

    let currentMs = 1_700_000_000_000;
    let failDetect = true;
    let failSubProbes = true;
    const counts = { claudeVersion: 0, agyVersion: 0, agyModels: 0, agyUsage: 0 };

    const execFileImpl = (file, args, _opts, cb) => {
      if (file === 'where' || file === 'which') {
        const bin = args[0].replace(/^\$PATH:/, '');
        if (bin === 'agy') return cb(null, `${agyBin}\n`, '');
        if (bin === 'claude') return cb(null, `${claudeBin}\n`, '');
        return cb(Object.assign(new Error('missing'), { code: 1 }), '', '');
      }
      if (file === claudeBin && args.includes('--version')) {
        counts.claudeVersion += 1;
        if (failDetect) {
          return cb(Object.assign(new Error('exit 1'), { code: 1 }), '', 'transient crash\n');
        }
        return cb(null, '2.1.353\n', '');
      }
      if (file === agyBin && args.includes('--version')) {
        counts.agyVersion += 1;
        return cb(null, '1.6.4\n', '');
      }
      if (file === agyBin && args.includes('models')) {
        counts.agyModels += 1;
        if (failSubProbes) {
          return cb(Object.assign(new Error('offline'), { code: 1 }), '', 'ENOTFOUND api.google.com\n');
        }
        return cb(null, AGY_MODELS_FIXTURE, '');
      }
      if (file === agyBin && args.includes('usage')) {
        counts.agyUsage += 1;
        if (failSubProbes) {
          return cb(Object.assign(new Error('offline'), { code: 1 }), '', 'ENOTFOUND api.google.com\n');
        }
        return cb(null, AGY_USAGE_FIXTURE, '');
      }
      return cb(new Error(`Unexpected: ${file}`));
    };

    const registry = createEngineRegistry({
      rootDir: makeTempDir(),
      execFileImpl,
      now: () => currentMs,
    });

    // 1. Detect broken + models/quota offline -> cached for 30s
    const c1 = await registry.getEngine('claude');
    assert.equal(c1.state, 'broken');
    const a1 = await registry.getEngine('antigravity');
    assert.equal(a1.models, null);
    assert.equal(a1.modelsError?.code, 'offline');
    assert.equal(a1.quota, null);
    assert.equal(a1.quotaError?.code, 'offline');
    assert.deepEqual(counts, { claudeVersion: 1, agyVersion: 1, agyModels: 1, agyUsage: 1 });

    // Within 30s (+20s): still cached (no new spawns)
    currentMs += 20_000;
    await registry.getEngine('claude');
    await registry.getEngine('antigravity');
    assert.deepEqual(counts, { claudeVersion: 1, agyVersion: 1, agyModels: 1, agyUsage: 1 });

    // Past 30s (+11s -> total 31s): broken detect & errored models/quota expire and recover; healthy agy detect stays cached!
    failDetect = false;
    failSubProbes = false;
    currentMs += 11_000;
    const c2 = await registry.getEngine('claude');
    assert.equal(c2.state, 'ready');
    const a2 = await registry.getEngine('antigravity');
    assert.equal(a2.state, 'ready');
    assert.equal(a2.models.length, 7);
    assert.equal(a2.quota.length, 2);
    assert.deepEqual(counts, { claudeVersion: 2, agyVersion: 1, agyModels: 2, agyUsage: 2 });

    // Once healthy, +60s (> 30s) stays cached under 5m/10m TTLs
    currentMs += 60_000;
    await registry.getEngine('claude');
    await registry.getEngine('antigravity');
    assert.deepEqual(counts, { claudeVersion: 2, agyVersion: 1, agyModels: 2, agyUsage: 2 });
  });

  it('invalidates cached detect when workspace rootDir switches', async () => {
    const wsA = makeTempDir('hub-ws-a-');
    const wsB = makeTempDir('hub-ws-b-');
    const binName = process.platform === 'win32' ? 'claude.exe' : 'claude';
    // Plant claude binary inside wsB: safe when active root is wsA, unsafe when active root switches to wsB!
    const binInWsB = join(wsB, binName);
    writeFileSync(binInWsB, 'stub');

    let activeRoot = wsA;
    let currentMs = 1_700_000_000_000;
    let locateCalls = 0;
    let versionCalls = 0;

    const execFileImpl = (file, args, _opts, cb) => {
      if (file === 'where' || file === 'which') {
        locateCalls += 1;
        return cb(null, `${binInWsB}\n`, '');
      }
      if (file === binInWsB && args.includes('--version')) {
        versionCalls += 1;
        return cb(null, '2.1.353\n', '');
      }
      return cb(new Error(`Unexpected: ${file}`));
    };

    const registry = createEngineRegistry({
      rootDir: () => activeRoot,
      execFileImpl,
      now: () => currentMs,
    });

    // Under wsA: binInWsB is outside wsA, so detect succeeds and caches
    const snapA1 = await registry.getEngine('claude');
    assert.equal(snapA1.state, 'ready');
    assert.equal(locateCalls, 1);
    assert.equal(versionCalls, 1);

    // Same rootDir within TTL -> cached
    currentMs += 5_000;
    const snapA2 = await registry.getEngine('claude');
    assert.equal(snapA2.state, 'ready');
    assert.equal(locateCalls, 1);
    assert.equal(versionCalls, 1);

    // Switch rootDir to wsB -> detect cache invalidated immediately, planted binary inside wsB is rejected!
    activeRoot = wsB;
    currentMs += 1_000;
    const snapB = await registry.getEngine('claude');
    assert.equal(snapB.state, 'missing');
    assert.equal(locateCalls, 2);
    assert.equal(versionCalls, 1);
    assert.match(snapB.reason, /não confiável/i);
  });
});
