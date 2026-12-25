// Reconcile the task board with git history: detect cards that lag behind commits, propose
// evidence-backed status moves, apply them through the store's state machine, and undo.
// Zero dependencies — Node.js v24 native ESM. Git is only ever spawned with an argument array.

import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import './no-cwd-exec.mjs';
import { validateTransition, normalizeFilePath } from './state-machine.mjs';
import { StoreError, TASK_ID_RE, atomicWriteFile } from './store.mjs';

export const MAX_COMMITS = 200;
export const MAX_APPLY_IDS = 100;
const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;
const SLACK_MS = 60_000;
const MAX_UNMATCHED = 50;
const MAX_COMMITS_PER_PROPOSAL = 10;
const MAX_FILES_PER_COMMIT = 500;
const MAX_UNDO_RECORDS = 20;
const MAX_NAMED_FILES = 40;
const HASH_RE = /^[0-9a-f]{40}$/;
const TOKEN_RE = /^[0-9a-f]{32}$/;

const OPEN_STATUSES = new Set(['PLANNING', 'IN_PROGRESS', 'IN_REVIEW', 'READY_TO_COMMIT']);
const FORWARD_CHAIN = ['PLANNING', 'IN_PROGRESS', 'IN_REVIEW', 'READY_TO_COMMIT', 'COMMITTED'];
const BACK_STEP = Object.freeze({
  COMMITTED: 'READY_TO_COMMIT',
  READY_TO_COMMIT: 'IN_PROGRESS',
  IN_REVIEW: 'IN_PROGRESS',
  IN_PROGRESS: 'PLANNING',
});
const DESIRED_BY_CONFIDENCE = Object.freeze({
  high: 'COMMITTED',
  medium: 'IN_REVIEW',
  low: 'IN_PROGRESS',
});
const CONFIDENCE_RANK = Object.freeze({ low: 1, medium: 2, high: 3 });

const undoMemory = new Map();

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

// The workspace repo is untrusted: its .git/config could name programs git runs while reading
// history (gpg.program via log.showSignature, fsmonitor, hooks, external diff, pager). Override them.
export const GIT_HARDENING = [
  '-c', 'core.quotepath=off',
  '-c', 'log.showSignature=false',
  '-c', 'core.fsmonitor=false',
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'diff.external=',
  '-c', 'protocol.allow=never',
  '-c', 'core.pager=cat',
];

const gitEnv = () => ({
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_CONFIG_NOSYSTEM: '1',
  // In a partial clone, reading a missing object would run the fetch command the repository configures.
  GIT_NO_LAZY_FETCH: '1',
  GIT_PAGER: 'cat',
});

export function runGit(cwd, args) {
  return new Promise((resolveGit, rejectGit) => {
    execFile(
      'git',
      [...GIT_HARDENING, ...args],
      {
        cwd,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
        windowsHide: true,
        encoding: 'utf8',
        env: gitEnv(),
      },
      (err, stdout) => (err ? rejectGit(err) : resolveGit(stdout)),
    );
  });
}

const GIT_BOOL = ['true', 'false', 'yes', 'no', 'on', 'off', '1', '0'];
const LINE_ENDING_VALUES = {
  'core.autocrlf': [...GIT_BOOL, 'input'],
  'core.eol': ['lf', 'crlf', 'native'],
  'core.safecrlf': [...GIT_BOOL, 'warn'],
};

/**
 * runGit leaves the system config out, but Git for Windows keeps core.autocrlf there, and without it
 * unchanged files read as modified. Only these three keys come back, and only with a known value.
 */
export function lineEndingConfig(cwd) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  return new Promise((done) => {
    execFile(
      'git',
      ['config', '-z', '--get-regexp', '^core\\.(autocrlf|eol|safecrlf)$'],
      { cwd, timeout: GIT_TIMEOUT_MS, windowsHide: true, encoding: 'utf8', env },
      (err, stdout) => {
        const last = new Map(); // git prints every level; the last one is in force
        for (const entry of err ? [] : stdout.split('\0').filter(Boolean)) {
          const [key, value = 'true'] = entry.split('\n'); // a key without "=" means true
          last.set(key, value.toLowerCase());
        }
        done([...last].filter(([k, v]) => LINE_ENDING_VALUES[k]?.includes(v)).flatMap(([k, v]) => ['-c', `${k}=${v}`]));
      },
    );
  });
}

