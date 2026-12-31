/**
 * Trama: the cards of the board, simple and main, and the window with the subtasks of a main one.
 * A card says its title, who does it and ONE line of situation, with one button at most. Everything else is in its details.
 * Pure functions over GET /api/state, /api/board and /api/live. The server says the facts; the sentences are here.
 */

import {
  boardFamilies, engineBlockReason, escapeHtml, formatDayShort, icon, isBlockedStatus, isGap, isOverdue, isTerminalStatus, isWaitingUser, liveAgents, needFromUser, savedText, writeBlock,
} from '../components.js';
import { marca } from './marcas.js';
import { ago, isWorking, list, passoDe, plural, quandoPasso } from './trabalho.js';

const SAVED = ['COMMITTED', 'SHIPPED'];
const MAX_PIECES = 24; // with more criteria than this, no piece could be seen
const SEPARATE_PIECES = 12; // with more subtasks than this, the band shows one piece per situation

/** The main card as the board must read it: the status comes from the subtasks, not from its file. */
function principal(task, family) {
  return { ...task, status: family.status, blockedReason: family.blockedReason, meta: { ...task.meta, boardLane: family.status === 'PLANNING' ? family.lane : task.meta?.boardLane } };
}

/** Every card, with the computed status in the main ones. Filters read this list. */
export function withFamilyStatus(tasks, families) {
  return families ? tasks.map((t) => (families[t.id] ? principal(t, families[t.id]) : t)) : tasks;
}

/**
 * Swaps the subtasks for their main card, which comes once, with `family` and, when only subtasks matched the filter, `hits`.
 * A subtask whose main card is not on the board (archived, or gone) stays as a card of its own: nothing may vanish.
 */
export function groupBoard(tasks, matched, families) {
  if (!families) return matched;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const mainOf = new Map();
  for (const [id, family] of Object.entries(families)) {
    if (!byId.has(id) || byId.get(id).meta?.archived) continue;
    for (const child of list(family.children)) mainOf.set(child.id, id);
  }
  const own = new Set(matched.map((t) => t.id));
  const shown = new Map();
  for (const task of matched) {
    const id = mainOf.get(task.id) ?? task.id;
    if (!shown.has(id)) shown.set(id, families[id] && byId.has(id) ? { ...principal(byId.get(id), families[id]), family: families[id], hits: [] } : task);
    if (id !== task.id && !own.has(id)) shown.get(id).hits.push({ id: task.id, title: task.title });
  }
  return [...shown.values()];
}

/** The main card of a subtask, or null. */
export function mainOfTask(taskId, tasks, families) {
  const id = Object.keys(families || {}).find((key) => list(families[key].children).some((c) => c.id === taskId));
  return (id && tasks.find((t) => t.id === id && !t.meta?.archived)) || null;
}

const savedOf = (f) => (f.total ? `${f.done} de ${f.total} ${f.total === 1 ? 'subtarefa gravada' : 'subtarefas gravadas'}` : 'Nenhuma subtarefa na conta');

const FILL = [['full', 't-feito'], ['half', 't-meio'], ['empty', '']];
function faixa(f) {
  const counted = list(f.children).filter((c) => c.counted);
  const pieces = FILL.flatMap(([fill, cls]) => {
    const n = counted.filter((c) => c.fill === fill).length;
    if (!n) return [];
    return counted.length > SEPARATE_PIECES ? [`<i class="${cls}" style="flex:${n}"></i>`] : Array(n).fill(`<i class="${cls}"></i>`);
  });
  return `<div class="t-pano" role="img" aria-label="${savedOf(f)}">${pieces.join('') || '<i></i>'}</div>`;
}

const marcaDe = (agent) => `<span class="t-mk" style="--m:url('${marca(agent)}')" role="img" aria-label="${escapeHtml(agent)}" title="${escapeHtml(agent)}"></span>`;

/* ---- What a card says ---- */

