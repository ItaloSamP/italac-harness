// Which harness-owned files differ between the harness and a project that has it installed, and in which direction.
// Covers exactly what install.ps1 / install.sh copy. Line endings are ignored.
// Direction needs no marker in the project: content that appears in the harness history of that file is an older
// version (the harness is ahead); content that never did was written in the project (a conflict).
// Zero dependencies — Node.js v24 native ESM.

import { execFileSync, spawnSync } from 'node:child_process';
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './no-cwd-exec.mjs';
import { GIT_HARDENING } from './reconcile.mjs';
import { scopeMatch } from './scope.mjs';

export const OWNED_DIRS = ['rules', 'agents', 'skills', 'templates', 'hooks'];
export const OWNED_SCRIPTS = ['validate-harness.mjs', 'validate-task.mjs', 'incident.mjs', 'task-diff.mjs', 'gate.mjs'];
// The installers keep these when they exist, so a difference is handled by hand.
const MANUAL = ['CLAUDE.md', 'AGENTS.md'];
const PACK_RE = /^[a-z0-9][a-z0-9_-]*$/;

function walk(dir, prefix = '') {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) return walk(join(dir, e.name), rel);
    return e.isFile() ? [rel] : [];
  });
}

const blobId = (buf) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

/** Text without CR; binary files untouched. */
function normalized(buf) {
  return buf.includes(0) ? buf : Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
}

const packManifests = (target) => walk(join(target, '.claude', 'packs')).filter((f) => f.endsWith('.json') && !f.includes('/')).map((f) => f.slice(0, -5));
const installedPacks = (target) => packManifests(target).filter((p) => PACK_RE.test(p));

/** Packs installed in the project that the installers would refuse, because this harness does not have them. */
export const unknownPacks = (harnessRoot, target) =>
  packManifests(target).filter((p) => !PACK_RE.test(p) || !existsSync(join(harnessRoot, 'optional', 'packs', p, 'pack.json')));

/** Map: path in the project -> path in the harness. */
export function ownedFiles(harnessRoot, target) {
  const map = new Map();
  for (const dir of OWNED_DIRS) for (const f of walk(join(harnessRoot, '.claude', dir))) map.set(`.claude/${dir}/${f}`, `.claude/${dir}/${f}`);
  for (const s of OWNED_SCRIPTS) if (existsSync(join(harnessRoot, 'scripts', s))) map.set(`scripts/${s}`, `scripts/${s}`);
  for (const p of installedPacks(target)) {
    const base = `optional/packs/${p}`;
    if (!existsSync(join(harnessRoot, base, 'pack.json'))) continue;
    for (const f of walk(join(harnessRoot, base, 'skills'))) map.set(`.claude/skills/${f}`, `${base}/skills/${f}`);
    map.set(`.claude/packs/${p}.json`, `${base}/pack.json`);
  }
  return map;
}

/** Is this path something the installers copy into projects? */
export const isOwnedPath = (p) =>
  OWNED_DIRS.some((d) => p.startsWith(`.claude/${d}/`)) || OWNED_SCRIPTS.some((s) => p === `scripts/${s}`) || p.startsWith('optional/packs/');

const git = (cwd, args) => execFileSync('git', [...GIT_HARDENING, ...args], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 20_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });

/** Commit the harness is at, or null. */
export function headCommit(harnessRoot) {
  try {
    return git(harnessRoot, ['rev-parse', 'HEAD']).trim();
  } catch {
    return null;
  }
}

/**
 * Does a run made at `commit` include every commit of the harness that touched these files?
 * False when that cannot be shown: no commit recorded, unknown commit, or no commit touches the files.
 */
export function includesFix(harnessRoot, commit, files) {
  if (!/^[0-9a-f]{40,64}$/.test(commit || '')) return false;
  const touched = (range) =>
    git(harnessRoot, ['log', '-c', '--format=', '--name-only', '--no-renames', range, '--']).split('\n').some((f) => f && scopeMatch(files, f) >= 0);
  try {
    return !touched(`${commit}..HEAD`) && touched('HEAD');
  } catch {
    return false;
  }
}

/** Path in the project -> the harness paths it could have been installed from. */
function sourcesOf(path, past) {
  const inPack = path.startsWith('.claude/skills/') ? `/${path.slice('.claude/'.length)}` : null;
  const manifest = path.match(/^\.claude\/packs\/([^/]+)\.json$/);
  if (manifest) return [`optional/packs/${manifest[1]}/pack.json`];
  return [path, ...(inPack ? [...past.keys()].filter((k) => k.startsWith('optional/packs/') && k.slice(k.indexOf('/', 'optional/packs/'.length)) === inPack) : [])];
}

/**
 * Files of the project that came from the harness and that the harness no longer has. The path alone proves nothing,
 * the project may have used the same name: the content has to be a harness version, now or earlier in the project's own history.
 */