/** Changed files of a work tree, as `git status --porcelain=v1 -z`. */
export async function gitStatus(cwd) {
  return runGit(cwd, [...(await lineEndingConfig(cwd)), 'status', '--porcelain=v1', '-z', '--untracked-files=all']);
}

/**
 * Identity of what each commit changes: it stays the same when a rebase or an amend of the message gives the commit another
 * hash. Two processes for the whole list. No context lines (-U0), which a rebase may change; full blob ids tell binary files apart.
 * Merge and empty commits have none. When git fails the map is empty and the hash alone identifies the commits.
 * @returns {Promise<Map<string, string>>} hash -> patch id
 */
export function patchIds(cwd, hashes) {
  if (!hashes.length) return Promise.resolve(new Map());
  return new Promise((done) => {
    const options = { cwd, timeout: GIT_TIMEOUT_MS, windowsHide: true, env: gitEnv(), stdio: ['pipe', 'pipe', 'ignore'] };
    const diff = spawn('git', [...GIT_HARDENING, 'diff-tree', '--stdin', '--root', '-r', '-p', '-U0', '--full-index', '--no-renames', '--no-ext-diff', '--no-textconv'], options);
    const ids = spawn('git', [...GIT_HARDENING, 'patch-id', '--stable'], options);
    let out = '';
    const ended = (child) => new Promise((ok) => child.on('error', () => ok(false)).on('close', (code) => ok(code === 0)));
    for (const stdin of [diff.stdin, ids.stdin]) stdin.on('error', () => {}); // a process that ended early; its exit code tells
    diff.stdout.pipe(ids.stdin);
    ids.stdout.setEncoding('utf8').on('data', (c) => (out += c));
    diff.stdin.end(`${hashes.join('\n')}\n`);
    Promise.all([ended(diff), ended(ids)]).then((ok) => {
      const pairs = out.split('\n').map((l) => l.trim().split(' ')).filter((p) => p.length === 2);
      done(new Map(ok.every(Boolean) ? pairs.map(([id, hash]) => [hash, id]) : []));
    });
  });
}

export const LOG_FORMAT = '--pretty=format:%x1e%H%x1f%cI%x1f%aI%x1f%s%x1f%b%x1f';

/** Parses `git log --name-only` output written with LOG_FORMAT. */
export function parseGitLog(out) {
  const commits = [];
  for (const record of out.split('\x1e')) {
    if (!record.trim()) continue;
    const [hash, date, authorDate, subject, body, filesText = ''] = record.split('\x1f');
    if (!HASH_RE.test(hash || '')) continue;
    commits.push({
      hash,
      short: hash.slice(0, 7),
      date: date || '',
      ts: Date.parse(date || '') || 0,
      authored: Date.parse(authorDate || '') || 0, // unlike the committer date, a rebase or amend keeps it
      subject: (subject || '').slice(0, 300),
      body: (body || '').slice(0, 2000),
      files: filesText
        .split('\n')
        .map((f) => f.trim())
        .filter(Boolean)
        .slice(0, MAX_FILES_PER_COMMIT),
    });
  }
  return commits;
}

/**
 * Reads up to MAX_COMMITS commits (newest first). Returns null when `cwd` is not the root of a
 * git work tree, git is unavailable, or the repository has no commits.
 */
