// Improvement loop: harness incidents (from the harness and from the projects that use it) become cards of the
// harness project, and each card shows whether its fix reached every project.
// A flaw in a product never comes through here: that is a card of the product, decided by its PM agent.
// Zero dependencies — Node.js v24 native ESM.

import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { checkDrift, hasHarnessCopy, includesFix, isOwnedPath, lastSyncs, targetKey } from './drift.mjs';
import { FILES_TBD } from './keeper.mjs';
import { redactSecrets } from './runner.mjs';
import { scopeMatch } from './scope.mjs';
import { StoreError, createStore } from './store.mjs';

export const IMPROVEMENT_LABEL = 'melhoria';
const KEY_RE = /^[a-z0-9][a-z0-9-]{1,80}$/;
const DONE = new Set(['COMMITTED', 'SHIPPED']);
const marker = (key) => `Incidente: ${key}`;
const keyOf = (task) => (String(task.source || '').match(/^Incidente: ([a-z0-9-]+)$/m) || [])[1] || null;
export const isImprovement = (task) => (task.meta?.labels || []).includes(IMPROVEMENT_LABEL);

/** Projects with an installed copy of the harness. A worktree of the harness has its selftest, which is never installed. */
export const targetsOf = (harnessRoot, workspaces) =>
  workspaces.filter((w) => targetKey(w.path) !== targetKey(harnessRoot) && hasHarnessCopy(w.path) && !existsSync(join(w.path, 'evals', 'scripts', 'selftest.mjs')));

/** Drift of every target, with the last recorded proof. */
export function targetStates(harnessRoot, workspaces) {
  const syncs = lastSyncs(harnessRoot);
  return targetsOf(harnessRoot, workspaces).map((w) => {
    const drift = checkDrift(harnessRoot, w.path);
    const last = syncs.get(targetKey(w.path)) || null;
    return {
      name: w.name, path: w.path, ...drift,
      lastSync: last ? { ok: last.ok === true, validatorExit: last.validatorExit ?? null, commit: last.commit ?? null, finishedAt: last.finishedAt } : null,
      command: `node scripts/sync-harness.mjs --target '${w.path.replaceAll("'", "''")}'`,
    };
  });
}

/**
 * State of one improvement card in one target: pending | in_sync | conflict | not_applicable.
 * `proves(commit, files)`: does a run at that harness commit include the fix?
 */
export function cardStateIn(task, target, proves) {
  const scoped = (task.files || []).filter(isOwnedPath);
  if (task.files?.length && !scoped.length) return 'not_applicable'; // for example, only hub/ files: they are not installed in projects
  const hit = target.files.filter((f) => scopeMatch(scoped, f.path) >= 0 || (f.from && scopeMatch(scoped, f.from) >= 0));
  if (hit.some((f) => f.kind === 'changed_in_target')) return 'conflict';
  if (!DONE.has(task.status) || !scoped.length || hit.length) return 'pending';
  return target.lastSync?.ok && proves(target.lastSync.commit, scoped) ? 'in_sync' : 'pending';
}

/** Last recorded run of each gate of the harness: Map name -> result written by scripts/gate.mjs. */
function lastGateRuns(harnessRoot) {
  const out = new Map();
  try {
    for (const line of readFileSync(join(harnessRoot, '.specs', 'logs', 'gate-results.jsonl'), 'utf8').split('\n').slice(-500)) {
      try {
        const r = JSON.parse(line);
        if (typeof r?.gate === 'string') out.set(r.gate, r);
      } catch {
        // skip a torn line
      }
    }
  } catch {
    // no gate ran yet
  }
  return out;
}

/** Everything still missing to close the card, and its state in each target. A proof counts only when it ran on the fix. */
function cardProof(task, { harnessRoot, gates, runs, targets }) {
  const memo = new Map(); // gates and targets usually share one commit
  const proves = (commit, files) => {
    const key = JSON.stringify([commit, files]);
    if (!memo.has(key)) memo.set(key, includesFix(harnessRoot, commit, files));
    return memo.get(key);
  };
  const unproven = gates.filter((g) => {
    const run = runs.get(g.name);
    return !(g.status === 'pass' && run?.pass === true && run.dirty === false && proves(run.commit, task.files || []));
  });
  const states = targets.map((t) => ({ name: t.name, state: cardStateIn(task, t, proves) }));
  const gaps = [];
  if (!gates.length || unproven.length) gaps.push(`gates do harness sem sucesso registrado no commit da correção, sem mudanças pendentes: ${unproven.map((g) => g.name).join(', ') || 'nenhum gate declarado'}`);
  for (const s of states) if (!['in_sync', 'not_applicable'].includes(s.state)) gaps.push(`${s.name}: ${s.state === 'conflict' ? 'conflito' : 'pendente'}`);
  return { states, gaps };
}

/**
 * @param {{ harnessRoot: string, workspaces: {name: string, path: string}[] }} input
 */