function removedUpstream(src, dst, paths, past) {
  const out = [];
  for (const path of paths) {
    const gone = sourcesOf(path, past).filter((s) => past.has(s) && !existsSync(join(src, s)));
    if (!gone.length) continue;
    const isHarness = (id) => gone.some((s) => past.get(s).has(id));
    const theirs = readFileSync(join(dst, path));
    if (isHarness(blobId(normalized(theirs))) || isHarness(blobId(theirs))) {
      out.push({ path, kind: 'removed_upstream', direction: 'removido do harness, apagar no projeto' });
      continue;
    }
    let versions = [];
    try {
      versions = git(dst, ['log', '--format=', '--raw', '--no-abbrev', '--no-renames', '--relative', 'HEAD', '--', `:(literal)${path}`]).split('\n').map((l) => l.split(' ')[3]);
    } catch {
      // no git in the project: nothing shows that this file came from the harness
    }
    if (versions.some((id) => id && !/^0+$/.test(id) && isHarness(id))) out.push({ path, kind: 'removed_upstream', direction: 'removido do harness, alterado no projeto' });
  }
  return out;
}

const histories = new Map();
/** Map: harness path -> set of every blob id it ever had. Null when the harness has no readable history. */
function history(harnessRoot) {
  const head = headCommit(harnessRoot);
  if (!head) return null;
  const cached = histories.get(harnessRoot);
  if (cached?.head === head) return cached.blobs;
  const blobs = new Map();
  let out;
  try {
    out = git(harnessRoot, ['-c', 'core.quotepath=off', 'log', '-m', '--format=', '--raw', '--no-abbrev', '--no-renames', 'HEAD', '--', '.claude', 'scripts', 'optional/packs']);
  } catch {
    return null;
  }
  for (const line of out.split('\n')) {
    const m = line.match(/^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [A-Z]\t(.+)$/);
    if (!m) continue;
    if (!blobs.has(m[2])) blobs.set(m[2], new Set());
    blobs.get(m[2]).add(m[1]);
  }
  histories.set(harnessRoot, { head, blobs });
  return blobs;
}

/** Harness-owned files with changes that are not committed in the harness. Never empty when git cannot tell. */
export function uncommittedOwned(harnessRoot) {
  try {
    return git(harnessRoot, ['-c', 'core.quotepath=off', 'status', '--porcelain=v1', '--untracked-files=all', '--', '.claude', 'scripts', 'optional/packs'])
      .split('\n')
      .filter(Boolean)
      .map((l) => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, ''))
      .filter(isOwnedPath);
  } catch {
    return ['(git status failed)'];
  }
}

const constitution = (text) => text.replace(/\r\n/g, '\n').split(/^# Project[ \t]*$/m)[0].trim();

/**
 * @returns {{ state: 'in_sync'|'pending'|'conflict', same: number, files: {path: string, kind: 'missing'|'outdated'|'changed_in_target'|'removed_upstream', direction: string, from?: string}[],
 *   manual: string[], localOnly: string[] }} `from`: path in the harness, when it is not the same (packs)
 */
export function checkDrift(harnessRoot, target) {
  const src = resolve(harnessRoot);
  const dst = resolve(target);
  const owned = ownedFiles(src, dst);
  const past = history(src);
  const files = [];
  let same = 0;
  for (const [path, from] of owned) {
    const source = from === path ? {} : { from };
    const abs = join(dst, path);
    if (!existsSync(abs)) {
      files.push({ path, kind: 'missing', direction: 'harness → projeto', ...source });
      continue;
    }
    const theirs = readFileSync(abs);
    const clean = normalized(theirs);
    if (clean.equals(normalized(readFileSync(join(src, from))))) {
      same += 1;
      continue;
    }
    const known = past?.get(from);
    const old = Boolean(known && (known.has(blobId(clean)) || known.has(blobId(theirs))));
    files.push({ path, ...(old ? { kind: 'outdated', direction: 'harness → projeto' } : { kind: 'changed_in_target', direction: 'projeto → harness' }), ...source });
  }
  const manual = MANUAL.filter((f) => {
    if (!existsSync(join(src, f)) || !existsSync(join(dst, f))) return false;
    const [a, b] = [src, dst].map((r) => readFileSync(join(r, f), 'utf8'));
    return constitution(a) !== constitution(b);
  });
  const extra = [...OWNED_DIRS, 'packs'].flatMap((d) => walk(join(dst, '.claude', d)).map((f) => `.claude/${d}/${f}`)).filter((f) => !owned.has(f));
  const removed = past ? removedUpstream(src, dst, extra, past) : [];
  files.push(...removed);
  const localOnly = extra.filter((f) => !removed.some((r) => r.path === f));
  const state = files.some((f) => f.kind === 'changed_in_target') ? 'conflict' : files.length ? 'pending' : 'in_sync';
  return { state, same, files, manual, localOnly };
}

/** Destinations of the installer that are, or sit under, a link in the project: writing there could leave it. */
export function linkedPaths(harnessRoot, target) {
  const parts = new Set();
  for (const path of [...ownedFiles(resolve(harnessRoot), resolve(target)).keys(), 'CLAUDE.md', 'AGENTS.md', '.gitignore', '.claude/settings.json', '.claude/packs', '.specs/tasks', '.specs/docs', '.specs/logs']) {
    const seg = path.split('/');
    seg.forEach((_, i) => parts.add(seg.slice(0, i + 1).join('/')));
  }
  return [...parts].filter((p) => lstatSync(join(target, p), { throwIfNoEntry: false })?.isSymbolicLink());
}

/** A folder with an installed copy of the harness (not the harness repository itself). */
export const hasHarnessCopy = (dir) =>
  existsSync(join(dir, '.claude', 'rules')) && existsSync(join(dir, 'scripts', 'validate-harness.mjs')) && !existsSync(join(dir, 'install.ps1'));

const RESULTS = ['.specs', 'logs', 'sync-results.jsonl'];
export const syncResultsPath = (harnessRoot) => join(harnessRoot, ...RESULTS);

/** Last recorded sync of each target: Map path (lower case on Windows) -> result. */
export function lastSyncs(harnessRoot) {
  const out = new Map();
  let text = '';
  try {
    text = readFileSync(syncResultsPath(harnessRoot), 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split('\n').slice(-500)) {
    try {
      const r = JSON.parse(line);
      if (typeof r?.target === 'string') out.set(targetKey(r.target), r);
    } catch {
      // skip a torn line
    }
  }
  return out;
}
export const targetKey = (p) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));

