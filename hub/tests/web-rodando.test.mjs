// "Execuções" and the tracking warning: what GET /api/live says, read as sentences, with a fixed clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderRodando, runningCount, seenKey, trackingWarning, watchStopped } from '../web/trama/rodando.js';
import { agentAddress, agentInAddress, renderJanelaAgente } from '../web/trama/janela-agente.js';
import { lembrar, passoDe } from '../web/trama/trabalho.js';
import { AGENTES_COM_MARCA, marca } from '../web/trama/marcas.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const web = join(root, 'hub', 'web');
const NOW = new Date(2026, 11, 28, 14, 20).getTime(); // built and read in local time: the zone of the machine does not matter
const local = (...args) => new Date(2026, 11, ...args).toISOString();
const minAgo = (n) => new Date(NOW - n * 60_000).toISOString();
const alfa = { id: 'alfa', name: 'alfa' };
const beta = { id: 'beta', name: 'beta' };
const card = (extra) => ({ id: 'task-x', title: 'Card X', status: 'IN_PROGRESS', acDone: 2, acTotal: 5, missing: [], waitingFor: null, ...extra });
const agent = (extra) => ({
  id: 'agent:a1', project: alfa, agent: '@developer', origin: 'terminal', runId: null, startedAt: minAgo(12), resumedAt: null, lastSignalAt: minAgo(1),
  state: 'working', activity: { tool: 'Edit', path: 'src/a.js', at: minAgo(1) }, cards: [card()], ...extra,
});
const live = (extra) => ({ ok: true, quietAfterMs: 1_800_000, running: [], sessions: [], unreadable: [], recent: [], tracking: [{ project: alfa, health: 'ok', since: null }], ...extra });
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').replace(/ ([.,:;])/g, '$1').trim();
const render = (data, opts) => renderRodando(data, { now: NOW, activeProject: alfa, loadedAt: NOW, ...opts });
const janela = (data, ref, opts) => renderJanelaAgente(data, ref, { now: NOW, activeProject: alfa, loadedAt: NOW, ...opts });
const finished = (extra) => ({ id: 'agent:f1', project: alfa, agent: '@designer', endedAt: minAgo(20), status: 'DONE', title: null, goal: null, titleSure: null, summary: null, userDecision: null, ...extra });
const section = (html, id) => { const from = html.indexOf(`id="${id}"`); return from < 0 ? '' : html.slice(from, html.indexOf('</section>', from)); };
const screen = (data, opts) => text(render(data, opts));
const tracking = (health, since = null, project = alfa) => ({ project, health, since });
const warning = (items, opts) => text(trackingWarning(live({ tracking: items }), { now: NOW, activeProjectId: 'alfa', ...opts }));
const confirmed = { at: NOW, byId: { alfa: { since: NOW - 20_000, confirmed: true } } };

test('the line of a work says who, for how long, how much is done, and only what is out of the ordinary', () => {
  const waits = (who, extra) => ({ cards: [card({ waitingFor: { who, reason: 'servidor fora', cards: [], ...extra } })] });
  const cases = [
    [agent(), 'Card X @developer · há 12 min 2 de 5 critérios'],
    [agent({ startedAt: local(28, 9, 2), resumedAt: minAgo(8) }), '@developer · há 8 min 2 de 5 critérios'],
    [agent({ activity: { tool: 'Edit', path: 'a.js', at: minAgo(14) } }), 'há 12 min Sem passo há 14 min 2 de 5 critérios'],
    [agent({ state: 'no_signal', lastSignalAt: minAgo(47) }), 'Card X @developer · sem sinal há 47 min'],
    [agent(waits('user')), 'Espera você'],
    [agent(waits('card')), 'Espera outro cartão'],
    [agent(waits('other')), 'Bloqueado'],
    [agent({ cards: [card({ acDone: 0, acTotal: 1 })] }), 'há 12 min 0 de 1 critério'],
    [agent({ cards: [card(), card({ id: 'task-y', title: 'Card Y', acDone: 0 })] }), 'há 12 min · mais 1 cartão 2 de 5 critérios'],
  ];
  for (const [a, sentence] of cases) assert.ok(screen(live({ running: [a] })).includes(sentence), `${sentence} in: ${screen(live({ running: [a] }))}`);
  assert.doesNotMatch(render(live({ running: [agent()] })), /t-atencao/, 'nothing out of the ordinary, no warning');
  assert.doesNotMatch(render(live({ running: [agent({ cards: [card({ acDone: 0, acTotal: 0 })] })] })), /t-prog/, 'no criteria, no progress');

  const full = agent({ title: 'Escrever as regras', goal: 'dar nome', origin: 'hub', runId: 'r1', cards: [card({ missing: ['aberto'], acDone: 5, waitingFor: { who: 'other', reason: 'servidor fora' } })] });
  const html = render(live({ running: [full] }));
  assert.doesNotMatch(html, /Parte|Falta|Para quê|Mexeu|passo|pelo Hub|servidor fora|Escrever as regras|dar nome|stop-run|Pronto para revisão/, 'the details are in the window');
});

