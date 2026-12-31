// The board with main cards: which cards it shows, what each one says and the window with the subtasks. Fixed `families`, as in /api/state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderKanban, renderTaskDrawer } from '../web/components.js';
import { groupBoard, renderFamilyCard, renderFamilyWindow } from '../web/trama/familia.js';

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const task = (id, status = 'PLANNING', { meta, ...extra } = {}) => ({
  id, title: `Título ${id}`, status, files: [], problem: 'x', acceptanceCriteria: [{ text: 'abre', done: false }], valid: true, ...extra, meta: { priority: 'P2', assignee: '@developer', ...meta },
});
const FILL = { COMMITTED: 'full', SHIPPED: 'full', PLANNING: 'empty', BLOCKED: 'empty', CANCELLED: 'empty' };
const child = (t) => ({ id: t.id, title: t.title, status: t.status, assignee: t.meta.assignee, archived: Boolean(t.meta.archived), counted: t.status !== 'CANCELLED', fill: FILL[t.status] || 'half' });
const family = (children, extra = {}) => {
  const list = children.map(child);
  return {
    status: 'IN_PROGRESS', lane: 'in_progress', blockedReason: null, allCancelled: false, children: list,
    done: list.filter((c) => c.fill === 'full').length, total: list.filter((c) => c.counted).length,
    ownAcs: { done: 0, total: 0, missing: [] }, agents: [], notice: null, moreNotices: 0, waitsFor: [], ...extra,
  };
};
const eight = () => [
  ...['a1', 'a2', 'a3'].map((id) => task(id, 'COMMITTED')), task('b1', 'IN_PROGRESS'), task('b2', 'BLOCKED', { blockedReason: 'qual cor?', meta: { blockedNeedsUser: true } }),
  ...['c1', 'c2', 'c3'].map((id) => task(id)),
];
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const board = (tasks, families, { mode = 'pipeline', filters, ...ui } = {}) =>
  renderKanban({ tasks, roster: [], workspace: { id: 'p', name: 'p' }, ...(families && { families }) }, { kanbanMode: mode, kanbanFilters: { quick: 'all', ...filters }, ...ui });
const mains = (html) => [...html.matchAll(/<article class="trama t-pri" data-familia="([^"]+)"/g)].map((m) => m[1]);
const cards = (html) => [...html.matchAll(/data-task-card="([^"]+)"/g)].map((m) => m[1]);
const column = (html, name) => html.match(new RegExp(`aria-label="Coluna ${name} \\((\\d+)\\)"`))?.[1];
const windowOf = (main, tasks, families) => renderFamilyWindow(main, { tasks, families, now: NOW });

test('a main card with 8 subtasks is one card, counted once in its computed column, in every mode', () => {
  const parts = eight();
  const tasks = [task('main'), ...parts, task('solto')];
  const families = { main: family(parts) };
  for (const [mode, name] of [['pipeline', 'Em execução'], ['dual', 'Em Execução'], ['unified', 'IN_PROGRESS']]) {
    const html = board(tasks, families, { mode });
    assert.deepEqual(mains(html), ['main'], mode);
    assert.deepEqual(cards(html), ['solto'], mode);
    assert.equal(column(html, name), '1', mode);
    assert.match(text(html), /3 de 8 subtarefas gravadas/);
  }
});

test('without families the board is the one of today', () => {
  const tasks = [task('main'), ...eight()];
  const html = board(tasks, null);
  assert.equal(new Set(cards(html)).size, 9);
  assert.doesNotMatch(html, /t-pri|toggle-loose-subtasks/);
  assert.equal(board(tasks, {}), html);
  const matched = tasks.slice(0, 2);
  assert.equal(groupBoard(tasks, matched, undefined), matched);
});