/** The first card this one waits for. An unknown dependency never blocks. */
const esperaPor = (task, tasks, families) =>
  list(task.meta?.dependsOn).map((id) => tasks.find((t) => t.id === id)).find((t) => t && !SAVED.includes(families?.[t.id]?.status ?? t.status));

/** What keeps a card from starting, in words; '' when nothing does. */
export function faltaParaComecar(task, tasks, families) {
  const wait = esperaPor(task, tasks, families);
  if (wait) return `Espera ${wait.title}`;
  if (isGap(task.problem)) return 'Falta detalhar: o problema';
  if (!list(task.acceptanceCriteria).length) return 'Falta detalhar: o que prova que terminou';
  return task.filesPending ? 'Falta detalhar: os arquivos em que mexe' : '';
}

const provado = (ac) => Boolean(ac.done && String(ac.evidence || '').trim());

/** One piece for each criterion. Marked without an evidence is only what somebody said, and does not count. */
function provas(task) {
  const acs = list(task.acceptanceCriteria);
  if (!acs.length) return '';
  const proven = acs.filter(provado).length;
  const said = acs.filter((a) => a.done).length - proven;
  const pieces = [[proven, 't-feito'], [said, 't-dito'], [acs.length - proven - said, '']]
    .flatMap(([n, cls]) => (acs.length > MAX_PIECES ? (n ? [`<i class="${cls}" style="flex:${n}"></i>`] : []) : Array(n).fill(`<i class="${cls}"></i>`)));
  return `<div class="t-provas"><div class="t-pano" aria-hidden="true">${pieces.join('')}</div><span>${proven} de ${plural(acs.length, 'provado', 'provados')}${said ? `, ${said} só ${said === 1 ? 'dito' : 'ditos'}` : ''}</span></div>`;
}

/** The agents on these cards now, the one with the newest step first. A reservation from a terminal is not somebody working. */
function vivosEm(ids, state, ui) {
  if (!ui.live?.data || ui.live.error) return [];
  const when = (a) => String(a.activity?.at || a.startedAt);
  return list(ui.live.data.running)
    .filter((a) => a.project?.id === state.workspace?.id && !String(a.id).startsWith('claim:') && list(a.cards).some((c) => ids.has(c.id)))
    .sort((a, b) => when(b).localeCompare(when(a)));
}

/** Who is on a card: what /api/live tells, and whoever only /api/state knows. */
function presentes(task, state, ui) {
  if (SAVED.includes(task.status) || isTerminalStatus(task.status)) return [];
  const seen = vivosEm(new Set([task.id]), state, ui);
  return [...seen, ...liveAgents(task, state).filter((a) => !seen.some((s) => s.agent === a.agent)).map((a) => ({ ...a, state: 'working' }))];
}

/** "Mexeu em a.js, há 2 min"; never only for how long. Plain text. */
function ultimoPasso(a, now, run) {
  const when = quandoPasso(a, now);
  if (when) return `${passoDe(a.activity)}, ${when}`;
  const since = `começou ${ago(a.resumedAt || a.startedAt, now)}`;
  return run?.step && run.agent === a.agent ? `${run.step}, ${since}` : `Começou ${ago(a.resumedAt || a.startedAt, now)}, sem passo visto`;
}
const comNome = (a, step) => (a.activity?.note ? `${a.agent}: ${step}` : `${a.agent} ${/^\p{Lu}\p{Ll}/u.test(step) ? step[0].toLowerCase() + step.slice(1) : step}`); // a note is a sentence of the agent
const eOutros = (n) => (n < 1 ? '' : n === 1 ? ', e outro agente' : `, e outros ${n}`);

const runOf = (task, state) => list(state.activeRuns).find((r) => r.taskId === task.id && r.status === 'running') || task.activeRun || null;

