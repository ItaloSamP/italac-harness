/**
 * Trama: "Execuções", who is running now in every project, and the warning shown on every screen when tracking stops.
 * Pure functions from GET /api/live to HTML. A summary: one line per work, not per agent. The details are in its window, janela-agente.js.
 */

import { escapeHtml } from '../components.js';
import { marca } from './marcas.js';
import {
  PROVAVEL, ago, at, clock, comCartoes, dateOf, day, duvidoso, isToday, isWorking, list, nomeDe, passoDe, pergunta, plural, refOf, resultadoDe,
  semPasso, soLendo, tituloDe,
} from './trabalho.js';

const MIN = 60_000;
const STOPPED_CONFIRM_MS = 15_000;
const SAME_WATCH_MS = 90_000; // answers further apart than this are not "two in a row": the computer slept
const FINISHED_SHOWN = 5;
const WAITING_SHOWN = 3; // on a narrow screen the style sheet shows only the first

const strong = (project) => `<strong>${escapeHtml(project?.name || project?.id || 'projeto sem nome')}</strong>`;

function since(value, now) {
  const d = dateOf(value);
  if (!d) return '';
  return ` desde ${isToday(d, now) ? 'hoje' : day(d)}, ${clock(d)}`;
}

/* ---- What tracking says ---- */

const HEALTH_TEXT = {
  passive: (t, now) => `Outro Hub acompanha ${strong(t.project)}${since(t.since, now)}. Avisos de agentes que chegam aqui ficam na fila até ele fechar. Feche um dos dois.`,
  stopped: (t, now) => `O acompanhamento de ${strong(t.project)} parou${t.since ? ` ${at(t.since, now)}` : ''}. O que os agentes fizeram depois pode não aparecer. O Hub continua tentando; se não voltar, reinicie.`,
  off: (t) => `O acompanhamento de ${strong(t.project)} está desligado neste Hub.`,
  board_problem: (t) => `O quadro de ${strong(t.project)} não pôde ser lido.`,
};
/** Said only inside the screen: nothing the user has to act on. */
const QUIET_TEXT = {
  unavailable: (t) => `${strong(t.project)} não tem quadro próprio para acompanhar.`,
  starting: (t) => `O acompanhamento de ${strong(t.project)} está começando.`,
  not_watched: (t) => `${strong(t.project)} não está sendo acompanhado por este Hub. Abra o projeto para acompanhar.`,
};
const warns = (t) => Object.hasOwn(HEALTH_TEXT, t?.health);

/**
 * `stopped` is only believed after two answers in a row, the second 15 s later: a computer that just woke up looks stopped.
 * @param {{ at: number, byId: Record<string, { since: number, confirmed: boolean }> } | null} previous what this returned last time
 */
export function watchStopped(previous, live, now) {
  const inARow = Boolean(previous) && now - previous.at <= SAME_WATCH_MS;
  const byId = {};
  for (const t of list(live?.tracking)) {
    if (t?.health !== 'stopped') continue;
    const id = t.project?.id;
    const old = previous && Object.hasOwn(previous.byId, id) ? previous.byId[id] : null;
    if (old?.confirmed) byId[id] = old;
    else if (old && inARow) byId[id] = { since: old.since, confirmed: now - old.since >= STOPPED_CONFIRM_MS };
    else byId[id] = { since: now, confirmed: false };
  }
  return { at: now, byId };
}

/** The line shown on every screen, or '' when there is nothing to say. `opts.stopped` comes from `watchStopped`. */
export function trackingWarning(live, { now = Date.now(), activeProjectId = null, stopped = null } = {}) {
  const shown = list(live?.tracking).filter((t) => {
    if (!warns(t)) return false;
    if (t.health === 'board_problem') return t.project?.id !== activeProjectId; // the open project has its own banner
    if (t.health === 'stopped') return Boolean(stopped?.byId && Object.hasOwn(stopped.byId, t.project?.id) && stopped.byId[t.project.id].confirmed);
    return true;
  });
  if (!shown.length) return '';
  const names = shown.map((t) => strong(t.project));
  const text = shown.length === 1
    ? HEALTH_TEXT[shown[0].health](shown[0], now)
    : `O acompanhamento está com problema em ${names.slice(0, -1).join(', ')} e ${names.at(-1)}.`;
  return `<div class="t-faixa"><p>${text}</p><button type="button" class="t-b" data-action="live-tracking">Ver detalhes</button></div>`;
}

