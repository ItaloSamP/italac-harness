#!/usr/bin/env node
// Unified Agent & Operator CLI for Harness Hub.
// Usage:
//   node scripts/hub.mjs serve   [--port 7331] [--open] [--watch] [--root <path>]
//   node scripts/hub.mjs create  --title <text> [--agent <@agent>] [--priority P0..P3] [--env work|company|study|personal] [--labels a,b] [--depends-on id1,id2] [--json] [--root <path>]
//   node scripts/hub.mjs plan    [--stdin | --file <path>] [--json] [--root <path>]
//   node scripts/hub.mjs queue     [--agent <@agent>] [--bucket build|review|commit] [--json] [--root <path>]
//   node scripts/hub.mjs claim     <taskId> --agent <agent> [--ai <engine> | --engine <engine>] [--json] [--root <path>]
//   node scripts/hub.mjs release   <taskId> [--agent <agent>] [--force] [--reason <text>] [--json] [--root <path>]
//   node scripts/hub.mjs archive   <taskId> [--json] [--root <path>]
//   node scripts/hub.mjs unarchive <taskId> [--json] [--root <path>]
//   node scripts/hub.mjs prune     [--json] [--root <path>]
//   node scripts/hub.mjs regroup   --file <plan.json> [--apply] [--family <key>] | --undo <code> [--json] [--root <path>]
//   node scripts/hub.mjs commit    <taskId> [--message <text>] [--no-gate] [--json] [--root <path>]
//   node scripts/hub.mjs status  [--json] [--root <path>]
//   node scripts/hub.mjs sync    [--check] [--dry-run] [--force] [--platform <id>] [--json] [--root <path>]
//   node scripts/hub.mjs --help

import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../hub/lib/no-cwd-exec.mjs';
import { getAdaptersStatus, PLATFORMS, syncAdapters } from '../hub/lib/adapters.mjs';
import { loadAgentToken } from '../hub/lib/agent-token.mjs';
import { commitTask } from '../hub/lib/committer.mjs';
import { applyRegroup, planRegroup, undoRegroup } from '../hub/lib/regroup.mjs';
import { createStore, StoreError } from '../hub/lib/store.mjs';
import { createServer } from '../hub/server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_ROOT = resolve(__dirname, '..');
const DEFAULT_PORT = 7331;
const VALID_BUCKETS = new Set(['build', 'review', 'commit']);
const VALID_PLATFORMS = new Set(['all', ...PLATFORMS.map((p) => p.id)]);

function printHelp() {
  console.log(
    [
      'Harness Hub CLI — Local Visual Hub, Atomic Queue & Multi-AI Sync',
      '',
      'Usage:',
      '  node scripts/hub.mjs serve   [--port 7331] [--open] [--watch] [--root <path>]   (--watch: restarts when the hub code changes)',
      '  node scripts/hub.mjs create  --title <text> [--agent <@agent>] [--reviewer <@agent>] [--priority P0..P3] [--tier T2|T3|Hotfix|Prototype] [--type Feature|Bug|...] [--lane planned|scheduled|to_fix|queued] [--env work|company|study|personal] [--labels a,b] [--parent <taskId>] [--depends-on id1,id2] [--problem <text>] [--approach <text>] [--proof <oracle>] [--ac <text>] [--file <path>] [--quick] [--ai <engine>] [--json] [--root <path>]',
      '  node scripts/hub.mjs plan    [--stdin | --file <jsonPath>] [--json] [--root <path>]',
      '  node scripts/hub.mjs queue   [--agent <@agent>] [--bucket build|review|commit] [--json] [--root <path>]',
      '  node scripts/hub.mjs claim   <taskId> --agent <agent> [--ai <engine>] [--json] [--root <path>]',
      '  node scripts/hub.mjs release   <taskId> [--agent <agent>] [--force] [--reason <text>] [--json] [--root <path>]',
      '  node scripts/hub.mjs archive   <taskId> [--json] [--root <path>]',
      '  node scripts/hub.mjs unarchive <taskId> [--json] [--root <path>]',
      '  node scripts/hub.mjs prune     [--json] [--root <path>]',
      '  node scripts/hub.mjs regroup   --file <plan.json> [--apply] [--family <key>] [--json] [--root <path>]   (only shows the result without --apply)',
      '  node scripts/hub.mjs regroup   --undo <code> [--json] [--root <path>]',
      '  node scripts/hub.mjs commit    <taskId> [--message <text>] [--no-gate] [--json] [--root <path>]',
      '  node scripts/hub.mjs status    [--json] [--root <path>]',
      '  node scripts/hub.mjs sync    [--check] [--dry-run] [--force] [--platform all|antigravity|codex|cursor] [--json] [--root <path>]',
      '  node scripts/hub.mjs --help',
      '',
      'Exit codes:',
      '  0  Success (or all adapters in parity on sync --check)',
      '  1  Validation error, missing task, or adapter drift on --check',
      '  2  Conflict (task already claimed, lock owner mismatch, or manual edit overwrite without --force)',
    ].join('\n'),
  );
}

