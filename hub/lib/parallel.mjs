// "O que pode ir junto" (J4): the planned cards that can start now without two of them touching the same file.
// Zero dependencies — Node.js v24 native ESM.

import { collidingFiles } from './scope.mjs';
import { computeQueue, findFileOverlaps, findUnmetDependencies, normalizeFilePath } from './state-machine.mjs';

/**
 * Walks the queue in its own order and keeps each card that collides with none already kept.
 * `group`: cards that can start together. `out`: every other planned card, with `reasons` (text) and
 * `heldBy` (the cards that hold it; `files` is empty when what holds it is a dependency).
 * Parent cards are in neither list: they move with their children.
 */
export function planParallel(tasks = [], { today = null } = {}) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const { eligible, ineligible } = computeQueue(tasks, { today });
  const group = [];
  const out = [];

  for (const item of [...eligible, ...ineligible]) {
    if (item.kind !== 'build') continue;
    const task = byId.get(item.taskId);
    const { taskId, title, priority, targetAgent } = item;
    const reasons = [...(item.reasons || [])];
    const heldBy = [
      ...findFileOverlaps(task, tasks),
      ...findUnmetDependencies(task, tasks).map((d) => ({ taskId: d.taskId, title: d.title, files: [] })),
    ];
    if (!task.filesPending && !(task.files || []).some((f) => normalizeFilePath(f))) reasons.push('Nenhum arquivo declarado');

    if (reasons.length === 0) {
      for (const other of group) {
        const files = collidingFiles(task.files, other.files);
        if (files.length > 0) heldBy.push({ taskId: other.taskId, title: other.title, files });
      }
      if (heldBy.length > 0) reasons.push(`Usa os mesmos arquivos que "${heldBy[0].title}": ${heldBy[0].files.join(', ')}`);
    }

    if (reasons.length > 0) out.push({ taskId, title, priority, targetAgent, reasons, heldBy });
    else group.push({ taskId, title, priority, targetAgent, files: task.files });
  }
  return { group, out };
}
