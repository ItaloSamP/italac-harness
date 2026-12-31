/**
 * Trama: one main card on the board, with its subtasks inside a window.
 * Pure functions over the `families` field of GET /api/state and /api/board. The server says the facts; the sentences are here.
 */

import { escapeHtml, isBlockedStatus, isTerminalStatus, isWaitingUser, needFromUser } from '../components.js';
import { marca } from './marcas.js';
import { ago, list, plural } from './trabalho.js';

const SAVED = ['COMMITTED', 'SHIPPED'];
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

/** Main card of the board. It is not dragged: its column comes from the subtasks. */
export function renderFamilyCard(main) {
  const f = main.family;
  const id = escapeHtml(main.id);
  const agents = list(f.agents);
  const [hit, ...others] = list(main.hits);
  return `<article class="trama t-pri" data-familia="${id}">
    <h3><button type="button" class="t-abre" data-action="open-family" data-task-id="${id}" data-foco="familia|${id}" aria-haspopup="dialog">${escapeHtml(main.title)}</button></h3>
    <div>${faixa(f)}<p class="t-medio">${savedOf(f)}</p></div>
    ${agents.length ? `<div class="t-quem">${agents.slice(0, 3).map((a) => marcaDe(a.agent)).join('')}<span class="t-medio">${agents.length > 3 ? `+${agents.length - 3} · ` : ''}${agents.length} trabalhando</span></div>` : ''}
    ${hit ? `<p class="t-medio">dentro: <button type="button" class="t-lk" data-action="open-task" data-task-id="${escapeHtml(hit.id)}">${escapeHtml(hit.title)}</button>${others.length ? ` e mais ${others.length}` : ''}</p>` : ''}
    ${botaoDoAviso(main, f)}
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
  const wait = list(child.meta?.dependsOn).map((id) => view.get(id)).find((t) => t && !SAVED.includes(families[t.id]?.status ?? t.status));
  if (wait) return `Espera ${wait.title}`;
  return child.filesPending ? 'Falta detalhar' : 'Pode começar';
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

