// "Execuções" and the tracking warning: what GET /api/live says, read as sentences, with a fixed clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderRodando, runningCount, trackingWarning, watchStopped } from '../web/trama/rodando.js';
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
const render = (data, opts) => renderRodando(data, { now: NOW, activeProjectId: 'alfa', loadedAt: NOW, ...opts });
const screen = (data, opts) => text(render(data, opts));
const tracking = (health, since = null, project = alfa) => ({ project, health, since });
const warning = (items, opts) => text(trackingWarning(live({ tracking: items }), { now: NOW, activeProjectId: 'alfa', ...opts }));
const confirmed = { at: NOW, byId: { alfa: { since: NOW - 20_000, confirmed: true } } };

test('each state of an agent has its sentence', () => {
  const cases = [
    [agent(), 'Trabalhando. Começou há 12 min.'],
    [agent({ startedAt: local(28, 9, 2), resumedAt: minAgo(8) }), 'Trabalhando. Voltou há 8 min. Começou às 9h02.'],
    [agent({ startedAt: local(26, 9, 2), resumedAt: minAgo(8) }), 'Voltou há 8 min. Começou em 26/12, às 9h02.'],
    [agent({ startedAt: minAgo(5), lastSignalAt: minAgo(5), activity: null }), 'Começou há 5 min, ainda sem outro sinal.'],
    [agent({ startedAt: minAgo(-1) }), 'Começou há menos de 1 min.'],
    [agent({ startedAt: minAgo(125) }), 'Começou há 2 h 5 min.'],
    [agent({ state: 'no_signal', lastSignalAt: minAgo(47), resumedAt: minAgo(60) }), 'Sem sinal há 47 min'],
    [agent({ cards: [card({ waitingFor: { who: 'user', reason: 'escolher o nome', cards: [] } })] }), 'Espera você: escolher o nome'],
    [agent({ cards: [card({ waitingFor: { who: 'card', reason: null, cards: [{ id: 'task-y', title: 'Card Y' }] } })] }), 'Espera o card "Card Y"'],
    [agent({ cards: [] }), 'Sem card'],
    [agent(), '2 de 5 critérios marcados'],
    [agent(), 'Última ferramenta: Edit src/a.js'],
    [agent(), 'Terminal'],
    [agent({ origin: 'hub', runId: 'r1' }), 'Pelo Hub'],
  ];
  for (const [a, sentence] of cases) assert.ok(screen(live({ running: [a] })).includes(sentence), `${sentence} in: ${screen(live({ running: [a] }))}`);

  const same = minAgo(8);
  assert.doesNotMatch(screen(live({ running: [agent({ startedAt: same, resumedAt: same })] })), /Começou/, 'the start was replaced by the return');
  assert.match(render(live({ running: [cases[7][0]] })), /class="t-voce">Espera você/);
  const all = cases.map(([a]) => screen(live({ running: [a] }))).join(' ');
  assert.doesNotMatch(all, /trabalhando (há|por)|tempo de trabalho|horas? de trabalho/i, 'the interval is not work time');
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
  const data = live({ running: [agent(), agent({ id: 'agent:a2', project: beta, agent: '@designer' }), agent({ id: 'agent:a3', agent: '@debugger', state: 'no_signal', lastSignalAt: minAgo(47) })] });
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

test('more than five agents are grouped by project', () => {
  const many = (n) => live({ running: Array.from({ length: n }, (_, i) => agent({ id: `agent:a${i}`, project: i % 2 ? alfa : beta })) });
  assert.doesNotMatch(render(many(5)), /t-grupo/);
  assert.equal(render(many(6)).match(/class="t-grupo"/g).length, 2);
  assert.equal(render(many(6)).match(/data-linha=/g).length, 6);
});

test('stop exists only for a run of this hub in the open project', () => {
  const run = agent({ id: 'run:r1', origin: 'hub', runId: 'r1' });
  const mine = render(live({ running: [run] }));
  assert.match(mine, /data-action="stop-run" data-run-id="r1"/);
  assert.match(mine, /data-action="focus-run" data-run-id="r1"/);
  assert.match(mine, /data-action="open-task" data-task-id="task-x"/);
  assert.doesNotMatch(mine, /disabled/);
  assert.match(render(live({ running: [run] }), { writeDisabled: true }), /data-write-control="true" disabled/);

  const terminal = render(live({ running: [agent()] }));
  assert.doesNotMatch(terminal, /stop-run|focus-run/);
  assert.match(terminal, /Aberto num terminal: o Hub não consegue parar/);

  const other = render(live({ running: [run] }), { activeProjectId: 'gama' });
  assert.doesNotMatch(other, /stop-run|focus-run|open-task/);
  assert.match(text(other), /Abra o projeto alfa para parar/);
});

test('sessions are shown apart, with their state', () => {
  const session = (extra) => ({ id: 'session:1', project: alfa, state: 'working', resumedAt: null, activity: { tool: 'Bash', path: null, at: minAgo(3) }, ...extra });
  assert.match(screen(live({ sessions: [session()] })), /Sessões abertas Sessão alfa Trabalhando\. Último sinal há 3 min\. Última ferramenta: Bash/);
  assert.match(screen(live({ sessions: [session({ resumedAt: minAgo(8) })] })), /Voltou há 8 min\./);
  assert.match(screen(live({ sessions: [session({ state: 'no_signal', activity: { tool: 'Bash', path: null, at: minAgo(40) } })] })), /Sem sinal há 40 min/);
});

test('text from outside stays text', () => {
  const evil = '<img src=x onerror=alert(1)>"\'';
  const project = { id: evil, name: evil };
  const html = render(live({
    running: [
      agent({ id: evil, agent: evil, project, activity: { tool: evil, path: evil }, cards: [card({ id: evil, title: evil, waitingFor: { who: 'user', reason: evil } })] }),
      agent({ origin: 'hub', runId: evil, cards: [card({ title: evil, waitingFor: { who: 'card', cards: [{ id: 'y', title: evil }] } })] }),
    ],
    sessions: [{ id: evil, project, state: 'working', activity: { tool: evil, path: evil, at: evil } }],
    unreadable: [project],
    tracking: [tracking('passive', evil, project), tracking('nova', null, project)],
  })) + trackingWarning(live({ tracking: [tracking('off', null, project)] }), { now: NOW });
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