test('one work is one line, with everybody on it', () => {
  const four = ['@developer', '@guardian', '@designer', '@devops'].map((name, i) => agent({ id: `agent:a${i}`, agent: name, startedAt: minAgo(10 + i) }));
  const line = (running) => screen(live({ running }));
  assert.match(line(four.slice(0, 2)), /@developer e @guardian · há 11 min/, 'since the first one started');
  assert.match(line(four), /@developer e mais 3 · há 13 min/);
  const quiet = { ...four[1], state: 'no_signal', lastSignalAt: minAgo(47) };
  const slow = { ...four[2], activity: { tool: 'Edit', path: 'a.js', at: minAgo(14) } };
  const html = render(live({ running: [quiet, four[0]] }));
  assert.equal(html.match(/data-linha=/g).length, 1, 'the silent one is a warning, not another line');
  assert.match(text(html), /@developer · há 10 min @guardian sem sinal há 47 min/);
  assert.match(line([four[0], quiet, slow]), /@designer sem passo há 14 min, e mais 1 aviso/);
  assert.equal(render(live({ running: [quiet, { ...four[2], state: 'no_signal' }] })).match(/data-linha=/g).length, 1, 'nobody with a signal: still one line');
});

test('each state of an agent has its sentence in the window', () => {
  const cases = [
    [agent(), 'começou às 14h08, há 12 min'],
    [agent({ startedAt: local(28, 9, 2), resumedAt: minAgo(8) }), 'começou às 9h02, há 5 h 18 min, voltou há 8 min'],
    [agent({ startedAt: local(26, 9, 2), resumedAt: minAgo(8) }), 'começou em 26/12, às 9h02, há 2 dias, voltou há 8 min'],
    [agent({ activity: null }), 'Ainda não vi nenhum passo'],
    [agent({ startedAt: minAgo(-1) }), 'há menos de 1 min'],
    [agent({ startedAt: minAgo(125) }), 'há 2 h 5 min'],
    [agent({ activity: { tool: 'Edit', path: 'a.js', at: minAgo(14) } }), 'Mexeu em a.js, sem passo novo há 14 min; pode ser um comando demorado'],
    [agent({ state: 'no_signal', lastSignalAt: minAgo(47), activity: null }), 'Sem sinal há 47 min. Pode ter terminado sem avisar. Ainda não vi nenhum passo'],
    [agent({ state: 'no_signal', lastSignalAt: minAgo(47), activity: { tool: 'Read', path: 'x/menu.css', at: local(28, 13, 33) } }), 'Último passo: Leu menu.css, há 47 min'],
    [agent({ cards: [card({ waitingFor: { who: 'user', reason: 'escolher o nome', cards: [] } })] }), 'Espera você: escolher o nome'],
    [agent({ cards: [card({ waitingFor: { who: 'card', reason: null, cards: [{ id: 'task-y', title: 'Card Y' }] } })] }), 'Espera o cartão "Card Y"'],
    [agent({ cards: [card({ waitingFor: { who: 'other', reason: 'servidor fora', cards: [] } })] }), 'Bloqueado: servidor fora'],
    [agent({ cards: [] }), 'sem cartão'],
    [agent(), 'Critérios do cartão: 2 de 5 marcados'],
    [agent({ cards: [card({ missing: ['primeiro aberto', 'b', 'c'] })] }), 'Falta primeiro aberto b c'],
    [agent({ cards: [card({ acDone: 5 })] }), 'Pronto para revisão quando @developer terminar'],
    [agent({ origin: 'hub', runId: 'r1' }), 'pelo Hub'],
  ];
  const seen = (a) => text(janela(live({ running: [a] }), a.id.startsWith('agent:') ? a.id : `alfa|${a.id}`));
  for (const [a, sentence] of cases) assert.ok(seen(a).includes(sentence), `${sentence} in: ${seen(a)}`);
  const all = cases.map(([a]) => screen(live({ running: [a] })) + seen(a)).join(' ');
  assert.doesNotMatch(all, /trabalhando (há|por)|tempo de trabalho|horas? de trabalho|\d%|\bagora:/i, 'no work time, no percentage, no "now" for a step that ended');
  assert.doesNotMatch(all, /agentes neste cartão|Nada falta|não informado|\bnº/);
});

