// Self-tracking: turns facts the hub can observe (git, files on disk, recorded gate exit codes, agent
// dispatches) into events on the cards, and moves cards at most to IN_REVIEW.
//   verified = seen by the hub itself · claim = said by an agent
// Storage is .specs/logs/hub/ (git-ignored: events hold local paths).
// Zero dependencies — Node.js v24 native ESM.

import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { diagnose } from './keeper.mjs';
import { LOG_FORMAT, gitStatus, matchCommit, parseGitLog, patchIds, runGit } from './reconcile.mjs';
import { redactSecrets } from './runner.mjs';
import { scopeMatch } from './scope.mjs';
import { READ_ONLY_AGENTS } from './state-machine.mjs';
import { StoreError, TASK_ID_RE, atomicWriteFile, renameWithRetry } from './store.mjs';

const MAX_EVENTS = 4000;
const MAX_FILES_SCANNED = 5000;
const MAX_FILES_PER_EVENT = 40;
const MAX_WORKTREES = 12;
const MAX_NEW_COMMITS = 50;
const MERGE_WINDOW_MS = 10 * 60_000;
export const AGENT_TTL_MS = 6 * 3600_000;
export const QUIET_MS = 30 * 60_000; // without a sign for this long, nobody can say it is working
const STOPPED_MIN_MS = 5 * 60_000; // no complete scan for this long, or for 4 intervals if longer: tracking stopped
const DISPATCH_TTL_MS = 10 * 60_000; // a dispatch that never started was refused
const FRESH_DISPATCH_MS = 60_000; // a start takes a recent dispatch before an older one that may never start
const COPY_WINDOW_MS = 10_000; // between a late answer and the line the hook wrote to the spool instead
const MAX_DISPATCH_IDS = 200;
const CLOSED_RE = /^(COMMITTED|SHIPPED|CANCELLED|SUPERSEDED)/;
const MAX_SPOOL_BYTES = 1024 * 1024;
const LOCK_STALE_MS = 120_000; // the holder rewrites its lock on every scan; its PID alone may be another program by now
const LOCK_LOST = Symbol('lock lost');
const MAX_AGENTS = 200;
const MAX_SEEN = 5000;
const SEEN_TTL_MS = 24 * 3600_000;
const MAX_COMMITS_KEPT = 10_000; // two entries for each commit
const CLOCK_SLACK_MS = 60_000; // git dates have no milliseconds, and clocks drift
// The short texts of an agent: what it was asked and how it says it ended. Kept only in the state file, never in an event.
export const TEXT_TTL_MS = 30 * 24 * 3600_000;
export const NOTE_CHARS = 80;
const TEXT_CHARS = { title: 80, goal: 240, summary: 300, userDecision: 300 };
const MAX_TEXTS = 200;
const MAX_RAW_TEXT = 4000;
// Besides what redactSecrets knows. Same list as in .claude/hooks/hub-events.mjs, which runs alone in other projects.
const PRIVATE_PATTERNS = [
  /\beyJ[\w-]{8,}(?:\.[\w-]+)*/g,
  /\b(?:sk|pk|rk|hf|npm|glpat|sbp)[-_](?=[\w-]{0,80}\d)[\w-]{16,}/g,
  /\b(whsec_)[\w+/=-]{8,}/g,
  /\bSG\.[\w-]{10,}\.[\w-]{10,}/g, // SendGrid
  /\b(?:bot)?\d{6,12}:[\w-]{30,}/g, // Telegram
  /\b(?:hooks\.slack(?:-gov)?\.com|discord(?:app)?\.com\/api\/webhooks|[\w.-]{0,60}webhook\.office\.com)\/\S+/gi,
  /([?&;#][\w.-]{0,40}(?:sig|signature|token|key|secret|credential|password|pass|auth|code|hmac|hash)[\w.-]{0,20}=)[^\s&#"'<>]+/gi, // signed address
  /\b((?:[Bb]asic|BASIC)\s{1,3})(?=[A-Za-z0-9+/]{0,200}(?:[\d=+/]|[a-z][A-Z]))[A-Za-z0-9+/=]{6,}/g,
  /(--?(?:password|passwd|pass|pwd|token|secret|api-?key)[ =]\s{0,3})(?:"[^"\n]*"?|'[^'\n]*'?|\S+)/gi,
  /(\b(?:mysql\w*|mariadb[\w-]*|sshpass|mongo\w*|docker login)\b[^\n]{0,200}?\s-p\s?)(?:"[^"\n]*"?|'[^'\n]*'?|\S+)/gi,
  /(\b(?:redis-cli\b[^\n]{0,200}?\s-a|curl\b[^\n]{0,200}?\s-u)\s?)(?:"[^"\n]*"?|'[^'\n]*'?|\S+)/gi,
  /([\w.-]{0,40}pass(?:phrase|code|word|wd)?\w{0,20}\s?=\s?|\bpass(?:phrase|code)?\s?:\s?(?!\d{1,4}\b))(?:"[^"\n]*"?|'[^'\n]*'?|[^\s,;]+)/gi,
  // A password said in a sentence may have several words: hidden up to the end of the clause.
  /(\b(?:senhas?|segredos?|password|passphrase|passcode)\b[^\n.;:=]{0,60}?(?:\s{0,3}[:=]\s{1,3}|\s(?:é|eh|is|era|was|será|foi|para|to)\s{1,3}))[^\n]+?(?=[.;,](?:\s|$)|\n|$)/gi,
  /((?:senhas?|segredos?|chaves?|credencia(?:l|is))\s{0,3}[:=]\s{0,3})[^\s,;]+/gi,
  /(\b(?:chave|passwd|pwd|secret|token|api[ _-]?key|credential|credencial)\b[^\n.;:=]{0,60}?\s(?:é|eh|is|era|was|será)\s{1,3})[^\s,;]{3,}/gi,
  /(\b(?:senha|segredo|password|passwd|pwd|secret|token|api[ _-]?key|credential|credencial)\s{1,3}(?=\S{0,200}\d))[^\s,;]{3,}/gi,
  /(\b(?:senha|segredo|password|passphrase|passcode)\b[^\n.;]{0,60}?\s)(?!task-|@)(?=\S{0,200}[A-Za-z])(?=\S{0,200}(?:\d|[@#$%!&*]\w))\S{5,}/gi,
  /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, // session ids, and keys of the same form
  /[\w.+-]{1,64}@(?:[\w-]{1,63}\.){1,5}[A-Za-z]{2,}/g, // e-mail
  /\b[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-?\d{2}\b/gi, // CNPJ, with letters too
  /(\b(?:ag[êe]ncia|ag|conta(?:\s(?:corrente|poupan[çc]a|banc[áa]ria))?|c\/c|cc|account|pix)\b\.?\s{0,3}(?:n[o.]{0,2}\s{1,3}|[:=-]\s{0,3}|é\s{1,3})?)(?:\d[\d.-]{2,}[\dX]|\d+-[\dX])(?![\w])/gi, // bank branch and account
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,}/g, // IBAN
  /(?<!\d)(?:\d{10}(?!\d)|\d(?:[ .-]?\d){10,})/g, // CPF, CNPJ, card and phone numbers without their usual marks
  /(?:\+\d{1,3}[ .-]?)?\(\d{2,3}\)\s{0,2}\d{4,5}[ .-]?\d{4}\b/g, // phone
  /\+\d(?:[ .-]?\d){7,14}/g,
  /(?<!\d)(?:\d{2}[ .-])?(?:9\d{4}-\d{4}|(?<=\d{2}[ .-])\d{4}-\d{4})(?!\d)/g,
  /\bfile:\/\/\S+/gi,
  /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?:[^\s"'<>|`]| (?=[^\s"'<>|`]*[\\/]))*/g, // C:\x y\z
  /(?<![\\\w])\\\\[^\s"'<>|`]+/g, // \\server\share
  /((?:^|[\s"'`(=:,;[<>|]))(?:~\/|\/(?:home|Users|root|tmp|etc|var|opt|usr|mnt)\b|\/(?!api\/)[\w.@+-]+\/)[^\s"'<>|`)]*/g, // /home/x, but not the route /api/x
];
export const DRAFT_LABEL = 'rascunho';

export const AGENT_RE = /^@?[a-z0-9][a-z0-9-]{0,60}$/;
const HANDOFF_STATUSES = new Set(['DONE', 'DONE_WITH_CONCERNS', 'NEEDS_HELP', 'BLOCKED']);
const ACTIVE = new Set(['IN_PROGRESS', 'IN_REVIEW', 'READY_TO_COMMIT', 'BLOCKED']);
export const REVIEWERS = new Set([...READ_ONLY_AGENTS, '@qa-engineer']);
const FORWARD = ['PLANNING', 'IN_PROGRESS', 'IN_REVIEW'];
// The hub's own bookkeeping and the cards themselves are not product work.
const IGNORED_RE =
  /^(\.specs\/(tasks|hub|logs|harness)\/|\.specs\/(STATE|ROADMAP)\.md$|\.gstack\/|\.git\/)|(^|\/)node_modules\//;

const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const samePath = (a, b) => {
  const n = (p) => resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};
const inside = (root, p) => {
  const rel = relative(resolve(root), resolve(p));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/** For a linked worktree returns the path of its main checkout; otherwise null. */
export function mainCheckoutOf(dir) {
  try {
    const dotGit = join(dir, '.git');
    if (!lstatSync(dotGit).isFile()) return null;
    const m = readFileSync(dotGit, 'utf8').trim().match(/^gitdir:\s*(.+)$/i);
    const gitDir = m ? resolve(dir, m[1].trim()) : '';
    const worktrees = dirname(gitDir);
    return basename(worktrees) === 'worktrees' ? dirname(dirname(worktrees)) : null;
  } catch {
    return null;
  }
}

function parseWorktrees(out) {
  return out
    .split(/\r?\n\r?\n/)
    .map((block) => {
      const get = (k) => (block.match(new RegExp(`^${k} (.+)$`, 'm')) || [])[1]?.trim() || null;
      return {
        path: get('worktree'),
        head: get('HEAD'),
        branch: get('branch')?.replace(/^refs\/heads\//, '') || null,
        skip: /^(bare|prunable)/m.test(block),
      };
    })
    .filter((w) => w.path && !w.skip)
    .slice(0, MAX_WORKTREES);
}

function parseStatus(out) {
  const files = [];
  const parts = out.split('\0');
  for (let i = 0; i < parts.length && files.length < MAX_FILES_SCANNED; i += 1) {
    if (parts[i].length < 4) continue;
    const code = parts[i].slice(0, 2);
    files.push({ code, path: parts[i].slice(3) });
    if (/[RC]/.test(code)) i += 1; // the next field is the old name
  }
  return files;
}

/** Folders that sum up a list of paths, used as the scope of a draft card. */
function summarizePaths(paths) {
  if (paths.length <= 10) return [...paths];
  const dirs = new Set(
    paths.map((p) => {
      const seg = p.split('/');
      return seg.length === 1 ? p : `${seg.slice(0, Math.min(2, seg.length - 1)).join('/')}/**`;
    }),
  );
  return [...dirs].slice(0, 20);
}

/** What the hub writes in the draft of a branch. A draft that still says exactly this was not touched by anybody. */
const cleanWhere = (where) => String(where ?? '').replace(/[\r\n\0]+/g, ' ').trim();
const draftText = (where) => {
  const safe = cleanWhere(where);
  return {
    title: `Trabalho sem card em ${safe}`,
    problem: `O Hub viu arquivos alterados em ${safe} que nenhum card aberto declara em Files.`,
    proof: `git status em ${safe}`,
    acceptanceCriteria: ['Este trabalho está ligado a um card existente, ou este card descreve o que ele entrega'],
    approach: 'Ligar os arquivos ao card certo (campo Files) e arquivar este rascunho, ou completar este card.',
  };
};
const placeOf = (wt) => cleanWhere(wt.branch || basename(wt.path));

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/** One short line of free text, without control characters and with what looks private hidden. */
export function cleanAgentText(value, max) {
  if (typeof value !== 'string') return '';
  // One form for each letter first: a full-width key is still a key. Some letters grow, so it is cut before and after.
  let text = value.slice(0, MAX_RAW_TEXT + 1).normalize('NFKC').replace(/[\p{Cf}\p{Cs}]/gu, '').replace(/[^\P{Cc}\n]/gu, ' ');
  if (text.length > MAX_RAW_TEXT || value.length > MAX_RAW_TEXT) text = text.slice(0, MAX_RAW_TEXT).replace(/\S*$/, ''); // never half a key
  // redactSecrets takes the "sk-" inside "task-..." for the start of a key: split there while it looks.
  text = redactSecrets(text.replace(/(?<=[A-Za-z0-9])sk-/g, 'sk\0-')).replaceAll('\0', '');
  for (const pattern of PRIVATE_PATTERNS) text = text.replace(pattern, (_, kept) => `${typeof kept === 'string' ? kept : ''}[REDACTED]`);
  text = text.replace(/[A-Za-z0-9_+=]{24,}/g, (run) => (/\d/.test(run) && /[A-Za-z]/.test(run) ? '[REDACTED]' : run)); // looks like a key
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, max).join('');
}

/** The known texts of an agent or dispatch, checked again; those that are empty are left out. */
export const cleanAgentTexts = (from) =>
  Object.fromEntries(Object.entries(TEXT_CHARS).map(([name, max]) => [name, cleanAgentText(from?.[name], max)]).filter(([, text]) => text));

/** False too for a date that is missing or ahead of the clock: a text without a known age is not kept. */
export function isTextFresh(at, now) {
  const age = now - Date.parse(at);
  return age < TEXT_TTL_MS && age > -CLOCK_SLACK_MS;
}

/** Are the logs of this project kept out of git? Read from its own .gitignore; in doubt, no. */
export function logsIgnored(root) {
  let lines;
  try {
    lines = readFileSync(join(root, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
  } catch {
    return false;
  }
  // A line that takes something back into git: harmless only when it is the plain name of some other file.
  if (lines.some((l) => l.startsWith('!') && (!/^![\w.-]+$/.test(l) || /^!(\.specs|logs|hub|tracker-state\.json|agent-spool\.jsonl)$/i.test(l)))) return false;
  return lines.some((l) => ['.specs', '.specs/logs', '.specs/logs/hub'].includes(l.replace(/^\//, '').replace(/\/\*{0,2}$/, '')));
}

/** A path that starts at a home folder, a variable or an address: this hub does not know where it leads, so it is never of a project. */
export const startsElsewhere = (p) => /^(?:~(?:[\w.-]*(?=[\\/]))?|%\w+%|\$(?:env:)?\w+|\$\{[\w:]+\})(?:[\\/]|$)|^file:|^[a-z][\w+.-]+:\/\//i.test(p);

/** An id sent by the hook, safe to store and to use as a key. */
const ident = (v, max) => (typeof v === 'string' && /^[\w.:-]+$/.test(v) && !v.startsWith('__') ? v.slice(0, max) : '');

/**
 * `lastToolAt` tells when an agent last used a tool, or null: the tracker itself only hears of starts and ends.
 * `route` takes an event read from this project's spool that belongs to another one, and says so.
 * @param {{ store: any, staleAfterMs?: number, now?: () => number, onChange?: (reason: string) => void, route?: (event: object, ts: string) => boolean, lastToolAt?: (agentId: string) => string | null }} options
 */
export function createTracker({ store, staleAfterMs = 24 * 3600_000, now = Date.now, onChange = () => {}, route = () => false, lastToolAt = () => null }) {
  const root = store.rootDir;
  const dir = join(root, '.specs', 'logs', 'hub');
  const eventsPath = join(dir, 'events.jsonl');
  const statePath = join(dir, 'tracker-state.json');
  const copyPath = join(dir, 'tracker-state.last-good.json');
  const DAMAGED_PREFIX = 'tracker-state.json.corrupt-';
  const lockPath = join(dir, 'tracker.lock');
  const spoolPath = join(dir, 'agent-spool.jsonl');

  /** @type {Map<string, any>} */
  let events = new Map();
  let state = null;
  let damaged = false; // the state file holds something unreadable: it is set aside before the next save
  let copied = null; // what the last good copy holds
  let timer = null;
  let scanning = null;
  let holdsLock = false;
  let appended = 0;
  let mode = 'idle'; // idle | active | passive | unavailable
  let reason = null;
  let lastScanAt = null;
  let scanEveryMs = 0;
  let watchingSince = null; // from here on a complete scan is expected
  let passiveSince = null;

  // ---- persistence ----
  /** The object saved in a file; null when there is no file, undefined when what it holds is damaged. Any other failure throws: the file may be fine. */
  function readSaved(path) {
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
    try {
      const saved = JSON.parse(text);
      return kindOf(saved) === 'object' ? saved : undefined;
    } catch {
      return undefined;
    }
  }

  /** Throws, leaving the state as it was, when the file cannot be read now: starting empty would erase it at the next save. */
  function load() {
    events = new Map();
    try {
      for (const line of readFileSync(eventsPath, 'utf8').split('\n')) {
        if (!line) continue;
        try {
          const e = JSON.parse(line);
          if (e?.id) events.set(e.id, e); // a later line with the same id replaces the earlier one
        } catch {
          // a torn line never hides the others
        }
      }
    } catch {
      // no events yet
    }
    trim();
    let saved = readSaved(statePath);
    const isDamaged = saved === undefined;
    saved ??= readSaved(copyPath); // damaged, erased, or set aside by a hub that stopped before writing the new one
    damaged = isDamaged;
    const empty = {
      worktrees: {}, gates: {}, cardWorktree: {}, agents: {}, pending: [], hold: {}, drafts: {}, ignoredPaths: [], keeperOff: [],
      done: {}, // agent id -> cards it had: a resumed agent comes back without a dispatch
      texts: {}, // agent id -> its short texts, the dispatch they came from and whether that is certain
      dispatchIds: [], // already counted or reported as failed: a later copy does not wait again
      seen: {}, // "worktree|path" -> when this hub last saw it change
      claims: [], // finished agents whose files the next scan has to confirm
      since: now(), // first scan: commits older than this are part of the baseline
      commits: [], // hashes and patch ids already counted, in any worktree
      undoneCommits: [], // hashes and patch ids whose effect somebody undid: never counted again
      closedDrafts: [], // drafts this hub archived; one that is open again was brought back by the user
    };
    const usable = Object.entries(saved ?? {}).filter(([name, v]) => !Object.hasOwn(empty, name) || kindOf(v) === kindOf(empty[name]));
    state = { ...empty, ...Object.fromEntries(usable) };
    state.agents = Object.fromEntries(Object.entries(state.agents).filter(([, a]) => kindOf(a) === 'object').map(([key, a]) => [key, { ...a, taskIds: Array.isArray(a.taskIds) ? a.taskIds : [] }]));
    dropOldTexts();
    // Agents an earlier version saw start.
    const unnumbered = Object.entries(state.agents).filter(([, a]) => !a.number);
    for (const [key, a] of unnumbered.sort(([, a], [, b]) => (Date.parse(a.startedAt) || 0) - (Date.parse(b.startedAt) || 0))) a.number = numberFor(a.agent, key);
    // Earlier versions kept one draft for each worktree, under its path.
    state.drafts = Object.fromEntries(
      Object.entries(state.drafts)
        .filter(([, d]) => d && typeof d === 'object' && !Array.isArray(d))
        .map(([key, d]) => (d.taskId ? [d.taskId, { worktree: key, paths: d.paths, files: d.files }] : [key, d])),
    );
  }

  function trim() {
    while (events.size > MAX_EVENTS) events.delete(events.keys().next().value);
  }

  function saveState() {
    mkdirSync(dir, { recursive: true });
    if (damaged) {
      if (existsSync(statePath)) renameWithRetry(statePath, join(dir, `${DAMAGED_PREFIX}${new Date(now()).toISOString().replace(/[:.]/g, '-')}`));
      damaged = false;
    }
    const text = JSON.stringify(state);
    atomicWriteFile(statePath, text);
    if (text === copied) return;
    try {
      atomicWriteFile(copyPath, text); // only now: a crash while saving finds the one before
      copied = text;
    } catch {
      // the state itself is saved; the copy is tried again at the next save
    }
  }

  /** The damaged files set aside may hold short texts, so they are kept no longer than those. */
  function dropOldDamaged() {
    for (const f of readdirSync(dir)) {
      try {
        if (f.startsWith(DAMAGED_PREFIX) && !(now() - statSync(join(dir, f)).mtimeMs < TEXT_TTL_MS)) unlinkSync(join(dir, f));
      } catch {
        // open somewhere: tried again at the next scan
      }
    }
  }

  /** For a view: what can be shown is shown, also while the state file cannot be read. */
  function loadForView() {
    try {
      if (!state) load();
    } catch {
      // the next scan or event tries again, and says so
    }
  }

  function write(event) {
    mkdirSync(dir, { recursive: true });
    events.delete(event.id);
    events.set(event.id, event);
    trim();
    appendFileSync(eventsPath, `${JSON.stringify(event)}\n`, 'utf8');
    appended += 1;
    if (appended > MAX_EVENTS) {
      atomicWriteFile(eventsPath, `${[...events.values()].map((e) => JSON.stringify(e)).join('\n')}\n`);
      appended = 0;
    }
    return event;
  }

  /**
   * source: files | git | gate | agent | keeper. `change` = { from, to } when the event moved the card;
   * `patch` = { before, after } when it edited the card.
   */
  function record({ taskId = null, source, type, verified, summary, evidence = {}, change = null, patch = null, note = null, ts = null }) {
    const at = ts || new Date(now()).toISOString();
    if (source === 'files' && !change) {
      const last = [...events.values()].reverse().find((e) => e.taskId === taskId && e.source === 'files');
      if (last && last.type === type && !last.undoneAt && last.evidence.worktree === evidence.worktree && now() - Date.parse(last.ts) < MERGE_WINDOW_MS) {
        const files = [...new Set([...(last.evidence.files || []), ...(evidence.files || [])])].slice(0, MAX_FILES_PER_EVENT);
        const total = Math.max(files.length, last.evidence.total || 0);
        return write({ ...last, ts: at, summary: describeFiles(total, evidence.branch), evidence: { ...last.evidence, files, total } });
      }
    }
    return write({
      id: `ev-${now().toString(36)}-${randomBytes(4).toString('hex')}`,
      ts: at, taskId, source, type, verified: Boolean(verified), summary, evidence, change, patch, note, undoneAt: null,
    });
  }

  const describeFiles = (n, branch) => `${n} ${n === 1 ? 'arquivo alterado' : 'arquivos alterados'}${branch ? ` em ${branch}` : ''}`;

  // ---- cards ----
  const isDraft = (t) => (t.meta?.labels || []).includes(DRAFT_LABEL);
  const openCards = () =>
    store.listTasks().filter((t) => !t.meta?.archived && (t.status === 'PLANNING' || ACTIVE.has(t.status)));

  /** Which card does this path belong to? Returns { task } | { candidates } | {}. */
  function attribute(path, cards) {
    const hits = cards.map((task) => ({ task, score: scopeMatch(task.files, path) })).filter((h) => h.score >= 0);
    const real = hits.filter((h) => !isDraft(h.task));
    const pool = real.length ? real : hits;
    const active = pool.filter((h) => ACTIVE.has(h.task.status));
    const chosen = active.length ? active : pool;
    if (!chosen.length) return {};
    const top = Math.max(...chosen.map((h) => h.score));
    const best = chosen.filter((h) => h.score === top);
    return best.length === 1 ? { task: best[0].task } : { candidates: best.map((h) => h.task.id) };
  }

  /** Moves a card forward through the store's own state machine, never beyond IN_REVIEW. */
  function advance(taskId, target, source) {
    const task = store.getTask(taskId);
    if (!task || isDraft(task) || task.meta?.archived) return {};
    const held = state.hold[taskId];
    if (held) {
      if (held.status === task.status && held.source === source) return { note: 'Movimento desfeito antes; aguardando você ou outra fonte.' };
      delete state.hold[taskId];
    }
    const from = FORWARD.indexOf(task.status);
    const to = FORWARD.indexOf(target);
    if (from < 0 || to <= from) return {};
    let current = task.status;
    try {
      for (let i = from + 1; i <= to; i += 1) {
        store.moveTask(taskId, { toStatus: FORWARD[i], actor: 'hub', ignoreDependencies: true });
        current = FORWARD[i];
      }
    } catch (err) {
      const why = err instanceof StoreError ? err.message : 'falha ao mover';
      return current === task.status
        ? { note: `Card não movido: ${why}` }
        : { change: { from: task.status, to: current }, note: `Parou em ${current}: ${why}` };
    }
    return { change: { from: task.status, to: current } };
  }

  // ---- observers ----
  function signature(wtPath, f) {
    try {
      const st = statSync(join(wtPath, f.path));
      return `${Math.round(st.mtimeMs)}:${st.size}`;
    } catch {
      return 'gone';
    }
  }

  /** `existed` leaves out cards that are newer than the work. */
  function recordFiles(paths, wt, unowned, existed = () => true) {
    const cards = openCards();
    const byCard = new Map();
    const ambiguous = new Map();
    for (const path of paths) {
      const hit = attribute(path, cards);
      if (hit.task && !existed(hit.task)) continue;
      if (hit.task) byCard.set(hit.task.id, [...(byCard.get(hit.task.id) || []), path]);
      else if (hit.candidates) {
        const key = hit.candidates.join(' ');
        ambiguous.set(key, { candidates: hit.candidates, paths: [...(ambiguous.get(key)?.paths || []), path] });
      } else unowned.push(path);
    }
    const evidence = (list) => ({ files: list.slice(0, MAX_FILES_PER_EVENT), total: list.length, worktree: wt.path, branch: wt.branch });
    for (const [taskId, list] of byCard) {
      state.cardWorktree[taskId] = wt.path;
      const moved = advance(taskId, 'IN_PROGRESS', 'files');
      record({ taskId, source: 'files', type: 'files_changed', verified: true, summary: describeFiles(list.length, wt.branch), evidence: evidence(list), ...moved });
    }
    for (const { candidates, paths: list } of ambiguous.values()) {
      record({
        source: 'files', type: 'ambiguous', verified: true, summary: describeFiles(list.length, wt.branch),
        evidence: { ...evidence(list), candidates }, note: `Mais de um card declara estes arquivos: ${candidates.slice(0, 5).join(', ')}. Nenhum foi movido.`,
      });
    }
  }

  const recordCommit = (task, commit, evidence, wt, extra = {}) =>
    record({ taskId: task.id, source: 'git', type: 'commit', verified: true, summary: `Commit ${commit.short} em ${wt.branch || 'HEAD'}: ${evidence.subject}`, evidence, ts: commit.date || null, ...extra });

  function recordCommits(commits, wt, unowned) {
    const board = store.readBoard();
    const byHub = board.activity.filter((a) => a.type === 'task_committed' && a.commit);
    const movedToCommitted = board.activity.filter((a) => a.type === 'status_changed' && /→ COMMITTED$/.test(a.message));
    for (const commit of [...commits].reverse()) {
      const product = commit.files.filter((f) => !IGNORED_RE.test(f));
      const evidence = { hash: commit.hash, patchId: commit.patchId, subject: redactSecrets(commit.subject), branch: wt.branch, worktree: wt.path, files: product.slice(0, MAX_FILES_PER_EVENT), total: product.length };
      // A card written by hand has no recorded creation time; its file date changes with every edit, so it is not used.
      const existed = (t) => commit.authored >= (Date.parse(board.tasks[t.id]?.createdAt) || 0) - CLOCK_SLACK_MS;
      const names = (t) => existed(t) && matchCommit(t, commit, 0)?.confidence === 'high';
      const committed = byHub.filter((a) => commit.hash.startsWith(a.commit)).map((a) => store.getTask(a.taskId)).filter(Boolean);
      let named = committed.length ? committed : openCards().filter(names);
      if (!named.length) named = store.listTasks().filter((t) => ['COMMITTED', 'SHIPPED'].includes(t.status) && names(t));
      if (named.length) {
        for (const task of named) {
          state.cardWorktree[task.id] = wt.path;
          // The commit says which files an undetailed card was about.
          let patch = null;
          if (task.filesPending && product.length) {
            const { files } = store.updateTask(task.id, { files: summarizePaths(product) }, { actor: 'hub' });
            patch = { before: { files: [`TBD: ${task.filesPending}`] }, after: { files } };
          }
          const moved = product.length ? advance(task.id, 'IN_REVIEW', 'git') : {};
          recordCommit(task, commit, evidence, wt, { patch, ...moved });
        }
        continue;
      }
      const left = [];
      recordFiles(product, wt, left, existed);
      // The message names no card, but one that covers these files was committed around the same time and has no commit yet.
      const hasCommit = (t) => [...events.values()].some((e) => e.taskId === t.id && e.type === 'commit' && e.evidence?.hash !== commit.hash);
      const near = (a) => Math.abs(Date.parse(a.ts) - commit.ts) < MERGE_WINDOW_MS;
      const recent = [...new Set(movedToCommitted.filter(near).map((a) => a.taskId))].map((id) => store.getTask(id)).filter((t) => ['COMMITTED', 'SHIPPED'].includes(t?.status) && !hasCommit(t));
      const covers = (t, f) => scopeMatch(t.files, f) >= 0;
      for (const t of recent.filter((c) => left.some((f) => covers(c, f)))) recordCommit(t, commit, evidence, wt);
      unowned.push(...left.filter((f) => !recent.some((t) => covers(t, f))));
    }
  }

  function recordGates(wt) {
    const file = join(wt.path, '.specs', 'logs', 'gate-results.jsonl');
    if (!existsSync(file)) {
      state.gates[wt.path] ??= '';
      return;
    }
    const since = state.gates[wt.path];
    let latest = since || '';
    for (const line of readFileSync(file, 'utf8').split('\n').slice(-200)) {
      let r;
      try {
        r = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof r?.finishedAt !== 'string' || typeof r.gate !== 'string' || r.finishedAt <= (since || '')) continue;
      if (r.finishedAt > latest) latest = r.finishedAt;
      if (since === undefined) continue; // baseline
      const cards = openCards().filter((t) => ACTIVE.has(t.status) && !isDraft(t) && state.cardWorktree[t.id] && samePath(state.cardWorktree[t.id], wt.path));
      const base = {
        source: 'gate', type: 'gate', verified: true, ts: r.finishedAt,
        summary: `Gate ${r.gate.slice(0, 60)}: ${r.pass ? 'passou' : 'falhou'} (exit ${r.exitCode ?? '?'})`,
        evidence: { gate: r.gate.slice(0, 60), command: redactSecrets(String(r.command || '')).slice(0, 200), exitCode: r.exitCode ?? null, pass: r.pass === true, durationMs: Number(r.durationMs) || null, worktree: wt.path },
      };
      if (cards.length) for (const t of cards) record({ ...base, taskId: t.id });
      else record(base);
    }
    state.gates[wt.path] = latest;
  }

  /** Is this the draft of `where`, with nothing written by anybody else? One somebody edited is theirs now. */
  function isUntouchedDraft(t, where) {
    const text = draftText(where);
    const known = state.drafts[t.id];
    const [ac, ...more] = t.acceptanceCriteria;
    return isDraft(t) && t.status === 'PLANNING' && !t.lock && t.title === text.title && t.problem === text.problem
      && t.proof === text.proof && t.approach === text.approach
      && !t.meta?.assignee && !t.meta?.schedule && !(t.meta?.dependsOn?.length)
      && (t.meta?.labels || []).length === 1
      && ac?.text === text.acceptanceCriteria[0] && !ac.done && !ac.evidence && !more.length
      && (!known || JSON.stringify(t.files) === JSON.stringify(known.files));
  }

  function upsertDraft(paths, wt) {
    const fresh = [...new Set(paths)].filter((p) => !state.ignoredPaths.includes(`${wt.path}|${p}`));
    if (!fresh.length) return;
    const where = placeOf(wt);
    // Found by what it says, not by the tracking state, which may have been deleted: one draft for each branch.
    const drafts = store.listTasks().filter((t) => isUntouchedDraft(t, where));
    const open = drafts.find((t) => !t.meta.archived && !state.closedDrafts.includes(t.id));
    const closed = open ? null : drafts.find((t) => t.meta.archived && state.closedDrafts.includes(t.id));
    const before = open ? state.drafts[open.id]?.paths || open.files : [];
    const all = [...new Set([...before, ...fresh])].slice(0, 500);
    const files = summarizePaths(all);
    const evidence = { files: fresh.slice(0, MAX_FILES_PER_EVENT), total: fresh.length, worktree: wt.path, branch: wt.branch };
    let card;
    if (closed) {
      store.unarchiveTask(closed.id, { actor: 'hub' });
      state.closedDrafts = state.closedDrafts.filter((id) => id !== closed.id);
    }
    if (open || closed) card = store.updateTask((open || closed).id, { files }, { actor: 'hub' });
    else {
      card = store.createTask({
        ...draftText(where), actor: 'hub', source: 'Observado pelo Hub no git', labels: [DRAFT_LABEL],
        outOfScope: ['Decidir sozinho o objetivo do trabalho observado'],
        testScope: 'Nenhum: é um rascunho criado por observação.', files,
      });
    }
    state.drafts[card.id] = { worktree: wt.path, paths: all, files: card.files };
    if (open) record({ taskId: card.id, source: 'files', type: 'files_changed', verified: true, summary: describeFiles(fresh.length, wt.branch), evidence });
    else record({ taskId: card.id, source: 'files', type: 'draft_created', verified: true, summary: `Rascunho ${closed ? 'reaberto' : 'criado'}: ${describeFiles(fresh.length, wt.branch)} sem card`, evidence });
  }

  /** Name of the branch where work ends, and the names of all branches; null when git does not say. */
  async function readBranches(worktrees) {
    const out = await runGit(root, ['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads']).catch(() => null);
    if (out === null) return null;
    const names = out.split(/\r?\n/).filter(Boolean);
    return { names, main: ['main', 'master'].find((b) => names.includes(b)) || worktrees[0]?.branch };
  }

  /** Did the work of this draft reach the main branch, by a merge or with the same contents (squash)? */
  async function landed(branch, main, paths) {
    const refs = [`refs/heads/${branch}`, `refs/heads/${main}`];
    const ok = (args) => runGit(root, args).then(() => true, () => false);
    if (await ok(['merge-base', '--is-ancestor', ...refs])) return true;
    return paths.length > 0 && paths.length <= 100 && ok(['--literal-pathspecs', 'diff', '--quiet', ...refs, '--', ...paths]);
  }

  /** Archives the drafts whose work is over: nothing left to commit, and the branch merged or gone. */
  async function closeDrafts(worktrees, branches) {
    if (!branches) return;
    const prefix = draftText('').title;
    for (const t of store.listTasks()) {
      const where = t.title.slice(prefix.length);
      if (t.meta.archived || !t.title.startsWith(prefix) || state.closedDrafts.includes(t.id) || !isUntouchedDraft(t, where)) continue;
      const saved = state.drafts[t.id];
      const wt = worktrees.find((w) => placeOf(w) === where);
      const savedWt = saved?.worktree ? worktrees.find((w) => samePath(w.path, saved.worktree)) : null;
      const wts = [wt, savedWt].filter((w, i, arr) => w && arr.findIndex((x) => x && samePath(x.path, w.path)) === i);
      const pending = wts.flatMap((w) => Object.keys(state.worktrees[w.path]?.files || {}));
      if (pending.some((p) => scopeMatch(t.files, p) >= 0)) continue;
      const draftPaths = saved?.paths || [];
      if (
        savedWt?.branch &&
        savedWt.branch !== where &&
        savedWt.branch !== branches.main &&
        branches.main &&
        branches.names.includes(savedWt.branch) &&
        !(await landed(savedWt.branch, branches.main, draftPaths))
      ) {
        continue;
      }
      let why = null;
      if (!branches.names.includes(where)) why = wt ? null : `${where} não existe mais`;
      else if (where === branches.main) {
        // Here the work is delivered as soon as it is committed; the draft stays a day, so the user can still see it.
        const last = Math.max(Date.parse(t.meta.createdAt) || 0, ...[...events.values()].filter((e) => e.taskId === t.id).map((e) => Date.parse(e.ts) || 0));
        if (now() - last >= staleAfterMs) why = `nada mais a comitar em ${where}`;
      } else if (branches.main && await landed(where, branches.main, state.drafts[t.id]?.paths || [])) why = `${where} já está em ${branches.main}`;
      if (!why) continue;
      assertMine();
      store.archiveTask(t.id, { actor: 'hub' });
      state.closedDrafts = [...state.closedDrafts, t.id].slice(-500);
      delete state.drafts[t.id];
      record({ taskId: t.id, source: 'git', type: 'draft_closed', verified: true, summary: `Rascunho arquivado: ${why}` });
    }
  }

  async function scanWorktree(wt) {
    const before = state.worktrees[wt.path];
    const [statusOut, commitsOut] = await Promise.all([
      gitStatus(wt.path),
      before?.head && wt.head && before.head !== wt.head
        ? runGit(wt.path, ['log', '--no-show-signature', '--no-color', `--max-count=${MAX_NEW_COMMITS}`, '--name-only', LOG_FORMAT, `${before.head}..${wt.head}`]).catch(() => '')
        : '',
    ]);
    const isNew = (c) => !state.commits.includes(c.hash) && !state.undoneCommits.includes(c.hash);
    const unseen = parseGitLog(commitsOut).filter(isNew);
    const ids = await patchIds(wt.path, unseen.map((c) => c.hash));
    assertMine();
    for (const c of unseen) c.patchId = ids.get(c.hash) || null; // merge and empty commits have none; they carry no files, so they move nothing
    store.assertBoardReadable(); // before the baseline moves: the next scan sees the same changes again
    const files = {};
    for (const f of parseStatus(statusOut)) if (!IGNORED_RE.test(f.path)) files[f.path] = signature(wt.path, f);
    const unowned = [];
    const counted = new Set([...state.commits, ...state.undoneCommits]);
    const commits = unseen.filter((c) => !counted.has(c.hash) && !counted.has(c.patchId) && c.authored >= state.since - CLOCK_SLACK_MS);
    if (before) {
      const changed = Object.keys(files).filter((p) => before.files[p] !== files[p]);
      for (const p of [...changed, ...commits.flatMap((c) => c.files)]) state.seen[`${wt.path}|${p}`] = now();
      if (commits.length) recordCommits(commits, wt, unowned);

      if (changed.length) recordFiles(changed, wt, unowned);
      if (unowned.length) upsertDraft(unowned, wt);
    }
    state.commits = [...new Set([...state.commits, ...unseen.flatMap((c) => [c.hash, c.patchId]).filter(Boolean)])].slice(-MAX_COMMITS_KEPT);
    state.worktrees[wt.path] = { head: wt.head, branch: wt.branch, files };
    recordGates(wt);
  }

  function ingestSpool() {
    if (!existsSync(spoolPath)) return;
    const taken = `${spoolPath}.reading`;
    try {
      renameSync(spoolPath, taken);
      if (statSync(taken).size <= MAX_SPOOL_BYTES) {
        for (const line of readFileSync(taken, 'utf8').split('\n')) {
          if (!line) continue;
          try {
            const e = JSON.parse(line);
            const ts = new Date(Date.parse(e.ts) || now()).toISOString();
            if (!route(e, ts)) ingestAgentEvent(e, { ts });
          } catch {
            // a bad line is dropped
          }
        }
      }
      unlinkSync(taken);
    } catch {
      // another reader took it
    }
  }

  const readQueued = () => {
    if (holdsLock && existsSync(spoolPath) && !store.boardProblem()) ingestSpool();
  };

  async function doScan() {
    if (!keepLock()) {
      load(); // another hub writes; this one only shows
      return;
    }
    try {
      await trackChanges();
    } catch (err) {
      if (err !== LOCK_LOST) throw err;
      load(); // taken over in the middle: what was read here is dropped, the other hub reads it again
    }
  }

  async function trackChanges() {
    const size = events.size;
    const mark = appended;
    let worktrees;
    try {
      worktrees = parseWorktrees(await runGit(root, ['worktree', 'list', '--porcelain']));
      reason = null;
    } catch {
      reason = 'Pasta sem git: só eventos de agentes são acompanhados.';
      worktrees = [];
    }
    assertMine();
    if (store.boardProblem()) {
      watchingSince = now(); // after the repair, the time it could not be read does not count as stopped
      return; // status() says why; nothing is consumed, so nothing is lost
    }
    ingestSpool();
    const claims = state.claims; // one that arrives during this scan waits for the next: its files may be read already
    state.claims = [];
    const branches = worktrees.length ? await readBranches(worktrees) : null;
    let allRead = true;
    for (const wt of worktrees) {
      try {
        await scanWorktree(wt);
      } catch (err) {
        if (err === LOCK_LOST) throw err;
        allRead = false;
        reason = `Worktree não lido: ${basename(wt.path)} (${err?.code || 'git'})`;
      }
    }
    if (allRead && !store.boardProblem()) await closeDrafts(worktrees, branches);
    assertMine();
    if (store.boardProblem()) state.claims = [...claims, ...state.claims];
    else for (const claim of claims) settleClaim(claim, worktrees);
    state.seen = Object.fromEntries(Object.entries(state.seen).filter(([, at]) => now() - at < SEEN_TTL_MS).slice(-MAX_SEEN));
    tidy();
    dropOldTexts();
    saveState();
    dropOldDamaged();
    lastScanAt = new Date(now()).toISOString(); // only now: one that could not be saved is not complete
    if (events.size !== size || appended !== mark) onChange('tracking');
  }

  /** An agent said it finished. The card moves only if this hub saw a file it listed, inside the card's scope, change since it started. */
  function settleClaim({ taskId, eventId, startedAt, files }, worktrees) {
    const event = events.get(eventId);
    const task = store.getTask(taskId);
    if (!event || event.undoneAt || !task) return;
    const confirmed = files.some((f) => worktrees.some((wt) => {
      const rel = relative(resolve(wt.path), resolve(wt.path, f)).split(sep).join('/');
      return scopeMatch(task.files, rel) >= 0 && state.seen[`${wt.path}|${rel}`] >= Date.parse(startedAt);
    }));
    const moved = confirmed ? advance(taskId, 'IN_REVIEW', 'agent') : { note: 'O Hub não viu mudança nos arquivos deste card desde que o agente começou; card não movido.' };
    write({ ...event, evidence: { ...event.evidence, confirmed }, change: null, note: outsideNote(event.evidence.filesOutside?.length), ...moved });
  }

  /** Applies the keeper fixes that need no judgement. A card somebody holds is left alone. */
  function tidy() {
    const tasks = store.listTasks();
    for (const d of diagnose({ tasks, fileExists: (p) => existsSync(join(root, p)) })) {
      if (!d.fix || state.keeperOff.includes(`${d.taskId}|${d.fixCode}`)) continue;
      const task = tasks.find((t) => t.id === d.taskId);
      if (task.lock) continue;
      const before = 'files' in d.fix ? { files: task.files } : { dependsOn: task.meta.dependsOn };
      try {
        store.updateTask(d.taskId, d.fix, { actor: 'hub', expectedMtimeMs: task.mtimeMs });
      } catch {
        continue; // edited meanwhile: the next scan looks again
      }
      record({ taskId: d.taskId, source: 'keeper', type: 'tidy', verified: true, summary: d.fixSummary, evidence: { code: d.fixCode }, patch: { before, after: d.fix } });
    }
  }

  function scan() {
    scanning ??= doScan().finally(() => {
      scanning = null;
    });
    return scanning;
  }

  // ---- agent dispatches ----
  const cleanText = (v, max) => redactSecrets(typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);

  /** Where a path an agent listed is: 'found' or 'missing' in this project's worktrees; 'outside' of them it is never looked up. */
  function locateFile(p) {
    if (startsElsewhere(p)) return 'outside';
    const own = [root, ...Object.keys(state.worktrees)].map((r) => [r, resolve(r, p)]).filter(([r, abs]) => inside(r, abs));
    if (!own.length) return 'outside';
    return own.some(([, abs]) => existsSync(abs)) ? 'found' : 'missing';
  }

  const outsideNote = (n) => (n ? `${n} arquivo(s) fora deste projeto: não conferido.` : null);

  const ageAt = (at, dispatch) => Date.parse(at) - Date.parse(dispatch.at);

  const openDispatches = (session, agent, at) => state.pending.filter((p) => p.session === session && p.agent === agent && ageAt(at, p) < DISPATCH_TTL_MS);

  /** The waiting dispatch a start takes: its own by id; else the oldest of the recent ones; else the oldest. */
  function waitingDispatch(session, agent, at, dispatchId, agentId) {
    const all = openDispatches(session, agent, at);
    const linked = agentId && all.find((p) => p.linkedTo === agentId);
    if (linked) return linked;
    const open = all.filter((p) => !p.linkedTo); // known to be of another agent
    const own = dispatchId && open.find((p) => p.dispatchId === dispatchId);
    if (own) return own;
    // a start that names its dispatch never borrows one that names another
    const rest = open.filter((p) => !dispatchId || !p.dispatchId).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    return rest.find((p) => ageAt(at, p) < FRESH_DISPATCH_MS) ?? rest[0] ?? null;
  }

  const countDispatch = (dispatchId) => {
    state.dispatchIds = [...state.dispatchIds, dispatchId].slice(-MAX_DISPATCH_IDS);
  };

  /** Only remembered: the tool call may still be refused. The card moves when the agent starts. */
  function addDispatch({ session, agent, taskIds, dispatchId, texts }, at, via) {
    state.pending = state.pending.filter((p) => ageAt(at, p) < DISPATCH_TTL_MS);
    if (dispatchId) {
      if (state.dispatchIds.includes(dispatchId)) return;
      countDispatch(dispatchId);
    } else {
      // What the hub was late to answer is also in the spool: the same dispatch by both ways. Alike by one way are two agents.
      const twin = state.pending.find((p) => !p.dispatchId && !p.paired && p.via !== via && p.session === session
        && p.agent === agent && p.taskIds.join() === taskIds.join() && Math.abs(ageAt(at, p)) < COPY_WINDOW_MS);
      if (twin) {
        twin.paired = true;
        return;
      }
    }
    state.pending = [...state.pending, { session, agent, taskIds, at, via, ...(dispatchId ? { dispatchId } : {}), ...texts }].slice(-50);
  }

  // ---- short texts ----
  /** What a dispatch asked for: it moves as one piece between the agents it may belong to. */
  const fromDispatch = ({ dispatchId, title, goal, taskIds, at }) => ({ at, ...(dispatchId && { dispatchId }), ...(title && { title }), ...(goal && { goal }), ...(taskIds?.length && { taskIds }) });
  const withoutDispatch = ({ dispatchId, title, goal, taskIds, sure, ...rest }) => rest;

  function dropOldTexts() {
    state.texts = Object.fromEntries(Object.entries(state.texts).filter(([, t]) => isTextFresh(t?.at, now())).slice(-MAX_TEXTS));
    for (const p of state.pending) if (!isTextFresh(p.at, now())) for (const name of Object.keys(TEXT_CHARS)) delete p[name];
  }

  /**
   * What a start took. Two alike waiting at once can be swapped: neither is certain until the dispatch says its agent.
   * `named`: the agent said its cards itself, so no dispatch changes them.
   */
  function noteStart(key, taken, at, { session, agent, agentId, dispatchId, named }) {
    const { summary, userDecision, status, endedAt, ...before } = state.texts[key] ?? {}; // back at work: how it ended is no longer true
    delete state.texts[key];
    if (!taken) {
      if (before.at || named) state.texts[key] = { agent, at, ...before, ...(named && { named }) };
      return;
    }
    const known = taken.linkedTo === agentId || (dispatchId && taken.dispatchId === dispatchId);
    const rivals = known ? [] : openDispatches(session, agent, at).filter((p) => p !== taken && !p.linkedTo);
    for (const p of rivals) p.unsure = true;
    state.texts[key] = { agent, ...fromDispatch(taken), sure: Boolean(known) || (!rivals.length && !taken.unsure), ...(named && { named }) };
  }

  /** Gives an agent, running or finished, the cards of the dispatch that turned out to be its own. */
  function setCards(agentId, agent, ids, since, at) {
    const running = Object.hasOwn(state.agents, agentId) ? state.agents[agentId] : null;
    const had = running?.taskIds ?? state.done[agentId] ?? [];
    if (had.join() === ids.join()) return;
    const begun = (id) => [...events.values()].some((e) => e.taskId === id && e.type === 'agent_start' && e.evidence.agent === agent && Date.parse(e.ts) >= Date.parse(since));
    const gained = ids.filter((id) => !had.includes(id));
    if (running) {
      running.taskIds = ids;
      beginOn(gained.filter((id) => !begun(id)), agent, agentId, at);
      return;
    }
    if (!Object.hasOwn(state.done, agentId)) return;
    state.done[agentId] = ids;
    // Its end was written on the card of the other. One that already moved a card stays: undoing it needs that card.
    const wrong = [...events.values()].filter((e) => e.type === 'agent_finish' && e.evidence.agentId === agentId && !e.change && !e.undoneAt
      && Date.parse(e.ts) >= Date.parse(since) && !ids.includes(e.taskId));
    if (wrong.length) beginOn(gained.filter((id) => !begun(id)), agent, agentId, wrong[0].ts); // before the end, which is written again below
    for (const e of wrong) {
      const taskId = gained.shift() ?? null;
      write({ ...e, taskId });
      state.claims = state.claims.flatMap((c) => (c.eventId !== e.id ? [c] : taskId ? [{ ...c, taskId }] : []));
    }
  }

  /** The tool call answered with the id of its agent: puts right the texts and the cards of two agents alike that started out of order. */
  function linkDispatch(dispatchId, agentId, { session, agent, at }) {
    if (!dispatchId || !agentId) return;
    const mine = state.texts[agentId];
    const waiting = state.pending.find((p) => p.dispatchId === dispatchId);
    const holder = Object.keys(state.texts).find((k) => state.texts[k].dispatchId === dispatchId);
    const seen = Object.hasOwn(state.agents, agentId) || Object.hasOwn(state.done, agentId); // running or finished
    const give = (key, dispatch, sure) => {
      const kept = withoutDispatch(state.texts[key] ?? { agent, at });
      state.texts[key] = { ...kept, ...(dispatch && fromDispatch(dispatch)), sure };
      if (!kept.named) setCards(key, kept.agent, dispatch?.taskIds ?? [], dispatch?.at ?? kept.at, at);
    };
    const wait = (dispatch, extra) => ({ session, agent, via: 'request', taskIds: [], ...fromDispatch(dispatch), ...extra });
    if (waiting && !seen) {
      waiting.linkedTo = agentId; // its start comes later
    } else if (waiting) {
      // It may have taken the dispatch of one that did not start yet: that one waits instead.
      state.pending = state.pending.flatMap((p) => (p !== waiting ? [p] : mine?.dispatchId ? [wait(mine, { unsure: true })] : []));
      give(agentId, waiting, true);
    } else if (holder === agentId) {
      mine.sure = true;
    } else if (holder) {
      const own = { ...state.texts[holder] };
      if (seen) {
        give(holder, mine?.dispatchId ? { ...mine } : null, false);
        give(agentId, own, true);
      } else {
        // The right agent did not start yet: it waits with what is its own, and the one that took it gets what was left.
        const left = state.pending.find((p) => p.unsure && !p.linkedTo && p.session === session && p.agent === agent);
        state.pending = [...state.pending.filter((p) => p !== left), wait(own, { linkedTo: agentId })].slice(-50);
        give(holder, left ?? null, false);
      }
    } else if (mine) {
      mine.sure = false; // the one it came from was never seen
    } else {
      return;
    }
    saveState();
    onChange('agent');
  }

  /** Cards this agent id had here, without the ones closed since; null when the id is new. */
  function earlierCards(agentId) {
    if (!agentId || !Object.hasOwn(state.done, agentId)) return null;
    return state.done[agentId].filter((id) => {
      const task = store.getTask(id);
      return task && !task.meta?.archived && !CLOSED_RE.test(task.status);
    });
  }

  /** A start long after the last one, with no finish between: an agent that was cut off came back. Only the date is kept. */
  function noteReturn(agentId, at) {
    const running = Object.hasOwn(state.agents, agentId) ? state.agents[agentId] : null;
    const started = Date.parse(at);
    if (!running || started > now() + CLOCK_SLACK_MS || !(started - Date.parse(running.resumedAt ?? running.startedAt) >= QUIET_MS)) return;
    running.resumedAt = at;
    running.number = numberFor(running.agent, agentId); // it may have been given to another meanwhile
    saveState();
    onChange('agent');
  }

  const lastSignOf = (key, a) => Math.max(Date.parse(a.resumedAt ?? a.startedAt), Date.parse(lastToolAt(key)) || 0);

  /**
   * The number that tells agents of one name apart in this project, kept until the end and when one comes back.
   * The lowest free one: running agents and those that ended in the last 24 h, still on the screen, hold theirs.
   * One whose end was never told holds it as long as it is taken for running.
   */
  function numberFor(agent, key) {
    const ended = [...events.values()].filter((e) => e.type === 'agent_finish' && e.evidence?.agent === agent && e.evidence.number);
    const taken = new Set([
      ...Object.entries(state.agents).filter(([k, a]) => k !== key && a.agent === agent && now() - lastSignOf(k, a) < AGENT_TTL_MS).map(([, a]) => a.number),
      ...ended.filter((e) => e.evidence.agentId !== key && now() - Date.parse(e.ts) < SEEN_TTL_MS).map((e) => e.evidence.number),
    ]);
    const own = state.agents[key]?.number ?? ended.findLast((e) => e.evidence.agentId === key)?.evidence.number;
    if (own && !taken.has(own)) return own;
    let number = 1;
    while (taken.has(number)) number += 1;
    return number;
  }

  /** The agent begins on each card: moves it, unless a reviewer, and leaves the event. */
  function beginOn(ids, agent, agentId, at) {
    return ids.map((taskId) => {
      const moved = taskId && !REVIEWERS.has(agent) ? advance(taskId, 'IN_PROGRESS', 'agent') : {};
      return record({ taskId, source: 'agent', type: 'agent_start', verified: true, summary: `${agent} começou`, evidence: { agent, agentId }, ts: at, ...moved });
    });
  }

  function ingestAgentEvent(input, { ts = null } = {}) {
    if (!state) load();
    if (holdsLock) keepLock();
    if (!ts) readQueued(); // a direct event may be the second half of one that waits in the spool
    const kind = input?.event;
    const agentRaw = String(input?.agent || '').trim();
    if (!['dispatch', 'dispatch_linked', 'dispatch_failed', 'start', 'finish'].includes(kind) || !AGENT_RE.test(agentRaw)) {
      throw new StoreError('INVALID_AGENT_EVENT', 'Evento de agente inválido: informe event e agent.', 400);
    }
    const strings = (v, ok, max) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && ok(x)).slice(0, max);
    const agent = agentRaw.startsWith('@') ? agentRaw : `@${agentRaw}`;
    const session = ident(input.session, 40);
    const agentId = ident(input.agentId, 80);
    const dispatchId = ident(input.dispatchId, 80);
    const status = HANDOFF_STATUSES.has(input.status) ? input.status : 'UNKNOWN';
    const files = strings(input.files, (f) => f && f.length <= 300 && !/[\0\r\n=]/.test(f), 50);
    const needs = strings(input.needs, (n) => AGENT_RE.test(n), 5);
    const at = ts || new Date(now()).toISOString();
    const texts = isTextFresh(at, now()) && logsIgnored(root) ? cleanAgentTexts(input) : {};
    if (mode === 'passive' || (kind !== 'dispatch' && store.boardProblem())) {
      // Another hub process owns this project, or no card can be written now: leave the event for later, only with the fields checked above.
      mkdirSync(dir, { recursive: true });
      if (!existsSync(spoolPath) || statSync(spoolPath).size < MAX_SPOOL_BYTES) {
        const taskIds = strings(input.taskIds, (id) => TASK_ID_RE.test(id), 5);
        appendFileSync(spoolPath, `${JSON.stringify({ event: kind, agent, session, agentId, dispatchId, taskIds, status, files, needs, ...texts, ts: at })}\n`, 'utf8');
      }
      return [];
    }
    const taskIds = strings(input.taskIds, (id) => TASK_ID_RE.test(id) && store.getTask(id), 5);
    const out = [];
    if (kind === 'dispatch_linked') {
      linkDispatch(dispatchId, agentId, { session, agent, at });
      return out;
    }
    // A hub that answers late gets the same event twice: the request and the spool line the hook wrote after its timeout.
    // A resumed agent keeps its id, so start, finish, start is not a repeat.
    if (kind !== 'dispatch' && agentId) {
      const type = `agent_${kind}`;
      const own = [...events.values()].filter((e) => e.source === 'agent' && e.evidence.agentId === agentId);
      if (own.at(-1)?.type === type || own.some((e) => e.type === type && Math.abs(Date.parse(e.ts) - Date.parse(at)) < 5000)) {
        if (kind === 'start') {
          noteReturn(agentId, at);
          // An agent first seen without a card gets it when a later start names one.
          const running = state.agents[agentId];
          if (running && !running.taskIds.length && taskIds.length) {
            running.taskIds = taskIds;
            state.texts[agentId] = { agent, at, ...state.texts[agentId], named: true };
            out.push(...beginOn(taskIds, agent, agentId, at));
            saveState();
            onChange('agent');
          }
        }
        return out;
      }
    }

    if (kind === 'dispatch') {
      addDispatch({ session, agent, taskIds, dispatchId, texts: { title: texts.title, goal: texts.goal } }, at, ts ? 'spool' : 'request');
      saveState();
      return out;
    }

    if (kind === 'dispatch_failed') {
      if (dispatchId) {
        state.pending = state.pending.filter((p) => p.dispatchId !== dispatchId);
        countDispatch(dispatchId);
        saveState();
      }
      return out;
    }

    if (kind === 'start') {
      const earlier = earlierCards(agentId);
      const taken = earlier ? null : waitingDispatch(session, agent, at, dispatchId, agentId); // a resumed agent leaves the dispatch to its owner
      const ids = taskIds.length ? taskIds : earlier ?? taken?.taskIds ?? [];
      if (taken) state.pending.splice(state.pending.indexOf(taken), 1);
      const key = agentId || `${session}:${agent}:${at}`;
      noteStart(key, taken, at, { session, agent, agentId, dispatchId, named: taskIds.length > 0 });
      state.agents[key] = { agent, session, taskIds: ids, startedAt: at, number: numberFor(agent, key), ...(earlier && { resumedAt: at }) };
      for (const old of Object.keys(state.agents).slice(0, -MAX_AGENTS)) delete state.agents[old];
      out.push(...beginOn(ids.length ? ids : [null], agent, agentId, at));
    } else {
      // By id only: matching by name would take the card of another agent of the same kind.
      const key = agentId
        ? (Object.hasOwn(state.agents, agentId) ? agentId : null)
        : Object.keys(state.agents).find((k) => state.agents[k].session === session && state.agents[k].agent === agent);
      const started = key ? state.agents[key] : null;
      if (key) delete state.agents[key];
      const textKey = key || agentId;
      if (textKey && (Object.hasOwn(state.texts, textKey) || texts.summary || texts.userDecision)) {
        const { summary, userDecision } = texts;
        const { summary: _s, userDecision: _u, ...before } = state.texts[textKey] ?? { at };
        delete state.texts[textKey]; // the newest goes last
        state.texts[textKey] = { ...before, agent, status, endedAt: at, ...(taskIds.length && { named: true }), ...(summary && { summary }), ...(userDecision && { userDecision }) };
      }
      const ids = taskIds.length ? taskIds : started?.taskIds ?? earlierCards(agentId) ?? [];
      if (agentId) {
        delete state.done[agentId]; // the newest goes last, so the oldest is dropped first
        state.done[agentId] = ids;
        for (const old of Object.keys(state.done).slice(0, -MAX_AGENTS)) delete state.done[old];
      }
      const { found = [], missing = [], outside = [] } = Object.groupBy(files, locateFile);
      const evidence = {
        agent, agentId, status, filesFound: found, filesMissing: missing, ...(outside.length && { filesOutside: outside }), needs,
        durationMs: started ? Math.max(0, Date.parse(at) - Date.parse(started.startedAt)) : null,
        ...(started?.number && { number: started.number }),
      };
      for (const taskId of ids.length ? ids : [null]) {
        const others = Object.values(state.agents).some((a) => a.taskIds.includes(taskId) && now() - Date.parse(a.startedAt) < AGENT_TTL_MS);
        let moved = {};
        let settle = false;
        if (taskId && !REVIEWERS.has(agent) && status.startsWith('DONE')) {
          if (missing.length) moved = { note: `${missing.length} arquivo(s) citados não existem; card não movido.` };
          else if (!found.length && outside.length) moved = { note: `${outsideNote(outside.length)} Card não movido.` };
          else if (!found.length) moved = { note: 'O agente não listou arquivos; card não movido.' };
          else if (others) moved = { note: 'Outro agente ainda trabalha neste card.' };
          else if (!started) moved = { note: 'O Hub não viu este agente começar; card não movido.' };
          else {
            settle = true;
            moved = { note: 'Aguardando o Hub conferir os arquivos no git.' };
          }
        }
        const event = record({ taskId, source: 'agent', type: 'agent_finish', verified: false, summary: `${agent} terminou: ${status}`, evidence, ts: at, ...moved });
        if (settle) state.claims = [...state.claims, { taskId, eventId: event.id, startedAt: started.startedAt, files: found }].slice(-MAX_AGENTS);
        out.push(event);
      }
    }
    saveState();
    onChange('agent');
    return out;
  }

  /**
   * How surely an event without a card belongs to this project; a higher rank wins, then the earlier time.
   * 5: holds the dispatch being linked · 4: has seen the agent id · 3: holds the dispatch id · 2: a recent dispatch or a running agent of that name ·
   * 1: an older dispatch · null: knows nothing about it.
   */
  function claim({ event, session, agent, agentId, dispatchId } = {}) {
    if (!state) load();
    readQueued();
    const name = String(agent || '').startsWith('@') ? agent : `@${agent}`;
    const id = ident(agentId, 80);
    const dispatch = ident(dispatchId, 80);
    if (event === 'dispatch_failed') return dispatch && state.pending.some((p) => p.dispatchId === dispatch) ? { rank: 3, since: 0 } : null;
    if (event === 'dispatch_linked' && dispatch && [...state.pending, ...Object.values(state.texts)].some((p) => p.dispatchId === dispatch)) return { rank: 5, since: 0 };
    if (id && (Object.hasOwn(state.agents, id) || Object.hasOwn(state.done, id))) return { rank: 4, since: 0 };
    if (event === 'start') {
      const at = new Date(now()).toISOString();
      const waiting = waitingDispatch(session, name, at, dispatch, id);
      if (!waiting) return null;
      const rank = dispatch && waiting.dispatchId === dispatch ? 3 : ageAt(at, waiting) < FRESH_DISPATCH_MS ? 2 : 1;
      return { rank, since: Date.parse(waiting.at) };
    }
    const running = !id && Object.values(state.agents).find((a) => a.session === session && a.agent === name);
    return running ? { rank: 2, since: Date.parse(running.startedAt) } : null;
  }

  // ---- undo ----
  function undo(eventId, { actor = 'user' } = {}) {
    if (holdsLock) keepLock();
    if (mode === 'passive') throw new StoreError('TRACKER_PASSIVE', 'Outro processo do Hub acompanha este projeto.', 409);
    if (!state) load();
    const event = events.get(String(eventId));
    if (!event) throw new StoreError('NOT_FOUND', 'Evento não encontrado.', 404);
    if (event.undoneAt) throw new StoreError('ALREADY_UNDONE', 'Este evento já foi desfeito.', 409);
    if (event.type === 'draft_created') {
      store.archiveTask(event.taskId, { actor });
      const draft = state.drafts[event.taskId];
      if (draft) {
        state.ignoredPaths = [...state.ignoredPaths, ...draft.paths.map((p) => `${draft.worktree}|${p}`)].slice(-2000);
        delete state.drafts[event.taskId];
      }
    } else if (event.change || event.patch) {
      const task = store.getTask(event.taskId);
      if (!task) throw new StoreError('NOT_FOUND', 'O card não existe mais.', 404);
      const { change, patch } = event;
      if (change && task.status !== change.to) {
        throw new StoreError('STATUS_CHANGED', `O card já saiu de ${change.to}; nada foi desfeito.`, 409);
      }
      const field = patch && ('files' in patch.after ? 'files' : 'dependsOn');
      const current = field === 'files' ? (task.filesPending ? patch.after.files : task.files) : task.meta.dependsOn;
      const same = patch && JSON.stringify(current) === JSON.stringify(patch.after[field]);
      // An edit made after a move does not stop the move from being undone; the edit stays.
      if (patch && !same && !change) throw new StoreError('CARD_CHANGED', 'O card mudou depois disso; nada foi desfeito.', 409);
      if (change) {
        for (let i = FORWARD.indexOf(change.to) - 1; i >= FORWARD.indexOf(change.from); i -= 1) {
          store.moveTask(event.taskId, { toStatus: FORWARD[i], actor });
        }
        state.hold[event.taskId] = { status: change.from, source: event.source };
      }
      if (same) store.updateTask(event.taskId, patch.before, { actor });
      if (event.source === 'keeper') state.keeperOff = [...state.keeperOff, `${event.taskId}|${event.evidence.code}`].slice(-500);
      state.undoneCommits.push(...[event.evidence.hash, event.evidence.patchId].filter(Boolean));
    } else {
      throw new StoreError('NOTHING_TO_UNDO', 'Este evento não mudou nenhum card.', 422);
    }
    const undone = write({ ...event, undoneAt: new Date(now()).toISOString(), undoneBy: cleanText(actor, 60) });
    saveState();
    onChange('undo');
    return undone;
  }

  // ---- views ----
  function list({ taskId = null, limit = 100 } = {}) {
    loadForView();
    const max = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return [...events.values()]
      .filter((e) => !taskId || e.taskId === taskId)
      .sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
      .slice(0, max);
  }

  /** Per-card digest shown on the board. */
  function summarize(tasks) {
    loadForView();
    const { agents: started = {}, cardWorktree = {} } = state ?? {};
    const byTask = new Map();
    for (const e of events.values()) {
      if (!e.taskId || e.undoneAt) continue;
      const s = byTask.get(e.taskId) || { verified: 0, claims: 0, last: null };
      if (e.verified) s.verified += 1;
      else s.claims += 1;
      if (!s.last || e.ts >= s.last.ts) s.last = e;
      byTask.set(e.taskId, s);
    }
    const out = new Map();
    for (const t of tasks) {
      const s = byTask.get(t.id);
      const lastMs = Math.max(s?.last ? Date.parse(s.last.ts) : 0, t.mtimeMs || 0);
      const agents = Object.values(started)
        .filter((a) => a.taskIds.includes(t.id) && now() - Date.parse(a.startedAt) < AGENT_TTL_MS)
        .map((a) => ({ agent: a.agent, startedAt: a.startedAt }));
      out.set(t.id, {
        verified: s?.verified || 0,
        claims: s?.claims || 0,
        lastActivityAt: lastMs ? new Date(lastMs).toISOString() : null,
        lastSummary: s?.last?.summary || null,
        agents,
        worktree: cardWorktree[t.id] ? basename(cardWorktree[t.id]) : null,
        stale: ['IN_PROGRESS', 'IN_REVIEW'].includes(t.status) && !t.meta?.archived && !agents.length && now() - lastMs > staleAfterMs,
        draft: isDraft(t),
      });
    }
    return out;
  }

  // ---- lifecycle ----
  function setPassive() {
    mode = 'passive';
    passiveSince ??= now(); // said again at every scan: the date stays
  }

  const lockLine = () => JSON.stringify({ pid: process.pid, at: new Date(now()).toISOString() });

  /** Renews the lock this hub holds. False once another hub has taken it over: nothing more may be written. */
  function stillMine() {
    if (!holdsLock) return false;
    try {
      const holder = JSON.parse(readFileSync(lockPath, 'utf8'));
      if (holder?.pid && holder.pid !== process.pid) {
        holdsLock = false;
        setPassive();
        return false;
      }
    } catch {
      // gone or half written: written again below
    }
    try {
      writeFileSync(lockPath, lockLine());
    } catch {
      // tried again at the next step
    }
    return true;
  }

  const keepLock = () => stillMine() || acquire();

  /** Called after every wait of a scan: the computer may have slept, or git hung, for longer than the lock lasts. */
  function assertMine() {
    if (!stillMine()) throw LOCK_LOST;
  }

  function acquire() {
    mkdirSync(dir, { recursive: true });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        writeFileSync(lockPath, lockLine(), { flag: 'wx' });
        try {
          load();
        } catch (err) {
          state = null; // what this hub had may be old: never saved over the file
          reason = 'O registro do acompanhamento não pôde ser lido agora; nada foi gravado por cima dele.';
          unlinkSync(lockPath);
          throw err;
        }
        holdsLock = true;
        mode = 'active';
        if (passiveSince !== null) watchingSince = now(); // the scans of the other hub were not ours to make
        passiveSince = null;
        return true;
      } catch (err) {
        if (err.code !== 'EEXIST') return false;
        let holder = null;
        try {
          holder = JSON.parse(readFileSync(lockPath, 'utf8'));
        } catch {
          holder = null;
        }
        const age = now() - Date.parse(holder?.at); // without a date both tests are false: the PID is then all there is
        const silent = age > LOCK_STALE_MS || age < -CLOCK_SLACK_MS; // a date ahead of this clock proves nothing
        if (holder?.pid && holder.pid !== process.pid && isAlive(holder.pid) && !silent) {
          setPassive();
          return false;
        }
        try {
          unlinkSync(lockPath);
        } catch {
          return false;
        }
      }
    }
    return false;
  }

  /** Why this folder has no board of its own to track; null when it has one. */
  function whyUnavailable() {
    if (!existsSync(store.tasksDir)) return 'Projeto sem .specs/tasks.';
    const main = mainCheckoutOf(root);
    return main && existsSync(join(main, '.specs', 'tasks')) ? `Worktree de ${basename(main)}: o acompanhamento acontece no quadro dele.` : null;
  }

  function start(intervalMs = 15_000) {
    if (timer) return;
    const why = whyUnavailable();
    if (why) {
      mode = 'unavailable';
      reason = why;
      return;
    }
    scanEveryMs = intervalMs;
    watchingSince = now();
    const tick = () => scan().catch(() => {});
    timer = setInterval(tick, intervalMs);
    timer.unref?.();
    tick();
  }

  async function stop() {
    clearInterval(timer);
    timer = null;
    await scanning?.catch(() => {});
    if (holdsLock) {
      holdsLock = false;
      mode = 'idle';
      try {
        if (JSON.parse(readFileSync(lockPath, 'utf8'))?.pid === process.pid) unlinkSync(lockPath);
      } catch {
        // already gone
      }
    }
  }

  /** Is this project being watched, and since when not. The order matters: the first that applies is the cause. */
  function health(problem) {
    const is = (value, since = null) => ({ health: value, since: since === null ? null : new Date(since).toISOString() });
    if (problem) return is('board_problem');
    if (whyUnavailable()) return is('unavailable');
    if (!timer) return is('off');
    if (mode === 'passive') return is('passive', passiveSince);
    const last = Math.max(watchingSince, lastScanAt ? Date.parse(lastScanAt) : 0);
    if (now() - last > Math.max(STOPPED_MIN_MS, 4 * scanEveryMs)) return is('stopped', last);
    return is(lastScanAt ? 'ok' : 'starting');
  }

  function status() {
    const problem = store.boardProblem();
    return { mode, reason: problem || reason, lastScanAt, staleAfterHours: staleAfterMs / 3600_000, ...health(problem) };
  }

  return {
    start,
    stop,
    scan,
    undo,
    list,
    summarize,
    ingestAgentEvent,
    claim,
    status,
  };
}
