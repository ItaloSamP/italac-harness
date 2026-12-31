// Board save on Windows, the shared environment list, and the run button of a blocked engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { atomicWriteFile, createStore, renameWithRetry } from '../lib/store.mjs';
import { createCalendarStore, WORKSPACES } from '../lib/calendar.mjs';
import { ENVIRONMENTS } from '../lib/state-machine.mjs';
import * as ui from '../web/components.js';

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hub-usability-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

test('a write succeeds while another process is reading the target', async (t) => {
  const dir = temp(t);
  const target = join(dir, 'board.json');
  writeFileSync(target, 'old', 'utf8');
  const reader = spawn(process.execPath, [
    '-e',
    "const fs = require('node:fs'); const fd = fs.openSync(process.argv[1], 'r'); process.stdout.write('open'); setTimeout(() => fs.closeSync(fd), 100);",
    target,
  ]);
  const closed = once(reader, 'close');
  await once(reader.stdout, 'data');
  atomicWriteFile(target, 'new');
  assert.equal(readFileSync(target, 'utf8'), 'new');
  await closed;
});

test('rename waits between attempts on a lock error, gives up in bounded time, and does not retry other errors', () => {
  const fail = (code) => Object.assign(new Error(code), { code });

  const at = [];
  renameWithRetry('a', 'b', () => {
    at.push(Date.now());
    if (at.length < 4) throw fail('EPERM');
  });
  assert.equal(at.length, 4);
  assert.ok(at[3] - at[0] >= 50, `waited ${at[3] - at[0]} ms`);

  let calls = 0;
  assert.throws(() => renameWithRetry('a', 'b', () => { calls++; throw fail('EBUSY'); }), { code: 'EBUSY' });
  assert.equal(calls, 6);

  calls = 0;
  assert.throws(() => renameWithRetry('a', 'b', () => { calls++; throw fail('ENOENT'); }), { code: 'ENOENT' });
  assert.equal(calls, 1);
});

test('a failed write leaves no temp file behind', (t) => {
  const dir = temp(t);
  assert.throws(() => atomicWriteFile(dir, 'x'));
  assert.deepEqual(readdirSync(join(dir, '..')).filter((n) => n.startsWith(`${dir.split(/[\\/]/).pop()}.tmp-`)), []);
});

test('card, calendar and interface share one environment list, with Estudo', () => {
  assert.deepEqual([...ENVIRONMENTS], ['work', 'company', 'study', 'personal']);
  assert.deepEqual([...WORKSPACES], [...ENVIRONMENTS]);
  assert.deepEqual(ui.ENVIRONMENTS.map((e) => e.id), [...ENVIRONMENTS]);
  assert.deepEqual(ui.CALENDAR_WORKSPACES.filter((w) => w.id !== 'all').map((w) => w.id), [...ENVIRONMENTS]);
  assert.equal(ui.getEnvironmentLabel('study'), 'Estudo');

  const html = ui.renderCalendarView({ tasks: [] }, { calendar: { workspace: 'all', events: [] } });
  for (const id of ENVIRONMENTS) assert.match(html, new RegExp(`<option value="${id}"`), id);
  assert.doesNotMatch(html, /Faculdade/);
});

test('a card can be Estudo and a calendar event can be Empresa; stored values keep being read', (t) => {
  const dir = temp(t);
  const store = createStore(dir);
  const input = { title: 'Alfa', files: ['src/a.js'], acceptanceCriteria: ['imprime 1'], assignee: '@developer' };
  const card = store.createTask({ ...input, environment: 'study' });
  assert.equal(store.getTask(card.id).meta.environment, 'study');
  for (const environment of ['work', 'company', 'personal']) {
    assert.equal(store.updateTask(card.id, { environment }).meta.environment, environment);
  }

  const calendar = createCalendarStore(dir);
  for (const workspace of ENVIRONMENTS) {
    const event = calendar.createEvent({ title: workspace, date: '2026-12-26', workspace });
    assert.equal(calendar.getEvent(event.id).workspace, workspace);
  }
});

const BLOCKED = [
  { id: 'mock', approved: true },
  { id: 'claude', approved: false },
];
const item = (id) => ({ taskId: id, title: id, kind: 'build', agent: '@developer' });
const card = (id, aiEngine) => ({ id, title: id, status: 'PLANNING', meta: { aiEngine, assignee: '@developer' }, files: ['src/a.js'], acceptanceCriteria: [] });
const runButton = (html, id) => html.match(new RegExp(`<button[^>]*data-action="(?:run-task-now|ask-run)" data-task-id="${id}"[^>]*>`))?.[0];

test('the queue shows Executar disabled, with the reason, when the engine of the card is blocked', () => {
  const state = {
    tasks: [card('de-claude', 'claude'), card('de-mock', 'mock')],
    queue: { eligible: [item('de-claude'), item('de-mock')], ineligible: [] },
  };
  const html = ui.renderQueueView(state, { engines: BLOCKED });
  assert.match(runButton(html, 'de-claude'), /\sdisabled\s/);
  assert.match(runButton(html, 'de-claude'), /title="IA claude não aprovada/);
  assert.match(html, /class="queue-why">IA claude não aprovada/);
  assert.doesNotMatch(runButton(html, 'de-mock'), /disabled/);
  assert.equal(html.match(/IA claude não aprovada/g).length, 2, 'only the claude card carries it');

  // Before the engine list arrives, nothing is known to be blocked.
  assert.doesNotMatch(runButton(ui.renderQueueView(state, {}), 'de-claude'), /disabled/);
});

test('a card without an engine of its own follows the default engine of the board', () => {
  const state = { config: { defaultEngine: 'claude' }, tasks: [card('sem-ia')], queue: { eligible: [item('sem-ia')], ineligible: [] } };
  assert.match(runButton(ui.renderQueueView(state, { engines: BLOCKED }), 'sem-ia'), /\sdisabled\s/);
});

test('the card drawer shows Executar agora disabled, with the reason, when the engine is blocked', () => {
  const task = card('de-claude', 'claude');
  const html = ui.renderTaskDrawer(task, { tasks: [task] }, { engines: BLOCKED });
  assert.match(runButton(html, 'de-claude'), /\sdisabled\s/);
  assert.match(html, /class="queue-why">IA claude não aprovada/);
});