/** Map: path in the project -> { text, eol, binary } declared in its .gitattributes. Empty when git cannot tell. */
function eolAttributes(target, paths) {
  const run = spawnSync('git', [...GIT_HARDENING, 'check-attr', '-z', '--stdin', 'text', 'eol', 'binary'], { cwd: target, input: paths.map((p) => `${p}\0`).join(''), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 20_000, windowsHide: true });
  const out = new Map();
  if (run.status !== 0) return out;
  const f = run.stdout.split('\0');
  for (let i = 0; i + 2 < f.length; i += 3) out.set(f[i], { ...out.get(f[i]), [f[i + 1]]: f[i + 2] });
  return out;
}

/**
 * The copy the installers do. `pairs`: [file or folder of the harness, path in the project].
 * A file whose text is the same is not touched, so line endings alone never show up in the project's git status.
 * Other text takes the line endings the project declares, else the ones the file already has, else the harness ones.
 * Binary files, by content or by declaration, are copied byte for byte.
 */
export function copyOwned(harnessRoot, target, pairs) {
  const isText = (buf) => !buf.includes(0) && isUtf8(buf);
  const writes = [];
  for (const [from, to] of pairs) {
    const abs = resolve(harnessRoot, from);
    const files = statSync(abs).isDirectory() ? walk(abs).map((f) => [join(abs, f), `${to}/${f}`]) : [[abs, to]];
    for (const [file, path] of files) {
      const dst = join(target, path);
      const ours = readFileSync(file);
      const theirs = existsSync(dst) ? readFileSync(dst) : null;
      const text = isText(ours);
      if (theirs && (text ? normalized(theirs).equals(normalized(ours)) : theirs.equals(ours))) continue;
      writes.push({ file, path, dst, ours, theirs, text });
    }
  }
  const attributes = eolAttributes(target, writes.map((w) => w.path));
  for (const { file, path, dst, ours, theirs, text } of writes) {
    const attr = attributes.get(path) || {};
    let data = ours;
    if (text && attr.binary !== 'set') {
      const has = theirs && theirs.includes('\n') ? (theirs.includes('\r\n') ? 'crlf' : 'lf') : null;
      const eol = attr.text !== 'unset' && ['lf', 'crlf'].includes(attr.eol) ? attr.eol : has; // git ignores eol under -text
      if (eol) data = normalized(ours);
      if (eol === 'crlf') data = Buffer.from(data.toString('latin1').replaceAll('\n', '\r\n'), 'latin1');
    }
    mkdirSync(dirname(dst), { recursive: true });
    if (theirs) chmodSync(dst, statSync(dst).mode | 0o200); // a read-only copy is still refreshed
    writeFileSync(dst, data, { mode: statSync(file).mode });
  }
}

// Used by install.ps1 and install.sh: node hub/lib/drift.mjs --copy <project> <from> <to> [<from> <to>]...
if (process.argv[2] === '--copy' && process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [target, ...rest] = process.argv.slice(3);
  if (!rest.length || rest.length % 2) {
    console.error('usage: drift.mjs --copy <project> <from> <to> [<from> <to>]... — fix: pass complete pairs');
    process.exit(1);
  }
  const pairs = [];
  for (let i = 0; i + 1 < rest.length; i += 2) pairs.push([rest[i], rest[i + 1]]);
  copyOwned(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), target, pairs);
}
