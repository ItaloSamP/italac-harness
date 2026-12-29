/**
 * Trama: "Execuções", who is running now in every project, and the warning shown on every screen when tracking stops.
 * Pure functions from GET /api/live to HTML. The server says the state; here it only becomes a sentence.
 */

import { escapeHtml } from '../components.js';
import { marca } from './marcas.js';

const MIN = 60_000;
const GROUP_ABOVE = 5; // more agents than this are grouped by project
const STOPPED_CONFIRM_MS = 15_000;
const SAME_WATCH_MS = 90_000; // answers further apart than this are not "two in a row": the computer slept

const list = (v) => (Array.isArray(v) ? v : []);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const two = (n) => String(n).padStart(2, '0');
const clock = (d) => `${d.getHours()}h${two(d.getMinutes())}`;
const day = (d) => `${two(d.getDate())}/${two(d.getMonth() + 1)}`;
const strong = (project) => `<strong>${escapeHtml(project?.name || project?.id || 'projeto sem nome')}</strong>`;

function dateOf(value) {
  const d = new Date(value ?? NaN);
  return Number.isFinite(d.getTime()) ? d : null;
}
const isToday = (d, now) => d.toDateString() === new Date(now).toDateString();

/** "há 12 min". A date slightly ahead of this clock reads as just now. */
function ago(value, now) {
  const d = dateOf(value);
  if (!d) return 'em hora desconhecida';
  const min = Math.floor((now - d.getTime()) / MIN);
  if (min < 1) return 'há menos de 1 min';
  if (min < 60) return `há ${min} min`;
  if (min < 24 * 60) return `há ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return `há ${plural(Math.floor(min / (24 * 60)), 'dia', 'dias')}`;
}

/** "às 14h10", or with the day when it was not today. */
function at(value, now) {
  const d = dateOf(value);
  if (!d) return '';
  return isToday(d, now) ? `às ${clock(d)}` : `em ${day(d)}, às ${clock(d)}`;
}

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

const isWorking = (a) => a?.state === 'working';

/** Agents working now. Null while nothing was read: unknown is not zero. */
export function runningCount(live) {
  return live ? list(live.running).filter(isWorking).length : null;
}

function agentState(a, now) {
  if (!isWorking(a)) return `Sem sinal ${ago(a.lastSignalAt, now)}`;
  if (a.resumedAt) {
    const before = Date.parse(a.startedAt) < Date.parse(a.resumedAt) ? ` Começou ${at(a.startedAt, now)}.` : '';
    return `Trabalhando. Voltou ${ago(a.resumedAt, now)}.${before}`;
  }
  if (!a.activity && a.lastSignalAt === a.startedAt) return `Começou ${ago(a.startedAt, now)}, ainda sem outro sinal.`;
  return `Trabalhando. Começou ${ago(a.startedAt, now)}.`;
}

function sessionState(s, now) {
  if (!isWorking(s)) return `Sem sinal ${ago(s.activity?.at, now)}`;
  return s.resumedAt ? `Trabalhando. Voltou ${ago(s.resumedAt, now)}.` : `Trabalhando. Último sinal ${ago(s.activity?.at, now)}.`;
}

function lastTool(activity) {
  if (!activity?.tool) return '<span class="t-fraco">Nenhuma ferramenta vista</span>';
  return `Última ferramenta: ${escapeHtml(activity.tool)}${activity.path ? `<br><span class="t-mono">${escapeHtml(activity.path)}</span>` : ''}`;
}

function waiting(w) {
  if (!w) return '';
  const reason = w.reason ? `: ${escapeHtml(w.reason)}` : '';
  if (w.who === 'user') return `<p class="t-voce">Espera você${reason}</p>`;
  if (w.who === 'card') {
    const titles = list(w.cards).map((c) => `"${escapeHtml(c.title || c.id)}"`);
    return `<p>${titles.length > 1 ? 'Espera os cards' : 'Espera o card'} ${titles.join(', ')}</p>`;
  }
  return `<p>Bloqueado${reason}</p>`;
}

function cardOf(a, card, mine) {
  const title = escapeHtml(card.title || card.id);
  const name = mine
    ? `<button type="button" class="t-lk" data-action="open-task" data-task-id="${escapeHtml(card.id)}" data-foco="${escapeHtml(`${a.id}|card|${card.id}`)}">${title}</button>`
    : title;
  const criteria = card.acTotal ? `${card.acDone} de ${plural(card.acTotal, 'critério marcado', 'critérios marcados')}` : 'Sem critérios';
  return `<h4>${name}</h4><p class="t-medio">${criteria}</p>${waiting(card.waitingFor)}`;
}

function actions(a, mine, { activeProjectId, writeDisabled }) {
  if (a.origin !== 'hub') return '<p class="t-medio">Aberto num terminal: o Hub não consegue parar</p>';
  if (!a.runId || !activeProjectId) return '';
  if (!mine) return `<p class="t-medio">Abra o projeto ${escapeHtml(a.project?.name)} para parar</p>`;
  const run = (action) => `data-action="${action}" data-run-id="${escapeHtml(a.runId)}" data-foco="${escapeHtml(`${a.id}|${action}`)}"`;
  const who = escapeHtml(a.agent);
  return `<button type="button" class="t-b" ${run('focus-run')} aria-label="Ver registro de ${who}">Ver registro</button>
    <button type="button" class="t-b" ${run('stop-run')} aria-label="Parar ${who}" data-write-control="true"${writeDisabled ? ' disabled' : ''}>Parar</button>`;
}

function agentRow(a, opts) {
  const mine = Boolean(opts.activeProjectId) && a.project?.id === opts.activeProjectId;
  const cards = list(a.cards);
  return `<li class="t-linha${isWorking(a) ? '' : ' t-calado'}" tabindex="-1" data-linha="${escapeHtml(a.id)}">
    <span class="t-mk" style="--m:url('${marca(a.agent)}')" aria-hidden="true"></span>
    <div class="t-quem"><strong>${escapeHtml(a.agent)}</strong><br><span class="t-medio">${escapeHtml(a.project?.name)}</span></div>
    <div class="t-card">${cards.length ? cards.map((c) => cardOf(a, c, mine)).join('') : '<p class="t-medio">Sem card</p>'}</div>
    <p class="t-estado">${agentState(a, opts.now)}</p>
    <div class="t-uso"><p>${lastTool(a.activity)}</p><p class="t-medio">${a.origin === 'hub' ? 'Pelo Hub' : 'Terminal'}</p></div>
    <div class="t-acoes">${actions(a, mine, opts)}</div>
  </li>`;
}

function sessionRow(s, { now }) {
  return `<li class="t-linha${isWorking(s) ? '' : ' t-calado'}" tabindex="-1" data-linha="${escapeHtml(s.id)}">
    <span class="t-mk" style="--m:url('${marca(null)}')" aria-hidden="true"></span>
    <div class="t-quem"><strong>Sessão</strong><br><span class="t-medio">${escapeHtml(s.project?.name)}</span></div>
    <p class="t-estado">${sessionState(s, now)}</p>
    <div class="t-uso"><p>${lastTool(s.activity)}</p></div>
  </li>`;
}

const rows = (items, row, opts) => `<ul class="t-lista">${items.map((i) => row(i, opts)).join('')}</ul>`;

function byProject(agents, opts) {
  const groups = new Map();
  for (const a of agents) {
    const key = a.project?.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  return [...groups.values()].map((g) => `<h4 class="t-grupo">${escapeHtml(g[0].project?.name)}</h4>${rows(g, agentRow, opts)}`).join('');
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
 * @param {{ now?: number, activeProjectId?: string|null, loadedAt?: number|null, error?: unknown, writeDisabled?: boolean }} opts
 */
export function renderRodando(live, options = {}) {
  const opts = { now: Date.now(), activeProjectId: null, loadedAt: null, error: null, writeDisabled: false, ...options };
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
  const quietMin = Math.round(live.quietAfterMs / MIN);
  const stale = opts.error
    ? `<p class="t-velho" role="status">${opts.loadedAt ? `Atualizado ${at(opts.loadedAt, opts.now)}. ` : ''}Não consegui atualizar agora.</p>`
    : '';
  const now = working.length
    ? (working.length > GROUP_ABOVE ? byProject(working, opts) : rows(working, agentRow, opts))
    : `<p class="t-vazio">${nobody(live, opts, sessions.some(isWorking))}</p>`;

  return page(summary(working, silent), `${stale}
    <section class="t-bloco" aria-labelledby="t-agora"><h3 id="t-agora">Rodando agora</h3>${now}</section>
    ${sessions.length ? `<section class="t-bloco" aria-labelledby="t-sessoes"><h3 id="t-sessoes">Sessões abertas</h3>${rows(sessions, sessionRow, opts)}</section>` : ''}
    ${silent.length ? `<section class="t-bloco" aria-labelledby="t-sem-sinal"><h3 id="t-sem-sinal">Sem sinal</h3><p class="t-medio">Começaram, não avisaram o fim e não dão sinal${quietMin > 0 ? ` há ${quietMin} min ou mais` : ''}. Não contam como trabalhando.</p>${rows(silent, agentRow, opts)}</section>` : ''}
    ${trackingSection(live, opts.now)}`);
}
