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

test('component-prefixed class names used anywhere in the JS (also inside ${} expressions) have a CSS rule', () => {
  const html = readFileSync(join(web, 'index.html'), 'utf8');
  // Names that are ids or action names, not classes.
  const nonClass = new Set();
  for (const src of [js, html]) {
    for (const m of src.matchAll(/\bid="([^"$]+)"/g)) nonClass.add(m[1]);
    for (const m of src.matchAll(/data-action="([^"$]+)"/g)) nonClass.add(m[1]);
    for (const m of src.matchAll(/getElementById\('([^']+)'\)/g)) nonClass.add(m[1]);
  }
  for (const m of js.matchAll(/case '([\w-]+)'/g)) nonClass.add(m[1]);
  const used = new Set(
    [...js.matchAll(/(?<![\w-])((?:badge|btn|mcp|sched|gh|modal|day|panel|tile)-[a-z][a-z0-9-]*)/g)].map((m) => m[1]),
  );
  const missing = [...used].filter(
    (c) => !nonClass.has(c) && !new RegExp(`\\.${c}(?![\\w-])`).test(css),
  );
  assert.deepEqual(missing, [], `classes without CSS: ${missing.join(', ')}`);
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

test('a card whose files are not known yet is not listed as ready to start', async () => {
  const { renderKanban } = await import('../web/components.js');
  const card = (id, extra) => ({ id, title: id, status: 'PLANNING', meta: {}, files: [], acceptanceCriteria: [], ...extra });
  const html = renderKanban(
    { tasks: [card('detalhado'), card('sem-arquivos', { filesPending: '@tech-lead define' })], roster: [] },
    { kanbanFilters: { quick: 'all' }, kanbanMode: 'pipeline' },
  );
  const ready = html.slice(html.indexOf('Pronto para começar'), html.indexOf('Ainda não pode começar'));
  assert.match(ready, /detalhado/);
  assert.doesNotMatch(ready, /sem-arquivos/);
});
