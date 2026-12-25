// Gated local @committer executor for Harness Hub.
// Runs scripts/gate.mjs, stages strictly by declared task path (never git add -A),
// creates a Conventional Commit locally, and moves READY_TO_COMMIT -> COMMITTED.
// Zero dependencies — Node.js v24 native ESM.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GIT_HARDENING } from './reconcile.mjs';
import { expandBraces, scopeMatch } from './scope.mjs';
import { normalizeFilePath } from './state-machine.mjs';
import { StoreError } from './store.mjs';

const FORBIDDEN_STAGE_RE =
  /(^|\/)(\.env($|\.)|[^/]*\.env$|\.specs\/logs\/|secrets\/|\.mcp\.local\.json$|[^/]*credentials[^/]*\.json$|service[-_]account[^/]*\.json$|\.git-credentials$|\.aws\/credentials$|\.docker\/config\.json$|\.envrc$|\.pgpass$|\.htpasswd$|id_(rsa|dsa|ecdsa|ed25519)([_-][^/.]*)?(\.(bak|old|orig))?$|\.npmrc(\.(bak|old|orig))?$|[._]netrc$|\.pypirc$|.*\.(pem|key|pfx|p12|p8|jks|keystore|kdbx|ppk)(\.(bak|old|orig))?$)/i;

function runGit(rootDir, args, input) {
  return execFileSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    shell: false,
  });
}
const readGit = (rootDir, args) => runGit(rootDir, [...GIT_HARDENING, ...args]);

/** A pattern whose first segment is the repository itself or a wildcard covers files the card is not about. */
function isTooBroad(pattern) {
  return pattern.startsWith(':') || expandBraces(pattern).some((p) => {
    const first = p.split('/')[0];
    return first === '.' || /[*?]/.test(first);
  });
}

/** git prints paths from the top of the repository; the workspace may be a folder inside it. */
function gitPaths(rootDir) {
  const prefix = readGit(rootDir, ['rev-parse', '--show-prefix']).trim();
  return (path) => (!path.startsWith(prefix) ? null : path.slice(prefix.length));
}