/** The one line of a simple card, as { label, text, urgent }. The gravest wins: waits for the user, failed, blocked, no signal, then the column. Plain text. */
function situacaoDoCartao(task, state, ui, now) {
  const say = (text, label = '', urgent = false) => ({ text, label, urgent });
  const titleOf = (id) => list(state.tasks).find((t) => t.id === id)?.title || id;
  if (isTerminalStatus(task.status)) return say(task.supersededBy ? `Substituído por ${titleOf(task.supersededBy)}` : 'Cancelado');
  if (SAVED.includes(task.status)) {
    const [when, name] = [savedText(task), task.status === 'SHIPPED' ? 'Publicado' : 'Gravado'];
    return say(when.startsWith(name) ? when : [name, when].filter(Boolean).join(' · '));
  }

  const blocked = isBlockedStatus(task.status);
  if (isWaitingUser(task)) return say((blocked && task.blockedReason) || needFromUser(task) || 'falta a sua resposta', 'Espera você', true);
  const here = presentes(task, state, ui);
  const working = here.filter(isWorking);
  if (task.valid === false) {
    const why = list(state.keeper).find((k) => k.taskId === task.id)?.missing || list(task.validationErrors)[0] || 'não foi possível ler';
    return say(`${why}${task.filePath ? ` (${task.filePath})` : ''}`, 'Arquivo com erro', true);
  }
  if (task.meta?.lastRun?.status === 'failed' && !working.length) return say(task.meta.lastRun.error || 'motivo não informado', 'A última execução falhou', true);
  if (blocked) return say(task.blockedReason || 'motivo não informado', 'Bloqueado');
  const silent = here.find((a) => !isWorking(a));
  if (silent) return say(`${silent.agent}, ${ago(silent.lastSignalAt, now)}`, 'Sem sinal', true);
  if (working.length) {
    const step = ultimoPasso(working[0], now, runOf(task, state));
    return say(`${working.length === 1 && working[0].agent === task.meta?.assignee ? step : comNome(working[0], step)}${eOutros(working.length - 1)}`);
  }
  const held = reserva(task, now);
  return say([situacaoDaColuna(task, state, ui), held].filter(Boolean).join('. '));
}

const reserva = (task, now) => (task.lock ? `Reservado por ${task.lock.agent} ${ago(task.lock.acquiredAt, now)}` : '');
const atraso = (task) => (isOverdue(task) ? `Atrasado: era para ${task.meta.schedule.day.split('-').reverse().slice(0, 2).join('/')}` : '');

/** What the card leaves out, or says only when nothing graver is there. The details of the card always say it. */
export function renderFatos(task, state, now = Date.now()) {
  if (SAVED.includes(task.status) || isTerminalStatus(task.status)) return '';
  const facts = [atraso(task), task.tracking?.stale && `Parado ${ago(task.tracking.lastActivityAt, now)}`, reserva(task, now)].filter(Boolean);
  const run = runOf(task, state);
  if (!facts.length && !run) return '';
  return `<div class="section-block">${facts.map((f) => `<div class="field-hint">${escapeHtml(f)}</div>`).join('')}${run ? `<div><button type="button" class="btn btn-secondary btn-sm" data-action="focus-run" data-run-id="${escapeHtml(run.runId)}">Ver registro</button></div>` : ''}</div>`;
}

/** The last answer about who works failed, or left this project out: nobody seen is not the same as nobody there. */
const semLeitura = (state, ui) => Boolean(ui.live?.error) || list(ui.live?.data?.unreadable).some((p) => p.id === state.workspace?.id);
const ninguem = (state, ui) => (semLeitura(state, ui) ? 'Não deu para ver se alguém trabalha agora' : 'Ninguém trabalhando');

function situacaoDaColuna(task, state, ui) {
  const day = task.meta?.schedule?.day;
  if (task.status === 'IN_PROGRESS') return ninguem(state, ui);
  if (task.status === 'READY_TO_COMMIT') return 'Falta gravar';
  if (task.status === 'IN_REVIEW') {
    const acs = list(task.acceptanceCriteria);
    const open = acs.find((a) => !provado(a));
    if (open) return `Falta provar: ${open.text}`;
    return acs.length ? 'Todos os critérios provados' : 'Falta detalhar: o que prova que terminou';
  }
  const missing = faltaParaComecar(task, list(state.tasks), state.families);
  if (missing) return missing;
  if (day) return atraso(task) || `Marcado para ${formatDayShort(day)}`;
  return PODE;
}
const PODE = 'Pode começar';