/* ---- Who is running ---- */

/** Agents working now. Null while nothing was read: unknown is not zero. */
export function runningCount(live) {
  return live ? list(live.running).filter(isWorking).length : null;
}

const abre = (ref, foco, extra = '') => `data-action="open-agent-work" data-agent-ref="${escapeHtml(ref)}" data-foco="${escapeHtml(`${foco}|${ref}`)}"${extra}`;
const marcaDe = (agent) => `<span class="t-mk" style="--m:url('${marca(agent)}')" aria-hidden="true"></span>`;

const provavel = (a, title) => (title.source !== 'card' && duvidoso(a) ? ` ${PROVAVEL}` : '');
const abrir = (a, title) => `<h4><button type="button" class="t-abre" ${abre(refOf(a), 'abre')}>${escapeHtml(title.text)}</button>${provavel(a, title)}</h4>`;

/** "@developer", "@developer e @guardian", "@developer e mais 2". */
function quem(agents, known) {
  const names = agents.map((a) => nomeDe(a, known));
  return names.length > 2 ? `${names[0]} e mais ${names.length - 1}` : names.join(' e ');
}

/** The longest of the group: since it came back, for who paused. */
const desde = (agents, now) => ago(agents.map((a) => a.resumedAt || a.startedAt).sort()[0], now);

const cardsOf = (agents) => [...new Map(agents.flatMap((a) => list(a.cards)).map((c) => [c.id, c])).values()];

/** Only what is out of the ordinary, in one line; the reason is in the window. */
function avisoDe(cards, agents, opts) {
  const waits = cards.map((c) => c.waitingFor?.who).filter(Boolean);
  if (waits.includes('user')) return '<p class="t-voce">Espera você</p>';
  const says = waits.map((who) => (who === 'card' ? 'Espera outro cartão' : 'Bloqueado'));
  for (const a of agents) {
    const late = !isWorking(a) ? `sem sinal ${ago(a.lastSignalAt, opts.now)}` : semPasso(a, opts.now) ? `sem passo ${ago(a.activity.at, opts.now)}`
      : soLendo(a, opts.now) ? `só lendo ${ago(a.readOnlySince, opts.now)}` : '';
    if (late) says.push(agents.length > 1 ? `${nomeDe(a, opts.known)} ${late}` : late.charAt(0).toUpperCase() + late.slice(1));
  }
  return says.length ? `<p class="t-atencao">${says[0]}${says.length > 1 ? `, e mais ${plural(says.length - 1, 'aviso', 'avisos')}` : ''}</p>` : '';
}

function progresso(card) {
  if (!card?.acTotal) return '';
  return `<p class="t-prog"><span>${card.acDone} de ${plural(card.acTotal, 'critério', 'critérios')}</span><span class="t-barra" aria-hidden="true"><i style="width:${Math.round((card.acDone / card.acTotal) * 100)}%"></i></span></p>`;
}

/** One line is one work: a card with everybody on it, or an agent without a card. */
function entry(agents, opts) {
  const working = agents.filter(isWorking);
  const [first] = working;
  const cards = cardsOf(agents);
  return `<li class="t-fila" tabindex="-1" data-linha="${escapeHtml(refOf(first))}">${marcaDe(first.agent)}
    <div>${abrir(first, tituloDe(first))}
      <p class="t-medio">${quem(working, opts.known)} · ${desde(working, opts.now)}${cards.length > 1 ? ` · mais ${plural(cards.length - 1, 'cartão', 'cartões')}` : ''}</p>${avisoDe(cards, [...working, ...agents.filter((a) => !isWorking(a))], opts)}</div>
    ${progresso(cards.find((c) => c.id === first.cards?.[0]?.id))}
  </li>`;
}

function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.values()];
}

/** Everybody on one card of one project, or an agent without a card. */
const trabalhosDe = (agents) => groupBy(agents, (a) => (list(a.cards).length ? `${a.project?.id}|card|${a.cards[0].id}` : refOf(a)));

