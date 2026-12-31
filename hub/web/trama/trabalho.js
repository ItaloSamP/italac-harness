/**
 * Trama: the words for the work of an agent, shared by the list and by its window.
 * Everything returned as HTML is already escaped; `tituloDe` and `passoDe` return plain text.
 */

import { escapeHtml } from '../components.js';

const MIN = 60_000;
export const SLOW_MS = 10 * MIN; // without a new step for longer than this, the screen says so

export const list = (v) => (Array.isArray(v) ? v : []);
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const isWorking = (a) => a?.state === 'working';
const two = (n) => String(n).padStart(2, '0');
const clean = (v) => (typeof v === 'string' ? v.trim() : '');
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/* ---- Time ---- */

export function dateOf(value) {
  const d = new Date(value ?? NaN);
  return Number.isFinite(d.getTime()) ? d : null;
}
export const clock = (d) => `${d.getHours()}h${two(d.getMinutes())}`;
export const day = (d) => `${two(d.getDate())}/${two(d.getMonth() + 1)}`;
export const isToday = (d, now) => d.toDateString() === new Date(now).toDateString();

/** "há 12 min". A date slightly ahead of this clock reads as just now. */
export function ago(value, now) {
  const d = dateOf(value);
  if (!d) return 'em hora desconhecida';
  return `há ${span(now - d.getTime())}`;
}
function span(ms) {
  const min = Math.floor(ms / MIN);
  if (min < 1) return 'menos de 1 min';
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return plural(Math.floor(min / (24 * 60)), 'dia', 'dias');
}
/** From the start to the end of an ended agent; '' when the page did not see it start, or it paused in between. */
export function duracao(f) {
  const [from, to] = [dateOf(f.startedAt), dateOf(f.endedAt)];
  return from && to && to >= from ? span(to - from) : '';
}

/** "às 14h10", or with the day when it was not today. */
export function at(value, now) {
  const d = dateOf(value);
  if (!d) return '';
  return isToday(d, now) ? `às ${clock(d)}` : `em ${day(d)}, às ${clock(d)}`;
}

/* ---- The last step, as a sentence ---- */

const EDIT = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const READ = new Set(['Read', 'NotebookRead']);
export const mudouArquivo = (activity) => EDIT.has(activity?.tool);
const PLAIN = {
  Bash: 'Rodou um comando',
  PowerShell: 'Rodou um comando',
  Grep: 'Procurou no código',
  Glob: 'Procurou no código',
  WebSearch: 'Pesquisou na internet',
  WebFetch: 'Pesquisou na internet',
  Task: 'Chamou outro agente',
  Agent: 'Chamou outro agente',
};
const fileName = (path) => clean(path).split('/').pop();

/** "Usou Gmail", never the raw `mcp__…` name. A server known only by a code has no name worth showing. */
function mcpStep(tool) {
  const server = tool.split('__')[1] || '';
  const name = server.split('_').pop();
  return !name || /^[0-9a-f]{8}-[0-9a-f-]{20,}$/i.test(name) ? 'Usou um serviço externo' : `Usou ${name}`;
}

export function passoDe(activity) {
  const tool = clean(activity?.tool);
  if (!tool) return 'Ainda não vi nenhum passo';
  const file = fileName(activity.path);
  if (EDIT.has(tool)) return file ? `Mexeu em ${file}` : 'Mexeu num arquivo';
  if (READ.has(tool)) return file ? `Leu ${file}` : 'Leu um arquivo';
  if (tool === 'Bash' || tool === 'PowerShell') return capital(clean(activity.note)) || PLAIN[tool];
  if (tool.startsWith('mcp__')) return mcpStep(tool);
  return Object.hasOwn(PLAIN, tool) ? PLAIN[tool] : 'Usou uma ferramenta';
}

/** Working, but with no new step for a while. */
export const semPasso = (a, now) => isWorking(a) && now - (dateOf(a.activity?.at)?.getTime() ?? now) >= SLOW_MS;

/** Who was sent to build and only reads for a while. For who reviews, reading is the work. */
export const soLendo = (a, now) => isWorking(a) && a.role === 'builds' && now - (dateOf(a.readOnlySince)?.getTime() ?? now) >= SLOW_MS;

