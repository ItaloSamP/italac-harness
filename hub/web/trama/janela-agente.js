/**
 * Trama: the window of a work, opened from "Execuções": the briefing behind one line of the list. One window for the card and everybody on it,
 * or for an agent without a card. A block without anything to say is not there.
 * Pure functions: the same answer of GET /api/live the list reads, plus the code of the agent that was asked for.
 */

import { escapeHtml } from '../components.js';
import { marca } from './marcas.js';
import {
  PROVAVEL, ago, at, botoesDaExecucao, comCartoes, criteriosDe, duracao, duvidoso, esperaDe, isWorking, list, mudouArquivo, nomeDe, paraQue, parteDe,
  passoDe, pergunta, quandoPasso, refOf, resultadoDe, soLendo, tituloDe,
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

const bloco = (title, html) => (html ? `<section class="t-parte"><h3>${title}</h3>${html}</section>` : '');

/** What the work is for: the aim given to the agent, or the problem told by the card. */
function proposito(asked, card, title) {
  const aim = paraQue(asked, title);
  if (aim) return { text: aim, html: `<p>${escapeHtml(aim)}${duvidoso(asked) ? ` ${PROVAVEL}` : ''}</p>` };
  return { text: '', html: card?.problem ? `<p>${escapeHtml(card.problem)}</p>` : '' };
}

function tempos(a, now) {
  if (a.endedAt) {
    const took = duracao(a);
    return `terminou ${at(a.endedAt, now)}${took ? `, levou ${took}` : ''}`;
  }
  const back = a.resumedAt ? `, voltou ${ago(a.resumedAt, now)}` : '';
  return `começou ${at(a.startedAt, now)}, ${ago(a.startedAt, now)}${back}${a.origin === 'hub' ? ' · pelo Hub' : ''}`;
}

/** Who it is, its part, and its aim when the window did not say it yet. */
function agente(a, title, said, body, opts) {
  const aim = paraQue(a, title);
  const facts = [['Parte', parteDe(a, title)], ['Para quê', aim.toLowerCase() === said.toLowerCase() ? '' : aim]].filter(([, says]) => says);
  return `<li class="t-ficha"><h4><span class="t-mk" style="--m:url('${marca(a.agent)}')" aria-hidden="true"></span>${nomeDe(a, opts.known)}</h4>
    ${facts.map(([name, says]) => `<p><strong>${name}:</strong> ${escapeHtml(says)}${duvidoso(a) ? ` ${PROVAVEL}` : ''}</p>`).join('')}
    ${body}<p class="t-medio">${tempos(a, opts.now)}</p></li>`;
}

const nomes = (paths) => paths.map((p) => escapeHtml(p.split('/').pop())).join(', ');

/** Up to three steps before the last one, without saying the same twice. */
function antes(a) {
  const [last, ...before] = [...new Set(list(a.steps).map(passoDe))];
  return last && before.length ? `<p class="t-medio">Antes: ${before.slice(0, 3).map(escapeHtml).join('; ')}</p>` : '';
}

function agora(a, opts) {
  const when = quandoPasso(a, opts.now);
  const quiet = isWorking(a) ? '' : `<p><strong>Sem sinal ${ago(a.lastSignalAt, opts.now)}.</strong> Pode ter terminado sem avisar.</p>`;
  return `${quiet}<p>${a.activity?.tool ? '<strong>Último passo:</strong> ' : ''}${escapeHtml(passoDe(a.activity))}${when ? `<span class="t-medio">, ${when}</span>` : ''}</p>${antes(a)}
    ${soLendo(a, opts.now) ? `<p><strong>Só lendo ${ago(a.readOnlySince, opts.now)}</strong>, sem mudar nada.</p>` : ''}
    ${list(a.sameFiles).map((o) => `<p><strong>Mudou o mesmo arquivo que ${escapeHtml(o.agent)}${o.number > 1 ? ` nº ${Number(o.number)}` : ''}:</strong> ${nomes(list(o.files))}</p>`).join('')}`;
}

/** What the hub itself saw of the files the agent listed; null when it had nothing to check. */
const conferido = (f) => (f.confirmed === true ? 'O Hub viu mudança nos arquivos que ele citou.'
  : f.confirmed === false ? 'O Hub não viu mudança nos arquivos que ele citou.' : 'O Hub não conferiu.');

function resultado(f) {
  return `<p class="t-grande">${resultadoDe(f)}</p>${f.summary ? `<p>${escapeHtml(f.summary)}</p>` : ''}${list(f.needs).length ? `<p><strong>Pediu ajuda de:</strong> ${f.needs.map(escapeHtml).join(', ')}</p>` : ''}
    <p class="t-medio">Dito pelo agente. ${conferido(f)}${f.filesOutside > 0 ? ` Citou ${Number(f.filesOutside)} fora do projeto.` : ''}${f.filesHidden > 0 ? ` Escondi o nome de ${Number(f.filesHidden)}: parece ter dado privado.` : ''}</p>
    ${pergunta(f) ? `<div class="t-pergunta"><p class="t-voce">Pergunta para você</p><p>${escapeHtml(pergunta(f))}</p><p class="t-medio">Responda na conversa em que ele foi chamado: o Hub não leva a resposta.</p></div>` : ''}`;
}

const itens = (title, texts, extra = '') => (texts.length ? `<h4>${title}</h4><ul class="t-faltam${extra}">${texts.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : '');

/** What is open comes before what is done. An ended agent may remember only the name of its card: then there is nothing to say. */
function criterios(card, several, running) {
  if (card.acTotal === undefined) return '';
  const ready = card.status === 'IN_PROGRESS' && card.acTotal && card.acDone >= card.acTotal && running.length
    ? `<p>Pronto para revisão quando ${running.length > 1 ? 'os agentes terminarem' : `${escapeHtml(running[0].agent)} terminar`}</p>` : '';
  return `<div class="t-cartao">${several ? `<p><strong>${escapeHtml(card.title || card.id)}</strong></p>` : ''}${criteriosDe(card)}${ready}${esperaDe(card.waitingFor)}
    ${itens('Falta', list(card.missing))}${itens('Feito', list(card.criteria).filter((c) => c.state !== 'open').map((c) => (c.state === 'claimed' ? `${c.text} (sem prova escrita)` : c.text)), ' t-medio')}</div>`;
}

/** Folded: paths are for who wants to go to the code. A path is said once, by the strongest thing known about it. */
function arquivos(agents) {
  const said = new Set();
  const only = (paths) => [...new Set(paths)].filter((p) => p && !said.has(p) && said.add(p));
  const last = (changed) => agents.map((a) => a.activity).filter((s) => s?.path && mudouArquivo(s) === changed).map((s) => s.path);
  const all = (field) => agents.flatMap((a) => list(a[field]));
  const groups = [
    ['Mudou', only([...all('filesWritten'), ...last(true)])],
    ['Entregou', only(all('filesFound'))],
    ['Citou, mas não encontrei', only(all('filesMissing'))],
    ['Só leu', only([...all('filesRead'), ...last(false)])],
  ].filter(([, paths]) => paths.length);
  if (!groups.length) return '';
  const line = (path) => `<li><span class="t-mono">${escapeHtml(path)}</span> <button type="button" class="t-lk" data-action="copy-text" data-copy="${escapeHtml(path)}" data-foco="${escapeHtml(`copia|${path}`)}" aria-label="Copiar o caminho ${escapeHtml(path)}">Copiar caminho</button></li>`;
  return `<details class="t-parte t-recolhe" data-grupo="arquivos"><summary data-foco="arquivos">Arquivos (${said.size})</summary>${groups.map(([name, paths]) => `<h4>${name}</h4><ul>${paths.map(line).join('')}</ul>`).join('')}</details>`;
}

/** The card, and what can be done to a run of this hub. */
function acoes(cards, project, running, opts) {
  const mine = project?.id === opts.activeProjectId;
  const name = escapeHtml(project?.name);
  const target = mine ? 'data-action="open-task"' : `data-action="open-project-task" data-workspace-id="${escapeHtml(project?.id)}"`;
  const open = cards.map((c, i) => `<button type="button" class="t-b" ${target} data-task-id="${escapeHtml(c.id)}" data-foco="${escapeHtml(`cartao|${c.id}`)}">${mine ? 'Abrir o cartão' : `Abrir em ${name}`}${i ? `: ${escapeHtml(c.title || c.id)}` : ''}</button>`).join('');
  const runs = running.map((a) => [a, botoesDaExecucao(a, opts)]).filter(([, html]) => html);
  const notes = [
    cards.length && !mine ? `Abrir em ${name} troca o projeto aberto.` : '',
    !mine && running.some((a) => a.origin === 'hub') ? `Abra o projeto ${name} para ver o registro ou parar.` : '',
  ].filter(Boolean);
  if (!open && !runs.length && !notes.length) return '';
  return `<div class="t-parte t-fazer">${open ? `<div class="t-acoes">${open}</div>` : ''}${runs.map(([a, html]) => `<div>${runs.length > 1 ? `<p class="t-medio">${nomeDe(a, opts.known)}</p>` : ''}${html}</div>`).join('')}${notes.map((n) => `<p class="t-medio">${n}</p>`).join('')}</div>`;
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
  // The line of the work counts the cards of everybody on it: those of who was asked for come first.
  const cards = [...new Map(agents.flatMap((a) => list(a.cards)).map((c) => [c.id, fresh.get(c.id) || c])).values()];
  const title = tituloDe(asked, cards[0]).text;
  const running = agents.filter((a) => !a.endedAt);
  const ended = agents.filter((a) => a.endedAt);
  const aim = proposito(asked, cards[0], title);
  const people = (who, body) => (who.length ? `<ul>${who.map((a) => agente(a, title, aim.text, body(a, opts), opts)).join('')}</ul>` : '');
  const terminal = running.some((a) => a.origin !== 'hub');
  const stale = opts.error ? `<p class="t-velho" role="status">${opts.loadedAt ? `Atualizado ${at(opts.loadedAt, opts.now)}. ` : ''}Não consegui atualizar agora.</p>` : '';
  return shell(escapeHtml(title), `${stale}<p class="t-medio">Projeto ${escapeHtml(asked.project?.name)}${cards.length ? '' : ' · sem cartão'}</p>
    ${bloco('Para quê', aim.html)}
    ${bloco('Agora', people(running, agora))}
    ${bloco('Feito e falta', cards.map((c) => criterios(c, cards.length > 1, running)).join(''))}
    ${bloco('Resultado', people(ended, resultado))}
    ${arquivos(agents)}
    ${acoes(cards, asked.project, running, opts)}`,
  terminal ? '<footer class="t-pe t-medio">Aberto num terminal: para parar ou responder, vá até ele. O Hub não consegue.</footer>' : '');
}