/** By project; who has no card comes last in its project. */
function works(entries, opts) {
  return groupBy(entries, ([a]) => a.project?.id).map((inProject) => {
    const sorted = [...inProject].sort(([x], [y]) => Number(!list(x.cards).length) - Number(!list(y.cards).length));
    return `${opts.severalProjects ? `<h4 class="t-grupo">${escapeHtml(inProject[0][0].project?.name)}</h4>` : ''}<ul class="t-lista">${sorted.map((e) => entry(e, opts)).join('')}</ul>`;
  }).join('');
}

const onde = (item, opts) => (opts.severalProjects ? ` · ${escapeHtml(item.project?.name)}` : '');

function silentRow(agents, opts) {
  const [a] = agents;
  const last = agents.map((x) => x.lastSignalAt).sort().at(-1);
  return `<li class="t-fila t-calado" tabindex="-1" data-linha="${escapeHtml(refOf(a))}">${marcaDe(a.agent)}
    <div>${abrir(a, tituloDe(a))}
      <p class="t-medio">${quem(agents, opts.known)}${onde(a, opts)} · sem sinal ${ago(last, opts.now)}</p></div>
  </li>`;
}

/** A second session of the same project says it is another one. Which agents a session called is not known here, so it is not said. */
function sessionRow(s, another, opts) {
  const step = s.activity?.tool ? `Última ação ${ago(s.activity.at, opts.now)}: ${escapeHtml(passoDe(s.activity))}` : 'Ainda não vi nenhuma ação';
  return `<li class="t-fila${isWorking(s) ? '' : ' t-calado'}" tabindex="-1" data-linha="${escapeHtml(s.id)}">${marcaDe(null)}
    <div><h4>${another ? 'Outra sessão aberta' : 'Sessão aberta'} em ${escapeHtml(s.project?.name)}</h4><p class="t-medio">${step}${isWorking(s) ? '' : ' · sem sinal'}${s.resumedAt ? ` · voltou ${ago(s.resumedAt, opts.now)}` : ''}</p></div>
  </li>`;
}

/* ---- What waits for the person ---- */

/** Known by the moment it ended too: an agent sent back to work can leave another question. */
export const seenKey = (f) => `${refOf(f)}|${f.endedAt}`;

function waitingItems(live, finished, opts) {
  const cards = new Map();
  for (const a of list(live.running)) {
    for (const c of list(a.cards)) if (c.waitingFor?.who === 'user') cards.set(`${a.project?.id}|${c.id}`, { id: c.id, title: c.title, reason: c.waitingFor.reason, project: a.project });
  }
  // A card stopped by a question often has nobody on it: the open project tells its own.
  for (const t of list(opts.tasks)) {
    const key = `${opts.activeProjectId}|${t.id}`;
    if (t.status === 'BLOCKED' && t.meta?.blockedNeedsUser && !cards.has(key)) cards.set(key, { id: t.id, title: t.title, reason: t.blockedReason, project: opts.activeProject });
  }
  const fromCards = [...cards].map(([key, c]) => {
    const mine = c.project?.id === opts.activeProjectId;
    const target = mine ? 'data-action="open-task"' : `data-action="open-project-task" data-workspace-id="${escapeHtml(c.project?.id)}"`;
    return `<li tabindex="-1" data-linha="${escapeHtml(`voce|${key}`)}"><div><h4 class="t-corta">${escapeHtml(c.reason || c.title || c.id)}</h4>
      <p class="t-medio">${c.reason ? `${escapeHtml(c.title || c.id)}` : 'O cartão está parado esperando você'}${onde(c, opts)}</p></div>
      <div class="t-acoes"><button type="button" class="t-b t-b1" ${target} data-task-id="${escapeHtml(c.id)}" data-foco="${escapeHtml(`voce|${key}`)}">${mine ? 'Abrir o cartão' : `Abrir em ${escapeHtml(c.project?.name)}`}</button></div></li>`;
  });
  const fromAgents = finished.filter((f) => asks(f, opts)).map((f) => {
    const ref = refOf(f);
    return `<li tabindex="-1" data-linha="${escapeHtml(ref)}"><div><h4 class="t-corta">${escapeHtml(pergunta(f))}</h4>
      <p class="t-medio">${nomeDe(f, opts.known)}${onde(f, opts)}</p></div>
      <div class="t-acoes"><button type="button" class="t-b t-b1" ${abre(ref, 'voce')}>Ver resultado</button>
      <button type="button" class="t-b t-b0" data-action="live-seen" data-seen="${escapeHtml(seenKey(f))}" title="Sai daqui e fica em Terminou">Tirar daqui</button></div></li>`;
  });
  return [...fromCards, ...fromAgents];
}
const asks = (f, opts) => Boolean(pergunta(f)) && !list(opts.seen).includes(seenKey(f));

