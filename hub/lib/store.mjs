// Core filesystem store for Harness Hub:
// - Lossless parser & writer for .specs/tasks/task-*.md (100% compatible with scripts/validate-task.mjs)
// - Atomic persistence for .specs/hub/board.json
// - Atomic kernel locks (.specs/hub/locks/<id>.lock) via fs.openSync(..., 'wx') + stale-lock recovery
// - Read-only readers for AGENTS.md / .claude/agents/*.md, CLAUDE.md gates + logs, and incidents.jsonl
// Zero dependencies — Node.js v24 native ESM.

import {
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  watch as fsWatch,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { ENGINE_IDS } from './engines/index.mjs';
import { FILES_TBD, TEXT_TBD, explainError } from './keeper.mjs';
import { planParallel } from './parallel.mjs';
import { redactSecrets } from './runner.mjs';
import {
  FILES_PENDING_MESSAGE,
  USER_APPROVAL,
  computeQueue,
  DESTINATIONS,
  ENVIRONMENTS,
  findFileOverlaps,
  findUnmetDependencies,
  formatStatusLine,
  getRequiredReviewers,
  localDay,
  normalizeFilePath,
  normalizeLabels,
  parseStatusLine,
  PLANNING_LANES,
  PRIORITIES,
  PRIORITY_RANK,
  READ_ONLY_AGENTS,
  statusToDefaultLane,
  TIERS,
  TYPES,
  validateReviewerAssignment,
  validateTransition,
} from './state-machine.mjs';

export const TASK_ID_RE = /^[a-z0-9][a-z0-9-]{0,120}$/;

const VALIDATOR_STATUS_RE =
  /^(PLANNING|IN_PROGRESS|IN_REVIEW|READY_TO_COMMIT|COMMITTED|SHIPPED|BLOCKED: .+|BLOCKED\((PLANNING|IN_PROGRESS|IN_REVIEW|READY_TO_COMMIT)\): .+|CANCELLED|SUPERSEDED: .+)$/;

const VAGUE_AC_RE =
  /\b(fast|quick(ly)?|slow|scalable|secure|robust|intuitive|user-friendly|easy|simple|seamless|efficient|reliable|properly|correctly|appropriate(ly)?|good|nice|clean)\b/i;

const ALLOWED_THEMES = new Set(['dark', 'light']);
const ALLOWED_BOARD_VIEW_MODES = new Set(['dual', 'unified']);
const MAX_RUN_LOG_BYTES = 512 * 1024;

const DEFAULT_CONFIG = Object.freeze({
  autoRunOnInProgress: true,
  autoCommitOnReady: true,
  maxConcurrentRuns: 2,
  defaultEngine: 'mock',
  defaultMode: 'impl',
  theme: 'dark',
  boardViewMode: 'dual',
  autoArchiveDays: 7,
  autoExpireDays: 30,
});

export class StoreError extends Error {
  constructor(code, message, statusCode = 400, details = undefined) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    this.statusCode = statusCode;
    if (details !== undefined) this.details = details;
  }
}

function validateAiEngine(engine) {
  if (typeof engine !== 'string' || !ENGINE_IDS.includes(engine)) {
    throw new StoreError(
      'INVALID_ENGINE',
      `Engine inválida: "${String(engine)}". Use: ${ENGINE_IDS.join(', ')}.`,
      400,
    );
  }
  return engine;
}

/**
 * Validates a task ID against strict slug rules and path traversal attempts.
 */
export function validateTaskId(id) {
  if (typeof id !== 'string' || !id) {
    throw new StoreError('INVALID_TASK_ID', 'ID de tarefa inválido ou vazio', 400);
  }
  if (
    id.includes('/') ||
    id.includes('\\') ||
    id.includes('..') ||
    id.includes('\0') ||
    !TASK_ID_RE.test(id)
  ) {
    throw new StoreError(
      'INVALID_TASK_ID',
      `ID de tarefa inválido: "${id}". Use apenas letras minúsculas, números e hífens.`,
      400,
    );
  }
  return id;
}

/**
 * Converts a title into a safe ASCII kebab-case slug.
 */
export function slugify(text, maxLen = 60) {
  const slug = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
  return slug || 'untitled';
}

function normalizeDependsOn(raw, selfId = null) {
  if (raw === undefined || raw === null || raw === '') return [];
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',')
      : [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const clean = typeof item === 'string' ? item.trim() : '';
    if (!clean) continue;
    validateTaskId(clean);
    if (selfId && clean === selfId) {
      throw new StoreError('SELF_DEPENDENCY', 'Uma tarefa não pode depender de si mesma.', 400);
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function normalizeParentTaskId(raw, selfId = null) {
  if (raw === undefined || raw === null || raw === '') return null;
  const clean = String(raw).trim();
  if (!clean) return null;
  validateTaskId(clean);
  if (selfId && clean === selfId) {
    throw new StoreError('SELF_PARENT', 'Uma tarefa não pode ser pai de si mesma.', 400);
  }
  return clean;
}

/**
 * Resolves a path strictly inside `baseDir`, throwing on any traversal attempt.
 */
function safeJoin(baseDir, fileName) {
  const absBase = resolve(baseDir);
  const absTarget = resolve(absBase, fileName);
  if (absTarget !== absBase && !absTarget.startsWith(absBase + sep)) {
    throw new StoreError('PATH_TRAVERSAL', 'Acesso fora do diretório permitido bloqueado', 400);
  }
  return absTarget;
}

const RENAME_LOCK_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_WAITS_MS = [10, 20, 40, 80, 160];

/**
 * Rename that waits out a transient lock: on Windows, replacing a file that another
 * reader still has open fails with EPERM until the reader closes it.
 */
export function renameWithRetry(from, to, rename = renameSync) {
  for (let attempt = 0; ; attempt++) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      if (!RENAME_LOCK_CODES.has(err.code) || attempt === RENAME_WAITS_MS.length) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_WAITS_MS[attempt]);
    }
  }
}

/**
 * Atomic file write (write temp file in same directory + flush to disk + rename).
 * Without the flush, a crash right after the rename can leave a file of the right size and only zeros.
 */
