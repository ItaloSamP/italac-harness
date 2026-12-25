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
