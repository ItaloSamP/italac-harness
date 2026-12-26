import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createStore, StoreError, validateTaskContent, validateTaskId } from '../lib/store.mjs';
import {
  PLANNING_LANES,
  validateTransition,
  getRequiredReviewers,
} from '../lib/state-machine.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..');
const VALIDATE_TASK_SCRIPT = join(REPO_ROOT, 'scripts', 'validate-task.mjs');

function runRealValidator(taskFilePath) {
  const out = execFileSync(process.execPath, [VALIDATE_TASK_SCRIPT, taskFilePath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out;
}

describe('Harness Hub S1 — Store, State Machine & Atomic Locks', () => {
  let tmpRoot;
  let store;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'harness-hub-s1-'));
    store = createStore(tmpRoot);
  });

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  describe('unreadable board.json', () => {
    const boardFile = () => join(tmpRoot, '.specs', 'hub', 'board.json');
    const input = { title: 'Alfa', files: ['src/a.js'], acceptanceCriteria: ['imprime 1'], assignee: '@developer' };

    it('refuses every write before touching any file, and keeps the damaged file byte for byte', () => {
      const t = store.createTask(input);
      const cardFile = join(tmpRoot, t.filePath);
      const card = readFileSync(cardFile, 'utf8');
      const writes = {
        createTask: () => store.createTask({ ...input, title: 'Beta' }),
        createTaskChain: () => store.createTaskChain({ tasks: [{ ...input, title: 'Gama' }] }),
        updateTask: () => store.updateTask(t.id, { problem: 'outro' }),
        toggleAc: () => store.toggleAc(t.id, 0, { done: true, evidence: 'ok' }),
        moveTask: () => store.moveTask(t.id, { toStatus: 'IN_PROGRESS' }),
        archiveTask: () => store.archiveTask(t.id),
        unarchiveTask: () => store.unarchiveTask(t.id),
        pruneTasks: () => store.pruneTasks(),
        claimTask: () => store.claimTask(t.id, { agent: '@developer' }),
        releaseClaim: () => store.releaseClaim(t.id, { force: true }),
        updateConfig: () => store.updateConfig({ theme: 'light' }),
        recordActivity: () => store.recordActivity({ type: 'x', message: 'x' }),
      };
      for (const damaged of ['<<<<<<< HEAD\r\n{"tasks":{}}\n=======', '', 'null', '[]', '{"tasks":[]}']) {
        writeFileSync(boardFile(), damaged);
        for (const [name, run] of Object.entries(writes)) assert.throws(run, { code: 'BOARD_UNREADABLE' }, `${name} with ${damaged}`);
        assert.equal(readFileSync(boardFile(), 'utf8'), damaged);
        assert.equal(readFileSync(cardFile, 'utf8'), card);
        assert.equal(store.listTasks().length, 1);
        assert.equal(store.getLock(t.id), null);
        assert.match(store.getState().boardProblem, /board\.json/);
      }
    });

    it('a missing file is a new board, not a problem', () => {
      const t = store.createTask(input);
      rmSync(boardFile());
      assert.equal(store.getState().boardProblem, null);
      assert.equal(store.moveTask(t.id, { toStatus: 'IN_PROGRESS' }).status, 'IN_PROGRESS');
    });
  });

  describe('Task creation & validate-task.mjs roundtrip', () => {
    it('creates a full task that passes real scripts/validate-task.mjs', () => {
      const task = store.createTask({
        title: 'Implementar cache de sessão',
        boardLane: 'planned',
        problem: 'Sessões expiram sem aviso após 30 minutos de inatividade.',
        proof: 'node --test hub/tests/store.test.mjs',
        acceptanceCriteria: ['Cache expira em 300s e renova TTL ao ler'],
        outOfScope: ['Persistência em Redis'],
        approach: 'Adicionar Map com TTL em hub/lib/store.mjs',
        files: ['hub/lib/store.mjs'],
        tier: 'T2',
        type: 'Feature',
        priority: 'P1',
        assignee: '@developer',
        reviewer: '@code-reviewer',
      });

      assert.equal(task.id, 'task-implementar-cache-de-sessao');
      assert.equal(task.status, 'PLANNING');
      assert.equal(task.valid, true);
      assert.equal(task.meta.boardLane, 'planned');
      assert.equal(task.meta.priority, 'P1');
      assert.equal(task.meta.assignee, '@developer');
      assert.deepEqual(task.files, ['hub/lib/store.mjs']);

      const absPath = join(tmpRoot, task.filePath);
      const out = runRealValidator(absPath);
      assert.match(out, /Task file: PASS \(0 errors/);
    });

    it('supports quickCreate inline: the card is valid in the Hub, and says its files are not known yet', () => {
      const task = store.createTask({
        title: 'Corrigir badge de prioridade',
        boardLane: 'to_fix',
        quickCreate: true,
        priority: 'P0',
        assignee: '@developer',
      });

      assert.equal(task.status, 'PLANNING');
      assert.equal(task.meta.boardLane, 'to_fix');
      assert.equal(task.meta.type, 'Bug');
      assert.equal(task.valid, true);

      assert.ok(task.filesPending);
      assert.deepEqual(task.files, [], 'no made-up path');

      // Naming the files is what makes it ready for /build.
      store.updateTask(task.id, { files: ['hub/web/styles.css'] });
      const out = runRealValidator(join(tmpRoot, task.filePath));
      assert.match(out, /Task file: PASS \(0 errors/);
    });

    it('deduplicates identical titles without overwriting existing task files', () => {
      const first = store.createTask({ title: 'Mesmo Titulo', quickCreate: true });
      const second = store.createTask({ title: 'Mesmo Titulo', quickCreate: true });
      assert.equal(first.id, 'task-mesmo-titulo');
      assert.equal(second.id, 'task-mesmo-titulo-2');
      assert.equal(store.listTasks().length, 2);
    });

    it('preserves markdown untouched on metadata-only update and preserves comments on AC toggle', () => {
      const created = store.createTask({
        title: 'Lossless roundtrip test',
        acceptanceCriteria: ['Endpoint retorna 200 em menos de 100ms'],
        files: ['hub/server.mjs'],
      });
      const absPath = join(tmpRoot, created.filePath);
      const beforeMd = readFileSync(absPath, 'utf8');

      // Metadata-only update must NOT touch the markdown file (AC-05.6)
      const updated = store.updateTask(created.id, { priority: 'P0', order: 5 });
      assert.equal(updated.meta.priority, 'P0');
      assert.equal(readFileSync(absPath, 'utf8'), beforeMd);

      // Toggling AC to done without evidence must fail (AC-08.3)
      assert.throws(
        () => store.toggleAc(created.id, 0, { done: true, evidence: '' }),
        (err) => err instanceof StoreError && err.code === 'EVIDENCE_REQUIRED',
      );

      // Toggling AC to done with evidence succeeds and preserves comments
      const withAc = store.toggleAc(created.id, 0, {
        done: true,
        evidence: 'node --test hub/tests/store.test.mjs PASS',
      });
      assert.equal(withAc.acceptanceCriteria[0].done, true);
      assert.equal(withAc.acceptanceCriteria[0].evidence, 'node --test hub/tests/store.test.mjs PASS');
      const afterMd = readFileSync(absPath, 'utf8');
      assert.ok(afterMd.includes('<!-- Testable behaviours, not goals.'));
      assert.match(runRealValidator(absPath), /Task file: PASS \(0 errors/);
    });
  });

  describe('Dual-Board transitions & Harness Invariants (RN-01..08)', () => {
    it('allows free movement across all Planning lanes while keeping ## Status: PLANNING', () => {
      const task = store.createTask({
        title: 'Planejamento flexivel',
        boardLane: 'planned',
        quickCreate: true,
        files: ['hub/lib/example.mjs'],
      });

      for (const lane of PLANNING_LANES) {
        const moved = store.moveTask(task.id, { toLane: lane });
        assert.equal(moved.status, 'PLANNING');
        assert.equal(moved.meta.boardLane, lane);
      }

      const out = runRealValidator(join(tmpRoot, task.filePath));
      assert.match(out, /Task file: PASS \(0 errors/);
    });

    it('completes full lifecycle PLANNING -> IN_PROGRESS -> IN_REVIEW -> READY_TO_COMMIT -> COMMITTED -> SHIPPED passing validator at every step', () => {
      const task = store.createTask({
        title: 'Fluxo completo',
        acceptanceCriteria: ['Retorna 200 OK com JSON valido'],
        files: ['hub/lib/example.mjs'],
        assignee: '@developer',
        reviewer: '@code-reviewer',
        tier: 'T2',
      });
      const absPath = join(tmpRoot, task.filePath);

      // PLANNING -> IN_PROGRESS
      let current = store.moveTask(task.id, { toLane: 'in_progress', actor: '@developer' });
      assert.equal(current.status, 'IN_PROGRESS');
      assert.equal(current.meta.boardLane, 'in_progress');
      assert.match(runRealValidator(absPath), /PASS \(0 errors/);

      // IN_PROGRESS -> IN_REVIEW
      current = store.moveTask(task.id, { toLane: 'in_review', actor: '@developer' });
      assert.equal(current.status, 'IN_REVIEW');
      assert.match(runRealValidator(absPath), /PASS \(0 errors/);

      // IN_REVIEW -> READY_TO_COMMIT must fail before AC evidence + reviewer approval
      assert.throws(
        () => store.moveTask(task.id, { toLane: 'ready', actor: 'user' }),
        (err) => err instanceof StoreError && err.code === 'INCOMPLETE_ACS',
      );

      // Complete AC with evidence, still missing reviewer approval
      store.toggleAc(task.id, 0, { done: true, evidence: 'test PASS' });
      assert.throws(
        () => store.moveTask(task.id, { toLane: 'ready', actor: 'user' }),
        (err) => err instanceof StoreError && err.code === 'MISSING_APPROVALS',
      );

      // Record @code-reviewer approval -> READY_TO_COMMIT succeeds
      store.updateTask(task.id, { reviewersApproved: ['@code-reviewer'] });
      current = store.moveTask(task.id, { toLane: 'ready', actor: '@code-reviewer' });
      assert.equal(current.status, 'READY_TO_COMMIT');
      assert.match(runRealValidator(absPath), /PASS \(0 errors/);

      // READY_TO_COMMIT -> COMMITTED rejected for non-@committer (RN-01 / RN-02)
      assert.throws(
        () => store.moveTask(task.id, { toStatus: 'COMMITTED', actor: 'user' }),
        (err) => err instanceof StoreError && err.code === 'COMMITTER_ONLY' && err.statusCode === 403,
      );
      assert.throws(
        () => store.moveTask(task.id, { toStatus: 'COMMITTED', actor: '@developer' }),
        (err) => err instanceof StoreError && err.code === 'COMMITTER_ONLY' && err.statusCode === 403,
      );

      // READY_TO_COMMIT -> COMMITTED allowed for @committer
      current = store.moveTask(task.id, { toStatus: 'COMMITTED', actor: '@committer' });
      assert.equal(current.status, 'COMMITTED');
      assert.equal(current.meta.boardLane, 'done');
      assert.match(runRealValidator(absPath), /PASS \(0 errors/);

      // COMMITTED -> SHIPPED requires Level C confirmation flag
      assert.throws(
        () => store.moveTask(task.id, { toStatus: 'SHIPPED', actor: 'user', confirmLevelC: false }),
        (err) => err instanceof StoreError && err.code === 'CONFIRM_LEVEL_C' && err.statusCode === 409,
      );

      current = store.moveTask(task.id, { toStatus: 'SHIPPED', actor: 'user', confirmLevelC: true });
      assert.equal(current.status, 'SHIPPED');
      assert.match(runRealValidator(absPath), /PASS \(0 errors/);

      // Terminal SHIPPED cannot move anywhere
      assert.throws(
        () => store.moveTask(task.id, { toStatus: 'PLANNING', actor: 'user' }),
        (err) => err instanceof StoreError && err.code === 'TERMINAL_STATUS',
      );
    });

    it('rejects forbidden matrix transitions (0 forbidden transitions accepted)', () => {
      const task = store.createTask({ title: 'Matriz estrita', quickCreate: true });
      const forbiddenFromPlanning = ['IN_REVIEW', 'READY_TO_COMMIT', 'COMMITTED', 'SHIPPED'];
      for (const target of forbiddenFromPlanning) {
        const res = validateTransition(task, { toStatus: target, actor: '@committer', confirmLevelC: true });
        assert.equal(res.ok, false, `PLANNING -> ${target} must be rejected`);
      }
    });

    it('enforces RN-03 author cannot review own T2+ work', () => {
      assert.throws(
        () =>
          store.createTask({
            title: 'Auto revisao proibida',
            quickCreate: true,
            tier: 'T2',
            assignee: '@developer',
            reviewer: '@developer',
          }),
        (err) => err instanceof StoreError && err.code === 'SELF_REVIEW_FORBIDDEN' && err.statusCode === 422,
      );

      // Also rejected when assignee tries to approve own T2 task in IN_REVIEW
      const task = store.createTask({
        title: 'Auto aprovacao proibida',
        acceptanceCriteria: ['Teste passa com 0 erros'],
        files: ['hub/lib/a.mjs'],
        tier: 'T2',
        assignee: '@developer',
      });
      store.moveTask(task.id, { toStatus: 'IN_PROGRESS', actor: '@developer' });
      store.moveTask(task.id, { toStatus: 'IN_REVIEW', actor: '@developer' });
      store.toggleAc(task.id, 0, { done: true, evidence: 'ok' });
      store.updateTask(task.id, { reviewersApproved: ['@developer', '@code-reviewer'] });

      assert.throws(
        () => store.moveTask(task.id, { toStatus: 'READY_TO_COMMIT', actor: '@developer' }),
        (err) => err instanceof StoreError && err.code === 'SELF_REVIEW_FORBIDDEN',
      );
    });

    it('enforces RN-04 Prototype cannot enter READY_TO_COMMIT without promotion', () => {
      const proto = store.createTask({
        title: 'Prototipo exploratorio',
        tier: 'Prototype',
        type: 'Prototype',
        acceptanceCriteria: ['Demonstracao funcional com 1 tela'],
        files: ['hub/lib/proto.mjs'],
        assignee: '@developer',
      });

      store.moveTask(proto.id, { toStatus: 'IN_PROGRESS', actor: '@developer' });
      store.moveTask(proto.id, { toStatus: 'IN_REVIEW', actor: '@developer' });
      store.toggleAc(proto.id, 0, { done: true, evidence: 'demo ok' });

      assert.throws(
        () => store.moveTask(proto.id, { toStatus: 'READY_TO_COMMIT', actor: 'user' }),
        (err) => err instanceof StoreError && err.code === 'PROTOTYPE_NOT_PROMOTED',
      );

      // Promote Prototype to T2, approve with @code-reviewer, then READY_TO_COMMIT succeeds
      const promoted = store.updateTask(proto.id, {
        tier: 'T2',
        reviewersApproved: ['@code-reviewer'],
      });
      assert.equal(promoted.meta.tier, 'T2');
      assert.ok(promoted.log.some((l) => l.includes('promovido')));

      const ready = store.moveTask(proto.id, { toStatus: 'READY_TO_COMMIT', actor: '@code-reviewer' });
      assert.equal(ready.status, 'READY_TO_COMMIT');
      assert.match(runRealValidator(join(tmpRoot, ready.filePath)), /PASS \(0 errors/);
    });

    it('supports BLOCKED(<prev>) and restores exact previous status on unblock', () => {
      const task = store.createTask({ title: 'Bloqueio e retorno', quickCreate: true, files: ['hub/lib/example.mjs'] });
      store.moveTask(task.id, { toStatus: 'IN_PROGRESS' });
      store.moveTask(task.id, { toStatus: 'IN_REVIEW' });

      const blocked = store.blockTask(task.id, {
        reason: 'Aguardando decisao de arquitetura',
        blockedNeedsUser: true,
      });
      assert.equal(blocked.status, 'BLOCKED');
      assert.equal(blocked.blockedFrom, 'IN_REVIEW');
      assert.equal(blocked.blockedReason, 'Aguardando decisao de arquitetura');
      assert.equal(blocked.meta.blockedNeedsUser, true);
      assert.match(runRealValidator(join(tmpRoot, blocked.filePath)), /PASS \(0 errors/);

      // Cannot unblock to a different status
      assert.throws(
        () => store.moveTask(task.id, { toStatus: 'PLANNING' }),
        (err) => err instanceof StoreError && err.code === 'INVALID_UNBLOCK',
      );

      // Unblock restores IN_REVIEW
      const resumed = store.unblockTask(task.id);
      assert.equal(resumed.status, 'IN_REVIEW');
      assert.equal(resumed.blockedFrom, null);
      assert.match(runRealValidator(join(tmpRoot, resumed.filePath)), /PASS \(0 errors/);
    });

    it('computes required reviewers per tier correctly', () => {
      assert.deepEqual(getRequiredReviewers({ tier: 'T2' }), ['@code-reviewer']);
      assert.deepEqual(getRequiredReviewers({ tier: 'T2', sensitiveSurface: true, userFacing: true }), [
        '@code-reviewer',
        '@security-auditor',
        '@qa-engineer',
      ]);
      assert.deepEqual(getRequiredReviewers({ tier: 'T3' }), [
        '@code-reviewer',
        '@security-auditor',
        '@qa-engineer',
      ]);
      assert.deepEqual(getRequiredReviewers({ tier: 'Prototype' }), []);
    });
  });

  describe('RN-05 File Overlap & Demand Queue', () => {
    it('rejects moving a second task to IN_PROGRESS when ## Files overlaps an active task', () => {
      const t1 = store.createTask({
        title: 'Tarefa A',
        quickCreate: true,
        files: ['hub/lib/shared.mjs', 'hub/lib/a.mjs'],
        assignee: '@developer',
      });
      const t2 = store.createTask({
        title: 'Tarefa B',
        quickCreate: true,
        files: ['./hub/lib/shared.mjs', 'hub/lib/b.mjs'],
        assignee: '@developer',
      });

      store.moveTask(t1.id, { toStatus: 'IN_PROGRESS', actor: '@developer' });

      assert.throws(
        () => store.moveTask(t2.id, { toStatus: 'IN_PROGRESS', actor: '@developer' }),
        (err) => err instanceof StoreError && err.code === 'FILE_CONFLICT' && err.statusCode === 409,
      );

      // Queue also reports t2 as ineligible due to file conflict
      const queue = store.getQueue({ agent: '@developer' });
      assert.equal(queue.eligible.length, 0);
      assert.equal(queue.ineligible.length, 1);
      assert.equal(queue.ineligible[0].taskId, t2.id);
      assert.match(queue.ineligible[0].reason, /Conflito de arquivos/);
    });
  });

  describe('Atomic Locks & Concurrent Claims (AC-10.3)', () => {
    it('guarantees exactly 1 winner out of 10 simultaneous claims on the same task', async () => {
      const task = store.createTask({
        title: 'Corrida de claim concorrente',
        quickCreate: true,
        files: ['hub/lib/race.mjs'],
        assignee: '@developer',
      });

      const attempts = Array.from({ length: 10 }, (_, idx) =>
        Promise.resolve().then(() => {
          try {
            const res = store.claimTask(task.id, {
              agent: '@developer',
              engine: `mock-${idx}`,
            });
            return { won: true, res };
          } catch (err) {
            return { won: false, code: err.code };
          }
        }),
      );

      const results = await Promise.all(attempts);
      const winners = results.filter((r) => r.won);
      const losers = results.filter((r) => !r.won);

      assert.equal(winners.length, 1, 'Expected exactly 1 claim winner');
      assert.equal(losers.length, 9, 'Expected exactly 9 claim rejections');
      assert.ok(
        losers.every((l) => l.code === 'ALREADY_CLAIMED' || l.code === 'NOT_CLAIMABLE'),
        `Unexpected loser codes: ${losers.map((l) => l.code).join(', ')}`,
      );

      const claimed = store.getTask(task.id);
      assert.equal(claimed.status, 'IN_PROGRESS');
      assert.ok(claimed.lock);

      // Releasing restores PLANNING and removes lock
      const released = store.releaseClaim(task.id, { agent: '@developer', reason: 'paused' });
      assert.equal(released.released, true);
      assert.equal(released.task.status, 'PLANNING');
      assert.equal(released.task.lock, null);
    });

    it('recovers stale TTL locks automatically', async () => {
      const task = store.createTask({ title: 'Lock expirado', quickCreate: true });
      const first = store.acquireLock(task.id, {
        agent: '@developer',
        engine: 'mock',
        ttlMs: 15,
      });
      assert.equal(first.ok, true);

      // Wait 40ms so TTL expires
      await new Promise((r) => setTimeout(r, 40));

      const second = store.acquireLock(task.id, {
        agent: '@qa-engineer',
        engine: 'claude',
      });
      assert.equal(second.ok, true);
      assert.equal(second.lock.agent, '@qa-engineer');
    });
  });

  describe('Optimistic Concurrency & Path Traversal Protection', () => {
    it('rejects stale expectedMtimeMs with 409 CONFLICT', () => {
      const task = store.createTask({ title: 'Conflito otimista', quickCreate: true });
      const absPath = join(tmpRoot, task.filePath);

      // Simulate external edit bumping mtime by +5 seconds
      const future = new Date(Date.now() + 5000);
      writeFileSync(absPath, readFileSync(absPath, 'utf8') + '\n', 'utf8');
      utimesSync(absPath, future, future);

      assert.throws(
        () => store.updateTask(task.id, { priority: 'P0' }, { expectedMtimeMs: task.mtimeMs }),
        (err) => err instanceof StoreError && err.code === 'CONFLICT' && err.statusCode === 409,
      );
    });

    it('rejects all path traversal and invalid task ID payloads', () => {
      const badIds = [
        '../secret',
        '..\\secret',
        'foo/bar',
        'foo\\bar',
        'task\0null',
        'UPPERCASE',
        '',
        '   ',
        '-leading-dash',
      ];
      for (const bad of badIds) {
        assert.throws(
          () => validateTaskId(bad),
          (err) => err instanceof StoreError && err.code === 'INVALID_TASK_ID' && err.statusCode === 400,
          `Expected "${bad}" to be rejected`,
        );
        assert.throws(
          () => store.getTask(bad),
          (err) => err instanceof StoreError && err.code === 'INVALID_TASK_ID',
        );
      }
    });
  });

  describe('Read-only repository readers (real workspace)', () => {
    it('reads 16 agents from AGENTS.md, incidents.jsonl, and gates from CLAUDE.md', () => {
      const repoStore = createStore(REPO_ROOT);

      const roster = repoStore.readRoster();
      assert.equal(roster.length, 16);
      const explorer = roster.find((a) => a.name === '@explorer');
      assert.ok(explorer);
      assert.equal(explorer.readOnly, true);
      assert.equal(explorer.fileExists, true);
      assert.equal(explorer.filePath, '.claude/agents/explorer.md');
      assert.ok(explorer.description.length > 20);
      assert.ok(Array.isArray(explorer.tools) && explorer.tools.includes('Read'));
      assert.ok(Array.isArray(explorer.hardRules) && explorer.hardRules.length >= 3);
      assert.ok(Array.isArray(explorer.method) && explorer.method.length >= 3);
      const ds = roster.find((a) => a.name === '@data-scientist');
      assert.ok(ds);
      assert.equal(ds.fileExists, true);
      const guardian = roster.find((a) => a.name === '@guardian');
      assert.ok(guardian);
      assert.equal(guardian.fileExists, true);
      assert.equal(guardian.readOnly, false);
      assert.equal(guardian.filePath, '.claude/agents/guardian.md');
      assert.ok(guardian.tools.includes('Bash'));
      assert.ok(guardian.hardRules.length >= 5);
      assert.ok(guardian.method.length >= 5);

      const incidents = repoStore.readIncidents();
      assert.ok(Array.isArray(incidents.open));
      assert.equal(incidents.total, incidents.open.length + incidents.fixedCount);
      assert.ok(incidents.fixedCount >= 20);

      const gates = repoStore.readGates();
      assert.ok(gates.some((g) => g.name === 'harness'));
      assert.ok(gates.some((g) => g.name === 'selftest'));
      const harnessGate = gates.find((g) => g.name === 'harness');
      // The value depends on what ran on this machine; tracker.test.mjs covers exact statuses with a fixture.
      assert.ok(['pass', 'fail', 'unrecorded', 'never'].includes(harnessGate.status), harnessGate.status);
      assert.equal(typeof harnessGate.warnings, 'number'); // value depends on the last local gate log
    });
  });

  describe('Coordinated Chains, Environments, Labels & Dependency Blocking', () => {
    it('creates tasks with environment, normalized labels, parentTaskId, dependsOn and validates rejections', () => {
      const parent = store.createTask({
        title: 'Épico de Integração CRM',
        environment: 'company',
        labels: ['CRM', 'Backend API', 'crm', 'Integração!'],
        priority: 'P1',
        assignee: '@tech-lead',
        acceptanceCriteria: ['Arquitetura documentada e aprovada'],
        files: ['docs/crm.md'],
      });
      assert.equal(parent.meta.environment, 'company');
      assert.deepEqual(parent.meta.labels, ['crm', 'backend-api', 'integracao']);

      const child = store.createTask({
        title: 'Conector Webhook CRM',
        environment: 'company',
        labels: 'webhook, crm',
        parentTaskId: parent.id,
        dependsOn: [parent.id],
        assignee: '@developer',
        acceptanceCriteria: ['Webhook validado com HMAC'],
        files: ['src/crm-webhook.mjs'],
      });
      assert.equal(child.meta.parentTaskId, parent.id);
      assert.deepEqual(child.meta.dependsOn, [parent.id]);

      const updated = store.updateTask(child.id, {
        environment: 'personal',
        labels: ['estudo', 'node-24'],
      });
      assert.equal(updated.meta.environment, 'personal');
      assert.deepEqual(updated.meta.labels, ['estudo', 'node-24']);

      assert.throws(
        () => store.createTask({ title: 'Invalid Env', environment: 'invalid', quickCreate: true }),
        (err) => err instanceof StoreError && err.code === 'INVALID_ENVIRONMENT' && err.statusCode === 400,
      );
      assert.throws(
        () => store.updateTask(child.id, { dependsOn: [child.id] }),
        (err) => err instanceof StoreError && err.code === 'SELF_DEPENDENCY' && err.statusCode === 400,
      );
    });

    it('createTaskChain resolves symbolic dependencies, links parent, passes validate-task.mjs, and rejects cycles', () => {
      assert.throws(
        () =>
          store.createTaskChain({
            environment: 'work',
            tasks: [
              { key: 'S1', title: 'Passo A', dependsOn: ['S2'], quickCreate: true },
              { key: 'S2', title: 'Passo B', dependsOn: ['S1'], quickCreate: true },
            ],
          }),
        (err) => err instanceof StoreError && err.code === 'DEPENDENCY_CYCLE' && err.statusCode === 400,
      );

      const chain = store.createTaskChain({
        environment: 'company',
        labels: ['pipeline', 'auth'],
        parent: {
          title: 'Fluxo de Autenticação OAuth',
          assignee: '@tech-lead',
          priority: 'P1',
          acceptanceCriteria: ['Fluxo OAuth completo e auditado'],
          files: ['docs/oauth.md'],
        },
        tasks: [
          {
            key: 'S2',
            title: 'Implementar endpoints OAuth',
            assignee: '@developer',
            priority: 'P1',
            labels: ['backend'],
            dependsOn: ['S1'],
            acceptanceCriteria: ['GET /auth/callback retorna 200'],
            files: ['src/auth/routes.mjs'],
          },
          {
            key: 'S1',
            title: 'Definir schema de tokens OAuth',
            assignee: '@tech-lead',
            priority: 'P0',
            labels: ['schema'],
            acceptanceCriteria: ['Tabela oauth_tokens especificada'],
            files: ['src/auth/schema.sql'],
          },
        ],
      });

      assert.ok(chain.parent);
      assert.equal(chain.tasks.length, 2);
      // Topological order creates S1 before S2
      assert.equal(chain.tasks[0].id, chain.idMap.S1);
      assert.equal(chain.tasks[1].id, chain.idMap.S2);
      assert.equal(chain.tasks[0].meta.parentTaskId, chain.parent.id);
      assert.deepEqual(chain.tasks[1].meta.dependsOn, [chain.idMap.S1]);
      assert.deepEqual(chain.tasks[1].meta.labels, ['pipeline', 'auth', 'backend']);

      for (const created of [chain.parent, ...chain.tasks]) {
        const out = runRealValidator(join(tmpRoot, created.filePath));
        assert.match(out, /Task file: PASS/);
        const md = readFileSync(join(tmpRoot, created.filePath), 'utf8');
        assert.match(md, /^## Orchestration/m);
      }
    });

    it('blocks queue eligibility and IN_PROGRESS transition until dependencies are COMMITTED', () => {
      const chain = store.createTaskChain({
        environment: 'work',
        tasks: [
          {
            key: 'S1',
            title: 'Base schema',
            boardLane: 'queued',
            assignee: '@developer',
            reviewer: '@code-reviewer',
            acceptanceCriteria: ['Schema criado'],
            files: ['src/s1.mjs'],
          },
          {
            key: 'S2',
            title: 'Consumer service',
            boardLane: 'queued',
            assignee: '@qa-engineer',
            reviewer: '@code-reviewer',
            dependsOn: ['S1'],
            acceptanceCriteria: ['Serviço testado'],
            files: ['src/s2.mjs'],
          },
        ],
      });

      const s1Id = chain.idMap.S1;
      const s2Id = chain.idMap.S2;

      const queueBefore = store.getQueue();
      assert.ok(queueBefore.eligible.some((i) => i.taskId === s1Id));
      const s2Ineligible = queueBefore.ineligible.find((i) => i.taskId === s2Id);
      assert.ok(s2Ineligible);
      assert.match(s2Ineligible.reason, /Aguardando dependência/);

      assert.throws(
        () => store.moveTask(s2Id, { toStatus: 'IN_PROGRESS', actor: '@qa-engineer' }),
        (err) => err instanceof StoreError && err.code === 'UNMET_DEPENDENCIES' && err.statusCode === 409,
      );

      // Advance S1 to COMMITTED
      store.moveTask(s1Id, { toStatus: 'IN_PROGRESS', actor: '@developer' });
      store.toggleAc(s1Id, 0, { done: true, evidence: 'ok', actor: '@developer' });
      store.moveTask(s1Id, { toStatus: 'IN_REVIEW', actor: '@developer' });
      store.updateTask(s1Id, { reviewersApproved: ['@code-reviewer'] }, { actor: '@code-reviewer' });
      store.moveTask(s1Id, { toStatus: 'READY_TO_COMMIT', actor: '@code-reviewer' });
      store.moveTask(s1Id, { toStatus: 'COMMITTED', actor: '@committer' });

      const queueAfter = store.getQueue();
      assert.ok(queueAfter.eligible.some((i) => i.taskId === s2Id));
      const movedS2 = store.moveTask(s2Id, { toStatus: 'IN_PROGRESS', actor: '@qa-engineer' });
      assert.equal(movedS2.status, 'IN_PROGRESS');
    });

    it('excludes parent cards from build queue and auto-syncs parent status as subtasks advance', () => {
      const chain = store.createTaskChain({
        environment: 'work',
        parent: {
          title: 'Épico Pai Auto-Sync',
          assignee: '@tech-lead',
          reviewer: '@code-reviewer',
          acceptanceCriteria: ['Subtarefas entregues'],
          files: ['docs/epic.md'],
        },
        tasks: [
          {
            key: 'S1',
            title: 'Subtarefa 1',
            boardLane: 'queued',
            assignee: '@developer',
            reviewer: '@code-reviewer',
            acceptanceCriteria: ['S1 feita'],
            files: ['src/sub1.mjs'],
          },
          {
            key: 'S2',
            title: 'Subtarefa 2',
            boardLane: 'queued',
            assignee: '@qa-engineer',
            reviewer: '@code-reviewer',
            acceptanceCriteria: ['S2 feita'],
            files: ['src/sub2.mjs'],
          },
        ],
      });

      const parentId = chain.parent.id;
      const s1Id = chain.idMap.S1;
      const s2Id = chain.idMap.S2;

      const initialQueue = store.getQueue();
      assert.equal(initialQueue.eligible.some((i) => i.taskId === parentId && i.kind === 'build'), false);
      assert.equal(initialQueue.ineligible.some((i) => i.taskId === parentId && i.kind === 'build'), false);

      store.moveTask(s1Id, { toStatus: 'IN_PROGRESS', actor: '@developer' });
      assert.equal(store.getTask(parentId).status, 'IN_PROGRESS');

      store.moveTask(s2Id, { toStatus: 'IN_PROGRESS', actor: '@qa-engineer' });
      store.moveTask(s1Id, { toStatus: 'IN_REVIEW', actor: '@developer' });
      assert.equal(store.getTask(parentId).status, 'IN_PROGRESS');

      store.moveTask(s2Id, { toStatus: 'IN_REVIEW', actor: '@qa-engineer' });
      assert.equal(store.getTask(parentId).status, 'IN_REVIEW');
    });
  });

  describe('Archiving & TTL Auto-Prune', () => {
    it('archives, unarchives, blocks archiving locked tasks, and excludes archived from queue', () => {
      const task = store.createTask({
        title: 'Card para arquivar',
        assignee: '@developer',
        boardLane: 'queued',
        quickCreate: true,
        files: ['src/arch.mjs'],
      });
      assert.equal(task.meta.archived, false);
      assert.ok(store.getQueue().eligible.some((i) => i.taskId === task.id));

      // Lock prevents archiving
      store.acquireLock(task.id, { agent: '@developer', engine: 'mock' });
      assert.throws(
        () => store.archiveTask(task.id),
        (err) => err instanceof StoreError && err.code === 'TASK_LOCKED' && err.statusCode === 409,
      );
      store.releaseLock(task.id, { agent: '@developer' });

      const archived = store.archiveTask(task.id, { actor: 'user' });
      assert.equal(archived.meta.archived, true);
      assert.ok(archived.meta.archivedAt);
      assert.ok(archived.meta.expiresAt);
      assert.equal(store.getQueue().eligible.some((i) => i.taskId === task.id), false);

      const unarchived = store.unarchiveTask(task.id, { actor: 'user' });
      assert.equal(unarchived.meta.archived, false);
      assert.equal(unarchived.meta.archivedAt, null);
      assert.equal(unarchived.meta.expiresAt, null);
      assert.ok(store.getQueue().eligible.some((i) => i.taskId === task.id));
    });

    it('pruneTasks auto-archives old closed/committed tasks, spares active ones, and deletes expired cards', () => {
      store.updateConfig({ autoArchiveDays: 7, autoExpireDays: 30 });

      const active = store.createTask({
        title: 'Ativa em planning',
        quickCreate: true,
        files: ['src/active.mjs'],
      });
      const cancelled = store.createTask({
        title: 'Cancelada antiga',
        quickCreate: true,
        files: ['src/old-cancelled.mjs'],
      });
      store.moveTask(cancelled.id, { toStatus: 'CANCELLED', actor: 'user' });

      const expiredTask = store.createTask({
        title: 'Arquivada expirada',
        quickCreate: true,
        files: ['src/expired.mjs'],
      });
      const now = Date.now();
      const thirtyFiveDaysAgo = now - 35 * 86400000;
      store.archiveTask(expiredTask.id, { actor: 'user', nowMs: thirtyFiveDaysAgo });

      // Simulate cancelled file being 10 days old
      const cancelledAbs = join(tmpRoot, cancelled.filePath);
      const tenDaysAgo = new Date(now - 10 * 86400000);
      utimesSync(cancelledAbs, tenDaysAgo, tenDaysAgo);

      // Simulate active file also being 10 days old (must NOT be auto-archived)
      const activeAbs = join(tmpRoot, active.filePath);
      utimesSync(activeAbs, tenDaysAgo, tenDaysAgo);

      const res = store.pruneTasks({ nowMs: now, actor: 'system' });
      assert.deepEqual(res.archived, [cancelled.id]);
      assert.deepEqual(res.deleted, [expiredTask.id]);

      assert.equal(store.getTask(active.id).meta.archived, false);
      assert.equal(store.getTask(cancelled.id).meta.archived, true);
      assert.equal(store.getTask(expiredTask.id), null);
      assert.equal(existsSync(join(tmpRoot, expiredTask.filePath)), false);
    });
  });

  describe('Scope edit after approval & terminal card validation', () => {
    it('sends a user-approved READY_TO_COMMIT card back to IN_REVIEW when files scope is edited', () => {
      const task = store.createTask({
        title: 'Card aprovado com escopo editado',
        acceptanceCriteria: ['Retorna 200 com JSON válido'],
        files: ['hub/lib/original.mjs'],
        assignee: '@developer',
        reviewer: '@code-reviewer',
        tier: 'T2',
      });

      store.moveTask(task.id, { toStatus: 'IN_PROGRESS', actor: '@developer' });
      store.toggleAc(task.id, 0, { done: true, evidence: 'test PASS' });
      store.moveTask(task.id, { toStatus: 'IN_REVIEW', actor: '@developer' });
      const approved = store.approveTask(task.id);
      assert.equal(approved.status, 'READY_TO_COMMIT');
      assert.ok(approved.meta.reviewersApproved.includes('user'));

      const edited = store.updateTask(task.id, { files: ['hub/lib/changed.mjs'] }, { actor: 'user' });
      assert.equal(edited.status, 'IN_REVIEW');
      assert.equal(edited.meta.boardLane, 'in_review');
      assert.equal(edited.meta.reviewersApproved.includes('user'), false);
      const md = readFileSync(join(tmpRoot, edited.filePath), 'utf8');
      assert.match(md, /^## Status:\s*IN_REVIEW$/m);
      assert.throws(
        () => store.moveTask(task.id, { toStatus: 'COMMITTED', actor: '@committer' }),
        (err) => err instanceof StoreError && err.code === 'INVALID_TRANSITION',
      );
    });

    it('does not require sections or acceptance criteria for CANCELLED and SUPERSEDED cards', () => {
      const cancelledMd = '# Task: Cancelada sem secoes\n\n## Status: CANCELLED\n';
      const supersededMd = '# Task: Substituida sem secoes\n\n## Status: SUPERSEDED: task-nova\n';

      const cCheck = validateTaskContent(cancelledMd, 'task-cancelada.md');
      assert.equal(cCheck.valid, true);
      assert.deepEqual(cCheck.errors, []);

      const sCheck = validateTaskContent(supersededMd, 'task-substituida.md');
      assert.equal(sCheck.valid, true);
      assert.deepEqual(sCheck.errors, []);

      const tasksDir = join(tmpRoot, '.specs', 'tasks');
      mkdirSync(tasksDir, { recursive: true });
      writeFileSync(join(tasksDir, 'task-cancelada.md'), cancelledMd, 'utf8');
      writeFileSync(join(tasksDir, 'task-substituida.md'), supersededMd, 'utf8');

      const cTask = store.getTask('task-cancelada');
      assert.equal(cTask.status, 'CANCELLED');
      assert.equal(cTask.valid, true);
      assert.deepEqual(cTask.validationErrors, []);

      const sTask = store.getTask('task-substituida');
      assert.equal(sTask.status, 'SUPERSEDED');
      assert.equal(sTask.valid, true);
      assert.deepEqual(sTask.validationErrors, []);
    });
  });
});
