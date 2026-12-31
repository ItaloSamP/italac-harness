// Board keeper: says, for every open card, why it is where it is, what is missing, who acts and what to do.
// Pure functions over the task list. Fixes that need no judgement come as `fix`; the tracker applies them.
// Zero dependencies — Node.js v24 native ESM.

import { indexFamilies } from './families.mjs';
import {
  READ_ONLY_AGENTS,
  findFileOverlaps,
  findUnmetDependencies,
  getRequiredReviewers,
  localDay,
} from './state-machine.mjs';

/** Files line written by earlier hub versions in every card created without files, whatever the project. */
const FAKE_DEFAULT_FILE = 'hub/lib/store.mjs';
export const FILES_TBD = 'TBD: @tech-lead define ao detalhar a tarefa (/blueprint)';
/** Written in a section nobody filled, instead of invented text. */
export const TEXT_TBD = 'TBD: ainda não foi escrito';

const ORDER = [
  'invalid', 'duplicate', 'empty', 'dep_superseded', 'dep_missing', 'dep_cancelled', 'dep_cycle', 'files_fake', 'files_pending',
  'no_agent', 'wrong_agent', 'blocked', 'file_conflict', 'dep_waiting', 'claimed', 'scheduled', 'stale', 'review', 'commit', 'working', 'ready',
];

const ERRORS = [
  [/^missing "## Status:" line/, 'Falta a linha de status'],
  [/^status "(.+)" is not in the state machine/, 'O status "$1" não existe'],
  [/^missing section "## (.+)"/, 'Falta a seção $1'],
  [/^section "## (.+)" is empty/, 'A seção $1 está vazia'],
  [/^section "## (.+)" still has a template placeholder/, 'A seção $1 ainda tem texto do modelo'],
  [/^no acceptance criteria/, 'Não há critérios de aceite'],
  [/^AC has an unresolved marker/, 'Um critério de aceite ainda está em aberto'],
  [/^no external oracle named/, 'Falta dizer o que prova o resultado (Proof)'],
  [/^"## Files" lists no files/, 'Nenhum arquivo listado em Files'],
  [/^"## Files" is TBD/, 'Os arquivos ainda não foram definidos'],
  [/^file (.+) is in two slices/, 'O arquivo $1 está em duas fatias'],
  [/^status is (.+) but an AC is unchecked/, 'Está em $1 com critério de aceite sem marcar'],
  [/^status is (.+) but an AC has no evidence/, 'Está em $1 com critério de aceite sem evidência'],
];

export function explainError(error) {
  const text = String(error || '');
  for (const [re, pt] of ERRORS) {
    const m = text.match(re);
    if (m) return pt.replace('$1', m[1] || '');
  }
  return text;
}