/** The first sentence of the problem, where the user chooses and approves. */
function objetivo(task) {
  if (!['PLANNING', 'IN_REVIEW'].includes(task.status) || isGap(task.problem)) return '';
  const text = String(task.problem).replace(/\s+/g, ' ').trim();
  return `<p class="t-obj">${escapeHtml(text.match(/^.*?[.!?](?=\s|$)/)?.[0] || text)}</p>`;
}

const linha = ({ label, text, urgent }) => `<p class="t-linha${urgent ? ' t-urge' : ''}">${label ? `<b>${label}:</b> ` : ''}${escapeHtml(text)}</p>`;

const engineOf = (task, state) => task.meta?.aiEngine || state.config?.defaultEngine || 'mock';
/** The simulator changes nothing, so it starts at once; a real AI is asked for first. */
export const acaoDeComecar = (task, state) => (engineOf(task, state) === 'mock' ? 'run-task-now' : 'ask-run');

/** One button at most, and only one whose action exists. */
function botaoDoCartao(task, state, ui, line) {
  const off = writeBlock(state, ui) ? ' disabled' : '';
  const button = (action, text, extra = '') => `<button type="button" class="t-b${extra}" data-action="${action}" data-task-id="${escapeHtml(task.id)}" aria-label="${text}: ${escapeHtml(task.title)}"${off}>${text}</button>`;
  if (isBlockedStatus(task.status)) return button('unblock-task', 'Desbloquear');
  const run = runOf(task, state);
  if (run) return `<button type="button" class="t-b" data-action="focus-run" data-run-id="${escapeHtml(run.runId)}">Ver registro</button>`;
  if (task.status === 'READY_TO_COMMIT') return presentes(task, state, ui).length || task.valid === false ? '' : button('ask-commit', 'Gravar no Git…');
  if (task.status !== 'PLANNING' || line.text !== PODE || off || engineBlockReason(state, ui, task)) return '';
  // Starting is a choice, not an invitation: it shows on hover and on focus, and is always in the menu.
  const start = acaoDeComecar(task, state);
  return button(start, start === 'ask-run' ? 'Começar…' : 'Simular', ' t-ao-passar');
}

/** Asked before what one click could do by accident, wherever the button is. */
const confirma = (task, { title, text, action, label, agent = '' }) => `<section class="modal trama t-janela t-pequena" role="alertdialog" aria-modal="true" aria-labelledby="t-confirma-titulo" aria-describedby="t-confirma-texto">
    <header class="t-topo"><h2 id="t-confirma-titulo">${title}</h2></header>
    <div class="t-corpo"><p><strong>${escapeHtml(task.title)}</strong></p><p id="t-confirma-texto">${escapeHtml(text)}</p></div>
    <footer class="t-pe t-acoes"><button type="button" class="t-b" data-action="close-modal" data-autofocus="true">Cancelar</button><button type="button" class="t-b t-b1" data-action="${action}" data-task-id="${escapeHtml(task.id)}"${agent ? ` data-agent="${escapeHtml(agent)}"` : ''}>${label}</button></footer>
  </section>`;
export const renderConfirmaGravar = (task) => confirma(task, { title: 'Gravar no Git?', text: 'O @committer confere as checagens e cria o commit neste computador. Nada vai para o GitHub.', action: 'commit-task-now', label: 'Gravar' });
export const renderConfirmaComecar = (task, state, agent = task.meta?.assignee) => confirma(task, { title: 'Começar agora?', text: `${agent} começa a trabalhar com a IA ${engineOf(task, state)}: gasta o uso dela e pode mudar arquivos do projeto.`, action: 'run-task-now', label: 'Começar', agent });

