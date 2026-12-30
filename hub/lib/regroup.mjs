// Groups the loose cards of a board under main cards, from a written plan: shows first, applies on request, can be undone.
// Only links in board.json change and only the files of new main cards are born; no existing task file is touched.
// Zero dependencies — Node.js v24 native ESM.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { familyStatus, indexFamilies, parentProblem } from './families.mjs';
import { statusToDefaultLane } from './state-machine.mjs';
import { StoreError, TASK_ID_RE, atomicWriteFile, slugify } from './store.mjs';

const KEY_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_KEY = 24; // the label is `familia-<key>` and labels are cut at 32
const LOCK_STALE_MS = 120_000; // the same two limits the tracker uses for its lock
const CLOCK_SLACK_MS = 60_000;

const labelOf = (key) => `familia-${key}`;
const logsOf = (store) => join(store.rootDir, '.specs', 'logs');
const undoPath = (store) => join(logsOf(store), 'regroup-undo.json');
const taskFile = (store, id) => join(store.tasksDir, `${id}.md`);
const hashOf = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Pid of a hub that is tracking this project now, or null. Two processes writing board.json lose changes. */
function liveHubPid(store) {
  let holder;
  try {
    holder = JSON.parse(readFileSync(join(logsOf(store), 'hub', 'tracker.lock'), 'utf8'));
  } catch {
    return null; // absent or half written, as the tracker reads it
  }
  if (!Number.isInteger(holder?.pid) || holder.pid <= 0 || holder.pid === process.pid) return null;
  const age = Date.now() - Date.parse(holder.at);
  if (age > LOCK_STALE_MS || age < -CLOCK_SLACK_MS) return null;
  try {
    process.kill(holder.pid, 0);
  } catch (err) {
    if (err.code !== 'EPERM') return null;
  }
  return holder.pid;
}

function assertNoHub(store) {
  const pid = liveHubPid(store);
  if (pid) throw new StoreError('HUB_RUNNING', `Um Hub acompanha este projeto (processo ${pid}). Feche-o e rode de novo: dois processos gravando o quadro perdem mudanças.`, 409);
}