function normalizeAgent(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
}

function openBrowser(url) {
  try {
    let cmd;
    let args;
    if (process.platform === 'win32') {
      cmd = 'rundll32';
      args = ['url.dll,FileProtocolHandler', url];
    } else if (process.platform === 'darwin') {
      cmd = 'open';
      args = [url];
    } else {
      cmd = 'xdg-open';
      args = [url];
    }
    const child = spawn(cmd, args, {
      detached: true,
      shell: false,
      stdio: 'ignore',
    });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Non-fatal: URL is already printed to stdout
  }
}

function parseFlags(argv) {
  const positionals = [];
  const flags = {
    root: DEFAULT_ROOT,
    port: undefined,
    open: false,
    watch: false,
    noOpen: false,
    agent: null,
    reviewer: null,
    bucket: null,
    engine: null,
    title: null,
    priority: null,
    tier: null,
    type: null,
    lane: null,
    environment: null,
    labels: [],
    parent: null,
    dependsOn: [],
    problem: null,
    approach: null,
    proof: null,
    acs: [],
    files: [],
    quick: false,
    stdin: false,
    message: null,
    noGate: false,
    force: false,
    reason: null,
    check: false,
    dryRun: false,
    apply: false,
    family: null,
    undo: null,
    platforms: [],
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      flags.help = true;
    } else if (arg === '--json') {
      flags.json = true;
    } else if (arg === '--open') {
      flags.open = true;
    } else if (arg === '--watch') {
      flags.watch = true;
    } else if (arg === '--no-open') {
      flags.noOpen = true;
    } else if (arg === '--force' || arg === '--confirm-overwrite') {
      flags.force = true;
    } else if (arg === '--check') {
      flags.check = true;
    } else if (arg === '--dry-run') {
      flags.dryRun = true;
    } else if (arg === '--apply') {
      flags.apply = true;
    } else if (arg === '--family') {
      const val = argv[++i];
      if (!val) throw new Error('--family requires the key of a family in the plan');
      flags.family = val.trim();
    } else if (arg === '--undo') {
      const val = argv[++i];
      if (!val) throw new Error('--undo requires the code shown by regroup --apply');
      flags.undo = val.trim();
    } else if (arg === '--quick') {
      flags.quick = true;
    } else if (arg === '--stdin') {
      flags.stdin = true;
    } else if (arg === '--no-gate') {
      flags.noGate = true;
    } else if (arg === '--message' || arg === '-m') {
      const val = argv[++i];
      if (!val) throw new Error(`${arg} requires a commit message`);
      flags.message = val;
    } else if (arg === '--root') {
      const val = argv[++i];
      if (!val) throw new Error('--root requires a directory path');
      flags.root = resolve(val);
    } else if (arg === '--port') {
      const val = argv[++i];
      if (!val || !/^\d+$/.test(val)) throw new Error('--port requires an integer');
      flags.port = Number(val);
    } else if (arg === '--agent') {
      const val = argv[++i];
      if (!val) throw new Error('--agent requires an agent name');
      flags.agent = normalizeAgent(val);
    } else if (arg === '--reviewer') {
      const val = argv[++i];
      if (!val) throw new Error('--reviewer requires an agent name');
      flags.reviewer = normalizeAgent(val);
    } else if (arg === '--title') {
      const val = argv[++i];
      if (!val) throw new Error('--title requires text');
      flags.title = val;
    } else if (arg === '--priority') {
      const val = argv[++i];
      if (!val) throw new Error('--priority requires P0..P3');
      flags.priority = val.trim().toUpperCase();
    } else if (arg === '--tier') {
      const val = argv[++i];
      if (!val) throw new Error('--tier requires a tier');
      flags.tier = val.trim();
    } else if (arg === '--type') {
      const val = argv[++i];
      if (!val) throw new Error('--type requires a type');
      flags.type = val.trim();
    } else if (arg === '--lane') {
      const val = argv[++i];
      if (!val) throw new Error('--lane requires a planning lane');
      flags.lane = val.trim();
    } else if (arg === '--env' || arg === '--environment') {
      const val = argv[++i];
      if (!val) throw new Error(`${arg} requires work|company|study|personal`);
      flags.environment = val.trim().toLowerCase();
    } else if (arg === '--labels') {
      const val = argv[++i];
      if (!val) throw new Error('--labels requires comma-separated values');
      flags.labels.push(...val.split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--parent') {
      const val = argv[++i];
      if (!val) throw new Error('--parent requires a taskId');
      flags.parent = val.trim();
    } else if (arg === '--depends-on') {
      const val = argv[++i];
      if (!val) throw new Error('--depends-on requires comma-separated taskIds');
      flags.dependsOn.push(...val.split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--problem') {
      const val = argv[++i];
      if (!val) throw new Error('--problem requires text');
      flags.problem = val;
    } else if (arg === '--approach') {
      const val = argv[++i];
      if (!val) throw new Error('--approach requires text');
      flags.approach = val;
    } else if (arg === '--proof') {
      const val = argv[++i];
      if (!val) throw new Error('--proof requires an oracle');
      flags.proof = val;
    } else if (arg === '--ac') {
      const val = argv[++i];
      if (!val) throw new Error('--ac requires text');
      flags.acs.push(val);
    } else if (arg === '--file') {
      const val = argv[++i];
      if (!val) throw new Error('--file requires a path');
      flags.files.push(val);
    } else if (arg === '--bucket') {
      const val = argv[++i];
      if (!val || !VALID_BUCKETS.has(val)) {
        throw new Error(`Invalid --bucket "${val || ''}". Use: build, review, commit`);
      }
      flags.bucket = val;
    } else if (arg === '--ai' || arg === '--engine') {
      const val = argv[++i];
      if (!val) throw new Error(`${arg} requires an engine name`);
      flags.engine = val.trim();
    } else if (arg === '--reason') {
      const val = argv[++i];
      if (!val) throw new Error('--reason requires a message');
      flags.reason = val;
    } else if (arg === '--platform' || arg === '--targets') {
      const val = argv[++i];
      if (!val) throw new Error(`${arg} requires a platform name`);
      for (const item of val.split(',').map((s) => s.trim()).filter(Boolean)) {
        if (!VALID_PLATFORMS.has(item)) {
          throw new Error(`Invalid platform "${item}". Valid: ${[...VALID_PLATFORMS].join(', ')}`);
        }
        flags.platforms.push(item);
      }
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  return { positionals, flags };
}

/** Runs `serve` under node's own watcher: the server restarts on a change and the open pages reload themselves. */
async function cmdServeWatch(flags, port) {
  // --watch-path exists only on these two; elsewhere node watches the imported modules, not hub/web.
  const watched = ['win32', 'darwin'].includes(process.platform)
    ? [`--watch-path=${resolve(DEFAULT_ROOT, 'hub')}`, `--watch-path=${resolve(DEFAULT_ROOT, 'scripts')}`]
    : ['--watch'];
  const child = spawn(
    process.execPath,
    ['--watch-preserve-output', ...watched, __filename, 'serve', '--port', String(port), '--root', flags.root],
    { stdio: 'inherit', shell: false },
  );
  child.on('error', (err) => {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  });
  child.on('exit', (code) => process.exit(code ?? 0));
  process.on('SIGINT', () => {}); // the terminal sends it to the child too; this process ends with it
  process.on('SIGTERM', () => child.kill());

  if (!flags.open || flags.noOpen) return;
  // Opened here and once: the child restarts many times.
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 40; i += 1) {
    const up = await fetch(url).then((res) => res.ok, () => false);
    if (up) return void openBrowser(url);
    await new Promise((done) => setTimeout(done, 250));
  }
}

async function cmdServe(flags) {
  const port = flags.port !== undefined ? flags.port : Number(process.env.PORT || DEFAULT_PORT);
  if (flags.watch) return cmdServeWatch(flags, port);
  const workspaceStateFile = join(homedir(), '.harness-hub', 'workspaces.json');
  const hub = createServer({ rootDir: flags.root, port, agentToken: loadAgentToken(), workspaceStateFile, runsDir: join(homedir(), '.harness-hub', 'runs') });
  const info = await hub.start();

  console.log('Harness Hub Server');
  console.log(`  URL:  ${info.url}`);
  console.log(`  Root: ${flags.root}`);
  console.log('  Press Ctrl+C to stop.');

  if (flags.open && !flags.noOpen) {
    openBrowser(info.url);
  }

  const shutdown = async () => {
    console.log('\nShutting down Harness Hub...');
    await hub.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function cmdCreate(positionals, flags) {
  const title = flags.title || positionals[0] || '';
  if (!title) {
    throw new Error('create requires --title <text> or a positional title');
  }
  const store = createStore(flags.root);
  const task = store.createTask({
    title,
    assignee: flags.agent || null,
    reviewer: flags.reviewer || null,
    priority: flags.priority || 'P2',
    tier: flags.tier || 'T2',
    type: flags.type || undefined,
    boardLane: flags.lane || 'planned',
    environment: flags.environment || 'work',
    labels: flags.labels,
    parentTaskId: flags.parent || null,
    dependsOn: flags.dependsOn,
    problem: flags.problem || undefined,
    approach: flags.approach || undefined,
    proof: flags.proof || undefined,
    acceptanceCriteria: flags.acs,
    files: flags.files,
    quickCreate: flags.quick || flags.acs.length === 0,
    aiEngine: flags.engine || undefined,
    actor: 'maestro',
  });

  if (flags.json) {
    console.log(JSON.stringify({ ok: true, task }, null, 2));
  } else {
    console.log(
      `Created ${task.id} (${task.meta.priority} · ${task.meta.environment} · ${task.meta.assignee || 'unassigned'}) -> ${task.filePath}`,
    );
  }
  return 0;
}

function cmdPlan(positionals, flags) {
  let rawJson = '';
  const fileArg = flags.files[0] || positionals[0] || null;
  if (flags.stdin) {
    rawJson = readFileSync(0, 'utf8');
  } else if (fileArg) {
    rawJson = readFileSync(resolve(flags.root, fileArg), 'utf8');
  } else {
    throw new Error('plan requires --stdin or --file <jsonPath>');
  }

  let payload;
  try {
    payload = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(`Invalid JSON payload: ${err.message}`);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Plan payload must be a JSON object with { tasks: [...] }');
  }

  const store = createStore(flags.root);
  const result = store.createTaskChain(payload);

  if (flags.json) {
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
  } else {
    if (result.parent) {
      console.log(`Parent: ${result.parent.id} (${result.parent.meta.environment})`);
    }
    for (const t of result.tasks) {
      const deps = t.meta.dependsOn?.length ? ` [after: ${t.meta.dependsOn.join(', ')}]` : '';
      console.log(
        `  ${t.meta.priority} | ${(t.meta.assignee || '-').padEnd(16)} | ${t.meta.environment.padEnd(8)} | ${t.id}${deps}`,
      );
    }
  }
  return 0;
}

function cmdQueue(flags) {
  const store = createStore(flags.root);
  store.cleanupStaleLocks();
  const raw = store.getQueue({ agent: flags.agent });
  const queue = flags.bucket
    ? {
        eligible: raw.eligible.filter((i) => i.kind === flags.bucket),
        ineligible: raw.ineligible.filter((i) => i.kind === flags.bucket),
      }
    : raw;

  if (flags.json) {
    console.log(JSON.stringify(queue, null, 2));
    return 0;
  }

  console.log(
    `Demand Queue (${queue.eligible.length} eligible, ${queue.ineligible.length} ineligible)` +
      (flags.agent ? ` · agent=${flags.agent}` : '') +
      (flags.bucket ? ` · bucket=${flags.bucket}` : ''),
  );

  if (queue.eligible.length > 0) {
    console.log('\nEligible:');
    for (const item of queue.eligible) {
      const nextTag = item.isNext ? ' [NEXT]' : '';
      console.log(
        `  ${item.priority} | ${item.kind.padEnd(6)} | ${(item.targetAgent || '-').padEnd(16)} | ${item.taskId}${nextTag} — ${item.title}`,
      );
    }
  } else {
    console.log('\nEligible: (none)');
  }

  if (queue.ineligible.length > 0) {
    console.log('\nIneligible:');
    for (const item of queue.ineligible) {
      console.log(
        `  ${item.priority} | ${item.kind.padEnd(6)} | ${(item.targetAgent || '-').padEnd(16)} | ${item.taskId} — ${item.reason}`,
      );
    }
  }
  return 0;
}

function cmdClaim(positionals, flags) {
  const taskId = positionals[0];
  if (!taskId) {
    throw new Error('claim requires <taskId>');
  }
  if (!flags.agent) {
    throw new Error('claim requires --agent <@agent>');
  }

  const store = createStore(flags.root);
  store.cleanupStaleLocks();
  const board = store.readBoard();
  const engine = flags.engine || board.config.defaultEngine || 'mock';
  const result = store.claimTask(taskId, { agent: flags.agent, engine });

  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      `Claimed ${taskId} as ${flags.agent} (engine=${engine}, status=${result.task.status})`,
    );
  }
  return 0;
}

function cmdRelease(positionals, flags) {
  const taskId = positionals[0];
  if (!taskId) {
    throw new Error('release requires <taskId>');
  }

  const store = createStore(flags.root);
  const result = store.releaseClaim(taskId, {
    agent: flags.agent,
    force: flags.force,
    reason: flags.reason,
  });

  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      result.released
        ? `Released lock on ${taskId} (status=${result.task.status})`
        : `No active lock on ${taskId} (status=${result.task.status})`,
    );
  }
  return 0;
}