test('the last step is a sentence, never the name of a tool', () => {
  const step = (tool, extra) => passoDe({ tool, path: null, note: null, ...extra });
  const cases = [
    ...['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].map((t) => [step(t, { path: 'a/b.ts' }), 'Mexeu em b.ts']),
    [step('Edit'), 'Mexeu num arquivo'],
    [step('Read', { path: 'a/b.ts' }), 'Leu b.ts'],
    [step('Read'), 'Leu um arquivo'],
    [step('Bash'), 'Rodou um comando'],
    [step('PowerShell'), 'Rodou um comando'],
    [step('Bash', { note: 'rodar os testes do Hub' }), 'Rodar os testes do Hub'],
    [step('Grep'), 'Procurou no código'],
    [step('Glob'), 'Procurou no código'],
    [step('WebSearch'), 'Pesquisou na internet'],
    [step('WebFetch'), 'Pesquisou na internet'],
    [step('Task'), 'Chamou outro agente'],
    [step('Agent'), 'Chamou outro agente'],
    [step('mcp__claude_ai_Gmail__search_threads'), 'Usou Gmail'],
    [step('mcp__plugin_context-mode_context-mode__ctx_execute'), 'Usou context-mode'],
    [step('mcp__00000000-1111-4222-8333-444444444444__use_figma'), 'Usou um serviço externo'],
    [step('mcp__'), 'Usou um serviço externo'],
    [step('SendMessage'), 'Usou uma ferramenta'],
    [step('constructor'), 'Usou uma ferramenta'],
    [passoDe(null), 'Ainda não vi nenhum passo'],
  ];
  for (const [got, expected] of cases) assert.equal(got, expected);
  const html = render(live({ running: [agent({ activity: { tool: 'mcp__a_b__c', at: minAgo(1) } })], sessions: [{ id: 'session:1', project: alfa, state: 'working', activity: { tool: 'SendMessage', at: minAgo(1) } }] }));
  assert.doesNotMatch(html, /mcp__|SendMessage/);
});

test('the title is the work: card, then dispatch, then goal, then the last file', () => {
  const inWindow = (extra) => text(janela(live({ running: [agent({ cards: [], ...extra })] }), 'agent:a1'));
  const alone = (extra) => render(live({ running: [agent({ cards: [], ...extra })] }));
  assert.match(render(live({ running: [agent({ title: 'Escrever as regras' })] })), /<h4><button[^>]*>Card X<\/button><\/h4>/);
  assert.match(alone({ title: 'Examinar o lote 1', goal: 'dizer o que está ruim' }), />Examinar o lote 1<\/button>/);
  assert.match(inWindow({ title: 'Examinar o lote 1', goal: 'dizer o que está ruim' }), /Para quê dizer o que está ruim/);
  assert.match(alone({ goal: 'dizer o que está ruim' }), />Dizer o que está ruim<\/button>/);
  assert.doesNotMatch(inWindow({ goal: 'dizer o que está ruim' }), /Para quê/, 'not said twice');
  assert.match(alone(), />Mexendo em a\.js<\/button>/);
  assert.match(alone({ activity: { tool: 'Read', path: 'x/b.js', at: minAgo(1) } }), />Lendo b\.js<\/button>/);
  assert.match(alone({ activity: null }), />Trabalho sem nome<\/button>/);
  assert.match(alone({ title: 'x', titleSure: false }), /provável/);
  assert.doesNotMatch(alone({ title: 'x', titleSure: true }) + alone({ titleSure: null }), /provável/);
});

test('in the window two alike are told apart by the part of each one', () => {
  const html = janela(live({ running: [
    agent({ id: 'agent:a1', title: 'Escrever as regras de família', titleSure: false }),
    agent({ id: 'agent:a2', title: 'Escrever os testes' }),
    agent({ id: 'agent:a3', agent: '@guardian', title: 'Card X' }),
  ] }), 'agent:a1');
  assert.equal(html.match(/class="t-ficha"/g).length, 3);
  assert.match(text(html), /Parte: Escrever as regras de família provável/);
  assert.match(text(html), /Parte: Escrever os testes/);
  assert.equal(html.match(/Parte:/g).length, 2, 'the title of the card is not repeated as a part');
});

test('twins get a number only when there are two, and keep it', () => {
  const one = agent({ id: 'agent:a1', startedAt: minAgo(30) });
  const two = agent({ id: 'agent:a2', startedAt: minAgo(10) });
  const first = lembrar({}, live({ running: [one] }));
  assert.doesNotMatch(screen(live({ running: [one] }), { known: first }), /nº/);
  const both = lembrar(first, live({ running: [two, one, agent({ id: 'agent:b1', project: beta })] }));
  assert.deepEqual(['agent:a1', 'agent:a2', 'agent:b1'].map((id) => [both[id].n, both[id].twin]), [[1, true], [2, true], [1, false]]);
  const kept = lembrar(JSON.parse(JSON.stringify(both)), live({ running: [two], finished: [finished({ id: 'agent:a1', agent: '@developer' })] }));
  const html = screen(live({ running: [two], finished: [finished({ id: 'agent:a1', agent: '@developer' })] }), { known: kept });
  assert.match(html, /@developer nº 2/);
  assert.match(html, /Terminou[\s\S]*Card X/, 'an ended agent keeps the name of its card');
  assert.match(text(janela(live({ finished: [finished({ id: 'agent:a1', agent: '@developer' })] }), 'agent:a1', { known: kept })), /Card X[\s\S]*@developer nº 1/, 'and its number');
  assert.deepEqual(Object.keys(lembrar(kept, live())), [], 'who left the list is forgotten');
  assert.equal(lembrar({ 'agent:a1': 'broken' }, live({ running: [one] }))['agent:a1'].n, 1);
});

test('a project that could not be read keeps what was known about its agents', () => {
  const known = lembrar({}, live({ running: [agent({ id: 'agent:k1', project: beta })] }));
  const after = lembrar(known, live({ running: [], unreadable: [beta] }));
  assert.equal(after['agent:k1'].n, known['agent:k1'].n);
});

test('what waits for the person comes first, and "Tirar daqui" moves it to what ended', () => {
  const asks = finished({ userDecision: 'Guardar por 30 dias?', summary: 'Plano pronto' });
  const waiting = card({ id: 'task-w', title: 'Card W', waitingFor: { who: 'user', reason: 'escolher a cor', cards: [] } });
  const data = live({ running: [agent({ cards: [waiting] })], finished: [asks, finished({ id: 'agent:f2', userDecision: 'Nenhuma.' })] });
  const tasks = [{ id: 'task-w', title: 'Card W', status: 'BLOCKED', blockedReason: 'x', meta: { blockedNeedsUser: true } }, { id: 'task-z', title: 'Card Z', status: 'BLOCKED', blockedReason: 'qual nome?', meta: { blockedNeedsUser: true } }, { id: 'task-o', title: 'Card O', status: 'BLOCKED', blockedReason: 'rede', meta: {} }];
  const html = render(data, { tasks });
  const band = section(html, 't-voce');
  assert.ok(html.indexOf('id="t-voce"') < html.indexOf('id="t-agora"'));
  assert.equal(band.match(/<li /g).length, 3, 'two cards and one question: no card twice, no "nenhuma"');
  assert.match(text(band), /escolher a cor[\s\S]*qual nome\?[\s\S]*Guardar por 30 dias\?/);
  assert.match(section(html, 't-agora'), /data-agent-ref="agent:a1"/, 'who is running never leaves "Rodando"');
  assert.doesNotMatch(section(html, 't-terminou'), /agent:f1/);

  const after = render(data, { tasks, seen: [seenKey(asks)] });
  assert.doesNotMatch(section(after, 't-voce'), /Guardar por 30 dias/);
  assert.match(section(after, 't-terminou'), /agent:f1/);
  const again = { ...data, finished: [{ ...asks, endedAt: minAgo(1) }] };
  assert.match(section(render(again, { seen: [seenKey(asks)] }), 't-voce'), /Guardar por 30 dias/, 'a later end is a new question');
  assert.match(render(data, { activeProject: beta }), /data-action="open-project-task" data-workspace-id="alfa" data-task-id="task-w"/);
});

test('what ended says the result, five at a time, who stopped first', () => {
  const words = { DONE: 'Terminou', DONE_WITH_CONCERNS: 'Terminou com ressalvas', NEEDS_HELP: 'Parou e pediu ajuda', BLOCKED: 'Parou, bloqueado', UNKNOWN: 'Terminou sem dizer o resultado' };
  for (const [status, sentence] of Object.entries(words)) assert.match(text(section(render(live({ finished: [finished({ status, summary: 'Resumo' })] })), 't-terminou')), new RegExp(`${sentence} às 14h00`));
  const many = live({ finished: [...Array.from({ length: 6 }, (_, i) => finished({ id: `agent:f${i}` })), finished({ id: 'agent:stop', status: 'BLOCKED' })] });
  const html = section(render(many), 't-terminou');
  assert.equal(html.match(/data-linha=/g).length, 5);
  assert.match(html, /data-linha="agent:stop"[\s\S]*data-linha="agent:f0"/);
  assert.match(html, /Ver todos os 7/);
  assert.equal(section(render(many, { open: { fim: true } }), 't-terminou').match(/data-linha=/g).length, 7);
  assert.equal(section(render(live()), 't-terminou'), '');
});

test('what ended is a title, the result and the hour; who, how long, the part and the summary are in the window', () => {
  const ended = finished({ id: 'agent:a1', agent: '@developer', title: 'Escrever as regras', summary: 'Regras prontas' });
  const data = live({ finished: [ended] });
  const known = (running) => lembrar(lembrar({}, live({ running: [agent(running)] })), data);
  const row = (running) => text(janela(data, 'agent:a1', { known: known(running) }));
  assert.match(text(section(render(data, { known: known({}) }), 't-terminou')), /Card X Terminou às 14h00$/);
  assert.match(row({ startedAt: minAgo(95) }), /Card X[\s\S]*Resultado @developer Parte: Escrever as regras Terminou Regras prontas Dito pelo agente\. O Hub não conferiu\. terminou às 14h00, levou 1 h 15 min/);
  assert.doesNotMatch(row({ startedAt: minAgo(95), resumedAt: minAgo(30) }), /levou/, 'a pause is not work');
  assert.doesNotMatch(text(janela(data, 'agent:a1')), /levou/, 'the page did not see it start');
  const alike = section(render(live({ finished: [ended, { ...ended, id: 'agent:a2', agent: '@guardian' }, finished({ title: 'Outro' })] })), 't-terminou');
  assert.match(text(alike), /Terminou · @developer[\s\S]*Terminou · @guardian/, 'the same title twice: who did it tells them apart');
  assert.doesNotMatch(alike, /@designer/);
  assert.match(text(section(render(live({ finished: [finished({ title: 'x', cards: [card()] })] })), 't-terminou')), /Card X/, 'the card the server tells');
});

test('each button of the list has a key of its own for the focus', () => {
  const html = render(live({ running: [agent(), agent({ id: 'agent:a2', cards: [] })], finished: [finished({ userDecision: 'Pode?' }), finished({ id: 'agent:f2' })] }));
  const keys = [...html.matchAll(/data-foco="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(keys).size, keys.length, 'the focus comes back to one button only');
});

test('without writing, "Tirar daqui" stays, for it is kept in the browser, and "Parar" says why it is off', () => {
  const data = live({ running: [agent({ id: 'run:r1', origin: 'hub', runId: 'r1' })], finished: [finished({ userDecision: 'Pode gravar?' })] });
  assert.match(render(data), /Tirar daqui/);
  assert.doesNotMatch(render(data), /Parar está desligado/);
  const off = render(data, { writeDisabled: true });
  assert.match(off, /Pode gravar\?[\s\S]*Ver resultado[\s\S]*Tirar daqui/);
  assert.match(janela(data, 'alfa|run:r1', { writeDisabled: true }), /Parar está desligado: o Hub não consegue gravar agora\./);
});

test('the window shows everybody on the card, all that is open, and how to get to the card', () => {
  const missing = ['um', 'dois', 'três'];
  const data = live({ running: [
    agent({ goal: 'dar nome aos trabalhos', title: 'Escrever as regras' }),
    agent({ id: 'agent:a2', agent: '@guardian', state: 'no_signal', lastSignalAt: minAgo(40), cards: [card({ missing })] }),
    agent({ id: 'agent:a3', agent: '@qa-engineer', cards: [card({ id: 'task-other' })] }),
    agent({ id: 'agent:a4', agent: '@devops', project: beta }),
  ].map((a, i) => (i ? a : { ...a, cards: [card({ missing })] })) });
  const html = janela(data, 'agent:a1');
  for (const piece of ['Card X', 'Projeto alfa', '@developer', '@guardian', 'Parte: Escrever as regras', 'Para quê dar nome aos trabalhos', 'Último passo: Mexeu em a.js, há 1 min', 'começou às 14h08, há 12 min', 'Sem sinal há 40 min', 'um dois três', 'Copiar caminho']) assert.ok(text(html).includes(piece), `${piece} in: ${text(html)}`);
  assert.doesNotMatch(html, /@qa-engineer|@devops/, 'another card, or the same code in another project');
  assert.match(html, /data-action="open-task" data-task-id="task-x"/);
  assert.match(html, /data-copy="src\/a\.js"/);
  assert.equal(html.match(/Aberto num terminal/g).length, 1);
  assert.doesNotMatch(html, /stop-run/);
  const away = janela(data, 'agent:a1', { activeProject: beta });
  assert.match(away, /data-action="open-project-task" data-workspace-id="alfa"/);
  assert.match(text(away), /Abrir em alfa troca o projeto aberto/);
});

test('the window is a briefing in a fixed order, and a block without data is not there', () => {
  const criteria = [{ text: 'já pronto', state: 'proven' }, { text: 'só dito', state: 'claimed' }, { text: 'ainda não', state: 'open' }];
  const rich = card({ acDone: 2, acTotal: 3, criteria, missing: ['ainda não'], problem: 'A lista polui' });
  const data = live({
    running: [agent({ cards: [rich], filesWritten: ['src/a.js', 'src/b.js'], filesRead: ['src/b.js', 'src/c.js'] })],
    finished: [finished({ cards: [rich], summary: 'Desenho pronto', filesFound: ['src/b.js', 'docs/d.md'], filesMissing: ['docs/e.md'] })],
  });
  const html = janela(data, 'agent:a1');
  const order = ['>Para quê<', '>Agora<', '>Feito e falta<', '>Resultado<', '<summary', 'Abrir o cartão'].map((s) => html.indexOf(s));
  assert.ok(order.every((n, i) => n > (order[i - 1] ?? -1)), String(order));
  assert.match(text(html), /Para quê A lista polui Agora[\s\S]*Falta ainda não Feito já pronto só dito \(sem prova escrita\) Resultado[\s\S]*Desenho pronto/);
  assert.match(text(html), /Arquivos \(5\) Mudou src\/a\.js Copiar caminho src\/b\.js Copiar caminho Entregou docs\/d\.md Copiar caminho Citou, mas não encontrei docs\/e\.md Copiar caminho Só leu src\/c\.js/, 'each path once');
  assert.match(html, /<details class="[^"]*" data-grupo="arquivos">/, 'folded');

  const bare = janela(live({ running: [agent({ activity: null, cards: [] })] }), 'agent:a1');
  assert.doesNotMatch(bare, /Para quê|Feito e falta|Resultado|Arquivos|t-fazer/);
  assert.match(bare, />Agora</);
});

test('only reading is a warning for who builds, not for who reviews', () => {
  const reading = (extra) => agent({ role: 'builds', readOnlySince: minAgo(25), ...extra });
  assert.match(screen(live({ running: [reading()] })), /Só lendo há 25 min/);
  assert.match(text(janela(live({ running: [reading()] }), 'agent:a1')), /Só lendo há 25 min, sem mudar nada/);
  for (const extra of [{ role: 'reviews' }, { readOnlySince: minAgo(3) }, { readOnlySince: null }]) assert.doesNotMatch(render(live({ running: [reading(extra)] })), /Só lendo/);
});

test('the window tells the steps before, who changed the same file, and what the hub checked', () => {
  const steps = [{ tool: 'Edit', path: 'src/a.js' }, { tool: 'Edit', path: 'src/a.js' }, { tool: 'Read', path: 'src/b.js' }, { tool: 'Grep' }, { tool: 'Bash' }, { tool: 'WebFetch' }];
  const now = text(janela(live({ running: [agent({ steps, sameFiles: [{ id: 'agent:a2', agent: '@developer', number: 2, files: ['src/a.js'] }] })] }), 'agent:a1'));
  assert.match(now, /Antes: Leu b\.js; Procurou no código; Rodou um comando /);
  assert.match(now, /Mudou o mesmo arquivo que @developer nº 2: a\.js/);
  const end = (extra) => text(janela(live({ finished: [finished({ startedAt: minAgo(50), number: 2, ...extra })] }), 'agent:f1'));
  assert.match(end({ filesHidden: 2 }), /Escondi o nome de 2: parece ter dado privado\./);
  assert.doesNotMatch(end({ filesHidden: 0 }) + end({}), /Escondi/);
  assert.match(end({ confirmed: true, needs: ['@qa-engineer'], filesOutside: 3 }), /@designer nº 2[\s\S]*Pediu ajuda de: @qa-engineer Dito pelo agente\. O Hub viu mudança nos arquivos que ele citou\. Citou 3 fora do projeto\. terminou às 14h00, levou 30 min/);
  assert.match(end({ confirmed: false }), /não viu mudança/);
  assert.match(end({}), /O Hub não conferiu\./);
});

test('the window has every card its line counts: those of the asked agent first, each once', () => {
  const other = card({ id: 'task-y', title: 'Card Y', missing: ['falta em Y'] });
  const data = live({ running: [agent(), agent({ id: 'agent:a2', agent: '@guardian', cards: [card(), other] })] });
  assert.match(screen(data), /mais 1 cartão/);
  const html = janela(data, 'agent:a1');
  assert.match(text(html), /Card X[\s\S]*Feito e falta Card X[\s\S]*Card Y[\s\S]*falta em Y/);
  assert.deepEqual([...html.matchAll(/data-task-id="([^"]+)"/g)].map((m) => m[1]), ['task-x', 'task-y']);
});

test('a partner with a part of its own also tells what it is for', () => {
  const evil = '<img src=x>';
  const seen = (goal) => janela(live({ running: [agent({ goal: 'dar nome' }), agent({ id: 'agent:a2', agent: '@guardian', title: 'Escrever os testes', goal })] }), 'agent:a1');
  assert.match(text(seen('provar os nomes')), /@guardian Parte: Escrever os testes Para quê: provar os nomes/);
  assert.equal(text(seen('dar nome')).match(/dar nome/g).length, 1, 'the same aim is not said twice');
  assert.match(seen(evil), /Para quê:<\/strong> &lt;img src=x&gt;/);
});

test('the window stays when the agent ends, and says so when it is gone', () => {
  const known = lembrar({}, live({ running: [agent(), agent({ id: 'agent:a2', agent: '@guardian' })] }));
  const ended = finished({ id: 'agent:a1', agent: '@developer', status: 'DONE', summary: 'Feito', userDecision: 'Pode gravar?' });
  const html = text(janela(live({ running: [agent({ id: 'agent:a2', agent: '@guardian' })], finished: [ended] }), 'agent:a1', { known }));
  for (const piece of ['Card X', '@developer', 'terminou às 14h00', 'Terminou Feito', 'Dito pelo agente', 'Pergunta para você Pode gravar?', '@guardian', '2 de 5 marcados']) assert.ok(html.includes(piece), `${piece} in: ${html}`);
  assert.match(janela(live(), 'agent:a1'), /não está mais na lista/);
  assert.match(janela(null, 'agent:a1'), /Vendo quem está trabalhando/);
  assert.match(janela(null, 'agent:a1', { error: new Error('x') }), /Não consegui ver/);
});

test('the address of a window survives the trip and never throws', () => {
  for (const ref of ['agent:a1', 'alfa|claim:task-x', 'a&b#c']) assert.equal(agentInAddress(agentAddress(ref)), ref);
  for (const bad of ['', '#', '#agente=', '#agente=%E0%A4%A', '#outro']) assert.equal(agentInAddress(bad), null);
  const claims = live({ running: [agent({ id: 'claim:task-x', project: alfa }), agent({ id: 'claim:task-x', project: beta, agent: '@designer' })] });
  assert.match(janela(claims, 'beta|claim:task-x'), /Projeto beta/, 'the same code in two projects opens the right one');
});

test('an older hub, without the new fields, does not break the screen', () => {
  const old = agent();
  delete old.cards[0].missing;
  const bare = { id: 'agent:a9', project: alfa, agent: '@developer', origin: 'terminal', startedAt: minAgo(3), state: 'working' };
  const data = { running: [old, bare] };
  const html = render(data, { known: lembrar({}, data) }) + janela(data, 'agent:a1') + janela(data, 'agent:a9');
  assert.doesNotMatch(html, /undefined|null|NaN/);
  assert.match(html, /Card X/);
});

test('nobody is only said when tracking works and the answer is fresh', () => {
  assert.match(screen(live()), /Ninguém trabalhando agora\./);
  const troubled = [
    ...['passive', 'stopped', 'off', 'board_problem'].map((h) => live({ tracking: [tracking(h)] })),
    live({ unreadable: [beta] }),
  ];
  for (const data of troubled) {
    assert.doesNotMatch(screen(data), /Ninguém/);
    assert.match(screen(data), /Nenhum agente visto\. O acompanhamento está com problema, então pode haver alguém trabalhando\./);
  }
  const old = live();
  delete old.tracking;
  assert.doesNotMatch(screen(old), /Ninguém/, 'an older server says nothing about tracking: that is not ok');
  assert.match(screen(old), /não informou/);
  assert.doesNotMatch(screen(live(), { error: new Error('x') }), /Ninguém/);
  assert.doesNotMatch(screen(live({ sessions: [{ id: 'session:1', project: alfa, state: 'working', resumedAt: null, activity: { tool: 'Read', path: null, at: minAgo(1) } }] })), /Ninguém/);
});

test('a failed request keeps the list and says how old it is; before any answer nobody is claimed', () => {
  const html = screen(live({ running: [agent()] }), { error: new Error('offline') });
  assert.match(html, /Atualizado às 14h20\. Não consegui atualizar agora\./);
  assert.match(html, /@developer/);
  assert.doesNotMatch(screen(null), /Ninguém|Nenhum/);
  assert.match(screen(null, { error: new Error('offline') }), /Não consegui ver quem está trabalhando/);
});

test('an agent without signal is apart: not in the count, not in "Rodando agora"', () => {
  const data = live({ running: [agent(), agent({ id: 'agent:a2', project: beta, agent: '@designer' }), agent({ id: 'agent:a3', agent: '@debugger', state: 'no_signal', lastSignalAt: minAgo(47), cards: [card({ id: 'task-s', title: 'Card S' })] })] });
  assert.equal(runningCount(data), 2);
  assert.equal(runningCount(null), null);
  const html = render(data);
  assert.match(text(html), /2 agentes em 2 projetos, 1 sem sinal\./);
  const [now, silent] = [html.slice(html.indexOf('id="t-agora"'), html.indexOf('id="t-sem-sinal"')), html.slice(html.indexOf('id="t-sem-sinal"'))];
  assert.match(now, /@developer[\s\S]*@designer/);
  assert.doesNotMatch(now, /@debugger/);
  assert.match(silent, /@debugger/);
  assert.match(text(silent), /há 30 min ou mais/, 'the limit comes from the server');
  assert.match(screen(live({ running: [agent()] })), /1 agente em 1 projeto\./);
});

test('projects are headed whenever there is more than one', () => {
  const solo = (id, project) => agent({ id, project, cards: [] });
  assert.doesNotMatch(render(live({ running: [solo('agent:a1', alfa), solo('agent:a2', alfa)] })), /t-grupo/);
  const html = render(live({ running: [solo('agent:a1', alfa), agent({ id: 'agent:a2' }), solo('agent:a3', beta)] }));
  assert.equal(html.match(/class="t-grupo"/g).length, 2);
  assert.ok(html.indexOf('data-linha="agent:a2"') < html.indexOf('data-linha="agent:a1"'), 'who has no card comes last in its project');
});

test('stop exists only for a run of this hub in the open project', () => {
  const run = agent({ id: 'run:r1', origin: 'hub', runId: 'r1' });
  const seen = (a, opts) => janela(live({ running: [a] }), a.id.startsWith('agent:') ? a.id : `alfa|${a.id}`, opts);
  const mine = seen(run);
  assert.match(mine, /data-action="stop-run" data-run-id="r1"/);
  assert.match(mine, /data-action="focus-run" data-run-id="r1"/);
  assert.doesNotMatch(mine, /disabled/);
  assert.match(seen(run, { writeDisabled: true }), /data-write-control="true" disabled/);

  assert.doesNotMatch(seen(agent()), /stop-run|focus-run/);
  assert.doesNotMatch(render(live({ running: [run, agent()] })), /stop-run|focus-run|terminal/i, 'only in the window');

  const window = janela(live({ running: [run] }), 'alfa|run:r1', { activeProject: beta });
  assert.doesNotMatch(window, /stop-run|focus-run/);
  assert.match(text(window), /Abra o projeto alfa para ver o registro ou parar/);
});

test('sessions are shown apart, with their state', () => {
  const session = (extra) => ({ id: 'session:1', project: alfa, state: 'working', resumedAt: null, activity: { tool: 'Bash', path: null, at: minAgo(3) }, ...extra });
  assert.match(screen(live({ sessions: [session()] })), /Sessões abertas Sessão aberta em alfa Última ação há 3 min: Rodou um comando/);
  const three = screen(live({ sessions: [session(), session({ id: 'session:2', project: beta }), session({ id: 'session:3' })] }));
  assert.match(three, /Sessão aberta em alfa[\s\S]*Sessão aberta em beta[\s\S]*Outra sessão aberta em alfa/);
  assert.equal(three.match(/Outra sessão/g).length, 1);
  assert.match(screen(live({ sessions: [session({ resumedAt: minAgo(8) })] })), /voltou há 8 min/);
  assert.match(screen(live({ sessions: [session({ state: 'no_signal', activity: { tool: 'Bash', path: null, at: minAgo(40) } })] })), /há 40 min: Rodou um comando · sem sinal/);
});

test('text from outside stays text', () => {
  const evil = '<img src=x onerror=alert(1)>"\'';
  const project = { id: evil, name: evil };
  const data = live({
    running: [
      agent({ id: evil, title: evil, goal: evil, titleSure: false, agent: evil, project, activity: { tool: 'Bash', note: evil, path: evil, at: minAgo(1) }, role: 'builds', readOnlySince: minAgo(30), steps: [{ tool: 'Edit', path: 'a' }, { tool: 'Bash', note: evil }], sameFiles: [{ id: 'x', agent: evil, number: 2, files: [evil] }], filesWritten: [evil], filesRead: [`${evil} 2`], cards: [card({ id: evil, title: evil, problem: evil, criteria: [{ text: evil, state: 'proven' }], missing: [evil], waitingFor: { who: 'user', reason: evil } })] }),
      agent({ id: 'agent:solo', project, title: evil, goal: `${evil} 2`, cards: [], activity: { tool: 'Edit', path: evil, at: minAgo(1) } }),
      agent({ origin: 'hub', runId: evil, cards: [card({ title: evil, waitingFor: { who: 'card', cards: [{ id: 'y', title: evil }] } })] }),
    ],
    sessions: [{ id: evil, project, state: 'working', activity: { tool: evil, path: evil, at: evil } }],
    finished: [finished({ id: evil, project, agent: evil, title: evil, goal: evil, summary: evil, userDecision: evil, needs: [evil], filesFound: [evil], filesMissing: [evil] }), finished({ id: 'agent:f2', title: evil, summary: evil, status: evil })],
    unreadable: [project],
    tracking: [tracking('passive', evil, project), tracking('nova', null, project)],
  });
  const refs = [`${evil}|${evil}`, 'agent:solo', 'agent:a1', 'agent:f2'];
  const known = lembrar({}, data);
  const html = render(data, { known }) + render({ ...data, running: [] }, { known }) + refs.map((ref) => janela(data, ref, { known })).join('') + janela({ ...data, running: [] }, refs[0], { known }) + trackingWarning(live({ tracking: [tracking('off', null, project)] }), { now: NOW });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;/);
});

test('the warning says what is wrong and where', () => {
  assert.equal(warning([tracking('passive', local(26, 9, 0))]), 'Outro Hub acompanha alfa desde 26/12, 9h00. Avisos de agentes que chegam aqui ficam na fila até ele fechar. Feche um dos dois. Ver detalhes');
  assert.equal(warning([tracking('stopped', local(28, 14, 10))], { stopped: confirmed }), 'O acompanhamento de alfa parou às 14h10. O que os agentes fizeram depois pode não aparecer. O Hub continua tentando; se não voltar, reinicie. Ver detalhes');
  assert.equal(warning([tracking('off')]), 'O acompanhamento de alfa está desligado neste Hub. Ver detalhes');
  assert.equal(warning([tracking('board_problem', null, beta)]), 'O quadro de beta não pôde ser lido. Ver detalhes');
  assert.equal(warning([tracking('board_problem')]), '', 'the open project has its own banner');
  assert.equal(warning([tracking('off'), tracking('passive', null, beta)]), 'O acompanhamento está com problema em alfa e beta. Ver detalhes');
  for (const quiet of ['ok', 'starting', 'unavailable', 'not_watched']) assert.equal(warning([tracking(quiet)]), '', quiet);
  assert.equal(trackingWarning(null), '');
  assert.equal(trackingWarning({ running: [] }), '');
});

test('stopped is believed only after two answers in a row, 15 s apart', () => {
  const stopped = live({ tracking: [tracking('stopped', minAgo(10))] });
  const shown = (watch) => trackingWarning(stopped, { now: NOW, stopped: watch }) !== '';
  const first = watchStopped(null, stopped, NOW);
  assert.equal(shown(first), false);
  const early = watchStopped(first, stopped, NOW + 5_000);
  assert.equal(shown(early), false);
  const second = watchStopped(early, stopped, NOW + 15_000);
  assert.equal(shown(second), true);
  assert.equal(shown(watchStopped(second, stopped, NOW + 3_600_000)), true, 'once believed it stays until it ends');
  assert.equal(shown(watchStopped(first, stopped, NOW + 3_600_000)), false, 'the computer slept in between');
  assert.equal(shown(watchStopped(watchStopped(second, live(), NOW + 20_000), stopped, NOW + 40_000)), false, 'it came back and stopped again');
});

test('inside the screen every project that is not ok is listed', () => {
  const html = screen(live({ unreadable: [beta], tracking: [tracking('ok'), tracking('not_watched', null, { id: 'gama', name: 'gama' }), tracking('starting', null, { id: 'delta', name: 'delta' })] }));
  assert.match(html, /gama não está sendo acompanhado por este Hub/);
  assert.match(html, /acompanhamento de delta está começando/);
  assert.match(html, /Não deu para ler: beta/);
  assert.doesNotMatch(screen(live()), /Acompanhamento/);
});

test('every specialist of the team has its own mark; an unknown one gets the plain mark', () => {
  const team = readdirSync(join(root, '.claude', 'agents')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual([...AGENTES_COM_MARCA].sort(), team);
  assert.equal(new Set([...team.map(marca), marca('outro')]).size, team.length + 1);
  assert.equal(marca('@developer'), marca('developer'));
  assert.equal(marca('constructor'), marca(null));
  assert.doesNotMatch(marca('developer'), /["'()<>]/, 'safe inside a style attribute');
});

test('fonts come from the hub, with their licences', () => {
  const css = readFileSync(join(web, 'trama', 'base.css'), 'utf8');
  const urls = [...css.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]);
  assert.equal(urls.length, 3);
  for (const u of urls) {
    assert.ok(existsSync(join(web, 'trama', u)), u);
    assert.match(readFileSync(join(web, 'trama', u.replace('.woff2', '-OFL.txt')), 'utf8'), /SIL Open Font License/);
  }
  assert.doesNotMatch(css + readFileSync(join(web, 'index.html'), 'utf8'), /(?:href|src|url|import)[=(\s]*["']?https?:/i);
});