const more = (id, total, open, narrowOnly = false) => `<button type="button" class="t-b t-b0 t-mais${narrowOnly ? ' t-so-estreito' : ''}" data-action="live-more" data-more="${id}" data-foco="mais|${id}" aria-expanded="${open}">${open ? 'Mostrar menos' : `Ver todos os ${total}`}</button>`;

function waitingSection(live, finished, opts) {
  const items = waitingItems(live, finished, opts);
  if (!items.length) return '';
  const open = Boolean(opts.open?.voce);
  return `<section class="t-bloco" aria-labelledby="t-voce"><h3 id="t-voce" tabindex="-1">Espera você</h3><ul class="t-espera${open ? ' t-tudo' : ''}">${items.join('')}</ul>${items.length > 1 ? more('voce', items.length, open, items.length <= WAITING_SHOWN) : ''}</section>`;
}

/* ---- What ended ---- */

const STOPPED = new Set(['NEEDS_HELP', 'BLOCKED']);

/** Who did it is said only when another line has the same title. */
function finishedRow(f, repeated, opts) {
  const title = tituloDe(f);
  return `<li class="t-fila t-calado" tabindex="-1" data-linha="${escapeHtml(refOf(f))}">${marcaDe(f.agent)}
    <div>${abrir(f, title)}<p class="t-medio">${resultadoDe(f)}${repeated ? ` · ${nomeDe(f, opts.known)}` : ''}${onde(f, opts)}</p></div>
    <p class="t-medio t-hora">${at(f.endedAt, opts.now)}</p>
  </li>`;
}

function finishedSection(finished, opts) {
  const items = finished.filter((f) => !asks(f, opts)).sort((x, y) => Number(STOPPED.has(y.status)) - Number(STOPPED.has(x.status)));
  if (!items.length) return '';
  const open = Boolean(opts.open?.fim);
  const shown = open ? items : items.slice(0, FINISHED_SHOWN);
  const titles = shown.map((f) => tituloDe(f).text);
  return `<section class="t-bloco" aria-labelledby="t-terminou"><h3 id="t-terminou" tabindex="-1">Terminou</h3><p class="t-medio">Últimas 24 horas.</p>
    <ul class="t-lista">${shown.map((f, i) => finishedRow(f, titles.filter((t) => t === titles[i]).length > 1, opts)).join('')}</ul>${items.length > FINISHED_SHOWN ? more('fim', items.length, open) : ''}</section>`;
}

/** Nobody seen is only "nobody working" when tracking is known to work and the answer is fresh. */
function nobody(live, opts, sessionsWorking) {
  if (list(live.tracking).some(warns) || list(live.unreadable).length) {
    return 'Nenhum agente visto. O acompanhamento está com problema, então pode haver alguém trabalhando.';
  }
  if (!Array.isArray(live.tracking)) return 'Nenhum agente visto. Este Hub não informou se o acompanhamento está funcionando.';
  if (opts.error) return 'Nenhum agente visto na última leitura.';
  if (sessionsWorking) return 'Nenhum agente trabalhando agora. Há sessão aberta com atividade, logo abaixo.';
  return 'Ninguém trabalhando agora.';
}

function summary(working, silent) {
  const quiet = silent.length ? `${silent.length} sem sinal` : '';
  if (!working.length) return quiet ? `Nenhum agente com sinal recente, ${quiet}.` : '';
  const projects = new Set(working.map((a) => a.project?.id)).size;
  return `${plural(working.length, 'agente', 'agentes')} em ${plural(projects, 'projeto', 'projetos')}${quiet ? `, ${quiet}` : ''}.`;
}