export function atomicWriteFile(targetPath, content) {
  const dir = dirname(targetPath);
  mkdirSync(dir, { recursive: true });
  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = `${targetPath}.tmp-${suffix}`;
  try {
    const fd = openSync(tmpPath, 'w');
    try {
      writeFileSync(fd, content, 'utf8');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameWithRetry(tmpPath, targetPath);
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

/**
 * Checks whether a PID is currently alive.
 */
function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/**
 * Extracts a markdown section body (stripped of HTML comments), matching scripts/validate-task.mjs.
 */
function extractSection(text, title) {
  const m = text.match(
    new RegExp(`^## ${title}[^\\n]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm'),
  );
  return m ? m[1].replace(/<!--[\s\S]*?-->/g, '').trim() : null;
}

/**
 * In-process mirror of scripts/validate-task.mjs for fast synchronous validation.
 */
export function validateTaskContent(rawText, filename = 'task-item.md') {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  const profile = /^task-(fix|hotfix)-/.test(basename(filename)) ? 'short' : 'full';
  const errors = [];
  const warnings = [];

  const status = (text.match(/^## Status:\s*(.+)$/m) || [])[1]?.trim();
  if (!status) errors.push('missing "## Status:" line');
  else if (!VALIDATOR_STATUS_RE.test(status)) {
    errors.push(`status "${status}" is not in the state machine`);
  }

  if (status === 'CANCELLED' || /^SUPERSEDED: .+$/.test(status || '')) {
    return {
      valid: errors.length === 0,
      profile,
      errors,
      warnings,
      filesPending: null,
    };
  }

  const required =
    profile === 'short'
      ? ['Problem', 'Acceptance criteria', 'Files']
      : ['Problem', 'Acceptance criteria', 'Out of scope', 'Approach', 'Files', 'Test scope'];

  for (const req of required) {
    const body = extractSection(text, req);
    if (body === null) errors.push(`missing section "## ${req}"`);
    else if (!body) errors.push(`section "## ${req}" is empty`);
    else if (/<[^>\n]{3,}>/.test(body)) {
      errors.push(`section "## ${req}" still has a template placeholder`);
    }
  }

  const acBody = extractSection(text, 'Acceptance criteria') ?? '';
  const acs = acBody.split('\n').filter((l) => /^- \[[ x]\]/.test(l));
  if (!acs.length) errors.push('no acceptance criteria (lines starting with "- [ ]")');

  for (const ac of acs) {
    const claim = ac.split('— evidence:')[0];
    const hit = claim.match(VAGUE_AC_RE);
    if (hit && !/\d/.test(claim)) {
      warnings.push(
        `AC is not testable as written ("${hit[0]}" without a measure): ${claim.trim().slice(0, 90)}`,
      );
    }
    if (/\b(TODO|TBD|\?\?\?)\b/.test(claim)) {
      errors.push(`AC has an unresolved marker: ${claim.trim().slice(0, 90)}`);
    }
  }

  const proof =
    extractSection(text, 'Proof') ??
    ((extractSection(text, 'Amplified brief') ?? '').match(/Proof[^:\n]*:\s*(.*)/) || [])[1]?.trim();
  if (profile === 'full' && (!proof || /^</.test(proof))) {
    errors.push(
      'no external oracle named — fix: name what proves the result besides us under "## Proof"',
    );
  }

  const filesText = extractSection(text, 'Files') ?? '';
  const files = filesText.split('\n').filter((l) => /^- /.test(l));
  // Planned work may not know its files yet: "- TBD: <who defines it>". The hub keeps it out of execution;
  // scripts/validate-task.mjs, which runs before /build, reports it as an error.
  // Written by hand it is often one sentence: "A definir no /blueprint."
  const tbd = files.find((l) => /^- TBD\b/.test(l)) || (files.length === 0 && /^(TBD|A definir|A detalhar)\b/i.test(filesText) ? filesText.split('\n')[0] : null);
  const planned = /^(PLANNING|BLOCKED\(PLANNING\):.*|CANCELLED|SUPERSEDED:.*)$/.test(status || '');
  if (tbd && !planned) errors.push('"## Files" is TBD — fix: name the files before /build');
  else if (!files.length && !tbd) errors.push('"## Files" lists no files');

  const slices = (extractSection(text, 'Slices') ?? '')
    .split('\n')
    .filter((l) => /^\| *S\d+/.test(l));
  const seen = new Map();
  for (const line of slices) {
    const cells = line.split('|').map((c) => c.trim());
    for (const f of (cells[2] ?? '').split(/[,\s]+/).filter((x) => /[./]/.test(x))) {
      if (seen.has(f)) errors.push(`file ${f} is in two slices (${seen.get(f)} and ${cells[1]})`);
      else seen.set(f, cells[1]);
    }
  }

  if (['READY_TO_COMMIT', 'COMMITTED', 'SHIPPED'].includes(status)) {
    for (const ac of acs) {
      if (/^- \[ \]/.test(ac)) {
        errors.push(`status is ${status} but an AC is unchecked: ${ac.slice(6, 90)}`);
      } else if (!/— evidence:\s*\S/.test(ac)) {
        errors.push(`status is ${status} but an AC has no evidence: ${ac.slice(6, 90)}`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    profile,
    errors,
    warnings,
    filesPending: tbd && planned ? tbd.replace(/^- TBD:?\s*/, '').trim() || 'Sem responsável definido' : null,
  };
}

// The status line, also when it was written as plain "Status: X" in the header (still a validation error).
const LEGACY_STATUS_RE = /^Status:[ \t]*(.+)$/m;
function readStatusValue(text) {
  const strict = (text.match(/^## Status:\s*(.+)$/m) || [])[1];
  return (strict ?? (text.split(/^## /m)[0].match(LEGACY_STATUS_RE) || [])[1] ?? '').trim();
}

/** Metadata the card file states under "## Orchestration"; used when board.json has no value. */
function parseOrchestration(text) {
  const body = extractSection(text, 'Orchestration');
  if (!body) return {};
  const get = (k) => {
    const v = (body.match(new RegExp(`^- \\*\\*${k}:\\*\\*[ \\t]*(.*)$`, 'm')) || [])[1]?.trim();
    return v && !/^(none|unassigned)$/i.test(v) ? v : undefined;
  };
  const ids = (v) => (v || '').split(',').map((x) => x.trim()).filter((x) => TASK_ID_RE.test(x));
  const out = {
    environment: get('Environment'),
    assignee: (get('Agent')?.match(/@[a-z][a-z0-9-]*/) || [])[0],
    priority: get('Priority'),
    labels: get('Labels'),
    parentTaskId: ids(get('Parent'))[0],
    dependsOn: get('Depends on') ? ids(get('Depends on')) : undefined,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

/**
 * Parses a task Markdown file into a structured task object.
 */
export function parseTaskMarkdown(rawText, { id = '', filePath = '', mtimeMs = 0 } = {}) {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  const titleMatch = text.match(/^#\s+Task:\s*(.+)$/m) || text.match(/^#\s+(.+)$/m);
  const title = titleMatch ? titleMatch[1].trim() : id || 'Sem título';

  const rawStatus = readStatusValue(text);
  const parsedStatus = parseStatusLine(rawStatus);

  const source = extractSection(text, 'Source') ?? '';
  const proof =
    extractSection(text, 'Proof') ??
    ((extractSection(text, 'Amplified brief') ?? '').match(/Proof[^:\n]*:\s*(.*)/) || [])[1]?.trim() ??
    '';
  const problem = extractSection(text, 'Problem') ?? '';

  const acBody = extractSection(text, 'Acceptance criteria') ?? '';
  const acceptanceCriteria = [];
  let acIdx = 0;
  for (const line of acBody.split('\n')) {
    const m = line.match(/^- \[([ x])\]\s*(.*)$/);
    if (!m) continue;
    const done = m[1] === 'x';
    const rest = m[2];
    const parts = rest.split('— evidence:');
    const acText = parts[0].trim();
    const evidence = parts.length > 1 ? parts.slice(1).join('— evidence:').trim() : '';
    acceptanceCriteria.push({ index: acIdx++, done, text: acText, evidence });
  }

  const outOfScopeBody = extractSection(text, 'Out of scope') ?? '';
  const outOfScope = outOfScopeBody
    .split('\n')
    .filter((l) => /^[-*]\s+/.test(l))
    .map((l) => l.replace(/^[-*]\s+/, '').trim())
    .filter(Boolean);

  const approach = extractSection(text, 'Approach') ?? '';

  const filesBody = extractSection(text, 'Files') ?? '';
  const files = filesBody
    .split('\n')
    .filter((l) => /^- /.test(l))
    .map(normalizeFilePath)
    .filter(Boolean);

  const slicesBody = extractSection(text, 'Slices') ?? '';
  const slices = slicesBody
    .split('\n')
    .filter((l) => /^\| *S\d+/.test(l))
    .map((line) => {
      const cells = line.split('|').map((c) => c.trim());
      return {
        id: cells[1] || '',
        scope: cells[2] || '',
        dependsOn: cells[3] || '',
        owner: cells[4] || '',
      };
    });

  const testScope = extractSection(text, 'Test scope') ?? '';
  const securityNotes = extractSection(text, 'Security notes') ?? '';
  const decisionsTaken = extractSection(text, 'Decisions taken') ?? '';
  const needsFromUser = extractSection(text, 'Needs from user') ?? '';

  const logBody = extractSection(text, 'Log') ?? '';
  const log = logBody
    .split('\n')
    .map((l) => l.replace(/^[-*]\s+/, '').trim())
    .filter(Boolean);

  const validation = validateTaskContent(text, filePath || `${id}.md`);

  return {
    id,
    filePath,
    title,
    status: parsedStatus.status,
    rawStatus,
    blockedFrom: parsedStatus.blockedFrom,
    blockedReason: parsedStatus.blockedReason,
    supersededBy: parsedStatus.supersededBy,
    valid: validation.valid,
    validationErrors: validation.errors,
    validationWarnings: validation.warnings,
    filesPending: validation.filesPending,
    mtimeMs,
    source,
    proof,
    problem,
    acceptanceCriteria,
    outOfScope,
    approach,
    files,
    slices,
    testScope,
    securityNotes,
    decisionsTaken,
    needsFromUser,
    log,
    orchestration: parseOrchestration(text),
  };
}

/**
 * Lossless update of the `## Status:` line.
 */
function replaceStatusLine(rawText, newStatusValue) {
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
  const normalized = rawText.replace(/\r\n/g, '\n');
  let updated;
  if (/^## Status:\s*.*$/m.test(normalized)) {
    updated = normalized.replace(/^## Status:\s*.*$/m, () => `## Status: ${newStatusValue}`);
  } else if (LEGACY_STATUS_RE.test(normalized.split(/^## /m)[0])) {
    updated = normalized.replace(LEGACY_STATUS_RE, () => `## Status: ${newStatusValue}`);
  } else {
    updated = normalized.replace(/^(# .*\n)/, `$1\n## Status: ${newStatusValue}\n`);
  }
  return eol === '\r\n' ? updated.replace(/\n/g, '\r\n') : updated;
}

/**
 * Lossless update of a specific `## <Heading>` section body while preserving leading HTML comments.
 */
function replaceSectionBody(rawText, heading, newBody) {
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
  const normalized = rawText.replace(/\r\n/g, '\n');
  const re = new RegExp(`(^## ${heading}[^\\n]*\\n)([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm');
  const match = normalized.match(re);
  const cleanBody = String(newBody ?? '').trim();

  let updated;
  if (match) {
    const existingBody = match[2];
    const leadingComments = (existingBody.match(/^(?:\s*<!--[\s\S]*?-->\s*\n)*/) || [''])[0];
    const replacement = `${match[1]}${leadingComments}${cleanBody ? `${cleanBody}\n\n` : '\n'}`;
    // function replacer: user text may contain `$&`, `$1`, `$$` (String.replace patterns)
    updated = normalized.replace(re, () => replacement);
  } else {
    const sepNewline = normalized.endsWith('\n') ? '\n' : '\n\n';
    updated = `${normalized}${sepNewline}## ${heading}\n${cleanBody}\n`;
  }
  return eol === '\r\n' ? updated.replace(/\n/g, '\r\n') : updated;
}

/**
 * Lossless update of a single acceptance criterion line by index.
 */
function updateAcLineInMarkdown(rawText, acIndex, { done, evidence, text }) {
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
  const normalized = rawText.replace(/\r\n/g, '\n');
  const re = /(^## Acceptance criteria[^\n]*\n)([\s\S]*?)(?=^## |$(?![\s\S]))/m;
  const match = normalized.match(re);
  if (!match) {
    throw new StoreError('AC_SECTION_MISSING', 'Seção "## Acceptance criteria" não encontrada', 422);
  }

  let currentIdx = 0;
  let found = false;
  const lines = match[2].split('\n').map((line) => {
    const m = line.match(/^- \[([ x])\]\s*(.*)$/);
    if (!m) return line;
    if (currentIdx++ !== acIndex) return line;
    found = true;
    const parts = m[2].split('— evidence:');
    const existingText = parts[0].trim();
    const existingEv = parts.length > 1 ? parts.slice(1).join('— evidence:').trim() : '';
    const nextDone = done !== undefined ? Boolean(done) : m[1] === 'x';
    const nextText = text !== undefined ? String(text).replace(/[\r\n]+/g, ' ').trim() : existingText;
    const nextEv = evidence !== undefined ? String(evidence).replace(/[\r\n]+/g, ' ').trim() : existingEv;
    return `- [${nextDone ? 'x' : ' '}] ${nextText} — evidence: ${nextEv}`;
  });

  if (!found) {
    throw new StoreError('AC_NOT_FOUND', `Critério de aceite #${acIndex} não encontrado`, 404);
  }

  const updated = normalized.replace(re, () => `${match[1]}${lines.join('\n')}`);
  return eol === '\r\n' ? updated.replace(/\n/g, '\r\n') : updated;
}

/**
 * Lossless append of a log entry under `## Log`.
 */
function appendLogLine(rawText, entry) {
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
  const normalized = rawText.replace(/\r\n/g, '\n');
  const re = /(^## Log[^\n]*\n)([\s\S]*?)(?=^## |$(?![\s\S]))/m;
  const match = normalized.match(re);
  let updated;
  if (match) {
    const body = match[2].replace(/\s+$/, '');
    const nextBody = body ? `${body}\n- ${entry}\n` : `- ${entry}\n`;
    updated = normalized.replace(re, () => `${match[1]}${nextBody}`);
  } else {
    const tail = normalized.endsWith('\n') ? '\n' : '\n\n';
    updated = `${normalized}${tail}## Log\n- ${entry}\n`;
  }
  return eol === '\r\n' ? updated.replace(/\n/g, '\r\n') : updated;
}

/** One "## Files" line; "TBD: <who>" stays as text. */
function fileLine(raw) {
  const text = String(raw).replace(/[\r\n]+/g, ' ').trim().replace(/^-\s+/, ''); // a line break would open a new section
  if (/^TBD\b/.test(text)) return `- ${text.replace(/\s+/g, ' ')}`;
  const path = normalizeFilePath(text) || text;
  if (/^(\/|[a-z]:)/i.test(path) || path.split('/').includes('..')) {
    throw new StoreError('INVALID_FILE_PATH', `Use um caminho dentro do projeto, sem "..": ${path}`, 400);
  }
  return `- \`${path}\``;
}

/**
 * Builds a valid task markdown document that passes scripts/validate-task.mjs with 0 errors.
 */
function buildTaskMarkdown(input) {
  const title = String(input.title).trim();
  const source = String(input.source || '').trim() || 'Solicitação via Harness Hub';
  const proof = String(input.proof || '').trim() || TEXT_TBD;
  const problem = String(input.problem || '').trim() || TEXT_TBD;

  const rawAcs = Array.isArray(input.acceptanceCriteria) ? input.acceptanceCriteria : [];
  const acLines =
    rawAcs.length > 0
      ? rawAcs.map((ac) => {
          if (typeof ac === 'string') {
            return `- [ ] ${ac.trim()} — evidence: `;
          }
          const mark = ac.done ? 'x' : ' ';
          const ev = ac.evidence ? String(ac.evidence).trim() : '';
          return `- [${mark}] ${String(ac.text || '').trim()} — evidence: ${ev}`;
        })
      : [`- [ ] O que "${title}" pede foi entregue e conferido — evidence: `];

  const rawOut = Array.isArray(input.outOfScope) ? input.outOfScope : [];
  const outLines =
    rawOut.length > 0
      ? rawOut.map((o) => `- ${String(o).trim()}`)
      : ['- Alterações fora dos arquivos listados em Files'];

  const approach = String(input.approach || '').trim() || TEXT_TBD;

  const rawFiles = Array.isArray(input.files) ? input.files : [];
  const fileLines =
    rawFiles.length > 0
      ? rawFiles.map((f) => {
          return fileLine(f);
        })
      : [fileLine(FILES_TBD)];

  const testScope = String(input.testScope || '').trim() || TEXT_TBD;

  const securityNotes = String(input.securityNotes || '').trim() || 'none';
  const today = localDay();
  const actor = input.actor || 'user';

  const normLabels = normalizeLabels(input.labels);
  const normDeps = Array.isArray(input.dependsOn)
    ? input.dependsOn.filter(Boolean)
    : typeof input.dependsOn === 'string' && input.dependsOn.trim()
      ? input.dependsOn.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
  const hasOrchestration = Boolean(
    input.environment ||
      normLabels.length > 0 ||
      input.assignee ||
      input.priority ||
      input.parentTaskId ||
      normDeps.length > 0 ||
      input.nextInChain,
  );
  const orchestrationLines = hasOrchestration
    ? [
        '## Orchestration',
        `- **Environment:** ${input.environment || 'work'}`,
        `- **Agent:** ${input.assignee || 'unassigned'}`,
        `- **Priority:** ${input.priority || 'P2'}`,
        `- **Labels:** ${normLabels.length > 0 ? normLabels.join(', ') : 'none'}`,
        `- **Parent:** ${input.parentTaskId || 'none'}`,
        `- **Depends on:** ${normDeps.length > 0 ? normDeps.join(', ') : 'none'}`,
        `- **Next in chain:** ${input.nextInChain || 'none'}`,
        '',
      ]
    : [];

  return [
    `# Task: ${title}`,
    '',
    '## Status: PLANNING',
    '<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->',
    '',
    '## Source',
    source,
    '',
    '## Proof',
    proof,
    '',
    ...orchestrationLines,
    '## Problem',
    problem,
    '',
    '## Acceptance criteria',
    '<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->',
    ...acLines,
    '',
    '## Out of scope',
    ...outLines,
    '',
    '## Approach',
    approach,
    '',
    '## Files',
    ...fileLines,
    '',
    '## Test scope',
    testScope,
    '',
    '## Security notes',
    securityNotes,
    '',
    '## Decisions taken',
    '<!-- Level B decisions made autonomously, one line each with reason -->',
    '',
    '## Needs from user',
    '<!-- Level C only: decisions, credentials, access, paid resources. Empty = proceed. -->',
    '',
    '## Log',
    `<!-- date — agent — what happened -->`,
    `- ${today} — ${actor} — tarefa criada`,
    '',
  ].join('\n');
}

/**
 * Factory for an isolated Harness Hub store bound to `rootDir`.
 */
export function createStore(rootDir) {
  const root = resolve(rootDir);
  const specsDir = join(root, '.specs');
  const tasksDir = join(specsDir, 'tasks');
  const hubDir = join(specsDir, 'hub');
  const locksDir = join(hubDir, 'locks');
  const boardPath = join(hubDir, 'board.json');
  const logsDir = join(specsDir, 'logs');
  const incidentsPath = join(specsDir, 'harness', 'incidents.jsonl');
  const agentsDir = join(root, '.claude', 'agents');

  // ---- board.json helpers ----
  /** `problem` says why the file cannot be used; a missing file is not a problem, it is a new board. */
  function loadBoard() {
    let parsed = {};
    let problem = null;
    const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
    try {
      parsed = JSON.parse(readFileSync(boardPath, 'utf8'));
      if (!isObject(parsed) || (parsed.tasks !== undefined && !isObject(parsed.tasks))) throw new Error('not a board');
    } catch (err) {
      parsed = {};
      if (err.code !== 'ENOENT') {
        problem = 'O arquivo .specs/hub/board.json está ilegível (conflito de merge ou JSON inválido). O Hub não grava nada até ele ser corrigido.';
      }
    }
    return {
      problem,
      board: {
        version: parsed.version || 1,
        config: { ...DEFAULT_CONFIG, ...(parsed.config || {}) },
        tasks: parsed.tasks || {},
        activity: Array.isArray(parsed.activity) ? parsed.activity : [],
      },
    };
  }

  /** For reading only: an unreadable file reads as an empty board. */
  const readBoard = () => loadBoard().board;
  const boardProblem = () => loadBoard().problem;

  /** For changes: call it before touching any file, so a refused change leaves nothing half done. */
  function editBoard() {
    const { board, problem } = loadBoard();
    if (problem) throw new StoreError('BOARD_UNREADABLE', problem, 409);
    return board;
  }

  function writeBoard(board) {
    editBoard(); // whatever the caller read, a damaged file is never replaced
    const normalized = {
      version: 1,
      config: { ...DEFAULT_CONFIG, ...(board.config || {}) },
      tasks: board.tasks || {},
      activity: (board.activity || []).slice(0, 200),
    };
    atomicWriteFile(boardPath, `${JSON.stringify(normalized, null, 2)}\n`);
    return normalized;
  }

  function pushActivity(board, { actor = 'user', engine = null, type, taskId = null, message, commit = null }) {
    const evt = {
      id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ts: new Date().toISOString(),
      actor,
      engine,
      type,
      taskId,
      message,
      ...(commit ? { commit } : {}),
    };
    board.activity = [evt, ...(board.activity || [])].slice(0, 200);
    return evt;
  }

  function recordActivity(event) {
    const board = editBoard();
    const evt = pushActivity(board, event);
    writeBoard(board);
    return evt;
  }

  function updateConfig(patch = {}) {
    const board = editBoard();
    if (patch.autoRunOnInProgress !== undefined) {
      if (typeof patch.autoRunOnInProgress !== 'boolean') {
        throw new StoreError('INVALID_CONFIG', 'autoRunOnInProgress deve ser boolean', 400);
      }
      board.config.autoRunOnInProgress = patch.autoRunOnInProgress;
    }
    if (patch.autoCommitOnReady !== undefined) {
      if (typeof patch.autoCommitOnReady !== 'boolean') {
        throw new StoreError('INVALID_CONFIG', 'autoCommitOnReady deve ser boolean', 400);
      }
      board.config.autoCommitOnReady = patch.autoCommitOnReady;
    }
    if (patch.maxConcurrentRuns !== undefined) {
      const n = Number(patch.maxConcurrentRuns);
      if (!Number.isInteger(n) || n < 1 || n > 10) {
        throw new StoreError('INVALID_CONFIG', 'maxConcurrentRuns deve ser inteiro entre 1 e 10', 400);
      }
      board.config.maxConcurrentRuns = n;
    }
    if (patch.defaultEngine !== undefined) {
      if (typeof patch.defaultEngine !== 'string' || !ENGINE_IDS.includes(patch.defaultEngine)) {
        throw new StoreError('INVALID_CONFIG', `Engine inválido: ${patch.defaultEngine}`, 400);
      }
      board.config.defaultEngine = patch.defaultEngine;
    }
    if (patch.defaultMode !== undefined) {
      if (!['impl', 'verify'].includes(patch.defaultMode)) {
        throw new StoreError('INVALID_CONFIG', `Modo inválido: ${patch.defaultMode}`, 400);
      }
      board.config.defaultMode = patch.defaultMode;
    }
    if (patch.theme !== undefined) {
      if (!ALLOWED_THEMES.has(patch.theme)) {
        throw new StoreError(
          'INVALID_CONFIG',
          `Tema inválido: "${patch.theme}". Use dark ou light.`,
          400,
        );
      }
      board.config.theme = patch.theme;
    }
    if (patch.boardViewMode !== undefined) {
      if (!ALLOWED_BOARD_VIEW_MODES.has(patch.boardViewMode)) {
        throw new StoreError(
          'INVALID_CONFIG',
          `Modo de visualização inválido: "${patch.boardViewMode}". Use dual ou unified.`,
          400,
        );
      }
      board.config.boardViewMode = patch.boardViewMode;
    }
    if (patch.autoArchiveDays !== undefined) {
      const days = Number(patch.autoArchiveDays);
      if (!Number.isInteger(days) || days < 0 || days > 365) {
        throw new StoreError('INVALID_CONFIG', 'autoArchiveDays deve ser inteiro entre 0 e 365', 400);
      }
      board.config.autoArchiveDays = days;
    }
    if (patch.autoExpireDays !== undefined) {
      const days = Number(patch.autoExpireDays);
      if (!Number.isInteger(days) || days < 0 || days > 365) {
        throw new StoreError('INVALID_CONFIG', 'autoExpireDays deve ser inteiro entre 0 e 365', 400);
      }
      board.config.autoExpireDays = days;
    }
    writeBoard(board);
    return board.config;
  }

  // ---- Atomic Locks (.specs/hub/locks/<id>.lock) ----
  function getLockPath(taskId) {
    validateTaskId(taskId);
    return safeJoin(locksDir, `${taskId}.lock`);
  }

  function isLockStale(holder) {
    if (!holder || typeof holder !== 'object') return false;
    if (holder.ttlMs > 0 && holder.acquiredAt) {
      const elapsed = Date.now() - Date.parse(holder.acquiredAt);
      if (Number.isFinite(elapsed) && elapsed > holder.ttlMs) return true;
    }
    if (holder.runId && holder.pid && !isProcessAlive(holder.pid)) {
      return true;
    }
    return false;
  }

  function getLock(taskId) {
    const lockPath = getLockPath(taskId);
    if (!existsSync(lockPath)) return null;
    try {
      return JSON.parse(readFileSync(lockPath, 'utf8'));
    } catch {
      return { taskId, agent: 'unknown', corrupted: true };
    }
  }

  function cleanupStaleLocks() {
    if (!existsSync(locksDir) || boardProblem()) return [];
    const recovered = [];
    for (const file of readdirSync(locksDir)) {
      if (!file.endsWith('.lock')) continue;
      const fullPath = join(locksDir, file);
      try {
        const holder = JSON.parse(readFileSync(fullPath, 'utf8'));
        if (isLockStale(holder)) {
          unlinkSync(fullPath);
          recovered.push(holder);
        }
      } catch {
        // Ignore transient read race
      }
    }
    if (recovered.length > 0) {
      const board = readBoard();
      for (const h of recovered) {
        pushActivity(board, {
          actor: 'system',
          type: 'lock_recovered',
          taskId: h.taskId || null,
          message: `Lock órfão recuperado de ${h.agent || 'unknown'}`,
        });
      }
      writeBoard(board);
    }
    return recovered;
  }

  function acquireLock(
    taskId,
    { agent = 'user', engine = 'mock', runId = null, pid = process.pid, ttlMs = 0, previousStatus = null } = {},
  ) {
    editBoard(); // without its metadata a card could start with the wrong tier or agent
    const lockPath = getLockPath(taskId);
    mkdirSync(locksDir, { recursive: true });

    const payload = {
      taskId,
      agent,
      engine,
      runId,
      pid,
      ttlMs,
      previousStatus,
      acquiredAt: new Date().toISOString(),
    };

    const tryOpen = () => {
      const fd = openSync(lockPath, 'wx');
      try {
        writeSync(fd, JSON.stringify(payload, null, 2), 0, 'utf8');
      } finally {
        closeSync(fd);
      }
      return { ok: true, lock: payload };
    };

    try {
      return tryOpen();
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }

    // Lock already exists — inspect and recover if stale
    const holder = getLock(taskId);
    if (holder && !holder.corrupted && isLockStale(holder)) {
      try {
        unlinkSync(lockPath);
        recordActivity({
          actor: 'system',
          type: 'lock_recovered',
          taskId,
          message: `Lock expirado/órfão recuperado de ${holder.agent || 'unknown'}`,
        });
        return tryOpen();
      } catch (retryErr) {
        if (retryErr.code === 'EEXIST') {
          return { ok: false, holder: getLock(taskId) };
        }
        if (retryErr.code === 'ENOENT') {
          try {
            return tryOpen();
          } catch (e2) {
            if (e2.code === 'EEXIST') return { ok: false, holder: getLock(taskId) };
            throw e2;
          }
        }
        throw retryErr;
      }
    }

    return { ok: false, holder };
  }

  function releaseLock(taskId, { agent = null, runId = null, force = false } = {}) {
    const lockPath = getLockPath(taskId);
    if (!existsSync(lockPath)) {
      return { ok: true, released: false, holder: null };
    }
    const holder = getLock(taskId);
    if (!force && holder && !holder.corrupted) {
      const ownerMatch =
        (agent && holder.agent === agent) || (runId && holder.runId && holder.runId === runId);
      if (!ownerMatch) {
        return {
          ok: false,
          code: 'LOCK_NOT_OWNER',
          statusCode: 409,
          message: `Lock pertence a ${holder.agent}`,
          holder,
        };
      }
    }
    try {
      unlinkSync(lockPath);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    return { ok: true, released: true, holder };
  }

  // ---- Task reading & merging ----
  function resolveTaskFile(taskId) {
    validateTaskId(taskId);
    return safeJoin(tasksDir, `${taskId}.md`);
  }

  function buildMergedMeta(taskParsed, boardMeta = {}, defaultEngine = 'mock') {
    const rawMeta = { ...taskParsed.orchestration };
    for (const [k, v] of Object.entries(boardMeta)) if (v !== undefined) rawMeta[k] = v;
    const tier = TIERS.includes(rawMeta.tier) ? rawMeta.tier : 'T2';
    const type = TYPES.includes(rawMeta.type) ? rawMeta.type : 'Feature';
    const priority = PRIORITIES.includes(rawMeta.priority) ? rawMeta.priority : 'P2';
    const environment = ENVIRONMENTS.includes(rawMeta.environment) ? rawMeta.environment : 'work';
    const sensitiveSurface = Boolean(rawMeta.sensitiveSurface);
    const userFacing = Boolean(rawMeta.userFacing);
    const meta = {
      priority,
      tier,
      type,
      environment,
      labels: normalizeLabels(rawMeta.labels),
      parentTaskId: rawMeta.parentTaskId || null,
      dependsOn: Array.isArray(rawMeta.dependsOn) ? rawMeta.dependsOn : [],
      boardLane: statusToDefaultLane(taskParsed.status, { ...rawMeta, type }),
      assignee: rawMeta.assignee || null,
      reviewer: rawMeta.reviewer || null,
      reviewersRequired: getRequiredReviewers({ tier, type, sensitiveSurface, userFacing }),
      reviewersApproved: Array.isArray(rawMeta.reviewersApproved) ? rawMeta.reviewersApproved : [],
      sensitiveSurface,
      userFacing,
      aiEngine: rawMeta.aiEngine || defaultEngine,
      order: typeof rawMeta.order === 'number' ? rawMeta.order : 0,
      blockedNeedsUser: Boolean(rawMeta.blockedNeedsUser),
      blockedFrom: taskParsed.blockedFrom || rawMeta.blockedFrom || null,
      archived: Boolean(rawMeta.archived),
      archivedAt: rawMeta.archivedAt || null,
      expiresAt: rawMeta.expiresAt || null,
      schedule: rawMeta.schedule || null,
      githubIssue: rawMeta.githubIssue || null,
      lastRun: rawMeta.lastRun && typeof rawMeta.lastRun === 'object' ? rawMeta.lastRun : null,
      createdAt: rawMeta.createdAt || new Date(taskParsed.mtimeMs || Date.now()).toISOString(),
    };
    return meta;
  }

  function readTaskById(taskId, board = null) {
    const filePath = resolveTaskFile(taskId);
    if (!existsSync(filePath)) return null;
    const b = board || readBoard();
    const stat = statSync(filePath);
    const rawText = readFileSync(filePath, 'utf8');
    const relPath = relative(root, filePath).replace(/\\/g, '/');
    const parsed = parseTaskMarkdown(rawText, { id: taskId, filePath: relPath, mtimeMs: stat.mtimeMs });
    const meta = buildMergedMeta(parsed, b.tasks[taskId] || {}, b.config.defaultEngine);
    const lock = getLock(taskId);
    return {
      ...parsed,
      blockedFrom: parsed.blockedFrom || (parsed.status === 'BLOCKED' ? meta.blockedFrom : null),
      meta,
      lock,
      activeRun: null,
    };
  }

  function listTasks() {
    if (!existsSync(tasksDir)) return [];
    const board = readBoard();
    const entries = readdirSync(tasksDir).filter((f) => f.endsWith('.md'));
    const tasks = [];
    for (const file of entries) {
      const id = file.slice(0, -3);
      if (!TASK_ID_RE.test(id)) continue;
      const task = readTaskById(id, board);
      if (task) tasks.push(task);
    }
    tasks.sort((a, b) => {
      const pDiff = (PRIORITY_RANK[a.meta.priority] ?? 2) - (PRIORITY_RANK[b.meta.priority] ?? 2);
      if (pDiff !== 0) return pDiff;
      if (a.meta.order !== b.meta.order) return a.meta.order - b.meta.order;
      return a.id.localeCompare(b.id);
    });
    return tasks;
  }

  function assertExpectedMtime(task, expectedMtimeMs) {
    if (expectedMtimeMs !== undefined && expectedMtimeMs !== null) {
      const diff = Math.abs(task.mtimeMs - Number(expectedMtimeMs));
      if (diff > 1) {
        throw new StoreError(
          'CONFLICT',
          'Arquivo alterado fora do Hub',
          409,
          { diskTask: task, currentMtimeMs: task.mtimeMs },
        );
      }
    }
  }

  // ---- Task mutations ----
  function createTask(input = {}) {
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title) {
      throw new StoreError('TITLE_REQUIRED', 'Título obrigatório', 400);
    }

    const board = editBoard();
    const boardLane = input.boardLane || 'planned';
    if (!PLANNING_LANES.includes(boardLane)) {
      throw new StoreError(
        'INVALID_LANE',
        `Raia de criação inválida: "${boardLane}". Use ${PLANNING_LANES.join(', ')}.`,
        400,
      );
    }

    const tier = input.tier || 'T2';
    if (!TIERS.includes(tier)) {
      throw new StoreError('INVALID_TIER', `Tier inválido: "${tier}"`, 400);
    }

    const type = input.type || (boardLane === 'to_fix' ? 'Bug' : 'Feature');
    if (!TYPES.includes(type)) {
      throw new StoreError('INVALID_TYPE', `Tipo inválido: "${type}"`, 400);
    }

    const priority = input.priority || 'P2';
    if (!PRIORITIES.includes(priority)) {
      throw new StoreError('INVALID_PRIORITY', `Prioridade inválida: "${priority}"`, 400);
    }

    const environment = input.environment || 'work';
    if (!ENVIRONMENTS.includes(environment)) {
      throw new StoreError(
        'INVALID_ENVIRONMENT',
        `Ambiente inválido: "${environment}". Use ${ENVIRONMENTS.join(', ')}.`,
        400,
      );
    }

    if (input.aiEngine !== undefined) {
      validateAiEngine(input.aiEngine);
    }

    const labels = normalizeLabels(input.labels);
    const parentTaskId = normalizeParentTaskId(input.parentTaskId);
    const dependsOn = normalizeDependsOn(input.dependsOn);

    const assignee = input.assignee || null;
    const reviewer = input.reviewer || null;
    const reviewCheck = validateReviewerAssignment({ tier, assignee, reviewer });
    if (!reviewCheck.ok) {
      throw new StoreError(reviewCheck.code, reviewCheck.message, reviewCheck.statusCode);
    }

    const quickCreate = Boolean(input.quickCreate);
    const acs = Array.isArray(input.acceptanceCriteria)
      ? input.acceptanceCriteria.filter((a) => (typeof a === 'string' ? a.trim() : a?.text?.trim()))
      : [];
    if (!quickCreate && tier !== 'Prototype' && acs.length === 0) {
      throw new StoreError(
        'AC_REQUIRED',
        'Informe ao menos 1 critério de aceite para tarefas T2/T3/Hotfix',
        400,
      );
    }

    mkdirSync(tasksDir, { recursive: true });
    const prefix = input.idPrefix ? String(input.idPrefix).replace(/[^a-z0-9-]/gi, '').toLowerCase() : 'task';
    const baseSlug = `${prefix}-${slugify(title)}`;
    let candidateId = baseSlug;
    let suffix = 2;
    while (existsSync(resolveTaskFile(candidateId))) {
      candidateId = `${baseSlug}-${suffix++}`;
    }
    validateTaskId(candidateId);

    const filePath = resolveTaskFile(candidateId);
    const markdown = buildTaskMarkdown({
      ...input,
      title,
      priority,
      environment,
      labels,
      parentTaskId,
      dependsOn,
      acceptanceCriteria: acs,
    });
    const check = validateTaskContent(markdown, filePath);
    if (!check.valid) {
      throw new StoreError('TASK_INVALID', `Card não criado: ${check.errors.map(explainError).join('. ')}`, 422, { validationErrors: check.errors });
    }
    atomicWriteFile(filePath, markdown);

    const now = new Date().toISOString();
    const existingOrders = Object.values(board.tasks).map((t) => (typeof t.order === 'number' ? t.order : 0));
    const nextOrder = existingOrders.length ? Math.max(...existingOrders) + 10 : 10;

    board.tasks[candidateId] = {
      priority,
      tier,
      type,
      environment,
      labels,
      parentTaskId,
      dependsOn,
      boardLane,
      assignee,
      reviewer,
      reviewersApproved: Array.isArray(input.reviewersApproved) ? input.reviewersApproved : [],
      sensitiveSurface: Boolean(input.sensitiveSurface),
      userFacing: Boolean(input.userFacing),
      aiEngine: input.aiEngine || board.config.defaultEngine || 'mock',
      order: typeof input.order === 'number' ? input.order : nextOrder,
      blockedNeedsUser: false,
      blockedFrom: null,
      archived: false,
      archivedAt: null,
      expiresAt: null,
      schedule: input.schedule || null,
      githubIssue: input.githubIssue || null,
      createdAt: now,
    };

    pushActivity(board, {
      actor: input.actor || 'user',
      engine: input.aiEngine || null,
      type: 'task_created',
      taskId: candidateId,
      message: `Tarefa criada: ${title}`,
    });
    writeBoard(board);

    return readTaskById(candidateId, board);
  }

  function validateTaskDraft(draft = {}) {
    const title = typeof draft.title === 'string' ? draft.title.trim() : '';
    if (!title) {
      throw new StoreError('TITLE_REQUIRED', 'Título obrigatório', 400);
    }
    const boardLane = draft.boardLane || 'planned';
    if (!PLANNING_LANES.includes(boardLane)) {
      throw new StoreError(
        'INVALID_LANE',
        `Raia de criação inválida: "${boardLane}". Use ${PLANNING_LANES.join(', ')}.`,
        400,
      );
    }
    const tier = draft.tier || 'T2';
    if (!TIERS.includes(tier)) {
      throw new StoreError('INVALID_TIER', `Tier inválido: "${tier}"`, 400);
    }
    const type = draft.type || (boardLane === 'to_fix' ? 'Bug' : 'Feature');
    if (!TYPES.includes(type)) {
      throw new StoreError('INVALID_TYPE', `Tipo inválido: "${type}"`, 400);
    }
    const priority = draft.priority || 'P2';
    if (!PRIORITIES.includes(priority)) {
      throw new StoreError('INVALID_PRIORITY', `Prioridade inválida: "${priority}"`, 400);
    }
    const environment = draft.environment || 'work';
    if (!ENVIRONMENTS.includes(environment)) {
      throw new StoreError(
        'INVALID_ENVIRONMENT',
        `Ambiente inválido: "${environment}". Use ${ENVIRONMENTS.join(', ')}.`,
        400,
      );
    }
    if (draft.aiEngine !== undefined) {
      validateAiEngine(draft.aiEngine);
    }
    const reviewCheck = validateReviewerAssignment({
      tier,
      assignee: draft.assignee || null,
      reviewer: draft.reviewer || null,
    });
    if (!reviewCheck.ok) {
      throw new StoreError(reviewCheck.code, reviewCheck.message, reviewCheck.statusCode);
    }
    const quickCreate = Boolean(draft.quickCreate);
    const acs = Array.isArray(draft.acceptanceCriteria)
      ? draft.acceptanceCriteria.filter((a) => (typeof a === 'string' ? a.trim() : a?.text?.trim()))
      : [];
    if (!quickCreate && tier !== 'Prototype' && acs.length === 0) {
      throw new StoreError(
        'AC_REQUIRED',
        `Informe ao menos 1 critério de aceite para "${title}"`,
        400,
      );
    }
  }

  function createTaskChain(input = {}) {
    const rawTasks = Array.isArray(input.tasks) ? input.tasks : [];
    if (rawTasks.length === 0) {
      throw new StoreError('CHAIN_TASKS_REQUIRED', 'Informe ao menos 1 tarefa na cadeia.', 400);
    }

    const defaultEnv = input.environment || 'work';
    if (!ENVIRONMENTS.includes(defaultEnv)) {
      throw new StoreError(
        'INVALID_ENVIRONMENT',
        `Ambiente inválido: "${defaultEnv}". Use ${ENVIRONMENTS.join(', ')}.`,
        400,
      );
    }
    if (input.aiEngine !== undefined) {
      validateAiEngine(input.aiEngine);
    }
    const baseLabels = normalizeLabels(input.labels);
    const defaultLane = input.boardLane || 'planned';
    const defaultActor = input.actor || 'maestro';

    // Validate parent upfront
    let existingParentId = null;
    let parentDraft = null;
    if (typeof input.parent === 'string' && input.parent.trim()) {
      existingParentId = normalizeParentTaskId(input.parent);
      const foundParent = readTaskById(existingParentId);
      if (!foundParent) {
        throw new StoreError('NOT_FOUND', `Tarefa pai não encontrada: ${existingParentId}`, 404);
      }
    } else if (input.parent && typeof input.parent === 'object') {
      parentDraft = {
        ...input.parent,
        boardLane: input.parent.boardLane || defaultLane,
        environment: input.parent.environment || defaultEnv,
        labels: normalizeLabels([...baseLabels, ...(normalizeLabels(input.parent.labels))]),
        aiEngine: input.parent.aiEngine !== undefined ? input.parent.aiEngine : input.aiEngine,
        actor: input.parent.actor || defaultActor,
      };
      validateTaskDraft(parentDraft);
    }

    // Index steps by symbolic key and validate all drafts before touching disk
    const steps = [];
    const stepByKey = new Map();
    for (let i = 0; i < rawTasks.length; i++) {
      const raw = rawTasks[i];
      if (!raw || typeof raw !== 'object') {
        throw new StoreError('INVALID_CHAIN_STEP', `Etapa #${i + 1} da cadeia inválida.`, 400);
      }
      const key = String(raw.key || raw.id || `S${i + 1}`).trim();
      if (stepByKey.has(key)) {
        throw new StoreError('DUPLICATE_STEP_KEY', `Chave duplicada na cadeia: "${key}"`, 400);
      }
      const mergedStep = {
        ...raw,
        key,
        boardLane: raw.boardLane || defaultLane,
        environment: raw.environment || defaultEnv,
        labels: normalizeLabels([...baseLabels, ...(normalizeLabels(raw.labels))]),
        aiEngine: raw.aiEngine !== undefined ? raw.aiEngine : input.aiEngine,
        actor: raw.actor || defaultActor,
        rawDependsOn: Array.isArray(raw.dependsOn)
          ? raw.dependsOn.map((d) => String(d || '').trim()).filter(Boolean)
          : typeof raw.dependsOn === 'string'
            ? raw.dependsOn.split(',').map((d) => d.trim()).filter(Boolean)
            : [],
      };
      validateTaskDraft(mergedStep);
      stepByKey.set(key, mergedStep);
      steps.push(mergedStep);
    }

    // Validate external dependsOn IDs and build adjacency for topological sort + cycle check
    const dependents = new Map(steps.map((s) => [s.key, []]));
    for (const step of steps) {
      for (const dep of step.rawDependsOn) {
        if (dep === step.key) {
          throw new StoreError('SELF_DEPENDENCY', `Etapa "${step.key}" não pode depender de si mesma.`, 400);
        }
        if (stepByKey.has(dep)) {
          dependents.get(dep).push(step.key);
        } else {
          validateTaskId(dep);
        }
      }
    }

    const visitState = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = visited
    const topoOrder = [];
    const visit = (key) => {
      const st = visitState.get(key);
      if (st === 1) {
        throw new StoreError('DEPENDENCY_CYCLE', `Ciclo de dependências detectado em "${key}".`, 400);
      }
      if (st === 2) return;
      visitState.set(key, 1);
      const step = stepByKey.get(key);
      for (const dep of step.rawDependsOn) {
        if (stepByKey.has(dep)) visit(dep);
      }
      visitState.set(key, 2);
      topoOrder.push(step);
    };
    for (const step of steps) {
      visit(step.key);
    }

    // Materialize parent (if object) then tasks in topological order
    let createdParent = null;
    if (parentDraft) {
      createdParent = createTask(parentDraft);
      existingParentId = createdParent.id;
    }

    const idMap = {};
    const createdTasks = [];
    for (const step of topoOrder) {
      const resolvedDeps = step.rawDependsOn.map((dep) => idMap[dep] || dep);
      const nextSteps = (dependents.get(step.key) || []).map((k) => {
        const nextStep = stepByKey.get(k);
        return nextStep?.assignee ? `${nextStep.assignee} (${k}: ${nextStep.title})` : `${k}: ${nextStep.title}`;
      });
      const created = createTask({
        ...step,
        parentTaskId: step.parentTaskId || existingParentId || null,
        dependsOn: resolvedDeps,
        nextInChain: step.nextInChain || (nextSteps.length > 0 ? nextSteps.join('; ') : null),
      });
      idMap[step.key] = created.id;
      createdTasks.push(created);
    }

    recordActivity({
      actor: defaultActor,
      engine: input.aiEngine || null,
      type: 'chain_created',
      taskId: createdParent ? createdParent.id : createdTasks[0]?.id || null,
      message: `Cadeia criada com ${createdTasks.length} tarefa(s) (${defaultEnv})`,
    });

    return {
      parent: createdParent,
      tasks: createdTasks,
      idMap,
    };
  }

  function updateTask(taskId, patch = {}, { actor = 'user', expectedMtimeMs } = {}) {
    validateTaskId(taskId);
    const board = editBoard();
    const task = readTaskById(taskId, board);
    if (!task) {
      throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
    }
    assertExpectedMtime(task, expectedMtimeMs);

    const meta = { ...(board.tasks[taskId] || {}), ...task.meta };
    const nextTier = patch.tier !== undefined ? patch.tier : meta.tier;
    const nextAssignee = patch.assignee !== undefined ? patch.assignee : meta.assignee;
    const nextReviewer = patch.reviewer !== undefined ? patch.reviewer : meta.reviewer;

    if (patch.tier !== undefined && !TIERS.includes(patch.tier)) {
      throw new StoreError('INVALID_TIER', `Tier inválido: "${patch.tier}"`, 400);
    }
    if (patch.type !== undefined && !TYPES.includes(patch.type)) {
      throw new StoreError('INVALID_TYPE', `Tipo inválido: "${patch.type}"`, 400);
    }
    if (patch.priority !== undefined && !PRIORITIES.includes(patch.priority)) {
      throw new StoreError('INVALID_PRIORITY', `Prioridade inválida: "${patch.priority}"`, 400);
    }
    if (patch.environment !== undefined && !ENVIRONMENTS.includes(patch.environment)) {
      throw new StoreError(
        'INVALID_ENVIRONMENT',
        `Ambiente inválido: "${patch.environment}". Use ${ENVIRONMENTS.join(', ')}.`,
        400,
      );
    }
    if (patch.aiEngine !== undefined) {
      validateAiEngine(patch.aiEngine);
    }
    const nextLabels = patch.labels !== undefined ? normalizeLabels(patch.labels) : normalizeLabels(meta.labels);
    const nextParentTaskId =
      patch.parentTaskId !== undefined ? normalizeParentTaskId(patch.parentTaskId, taskId) : meta.parentTaskId || null;
    const nextDependsOn =
      patch.dependsOn !== undefined
        ? normalizeDependsOn(patch.dependsOn, taskId)
        : Array.isArray(meta.dependsOn)
          ? meta.dependsOn
          : [];
    if (patch.schedule && patch.schedule.destination && !DESTINATIONS.includes(patch.schedule.destination)) {
      throw new StoreError('INVALID_DESTINATION', `Destino inválido: "${patch.schedule.destination}"`, 400);
    }

    const reviewCheck = validateReviewerAssignment({
      tier: nextTier,
      assignee: nextAssignee,
      reviewer: nextReviewer,
    });
    if (!reviewCheck.ok) {
      throw new StoreError(reviewCheck.code, reviewCheck.message, reviewCheck.statusCode);
    }

    // Check if Prototype is being promoted to T2/T3 (AC-05.8)
    const promoted =
      (meta.tier === 'Prototype' || meta.type === 'Prototype') &&
      (nextTier === 'T2' || nextTier === 'T3');

    // Scope edits on an approved READY_TO_COMMIT card invalidate prior human approval
    // and return the card to IN_REVIEW so it cannot be committed without re-approval.
    const filesChanged =
      Array.isArray(patch.files) &&
      JSON.stringify(
        patch.files.map(
          (f) =>
            normalizeFilePath(String(f).replace(/[\r\n]+/g, ' ').trim().replace(/^-\s+/, '')) ||
            String(f).replace(/[\r\n]+/g, ' ').trim(),
        ),
      ) !== JSON.stringify(task.files || []);
    const acChanged =
      Array.isArray(patch.acceptanceCriteria) &&
      JSON.stringify(
        patch.acceptanceCriteria.map((ac) =>
          typeof ac === 'string'
            ? { done: false, text: ac.trim(), evidence: '' }
            : {
                done: Boolean(ac.done),
                text: String(ac.text || '').trim(),
                evidence: ac.evidence ? String(ac.evidence).trim() : '',
              },
        ),
      ) !==
        JSON.stringify(
          (task.acceptanceCriteria || []).map((ac) => ({
            done: Boolean(ac.done),
            text: String(ac.text || '').trim(),
            evidence: String(ac.evidence || '').trim(),
          })),
        );
    const problemChanged =
      patch.problem !== undefined && String(patch.problem ?? '').trim() !== String(task.problem ?? '').trim();
    const tierChanged = patch.tier !== undefined && nextTier !== meta.tier;
    // A new scope voids the user's approval in any column; an approved card also goes back to review.
    const scopeChanged = filesChanged || acChanged || problemChanged || tierChanged;
    const scopeChangedAfterApproval = task.status === 'READY_TO_COMMIT' && scopeChanged;
    const baseApproved = Array.isArray(patch.reviewersApproved)
      ? [...new Set(patch.reviewersApproved)]
      : meta.reviewersApproved || [];
    const nextReviewersApproved = scopeChanged
      ? baseApproved.filter((r) => r !== 'user')
      : baseApproved;

    // Update markdown ONLY if markdown fields changed, promoted, or scope edit returns card to IN_REVIEW (AC-05.6)
    const mdFields = [
      'problem',
      'proof',
      'source',
      'outOfScope',
      'approach',
      'files',
      'testScope',
      'securityNotes',
      'needsFromUser',
      'acceptanceCriteria',
    ];
    const hasMdChange = promoted || mdFields.some((k) => patch[k] !== undefined);

    if (hasMdChange || scopeChangedAfterApproval) {
      const filePath = resolveTaskFile(taskId);
      let rawText = readFileSync(filePath, 'utf8');
      if (patch.problem !== undefined) rawText = replaceSectionBody(rawText, 'Problem', patch.problem);
      if (patch.proof !== undefined) rawText = replaceSectionBody(rawText, 'Proof', patch.proof);
      if (patch.source !== undefined) rawText = replaceSectionBody(rawText, 'Source', patch.source);
      if (patch.approach !== undefined) rawText = replaceSectionBody(rawText, 'Approach', patch.approach);
      if (patch.testScope !== undefined) rawText = replaceSectionBody(rawText, 'Test scope', patch.testScope);
      if (patch.securityNotes !== undefined) {
        rawText = replaceSectionBody(rawText, 'Security notes', patch.securityNotes);
      }
      if (patch.needsFromUser !== undefined) {
        rawText = replaceSectionBody(rawText, 'Needs from user', patch.needsFromUser);
      }
      if (Array.isArray(patch.outOfScope)) {
        rawText = replaceSectionBody(
          rawText,
          'Out of scope',
          patch.outOfScope.map((o) => `- ${String(o).trim()}`).join('\n'),
        );
      }
      if (Array.isArray(patch.files)) {
        rawText = replaceSectionBody(
          rawText,
          'Files',
          patch.files.map(fileLine).join('\n'),
        );
      }
      if (Array.isArray(patch.acceptanceCriteria)) {
        const lines = patch.acceptanceCriteria.map((ac) => {
          if (typeof ac === 'string') return `- [ ] ${ac.trim()} — evidence: `;
          const mark = ac.done ? 'x' : ' ';
          const ev = ac.evidence ? String(ac.evidence).trim() : '';
          return `- [${mark}] ${String(ac.text || '').trim()} — evidence: ${ev}`;
        });
        rawText = replaceSectionBody(rawText, 'Acceptance criteria', lines.join('\n'));
      }
      if (promoted) {
        const today = localDay();
        rawText = appendLogLine(rawText, `${today} — ${actor} — promovido de Prototype para ${nextTier}`);
      }
      if (scopeChangedAfterApproval) {
        rawText = replaceStatusLine(rawText, 'IN_REVIEW');
        rawText = appendLogLine(
          rawText,
          `${localDay()} — ${actor} — READY_TO_COMMIT → IN_REVIEW (escopo alterado após aprovação)`,
        );
      }
      // An edit may leave a broken card broken, but never breaks a valid one.
      const check = validateTaskContent(rawText, filePath);
      if (task.valid && !check.valid) {
        throw new StoreError('TASK_INVALID', `A edição deixaria o card inválido: ${check.errors.map(explainError).join('. ')}`, 422, { validationErrors: check.errors });
      }
      atomicWriteFile(filePath, rawText);
    }

    // Update board.json metadata
    const nextMeta = {
      priority: patch.priority !== undefined ? patch.priority : meta.priority,
      tier: nextTier,
      type:
        patch.type !== undefined
          ? patch.type
          : promoted && meta.type === 'Prototype'
            ? 'Feature'
            : meta.type,
      environment: patch.environment !== undefined ? patch.environment : meta.environment || 'work',
      labels: nextLabels,
      parentTaskId: nextParentTaskId,
      dependsOn: nextDependsOn,
      boardLane: scopeChangedAfterApproval
        ? 'in_review'
        : patch.boardLane !== undefined && PLANNING_LANES.includes(patch.boardLane) && task.status === 'PLANNING'
          ? patch.boardLane
          : meta.boardLane,
      assignee: nextAssignee,
      reviewer: nextReviewer,
      reviewersApproved: nextReviewersApproved,
      sensitiveSurface:
        patch.sensitiveSurface !== undefined ? Boolean(patch.sensitiveSurface) : meta.sensitiveSurface,
      userFacing: patch.userFacing !== undefined ? Boolean(patch.userFacing) : meta.userFacing,
      aiEngine: patch.aiEngine !== undefined ? patch.aiEngine : meta.aiEngine,
      order: typeof patch.order === 'number' ? patch.order : meta.order,
      blockedNeedsUser:
        patch.blockedNeedsUser !== undefined ? Boolean(patch.blockedNeedsUser) : meta.blockedNeedsUser,
      blockedFrom: meta.blockedFrom || null,
      archived: patch.archived !== undefined ? Boolean(patch.archived) : Boolean(meta.archived),
      archivedAt: patch.archivedAt !== undefined ? patch.archivedAt : meta.archivedAt || null,
      expiresAt: patch.expiresAt !== undefined ? patch.expiresAt : meta.expiresAt || null,
      schedule: patch.schedule !== undefined ? patch.schedule : meta.schedule,
      githubIssue: patch.githubIssue !== undefined ? patch.githubIssue : meta.githubIssue,
      lastRun: meta.lastRun || null,
      createdAt: meta.createdAt || new Date().toISOString(),
    };

    board.tasks[taskId] = nextMeta;
    if (scopeChangedAfterApproval) {
      pushActivity(board, {
        actor,
        type: 'status_changed',
        taskId,
        message: 'READY_TO_COMMIT → IN_REVIEW (escopo alterado após aprovação)',
      });
    }
    pushActivity(board, {
      actor,
      type: promoted ? 'task_promoted' : 'task_updated',
      taskId,
      message: promoted
        ? `Protótipo promovido para ${nextTier}`
        : `Tarefa atualizada (${task.title})`,
    });
    writeBoard(board);

    return readTaskById(taskId, board);
  }

  /**
   * Puts many cards inside one main card (or outside any, with `mainId` null) with a single write and a single activity line.
   * Only the link changes, in board.json: no task file is touched. The caller checks the family rules.
   */
  function assignFamily(mainId, ids, { actor = 'user' } = {}) {
    const board = editBoard();
    const main = mainId === null ? null : readTaskById(mainId, board);
    if (mainId !== null && !main) throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${mainId}`, 404);
    for (const id of ids) {
      const task = readTaskById(id, board);
      if (!task) throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${id}`, 404);
      board.tasks[id] = { ...(board.tasks[id] || task.meta), parentTaskId: normalizeParentTaskId(mainId, id) };
    }
    pushActivity(board, {
      actor,
      type: 'family_assigned',
      taskId: mainId,
      message: main ? `${ids.length} card(s) dentro de ${main.title}` : `${ids.length} card(s) fora de qualquer card principal`,
    });
    writeBoard(board);
  }

  /** `expectedText`: the criterion the caller saw at this position; another one there means the list changed. */
  function toggleAc(taskId, acIndex, { done, evidence, text, expectedText, actor = 'user', expectedMtimeMs } = {}) {
    validateTaskId(taskId);
    const board = editBoard();
    const task = readTaskById(taskId, board);
    if (!task) {
      throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
    }
    assertExpectedMtime(task, expectedMtimeMs);

    const existingAc = task.acceptanceCriteria[acIndex];
    if (!existingAc) {
      throw new StoreError('AC_NOT_FOUND', `Critério de aceite #${acIndex} não encontrado`, 404);
    }
    if (expectedText !== undefined && expectedText !== existingAc.text) {
      throw new StoreError('CONFLICT', 'Os critérios deste card mudaram. Confira a lista e marque de novo.', 409);
    }

    const nextDone = done !== undefined ? Boolean(done) : !existingAc.done;
    const nextEvidence =
      evidence !== undefined ? String(evidence).replace(/[\r\n]+/g, ' ').trim() : existingAc.evidence;

    if (nextDone && !nextEvidence) {
      throw new StoreError('EVIDENCE_REQUIRED', 'Evidência obrigatória', 400);
    }

    const filePath = resolveTaskFile(taskId);
    const rawText = readFileSync(filePath, 'utf8');
    const updatedText = updateAcLineInMarkdown(rawText, acIndex, {
      done: nextDone,
      evidence: nextEvidence,
      text,
    });
    const check = validateTaskContent(updatedText, filePath);
    if (task.valid && !check.valid) {
      throw new StoreError(
        'TASK_INVALID',
        `A edição deixaria o card inválido: ${check.errors.map(explainError).join('. ')}`,
        422,
        { validationErrors: check.errors },
      );
    }
    atomicWriteFile(filePath, updatedText);

    pushActivity(board, {
      actor,
      type: 'ac_updated',
      taskId,
      message: `AC #${acIndex + 1} ${nextDone ? 'concluído' : 'reaberto'}`,
    });
    writeBoard(board);

    return readTaskById(taskId, board);
  }

  /** The user's own approval: it stands for the required reviewers, never for the evidence of the criteria. */
  function approveTask(taskId, { expectedMtimeMs } = {}) {
    validateTaskId(taskId);
    const task = readTaskById(taskId);
    if (!task) throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
    if (task.status !== 'IN_REVIEW') {
      throw new StoreError('NOT_IN_REVIEW', 'Só um card em revisão pode ser aprovado.', 422);
    }
    return moveTask(taskId, { toStatus: 'READY_TO_COMMIT', actor: 'user', expectedMtimeMs, [USER_APPROVAL]: true });
  }

  /** Keeps how the last run of a card ended, so it is still there after the hub restarts. */
  function recordRun(run) {
    const board = editBoard();
    const task = readTaskById(run.taskId, board);
    if (!task) return;
    const { runId, agent, engine, status, step, exitCode, error, startedAt, finishedAt, durationMs, logFile } = run;
    board.tasks[run.taskId] = {
      ...(board.tasks[run.taskId] || task.meta),
      lastRun: { runId, agent, engine, status, step, exitCode, error, startedAt, finishedAt, durationMs, logFile },
    };
    writeBoard(board);
  }

  /** Log of the last run of a card, from disk. board.json can be edited by hand, so the path is checked. */
  function readRunLog(runId) {
    const found = Object.entries(readBoard().tasks).find(([, meta]) => meta?.lastRun?.runId === runId);
    const logFile = String(found?.[1]?.lastRun?.logFile || '');
    if (!/^\.specs\/logs\/run-[\w.-]+\.log$/.test(logFile)) return null;
    const absLog = join(root, logFile);
    let st;
    try {
      st = lstatSync(absLog);
    } catch {
      return null;
    }
    if (st.isSymbolicLink() || !st.isFile()) return null;
    let realRoot;
    let realLogsDir;
    let realLog;
    try {
      realRoot = realpathSync(root);
      realLogsDir = realpathSync(logsDir);
      realLog = realpathSync(absLog);
    } catch {
      return null;
    }
    if (!realLogsDir.startsWith(realRoot + sep) || !realLog.startsWith(realLogsDir + sep)) {
      return null;
    }
    let rawContent = '';
    let fd = null;
    try {
      fd = openSync(realLog, 'r');
      const fst = fstatSync(fd);
      if (!fst.isFile()) return null;
      const toRead = Math.min(fst.size, MAX_RUN_LOG_BYTES);
      const offset = fst.size - toRead;
      if (toRead > 0) {
        const buf = Buffer.allocUnsafe(toRead);
        let bytesRead = 0;
        while (bytesRead < toRead) {
          const n = readSync(fd, buf, bytesRead, toRead - bytesRead, offset + bytesRead);
          if (n <= 0) break;
          bytesRead += n;
        }
        rawContent = buf.subarray(0, bytesRead).toString('utf8');
        if (offset > 0) {
          const firstNl = rawContent.indexOf('\n');
          if (firstNl >= 0) rawContent = rawContent.slice(firstNl + 1);
        }
      }
    } catch {
      return null;
    } finally {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // ignore close error
        }
      }
    }
    const content = redactSecrets(rawContent);
    return { runId, taskId: found[0], logFile, lines: content.split(/\r?\n/).filter(Boolean), content };
  }

  function moveTask(taskId, options = {}) {
    validateTaskId(taskId);
    const board = editBoard();
    const allTasks = listTasks();
    const task = allTasks.find((t) => t.id === taskId);
    if (!task) {
      throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
    }
    assertExpectedMtime(task, options.expectedMtimeMs);

    const check = validateTransition(task, options, { allTasks });
    if (!check.ok) {
      throw new StoreError(check.code, check.message, check.statusCode, check.details);
    }

    const actor = options.actor || 'user';
    const existingMeta = board.tasks[taskId] || { ...task.meta };

    if (check.isLaneOnlyMove) {
      board.tasks[taskId] = {
        ...existingMeta,
        boardLane: check.toLane,
        order: typeof options.order === 'number' ? options.order : existingMeta.order ?? 0,
      };
      pushActivity(board, {
        actor,
        type: 'lane_moved',
        taskId,
        message: `Raia alterada para ${check.toLane}`,
      });
      writeBoard(board);
      return readTaskById(taskId, board);
    }

    // Lifecycle status transition — update markdown losslessly + append log (RN-08)
    const filePath = resolveTaskFile(taskId);
    let rawText = readFileSync(filePath, 'utf8');
    const statusLine = formatStatusLine({
      status: check.toStatus,
      blockedFrom: check.blockedFrom || null,
      blockedReason: check.blockedReason || '',
      supersededBy: check.supersededBy || '',
    });
    rawText = replaceStatusLine(rawText, statusLine);

    const today = localDay();
    const extra =
      check.toStatus === 'BLOCKED'
        ? ` (${check.blockedReason})`
        : check.toStatus === 'SUPERSEDED'
          ? ` (${check.supersededBy})`
          : check.toStatus === 'SHIPPED'
            ? ' (Level C confirmado)'
            : options[USER_APPROVAL]
              ? ' (aprovado pelo usuário)'
              : '';
    rawText = appendLogLine(rawText, `${today} — ${actor} — ${check.fromStatus} → ${check.toStatus}${extra}`);
    atomicWriteFile(filePath, rawText);

    // The user approved what was in review; work that goes back needs a new look.
    const approvals = (existingMeta.reviewersApproved || []).filter((r) => r !== 'user' || check.toStatus !== 'IN_PROGRESS');
    board.tasks[taskId] = {
      ...existingMeta,
      reviewersApproved: options[USER_APPROVAL] ? [...new Set([...approvals, 'user'])] : approvals,
      boardLane: check.toLane,
      order: typeof options.order === 'number' ? options.order : existingMeta.order ?? 0,
      blockedNeedsUser:
        check.toStatus === 'BLOCKED' ? Boolean(options.blockedNeedsUser) : false,
      blockedFrom: check.toStatus === 'BLOCKED' ? check.blockedFrom : null,
    };

    pushActivity(board, {
      actor,
      engine: options.engine || null,
      type: 'status_changed',
      taskId,
      message: `${check.fromStatus} → ${check.toStatus}${extra}`,
    });
    writeBoard(board);

    const movedTask = readTaskById(taskId, board);
    if (!options._skipParentSync && movedTask?.meta?.parentTaskId) {
      syncParentStatus(movedTask.meta.parentTaskId, { actor });
    }
    return movedTask;
  }

  function syncParentStatus(parentId, { actor = 'system' } = {}) {
    const allTasks = listTasks();
    let parent = allTasks.find((t) => t.id === parentId);
    if (!parent || parent.meta?.archived) return;
    const children = allTasks.filter((t) => !t.meta?.archived && t.meta?.parentTaskId === parentId);
    if (children.length === 0) return;

    const activeOrDone = new Set(['IN_PROGRESS', 'IN_REVIEW', 'READY_TO_COMMIT', 'COMMITTED', 'SHIPPED']);
    const reviewOrDone = new Set(['IN_REVIEW', 'READY_TO_COMMIT', 'COMMITTED', 'SHIPPED']);

    if (parent.status === 'PLANNING' && children.some((c) => activeOrDone.has(c.status)) && parent.valid !== false) {
      try {
        moveTask(parentId, {
          toStatus: 'IN_PROGRESS',
          actor,
          _skipParentSync: true,
          ignoreDependencies: true,
        });
        parent = readTaskById(parentId);
      } catch {
        return;
      }
    }

    if (parent && parent.status === 'IN_PROGRESS' && children.every((c) => reviewOrDone.has(c.status))) {
      try {
        moveTask(parentId, {
          toStatus: 'IN_REVIEW',
          actor,
          _skipParentSync: true,
        });
      } catch {
        // ignore if parent cannot auto-advance
      }
    }
  }

  function blockTask(taskId, { reason, blockedNeedsUser = false, actor = 'user', expectedMtimeMs } = {}) {
    return moveTask(taskId, {
      toStatus: 'BLOCKED',
      toLane: 'blocked',
      reason,
      blockedNeedsUser,
      actor,
      expectedMtimeMs,
    });
  }

  function unblockTask(taskId, { actor = 'user', expectedMtimeMs } = {}) {
    validateTaskId(taskId);
    const task = readTaskById(taskId);
    if (!task) throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
    if (task.status !== 'BLOCKED') {
      throw new StoreError('NOT_BLOCKED', 'A tarefa não está bloqueada', 400);
    }
    const targetStatus = task.blockedFrom || task.meta?.blockedFrom || 'PLANNING';
    return moveTask(taskId, {
      toStatus: targetStatus,
      actor,
      expectedMtimeMs,
    });
  }

  function archiveTask(taskId, { actor = 'user', nowMs = Date.now() } = {}) {
    validateTaskId(taskId);
    const board = editBoard();
    const task = readTaskById(taskId, board);
    if (!task) {
      throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
    }
    if (task.lock) {
      throw new StoreError('TASK_LOCKED', `Tarefa bloqueada por lock de ${task.lock.agent}`, 409, {
        holder: task.lock,
      });
    }
    const existingMeta = board.tasks[taskId] || { ...task.meta };
    const archivedAt = new Date(nowMs).toISOString();
    const expireDays = Number(board.config?.autoExpireDays ?? DEFAULT_CONFIG.autoExpireDays);
    const expiresAt = expireDays > 0 ? new Date(nowMs + expireDays * 86400000).toISOString() : null;

    board.tasks[taskId] = {
      ...existingMeta,
      archived: true,
      archivedAt,
      expiresAt,
    };
    pushActivity(board, {
      actor,
      type: 'task_archived',
      taskId,
      message: `Card arquivado (${task.title})`,
    });
    writeBoard(board);
    return readTaskById(taskId, board);
  }

  function unarchiveTask(taskId, { actor = 'user' } = {}) {
    validateTaskId(taskId);
    const board = editBoard();
    const task = readTaskById(taskId, board);
    if (!task) {
      throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
    }
    const existingMeta = board.tasks[taskId] || { ...task.meta };
    board.tasks[taskId] = {
      ...existingMeta,
      archived: false,
      archivedAt: null,
      expiresAt: null,
    };
    pushActivity(board, {
      actor,
      type: 'task_unarchived',
      taskId,
      message: `Card desarquivado (${task.title})`,
    });
    writeBoard(board);
    return readTaskById(taskId, board);
  }

  function pruneTasks({ nowMs = Date.now(), actor = 'system' } = {}) {
    const board = editBoard();
    const autoArchiveDays = Number(board.config?.autoArchiveDays ?? DEFAULT_CONFIG.autoArchiveDays);
    const autoExpireDays = Number(board.config?.autoExpireDays ?? DEFAULT_CONFIG.autoExpireDays);
    const tasks = listTasks();
    const archivableStatuses = new Set(['COMMITTED', 'SHIPPED', 'CANCELLED', 'SUPERSEDED']);
    const archived = [];
    const deleted = [];

    for (const task of tasks) {
      if (task.lock) continue;
      const meta = board.tasks[task.id] || { ...task.meta };
      const isArchived = Boolean(meta.archived);

      // 1. Auto-archive completed/closed cards older than autoArchiveDays
      if (!isArchived && autoArchiveDays > 0 && archivableStatuses.has(task.status)) {
        const refMs = task.mtimeMs || Date.parse(meta.createdAt || '') || nowMs;
        if (nowMs - refMs >= autoArchiveDays * 86400000) {
          const archivedAt = new Date(nowMs).toISOString();
          const expiresAt =
            autoExpireDays > 0 ? new Date(nowMs + autoExpireDays * 86400000).toISOString() : null;
          board.tasks[task.id] = {
            ...meta,
            archived: true,
            archivedAt,
            expiresAt,
          };
          archived.push(task.id);
          continue;
        }
      }

      // 2. Auto-delete expired archived cards
      if (isArchived && autoExpireDays > 0) {
        const expMs = meta.expiresAt ? Date.parse(meta.expiresAt) : NaN;
        const archMs = meta.archivedAt ? Date.parse(meta.archivedAt) : task.mtimeMs || nowMs;
        const expired = Number.isFinite(expMs)
          ? nowMs >= expMs
          : nowMs - archMs >= autoExpireDays * 86400000;
        if (expired) {
          const filePath = resolveTaskFile(task.id);
          try {
            if (existsSync(filePath)) unlinkSync(filePath);
          } catch {
            // ignore unlink error if already removed
          }
          delete board.tasks[task.id];
          deleted.push(task.id);
        }
      }
    }

    if (archived.length > 0 || deleted.length > 0) {
      pushActivity(board, {
        actor,
        type: 'tasks_pruned',
        taskId: deleted[0] || archived[0] || null,
        message: `Limpeza TTL: ${archived.length} arquivado(s), ${deleted.length} expirado(s)`,
      });
      writeBoard(board);
    }

    return {
      archived,
      deleted,
      autoArchiveDays,
      autoExpireDays,
    };
  }

  // ---- Atomic Queue Claim & Release ----
  function claimTask(taskId, { agent, engine = 'mock', runId = null, ttlMs = 0 } = {}) {
    validateTaskId(taskId);
    if (!agent || typeof agent !== 'string') {
      throw new StoreError('AGENT_REQUIRED', 'Informe o agente para reivindicar a tarefa', 400);
    }

    const allTasks = listTasks();
    const task = allTasks.find((t) => t.id === taskId);
    if (!task) {
      throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
    }

    // Validate role & eligibility before locking
    if (task.status === 'PLANNING') {
      if (READ_ONLY_AGENTS.has(agent) || agent === '@committer') {
        throw new StoreError('INELIGIBLE_AGENT', `${agent} não pode reivindicar Construir`, 422);
      }
      const assigned = task.meta?.schedule?.agent || task.meta?.assignee;
      if (assigned && assigned !== agent) {
        throw new StoreError(
          'WRONG_ASSIGNEE',
          `Tarefa atribuída a ${assigned}, não a ${agent}`,
          422,
        );
      }
      if (task.valid === false) {
        throw new StoreError('TASK_INVALID', 'Validador reprovou o arquivo de tarefa', 422, {
          validationErrors: task.validationErrors,
        });
      }
      if (task.filesPending) {
        throw new StoreError('FILES_PENDING', FILES_PENDING_MESSAGE, 422);
      }
      const overlaps = findFileOverlaps(task, allTasks);
      if (overlaps.length > 0) {
        throw new StoreError(
          'FILE_CONFLICT',
          `Conflito de arquivos (RN-05) com ${overlaps[0].taskId}: ${overlaps[0].files.join(', ')}`,
          409,
          { overlaps },
        );
      }
      const unmet = findUnmetDependencies(task, allTasks);
      if (unmet.length > 0) {
        throw new StoreError(
          'UNMET_DEPENDENCIES',
          `Dependência(s) pendente(s): ${unmet.map((u) => u.taskId).join(', ')}`,
          409,
          { unmetDependencies: unmet },
        );
      }
    } else if (task.status === 'IN_REVIEW') {
      if (task.meta?.tier !== 'Prototype' && task.meta?.assignee === agent) {
        throw new StoreError('SELF_REVIEW_FORBIDDEN', 'O autor não revisa o próprio trabalho T2+', 422);
      }
      const required = getRequiredReviewers(task.meta);
      if (!required.includes(agent)) {
        throw new StoreError('NOT_REQUIRED_REVIEWER', `${agent} não é revisor pendente desta tarefa`, 422);
      }
    } else if (task.status === 'READY_TO_COMMIT') {
      if (agent !== '@committer') {
        throw new StoreError('COMMITTER_ONLY', 'Somente @committer reivindica itens Comitar', 403);
      }
    } else {
      throw new StoreError(
        'NOT_CLAIMABLE',
        `Tarefas em ${task.status} não podem ser reivindicadas`,
        422,
      );
    }

    // Atomic kernel lock via openSync(..., 'wx')
    const lockRes = acquireLock(taskId, {
      agent,
      engine,
      runId,
      ttlMs,
      previousStatus: task.status,
    });
    if (!lockRes.ok) {
      const h = lockRes.holder || {};
      throw new StoreError(
        'ALREADY_CLAIMED',
        `Já reivindicado por ${h.agent || 'outro agente'} (${h.engine || 'unknown'})`,
        409,
        { holder: h },
      );
    }

    let updatedTask = task;
    try {
      if (task.status === 'PLANNING') {
        updatedTask = moveTask(taskId, {
          toStatus: 'IN_PROGRESS',
          toLane: 'in_progress',
          actor: agent,
          engine,
        });
      }
      recordActivity({
        actor: agent,
        engine,
        type: 'task_claimed',
        taskId,
        message: `Reivindicada por ${agent} (${engine})`,
      });
    } catch (err) {
      releaseLock(taskId, { force: true });
      throw err;
    }

    return { ok: true, task: readTaskById(taskId), lock: lockRes.lock };
  }

  function releaseClaim(taskId, { agent = null, runId = null, force = false, reason = null } = {}) {
    validateTaskId(taskId);
    editBoard();
    const task = readTaskById(taskId);
    if (!task) {
      throw new StoreError('NOT_FOUND', `Tarefa não encontrada: ${taskId}`, 404);
    }

    const rel = releaseLock(taskId, { agent, runId, force });
    if (!rel.ok) {
      throw new StoreError(rel.code, rel.message, rel.statusCode, { holder: rel.holder });
    }

    const prevStatus = rel.holder?.previousStatus;
    if (prevStatus === 'PLANNING' && task.status === 'IN_PROGRESS') {
      moveTask(taskId, {
        toStatus: 'PLANNING',
        toLane: 'queued',
        actor: agent || rel.holder?.agent || 'user',
      });
    }

    recordActivity({
      actor: agent || rel.holder?.agent || 'user',
      engine: rel.holder?.engine || null,
      type: 'task_released',
      taskId,
      message: reason ? `Lock liberado: ${reason}` : 'Lock liberado',
    });

    return { ok: true, released: rel.released, task: readTaskById(taskId) };
  }

  // ---- Read-only Repository Readers ----
  function readAgentProfile(agentFile) {
    const empty = {
      filePath: null,
      description: '',
      tools: [],
      model: null,
      headline: '',
      stance: '',
      hardRules: [],
      method: [],
    };
    if (!agentFile || !existsSync(agentFile)) return empty;
    try {
      const raw = readFileSync(agentFile, 'utf8').replace(/\r\n/g, '\n');
      const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n?/);
      const fm = {};
      if (fmMatch) {
        for (const line of fmMatch[1].split('\n')) {
          const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
          if (kv) fm[kv[1]] = kv[2].trim().replace(/^['"]|['"]$/g, '');
        }
      }
      const body = fmMatch ? raw.slice(fmMatch[0].length) : raw;
      const headlineMatch = body.match(/^#\s+(.+)$/m);
      const headline = headlineMatch ? headlineMatch[1].trim() : '';

      let stance = '';
      if (headlineMatch) {
        const afterH1 = body.slice(headlineMatch.index + headlineMatch[0].length);
        const beforeH2 = afterH1.split(/^## /m)[0] || '';
        stance = beforeH2.replace(/\s+/g, ' ').trim();
      }

      const parseListSection = (title) => {
        const sec = extractSection(body, title);
        if (!sec) return [];
        return sec
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => /^(?:\d+\.|[-*])\s+/.test(l))
          .map((l) =>
            l
              .replace(/^(?:\d+\.|[-*])\s+/, '')
              .replace(/\*\*/g, '')
              .trim(),
          )
          .filter(Boolean);
      };

      const tools = fm.tools
        ? fm.tools
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
        : [];

      return {
        filePath: relative(root, agentFile).replace(/\\/g, '/'),
        description: fm.description || '',
        tools,
        model: fm.model || null,
        headline,
        stance,
        hardRules: parseListSection('Hard rules'),
        method: parseListSection('Method'),
      };
    } catch {
      return empty;
    }
  }

  function readRoster(tasks = null, queue = null) {
    const agentsMdPath = join(root, 'AGENTS.md');
    const roster = [];

    if (existsSync(agentsMdPath)) {
      const lines = readFileSync(agentsMdPath, 'utf8').split(/\r?\n/);
      const start = lines.findIndex((l) => /^## Roster\s*$/.test(l));
      if (start >= 0) {
        const tableLines = lines.slice(start + 1);
        let inTable = false;
        for (const raw of tableLines) {
          const line = raw.trim();
          if (line.startsWith('|')) {
            inTable = true;
            if (/^\|[\s:|-]+\|$/.test(line)) continue;
            if (/^\|\s*Agent\b/i.test(line)) continue;
            const cells = line
              .split('|')
              .slice(1, -1)
              .map((c) => c.trim());
            if (cells.length >= 4) {
              const name = cells[0].replace(/`/g, '').trim();
              if (!name.startsWith('@')) continue;
              const slug = name.slice(1);
              const role = cells[1];
              const writes = cells[2];
              const model = cells[3];
              const agentFile = join(agentsDir, `${slug}.md`);
              const profile = readAgentProfile(agentFile);
              roster.push({
                name,
                role,
                writes,
                model: profile.model || model,
                fileExists: existsSync(agentFile),
                filePath: profile.filePath,
                description: profile.description,
                tools: profile.tools,
                headline: profile.headline,
                stance: profile.stance,
                hardRules: profile.hardRules,
                method: profile.method,
                readOnly: writes.toLowerCase() === 'nothing',
                reportsOnly: writes.toLowerCase().includes('report'),
                status: 'idle',
                currentTaskId: null,
                currentEngine: null,
                claimedAt: null,
                queueCount: 0,
                scheduledCount: 0,
                openCount: 0,
                completedCount: 0,
              });
            }
          } else if (inTable) {
            break;
          }
        }
      }
    }

    // Fallback: scan .claude/agents/*.md if AGENTS.md had no table
    if (roster.length === 0 && existsSync(agentsDir)) {
      for (const file of readdirSync(agentsDir).filter((f) => f.endsWith('.md')).sort()) {
        const slug = file.slice(0, -3);
        const name = `@${slug}`;
        const agentFile = join(agentsDir, file);
        const profile = readAgentProfile(agentFile);
        roster.push({
          name,
          role: profile.description || slug,
          writes: READ_ONLY_AGENTS.has(name) ? 'nothing' : 'in scope',
          model: profile.model || 'inherit',
          fileExists: true,
          filePath: profile.filePath,
          description: profile.description,
          tools: profile.tools,
          headline: profile.headline,
          stance: profile.stance,
          hardRules: profile.hardRules,
          method: profile.method,
          readOnly: name === '@explorer',
          reportsOnly: name === '@code-reviewer' || name === '@security-auditor',
          status: 'idle',
          currentTaskId: null,
          currentEngine: null,
          claimedAt: null,
          queueCount: 0,
          scheduledCount: 0,
          openCount: 0,
          completedCount: 0,
        });
      }
    }

    // Enrich dynamic runtime status from tasks & queue (AC-12.2..12.4)
    if (Array.isArray(tasks)) {
      const q = queue || computeQueue(tasks);
      for (const agent of roster) {
        const claimed = tasks.find((t) => t.lock && t.lock.agent === agent.name);
        if (claimed) {
          agent.currentTaskId = claimed.id;
          agent.currentEngine = claimed.lock.engine || null;
          agent.claimedAt = claimed.lock.acquiredAt || null;
          if (claimed.status === 'BLOCKED') agent.status = 'blocked';
          else if (claimed.status === 'IN_PROGRESS' || claimed.status === 'IN_REVIEW') {
            agent.status = 'active';
          }
        }
        agent.queueCount = q.eligible.filter((i) => i.targetAgent === agent.name).length;
        agent.scheduledCount = tasks.filter(
          (t) =>
            !t.meta?.archived &&
            t.meta?.schedule?.day &&
            (t.meta.schedule.agent || t.meta.assignee) === agent.name,
        ).length;
        agent.openCount = tasks.filter(
          (t) =>
            !t.meta?.archived &&
            t.meta?.assignee === agent.name &&
            !['COMMITTED', 'SHIPPED', 'CANCELLED', 'SUPERSEDED'].includes(t.status),
        ).length;
        agent.completedCount = tasks.filter(
          (t) =>
            t.meta?.assignee === agent.name &&
            (t.status === 'COMMITTED' || t.status === 'SHIPPED'),
        ).length;
      }
    }

    return roster;
  }

  function readIncidents() {
    if (!existsSync(incidentsPath)) {
      return { open: [], fixed: [], fixedCount: 0, total: 0 };
    }
    const byKey = new Map();
    const lines = readFileSync(incidentsPath, 'utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      const s = byKey.get(e.key) ?? { key: e.key, count: 0, status: 'open', upstream: 'n/a' };
      if (e.type === 'occurrence') {
        s.count += 1;
        s.status = 'open';
        Object.assign(s, { layer: e.layer, what: e.what, where: e.where, last: e.date });
        s.first ??= e.date;
      } else if (e.type === 'fix') {
        Object.assign(s, { status: 'fixed', fix: e.fix, upstream: e.upstream, fixed: e.date });
      } else if (e.type === 'upstreamed') {
        s.upstream = 'done';
      }
      byKey.set(e.key, s);
    }
    const all = [...byKey.values()];
    const open = all.filter((s) => s.status === 'open');
    const fixed = all.filter((s) => s.status === 'fixed');
    return { open, fixed, fixedCount: fixed.length, total: all.length };
  }

  function readGates() {
    const claudePath = join(root, 'CLAUDE.md');
    if (!existsSync(claudePath)) return [];
    const lines = readFileSync(claudePath, 'utf8').split(/\r?\n/);
    const start = lines.findIndex((l) => /^## Verification\s*$/.test(l));
    if (start < 0) return [];
    const next = lines.findIndex((l, i) => i > start && /^#{1,2} /.test(l));
    const section = lines.slice(start + 1, next < 0 ? lines.length : next);
    const header = section.findIndex((l) => /^\|\s*Gate\b/.test(l));
    if (header < 0) return [];

    const recorded = new Map();
    try {
      for (const l of readFileSync(join(logsDir, 'gate-results.jsonl'), 'utf8').split('\n').slice(-500)) {
        try {
          const r = JSON.parse(l);
          if (typeof r?.gate === 'string') recorded.set(r.gate, r);
        } catch {
          // skip a torn line
        }
      }
    } catch {
      // written by scripts/gate.mjs; absent in older installs
    }

    const gates = [];
    for (const raw of section.slice(header + 1)) {
      const line = raw.trim();
      if (!line.startsWith('|')) break;
      if (/^\|[\s:|-]+\|$/.test(line)) continue;
      const row = line.match(/^\|\s*([^|`]+?)\s*\|\s*`(.+)`\s*\|\s*([^|]*?)\s*\|$/);
      if (!row) continue;
      const [, name, command, baselineRaw] = row;
      const baseline = baselineRaw || 'exit0';
      const safeName = name.replace(/[^\w.-]+/g, '-');
      const logFile = `.specs/logs/gate-${safeName}.log`;
      const absLog = join(logsDir, `gate-${safeName}.log`);

      let status = 'never';
      let lastRunAt = null;
      let warnings = 0;
      let tail = '';

      if (existsSync(absLog)) {
        try {
          const stat = statSync(absLog);
          lastRunAt = new Date(stat.mtimeMs).toISOString();
          const content = readFileSync(absLog, 'utf8').trimEnd();
          const logLines = content ? content.split(/\r?\n/) : [];
          tail = logLines.slice(-50).join('\n');
          const warnMatch = content.match(/(\d+)\s+warnings?/i);
          if (warnMatch) {
            warnings = Number(warnMatch[1]);
          } else {
            warnings = logLines.filter((l) => /^warn\s/i.test(l)).length;
          }
          if (/\bFAIL\b|^ERROR\s/m.test(content)) status = 'fail';
          else if (/\bPASS\b/m.test(content)) status = 'pass';
          else status = 'unrecorded'; // it ran, but nothing says how it ended
        } catch {
          status = 'never';
        }
      }

      const result = recorded.get(name);
      if (result) {
        status = result.pass === true ? 'pass' : 'fail';
        lastRunAt = result.finishedAt || lastRunAt;
      }

      gates.push({
        exitCode: result?.exitCode ?? null,
        name,
        command,
        baseline,
        status,
        lastRunAt,
        warnings,
        tail,
        logFile,
      });
    }
    return gates;
  }

  function getQueue({ agent = null, today = null } = {}) {
    const tasks = listTasks();
    return computeQueue(tasks, { agent, today });
  }

  /** Which planned cards can start together (J4). */
  function getParallel({ today = null } = {}) {
    return planParallel(listTasks(), { today });
  }

  function getState() {
    const board = readBoard();
    const tasks = listTasks();
    const queue = computeQueue(tasks);
    const roster = readRoster(tasks, queue);
    const gates = readGates();
    const incidents = readIncidents();
    return {
      ok: true,
      repoRoot: root,
      boardProblem: boardProblem(),
      config: board.config,
      tasks,
      queue,
      roster,
      gates,
      incidents,
      activity: board.activity.slice(0, 20),
    };
  }

  /**
   * Watches repository files with 250ms debounce and emits change notifications.
   */
  function watch(onChange, onError = () => {}) {
    const watchers = [];
    let timer = null;
    const emit = (reason) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          onChange({ reason });
        } catch {
          // ignore callback errors
        }
      }, 250);
    };

    const targets = [tasksDir, hubDir, logsDir, join(specsDir, 'harness')];
    const watched = new Set();
    const attach = () => {
      for (const dir of targets) {
        if (watched.has(dir) || !existsSync(dir)) continue;
        try {
          const w = fsWatch(dir, { persistent: false }, (_eventType, filename) => {
            // logs/hub is the tracker's own storage; it announces its changes itself
            if (filename && (String(filename).includes('.tmp-') || (dir === logsDir && String(filename) === 'hub'))) return;
            emit(filename ? `${basename(dir)}/${filename}` : basename(dir));
          });
          w.on('error', (err) => onError(err));
          watchers.push(w);
          watched.add(dir);
        } catch (err) {
          onError(err);
        }
      }
    };
    attach();
    if (existsSync(specsDir)) {
      try {
        const parent = fsWatch(specsDir, { persistent: false }, (_eventType, filename) => {
          const before = watched.size;
          attach();
          if (watched.size > before) emit(String(filename || 'specs'));
        });
        parent.on('error', (err) => onError(err));
        watchers.push(parent);
      } catch (err) {
        onError(err);
      }
    }

    return {
      close() {
        clearTimeout(timer);
        for (const w of watchers) {
          try {
            w.close();
          } catch {
            // ignore
          }
        }
      },
    };
  }

  return {
    rootDir: root,
    tasksDir,
    hubDir,
    locksDir,
    boardPath,
    readBoard,
    boardProblem,
    assertBoardReadable: () => void editBoard(),
    updateConfig,
    recordActivity,
    listTasks,
    getTask: (id) => readTaskById(id),
    createTask,
    createTaskChain,
    updateTask,
    assignFamily,
    toggleAc,
    moveTask,
    blockTask,
    unblockTask,
    approveTask,
    recordRun,
    readRunLog,
    archiveTask,
    unarchiveTask,
    pruneTasks,
    acquireLock,
    releaseLock,
    getLock,
    cleanupStaleLocks,
    claimTask,
    releaseClaim,
    readRoster,
    readIncidents,
    readGates,
    getQueue,
    getParallel,
    getState,
    watch,
  };
}