/** The concrete changed files this card may commit. Card text never reaches git as a pattern. */
function filesToCommit(rootDir, task) {
  const declared = (Array.isArray(task.files) ? task.files : []).map((f) => normalizeFilePath(String(f || ''))).filter(Boolean);
  const broad = declared.filter(isTooBroad);
  if (broad.length > 0) {
    throw new StoreError('SCOPE_TOO_BROAD', `Escopo amplo demais para comitar: ${broad.slice(0, 5).join(', ')}. Liste pastas ou arquivos do card.`, 422, { files: broad });
  }
  const status = readGit(rootDir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  const toPath = gitPaths(rootDir);
  const entries = status
    .split('\0')
    .filter((entry) => entry.length > 3 && !entry.endsWith('/'))
    .map((entry) => ({ code: entry.slice(0, 2), path: toPath(entry.slice(3)) }))
    .filter((e) => e.path);
  // Staged as new and then deleted from disk: nothing to commit. It stays in the index, which is its last copy.
  const vanished = entries.filter((e) => e.code === 'AD').map((e) => e.path);
  const changed = [...new Set(entries.map((e) => e.path))].filter((f) => !vanished.includes(f));
  // A staged deletion is in neither the index nor the disk, and `git add` refuses a path it cannot find.
  const addable = new Set(entries.filter((e) => e.code !== 'D ').map((e) => e.path));
  const inScope = changed.filter((f) => f !== task.filePath && scopeMatch(declared, f) >= 0);
  const product = inScope.filter((f) => !FORBIDDEN_STAGE_RE.test(f));
  if (product.length === 0) {
    throw new StoreError(
      'FILES_NOT_FOUND',
      'Nenhum arquivo declarado no card tem mudança para comitar neste checkout. Se o trabalho já foi comitado, use Reconciliar com git; se está em outro worktree, comite lá.',
      422,
      { files: declared },
    );
  }
  // `git commit --only` reads the disk: a file taken out of git (`git rm --cached`) would go in with what it has now.
  const kept = entries.filter((e) => e.code.includes('D') && product.includes(e.path) && lstatSync(join(rootDir, e.path), { throwIfNoEntry: false })).map((e) => e.path);
  // On a disk that ignores letter case, the old name of `git mv Foo.js foo.js` still resolves, to the renamed file.
  const recased = kept.filter((f) => entries.some((e) => !e.code.includes('D') && e.path !== f && e.path.toLowerCase() === f.toLowerCase()));
  if (recased.length > 0) {
    throw new StoreError(
      'CASE_ONLY_RENAME',
      `Só mudou maiúscula ou minúscula no nome: ${recased.slice(0, 5).join(', ')}. O Hub não consegue comitar essa troca; faça este commit no terminal. O arquivo no disco é o renomeado: mantenha.`,
      422,
      { files: recased },
    );
  }
  if (kept.length > 0) {
    throw new StoreError(
      'REMOVED_BUT_ON_DISK',
      `Removido do git, mas ainda no disco: ${kept.slice(0, 5).join(', ')}. O Hub não comita, porque o conteúdo atual iria junto. Apague do disco ou faça este commit no terminal.`,
      422,
      { files: kept },
    );
  }
  const files = changed.includes(task.filePath) ? [...product, task.filePath] : product;
  return {
    files,
    toAdd: files.filter((f) => addable.has(f)),
    skipped: [...inScope.filter((f) => FORBIDDEN_STAGE_RE.test(f)), ...vanished.filter((f) => scopeMatch(declared, f) >= 0)],
    vanished,
  };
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

/**
 * Executes the local @committer gate + stage-by-path + git commit + COMMITTED transition.
 */
export function commitTask(rootDir, store, taskId, options = {}) {
  const { runGate = true, message = null } = options;
  const absRoot = resolve(rootDir);
  store.assertBoardReadable();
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

  const { files, toAdd, skipped, vanished } = filesToCommit(absRoot, task);
  // Staged by someone else: not ours to commit, and a sign that two writers share this checkout.
  const foreign = readGit(absRoot, ['diff', '--cached', '--name-only', '--no-renames', '-z'])
    .split('\0')
    .filter(Boolean)
    .map(gitPaths(absRoot))
    .filter((f) => f === null || !(files.includes(f) || (vanished.includes(f) && scopeMatch(task.files, f) >= 0)));
  if (foreign.length > 0) {
    const names = foreign.map((f) => f ?? '(fora deste projeto)');
    throw new StoreError(
      'FOREIGN_STAGED_FILES',
      `Há ${names.length} arquivo(s) já preparados que não são deste card: ${names.slice(0, 5).join(', ')}`,
      409,
      { files: names.slice(0, 50) },
    );
  }

  const nul = (list) => `${list.join('\0')}\0`;
  const fromStdin = ['--pathspec-from-file=-', '--pathspec-file-nul'];
  try {
    if (toAdd.length > 0) runGit(absRoot, ['--literal-pathspecs', 'add', ...fromStdin], nul(toAdd));
    // --only: a file staged by someone else since the check above stays out of this commit.
    runGit(absRoot, ['--literal-pathspecs', 'commit', '--only', '-m', formatCommitMessage(task, message), ...fromStdin], nul(files));
  } catch (err) {
    const detail = `${err.stdout || ''}\n${err.stderr || ''}`.trim() || err.message;
    throw new StoreError('GIT_COMMIT_FAILED', `Falha ao executar git commit: ${detail}`, 422);
  }
  const commitHash = runGit(absRoot, ['rev-parse', '--short', 'HEAD']).trim();

  const committedTask = store.moveTask(taskId, {
    toStatus: 'COMMITTED',
    actor: '@committer',
  });

  store.recordActivity({
    actor: '@committer',
    type: 'task_committed',
    taskId,
    message: `Commit local ${commitHash}: ${task.title}`,
    commit: commitHash,
  });

  return {
    ok: true,
    task: committedTask,
    commitHash,
    stagedFiles: files,
    skippedFiles: skipped,
  };
}