/** What is wrong with one text of the plan; it becomes a section of a task file, so it cannot open another one. */
function textProblem(text, { lines = false } = {}) {
  if (typeof text !== 'string' || !text.trim()) return 'está vazio';
  if (!lines && /[\r\n]/.test(text.trim())) return 'precisa caber em uma linha';
  if (/^#{1,2} /m.test(text) || /<[^>\n]{3,}>|<!--|— evidence:/.test(text)) return 'tem marcação que quebraria o arquivo do cartão';
  if (/\b(TODO|TBD)\b|\?\?\?/.test(text)) return 'ainda está por definir';
  return null;
}

/** Main cards already created for a family are found by their label, never by title. */
function findMain(tasks, family, planned) {
  const label = labelOf(family.key);
  const found = tasks.filter((t) => t.meta.labels.includes(label) && !planned.has(t.id));
  const live = found.filter((t) => !t.meta.archived);
  // An archived one that still holds cards is a finished family; an empty one was undone, and a new card is created.
  const closed = found.find((t) => t.meta.archived && tasks.some((c) => c.meta.parentTaskId === t.id)) ?? null;
  return { main: live[0] ?? null, closed: live.length ? null : closed, repeated: live.length > 1 };
}

/** Cards on the board once families are shown as one: those not inside `mains`. */
const looseCards = (tasks, mains) => {
  const { parentOf } = indexFamilies(tasks);
  return tasks.filter((t) => !t.meta.archived && !mains.has(parentOf.get(t.id)));
};

/** How many cards the board shows, with the families of the plan as one card each. */
function countShown(tasks, plan, planned) {
  const mains = plan.families.map((f) => findMain(tasks, f, planned).main?.id).filter(Boolean);
  return looseCards(tasks, new Set([...mains, ...(plan.leaveAlone ?? [])])).length;
}

/** Every reason the plan cannot be used, all at once. */
function planErrors(plan, tasks) {
  if (!isObject(plan) || plan.version !== 1 || !Array.isArray(plan.families) || plan.families.length === 0 || !plan.families.every(isObject)) {
    return ['O plano precisa ser { "version": 1, "families": [...], "leaveAlone": [...] }.'];
  }
  if (plan.leaveAlone !== undefined && !Array.isArray(plan.leaveAlone)) return ['"leaveAlone" precisa ser uma lista de códigos.'];
  const errors = [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const listedIn = new Map();
  const list = (id, where) => {
    if (typeof id !== 'string' || !TASK_ID_RE.test(id)) errors.push(`${where}: código inválido: ${JSON.stringify(id)}`);
    else if (listedIn.has(id)) errors.push(`${id} aparece duas vezes: em ${listedIn.get(id)} e em ${where}`);
    else {
      listedIn.set(id, where);
      if (!byId.has(id)) errors.push(`${where}: o cartão ${id} não existe`);
    }
  };
  const keys = new Set();
  for (const [i, f] of plan.families.entries()) {
    const where = typeof f.key === 'string' && f.key ? f.key : `família ${i + 1}`;
    if (typeof f.key !== 'string' || !KEY_RE.test(f.key) || f.key.length > MAX_KEY) errors.push(`${where}: a chave usa letras minúsculas, números e hífens, até ${MAX_KEY}`);
    else if (keys.has(f.key)) errors.push(`${where}: chave repetida`);
    keys.add(f.key);
    for (const [name, value, options] of [['título', f.title], ['problema', f.problem, { lines: true }], ['prova', f.proof]]) {
      const why = textProblem(value, options);
      if (why) errors.push(`${where}: ${name} ${why}`);
    }
    const acs = Array.isArray(f.acceptanceCriteria) ? f.acceptanceCriteria : [];
    if (acs.length === 0) errors.push(`${where}: falta ao menos um critério de aceite do conjunto`);
    for (const ac of acs) {
      const why = textProblem(ac);
      if (why) errors.push(`${where}: um critério ${why}`);
    }
    if (!Array.isArray(f.children) || f.children.length === 0) errors.push(`${where}: nenhum cartão listado em "children"`);
    else for (const id of f.children) list(id, where);
  }
  for (const id of plan.leaveAlone ?? []) list(id, 'leaveAlone');
  if (errors.length) return errors;

  const planned = new Set(listedIn.keys());
  const holders = new Set(plan.leaveAlone ?? []);
  for (const f of plan.families) {
    const { main, repeated } = findMain(tasks, f, planned);
    if (repeated) errors.push(`${f.key}: mais de um cartão com a etiqueta ${labelOf(f.key)}`);
    else if (main) {
      holders.add(main.id);
      const problem = parentProblem({ meta: {} }, main.id, tasks);
      if (problem) errors.push(`${f.key}: ${main.id} não pode receber subtarefas. ${problem.message}`);
    }
  }
  for (const t of looseCards(tasks, holders)) {
    if (!planned.has(t.id) && !holders.has(t.id)) errors.push(`${t.id} está no quadro e não está no plano. Coloque-o numa família ou em "leaveAlone"`);
  }
  return errors;
}

function readPlan(store, plan, familyKey) {
  store.assertBoardReadable(); // an unreadable board reads as an empty one
  const tasks = store.listTasks();
  const errors = planErrors(plan, tasks);
  if (!errors.length && familyKey && !plan.families.some((f) => f.key === familyKey)) errors.push(`a família ${familyKey} não está no plano`);
  if (errors.length) throw new StoreError('REGROUP_INVALID', `O plano não pode ser usado:\n  - ${errors.join('\n  - ')}`, 422, { errors });
  return { tasks, planned: new Set([...plan.families.flatMap((f) => f.children), ...(plan.leaveAlone ?? [])]), families: plan.families.filter((f) => !familyKey || f.key === familyKey) };
}

/** What one family becomes, on `tasks` as they are now. Returns the cards after it too, for the next family. */
function planFamily(family, tasks, planned) {
  const { main: existing, closed } = findMain(tasks, family, planned);
  if (closed) return { tasks, step: { key: family.key, title: closed.title, mainId: closed.id, closed: true, join: [], already: [], skipped: [], lane: 'done', status: closed.status, done: 0, total: 0 } };
  const main = existing ?? {
    id: `new:${family.key}`, // never a valid task id
    title: family.title,
    status: 'PLANNING',
    acceptanceCriteria: family.acceptanceCriteria.map((text) => ({ text, done: false, evidence: '' })),
    meta: { labels: [labelOf(family.key)], dependsOn: [], parentTaskId: null, archived: false },
  };
  const base = existing ? tasks : [...tasks, main];
  const byId = new Map(base.map((t) => [t.id, t]));
  const cards = family.children.map((id) => byId.get(id));
  const already = cards.filter((t) => t.meta.parentTaskId === main.id).map((t) => t.id);
  const skipped = [];
  let join = cards.filter((t) => {
    if (t.meta.parentTaskId === main.id) return false;
    if (t.lock) skipped.push({ id: t.id, reason: `em uso por ${t.lock.agent}; rode de novo quando terminar` });
    return !t.lock;
  });

  const link = () => {
    const ids = new Set(join.map((t) => t.id));
    return base.map((t) => (ids.has(t.id) ? { ...t, meta: { ...t.meta, parentTaskId: main.id } } : t));
  };
  // Checked with all of them inside: a card whose own subtasks come along is fine, one that leaves a subtask behind is not.
  let after = link();
  for (;;) {
    const refused = join.map((t) => ({ id: t.id, problem: parentProblem(t, main.id, after) })).filter((r) => r.problem);
    if (refused.length === 0) break;
    skipped.push(...refused.map((r) => ({ id: r.id, reason: r.problem.message })));
    join = join.filter((t) => !refused.some((r) => r.id === t.id));
    after = link();
  }
  const { mains } = indexFamilies(after);
  const result = familyStatus(main, mains.get(main.id) ?? []);
  if (!existing && join.length === 0) after = tasks; // nothing to hold: no main card is created
  return {
    tasks: after,
    step: {
      key: family.key,
      title: main.title,
      mainId: existing?.id ?? null,
      closed: false,
      join: join.map((t) => ({ id: t.id, from: t.meta.parentTaskId })),
      already,
      skipped,
      status: result.status,
      lane: statusToDefaultLane(result.status, main.meta),
      done: result.done,
      total: result.total,
    },
  };
}

/** The rehearsal: what applying the plan would do. Writes nothing. */
export function planRegroup(store, plan, { family = null } = {}) {
  const { tasks, planned, families } = readPlan(store, plan, family);
  const steps = [];
  let now = tasks;
  for (const f of families) {
    const planOf = planFamily(f, now, planned);
    now = planOf.tasks;
    steps.push(planOf.step);
  }
  return {
    families: steps,
    leaveAlone: plan.leaveAlone ?? [],
    before: countShown(tasks, plan, planned),
    after: countShown(now, plan, planned),
    hubPid: liveHubPid(store),
  };
}

function readUndo(store) {
  let text;
  try {
    text = readFileSync(undoPath(store), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { version: 1, runs: [] };
    throw err;
  }
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed?.runs)) return parsed;
  } catch {
    // said below: replacing it would lose the way back of earlier runs
  }
  throw new StoreError('UNDO_UNREADABLE', 'O arquivo .specs/logs/regroup-undo.json está ilegível. Corrija-o ou mova-o antes de continuar.', 409);
}