test('the main card is not dragged and carries a band with one piece per counted subtask', () => {
  const parts = [...eight(), task('x', 'CANCELLED')];
  const [main] = groupBoard([task('main'), ...parts], [task('main')], { main: family(parts) });
  const html = renderFamilyCard(main);
  assert.doesNotMatch(html, /draggable|data-task-card/);
  assert.equal(html.match(/<i class="/g).length, 8);
  assert.equal(html.match(/t-feito/g).length, 3);
  assert.match(html, /<button[^>]+data-action="open-family"[^>]+data-task-id="main"/);
  const many = Array.from({ length: 40 }, (_, i) => task(`m${i}`, i < 10 ? 'COMMITTED' : 'PLANNING'));
  const [big] = groupBoard([task('big'), ...many], [task('big')], { big: family(many) });
  assert.match(renderFamilyCard(big), /flex:10[\s\S]*flex:30/);
});

test('up to three agent marks, then how many more', () => {
  const parts = eight();
  const agents = ['@developer', '@designer', '@qa-engineer', '@debugger', '@guardian'].map((agent) => ({ agent, taskId: 'b1', startedAt: '2026-12-30T11:48:00.000Z' }));
  const all = [task('main'), ...parts];
  const families = { main: family(parts, { agents }) };
  const html = renderFamilyCard(groupBoard(all, all, families)[0]);
  assert.equal(html.match(/class="t-mk"/g).length, 3);
  assert.match(text(html), /\+2 · 5 trabalhando/);
  assert.match(text(windowOf(all[0], all, families)), /@developer, há 12 min, em Título b1/);
});

test('the notice says what waits and opens that subtask; it is counted once', () => {
  const parts = eight();
  const tasks = [task('main'), ...parts];
  const families = { main: family(parts, { notice: { kind: 'waiting_user', taskId: 'b2', reason: 'qual cor?' }, moreNotices: 2 }) };
  const html = board(tasks, families);
  const notice = html.match(/<button type="button" class="t-aviso[\s\S]*?<\/button>/)[0];
  assert.match(notice, /data-action="open-task" data-task-id="b2"/);
  assert.match(text(notice), /Espera você: Título b2 · qual cor\? e mais 2 avisos/);
  assert.match(html, /Aguardando você \(1\)/);
  assert.match(html, /Bloqueadas \(1\)/);
});

test('each kind of notice has a sentence; one about the whole opens the window', () => {
  const parts = [task('a', 'COMMITTED')];
  const say = (kind, taskId = 'main', reason = null) => {
    const all = [task('main'), ...parts];
    return renderFamilyCard(groupBoard(all, all, { main: family(parts, { notice: { kind, taskId, reason } }) })[0]);
  };
  assert.match(text(say('accept')), /Falta o seu aceite/);
  assert.match(say('accept'), /t-aviso t-urge" data-action="open-family"/);
  assert.match(text(say('blocked', 'a', 'sem acesso')), /Bloqueada: Título a · sem acesso/);
  assert.match(text(say('no_signal', 'a', '@designer')), /Sem sinal: @designer em Título a/);
  assert.match(text(say('proof_missing', 'main', 'abre em 390 px')), /Falta provar: abre em 390 px/);
  assert.match(text(say('idle')), /Ninguém trabalhando/);
  assert.match(text(say('all_cancelled')), /Todas canceladas/);
});

test('with nobody and no notice, the line says the last step, what can start or what is in review', () => {
  const plan = (id, extra) => task(id, 'PLANNING', { problem: 'x', acceptanceCriteria: [{ text: 'abre', done: false }], ...extra });
  const line = (parts, extra, ui = {}) => {
    const all = [task('main'), ...parts];
    const families = { main: family(parts, extra) };
    return text(renderFamilyCard(groupBoard(all, all, families)[0], { tasks: all, families, workspace: { id: 'p' } }, ui).match(/<div class="t-situ" data-situacao="main">[\s\S]*?<\/div>/)[0]);
  };
  const idle = { notice: { kind: 'idle', taskId: 'main', reason: null } };
  assert.equal(line([task('a', 'IN_PROGRESS'), plan('b')], idle), 'Ninguém trabalhando. Pode começar: Título b');
  assert.equal(line([task('a', 'IN_PROGRESS')], idle, { live: { error: new Error('x') } }), 'Não deu para ver se alguém trabalha agora');
  assert.equal(line([plan('a'), plan('b')], { status: 'PLANNING' }), '2 podem começar');
  assert.equal(line([task('z', 'IN_PROGRESS'), plan('b', { meta: { dependsOn: ['z'] } })], idle), 'Ninguém trabalhando. Espera Título z');
  assert.equal(line([task('a', 'IN_REVIEW'), task('b', 'READY_TO_COMMIT')], { status: 'IN_REVIEW' }), '1 em revisão, 1 para gravar');
  assert.equal(line([task('a', 'COMMITTED')], { status: 'COMMITTED' }), 'Conjunto gravado');

  const step = (id, card, agent, minutes) => ({ id: `agent:${id}`, project: { id: 'p' }, agent, state: 'working', startedAt: new Date(Date.now() - 9e5).toISOString(), activity: { tool: 'Edit', path: `src/${id}.js`, at: new Date(Date.now() - minutes * 6e4 - 1000).toISOString() }, cards: [{ id: card }] });
  const running = [step('old', 'a', '@qa-engineer', 5), step('new', 'b', '@developer', 2)];
  const busy = { agents: [{ agent: '@developer', taskId: 'b', startedAt: null }] };
  const parts = [task('a', 'IN_PROGRESS'), task('b', 'IN_PROGRESS', { title: 'UPL-04 Links' })];
  assert.equal(line(parts, busy, { live: { data: { running } } }), 'UPL-04: @developer mexeu em new.js, há 2 min, e outro agente');
  assert.equal(line(parts, { ...busy, notice: { kind: 'blocked', taskId: 'a', reason: 'sem acesso' } }, { live: { data: { running } } }), 'Bloqueada: Título a · sem acesso', 'the notice wins');
});

test('a filter that finds only the subtask shows the main card and says which one', () => {
  const parts = [task('a', 'IN_PROGRESS', { meta: { assignee: '@designer' } }), task('b')];
  const tasks = [task('main'), ...parts];
  const families = { main: family(parts) };
  const html = board(tasks, families, { filters: { agent: '@designer' } });
  assert.deepEqual([mains(html), cards(html)], [['main'], []]);
  assert.match(html, /dentro: <button[^>]+data-action="open-task" data-task-id="a">Título a</);
  assert.doesNotMatch(board(tasks, families), /dentro:/);
});

test('filters by stage read the computed status of the main card', () => {
  const parts = [task('a', 'IN_REVIEW')];
  const html = board([task('main', 'PLANNING', { meta: { assignee: '@tech-lead' } }), ...parts], { main: family(parts, { status: 'IN_REVIEW', lane: 'in_review' }) }, { filters: { quick: 'in_review', agent: '@tech-lead' } });
  assert.deepEqual(mains(html), ['main']);
});

test('"Mostrar subtarefas soltas" gives back every card, only in the project where it is on', () => {
  const parts = eight();
  const tasks = [task('main'), ...parts];
  const families = { main: family(parts) };
  const loose = board(tasks, families, { looseSubtasks: { p: true } });
  assert.equal(new Set(cards(loose)).size, 9);
  assert.deepEqual(mains(loose), []);
  assert.match(loose, /role="switch" aria-checked="true" data-action="toggle-loose-subtasks"/);
  assert.deepEqual(mains(board(tasks, families, { looseSubtasks: { other: true } })), ['main']);
});

test('nothing vanishes: archived main card, blocked main card, archived and cancelled lists', () => {
  const open = task('a', 'IN_PROGRESS');
  assert.deepEqual(cards(board([task('main', 'PLANNING', { meta: { archived: true } }), open], { main: family([open]) })), ['a']);

  const stuck = task('b', 'BLOCKED', { blockedReason: 'sem acesso' });
  for (const mode of ['pipeline', 'dual', 'unified']) {
    const html = board([task('main'), stuck], { main: family([stuck], { status: 'BLOCKED', lane: 'blocked' }) }, { mode });
    assert.deepEqual(mains(html), ['main'], mode);
    assert.doesNotMatch(html, /data-action="unblock-task"/, mode);
  }

  const gone = [task('c', 'COMMITTED', { meta: { archived: true } }), task('d', 'CANCELLED')];
  const all = [task('main'), ...gone];
  const families = { main: family(gone) };
  assert.deepEqual(cards(board(all, families, { filters: { quick: 'archived' } })), ['c']);
  assert.deepEqual(cards(board(all, families, { filters: { quick: 'closed' } })), ['d']);
});

test('a planned main card can start when one of its subtasks can', () => {
  const group = (parts) => {
    const html = board([task('main', 'PLANNING', { filesPending: true }), ...parts], { main: family(parts, { status: 'PLANNING', lane: 'planned' }) });
    return html.indexOf('t-pri') < (html.indexOf('Ainda não pode começar') + 1 || Infinity) ? 'ready' : 'waiting';
  };
  assert.equal(group([task('a'), task('b', 'PLANNING', { meta: { dependsOn: ['a'] } })]), 'ready');
  assert.equal(group([task('a', 'PLANNING', { filesPending: true })]), 'waiting');
});

test('all projects: the family is one card that opens its window', () => {
  const lite = (id, status) => ({ id, title: `Título ${id}`, status, priority: 'P2', assignee: null, acDone: 0, acTotal: 0 });
  const parts = [task('a', 'IN_PROGRESS'), task('b')];
  const p = { id: 'q', name: 'q', tasks: [lite('main', 'PLANNING'), lite('a', 'IN_PROGRESS'), lite('b', 'PLANNING')] };
  const render = (project) => board([], null, { projectScope: 'all', allProjects: [project] });
  const html = render({ ...p, families: { main: family(parts) } });
  assert.match(text(html), /1 card\b/);
  assert.match(html, /data-action="open-project-task" data-familia="main" data-workspace-id="q" data-task-id="main"/);
  assert.match(text(render(p)), /3 cards/);
});

test('the window groups the subtasks by situation and shows the criteria of the whole', () => {
  const parts = [...eight(), task('x', 'CANCELLED')];
  parts[6] = task('c2', 'PLANNING', { meta: { dependsOn: ['b1'] } });
  const main = task('main', 'PLANNING', { acceptanceCriteria: [{ text: 'abre inteiro', done: true, evidence: 'foto.png' }, { text: 'sem erro', done: false }] });
  const tasks = [main, ...parts];
  const html = windowOf(main, tasks, { main: family(parts, { waitsFor: [{ id: 'o', title: 'Outra', count: 2 }] }) });
  const said = text(html);
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="t-familia-titulo"/);
  for (const part of ['3 de 8 subtarefas gravadas', '2 esperam Outra.', '1 Espera você', 'qual cor?', '1 Em andamento', '3 Faltam', 'Espera Título b1', '3 Gravadas', '1 cancelada, fora da conta. Mostrar', 'abre inteiro Provado: foto.png', 'sem erro Falta provar']) {
    assert.ok(said.includes(part), `${part} :: ${said}`);
  }
  assert.equal(html.match(/data-foco="sub\|/g).length, 9);
  assert.match(html, /data-action="open-task" data-task-id="b1"/);
});

test('the details of a subtask offer the way back, and only there', () => {
  const parts = eight();
  const state = { tasks: [task('main'), ...parts], families: { main: family(parts) }, workspace: { id: 'p' } };
  const drawer = (id, ui = {}) => renderTaskDrawer(state.tasks.find((t) => t.id === id), state, { drafts: {}, ...ui });
  assert.match(drawer('b1'), /data-action="open-family" data-task-id="main">Voltar a Título main</);
  assert.doesNotMatch(drawer('main'), /Voltar a/);
  assert.doesNotMatch(drawer('b1', { looseSubtasks: { p: true } }), /Voltar a/);
});

test('titles, reasons and evidence with HTML are shown as text', () => {
  const evil = '<img src=x onerror=alert(1)>"';
  const a = task('a', 'BLOCKED', { title: evil, blockedReason: evil, meta: { blockedNeedsUser: true, assignee: evil } });
  const main = task('main', 'PLANNING', { title: evil, acceptanceCriteria: [{ text: evil, done: true, evidence: evil }] });
  const families = { main: family([a], { notice: { kind: 'waiting_user', taskId: 'a', reason: evil }, agents: [{ agent: evil, taskId: 'a', startedAt: null }], waitsFor: [{ id: 'o', title: evil, count: 1 }] }) };
  const state = { tasks: [main, a], families, workspace: { id: 'p' } };
  const lite = { id: 'q', name: 'q', tasks: [{ id: 'main', title: evil, status: 'PLANNING' }], families };
  for (const html of [board([main, a], families), board([main, a], families, { filters: { quick: 'waiting' } }), windowOf(main, [main, a], families), renderTaskDrawer(a, state, { drafts: {} }), board([], null, { projectScope: 'all', allProjects: [lite] })]) {
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /&lt;img/);
  }
});

test('the open window of a family is drawn again on every screen, not only on the board', () => {
  const source = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8').match(/^function renderView\(\) \{[\s\S]*?^\}/m)[0];
  // The module needs a browser: this runs only that function, and every other name in it does nothing.
  for (const view of ['mission', 'kanban', 'live', 'github', 'queue', 'schedule', 'agents', 'mcp', 'workspaces', 'calendar']) {
    let drawn = 0;
    const names = { ui: { view, stateLoaded: true }, el: { main: {} }, state: {}, drawFamily: () => { drawn += 1; } };
    const scope = new Proxy(names, { has: (_, key) => typeof key === 'string', get: (t, key) => (key === Symbol.unscopables ? undefined : t[key] ?? (() => '')) });
    new Function('scope', `with (scope) { (${source})(); }`)(scope);
    assert.equal(drawn, 1, view);
  }
});