/** How long ago the last step was; from 10 minutes on it says that nothing new came. '' when no step was seen. */
export function quandoPasso(a, now) {
  const seen = dateOf(a.activity?.at);
  if (!seen) return '';
  if (semPasso(a, now)) return `sem passo novo ${ago(seen, now)}; pode ser um comando demorado`;
  return ago(seen, now);
}

/* ---- What the work is called ---- */

/** @returns {{ text: string, source: 'card' | 'dispatch' | 'goal' | 'file' | 'none' }} */
export function tituloDe(a, card = list(a?.cards)[0]) {
  if (card) return { text: clean(card.title) || String(card.id), source: 'card' };
  if (clean(a.title)) return { text: clean(a.title), source: 'dispatch' };
  if (clean(a.goal)) return { text: capital(clean(a.goal)), source: 'goal' };
  const file = fileName(a.activity?.path);
  if (file && EDIT.has(a.activity.tool)) return { text: `${isWorking(a) ? 'Mexendo' : 'Mexeu'} em ${file}`, source: 'file' };
  if (file) return { text: `${isWorking(a) ? 'Lendo' : 'Leu'} ${file}`, source: 'file' };
  return { text: 'Trabalho sem nome', source: 'none' };
}

/** What this agent was sent to do, when that says more than the title of the entry. */
export function parteDe(a, title) {
  const part = clean(a.title);
  return part && part.toLowerCase() !== title.trim().toLowerCase() ? part : '';
}
/** The aim of the dispatch, unless it is already the title. */
export const paraQue = (a, title) => (clean(a.goal).toLowerCase() === title.trim().toLowerCase() ? '' : clean(a.goal));

/** Two alike sent together: the text may be of the other. */
export const PROVAVEL = '<span class="t-selo" title="Dois agentes iguais começaram juntos: este texto pode ser do outro">provável</span>';
export const duvidoso = (a) => a.titleSure === false && Boolean(clean(a.title) || clean(a.goal));

/* ---- Who ---- */

/** The address of an agent. Only the code of an agent is its own everywhere; other codes repeat between projects. */
export const refOf = (a) => (String(a.id).startsWith('agent:') ? String(a.id) : `${a.project?.id}|${a.id}`);

/**
 * What the page keeps about each agent between two answers: its number among agents of the same name in the same project,
 * fixed until it leaves the list, and its cards and start, which the server no longer tells once the agent ends.
 * @param {Record<string, { n: number, twin: boolean, group: string, cards: { id: string, title: string }[], startedAt: string | null }>} previous
 */
export function lembrar(previous, live) {
  const running = [...list(live?.running)].sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  const next = Object.create(null);
  const last = new Map(); // group -> highest number in use
  for (const a of [...running, ...list(live?.finished)]) {
    const ref = refOf(a);
    const old = previous && Object.hasOwn(previous, ref) ? previous[ref] : null;
    if (!Number.isInteger(old?.n) || typeof old.group !== 'string') continue;
    next[ref] = { ...old };
    last.set(old.group, Math.max(last.get(old.group) ?? 0, old.n));
  }
  // A project that could not be read this time said nothing about its agents: what was known about them stays.
  const unread = list(live?.unreadable).map((p) => `${p.id}|`);
  for (const [ref, old] of Object.entries(previous ?? {})) {
    if (next[ref] || !Number.isInteger(old?.n) || typeof old.group !== 'string' || !unread.some((p) => old.group.startsWith(p))) continue;
    next[ref] = { ...old };
    last.set(old.group, Math.max(last.get(old.group) ?? 0, old.n));
  }
  for (const a of running) {
    const ref = refOf(a);
    const group = `${a.project?.id}|${a.agent}`;
    if (!next[ref]) {
      const n = (last.get(group) ?? 0) + 1;
      last.set(group, n);
      next[ref] = { n, twin: false, group };
    }
    next[ref].cards = list(a.cards).map((c) => ({ id: c.id, title: c.title }));
    next[ref].startedAt = a.resumedAt ? null : a.startedAt; // after a pause, start to end is not how long it took
  }
  const alive = new Map();
  for (const a of running) alive.set(next[refOf(a)].group, (alive.get(next[refOf(a)].group) ?? 0) + 1);
  for (const a of running) {
    const known = next[refOf(a)];
    known.twin ||= alive.get(known.group) > 1; // once told apart by a number, it keeps the number
  }
  return next;
}
export const lembrado = (known, a) => (known && Object.hasOwn(known, refOf(a)) ? known[refOf(a)] : null);