const saveUndo = (store, undo) => atomicWriteFile(undoPath(store), `${JSON.stringify(undo, null, 2)}\n`);

/** The id createTask() will give: the file of a main card names itself, so the id is needed first. */
function nextMainId(store, title) {
  const slug = `task-${slugify(title)}`;
  let id = slug;
  for (let n = 2; existsSync(taskFile(store, id)); n += 1) id = `${slug}-${n}`;
  return id;
}

/** Applies the plan family by family. Running it again adds what was left out and repeats nothing. */
export function applyRegroup(store, plan, { family = null } = {}) {
  assertNoHub(store);
  const { tasks, planned, families } = readPlan(store, plan, family);
  const before = countShown(tasks, plan, planned);
  const undo = readUndo(store);
  let run = null;
  let backup = null;
  const steps = [];

  for (const f of families) {
    const { step } = planFamily(f, store.listTasks(), planned); // read again: the family before it, or an agent, may have changed something
    steps.push(step);
    if (step.join.length === 0) continue;
    if (!run) {
      const at = new Date().toISOString();
      const code = at.replace(/\D/g, '');
      backup = `.specs/logs/board-before-regroup-${code}.json`;
      mkdirSync(logsOf(store), { recursive: true });
      if (existsSync(store.boardPath)) copyFileSync(store.boardPath, join(store.rootDir, backup));
      run = { code, at, families: [] };
      undo.runs.push(run);
    }

    const mainId = step.mainId ?? nextMainId(store, f.title);
    const earlier = undo.runs.flatMap((r) => r.families).find((e) => e.mainId === mainId && e.created);
    const record = { key: f.key, mainId, created: !step.mainId || Boolean(earlier), hash: earlier?.hash ?? null, moved: step.join };
    run.families.push(record);
    saveUndo(store, undo); // before the change: an interruption never leaves one without its way back
    if (!step.mainId) {
      const made = store.createTask({
        title: f.title,
        problem: f.problem,
        proof: f.proof,
        acceptanceCriteria: f.acceptanceCriteria,
        labels: [labelOf(f.key)],
        files: [`.specs/tasks/${mainId}.md`], // it holds no file of the project
        source: 'Reagrupamento do quadro',
        actor: 'regroup',
      });
      if (made.id !== mainId) throw new StoreError('REGROUP_ID_CHANGED', `O cartão principal saiu como ${made.id}, e não ${mainId}. Rode de novo.`, 409);
      step.mainId = mainId;
    }
    if (record.created && !record.hash) {
      record.hash = hashOf(taskFile(store, mainId));
      saveUndo(store, undo);
    }
    store.assignFamily(mainId, step.join.map((c) => c.id), { actor: 'regroup' });
    const lost = step.join.filter((c) => store.getTask(c.id)?.meta.parentTaskId !== mainId);
    if (lost.length) throw new StoreError('REGROUP_NOT_SAVED', `Não ficaram gravados: ${lost.map((c) => c.id).join(', ')}. Algum outro processo gravou o quadro. Rode de novo.`, 409);
  }

  const after = countShown(store.listTasks(), plan, planned);
  return { families: steps, leaveAlone: plan.leaveAlone ?? [], before, after, code: run?.code ?? null, backup };
}

