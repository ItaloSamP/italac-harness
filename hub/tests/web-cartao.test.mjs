// What a card says and offers while somebody works on it, after it is saved, and when the hub cannot save.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as ui from '../web/components.js';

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
  assert.match(ui.renderTaskCard(open, { tasks: [open] }, {}), /@qa-engineer trabalhando/);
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
