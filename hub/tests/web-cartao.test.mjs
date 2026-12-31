// What a card says and offers while somebody works on it, after it is saved, and when the hub cannot save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import * as ui from '../web/components.js';
import { renderConfirmaComecar, renderConfirmaGravar, situacaoNoQuadro } from '../web/trama/familia.js';

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const card = (id, status, extra = {}) => ({
  id, title: `Título ${id}`, status, valid: true, problem: 'x', acceptanceCriteria: [], files: ['a.js'], log: [], ...extra,
  meta: { priority: 'P1', tier: 'T2', assignee: '@developer', aiEngine: 'mock', dependsOn: [], ...extra.meta },
});
const EMPTY = {
  taskId: 'c', kind: 'ask', code: 'empty', why: 'Ninguém escreveu ainda o problema deste card.', missing: 'O problema', who: 'Você ou @product-manager',
  action: 'Descrever o problema, ou arquivar', options: [{ action: 'archive-task', label: 'Arquivar' }], others: [],
};
const working = { tracking: { agents: [{ agent: '@designer', startedAt: ago(7) }, { agent: '@general-purpose', startedAt: ago(7) }] } };
const drawer = (task, state = {}, opts = {}) => ui.renderTaskDrawer(task, { tasks: [task], ...state }, opts);
const fact = (html, name) => html.match(new RegExp(`<dt>${name}</dt><dd>([^<]*)</dd>`))?.[1];
const buttons = (html, action) => html.match(new RegExp(`<button[^>]*data-action="${action}"[^>]*>`, 'g')) || [];
const isOff = (button) => /\sdisabled[\s>]/.test(button);

test('C02: who works on the card is who acts, and no second agent or archive is offered', () => {
  const html = drawer(card('c', 'IN_PROGRESS', working), { keeper: [EMPTY] });
  assert.match(html, /Agora: @designer, há 7m, e @general-purpose, há 7m/);
  assert.equal(fact(html, 'Quem age'), '@designer e @general-purpose');
  assert.doesNotMatch(fact(html, 'Ação'), /arquivar/i);
  assert.match(html, /Também: Ninguém escreveu ainda o problema/);
  assert.equal(buttons(html, 'run-task-now').length, 0);
  assert.equal(buttons(html, 'archive-task').length, 0);
});

test('C02: a run of the hub counts as somebody working, and a review with an agent on it is not waiting for another', () => {
  const run = { runId: 'r', taskId: 'c', status: 'running', agent: '@developer', startedAt: ago(2) };
  const review = { ...EMPTY, code: 'review', kind: 'work', why: 'Espera a revisão de @code-reviewer.', who: '@code-reviewer', action: 'Revisar', options: [] };
  const html = drawer(card('c', 'IN_REVIEW'), { keeper: [review], activeRuns: [run] });
  assert.equal(fact(html, 'Quem age'), '@developer');
  assert.equal(buttons(html, 'run-task-now').length, 0);
});

test('C02: a blocked card still asks the user, also with an agent on it', () => {
  const blocked = { ...EMPTY, code: 'blocked', why: 'Qual cor?', who: 'Você', action: 'Resolver e desbloquear', options: [] };
  const html = drawer(card('c', 'BLOCKED', { ...working, blockedReason: 'Qual cor?' }), { keeper: [blocked] });
  assert.match(html, /Agora: @designer/);
  assert.equal(fact(html, 'Quem age'), 'Você');
});

test('C02: with nobody on it, the card keeps the question and both actions', () => {
  const html = drawer(card('c', 'IN_PROGRESS'), { keeper: [EMPTY] });
  assert.equal(fact(html, 'Quem age'), 'Você ou @product-manager');
  assert.equal(buttons(html, 'run-task-now').length, 1);
  assert.equal(buttons(html, 'archive-task').length, 2);
  assert.doesNotMatch(html, /Agora:/);
});

test('C02: the menu and the queue do not start a second agent either', () => {
  const task = card('c', 'PLANNING', working);
  const state = { tasks: [task], queue: { eligible: [{ taskId: 'c', kind: 'build', agent: '@developer' }], ineligible: [] } };
  const menu = ui.renderCardContextMenu(task, state, {});
  assert.equal(buttons(menu, 'archive-task').length, 0);
  for (const lane of ['queued', 'in_progress']) assert.ok(isOff(buttons(menu, 'menu-move-task').find((b) => b.includes(`data-to-lane="${lane}"`))), lane);
  assert.equal(buttons(ui.renderQueueView(state, {}), 'run-task-now').length, 0);
});