function cmdArchive(positionals, flags, archive = true) {
  const taskId = positionals[0];
  if (!taskId) {
    throw new Error(`${archive ? 'archive' : 'unarchive'} requires <taskId>`);
  }
  const store = createStore(flags.root);
  const task = archive ? store.archiveTask(taskId, { actor: 'cli' }) : store.unarchiveTask(taskId, { actor: 'cli' });
  if (flags.json) {
    console.log(JSON.stringify({ ok: true, task }, null, 2));
  } else {
    console.log(
      archive
        ? `Archived ${taskId} (expiresAt=${task.meta.expiresAt || 'never'})`
        : `Unarchived ${taskId}`,
    );
  }
  return 0;
}

function cmdPrune(flags) {
  const store = createStore(flags.root);
  const result = store.pruneTasks({ actor: 'cli' });
  if (flags.json) {
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
  } else {
    console.log(
      `Pruned: ${result.archived.length} archived, ${result.deleted.length} expired/deleted (autoArchiveDays=${result.autoArchiveDays}, autoExpireDays=${result.autoExpireDays})`,
    );
  }
  return 0;
}

const LANE_NAMES = { planned: 'A seguir', in_progress: 'Em andamento', in_review: 'Em revisão', ready: 'Pronto', done: 'Concluído', blocked: 'Bloqueado', closed: 'Encerrado' };

