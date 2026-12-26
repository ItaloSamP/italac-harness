/**
 * Harness Hub: what the open page must not lose or misreport.
 * Pure functions, no DOM access of their own, so node can test them.
 */

/** Was this field changed since it was rendered? A search box is a filter, not work. */
export function fieldIsDirty(field) {
  if (field.type === 'search') return false;
  if (field.tagName === 'SELECT') {
    const marked = [...field.options].findIndex((o) => o.defaultSelected);
    return field.selectedIndex !== Math.max(marked, 0);
  }
  if (field.type === 'checkbox' || field.type === 'radio') return field.checked !== field.defaultChecked;
  return field.value !== field.defaultValue;
}

/** Name of a text typed in the card and not saved yet. A criterion is known by its text: its position may change. */
export function draftKey(taskId, kind, text = '') {
  return `${taskId}|${kind}|${text}`;
}

/** Whether any unsaved draft text differs from what is currently saved on its task. */
export function hasDirtyDrafts(drafts, tasks) {
  if (!drafts || typeof drafts !== 'object') return false;
  const byId = new Map((tasks || []).map((t) => [t.id, t]));
  const isGap = (text) => !String(text || '').trim() || /^TBD\b/.test(String(text).trim());
  for (const [key, value] of Object.entries(drafts)) {
    const first = key.indexOf('|');
    const second = first >= 0 ? key.indexOf('|', first + 1) : -1;
    if (first < 0 || second < 0) continue;
    const task = byId.get(key.slice(0, first));
    if (!task) continue;
    const kind = key.slice(first + 1, second);
    const text = key.slice(second + 1);
    let saved;
    if (kind === 'files') saved = (task.files || []).join('\n');
    else if (kind === 'problem') saved = isGap(task.problem) ? '' : String(task.problem);
    else if (kind === 'proof') saved = isGap(task.proof) ? '' : String(task.proof);
    else if (kind === 'ac') {
      const ac = (task.acceptanceCriteria || []).find((a) => a.text === text);
      if (!ac) continue;
      saved = String(ac.evidence ?? '');
    } else continue;
    if (String(value ?? '').trim() !== saved.trim()) return true;
  }
  return false;
}

/**
 * Returns the handler of each server boot id. A different id means the server restarted with new code: the page
 * reloads as soon as nothing would be lost and the server answers.
 */
export function createReloadGuard({ hasUnsaved, isUp, reload, announce, wait }) {
  let known = null;
  let waiting = false;
  let announced = false;
  const attempt = async () => {
    if (hasUnsaved()) {
      if (!announced) announce();
      announced = true;
    } else if (await isUp()) {
      if (hasUnsaved()) {
        if (!announced) announce();
        announced = true;
      } else {
        reload();
        return;
      }
    }
    wait(attempt);
  };
  return (bootId) => {
    if (!bootId) return;
    known ??= bootId;
    if (bootId === known || waiting) return;
    waiting = true;
    wait(attempt);
  };
}

/** What to tell the user when a run ends. The simulator does no work, so it never reads as success. */
export function runOutcome({ engine, exitCode, error = '' }) {
  const simulated = engine === 'mock';
  if (exitCode !== 0) return { type: 'error', title: simulated ? 'Simulação falhou' : 'Execução falhou', message: error || `Código de saída ${exitCode ?? 'desconhecido'}` };
  if (simulated) return { type: 'info', title: 'Simulação terminada', message: 'Nenhum arquivo foi alterado e nada foi verificado.' };
  return { type: 'success', title: 'Execução concluída', message: '' };
}

/** Reads the answer of POST /api/gates/run. */
export function gateOutcome(res, only = null) {
  const gates = (res?.gates || []).filter((g) => !only || g.name === only);
  if (res?.ok) return { type: 'success', title: only ? `Gate ${only} passou` : 'Todos os gates passaram', message: `${gates.length} ${gates.length === 1 ? 'verificação' : 'verificações'}` };
  if (res?.timedOut) return { type: 'error', title: 'Gates interrompidos', message: 'O tempo limite acabou antes do fim.' };
  const failed = gates.filter((g) => g.status === 'fail').map((g) => g.name);
  const firstLine = String(res?.stdout || res?.stderr || '').split('\n')[0].trim();
  return { type: 'error', title: 'Gates com falha', message: failed.length ? `Falhou: ${failed.join(', ')}` : firstLine || `Código de saída ${res?.exitCode ?? 'desconhecido'}` };
}

/** One line of a run log file: "[time] [STREAM] text". */
export function parseLogLine(line) {
  const m = String(line).match(/^\[([^\]]+)\] \[([^\]]+)\] (.*)$/);
  return m ? { ts: m[1], stream: m[2].toLowerCase(), line: m[3] } : { ts: null, stream: 'stdout', line: String(line) };
}