function trackingSection(live, now) {
  const items = list(live.tracking)
    .filter((t) => t?.health !== 'ok')
    .map((t) => (HEALTH_TEXT[t?.health] || QUIET_TEXT[t?.health] || ((x) => `Situação desconhecida em ${strong(x?.project)}.`))(t, now));
  if (!Array.isArray(live.tracking)) items.push('Este Hub não informou como está o acompanhamento. Reinicie o Hub para atualizar.');
  const unreadable = list(live.unreadable);
  if (unreadable.length) items.push(`Não deu para ler: ${unreadable.map(strong).join(', ')}`);
  if (!items.length) return '';
  return `<section class="t-bloco" aria-labelledby="t-acompanhamento"><h3 id="t-acompanhamento" tabindex="-1">Acompanhamento</h3><ul class="t-avisos">${items.map((i) => `<li>${i}</li>`).join('')}</ul></section>`;
}

/**
 * The whole screen.
 * @param {object|null} live answer of GET /api/live; null before the first one
 * @param {{ now?: number, activeProject?: { id: string, name: string }|null, loadedAt?: number|null, error?: unknown, writeDisabled?: boolean,
 *   tasks?: object[], seen?: string[], open?: { voce?: boolean, fim?: boolean }, known?: object }} options
 *   `tasks`: cards of the open project. `seen`: what the person took out of "Espera você". `known`: what `lembrar` returned.
 */
export function renderRodando(live, options = {}) {
  const opts = { now: Date.now(), activeProject: null, loadedAt: null, error: null, writeDisabled: false, tasks: [], seen: [], open: {}, known: null, ...options };
  opts.activeProjectId = opts.activeProject?.id ?? null;
  const page = (sub, body) => `<div class="trama t-tela" id="tela-execucoes"><header class="t-cabeca"><h2>Execuções</h2>${sub ? `<p>${sub}</p>` : ''}</header>${body}</div>`;
  if (!live) {
    return page('', opts.error
      ? '<p class="t-vazio" role="status">Não consegui ver quem está trabalhando. Vou tentar de novo em instantes.</p>'
      : '<p class="t-vazio" role="status">Vendo quem está trabalhando…</p>');
  }
  const running = list(live.running);
  const working = running.filter(isWorking);
  const silent = running.filter((a) => !isWorking(a));
  const sessions = list(live.sessions);
  const finished = list(live.finished).map((f) => comCartoes(f, opts.known));
  opts.severalProjects = new Set([...running, ...finished, ...sessions].map((x) => x.project?.id)).size > 1;
  const quietMin = Math.round(live.quietAfterMs / MIN);
  const stale = opts.error
    ? `<p class="t-velho" role="status">${opts.loadedAt ? `Atualizado ${at(opts.loadedAt, opts.now)}. ` : ''}Não consegui atualizar agora.</p>`
    : '';
  const entries = trabalhosDe(running);
  const quiet = entries.filter((e) => !e.some(isWorking)); // with somebody still working, the silence is a warning on the line of the work
  const now = working.length ? works(entries.filter((e) => e.some(isWorking)), opts) : `<p class="t-vazio">${nobody(live, opts, sessions.some(isWorking))}</p>`;

  return page(summary(working, silent), `${stale}
    ${waitingSection(live, finished, opts)}
    <section class="t-bloco" aria-labelledby="t-agora"><h3 id="t-agora">Rodando</h3>${now}</section>
    ${sessions.length ? `<section class="t-bloco" aria-labelledby="t-sessoes"><h3 id="t-sessoes">Sessões abertas</h3><ul class="t-lista">${sessions.map((s, i) => sessionRow(s, sessions.findIndex((x) => x.project?.id === s.project?.id) < i, opts)).join('')}</ul></section>` : ''}
    ${quiet.length ? `<section class="t-bloco" aria-labelledby="t-sem-sinal"><h3 id="t-sem-sinal">Sem sinal</h3><p class="t-medio">Não avisaram o fim${quietMin > 0 ? ` e estão quietos há ${quietMin} min ou mais` : ''}.</p><ul class="t-lista">${quiet.map((e) => silentRow(e, opts)).join('')}</ul></section>` : ''}
    ${finishedSection(finished, opts)}
    ${trackingSection(live, opts.now)}`);
}
