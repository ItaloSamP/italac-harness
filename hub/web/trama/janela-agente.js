/**
 * Trama: the window of a work, opened from "Execuções". One window for the card and everybody on it, or for an agent without a card.
 * Pure functions: the same answer of GET /api/live the list reads, plus the code of the agent that was asked for.
 */

import { escapeHtml } from '../components.js';
import { marca } from './marcas.js';
import {
  PROVAVEL, ago, at, botoesDaExecucao, comCartoes, criteriosDe, duvidoso, esperaDe, isWorking, list, nomeDe, paraQue, parteDe, passoDe, pergunta,
  quandoPasso, refOf, resultadoDe, tituloDe,
} from './trabalho.js';

const HASH = '#agente=';
export const agentAddress = (ref) => HASH + encodeURIComponent(ref);
/** The agent named in the address of the page, or null. */
export function agentInAddress(hash) {
  if (!String(hash).startsWith(HASH)) return null;
  try {
    return decodeURIComponent(hash.slice(HASH.length)) || null;
  } catch {
    return null; // an address cut in half
  }
}

const shell = (title, body, foot = '') => `<section class="modal trama t-janela" role="dialog" aria-modal="true" aria-labelledby="t-janela-titulo">
  <header class="t-topo"><h2 id="t-janela-titulo">${title}</h2><button type="button" class="t-b t-b0" data-action="close-modal" data-foco="fechar" data-autofocus="true">Fechar</button></header>
  <div class="t-corpo" tabindex="-1">${body}</div>${foot}</section>`;

function arquivo(activity) {
  if (!activity?.path) return '';
  const path = escapeHtml(activity.path);
  return `<p class="t-arquivo"><span class="t-mono">${path}</span> <button type="button" class="t-lk" data-action="copy-text" data-copy="${path}" data-foco="copia|${path}" aria-label="Copiar o caminho ${path}">Copiar caminho</button></p>`;
}

function agora(a, opts) {
  const when = quandoPasso(a, opts.now);
  const step = `<p class="t-medio">Último passo</p><p class="t-grande">${escapeHtml(passoDe(a.activity))}</p>${when ? `<p class="t-medio">${when.charAt(0).toUpperCase()}${when.slice(1)}</p>` : ''}${arquivo(a.activity)}`;
  const quiet = isWorking(a) ? '' : `<p><strong>Sem sinal ${ago(a.lastSignalAt, opts.now)}.</strong> Pode ter terminado sem avisar.</p>`;
  return `${quiet}${step}`;
}

function resultado(f) {
  return `<p class="t-grande">${resultadoDe(f)}</p>${f.summary ? `<p>${escapeHtml(f.summary)}</p>` : ''}
    <p class="t-medio">Dito pelo agente. O Hub não conferiu o resultado.</p>
    ${pergunta(f) ? `<div class="t-pergunta"><p class="t-voce">Pergunta para você</p><p>${escapeHtml(pergunta(f))}</p><p class="t-medio">Responda na conversa em que ele foi chamado: o Hub não leva a resposta.</p></div>` : ''}`;
}

function tempos(a, now) {
  if (a.endedAt) return `terminou ${at(a.endedAt, now)}`;
  const back = a.resumedAt ? `, voltou ${ago(a.resumedAt, now)}` : '';
  return `começou ${at(a.startedAt, now)}, ${ago(a.startedAt, now)}${back}${a.origin === 'hub' ? ' · pelo Hub' : ''}`;
}

function agente(a, title, opts) {
  const part = parteDe(a, title);
  const aim = paraQue(a, title);
  const noStop = a.origin === 'hub' && a.project?.id !== opts.activeProjectId ? `<p class="t-medio">Abra o projeto ${escapeHtml(a.project?.name)} para ver o registro ou parar.</p>` : '';
  return `<li class="t-ficha"><h3><span class="t-mk" style="--m:url('${marca(a.agent)}')" aria-hidden="true"></span>${nomeDe(a, opts.known)}</h3>
    <p class="t-medio">${tempos(a, opts.now)}</p>
    ${part ? `<p><strong>Parte:</strong> ${escapeHtml(part)}</p>` : ''}${aim ? `<p><strong>Para quê:</strong> ${escapeHtml(aim)}</p>` : ''}
    ${duvidoso(a) ? `<p class="t-medio">${PROVAVEL} Dois agentes iguais começaram juntos: este texto pode ser do outro.</p>` : ''}
    <div class="t-agora">${a.endedAt ? resultado(a) : agora(a, opts)}</div>
    ${botoesDaExecucao(a, opts)}${noStop}</li>`;
}

