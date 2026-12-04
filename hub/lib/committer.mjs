// Gated local @committer executor for Harness Hub.
// Runs scripts/gate.mjs, stages strictly by declared task path (never git add -A),
// creates a Conventional Commit locally, and moves READY_TO_COMMIT -> COMMITTED.
// Zero dependencies — Node.js v24 native ESM.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { normalizeFilePath } from './state-machine.mjs';
import { StoreError } from './store.mjs';

const FORBIDDEN_STAGE_RE =
  /(^|\/)(\.env($|\.)|\.specs\/logs\/|secrets\/|.*\.pem$|.*\.key$|.*\.pfx$|.*\.p12$|.*\.kdbx$)/i;

function runGit(rootDir, args) {
  return execFileSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
  });
}

function isTrackedInGit(rootDir, relPath) {
  try {
    const out = runGit(rootDir, ['ls-files', '--', relPath]).trim();
    return Boolean(out);
  } catch {
    return false;
  }
}

function formatCommitMessage(task, customMessage = null) {
  if (typeof customMessage === 'string' && customMessage.trim()) {
    return customMessage.trim().split(/\r?\n/)[0].slice(0, 72);
  }
  const typeMap = {
    Bug: 'fix',
    Hotfix: 'fix',
    Docs: 'docs',
    Harness: 'chore',
    Ops: 'chore',
    Feature: 'feat',
    Prototype: 'chore',
  };
  const prefix = typeMap[task?.meta?.type] || 'feat';
  const files = Array.isArray(task?.files) ? task.files : [];
  const scope = files.some((f) => String(f).startsWith('hub/'))
    ? 'hub'
    : files.some((f) => String(f).startsWith('.claude/') || String(f).startsWith('scripts/'))
      ? 'harness'
      : 'task';
  const headerPrefix = `${prefix}(${scope}): `;
  const maxSummary = Math.max(12, 72 - headerPrefix.length);
  const rawTitle = String(task?.title || task?.id || 'update')
    .replace(/\s+/g, ' ')
    .trim();
  const summary =
    rawTitle.length > maxSummary ? `${rawTitle.slice(0, maxSummary - 1).trimEnd()}…` : rawTitle;
  return `${headerPrefix}${summary}`;
}

function collectSafeStagePaths(rootDir, task) {
  const absRoot = resolve(rootDir);
  const rawCandidates = [
    ...(Array.isArray(task.files) ? task.files : []),
    ...(task.filePath ? [task.filePath] : []),
  ];
  const seen = new Set();
  const paths = [];
  for (const raw of rawCandidates) {
    const clean = normalizeFilePath(String(raw || ''));
    if (!clean || clean.startsWith('..') || clean.startsWith('/') || FORBIDDEN_STAGE_RE.test(clean)) {
      continue;
    }
    const abs = resolve(absRoot, clean);
    if (abs !== absRoot && !abs.startsWith(absRoot + sep)) continue;
    if (!existsSync(abs) && !isTrackedInGit(absRoot, clean)) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      paths.push(clean);
    }
  }
  return paths;
}

/**
 * Executes the local @committer gate + stage-by-path + git commit + COMMITTED transition.
 */
export function commitTask(rootDir, store, taskId, options = {}) {
  const { runGate = true, message = null } = options;
  const absRoot = resolve(rootDir);
  const task = store.getTask(taskId);
  if (!task) {
    throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
  }
  if (task.status !== 'READY_TO_COMMIT') {
    throw new StoreError(
      'NOT_READY_TO_COMMIT',
      `Tarefa precisa estar em READY_TO_COMMIT para comitar (atual: ${task.status})`,
      422,
    );
  }
  if (task.lock && task.lock.agent !== '@committer') {
    throw new StoreError(
      'TASK_LOCKED',
      `Tarefa bloqueada por lock de ${task.lock.agent}`,
      409,
      { holder: task.lock },
    );
  }

  try {
    const inside = runGit(absRoot, ['rev-parse', '--is-inside-work-tree']).trim();
    if (inside !== 'true') {
      throw new Error('not inside work tree');
    }
  } catch {
    throw new StoreError(
      'NOT_A_GIT_REPO',
      'Este workspace não é um repositório git válido para comitar.',
      422,
    );
  }

  const gateScript = join(absRoot, 'scripts', 'gate.mjs');
  if (runGate !== false && existsSync(gateScript)) {
    try {
      execFileSync(process.execPath, [gateScript, '--root', absRoot], {
        cwd: absRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        timeout: 60000,
      });
    } catch (err) {
      const output = `${err.stdout || ''}\n${err.stderr || ''}`.trim();
      throw new StoreError(
        'GATE_FAILED',
        `Gate falhou — commit bloqueado: ${output.split(/\r?\n/).slice(-3).join(' | ') || err.message}`,
        422,
        { output },
      );
    }
  }

  const stageCandidates = collectSafeStagePaths(absRoot, task);
  if (stageCandidates.length > 0) {
    runGit(absRoot, ['add', '--', ...stageCandidates]);
  }

  const stagedOut = runGit(absRoot, ['diff', '--cached', '--name-only']).trim();
  const stagedFiles = stagedOut
    ? stagedOut.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    : [];

  let commitHash = null;
  let alreadyClean = false;

  if (stagedFiles.length > 0) {
    const commitMsg = formatCommitMessage(task, message);
    try {
      runGit(absRoot, ['commit', '-m', commitMsg]);
    } catch (err) {
      const detail = `${err.stdout || ''}\n${err.stderr || ''}`.trim() || err.message;
      throw new StoreError('GIT_COMMIT_FAILED', `Falha ao executar git commit: ${detail}`, 422);
    }
    commitHash = runGit(absRoot, ['rev-parse', '--short', 'HEAD']).trim();
  } else {
    alreadyClean = true;
  }

  const committedTask = store.moveTask(taskId, {
    toStatus: 'COMMITTED',
    actor: '@committer',
  });

  store.recordActivity({
    actor: '@committer',
    type: 'task_committed',
    taskId,
    message: commitHash
      ? `Commit local ${commitHash}: ${task.title}`
      : `Concluída em COMMITTED (${task.title})`,
  });

  return {
    ok: true,
    task: committedTask,
    commitHash,
    stagedFiles,
    alreadyClean,
  };
}