/** What changes while an agent works: the line and the button that goes with it. It is drawn again alone. */
const pe = (id, html) => `<div class="t-situ" data-situacao="${escapeHtml(id)}">${html}</div>`;
function peDoCartao(task, state, ui) {
  const line = situacaoDoCartao(task, state, ui, Date.now());
  return pe(task.id, linha(line) + botaoDoCartao(task, state, ui, line));
}
const peDoConjunto = (main, state, ui) => pe(main.id, linhaDoConjunto(main, state, ui, Date.now()));

/** A code in front of the title is a seal; the title is the sentence. */
function tituloHtml(title) {
  const [, code, rest] = String(title).match(/^([A-Z]+-\d+)\s+(.+)$/s) || [];
  return code ? `<span class="t-cod">${code}</span> ${escapeHtml(rest)}` : escapeHtml(title);
}

/** Simple card of the board. */
export function renderSimpleCard(task, state = {}, ui = {}) {
  const id = escapeHtml(task.id);
  const agent = task.meta?.assignee || '';
  const issue = task.meta?.githubIssue?.number; // not in the details yet, so it stays here
  const draggable = !isTerminalStatus(task.status) && !isBlockedStatus(task.status) && !writeBlock(state, ui);
  return `<article class="trama t-kc" data-task-card="${id}" draggable="${draggable}">
    <h3><button type="button" class="t-titulo" data-action="open-task" data-task-id="${id}">${tituloHtml(task.title)}</button></h3>
    <button type="button" class="t-menu" data-action="open-card-menu" data-task-id="${id}" aria-label="Ações do cartão ${escapeHtml(task.title)}" title="Mover ou gerenciar (M)">${icon('more-vertical', 16)}</button>
    ${objetivo(task)}
    ${['IN_PROGRESS', 'IN_REVIEW'].includes(task.status) || isBlockedStatus(task.status) ? provas(task) : ''}
    <div class="t-quem">${agent ? marcaDe(agent) : ''}<span class="t-medio">${task.meta?.priority === 'P0' ? '<b>Urgente</b> · ' : ''}${escapeHtml(agent || 'Sem agente')}${issue ? ` · #${escapeHtml(issue)}` : ''}</span></div>
    ${peDoCartao(task, state, ui)}
  </article>`;
}

/** Order inside a column: waits for the user (0), has an agent (1), the others (2). With `onlyAgents`, whether somebody works on it. */
export function pesoNoQuadro(task, state, ui, { onlyAgents = false } = {}) {
  const busy = task.family ? list(task.family.agents).length > 0 : presentes(task, state, ui).some(isWorking);
  if (onlyAgents) return busy;
  if (isWaitingUser(task) || ['waiting_user', 'accept'].includes(task.family?.notice?.kind)) return 0;
  return busy ? 1 : 2;
}

/** [who or what, the fact] of a notice. Plain text. */
function aviso(main, f) {
  const n = f.notice;
  if (!n) return null;
  const title = list(f.children).find((c) => c.id === n.taskId)?.title || main.title;
  switch (n.kind) {
    case 'waiting_user': return ['Espera você', n.reason ? `${title} · ${n.reason}` : title];
    case 'accept': return ['Falta o seu aceite', 'todas as subtarefas estão gravadas'];
    case 'blocked': return ['Bloqueada', n.reason ? `${title} · ${n.reason}` : title];
    case 'no_signal': return ['Sem sinal', n.reason ? `${n.reason} em ${title}` : title];
    case 'proof_missing': return ['Falta provar', n.reason || 'este cartão ainda não tem critério próprio'];
    case 'idle': return ['Ninguém trabalhando', 'este cartão está em andamento'];
    case 'all_cancelled': return ['Todas canceladas', 'cancele este cartão ou crie outra subtarefa'];
    default: return null;
  }
}

/** The notice opens the subtask it talks about; when it is about the whole, it opens the window. */
function botaoDoAviso(main, f) {
  const text = aviso(main, f);
  if (!text) return '';
  const target = f.notice.taskId === main.id ? 'data-action="open-family"' : 'data-action="open-task"';
  const urgent = ['waiting_user', 'accept'].includes(f.notice.kind) ? ' t-urge' : '';
  return `<button type="button" class="t-aviso${urgent}" ${target} data-task-id="${escapeHtml(f.notice.taskId)}"><b>${text[0]}:</b> ${escapeHtml(text[1])}${f.moreNotices ? `<small>e mais ${plural(f.moreNotices, 'aviso', 'avisos')}</small>` : ''}</button>`;
}

/** The one line of a main card: the gravest notice; without one, the newest step; with nobody, what can start. */
function linhaDoConjunto(main, state, ui, now) {
  const f = main.family;
  if (f.notice && f.notice.kind !== 'idle') return botaoDoAviso(main, f);
  const say = (text) => linha({ text });
  if (SAVED.includes(f.status)) return say('Conjunto gravado');
  if (isTerminalStatus(f.status)) return say('Cancelado');

  const tasks = list(state.tasks);
  const children = list(f.children).filter((c) => c.counted).map((c) => ({ ...tasks.find((t) => t.id === c.id), ...c }));
  const members = new Map([main, ...children].map((c) => [c.id, c.title]));
  const seen = vivosEm(members, state, ui).filter(isWorking);
  const working = seen.length ? seen : list(f.agents).map((a) => ({ ...a, cards: [{ id: a.taskId }] }));
  if (working.length) {
    const title = members.get(list(working[0].cards).find((c) => members.has(c.id))?.id) || main.title;
    return say(`${title.match(/^[A-Z]+-\d+(?=\s)/)?.[0] || title}: ${comNome(working[0], ultimoPasso(working[0], now))}${eOutros(working.length - 1)}`);
  }
  if (f.status === 'IN_REVIEW') {
    const [review, save] = ['IN_REVIEW', 'READY_TO_COMMIT'].map((s) => children.filter((c) => c.status === s).length);
    return say([review && `${review} em revisão`, save && `${save} para gravar`].filter(Boolean).join(', ') || 'Em revisão');
  }
  const planned = children.filter((c) => c.status === 'PLANNING').map((c) => ({ title: c.title, missing: faltaParaComecar(c, tasks, state.families) }));
  const free = planned.filter((c) => !c.missing);
  const next = free.length === 1 ? `${PODE}: ${free[0].title}` : free.length ? `${free.length} podem começar` : planned[0]?.missing || '';
  return say([f.notice && ninguem(state, ui), next].filter(Boolean).join('. ') || 'Falta detalhar as subtarefas');
}

/** The line and the button of a card of the board, by its id, to follow the last step without drawing the board again; '' when the card is gone. */
export function situacaoNoQuadro(id, state, ui) {
  const task = list(state.tasks).find((t) => t.id === id);
  if (!task) return '';
  const family = boardFamilies(state.families, ui, state.workspace?.id)?.[id];
  return family ? peDoConjunto({ ...principal(task, family), family }, state, ui) : peDoCartao(task, state, ui);
}

/** Main card of the board. It is not dragged: its column comes from the subtasks. */
export function renderFamilyCard(main, state = {}, ui = {}) {
  const f = main.family;
  const id = escapeHtml(main.id);
  const agents = list(f.agents);
  const [hit, ...others] = list(main.hits);
  return `<article class="trama t-pri" data-familia="${id}">
    <h3><button type="button" class="t-abre" data-action="open-family" data-task-id="${id}" data-foco="familia|${id}" aria-haspopup="dialog">${tituloHtml(main.title)}</button></h3>
    ${objetivo(main)}
    <div>${faixa(f)}<p class="t-medio">${savedOf(f)}</p></div>
    ${agents.length ? `<div class="t-quem">${agents.slice(0, 3).map((a) => marcaDe(a.agent)).join('')}<span class="t-medio">${agents.length > 3 ? `+${agents.length - 3} · ` : ''}${agents.length === 1 ? escapeHtml(agents[0].agent) : `${agents.length} trabalhando`}</span></div>` : ''}
    ${hit ? `<p class="t-medio">dentro: <button type="button" class="t-lk" data-action="open-task" data-task-id="${escapeHtml(hit.id)}">${escapeHtml(hit.title)}</button>${others.length ? ` e mais ${others.length}` : ''}</p>` : ''}
    ${peDoConjunto(main, state, ui)}
  </article>`;
}

/** The same card in "Todos os projetos", where one click also switches the project. */
export function renderFamilyRow(main, projectId) {
  const f = main.family;
  const text = aviso(main, f);
  return `<button type="button" class="trama t-pri" data-action="open-project-task" data-familia="${escapeHtml(main.id)}" data-workspace-id="${escapeHtml(projectId)}" data-task-id="${escapeHtml(main.id)}">
    <strong>${escapeHtml(main.title)}</strong>${faixa(f)}<span class="t-medio">${savedOf(f)}</span>
    ${text ? `<span class="t-medio"><b>${text[0]}:</b> ${escapeHtml(text[1])}</span>` : ''}</button>`;
}

export const looseSwitch = (on) =>
  `<button type="button" id="t-soltas" class="filter-pill ${on ? 'is-active' : ''}" role="switch" aria-checked="${on}" data-action="toggle-loose-subtasks">Mostrar subtarefas soltas</button>`;

/** In the details of a subtask, the way back to its main card. */
export const backToFamily = (main) =>
  `<div class="trama t-volta"><button type="button" id="t-volta" class="t-lk" data-action="open-family" data-task-id="${escapeHtml(main.id)}">Voltar a ${escapeHtml(main.title)}</button></div>`;

/* ---- The window ---- */

const GROUPS = [
  ['espera', 'Espera você', 'Esperam você'],
  ['anda', 'Em andamento', 'Em andamento'],
  ['bloq', 'Bloqueada', 'Bloqueadas'],
  ['falta', 'Falta', 'Faltam'],
  ['fim', 'Gravada', 'Gravadas'],
  ['fora', 'Cancelada, fora da conta', 'Canceladas, fora da conta'],
];

function grupoDe(child) {
  if (isTerminalStatus(child.status)) return 'fora';
  if (SAVED.includes(child.status)) return 'fim';
  if (isWaitingUser(child)) return 'espera';
  if (isBlockedStatus(child.status)) return 'bloq';
  return child.status === 'PLANNING' ? 'falta' : 'anda';
}

/** What is going on in a subtask, in one line. Plain text. */
function situacao(child, group, view, families) {
  if (group === 'espera') return needFromUser(child) || child.blockedReason || 'Falta a sua resposta';
  if (group === 'bloq') return child.blockedReason || 'Motivo não informado';
  if (group === 'fora') return 'Não conta para o conjunto';
  if (group === 'fim') return child.archived ? 'Gravada e arquivada' : 'Gravada';
  if (group === 'anda') return { IN_REVIEW: 'Em revisão', READY_TO_COMMIT: 'Falta gravar' }[child.status] || 'Em andamento';
  return faltaParaComecar(child, [...view.values()], families) || PODE;
}

function subtarefa(child, group, view, families) {
  const acs = list(child.acceptanceCriteria);
  const agent = child.assignee || '';
  return `<li class="t-sub t-g-${group}"><button type="button" class="t-abre" data-action="open-task" data-task-id="${escapeHtml(child.id)}" data-foco="sub|${escapeHtml(child.id)}">${escapeHtml(child.title)}</button>
    <span class="t-sit">${escapeHtml(situacao(child, group, view, families))}</span>
    <span class="t-quem">${agent ? marcaDe(agent) : ''}<span class="t-medio">${escapeHtml(agent || 'Sem agente')}</span>${acs.length ? `<span class="t-medio t-conta">${acs.filter((a) => a.done).length} de ${plural(acs.length, 'prova', 'provas')}</span>` : ''}</span></li>`;
}

/** The criteria of the main card itself: they prove the whole works. */
function criterios(main) {
  const acs = list(main.acceptanceCriteria);
  const items = acs.map((ac) => {
    const evidence = String(ac.evidence || '').trim();
    return `<li><p>${escapeHtml(ac.text)}</p><p class="t-medio">${ac.done && evidence ? `Provado: ${escapeHtml(evidence)}` : 'Falta provar'}</p></li>`;
  });
  return `<h3>Critérios do conjunto</h3>${items.length ? `<ul class="t-faltam">${items.join('')}</ul>` : '<p class="t-medio">Este cartão ainda não tem critério próprio.</p>'}`;
}

/** A notice about the whole is text here: the window it would open is already open. Nobody working is said by the list of agents. */
function avisoNaJanela(main, f) {
  if (!f.notice || f.notice.kind === 'idle') return '';
  if (f.notice.taskId !== main.id) return botaoDoAviso(main, f);
  const text = aviso(main, f);
  return text ? `<p><strong>${text[0]}:</strong> ${escapeHtml(text[1])}</p>` : '';
}

/** @param {{ tasks: object[], families: object, now: number }} options */
export function renderFamilyWindow(main, { tasks, families, now }) {
  const f = families[main.id];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const children = list(f.children).map((c) => ({ ...byId.get(c.id), ...c }));
  const over = isTerminalStatus(f.status) || f.status === 'COMMITTED';
  const waits = list(f.waitsFor).map((w) => `${w.count} ${w.count === 1 ? 'espera' : 'esperam'} ${escapeHtml(w.title)}.`).join(' ');
  const agents = list(f.agents).map((a) => `<li>${marcaDe(a.agent)}<span>${escapeHtml(a.agent)}, ${ago(a.startedAt, now)}${byId.has(a.taskId) && a.taskId !== main.id ? `, em ${escapeHtml(byId.get(a.taskId).title)}` : ''}</span></li>`).join('');
  const idle = f.notice?.kind === 'idle' ? '<p class="t-medio">Ninguém trabalhando aqui agora.</p>' : '';
  const groups = GROUPS.map(([key, one, many]) => {
    const items = children.filter((c) => grupoDe(c) === key);
    if (!items.length) return '';
    const name = items.length === 1 ? one : many;
    const cards = `<ul class="t-subs">${items.map((c) => subtarefa(c, key, byId, families)).join('')}</ul>`;
    const folded = key === 'fora' || (key === 'fim' && children.length > SEPARATE_PIECES);
    return folded
      ? `<details class="t-grupo-sub" data-grupo="${key}"><summary>${items.length} ${name.toLowerCase()}. Mostrar</summary>${cards}</details>`
      : `<section class="t-grupo-sub"><h3${key === 'espera' ? ' class="t-voce"' : ''}>${items.length} ${name}</h3>${cards}</section>`;
  }).join('');
  return `<section class="modal trama t-janela" role="dialog" aria-modal="true" aria-labelledby="t-familia-titulo" data-familia="${escapeHtml(main.id)}">
    <header class="t-topo"><h2 id="t-familia-titulo">${escapeHtml(main.title)}</h2><button type="button" class="t-b t-b0" data-action="close-modal" data-foco="fechar" data-autofocus="true">Fechar</button></header>
    <div class="t-corpo" tabindex="-1">
      <div class="t-resumo">${faixa(f)}<p><strong class="t-grande">${savedOf(f)}</strong>${waits ? ` <span class="t-medio">${waits}</span>` : ''}</p>
        ${agents ? `<ul class="t-vivos">${agents}</ul>` : over ? '' : idle}${avisoNaJanela(main, f)}</div>
      <div class="t-duas t-larga"><div>${groups}</div><aside>${criterios(main)}</aside></div>
    </div>
    <footer class="t-pe"><button type="button" class="t-b" data-action="open-task" data-task-id="${escapeHtml(main.id)}" data-foco="detalhes">Detalhes deste cartão</button></footer>
  </section>`;
}