/** "@developer", or "@developer nº 2" when another one alike worked at the same time. */
export function nomeDe(a, known) {
  const k = lembrado(known, a);
  return `${escapeHtml(a.agent)}${k?.twin || a.number > 1 ? ` nº ${Number(a.number ?? k.n)}` : ''}`;
}

/** An ended agent with its cards and start, or the ones it had while this page watched it. A pause seen here leaves it without a start. */
export function comCartoes(f, known) {
  const k = lembrado(known, f);
  return { ...f, cards: list(f.cards).length ? f.cards : list(k?.cards), startedAt: k && k.startedAt !== undefined ? k.startedAt : f.startedAt ?? null };
}

/* ---- Pieces used by both ---- */

export function esperaDe(w) {
  if (!w) return '';
  const why = w.reason ? `: ${escapeHtml(w.reason)}` : '';
  if (w.who === 'user') return `<p class="t-voce">Espera você${why}</p>`;
  if (w.who === 'card') {
    const titles = list(w.cards).map((c) => `"${escapeHtml(c.title || c.id)}"`);
    return `<p>${titles.length > 1 ? 'Espera os cartões' : 'Espera o cartão'} ${titles.join(', ')}</p>`;
  }
  return `<p>Bloqueado${w.reason ? `: ${escapeHtml(w.reason)}` : ''}</p>`;
}

const MAX_BAR = 24; // more pieces than this and none can be seen
/** One piece for each criterion. "Marcado", not "provado": the window tells, one by one, which have no proof. */
export function criteriosDe(card) {
  if (!card.acTotal) return '<p class="t-medio">O cartão não tem critérios</p>';
  const bar = card.acTotal > MAX_BAR ? '' : `<div class="t-pano" aria-hidden="true">${Array.from({ length: card.acTotal }, (_, i) => `<i${i < card.acDone ? ' class="t-feito"' : ''}></i>`).join('')}</div>`;
  return `<p><span class="t-medio">Critérios do cartão:</span> <strong>${card.acDone} de ${plural(card.acTotal, 'marcado', 'marcados')}</strong></p>${bar}`;
}

const RESULTADO = {
  DONE: 'Terminou',
  DONE_WITH_CONCERNS: 'Terminou com ressalvas',
  NEEDS_HELP: 'Parou e pediu ajuda',
  BLOCKED: 'Parou, bloqueado',
};
export const resultadoDe = (f) => (Object.hasOwn(RESULTADO, f.status) ? RESULTADO[f.status] : 'Terminou sem dizer o resultado');

/** The question an ended agent left. Some write "nenhuma" where there is no question. */
export const pergunta = (f) => {
  const text = typeof f.userDecision === 'string' ? f.userDecision.trim() : '';
  return /^(none|nenhuma?|n\/a|não há|-+)[.\s]*$/i.test(text) ? '' : text;
};

/** Buttons that act on a run of this hub, in the open project. Anywhere else they would fail, so they are not there. */
export function botoesDaExecucao(a, { activeProjectId, writeDisabled }) {
  if (a.origin !== 'hub' || !a.runId || !activeProjectId || a.project?.id !== activeProjectId) return '';
  const run = (action) => `data-action="${action}" data-run-id="${escapeHtml(a.runId)}" data-foco="${escapeHtml(`${refOf(a)}|${action}`)}"`;
  const who = escapeHtml(a.agent);
  return `<div class="t-acoes"><button type="button" class="t-b" ${run('focus-run')} aria-label="Ver registro de ${who}">Ver registro</button>
    <button type="button" class="t-b" ${run('stop-run')} aria-label="Parar ${who}" data-write-control="true"${writeDisabled ? ' disabled' : ''}>Parar</button></div>${writeDisabled ? '<p class="t-medio">Parar está desligado: o Hub não consegue gravar agora.</p>' : ''}`;
}