/** Gives back the previous parent of every card still in the main card where that run put it. */
export function undoRegroup(store, code) {
  assertNoHub(store);
  store.assertBoardReadable();
  const undo = readUndo(store);
  const run = undo.runs.find((r) => r.code === code);
  if (!run) throw new StoreError('UNDO_NOT_FOUND', `Não há reagrupamento com o código ${code}.`, 404);

  const returned = [];
  const skipped = [];
  const back = new Map(); // previous parent -> cards
  for (const { mainId, moved } of run.families) {
    for (const { id, from } of moved) {
      const task = store.getTask(id);
      const parent = task?.meta.parentTaskId ?? null;
      if (!task) skipped.push({ id, reason: 'não existe mais' });
      else if (parent === mainId) {
        const to = from && store.getTask(from) ? from : null;
        if (from && !to) skipped.push({ id, reason: `ficou solto: ${from} não existe mais` });
        back.set(to, [...(back.get(to) ?? []), id]);
        returned.push(id);
      } else if (parent !== from) skipped.push({ id, reason: `mudou depois: está em ${parent ?? 'nenhum cartão'}` });
    }
  }
  // Loose ones first, so a card is a main one again before its subtasks come back to it.
  for (const to of [...back.keys()].sort((a, b) => Number(a !== null) - Number(b !== null))) store.assignFamily(to, back.get(to), { actor: 'regroup' });

  const archived = [];
  const kept = [];
  for (const { key, mainId, created, hash } of run.families) {
    const main = created ? store.getTask(mainId) : null;
    if (!main || main.meta.archived || !main.meta.labels.includes(labelOf(key))) continue; // another card may have taken the id
    if (store.listTasks().some((t) => t.meta.parentTaskId === mainId)) kept.push({ id: mainId, reason: 'ainda tem subtarefas' });
    else if (main.lock) kept.push({ id: mainId, reason: `em uso por ${main.lock.agent}` });
    else if (hash && hash !== hashOf(taskFile(store, mainId))) kept.push({ id: mainId, reason: 'foi editado depois de criado' });
    else {
      store.archiveTask(mainId, { actor: 'regroup' });
      archived.push(mainId);
    }
  }
  run.undoneAt = new Date().toISOString();
  saveUndo(store, undo);
  return { returned, skipped, archived, kept };
}