function cartao(card, project, repeated, opts) {
  const mine = project?.id === opts.activeProjectId;
  const name = escapeHtml(project?.name);
  const open = list(card.missing);
  const target = mine ? 'data-action="open-task"' : `data-action="open-project-task" data-workspace-id="${escapeHtml(project?.id)}"`;
  const facts = card.acTotal === undefined ? '' : `${criteriosDe(card)}${open.length ? `<h4>O que falta</h4><ul class="t-faltam">${open.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : ''}${esperaDe(card.waitingFor)}`;
  return `<section class="t-cartao"><h3>${repeated ? 'Cartão' : escapeHtml(card.title || card.id)}</h3>${facts}
    <button type="button" class="t-b" ${target} data-task-id="${escapeHtml(card.id)}" data-foco="${escapeHtml(`cartao|${card.id}`)}">${mine ? 'Abrir o cartão' : `Abrir em ${name}`}</button>
    ${mine ? '' : `<p class="t-medio">Abrir em ${name} troca o projeto aberto.</p>`}</section>`;
}

/**
 * @param {object|null} live answer of GET /api/live
 * @param {string} ref what `refOf` gives for the agent
 * @param {{ now: number, activeProject?: { id: string }|null, error?: unknown, writeDisabled?: boolean, known?: object }} options
 */
export function renderJanelaAgente(live, ref, options) {
  const opts = { ...options, activeProjectId: options.activeProject?.id ?? null };
  if (!live) {
    return shell('Execuções', `<p role="status">${opts.error ? 'Não consegui ver quem está trabalhando. Vou tentar de novo em instantes.' : 'Vendo quem está trabalhando…'}</p>`);
  }
  const everyone = [...list(live.running), ...list(live.finished).map((f) => comCartoes(f, opts.known))];
  const asked = everyone.find((a) => refOf(a) === ref);
  if (!asked) return shell('Este agente não está mais na lista', '<p>Ele terminou sem deixar um resultado, ou terminou há mais de 24 horas.</p>');

  const cardIds = new Set(list(asked.cards).map((c) => c.id));
  const partners = everyone.filter((a) => a !== asked && a.project?.id === asked.project?.id && list(a.cards).some((c) => cardIds.has(c.id)));
  const agents = [asked, ...partners];
  // What an ended agent remembers of a card is only its name; who is still on it knows the rest.
  const fresh = new Map(list(live.running).filter((a) => a.project?.id === asked.project?.id).flatMap((a) => list(a.cards)).map((c) => [c.id, c]));
  const cards = list(asked.cards).map((c) => fresh.get(c.id) || c);
  const title = tituloDe(asked, cards[0]).text;
  const terminal = agents.some((a) => !a.endedAt && a.origin !== 'hub');
  const stale = opts.error ? `<p class="t-velho" role="status">${opts.loadedAt ? `Atualizado ${at(opts.loadedAt, opts.now)}. ` : ''}Não consegui atualizar agora.</p>` : '';
  return shell(escapeHtml(title), `${stale}<p class="t-medio">Projeto ${escapeHtml(asked.project?.name)}${cards.length ? '' : ' · sem cartão'}</p>
    <div class="t-duas${cards.length ? '' : ' t-uma'}"><ul>${agents.map((a) => agente(a, title, opts)).join('')}</ul>
    ${cards.length ? `<div>${cards.map((c, i) => cartao(c, asked.project, i === 0, opts)).join('')}</div>` : ''}</div>`,
  terminal ? '<footer class="t-pe t-medio">Aberto num terminal: para parar ou responder, vá até ele. O Hub não consegue.</footer>' : '');
}
