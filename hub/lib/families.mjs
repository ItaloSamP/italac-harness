// One main card holds its subtasks: who belongs to whom, the computed status of the main card and what it says on the board.
// Pure functions, no import from other hub modules, so the store, the server and the commands can all use them.
// Zero dependencies — Node.js v24 native ESM.

const SAVED = new Set(['COMMITTED', 'SHIPPED']);
const DROPPED = new Set(['CANCELLED', 'SUPERSEDED']);
const IN_REVIEW_OR_LATER = new Set(['IN_REVIEW', 'READY_TO_COMMIT', ...SAVED]);
const UNCOMMITTED_WORK = new Set(['IN_PROGRESS', 'IN_REVIEW', 'READY_TO_COMMIT']);
const PLANNING_LANES = new Set(['planned', 'scheduled', 'to_fix', 'queued']);
const LANES = { IN_PROGRESS: 'in_progress', IN_REVIEW: 'in_review', READY_TO_COMMIT: 'ready', COMMITTED: 'done', SHIPPED: 'done', BLOCKED: 'blocked', CANCELLED: 'closed', SUPERSEDED: 'closed' };
const NOTICE_ORDER = ['waiting_user', 'accept', 'blocked', 'no_signal', 'proof_missing', 'idle', 'all_cancelled'];

const parentIdOf = (task) => task?.meta?.parentTaskId || null;
const dependsOnOf = (task) => (Array.isArray(task?.meta?.dependsOn) ? task.meta.dependsOn : []);
const counts = (task) => !DROPPED.has(task.status);
/** Unblocking a card without a recorded previous status sends it to PLANNING, so that is what it counts as. */
const blockedFrom = (task) => task.blockedFrom || task.meta?.blockedFrom || 'PLANNING';
const started = (task) => (task.status === 'BLOCKED' ? blockedFrom(task) !== 'PLANNING' : task.status !== 'PLANNING');
const proven = (ac) => Boolean(ac.done && String(ac.evidence || '').trim());

/** The question a card has for the user, or ''. Same rule as needFromUser and isWaitingUser of web/components.js. */
const needFromUser = (task) => {
  const text = String(task.needsFromUser || '').trim();
  return /^[-*]?\s*(nada|nenhum[a]?|não|none|no|n\/?a|-|—)?[.!\s]*$/i.test(text) ? '' : text;
};
const isOpen = (task) => counts(task) && !SAVED.has(task.status) && !task.meta?.archived;

/**
 * Groups cards by family. Archived subtasks stay in; a bad link makes the card a loose one, listed in `problems`.
 * `byId` holds every card received, for whoever needs the title of a card outside the family.
 */
export function indexFamilies(tasks = []) {
  const byId = new Map(tasks.filter(Boolean).map((t) => [t.id, t]));
  const mains = new Map();
  const parentOf = new Map();
  const problems = new Map();
  for (const task of byId.values()) {
    const parentId = parentIdOf(task);
    if (!parentId) continue;
    if (parentId === task.id) problems.set(task.id, 'SELF_PARENT');
    else if (!byId.has(parentId)) problems.set(task.id, 'PARENT_MISSING');
    else if (parentIdOf(byId.get(parentId))) problems.set(task.id, 'PARENT_IS_SUBTASK'); // also breaks every circle
    else {
      parentOf.set(task.id, parentId);
      mains.set(parentId, [...(mains.get(parentId) ?? []), task]);
    }
  }
  return { mains, parentOf, problems, byId };
}

/** Status of a main card from its subtasks: the first true rule wins. Cancelled and superseded ones do not count. */
export function familyStatus(main, children = []) {
  const counted = children.filter(counts);
  const saved = counted.filter((c) => SAVED.has(c.status));
  const result = (status, blockedReason = null, allCancelled = false) => ({ status, blockedReason, done: saved.length, total: counted.length, allCancelled });

  if (counted.length === 0) return result(main.status, main.blockedReason || null, children.length > 0);
  const acs = main.acceptanceCriteria || [];
  if (saved.length === counted.length && SAVED.has(main.status) && acs.length > 0 && acs.every(proven)) return result('COMMITTED');
  if (counted.every((c) => IN_REVIEW_OR_LATER.has(c.status))) return result('IN_REVIEW');
  const open = counted.filter((c) => !SAVED.has(c.status));
  if (open.every((c) => c.status === 'BLOCKED')) {
    return result('BLOCKED', [...new Set(open.map((c) => c.blockedReason).filter(Boolean))].join('; ') || null);
  }
  return result(counted.some(started) ? 'IN_PROGRESS' : 'PLANNING');
}

/** Why `child` cannot go inside `parentId`; null when it can. `child` may be a draft that has no id yet. */
export function parentProblem(child, parentId, tasks = []) {
  const problem = (code, message, statusCode = 422) => ({ code, message, statusCode });
  if (child.id && child.id === parentId) return problem('SELF_PARENT', 'Um cartão não pode ficar dentro dele mesmo.', 400);
  const parent = tasks.find((t) => t.id === parentId);
  if (!parent) return problem('PARENT_NOT_FOUND', `Cartão principal não encontrado: ${parentId}`, 404);
  const name = `"${parent.title || parent.id}"`;
  if (parentIdOf(parent)) return problem('PARENT_IS_SUBTASK', `${name} já é uma subtarefa e não recebe outras. Torne-o principal ou crie ao lado dele.`);
  if (child.id && tasks.some((t) => t.id !== child.id && parentIdOf(t) === child.id)) {
    return problem('HAS_SUBTASKS', `"${child.title || child.id}" tem subtarefas e não pode virar uma. Tire as subtarefas dele antes.`);
  }
  if (parent.meta?.archived) return problem('PARENT_ARCHIVED', `${name} está arquivado. Desarquive-o ou escolha outro.`);
  if (parent.status === 'SHIPPED' || DROPPED.has(parent.status)) return problem('PARENT_CLOSED', `${name} já foi encerrado. Escolha outro cartão principal.`);
  const isMain = tasks.some((t) => t.id !== parentId && parentIdOf(t) === parentId);
  const working = UNCOMMITTED_WORK.has(parent.status) || (parent.status === 'BLOCKED' && started(parent));
  if (!isMain && (parent.lock || parent.activeRun || working)) {
    return problem('PARENT_HAS_OWN_WORK', `${name} tem trabalho próprio ainda não gravado. Crie um cartão principal acima dos dois.`, 409);
  }
  if (dependsOnOf(parent).length > 0 || dependsOnOf(child).includes(parentId)) {
    return problem('FAMILY_DEPENDENCY', `A dependência entre ${name} e a subtarefa, ou própria dele, precisa passar para uma subtarefa.`);
  }
  return null;
}

