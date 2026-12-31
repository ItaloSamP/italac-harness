// UI contract: every CSS class used by the web templates and every var(--token)
// used by styles.css must be defined. Catches "shipped a view that renders unstyled".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const web = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const trama = readdirSync(join(web, 'trama')).map((f) => join('trama', f));
const read = (files) => files.map((f) => readFileSync(join(web, f), 'utf8')).join('\n');
const css = read(['styles.css', ...trama.filter((f) => f.endsWith('.css'))]);
const js = read(['components.js', 'app.js', ...trama.filter((f) => f.endsWith('.js'))]);

// Pre-existing gaps (not styled today). Shrink this list, never grow it.
const KNOWN_UNSTYLED = new Set(['lvl', 'activeIdx', 'cal-quick-form-foot', 'ws-path-preview-value']);

test('every var(--token) used in the style sheets is defined', () => {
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
  const card = (id, extra) => ({ id, title: id, status: 'PLANNING', meta: {}, files: [], problem: 'x', acceptanceCriteria: [{ text: 'a', done: false }], ...extra });
  const html = renderKanban(
    { tasks: [card('detalhado'), card('sem-arquivos', { filesPending: '@tech-lead define' }), card('sem-problema', { problem: 'TBD: alguém' })], roster: [] },
    { kanbanFilters: { quick: 'all' }, kanbanMode: 'pipeline' },
  );
  const ready = html.slice(html.indexOf('Pronto para começar'), html.indexOf('Ainda não pode começar'));
  assert.match(ready, /detalhado/);
  assert.doesNotMatch(ready, /sem-arquivos|sem-problema/);
  assert.match(html, /sem-problema/);
});

test('the GitHub tab says the token is missing only when the server said so', async () => {
  const components = await import('../web/components.js');
  const { renderGithubInbox, renderGithubPreviewModal } = components;
  const { DEMO_ISSUES, fetchAssignedIssues } = await import('../lib/github.mjs');
  const render = (github) => renderGithubInbox({ tasks: [] }, { github });
  const missing = /não configurado|sem token|GITHUB_TOKEN/i;

  // What app.js starts with, taken from its source: the module needs a browser.
  const initial = new Function(`return ${readFileSync(join(web, 'app.js'), 'utf8').match(/^  github: (\{.*\}),\r?$/m)[1]}`)();
  for (const [name, gh] of [['before the request', initial], ['loading', { ...initial, loading: true }], ['reloading after demo', { ...initial, mode: 'demo', loaded: true, loading: true }]]) {
    assert.doesNotMatch(render(gh), missing, name);
    assert.match(render(gh), /Consultando o GitHub/, name);
  }

  const { githubState, githubCount } = components;
  const failed = githubState(null, new Error('Sem conexão com o servidor local'));
  assert.doesNotMatch(render(failed), missing, 'failed request');
  assert.match(render(failed), /Não foi possível consultar o GitHub[\s\S]*Sem conexão com o servidor local/);
  assert.equal(githubCount(failed), '—');
  assert.ok(githubState({ ok: true }).error, 'an answer without a mode is not a demo');

  const demo = githubState(await fetchAssignedIssues({ token: null }));
  assert.match(render(demo), missing);
  assert.equal(githubCount(demo), '—', 'examples are not counted as work');
  const offline = githubState(await fetchAssignedIssues({ token: 'x', fetchImpl: () => Promise.reject(new Error('offline')) }));
  assert.doesNotMatch(render(offline), missing);
  for (const html of [render(demo), render(offline)]) {
    assert.match(html, /não existem no GitHub/);
    assert.equal(html.match(/Exemplo, não existe no GitHub/g)?.length, DEMO_ISSUES.length);
    assert.doesNotMatch(html, /href="https:\/\/github\.com\/demo-org/, 'no link to a page that does not exist');
    assert.doesNotMatch(html, /gh-import|draggable="true"|data-gh-drag/, 'an example cannot become a card');
    assert.match(html, /open-gh-preview/);
  }
  const preview = renderGithubPreviewModal(DEMO_ISSUES[0]);
  assert.match(preview, /Exemplo, não existe no GitHub/);
  assert.doesNotMatch(preview, /href="https:\/\/github\.com\/demo-org/);

  assert.doesNotMatch(preview, /gh-import/);

  const live = githubState({ mode: 'live', issues: [{ number: 7, repo: 'a/b', title: 'real', url: 'https://github.com/a/b/issues/7' }] });
  assert.doesNotMatch(render(live), /Exemplo|exemplos|gh-banner/);
  assert.match(render(live), /href="https:\/\/github\.com\/a\/b\/issues\/7"/);
  assert.equal(githubCount(live), '1');
  assert.match(render(live), /gh-import/);
  assert.match(render(live), /draggable="true" data-gh-drag="a\/b#7"/);
  assert.match(renderGithubPreviewModal(live.issues[0]), /Importar e Executar/);
});