function printRegroup(result) {
  for (const f of result.families) {
    const where = f.closed ? 'família arquivada, nada a fazer' : `${LANE_NAMES[f.lane] ?? f.lane}, ${f.done} de ${f.total} gravadas`;
    console.log(`\n${f.title} [${f.key}] - ${f.mainId ? `já existe: ${f.mainId}` : 'cartão novo'}`);
    console.log(`  ${f.join.length} entram, ${f.already.length} já dentro -> ${where}`);
    for (const c of f.join) console.log(`    + ${c.id}${c.from ? ` (sai de ${c.from})` : ''}`);
    for (const c of f.skipped) console.log(`    ! fora: ${c.id} - ${c.reason}`);
  }
  console.log(`\nNo quadro: ${result.before} -> ${result.after} cartões (${result.leaveAlone.length} ficam soltos pelo plano)`);
}

function cmdRegroup(flags) {
  const store = createStore(flags.root);
  if (flags.undo) {
    const result = undoRegroup(store, flags.undo);
    if (flags.json) console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    else {
      console.log(`Desfeito ${flags.undo}: ${result.returned.length} cartões devolvidos, ${result.archived.length} principais arquivados.`);
      for (const c of result.skipped) console.log(`  ! ${c.id} - ${c.reason}`);
      for (const c of result.kept) console.log(`  ! principal mantido: ${c.id} - ${c.reason}`);
    }
    return 0;
  }
  if (!flags.files[0]) throw new Error('regroup requires --file <plan.json> or --undo <code>');
  let plan;
  try {
    plan = JSON.parse(readFileSync(resolve(flags.root, flags.files[0]), 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read the plan: ${err.message}`);
  }
  const apply = flags.apply && !flags.dryRun;
  const result = apply ? applyRegroup(store, plan, { family: flags.family }) : planRegroup(store, plan, { family: flags.family });
  if (flags.json) {
    console.log(JSON.stringify({ ok: true, applied: apply, ...result }, null, 2));
    return 0;
  }
  printRegroup(result);
  if (!apply) {
    console.log('Ensaio: nada foi gravado. Use --apply para gravar.');
    if (result.hubPid) console.log(`Um Hub acompanha este projeto (processo ${result.hubPid}): feche-o antes de usar --apply.`);
  } else if (result.code) {
    console.log(`Gravado. Cópia do quadro: ${result.backup}`);
    console.log(`Para desfazer: node scripts/hub.mjs regroup --undo ${result.code} --root "${flags.root}"`);
  } else console.log('Nada a gravar.');
  return 0;
}

function cmdCommit(positionals, flags) {
  const taskId = positionals[0];
  if (!taskId) {
    throw new Error('commit requires <taskId>');
  }
  const store = createStore(flags.root);
  const result = commitTask(flags.root, store, taskId, {
    runGate: !flags.noGate,
    message: flags.message,
  });
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      result.commitHash
        ? `Committed ${taskId} (${result.commitHash}) -> status=${result.task.status}`
        : `Marked ${taskId} as COMMITTED (working tree clean)`,
    );
  }
  return 0;
}

function cmdStatus(flags) {
  const store = createStore(flags.root);
  store.cleanupStaleLocks();
  const state = store.getState();
  const adapters = getAdaptersStatus(flags.root, { skipCliCheck: true });

  const byStatus = {};
  let activeLocks = 0;
  for (const t of state.tasks) {
    byStatus[t.status] = (byStatus[t.status] || 0) + 1;
    if (t.lock) activeLocks += 1;
  }

  const summary = {
    repoRoot: state.repoRoot,
    tasksTotal: state.tasks.length,
    byStatus,
    queueEligible: state.queue.eligible.length,
    queueIneligible: state.queue.ineligible.length,
    activeLocks,
    openIncidents: state.incidents.open.length,
    gatesCount: state.gates.length,
    adapters: {
      inParityCount: adapters.inParityCount,
      total: adapters.total,
      canonicalHash: adapters.canonicalHash,
    },
    config: state.config,
  };

  if (flags.json) {
    console.log(JSON.stringify(summary, null, 2));
    return 0;
  }

  const statusLine =
    Object.entries(byStatus)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ') || 'none';

  console.log(`Harness Hub Status (${state.repoRoot})`);
  console.log(`  Tasks:     ${state.tasks.length} (${statusLine})`);
  console.log(`  Queue:     ${state.queue.eligible.length} eligible, ${state.queue.ineligible.length} ineligible`);
  console.log(`  Locks:     ${activeLocks} active`);
  console.log(`  Incidents: ${state.incidents.open.length} open (${state.incidents.fixedCount} fixed)`);
  console.log(`  Gates:     ${state.gates.length} configured`);
  console.log(`  Adapters:  ${adapters.inParityCount}/${adapters.total} in parity`);
  return 0;
}

function cmdSync(flags) {
  const targetArg =
    flags.platforms.length === 0 || flags.platforms.includes('all') ? 'all' : flags.platforms;

  if (flags.check) {
    const status = getAdaptersStatus(flags.root, { skipCliCheck: true });
    const checked =
      targetArg === 'all'
        ? status.platforms
        : status.platforms.filter((p) => targetArg.includes(p.id));
    const allSynced = checked.every((p) => p.status === 'synced');

    if (flags.json) {
      console.log(JSON.stringify({ ok: allSynced, status }, null, 2));
    } else {
      console.log(
        `Multi-AI Parity: ${status.inParityCount}/${status.total} synced (promptAmplifier=${status.promptAmplifierIncluded ? 'included' : 'missing'})`,
      );
      for (const p of checked) {
        const manual = p.manuallyEdited ? ' [MANUALLY EDITED]' : '';
        console.log(`  [${p.status.toUpperCase().padEnd(7)}] ${p.id.padEnd(11)} -> ${p.targetPath}${manual}`);
      }
    }
    return allSynced ? 0 : 1;
  }

  const result = syncAdapters(flags.root, {
    targets: targetArg,
    dryRun: flags.dryRun,
    force: flags.force,
    skipCliCheck: true,
  });

  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.error === 'CONFIRM_OVERWRITE') {
    console.error(`Conflict: ${result.message}`);
    console.error(`Files: ${result.overwriteManual.join(', ')}`);
    console.error('Re-run with --force to overwrite manually edited projections.');
  } else if (flags.dryRun) {
    console.log('Dry-run preview:');
    console.log(`  create:    ${result.preview.create.join(', ') || '(none)'}`);
    console.log(`  update:    ${result.preview.update.join(', ') || '(none)'}`);
    console.log(`  overwrite: ${result.preview.overwriteManual.join(', ') || '(none)'}`);
    console.log(`  unchanged: ${result.preview.unchanged.join(', ') || '(none)'}`);
  } else {
    console.log(
      `Synced ${result.written.length} file(s), ${result.unchanged.length} unchanged (${result.status.inParityCount}/${result.status.total} in parity).`,
    );
    if (result.validator && !result.validator.skipped) {
      console.log(`Validator: ${result.validator.pass ? 'PASS' : 'FAIL'}`);
    }
  }

  if (result.error === 'CONFIRM_OVERWRITE') return 2;
  return result.ok ? 0 : 1;
}

async function main() {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.length === 0 || rawArgs[0] === '--help' || rawArgs[0] === '-h' || rawArgs[0] === 'help') {
    printHelp();
    process.exit(0);
  }

  const subcommand = rawArgs[0];
  let parsed;
  try {
    parsed = parseFlags(rawArgs.slice(1));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  if (parsed.flags.help) {
    printHelp();
    process.exit(0);
  }

  try {
    switch (subcommand) {
      case 'serve':
        await cmdServe(parsed.flags);
        return;
      case 'create':
        process.exit(cmdCreate(parsed.positionals, parsed.flags));
        return;
      case 'plan':
        process.exit(cmdPlan(parsed.positionals, parsed.flags));
        return;
      case 'queue':
        process.exit(cmdQueue(parsed.flags));
        return;
      case 'claim':
        process.exit(cmdClaim(parsed.positionals, parsed.flags));
        return;
      case 'release':
        process.exit(cmdRelease(parsed.positionals, parsed.flags));
        return;
      case 'archive':
        process.exit(cmdArchive(parsed.positionals, parsed.flags, true));
        return;
      case 'unarchive':
        process.exit(cmdArchive(parsed.positionals, parsed.flags, false));
        return;
      case 'prune':
        process.exit(cmdPrune(parsed.flags));
        return;
      case 'regroup':
        process.exit(cmdRegroup(parsed.flags));
        return;
      case 'commit':
        process.exit(cmdCommit(parsed.positionals, parsed.flags));
        return;
      case 'status':
        process.exit(cmdStatus(parsed.flags));
        return;
      case 'sync':
        process.exit(cmdSync(parsed.flags));
        return;
      default:
        console.error(`Unknown subcommand: "${subcommand}". Run "node scripts/hub.mjs --help".`);
        process.exit(1);
    }
  } catch (err) {
    const isConflict =
      (err instanceof StoreError && err.statusCode === 409) ||
      err?.statusCode === 409 ||
      err?.code === 'ALREADY_CLAIMED' ||
      err?.code === 'LOCK_NOT_OWNER' ||
      err?.code === 'FILE_CONFLICT';

    if (parsed.flags.json) {
      console.log(
        JSON.stringify(
          {
            ok: false,
            error: err?.code || 'ERROR',
            message: err?.message || String(err),
          },
          null,
          2,
        ),
      );
    } else {
      console.error(`Error: ${err?.message || String(err)}`);
    }
    process.exit(isConflict ? 2 : 1);
  }
}

await main();
