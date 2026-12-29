// File-scope matching for the `## Files` of a card: plain paths, folders and globs (`**`, `*`, `{a,b}`).
// Zero dependencies — Node.js v24 native ESM.

import { normalizeFilePath } from './state-machine.mjs';

const MAX_PATTERN = 300;
const MAX_EXPANSIONS = 32;
const cache = new Map();

export function isGlob(pattern) {
  return /[*?{]/.test(pattern);
}

export function expandBraces(pattern) {
  let out = [pattern];
  while (out.some((p) => /\{[^{}]*\}/.test(p)) && out.length <= MAX_EXPANSIONS) {
    out = out.flatMap((p) => {
      const m = p.match(/^(.*?)\{([^{}]*)\}(.*)$/);
      return m ? m[2].split(',').map((alt) => `${m[1]}${alt}${m[3]}`) : [p];
    });
  }
  return out.slice(0, MAX_EXPANSIONS);
}

function toRegExp(pattern) {
  const body = pattern
    .replace(/\*{2,}(\/\*{2,})*/g, '**')
    .split(/(\*\*\/|\*\*|\*|\?)/)
    .map((part) => {
      if (part === '**/') return '(?:.*/)?';
      if (part === '**') return '.*';
      if (part === '*') return '[^/]*';
      if (part === '?') return '[^/]';
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${body}$`);
}

function compile(raw) {
  if (cache.has(raw)) return cache.get(raw);
  const pattern = normalizeFilePath(raw).replace(/\/+$/, '');
  let test = () => false;
  if (pattern && pattern.length <= MAX_PATTERN) {
    if (isGlob(pattern)) {
      const list = expandBraces(pattern).map(toRegExp);
      test = (path) => list.some((re) => re.test(path));
    } else {
      test = (path) => path === pattern || path.startsWith(`${pattern}/`);
    }
  }
  const compiled = { test, specificity: pattern.split(/[*?{]/)[0].length + (isGlob(pattern) ? 0 : 1000) };
  if (cache.size > 5000) cache.clear();
  cache.set(raw, compiled);
  return compiled;
}

/** Best specificity among the card's declared files that cover `path`, or -1 when none does. */
export function scopeMatch(files, path) {
  let best = -1;
  for (const raw of files || []) {
    const c = compile(String(raw));
    if (c.specificity > best && c.test(path)) best = c.specificity;
  }
  return best;
}

/**
 * Can one sequence satisfy both patterns? `isStar` marks the items that stand for any run, even an empty one.
 */
function intersects(a, b, isStar, same) {
  let next = []; // row i + 1
  for (let i = a.length; i >= 0; i -= 1) {
    const row = [];
    for (let j = b.length; j >= 0; j -= 1) {
      const moreA = i < a.length;
      const moreB = j < b.length;
      if (!moreA && !moreB) row[j] = true;
      else if (moreA && isStar(a[i])) row[j] = next[j] || (moreB && row[j + 1]);
      else if (moreB && isStar(b[j])) row[j] = row[j + 1] || (moreA && next[j]);
      else row[j] = moreA && moreB && next[j + 1] && same(a[i], b[j]);
    }
    next = row;
  }
  return next[0];
}

const sameChar = (x, y) => x === y || x === '?' || y === '?';
const sameSegment = (x, y) => x === y || (/[*?]/.test(x + y) && intersects(x, y, (c) => c === '*', sameChar));

function pathsMeet(a, b) {
  // Most pairs already differ in the first folders; this skips the full comparison for them.
  for (let i = 0; a[i] !== '**' && b[i] !== '**'; i += 1) if (!sameSegment(a[i], b[i])) return false;
  return intersects(a, b, (s) => s === '**', sameSegment);
}

function toSegments(pattern) {
  const parts = pattern.replace(/\*{2,}/g, '**').split('/').map((s) => s.trim()).filter((s) => s && s !== '.');
  if (parts.includes('..')) return ['**'];
  // `a**b` may cross folders: read it as "a*", then anything. The last `**` is what lives inside the path.
  return [...parts.flatMap((s) => (s === '**' || !s.includes('**') ? [s] : [`${s.split('**')[0]}*`, '**'])), '**'];
}

const segmentCache = new Map();

/** A line written without backticks may hold a note, a line range or two paths. */
function listed(piece) {
  const open = piece.split('{').length;
  if (open !== piece.split('}').length) return [piece.replace(/[{}].*$/, '**')];
  // Only a comma outside every brace separates two paths, however deep the braces nest.
  let depth = 0;
  const parts = [''];
  for (const ch of piece) {
    if (ch === '{') depth += 1;
    if (ch === '}') depth -= 1;
    if (ch === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += ch;
  }
  return parts.map((p) => p.trim().replace(/\s+\(.*$/, '').replace(/:\d+(-\d+)?$/, '')).filter(Boolean);
}

/** Every reading of a declared file as path segments. What cannot be read exactly is read wider, never narrower. */
function readings(raw) {
  if (segmentCache.has(raw)) return segmentCache.get(raw);
  // "`a.js` (new), `b.js`" on one line: the even pieces are the paths. Lower case: on Windows it is the same file.
  const patterns = normalizeFilePath(raw).toLowerCase().split('`').filter((p, i) => p && i % 2 === 0).flatMap(listed);
  const out = patterns.flatMap((pattern) => {
    if (pattern.length > MAX_PATTERN) {
      return [toSegments(`${pattern.slice(0, MAX_PATTERN).split(/[*?{]/)[0].replace(/[^/]*$/, '')}**`)];
    }
    let list = expandBraces(pattern);
    if (list.length >= MAX_EXPANSIONS) {
      let wide = pattern;
      while (/\{[^{}]*\}/.test(wide)) wide = wide.replace(/\{[^{}]*\}/g, '**');
      list = [wide];
    }
    return list.map(toSegments);
  });
  if (segmentCache.size > 5000) segmentCache.clear();
  segmentCache.set(raw, out);
  return out;
}

/**
 * The entries of `theirs` that may touch a file `mine` also touches. Folders and globs count for all they
 * can contain; two patterns that could meet in some path collide, even when no such file exists today.
 */
export function collidingFiles(mine, theirs) {
  const own = (mine || []).flatMap((f) => readings(String(f)));
  if (own.length === 0) return [];
  const hits = (theirs || []).filter((f) =>
    readings(String(f)).some((b) => own.some((a) => pathsMeet(a, b))),
  );
  return [...new Set(hits.map((f) => normalizeFilePath(String(f))))];
}