export function listImprovements({ harnessRoot, workspaces }) {
  const store = createStore(harnessRoot);
  const targets = targetStates(harnessRoot, workspaces);
  const byKey = new Map();
  const seen = new Set(); // worktrees of one project carry the same log: count each incident once
  const sources = [{ name: basename(harnessRoot), path: harnessRoot }, ...targets];
  for (const s of sources) {
    const { open, fixed } = (s.path === harnessRoot ? store : createStore(s.path)).readIncidents();
    // Fixed only in the project copy: the harness still has the flaw.
    for (const i of [...open, ...fixed.filter((f) => f.upstream === 'pending')]) {
      if (!KEY_RE.test(String(i.key))) continue;
      const item = byKey.get(i.key) || { key: i.key, layer: i.layer || 'tool', what: '', where: null, count: 0, last: '', projects: [], localFix: null };
      const same = [i.key, i.first, i.last, i.what, i.count].join('|');
      if (!seen.has(same)) item.count += i.count;
      seen.add(same);
      if (!item.what || String(i.last) >= item.last) Object.assign(item, { what: redactSecrets(String(i.what || '')).slice(0, 500), where: i.where ? String(i.where).slice(0, 200) : null, last: String(i.last || '') });
      if (i.upstream === 'pending') item.localFix = redactSecrets(String(i.fix || '')).slice(0, 500);
      item.projects.push(s.name);
      byKey.set(i.key, item);
    }
  }
  const cards = store.listTasks().filter((t) => !t.meta?.archived && isImprovement(t));
  for (const c of cards) {
    const key = keyOf(c);
    if (key && !byKey.has(key)) byKey.set(key, { key, layer: null, what: c.title, where: null, count: 0, last: '', projects: [], localFix: null });
  }
  const gates = store.readGates().map((g) => ({ name: g.name, status: g.status, lastRunAt: g.lastRunAt }));
  const gatesGreen = gates.length > 0 && gates.every((g) => g.status === 'pass');
  const runs = lastGateRuns(harnessRoot);
  const items = [...byKey.values()]
    .map((item) => {
      const card = cards.find((c) => keyOf(c) === item.key) || null;
      const { states, gaps } = card ? cardProof(card, { harnessRoot, gates, runs, targets }) : { states: [], gaps: [] };
      return { ...item, card: card ? { id: card.id, status: card.status, title: card.title } : null, targets: states, gaps, canClose: Boolean(card) && gaps.length === 0 };
    })
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return { harness: { name: basename(harnessRoot), gates, gatesGreen }, targets, items };
}

/** Throws unless the fix is proven in the harness and in every target. */
export function assertClosable(task, { harnessRoot, workspaces }) {
  const { gaps } = cardProof(task, { harnessRoot, gates: createStore(harnessRoot).readGates(), runs: lastGateRuns(harnessRoot), targets: targetStates(harnessRoot, workspaces) });
  if (gaps.length) throw new StoreError('NOT_PROVEN_EVERYWHERE', `A melhoria ainda não está provada em todos os lugares. ${gaps.join('; ')}.`, 422, { gaps });
}

/** Creates the harness card of one incident. */
export function createImprovementCard({ harnessRoot, workspaces, key, actor = 'user' }) {
  const item = listImprovements({ harnessRoot, workspaces }).items.find((i) => i.key === key);
  if (!item) throw new StoreError('NOT_FOUND', `Incidente não encontrado: ${String(key).slice(0, 80)}`, 404);
  if (item.card) throw new StoreError('ALREADY_EXISTS', `O incidente já tem o card ${item.card.id}`, 409, { taskId: item.card.id });
  const where = String(item.where || '').replace(/\\/g, '/').replace(/:\d+$/, '');
  const known = /^[\w./-]+$/.test(where) && !where.split('/').includes('..') && existsSync(join(harnessRoot, where));
  return createStore(harnessRoot).createTask({
    title: `Melhoria: ${item.key}`,
    type: 'Harness', labels: ['harness', IMPROVEMENT_LABEL], environment: 'personal', actor,
    priority: item.count >= 2 ? 'P1' : 'P2',
    assignee: item.layer === 'tool' ? '@developer' : '@ai-engineer', reviewer: '@code-reviewer',
    source: `${marker(item.key)}\nVisto em: ${item.projects.join(', ')} (${item.count}x, última em ${item.last || 'data não registrada'})`,
    problem: `${item.what}${item.localFix ? `\n\nJá corrigido só na cópia do projeto: ${item.localFix}` : ''}`,
    acceptanceCriteria: [
      'A causa está corrigida no harness, com um teste que falha sem a correção',
      'Os gates do harness terminam com exit 0',
    ],
    outOfScope: ['Código e telas do produto: isso é um card do projeto, decidido pelo PM', 'Afrouxar regra, permissão ou portão: vira proposta para o usuário'],
    approach: 'Achar a causa com /retro, corrigir no harness, comitar e sincronizar os projetos com scripts/sync-harness.mjs.',
    proof: 'Gates do harness, e `node scripts/validate-harness.mjs` em cada projeto depois da sincronização',
    testScope: 'Teste de regressão do arquivo corrigido',
    files: known ? [where] : [FILES_TBD],
  });
}