async function readCommits(cwd) {
  try {
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) return null;
    const prefix = (await runGit(cwd, ['rev-parse', '--show-prefix'])).trim();
    if (prefix !== '') return null; // workspace is a subfolder of another repo
    const out = await runGit(cwd, [
      'log',
      '--no-show-signature',
      `--max-count=${MAX_COMMITS}`,
      '--no-color',
      '--name-only',
      LOG_FORMAT,
    ]);
    return parseGitLog(out);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// matching
// ---------------------------------------------------------------------------

function norm(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseSubject(subject) {
  const m = String(subject).match(/^(\w+)(?:\(([^)]*)\))?!?:\s*(.*)$/);
  if (!m) return { scopes: [], desc: String(subject) };
  return {
    scopes: (m[2] || '')
      .split(/[,/]/)
      .map((s) => norm(s))
      .filter(Boolean),
    desc: m[3] || '',
  };
}

function mentionsId(haystackLower, id) {
  const bare = id.replace(/^task-/, '');
  for (const needle of [id, bare.length >= 12 ? bare : null]) {
    if (!needle) continue;
    let from = 0;
    for (;;) {
      const at = haystackLower.indexOf(needle, from);
      if (at === -1) break;
      const before = at === 0 ? '' : haystackLower[at - 1];
      const after = haystackLower[at + needle.length] || '';
      if (!/[a-z0-9-]/.test(before) && !/[a-z0-9-]/.test(after)) return true;
      from = at + 1;
    }
  }
  return false;
}

function cardFilePrefixes(task) {
  return (task.files || [])
    .map(normalizeFilePath)
    .map((f) => f.replace(/\/+$/, ''))
    .filter((f) => f && !f.startsWith('.specs/') && !/[*?]/.test(f));
}

export function matchCommit(task, commit, createdMs) {
  const parsed = parseSubject(commit.subject);
  const haystack = `${commit.subject}\n${commit.body}`.toLowerCase();
  const signals = [];
  const labelHits = new Set();

  if (mentionsId(haystack, task.id)) signals.push('id');

  const descN = norm(parsed.desc.replace(/(…|\.\.\.)\s*$/, ''));
  const titleN = norm(task.title);
  if (
    descN.length >= 12 &&
    titleN.length >= 12 &&
    (titleN.startsWith(descN) || descN.startsWith(titleN))
  ) {
    signals.push('title');
  }

  // git dates have 1s precision and clocks drift: allow a minute of slack
  const afterCreation = !createdMs || commit.ts >= createdMs - SLACK_MS;
  if (afterCreation) {
    const prefixes = cardFilePrefixes(task);
    const touched = commit.files.filter((f) => !f.startsWith('.specs/'));
    const sharedFile = prefixes.find((p) => touched.some((f) => f === p || f.startsWith(`${p}/`)));
    if (sharedFile) signals.push('files');
    if (sharedFile && parsed.scopes.length > 0) {
      const idTokens = new Set(task.id.split('-'));
      const labels = new Set((task.meta?.labels || []).map(norm));
      if (parsed.scopes.some((s) => idTokens.has(s) || labels.has(s))) signals.push('scope');
    }
    for (const label of labelsHit(task, commit)) labelHits.add(label);
    if (labelHits.size > 0) signals.push('keyword');
  }

  let confidence = null;
  if (signals.includes('id') || signals.includes('title')) confidence = 'high';
  else if (signals.includes('files') && signals.includes('scope')) confidence = 'medium';
  else if (signals.includes('files') || signals.includes('keyword')) confidence = 'low';
  return confidence ? { confidence, signals, labelHits } : null;
}

// A label in the paths of a commit counts only when at least this share of its files has it: some path of a commit
// with hundreds of files matches almost any label.
const MIN_LABEL_FILE_SHARE = 0.1;

// A card label (>= 3 chars) found among the words of a commit's subject or scope, or in enough of its file paths.
function labelsHit(task, commit) {
  const subject = norm(commit.subject);
  const paths = commit.files.map(norm);
  const hits = [];
  for (const label of task.meta?.labels || []) {
    const text = norm(label);
    if (text.length < 3) continue;
    const has = (words) =>
      text.includes(' ')
        ? ` ${words} `.includes(` ${text} `)
        : words.split(' ').some((w) => w === text || (w.length >= 4 && text.startsWith(w)));
    const share = paths.length ? paths.filter(has).length / paths.length : 0;
    if (has(subject) || share >= MIN_LABEL_FILE_SHARE) hits.push(text);
  }
  return hits;
}

// ---------------------------------------------------------------------------
// state machine path
// ---------------------------------------------------------------------------

function planPath(task, allTasks, desired, actor) {
  const from = FORWARD_CHAIN.indexOf(task.status);
  const to = FORWARD_CHAIN.indexOf(desired);
  const steps = [];
  let blockedReason = null;
  if (from === -1 || to <= from) return { steps, blockedReason };
  let current = task;
  for (let i = from + 1; i <= to; i += 1) {
    const check = validateTransition(
      current,
      { toStatus: FORWARD_CHAIN[i], actor, ignoreDependencies: true },
      { allTasks },
    );
    if (!check.ok) {
      blockedReason = check.message;
      break;
    }
    steps.push(FORWARD_CHAIN[i]);
    current = { ...current, status: FORWARD_CHAIN[i] };
  }
  return { steps, blockedReason };
}

// ---------------------------------------------------------------------------
// detect
// ---------------------------------------------------------------------------

/**
 * Compares open cards against git history and proposes evidence-backed status moves.
 * Read-only: never writes, never runs tests, never touches the network.
 */
export async function detectDivergence(store, { actor = 'reconcile' } = {}) {
  const empty = {
    ok: true,
    git: false,
    commitsSinceOldestOpenCard: 0,
    openCards: 0,
    proposals: [],
    blocked: [],
    unmatchedCommits: [],
  };
  const commits = await readCommits(store.rootDir);
  if (!commits) return empty;

  const allTasks = store.listTasks();
  const open = allTasks.filter((t) => !t.meta?.archived && OPEN_STATUSES.has(t.status));
  const createdOf = (t) => Date.parse(t.meta?.createdAt || '') || 0;
  const created = open.map(createdOf).filter(Boolean);
  const oldest = created.length ? Math.min(...created) : 0;
  const commitsSince = open.length ? commits.filter((c) => c.ts >= oldest - SLACK_MS).length : 0;

  const proposals = [];
  const blocked = [];
  const matchedHashes = new Set();
  for (const task of open) {
    const createdMs = createdOf(task);
    const matches = [];
    for (const commit of commits) {
      const m = matchCommit(task, commit, createdMs);
      if (m) matches.push({ commit, ...m });
    }
    if (matches.length === 0) continue;
    for (const m of matches) matchedHashes.add(m.commit.hash);

    let confidence = matches.reduce(
      (best, m) => (CONFIDENCE_RANK[m.confidence] > CONFIDENCE_RANK[best] ? m.confidence : best),
      'low',
    );
    // Two or more distinct card labels showing up across the commits is stronger than one
    const distinctLabels = new Set(matches.flatMap((m) => [...m.labelHits]));
    if (confidence === 'low' && distinctLabels.size >= 2) confidence = 'medium';
    const desired = DESIRED_BY_CONFIDENCE[confidence];
    // A planned card whose files are still unknown gets them from the commits that did the work.
    const files = task.filesPending
      ? [...new Set(matches.flatMap((m) => m.commit.files).filter((f) => !f.startsWith('.specs/')))].slice(0, MAX_NAMED_FILES)
      : [];
    const { steps, blockedReason } = planPath(files.length ? { ...task, files, filesPending: null } : task, allTasks, desired, actor);
    if (steps.length === 0) {
      if (blockedReason) {
        blocked.push({
          taskId: task.id,
          title: task.title,
          reason: blockedReason,
          commits: matches.slice(0, 3).map((m) => m.commit.hash),
        });
      }
      continue;
    }
    const toStatus = steps[steps.length - 1];

    const strong = matches.filter((m) => m.confidence === confidence);
    const evidenceHash = (strong[0] || matches[0]).commit.short; // newest first
    const acEvidence =
      confidence === 'low'
        ? []
        : (task.acceptanceCriteria || [])
            .filter((ac) => !ac.done && !String(ac.evidence || '').trim())
            .map((ac) => ({ index: ac.index, text: ac.text, evidence: `commit ${evidenceHash}` }));

    const signals = [...new Set(matches.flatMap((m) => m.signals))];
    let reason = `${matches.length} commit(s) casam com o card (${signals.join(', ')}); confiança ${confidence}.`;
    if (toStatus !== desired) {
      reason += ` Alcançável: ${toStatus}; ${desired} exige ${blockedReason || 'etapas adicionais'}.`;
    }

    proposals.push({
      taskId: task.id,
      title: task.title,
      fromStatus: task.status,
      toStatus,
      desiredStatus: desired,
      path: steps,
      reason,
      confidence,
      files,
      commits: matches
        .slice(0, MAX_COMMITS_PER_PROPOSAL)
        .map((m) => ({ hash: m.commit.hash, subject: m.commit.subject, date: m.commit.date })),
      acEvidence,
    });
  }

  const unmatchedCommits = commits
    .filter((c) => c.ts >= oldest - SLACK_MS && !matchedHashes.has(c.hash))
    .filter((c) => c.files.length === 0 || c.files.some((f) => !f.startsWith('.specs/')))
    .slice(0, MAX_UNMATCHED)
    .map((c) => ({ hash: c.hash, subject: c.subject, date: c.date }));

  return {
    ok: true,
    git: true,
    commitsSinceOldestOpenCard: commitsSince,
    openCards: open.length,
    proposals,
    blocked,
    unmatchedCommits,
  };
}

// ---------------------------------------------------------------------------
// apply / undo
// ---------------------------------------------------------------------------

function appendLog(store, taskId, entry) {
  const filePath = join(store.tasksDir, `${taskId}.md`);
  const raw = readFileSync(filePath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const text = raw.replace(/\r\n/g, '\n');
  const today = new Date().toISOString().slice(0, 10);
  const line = `${today} — reconcile — ${entry}`;
  const re = /(^## Log[^\n]*\n)([\s\S]*?)(?=^## |$(?![\s\S]))/m;
  const m = text.match(re);
  let out;
  if (m) {
    const body = m[2].replace(/\s+$/, '');
    // function replacer: existing log text may contain `$&`, `$1`, `$$`
    out = text.replace(re, () => `${m[1]}${body ? `${body}\n` : ''}- ${line}\n`);
  } else {
    out = `${text}${text.endsWith('\n') ? '\n' : '\n\n'}## Log\n- ${line}\n`;
  }
  atomicWriteFile(filePath, eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out);
}

function undoFilePath(store) {
  return join(store.rootDir, '.specs', 'logs', 'reconcile-undo.json');
}

function loadUndoFile(store) {
  try {
    const parsed = JSON.parse(readFileSync(undoFilePath(store), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveUndoRecord(store, record) {
  undoMemory.set(record.token, record);
  const all = loadUndoFile(store);
  all[record.token] = record;
  const keep = Object.values(all)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, MAX_UNDO_RECORDS);
  const next = {};
  for (const r of keep) next[r.token] = r;
  mkdirSync(join(store.rootDir, '.specs', 'logs'), { recursive: true });
  writeFileSync(undoFilePath(store), `${JSON.stringify(next)}\n`, 'utf8');
}

function dropUndoRecord(store, token) {
  undoMemory.delete(token);
  const all = loadUndoFile(store);
  if (token in all) {
    delete all[token];
    writeFileSync(undoFilePath(store), `${JSON.stringify(all)}\n`, 'utf8');
  }
}

function errReason(err) {
  return err instanceof StoreError ? err.message : 'Falha ao aplicar a transição.';
}

/**
 * Applies only the requested proposals. Proposals are recomputed server-side; nothing the
 * caller sends besides the ids is trusted. Status moves go through store.moveTask.
 */
export async function applyReconciliation(store, taskIds, { actor = 'reconcile' } = {}) {
  store.assertBoardReadable();
  if (!Array.isArray(taskIds) || taskIds.length === 0 || taskIds.length > MAX_APPLY_IDS) {
    throw new StoreError('INVALID_TASK_IDS', `Informe de 1 a ${MAX_APPLY_IDS} taskIds.`, 400);
  }
  const ids = [];
  for (const id of taskIds) {
    if (typeof id !== 'string') {
      throw new StoreError('INVALID_TASK_IDS', 'taskIds deve conter apenas strings.', 400);
    }
    if (!ids.includes(id)) ids.push(id);
  }

  const detection = await detectDivergence(store, { actor });
  const byId = new Map(detection.proposals.map((p) => [p.taskId, p]));
  const applied = [];
  const skipped = [];
  const items = [];

  for (const id of ids) {
    if (!TASK_ID_RE.test(id)) {
      skipped.push({ taskId: id.slice(0, 80), reason: 'ID de tarefa inválido.' });
      continue;
    }
    const proposal = byId.get(id);
    if (!proposal) {
      skipped.push({
        taskId: id,
        reason: store.getTask(id)
          ? 'Sem proposta para este card (sem evidência no git ou transição ilegal).'
          : 'Tarefa desconhecida.',
      });
      continue;
    }

    const before = store.getTask(id);
    const boardLaneBefore = before.meta?.boardLane || null;
    const written = [];
    let current = proposal.fromStatus;
    let failure = null;
    if (proposal.files.length) {
      try {
        store.updateTask(id, { files: proposal.files }, { actor });
      } catch (err) {
        failure = errReason(err);
      }
    }
    for (const step of proposal.path) {
      try {
        store.moveTask(id, { toStatus: step, actor, ignoreDependencies: true });
        current = step;
      } catch (err) {
        failure = errReason(err);
        break;
      }
    }
    if (current === proposal.fromStatus) {
      if (before.filesPending && !store.getTask(id).filesPending) store.updateTask(id, { files: [`TBD: ${before.filesPending}`] }, { actor });
      skipped.push({ taskId: id, reason: failure || 'Nenhuma transição aplicada.' });
      continue;
    }

    for (const ev of proposal.acEvidence) {
      try {
        store.toggleAc(id, ev.index, { done: false, evidence: ev.evidence, actor });
        written.push({ index: ev.index, evidence: ev.evidence });
      } catch {
        // evidence is best-effort; the status move already happened and is logged
      }
    }
    const hashes = proposal.commits.map((c) => c.hash.slice(0, 7)).join(', ');
    try {
      appendLog(store, id, `reconciliado com git: ${hashes}`);
    } catch {
      // best-effort: the move already happened; keep it in the undo record instead of aborting the batch
    }

    items.push({ taskId: id, fromStatus: proposal.fromStatus, toStatus: current, boardLaneBefore, written, hashes, filesPendingBefore: before.filesPending || null });
    applied.push({
      taskId: id,
      fromStatus: proposal.fromStatus,
      toStatus: current,
      commits: proposal.commits.map((c) => c.hash),
      ...(failure ? { partial: true, reason: failure } : {}),
    });
  }

  let undoToken = null;
  if (items.length > 0) {
    undoToken = randomBytes(16).toString('hex');
    saveUndoRecord(store, {
      token: undoToken,
      root: store.rootDir,
      createdAt: new Date().toISOString(),
      actor,
      items,
    });
    store.recordActivity({
      actor,
      type: 'reconciled',
      message: `Reconciliado com git: ${items.map((i) => i.taskId).join(', ')}`.slice(0, 300),
    });
  }
  return { applied, skipped, undoToken };
}

/**
 * Restores the statuses (and the AC evidence it wrote) captured by applyReconciliation.
 */
export function undoReconciliation(store, undoToken, { actor = 'reconcile' } = {}) {
  if (typeof undoToken !== 'string' || !TOKEN_RE.test(undoToken)) {
    throw new StoreError('INVALID_UNDO_TOKEN', 'undoToken inválido.', 400);
  }
  store.assertBoardReadable(); // before anything: a failed undo would still use up the token
  const record = undoMemory.get(undoToken) || loadUndoFile(store)[undoToken];
  if (!record || record.root !== store.rootDir) {
    throw new StoreError('UNDO_NOT_FOUND', 'Token de desfazer não encontrado ou expirado.', 404);
  }

  const restored = [];
  const skipped = [];
  for (const item of record.items) {
    const task = store.getTask(item.taskId);
    if (!task) {
      skipped.push({ taskId: item.taskId, reason: 'Tarefa não existe mais.' });
      continue;
    }
    if (task.status !== item.toStatus) {
      skipped.push({ taskId: item.taskId, reason: 'O status mudou depois da reconciliação; nada desfeito.' });
      continue;
    }
    try {
      let status = task.status;
      while (status !== item.fromStatus) {
        const next = BACK_STEP[status];
        if (!next) throw new StoreError('INVALID_TRANSITION', 'Caminho de volta indisponível.', 422);
        const opts = { toStatus: next, actor };
        if (next === 'PLANNING' && item.boardLaneBefore) opts.toLane = item.boardLaneBefore;
        store.moveTask(item.taskId, opts);
        status = next;
      }
      for (const w of item.written || []) {
        const ac = store.getTask(item.taskId)?.acceptanceCriteria?.[w.index];
        if (ac && !ac.done && ac.evidence === w.evidence) {
          store.toggleAc(item.taskId, w.index, { done: false, evidence: '', actor });
        }
      }
      if (item.filesPendingBefore && status === 'PLANNING') store.updateTask(item.taskId, { files: [`TBD: ${item.filesPendingBefore}`] }, { actor });
      appendLog(store, item.taskId, `reconciliação com git desfeita (${item.hashes})`);
      restored.push({ taskId: item.taskId, status: item.fromStatus });
    } catch (err) {
      skipped.push({ taskId: item.taskId, reason: errReason(err) });
    }
  }

  dropUndoRecord(store, undoToken);
  if (restored.length > 0) {
    store.recordActivity({
      actor,
      type: 'reconcile_undone',
      message: `Reconciliação desfeita: ${restored.map((r) => r.taskId).join(', ')}`.slice(0, 300),
    });
  }
  return { restored, skipped };
}