/** Ids of cards that wait for each other, counting that a main card waits for its subtasks; [] when there is no circle. */
export function waitCycle(tasks = []) {
  const { mains, byId } = indexFamilies(tasks);
  const waitsFor = (id) => {
    const children = mains.get(id);
    // The status in the file of a main card may be behind its subtasks, so its subtasks answer for it.
    if (!children && (SAVED.has(byId.get(id).status) || DROPPED.has(byId.get(id).status))) return [];
    return [...dependsOnOf(byId.get(id)), ...(children ?? []).filter(counts).map((c) => c.id)].filter((next) => byId.has(next));
  };
  const finished = new Set();
  const path = [];
  const visit = (id) => {
    if (path.includes(id)) return path.slice(path.indexOf(id));
    if (finished.has(id)) return null;
    path.push(id);
    for (const next of waitsFor(id)) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    path.pop();
    finished.add(id);
    return null;
  };
  for (const id of byId.keys()) {
    const cycle = visit(id);
    if (cycle) return cycle;
  }
  return [];
}

/** Main cards (or simple ones) the open subtasks wait for, with how many wait for each. */
function outsideWaits(mainId, children, index) {
  const waits = new Map();
  for (const child of children.filter((c) => counts(c) && !SAVED.has(c.status))) {
    const targets = new Set();
    for (const depId of dependsOnOf(child)) {
      const dep = index.byId.get(depId);
      const own = index.mains.get(depId);
      if (dep && SAVED.has(own ? familyStatus(dep, own).status : dep.status)) continue;
      const target = index.parentOf.get(depId) ?? depId;
      if (target !== mainId) targets.add(target);
    }
    for (const id of targets) waits.set(id, (waits.get(id) ?? 0) + 1);
  }
  return [...waits].map(([id, count]) => ({ id, title: index.byId.get(id)?.title || id, count }));
}

/**
 * What the board shows for a main card.
 * @param {{ running?: { agent: string, startedAt: string, state: string, cards: { id: string }[] }[] | null, index?: ReturnType<typeof indexFamilies> }} options
 *   `running` is the list of listLive(); without it nobody is said to be working, nor to be missing.
 */
export function describeFamily(main, children, { running = null, index = null } = {}) {
  const family = familyStatus(main, children);
  const acs = main.acceptanceCriteria || [];
  const missing = acs.filter((ac) => !proven(ac)).map((ac) => ac.text);
  const members = new Set([main.id, ...children.map((c) => c.id)]);
  const present = (running ?? []).flatMap((r) => (r.cards || []).filter((c) => members.has(c.id)).map((c) => ({ agent: r.agent, taskId: c.id, startedAt: r.startedAt, silent: r.state === 'no_signal' })));
  const agents = present.filter((a) => !a.silent).map(({ agent, taskId, startedAt }) => ({ agent, taskId, startedAt }));

  const notices = [];
  const add = (kind, taskId, reason = null) => notices.push({ kind, taskId, reason });
  for (const c of [main, ...children]) {
    const need = needFromUser(c);
    const blocked = c.status === 'BLOCKED';
    if (isOpen(c) && blocked && c.meta?.blockedNeedsUser) add('waiting_user', c.id, c.blockedReason || need || null);
    else if (isOpen(c) && need) add('waiting_user', c.id, need);
    else if (blocked) add('blocked', c.id, c.blockedReason || null);
  }
  for (const a of present) if (a.silent) add('no_signal', a.taskId, a.agent);
  if (family.total > 0 && family.done === family.total && family.status !== 'COMMITTED') {
    if (acs.length > 0 && missing.length === 0) add('accept', main.id);
    else add('proof_missing', main.id, missing[0] ?? null);
  }
  if (running && family.status === 'IN_PROGRESS' && present.length === 0) add('idle', main.id);
  if (family.allCancelled) add('all_cancelled', main.id);
  notices.sort((a, b) => NOTICE_ORDER.indexOf(a.kind) - NOTICE_ORDER.indexOf(b.kind));

  const lane = LANES[family.status] ?? (PLANNING_LANES.has(main.meta?.boardLane) ? main.meta.boardLane : 'planned');
  return {
    ...family,
    lane,
    children: children.map((c) => ({
      id: c.id,
      title: c.title,
      status: c.status,
      assignee: c.meta?.assignee || null,
      archived: Boolean(c.meta?.archived),
      counted: counts(c),
      fill: SAVED.has(c.status) ? 'full' : counts(c) && started(c) ? 'half' : 'empty',
    })),
    ownAcs: { done: acs.length - missing.length, total: acs.length, missing },
    agents,
    notice: notices[0] ?? null,
    moreNotices: Math.max(0, notices.length - 1),
    waitsFor: index ? outsideWaits(main.id, children, index) : [],
  };
}