const normTitle = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const refToId = (ref) => String(ref || '').trim().replace(/^.*\//, '').replace(/\.md$/, '');

/** Ids on a dependency cycle that includes `start`; empty when there is none. */
function cycleOf(start, byId) {
  const seen = new Set();
  const walk = (id, path) => {
    for (const dep of byId.get(id)?.meta?.dependsOn || []) {
      if (dep === start) return [...path, id];
      if (seen.has(dep)) continue;
      seen.add(dep);
      const found = walk(dep, [...path, id]);
      if (found.length) return found;
    }
    return [];
  };
  return walk(start, []);
}

/**
 * @param {{ tasks: any[], tracking?: Map<string, any>, today?: string, fileExists?: (path: string) => boolean }} input
 * @returns {{ taskId: string, code: string, kind: 'fix'|'ask'|'work'|'wait'|'ok', why: string, missing: string, who: string,
 *   action: string, options: {action: string, label: string, dep?: string}[], fix: object|null, others: string[] }[]}
 */
export function diagnose({ tasks, tracking = new Map(), today = localDay(), fileExists = () => true }) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const open = tasks.filter((t) => !t.meta?.archived && !['COMMITTED', 'SHIPPED', 'CANCELLED', 'SUPERSEDED'].includes(t.status));
  const { mains } = indexFamilies(tasks);
  const firstByTitle = new Map();
  for (const t of [...open].sort((a, b) => String(a.meta?.createdAt || '').localeCompare(String(b.meta?.createdAt || '')) || a.id.localeCompare(b.id))) {
    const key = normTitle(t.title);
    if (key && !firstByTitle.has(key)) firstByTitle.set(key, t);
  }
  const name = (id) => byId.get(id)?.title || id;

  return open.map((task) => {
    // Nobody works on a main card, its subtasks say what is missing. Only an error in its own file is still told here.
    if (mains.has(task.id) && task.valid !== false) {
      return { taskId: task.id, code: 'ready', kind: 'ok', why: 'Agrupa outros cards.', missing: 'Nada', who: 'Hub', action: 'Nenhuma', options: [], fix: null, fixCode: null, fixSummary: null, others: [] };
    }
    const meta = task.meta || {};
    const found = [];
    const add = (code, kind, why, missing, who, action, extra = {}) => found.push({ code, kind, why, missing, who, action, options: [], fix: null, ...extra });
    const planning = task.status === 'PLANNING';
    const agent = meta.schedule?.agent || meta.assignee || null;
    const openAcs = (task.acceptanceCriteria || []).filter((a) => !a.done || !a.evidence).length;
    const archive = { action: 'archive-task', label: 'Arquivar' };

    if (task.valid === false) {
      const list = (task.validationErrors || []).map(explainError);
      const fromPm = /critério|Proof/i.test(list.join(' '));
      add('invalid', 'work', `O arquivo do card tem ${list.length} ${list.length === 1 ? 'erro' : 'erros'}.`, list.slice(0, 3).join('. '),
        fromPm ? '@product-manager' : '@tech-lead', 'Completar o arquivo do card');
    }

    const twin = firstByTitle.get(normTitle(task.title));
    if (twin && twin.id !== task.id) {
      add('duplicate', 'ask', `Tem o mesmo título de ${twin.id}.`, 'Saber qual dos dois vale', 'Você', 'Arquivar este card, ou mudar o título se for outro trabalho', { options: [archive] });
    }
    const problem = String(task.problem || '').trim();
    // The second one is what earlier hub versions wrote in every card created from a title.
    if (/^TBD\b/.test(problem) || problem === `Entregar "${task.title}" com escopo fechado e verificação automatizada.`) {
      add('empty', 'ask', 'Ninguém escreveu ainda o problema deste card.', `O problema${/^TBD\b/.test(String(task.proof || '').trim()) ? ', a prova' : ''} e um critério de aceite reais`, 'Você ou @product-manager', 'Descrever o problema, ou arquivar', { options: [archive] });
    }

    const deps = Array.isArray(meta.dependsOn) ? meta.dependsOn : [];
    for (const dep of deps) {
      const target = byId.get(dep);
      const drop = { options: [{ action: 'keeper-drop-dep', label: 'Remover dependência', dep }] };
      if (!target) add('dep_missing', 'ask', `Depende de ${dep}, que não existe.`, 'O card certo, ou nenhum', 'Você ou @tech-lead', 'Trocar ou remover a dependência', drop);
      else if (target.status === 'CANCELLED') add('dep_cancelled', 'ask', `Depende de "${target.title}", que foi cancelado.`, 'Decidir se ainda faz sentido', 'Você ou @product-manager', 'Remover a dependência, ou arquivar este card', { options: [...drop.options, archive] });
      else if (target.status === 'SUPERSEDED') {
        const next = refToId(target.supersededBy);
        const valid = byId.has(next) && next !== task.id;
        add('dep_superseded', valid ? 'fix' : 'ask', `Depende de "${target.title}", que foi substituído.`, valid ? 'Nada' : 'O card que o substituiu', valid ? 'Hub' : 'Você ou @tech-lead',
          valid ? `Apontar para "${name(next)}"` : 'Trocar ou remover a dependência',
          valid ? { fix: { dependsOn: [...new Set(deps.map((d) => (d === dep ? next : d)))] }, fixSummary: `Dependência trocada: ${dep} foi substituído por ${next}` } : drop);
      }
    }

    if (planning) {
      const cycle = cycleOf(task.id, byId);
      if (cycle.length) add('dep_cycle', 'ask', `Dependência em círculo com ${cycle.filter((id) => id !== task.id).map(name).slice(0, 3).join(', ') || 'ele mesmo'}.`, 'Quebrar o círculo', 'Você ou @tech-lead', 'Remover uma das dependências',
        { options: deps.filter((d) => cycle.includes(d) || d === task.id).slice(0, 1).map((dep) => ({ action: 'keeper-drop-dep', label: 'Remover dependência', dep })) });
      if (task.files?.length === 1 && task.files[0] === FAKE_DEFAULT_FILE && !fileExists(FAKE_DEFAULT_FILE)) {
        add('files_fake', 'fix', 'O arquivo listado é um texto padrão, não deste projeto.', 'Nada', 'Hub', 'Marcar os arquivos como a definir', { fix: { files: [FILES_TBD] }, fixSummary: 'Arquivo padrão trocado por "a definir"' });
      }
      if (task.filesPending) add('files_pending', 'work', 'Planejado, falta detalhar os arquivos.', task.filesPending, (task.filesPending.match(/@[a-z-]+/) || ['@tech-lead'])[0], 'Preencher "Arquivos em escopo" no card');
      if (!mains.has(task.id)) {
        if (!agent) add('no_agent', 'ask', 'Ninguém é responsável.', 'Um agente', 'Você ou @tech-lead', 'Escolher o agente');
        else if (READ_ONLY_AGENTS.has(agent) || agent === '@committer') add('wrong_agent', 'ask', `${agent} não constrói.`, 'Um agente que escreve', 'Você ou @tech-lead', 'Trocar o agente');
      }
      const clash = findFileOverlaps(task, tasks)[0];
      if (clash) {
        const holder = byId.get(clash.taskId);
        const running = holder?.status === 'IN_PROGRESS';
        add('file_conflict', 'wait', `Usa os mesmos arquivos que "${clash.title}", que ainda não foi gravado.`, 'O outro card ser gravado', holder?.meta?.assignee || clash.taskId, running ? 'Nenhuma: libera quando ele for gravado' : `Revisar ou gravar "${clash.title}"`);
      }
      const waiting = findUnmetDependencies(task, tasks).filter((u) => !['MISSING', 'CANCELLED', 'SUPERSEDED'].includes(u.status));
      if (waiting.length) {
        const first = byId.get(waiting[0].taskId);
        add('dep_waiting', 'wait', `Espera ${waiting.length === 1 ? `"${waiting[0].title}"` : `${waiting.length} cards, o primeiro é "${waiting[0].title}"`}.`, 'A entrega ser comitada', first?.meta?.assignee || waiting[0].taskId, 'Nenhuma: libera sozinho');
      }
      if (meta.schedule?.day > today) add('scheduled', 'wait', `Agendado para ${meta.schedule.day}.`, 'O dia chegar', agent || 'Você', 'Nenhuma, ou antecipar na Agenda');
    }

    if (task.lock) add('claimed', 'wait', `${task.lock.agent} está com o card.`, 'O agente terminar', task.lock.agent, 'Nenhuma');
    if (task.status === 'BLOCKED') {
      add('blocked', meta.blockedNeedsUser ? 'ask' : 'work', task.blockedReason || 'Bloqueado sem motivo escrito.', 'Resolver o motivo', meta.blockedNeedsUser ? 'Você' : agent || '@tech-lead', 'Resolver e desbloquear');
    }
    if (tracking.get(task.id)?.stale) add('stale', 'ask', 'Nada aconteceu neste card desde a última atividade.', 'Saber se o trabalho continua', agent || 'Você', 'Retomar, bloquear com motivo ou devolver ao planejamento');
    if (task.status === 'IN_REVIEW') {
      const pending = getRequiredReviewers(meta).filter((r) => !(meta.reviewersApproved || []).includes(r));
      add('review', 'work', pending.length ? `Espera a revisão de ${pending.join(', ')}.` : 'Revisões aprovadas.', openAcs ? `Evidência em ${openAcs} ${openAcs === 1 ? 'critério' : 'critérios'} de aceite` : 'Nada além da revisão', pending[0] || agent || '@committer', pending.length ? 'Revisar' : 'Mover para Pronto');
    }
    if (task.status === 'READY_TO_COMMIT') add('commit', 'work', 'Pronto para comitar.', 'Nada', '@committer', 'Comitar');
    if (!found.length) {
      if (planning) add('ready', 'ok', 'Pode começar.', 'Nada', agent, 'Executar');
      else add('working', 'ok', 'Em andamento.', openAcs ? `${openAcs} ${openAcs === 1 ? 'critério' : 'critérios'} de aceite com evidência` : 'Nada', agent || 'Hub', 'Nenhuma');
    }

    found.sort((a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code));
    const [main, ...rest] = found;
    const fixing = found.find((f) => f.fix);
    return { taskId: task.id, ...main, fix: fixing?.fix || null, fixCode: fixing?.code || null, fixSummary: fixing?.fixSummary || null, others: rest.map((f) => f.why) };
  });
}
