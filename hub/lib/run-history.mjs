// Record of every engine run: which AI, model and card, how it ended and how long it took.
// One folder per run, outside the repository (the hub passes ~/.harness-hub/runs), kept for 30 days.
// Never holds the prompt, the answer or the environment.

import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { atomicWriteFile } from './store.mjs';

export const RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_RECORD_BYTES = 64 * 1024;
const MAX_RUNNING_MS = 24 * 60 * 60 * 1000; // past this a live pid is another program that reused the number
const RUN_ID_RE = /^run-\d{1,16}-[a-z0-9]{1,32}$/;
const INSTANCE = randomUUID();

const FIELDS = Object.freeze([
  'runId', 'taskId', 'engine', 'model', 'agent', 'mode', 'simulated', 'status', 'failure', 'denied',
  'exitCode', 'error', 'startedAt', 'finishedAt', 'durationMs', 'logFile', 'pid',
]);

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

const sameFolder = (a, b) => {
  const [x, y] = [a, b].map((p) => (process.platform === 'win32' ? resolve(String(p)).toLowerCase() : resolve(String(p))));
  return x === y;
};

const toPublic = (record) => Object.fromEntries(FIELDS.map((k) => [k, record[k] ?? null]));

/** @param {{ dir: string }} options */
export function createRunHistory({ dir }) {
  if (!dir) throw new Error('createRunHistory requires dir');

  function fileOf(runId) {
    if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) throw new Error('Invalid runId');
    return join(dir, runId, 'run.json');
  }

  const save = (record) => atomicWriteFile(fileOf(record.runId), `${JSON.stringify(record, null, 2)}\n`);

  function read(runId) {
    try {
      const file = fileOf(runId);
      if (statSync(file).size > MAX_RECORD_BYTES) return null;
      const record = JSON.parse(readFileSync(file, 'utf8'));
      return record?.runId === runId && Number.isFinite(Date.parse(record.startedAt)) ? record : null;
    } catch {
      return null;
    }
  }

  function runIds() {
    try {
      return readdirSync(dir).filter((n) => RUN_ID_RE.test(n));
    } catch {
      return []; // no run yet
    }
  }

  function wasCut({ status, owner, startedAt }) {
    if (status !== 'running' || owner?.instance === INSTANCE) return false;
    return owner?.pid === process.pid || !isAlive(owner?.pid) || Date.now() - Date.parse(startedAt) > MAX_RUNNING_MS;
  }

  /** The hub that ran it is gone: nobody saw the end, so the duration stays unknown. */
  function closeIfCut(record) {
    if (!wasCut(record)) return record;
    const closed = { ...record, status: 'interrupted', failure: 'interrupted', error: 'O Hub foi encerrado durante a execução.' };
    try {
      save(closed);
    } catch {
      // still reported as interrupted
    }
    return closed;
  }

  for (const runId of runIds()) {
    // A damaged record has no date of its own; the id carries one.
    const startedAt = Date.parse(read(runId)?.startedAt) || Number(runId.split('-')[1]);
    if (Date.now() - startedAt <= RUN_RETENTION_MS) continue;
    try {
      rmSync(join(dir, runId), { recursive: true, force: true });
    } catch {
      // tried again at the next start
    }
  }

  return {
    /** Throws when it cannot write: the caller decides whether the run may go on. */
    start(run) {
      save({ schema: 1, rootDir: run.rootDir, owner: { pid: process.pid, instance: INSTANCE }, ...toPublic(run) });
    },
    update(run) {
      const record = read(run.runId);
      if (!record) throw new Error('Run record not found');
      save({ ...record, ...toPublic(run) });
    },
    /** Newest first. */
    list({ rootDir = null, taskId = null, limit = 100 } = {}) {
      return runIds()
        .map(read)
        .filter(Boolean)
        .filter((r) => (!rootDir || sameFolder(r.rootDir, rootDir)) && (!taskId || r.taskId === taskId))
        .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || b.runId.localeCompare(a.runId))
        .slice(0, limit)
        .map(closeIfCut)
        .map(toPublic);
    },
  };
}