test('C12: a saved card shows when and the commit, never the old reservation or the agents', () => {
  const stuck = { lock: { agent: '@developer', acquiredAt: ago(7200) }, tracking: { agents: [{ agent: '@qa-engineer', startedAt: ago(5) }], verified: 9, claims: 2 } };
  const saved = card('c', 'COMMITTED', { ...stuck, log: ['- 2026-12-26 — @committer — READY_TO_COMMIT → COMMITTED: ddc7e3f em v2/rebuild'] });
  const html = ui.renderTaskCard(saved, { tasks: [saved] }, {});
  assert.doesNotMatch(html, /reservou|trabalhando|9 fatos/);
  assert.match(html, /Gravado em [^<]*26[^<]* · commit ddc7e3f/);
  const open = card('c', 'IN_PROGRESS', stuck);
  assert.match(ui.renderTaskCard(open, { tasks: [open] }, {}), /@qa-engineer começou há 5 min, sem passo visto/);
});

const PROVEN = { text: 'a', done: true, evidence: 'foto.png' };
const board = (task, state = {}, opts = {}) => ui.renderTaskCard(task, { tasks: [task], workspace: { id: 'p' }, ...state }, opts);
const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const line = (html) => { const all = [...html.matchAll(/<p class="t-linha[^>]*>([\s\S]*?)<\/p>/g)]; assert.equal(all.length, 1, 'one line only'); return plain(all[0][1]); };
const onLive = (extra = {}) => ({ id: 'agent:a', project: { id: 'p' }, agent: '@developer', state: 'working', startedAt: ago(9), lastSignalAt: ago(2), activity: { tool: 'Edit', path: 'src/fila.js', at: ago(2) }, cards: [{ id: 'c' }], ...extra });
const seeing = (...running) => ({ live: { data: { running } } });

test('P01: one line, and the gravest wins', () => {
  const failed = { meta: { lastRun: { status: 'failed', error: 'sem rede' } } };
  const cases = [
    [card('c', 'IN_PROGRESS', { needsFromUser: 'Qual cor?', ...failed }), seeing(onLive()), 'Espera você: Qual cor?'],
    [card('c', 'IN_PROGRESS', { valid: false, validationErrors: ['linha 3'], filePath: 'x.md' }), {}, 'Arquivo com erro: linha 3 (x.md)'],
    [card('c', 'IN_PROGRESS', failed), {}, 'A última execução falhou: sem rede'],
    [card('c', 'BLOCKED', { blockedReason: 'servidor fora' }), {}, 'Bloqueado: servidor fora'],
    [card('c', 'IN_PROGRESS'), seeing(onLive({ state: 'no_signal', lastSignalAt: ago(47) })), 'Sem sinal: @developer, há 47 min'],
    [card('c', 'IN_PROGRESS'), {}, 'Ninguém trabalhando'],
    [card('c', 'IN_PROGRESS', { lock: { agent: '@designer', acquiredAt: ago(5) } }), {}, 'Ninguém trabalhando. Reservado por @designer há 5 min'],
    [card('c', 'IN_REVIEW', { acceptanceCriteria: [PROVEN, { text: 'abre em 390', done: true }] }), {}, 'Falta provar: abre em 390'],
    [card('c', 'IN_REVIEW', { acceptanceCriteria: [PROVEN] }), {}, 'Todos os critérios provados'],
    [card('c', 'READY_TO_COMMIT'), {}, 'Falta gravar'],
    [card('c', 'PLANNING', { problem: 'TBD' }), {}, 'Falta detalhar: o problema'],
    [card('c', 'PLANNING', { acceptanceCriteria: [PROVEN] }), {}, 'Pode começar'],
    [card('c', 'PLANNING', { acceptanceCriteria: [PROVEN], meta: { schedule: { day: '2020-01-06' } } }), {}, 'Atrasado: era para 06/01'],
    [card('c', 'SUPERSEDED', { supersededBy: 'outro' }), {}, 'Substituído por outro'],
  ];
  for (const [task, opts, said] of cases) assert.equal(line(board(task, {}, opts)), said);
  assert.equal(line(board(card('c', 'PLANNING', { meta: { dependsOn: ['d'] } }), { tasks: [card('d', 'PLANNING')] })), 'Espera Título d');
});

test('with an agent, the line is the last step, and only of this card in this project', () => {
  const said = (...running) => line(board(card('c', 'IN_PROGRESS'), {}, seeing(...running)));
  assert.equal(said(onLive()), 'Mexeu em fila.js, há 2 min');
  assert.equal(said(onLive({ agent: '@designer' }), onLive({ id: 'agent:b', activity: null })), '@designer mexeu em fila.js, há 2 min, e outro agente');
  assert.equal(said(onLive({ activity: null })), 'Começou há 9 min, sem passo visto');
  for (const other of [{ project: { id: 'q' } }, { cards: [{ id: 'z' }] }, { id: 'claim:c' }]) assert.equal(said(onLive(other)), 'Ninguém trabalhando');
  const old = { live: { data: { running: [onLive()] }, error: new Error('x') } };
  assert.equal(line(board(card('c', 'IN_PROGRESS'), {}, old)), 'Não deu para ver se alguém trabalha agora', 'an old answer is not now, and no answer is not nobody');
  assert.equal(line(board(card('c', 'IN_PROGRESS'), {}, { live: { data: { running: [], unreadable: [{ id: 'p' }] } } })), 'Não deu para ver se alguém trabalha agora');
});

test('P04: only a criterion with evidence counts as proven', () => {
  const acs = [PROVEN, PROVEN, { text: 'c', done: true, evidence: ' ' }, { text: 'd', done: false }, { text: 'e', done: false }];
  assert.match(plain(board(card('c', 'IN_PROGRESS', { acceptanceCriteria: acs }))), /2 de 5 provados, 1 só dito/);
  assert.doesNotMatch(board(card('c', 'PLANNING', { acceptanceCriteria: acs })), /provados/);
});

test('one button at most, only where the action exists', () => {
  const extra = (html) => [...html.matchAll(/<button[^>]*class="t-b[^>]*data-action="([^"]+)"[^>]*>([^<]*)/g)].map((m) => `${m[1]} ${m[2]}`);
  const plan = (meta) => card('c', 'PLANNING', { acceptanceCriteria: [PROVEN], meta });
  const run = { runId: 'r', taskId: 'c', status: 'running', agent: '@developer', step: 'Rodando os testes', startedAt: ago(2) };
  assert.deepEqual(extra(board(plan())), ['run-task-now Simular']);
  assert.deepEqual(extra(board(plan({ aiEngine: 'claude' }))), ['ask-run Começar…'], 'a real AI is asked for first');
  const start = renderConfirmaComecar(plan({ aiEngine: 'claude' }), {});
  assert.match(plain(start), /@developer começa a trabalhar com a IA claude/);
  assert.match(start, /data-action="close-modal" data-autofocus="true"[\s\S]*data-action="run-task-now" data-task-id="c"/);
  assert.deepEqual(extra(board(card('c', 'READY_TO_COMMIT', { valid: false }))), [], 'a broken file is not saved');
  assert.deepEqual(extra(board(plan({ aiEngine: 'claude' }), {}, { engines: [{ id: 'claude', approved: false }] })), []);
  assert.deepEqual(extra(board(plan({ dependsOn: ['d'] }), { tasks: [card('d', 'PLANNING')] })), []);
  assert.deepEqual(extra(board(card('c', 'READY_TO_COMMIT'))), ['ask-commit Gravar no Git…'], 'the board asks before saving');
  const ask = renderConfirmaGravar(card('c', 'READY_TO_COMMIT', { title: '<img src=x>' }));
  assert.match(ask, /role="alertdialog"[\s\S]*data-action="close-modal" data-autofocus="true"[\s\S]*data-action="commit-task-now" data-task-id="c"/, 'Cancel comes first, so it takes the focus');
  assert.doesNotMatch(ask, /<img/);
  assert.deepEqual(extra(board(card('c', 'BLOCKED'))), ['unblock-task Desbloquear']);
  const running = board(card('c', 'IN_PROGRESS'), { activeRuns: [run] });
  assert.deepEqual([extra(running), line(running)], [['focus-run Ver registro'], 'Rodando os testes, começou há 2 min']);
  for (const status of ['IN_PROGRESS', 'IN_REVIEW', 'COMMITTED', 'CANCELLED']) assert.deepEqual(extra(board(card('c', status))), [], status);
});

test('the details and the queue ask too; only the simulator starts at once', () => {
  const queue = (task, kind) => ui.renderQueueView({ tasks: [task], queue: { eligible: [{ taskId: 'c', title: 'c', kind, agent: '@devops' }], ineligible: [] } }, {});
  for (const [aiEngine, action, other] of [['claude', 'ask-run', 'run-task-now'], ['mock', 'run-task-now', 'ask-run']]) {
    const task = card('c', 'PLANNING', { meta: { aiEngine } });
    for (const html of [drawer(task), queue(task, 'build')]) assert.deepEqual([buttons(html, action).length, buttons(html, other).length], [1, 0], aiEngine);
  }
  const ready = card('c', 'READY_TO_COMMIT');
  for (const html of [drawer(ready), queue(ready, 'commit')]) assert.deepEqual([buttons(html, 'ask-commit').length, buttons(html, 'commit-task-now').length], [1, 0]);
  const start = renderConfirmaComecar(card('c', 'PLANNING', { meta: { aiEngine: 'claude' } }), {}, '@devops');
  assert.match(plain(start), /@devops começa a trabalhar com a IA claude/, 'the agent the queue chose, not the one of the card');
  assert.match(start, /data-action="run-task-now" data-task-id="c" data-agent="@devops"/);
});

test('the button follows the line when an agent comes and goes', () => {
  const state = { tasks: [card('c', 'READY_TO_COMMIT')], workspace: { id: 'p' } };
  assert.match(situacaoNoQuadro('c', state, {}), /Falta gravar[\s\S]*ask-commit/);
  assert.doesNotMatch(situacaoNoQuadro('c', state, seeing(onLive())), /ask-commit/);
  assert.equal(situacaoNoQuadro('gone', state, {}), '');
});

test('a start button nobody sees takes no click', () => {
  const css = readFileSync(new URL('../web/trama/familia.css', import.meta.url), 'utf8');
  assert.match(css, /\.t-ao-passar \{[^}]*opacity: 0; pointer-events: none;/);
  assert.match(css, /:focus-within \.t-ao-passar \{ opacity: 1; pointer-events: auto; \}/);
});

test('what the card leaves out is in its details', () => {
  const late = card('c', 'IN_PROGRESS', {
    needsFromUser: 'Qual cor?', lock: { agent: '@designer', acquiredAt: ago(125) }, tracking: { agents: [], stale: true, lastActivityAt: ago(3 * 1440) },
    activeRun: { runId: 'r9', taskId: 'c', status: 'running', agent: '@developer', startedAt: ago(2) }, acceptanceCriteria: [PROVEN],
    meta: { priority: 'P1', tier: 'T3', type: 'Bug', labels: ['api'], dependsOn: ['d'], parentTaskId: 'mae', schedule: { day: '2020-01-06', destination: 'deploy' } },
  });
  const said = plain(board(late));
  const facts = [/Atrasado: era para 06\/01/, /Parado há 3 dias/, /Reservado por @designer há 2 h 5 min/];
  const details = drawer(late);
  for (const fact of facts) {
    assert.doesNotMatch(said, fact, 'the question is graver');
    assert.match(details, fact);
  }
  assert.match(details, /data-action="focus-run" data-run-id="r9"/);
  for (const [name, value] of [['priority', 'P1'], ['tier', 'T3'], ['type', 'Bug']]) assert.match(details, new RegExp(`data-task-meta="${name}"[\\s\\S]*?value="${value}" selected`), name);
  assert.match(details, /value="api"/);
  assert.match(details, /value="deploy" selected/);
  assert.match(drawer(late, {}, { taskTab: 'deps' }), /mae[\s\S]*>d</);
  const saved = drawer({ ...late, status: 'COMMITTED', activeRun: null });
  for (const fact of facts) assert.doesNotMatch(saved, fact, 'a saved card has nobody on it');
});

test('a published card says so', () => {
  const log = ['- 2026-12-26 — READY_TO_COMMIT → COMMITTED: commit ddc7e3f'];
  assert.equal(line(board(card('c', 'SHIPPED', { log: [...log, '- 2026-12-28 — COMMITTED → SHIPPED'] }))), 'Publicado em 28/12 · commit ddc7e3f');
  assert.equal(line(board(card('c', 'SHIPPED', { log }))), 'Publicado · Gravado em 26/12 · commit ddc7e3f');
  assert.equal(line(board(card('c', 'SHIPPED'))), 'Publicado');
});

test('the card leaves out what does not change the next action, and shows the aim where the user chooses', () => {
  const full = (status, meta) => card('c', status, { title: 'UPL-04 Links', problem: 'Terceiros não enviam. Hoje é por e-mail.', acceptanceCriteria: [PROVEN], meta: { labels: ['api'], ...meta } });
  const said = plain(board(full('PLANNING')));
  assert.match(said, /^UPL-04 Links Terceiros não enviam\. @developer/);
  assert.doesNotMatch(said, /P1|T2|api|e-mail|Urgente/);
  assert.match(plain(board(full('PLANNING', { priority: 'P0', githubIssue: { number: 12 } }))), /Urgente · @developer · #12/);
  assert.doesNotMatch(plain(board(full('IN_PROGRESS'))), /Terceiros/);
  const evil = '<img src=x>';
  assert.doesNotMatch(board(card('c', 'IN_REVIEW', { title: evil, problem: evil, acceptanceCriteria: [{ text: evil }], meta: { assignee: evil } })), /<img/);
});

test('P10: who waits for the user comes first, then who has an agent, and the column says how many', () => {
  const tasks = [card('parado', 'IN_PROGRESS'), card('anda', 'IN_PROGRESS', working), card('espera', 'IN_PROGRESS', { needsFromUser: 'Qual cor?' })];
  const html = ui.renderKanban({ tasks, roster: [] }, { kanbanMode: 'pipeline', kanbanFilters: { quick: 'all' } });
  assert.deepEqual([...html.matchAll(/data-task-card="([^"]+)"/g)].map((m) => m[1]), ['espera', 'anda', 'parado']);
  assert.match(html, /1 com agente/);
});

test('C12: a saved card is not listed in "Em execução agora"', () => {
  const lock = { agent: '@developer', acquiredAt: ago(7200) };
  const panel = (tasks) => ui.renderMissionControl({ tasks }, {}).match(/aria-label="Em execução agora">[\s\S]*?<\/section>/)[0];
  for (const status of ['COMMITTED', 'SHIPPED', 'CANCELLED']) assert.doesNotMatch(panel([card('c', status, { lock })]), /Título c/, status);
  assert.match(panel([card('c', 'IN_PROGRESS', { lock })]), /Título c/);
});

test('C03: a file outside the project is shown as not checked, apart from the missing ones', () => {
  const event = { id: 'e', source: 'agent', summary: 's', ts: ago(1), evidence: { filesMissing: ['nada.md'], filesOutside: ['../fora.md'] } };
  const html = drawer(card('c', 'IN_PROGRESS'), {}, { taskTab: 'activity', timeline: { taskId: 'c', events: [event] } });
  assert.match(html, /<span>Não encontrados<\/span> <code>nada\.md<\/code><\/div>/);
  assert.match(html, /<span>Fora deste projeto, não conferidos<\/span> <code>\.\.\/fora\.md<\/code>/);
});

test('E23: when the hub cannot save, the actions of the card are off and the reason is written', () => {
  const task = card('c', 'IN_PROGRESS');
  for (const [state, opts] of [[{ boardProblem: 'board.json ilegível' }, {}], [{}, { disconnected: true }]]) {
    const html = drawer(task, { keeper: [EMPTY], ...state }, opts);
    for (const action of ['run-task-now', 'archive-task', 'cancel-task', 'open-block-modal']) assert.ok(buttons(html, action).length && buttons(html, action).every(isOff), action);
    assert.match(html, /o Hub não consegue gravar agora/);

    const menu = ui.renderCardContextMenu(task, state, opts);
    assert.match(menu, /o Hub não consegue gravar agora/);
    for (const b of menu.match(/<button[^>]*>/g)) assert.equal(isOff(b), !b.includes('data-action="open-task"'), b);

    assert.match(ui.renderTaskCard(task, { tasks: [task], ...state }, opts), /draggable="false"/);
    assert.ok(buttons(ui.renderMissionControl({ tasks: [task], ...state }, opts), 'open-new-task').every(isOff));
  }
  assert.equal(ui.writeBlock({}, {}), '');
  assert.doesNotMatch(drawer(task), /não consegue gravar/);
});
