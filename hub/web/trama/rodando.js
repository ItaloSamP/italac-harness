/**
 * Trama: "Execuções", who is running now in every project, and the warning shown on every screen when tracking stops.
 * Pure functions from GET /api/live to HTML. The unit is the work, not the agent: the words for it are in trabalho.js, its window in janela-agente.js.
 */

import { escapeHtml } from '../components.js';
import { marca } from './marcas.js';
import {
  PROVAVEL, ago, at, botoesDaExecucao, clock, comCartoes, criteriosDe, dateOf, day, duvidoso, esperaDe, isToday, isWorking, list, nomeDe,
  paraQue, parteDe, passoDe, pergunta, plural, quandoPasso, refOf, resultadoDe, tituloDe,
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

/** Since when, with the return after a pause. */
function desde(a, now) {
  if (!a.resumedAt) return `começou ${ago(a.startedAt, now)}`;
  const before = Date.parse(a.startedAt) < Date.parse(a.resumedAt) ? `, começou ${at(a.startedAt, now)}` : '';
  return `voltou ${ago(a.resumedAt, now)}${before}`;
}

/** One agent inside an entry: the last step, who, and since when. Alone, the title of the entry already opens its window. */
function agentLine(a, title, alone, opts) {
  const part = parteDe(a, title);
  const when = quandoPasso(a, opts.now);
  const name = nomeDe(a, opts.known);
  return `<div class="t-agente">${marcaDe(a.agent)}<div>
    ${part ? `<p class="t-medio">Parte: ${escapeHtml(part)}${duvidoso(a) ? ` ${PROVAVEL}` : ''}</p>` : ''}
    <p><span class="t-passo">${escapeHtml(passoDe(a.activity))}</span>${when ? `<span class="t-medio">, ${when}</span>` : ''}</p>
    <p class="t-medio">${alone ? name : `<button type="button" class="t-lk" ${abre(refOf(a), 'agente')}>${name}</button>`} · ${desde(a, opts.now)}${a.origin === 'hub' ? ' · pelo Hub' : ''}</p>
    ${botoesDaExecucao(a, opts)}
  </div></div>`;
}

/** Everything marked and somebody still on it: said, with no button that would move the card away from who is working. */
function pronto(card, agents) {
  if (card.status !== 'IN_PROGRESS' || !card.acTotal || card.acDone < card.acTotal) return '';
  return `<p>Pronto para revisão quando ${agents.length > 1 ? 'os agentes terminarem' : `${escapeHtml(agents[0].agent)} terminar`}</p>`;
}

function falta(card) {
  const open = list(card.missing);
  if (!open.length) return '';
  return `<p class="t-falta">Falta: ${escapeHtml(open[0])}${open.length > 1 ? `, e mais ${open.length - 1}` : ''}</p>`;
}

/** One entry is one work: a card with everybody on it, or an agent without a card. */
function entry(agents, opts) {
  const first = agents[0];
  const cards = [...new Map(agents.flatMap((a) => list(a.cards)).map((c) => [c.id, c])).values()];
  const title = tituloDe(first);
  const aim = cards.length ? '' : paraQue(first, title.text);
  const unsure = !cards.length && duvidoso(first);
  return `<li class="t-linha" tabindex="-1" data-linha="${escapeHtml(refOf(first))}">
    <div class="t-trab"><h4><button type="button" class="t-abre" ${abre(refOf(first), 'abre')}>${escapeHtml(title.text)}</button>${unsure ? ` ${PROVAVEL}` : ''}</h4>
      ${aim ? `<p class="t-medio t-curto">Para quê: ${escapeHtml(aim)}</p>` : ''}</div>
    <div>${agents.map((a) => agentLine(a, title.text, agents.length === 1, opts)).join('')}</div>
    <div class="t-card">${cards.length
      ? cards.map((c, i) => `<div>${i ? `<p><strong>${escapeHtml(c.title || c.id)}</strong></p>` : ''}${criteriosDe(c)}${falta(c)}${pronto(c, agents)}${esperaDe(c.waitingFor, { reason: false })}</div>`).join('')
      : '<p class="t-medio">Sem cartão</p>'}</div>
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

/** By project, then by card; who has no card comes last in its project. */
function works(agents, opts) {
  const projects = groupBy(agents, (a) => a.project?.id);
  return `<div class="t-colunas" aria-hidden="true"><span>Trabalho</span><span>Último passo</span><span>Cartão</span></div>${projects.map((inProject) => {
    const entries = groupBy(inProject, (a) => (list(a.cards).length ? `card|${a.cards[0].id}` : refOf(a)))
      .sort((x, y) => Number(!list(x[0].cards).length) - Number(!list(y[0].cards).length));
    return `${projects.length > 1 ? `<h4 class="t-grupo">${escapeHtml(inProject[0].project?.name)}</h4>` : ''}<ul class="t-lista">${entries.map((e) => entry(e, opts)).join('')}</ul>`;
  }).join('')}`;
}

const onde = (item, opts) => (opts.severalProjects ? ` · ${escapeHtml(item.project?.name)}` : '');

function silentRow(a, opts) {
  const title = tituloDe(a);
  const step = a.activity?.tool ? `Último passo conhecido: ${escapeHtml(passoDe(a.activity))} ${at(a.activity.at, opts.now)}` : 'Não vi nenhum passo';
  return `<li class="t-fila t-calado" tabindex="-1" data-linha="${escapeHtml(refOf(a))}">${marcaDe(a.agent)}
    <div><h4><button type="button" class="t-abre" ${abre(refOf(a), 'abre')}>${escapeHtml(title.text)}</button>${title.source !== 'card' && duvidoso(a) ? ` ${PROVAVEL}` : ''}</h4>
      <p class="t-medio">${step} · ${nomeDe(a, opts.known)}${onde(a, opts)} · sem sinal ${ago(a.lastSignalAt, opts.now)}</p></div>
  </li>`;
}

function sessionRow(s, opts) {
  const step = s.activity?.tool ? `Último passo: ${escapeHtml(passoDe(s.activity))}, ${ago(s.activity.at, opts.now)}` : 'Ainda não vi nenhum passo';
  return `<li class="t-fila${isWorking(s) ? '' : ' t-calado'}" tabindex="-1" data-linha="${escapeHtml(s.id)}">${marcaDe(null)}
    <div><h4>Sessão em ${escapeHtml(s.project?.name)}</h4><p class="t-medio">${step}${isWorking(s) ? '' : ' · sem sinal'}${s.resumedAt ? ` · voltou ${ago(s.resumedAt, opts.now)}` : ''}</p></div>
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
    return `<li tabindex="-1" data-linha="${escapeHtml(`voce|${key}`)}"><div><h4 class="t-curto">${escapeHtml(c.reason || c.title || c.id)}</h4>
      <p class="t-medio">${c.reason ? `${escapeHtml(c.title || c.id)}` : 'O cartão está parado esperando você'}${onde(c, opts)}</p></div>
      <div class="t-acoes"><button type="button" class="t-b t-b1" ${target} data-task-id="${escapeHtml(c.id)}" data-foco="${escapeHtml(`voce|${key}`)}">${mine ? 'Abrir o cartão' : `Abrir em ${escapeHtml(c.project?.name)}`}</button></div></li>`;
  });
  const fromAgents = finished.filter((f) => asks(f, opts)).map((f) => {
    const ref = refOf(f);
    const title = tituloDe(f);
    return `<li tabindex="-1" data-linha="${escapeHtml(ref)}"><div><h4 class="t-curto">${escapeHtml(pergunta(f))}</h4>
      <p class="t-medio">${title.source === 'none' ? '' : `${escapeHtml(title.text)} · `}${nomeDe(f, opts.known)}${onde(f, opts)} · terminou ${at(f.endedAt, opts.now)}</p></div>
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

function finishedRow(f, opts) {
  const title = tituloDe(f);
  const part = parteDe(f, title.text);
  return `<li class="t-fila t-calado" tabindex="-1" data-linha="${escapeHtml(refOf(f))}">${marcaDe(f.agent)}
    <div><h4>${escapeHtml(title.text)}${title.source !== 'card' && duvidoso(f) ? ` ${PROVAVEL}` : ''}</h4>
      ${part ? `<p class="t-medio">Parte: ${escapeHtml(part)}${duvidoso(f) ? ` ${PROVAVEL}` : ''}</p>` : ''}
      <p class="t-curto"><strong>${resultadoDe(f)}</strong>${f.summary ? `. ${escapeHtml(f.summary)}` : ''}</p>
      <p class="t-medio">${nomeDe(f, opts.known)}${onde(f, opts)} · ${at(f.endedAt, opts.now)}</p></div>
    <div class="t-acoes"><button type="button" class="t-b t-abre" ${abre(refOf(f), 'abre', ` aria-label="Ver resultado: ${escapeHtml(title.text)}, ${escapeHtml(f.agent)}"`)}>Ver resultado</button></div>
  </li>`;
}

function finishedSection(finished, opts) {
  const items = finished.filter((f) => !asks(f, opts)).sort((x, y) => Number(STOPPED.has(y.status)) - Number(STOPPED.has(x.status)));
  if (!items.length) return '';
  const open = Boolean(opts.open?.fim);
  return `<section class="t-bloco" aria-labelledby="t-terminou"><h3 id="t-terminou" tabindex="-1">Terminou</h3><p class="t-medio">Últimas 24 horas. O resultado é o que o agente disse.</p>
    <ul class="t-lista">${(open ? items : items.slice(0, FINISHED_SHOWN)).map((f) => finishedRow(f, opts)).join('')}</ul>${items.length > FINISHED_SHOWN ? more('fim', items.length, open) : ''}</section>`;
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
  const now = working.length ? works(working, opts) : `<p class="t-vazio">${nobody(live, opts, sessions.some(isWorking))}</p>`;

  return page(summary(working, silent), `${stale}
    ${waitingSection(live, finished, opts)}
    <section class="t-bloco" aria-labelledby="t-agora"><h3 id="t-agora">Rodando</h3>${now}</section>
    ${sessions.length ? `<section class="t-bloco" aria-labelledby="t-sessoes"><h3 id="t-sessoes">Sessões abertas</h3><ul class="t-lista">${sessions.map((s) => sessionRow(s, opts)).join('')}</ul></section>` : ''}
    ${silent.length ? `<section class="t-bloco" aria-labelledby="t-sem-sinal"><h3 id="t-sem-sinal">Sem sinal</h3><p class="t-medio">Começaram, não avisaram o fim e não dão sinal${quietMin > 0 ? ` há ${quietMin} min ou mais` : ''}. Não contam como trabalhando.</p><ul class="t-lista">${silent.map((a) => silentRow(a, opts)).join('')}</ul></section>` : ''}
    ${finishedSection(finished, opts)}
    ${trackingSection(live, opts.now)}`);
}
