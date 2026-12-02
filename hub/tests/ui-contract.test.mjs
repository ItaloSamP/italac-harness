// UI contract: every CSS class used by the web templates and every var(--token)
// used by styles.css must be defined. Catches "shipped a view that renders unstyled".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const web = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const css = readFileSync(join(web, 'styles.css'), 'utf8');
const js = ['components.js', 'app.js'].map((f) => readFileSync(join(web, f), 'utf8')).join('\n');

// Pre-existing gaps (not styled today). Shrink this list, never grow it.
const KNOWN_UNSTYLED = new Set(['lvl', 'activeIdx', 'cal-quick-form-foot', 'ws-path-preview-value']);

test('every var(--token) used in styles.css is defined', () => {
  const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const missing = new Set();
  for (const m of css.matchAll(/var\((--[\w-]+)/g)) if (!defined.has(m[1])) missing.add(m[1]);
  assert.deepEqual([...missing], [], `undefined CSS tokens: ${[...missing].join(', ')}`);
});

test('every static class="..." in web templates has a CSS rule', () => {
  const used = new Set();
  // Interpolations (`${...}`) are stripped so the static parts of dynamic class lists are still checked.
  for (const m of js.matchAll(/class="([^"]+)"/g)) {
    for (const c of m[1].replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)) if (/^[a-z][\w-]*$/i.test(c)) used.add(c);
  }
  const missing = [...used].filter(
    (c) => !KNOWN_UNSTYLED.has(c) && !new RegExp(`\.${c}(?![\w-])`).test(css),
  );
  assert.deepEqual(missing, [], `classes without CSS: ${missing.join(', ')}`);
});
