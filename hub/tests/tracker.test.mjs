import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs, { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { describe, it, mock } from 'node:test';
import { buildEvent, parseHandoff } from '../../.claude/hooks/hub-events.mjs';
import { createActivity } from '../lib/activity.mjs';
import { detectCliBinary } from '../lib/adapters.mjs';
import { loadAgentToken } from '../lib/agent-token.mjs';
import { commitTask } from '../lib/committer.mjs';
import * as reconcile from '../lib/reconcile.mjs';
import { scopeMatch } from '../lib/scope.mjs';
import { atomicWriteFile, createStore } from '../lib/store.mjs';
import { createTracker } from '../lib/tracker.mjs';
import { createServer, deriveOrigin } from '../server.mjs';
import { cleanups, git, project, ready, repo, status, tempDir, withSystemConfig, write } from './tracker-helpers.mjs';

describe('scope matching', () => {
  it('matches folders, globs and braces, and prefers the most specific', () => {
    assert.ok(scopeMatch(['apps/api/app/{models,services}/audit/**'], 'apps/api/app/services/audit/x.rb') > 0);
    assert.equal(scopeMatch(['apps/api/app/{models,services}/audit/**'], 'apps/api/app/views/audit/x.rb'), -1);
    assert.equal(scopeMatch(['src/a.js'], 'src/a.json'), -1);
    assert.ok(scopeMatch(['apps/web/src/**'], 'apps/web/src/a.ts') > scopeMatch(['apps/**'], 'apps/web/src/a.ts'));
  });
});

describe('self-tracking from git', () => {
  it('the first scan is a baseline: work that was already there moves nothing', async () => {
    const p = project();
    write(p.dir, 'src/a.js');
    const t = p.card('Alfa', ['src/a.js']);
    await p.tracker.scan();
    assert.equal(status(p, t), 'PLANNING');
    assert.equal(p.tracker.list().length, 0);
  });

  it('a file changed in a sibling worktree moves its card to IN_PROGRESS with source and time, and undo restores it for good', async () => {
    const p = project();
    const t = p.card('Alfa', ['src/alfa/**']);
    await p.tracker.scan();
    write(p.v2, 'src/alfa/x.js');
    await p.tracker.scan();
    assert.equal(status(p, t), 'IN_PROGRESS');
    const [e] = p.tracker.list({ taskId: t.id });
    assert.equal(e.source, 'files');
    assert.equal(e.verified, true);
    assert.deepEqual(e.change, { from: 'PLANNING', to: 'IN_PROGRESS' });
    assert.deepEqual(e.evidence.files, ['src/alfa/x.js']);
    assert.equal(e.evidence.branch, 'v2');
    assert.ok(Date.parse(e.ts));

    p.tracker.undo(e.id);
    assert.equal(status(p, t), 'PLANNING');
    write(p.v2, 'src/alfa/y.js');
    await p.tracker.scan();
    assert.equal(status(p, t), 'PLANNING', 'an undone move is not applied again');
    assert.throws(() => p.tracker.undo(e.id), { code: 'ALREADY_UNDONE' });
  });

  it('two cards that declare the same file: records it and moves neither', async () => {
    const p = project();
    const a = p.card('Alfa', ['pkg/**']);
    const b = p.card('Beta', ['pkg/**']);
    await p.tracker.scan();
    write(p.dir, 'pkg/x.js');
    await p.tracker.scan();
    assert.deepEqual([status(p, a), status(p, b)], ['PLANNING', 'PLANNING']);
    const [e] = p.tracker.list();
    assert.equal(e.type, 'ambiguous');
    assert.equal(e.taskId, null);
    assert.equal(e.evidence.candidates.length, 2);
  });

  it('an active card wins over a planned one that declares the same area', async () => {
    const p = project();
    const planned = p.card('Alfa', ['apps/web/**']);
    const active = p.card('Beta', ['apps/**']);
    p.store.moveTask(active.id, { toStatus: 'IN_PROGRESS' });
    await p.tracker.scan();
    write(p.dir, 'apps/web/x.js');
    await p.tracker.scan();
    assert.equal(status(p, planned), 'PLANNING');
    assert.equal(p.tracker.list()[0].taskId, active.id);
  });

  it('work with no card creates one draft, reuses it, and undo archives it without coming back', async () => {
    const p = project();
    await p.tracker.scan();
    write(p.v2, 'lib/one.js');
    await p.tracker.scan();
    write(p.v2, 'lib/two.js');
    await p.tracker.scan();
    const drafts = p.store.listTasks();
    assert.equal(drafts.length, 1);
    assert.ok(drafts[0].meta.labels.includes('rascunho'));
    assert.equal(drafts[0].status, 'PLANNING');
    assert.equal(drafts[0].valid, true);
    p.tracker.undo(p.tracker.list().find((e) => e.type === 'draft_created').id);
    assert.equal(p.store.getTask(drafts[0].id).meta.archived, true);
    write(p.v2, 'lib/two.js');
    await p.tracker.scan();
    assert.equal(p.store.listTasks().length, 1);
  });

  it('keeps the draft when the worktree switches branch, from main a day later, or when work is committed on the new branch between scans', async () => {
    // 1. Worktree v2 switches to a new branch with uncommitted files still pending
    const p1 = project();
    await p1.tracker.scan();
    write(p1.v2, 'lib/pending.js');
    await p1.tracker.scan();
    const [d1] = p1.store.listTasks();
    assert.equal(d1.meta.archived, false);
    git(p1.v2, 'checkout', '-q', '-b', 'feat-x');
    await p1.tracker.scan();
    assert.equal(p1.store.getTask(d1.id).meta.archived, false, 'draft must stay open after branch switch in v2');

    // 2. From main branch, switches to a new branch, and a day passes
    const p2 = project();
    let clock = Date.now();
    const t2 = createTracker({ store: p2.store, now: () => clock });
    cleanups.push(() => t2.stop());
    await t2.scan();
    write(p2.dir, 'lib/from-main.js');
    await t2.scan();
    const [d2] = p2.store.listTasks();
    assert.equal(d2.meta.archived, false);
    git(p2.dir, 'checkout', '-q', '-b', 'feat-from-main');
    clock += 25 * 3600_000;
    await t2.scan();
    assert.equal(p2.store.getTask(d2.id).meta.archived, false, 'draft from main must stay open a day later after branch switch');

    // 3. Work is committed on the new branch between scans (not yet merged to main)
    const p3 = project();
    await p3.tracker.scan();
    write(p3.v2, 'lib/committed.js');
    await p3.tracker.scan();
    const [d3] = p3.store.listTasks();
    assert.equal(d3.meta.archived, false);
    git(p3.v2, 'checkout', '-q', '-b', 'feat-committed');
    git(p3.v2, 'add', 'lib/committed.js');
    git(p3.v2, 'commit', '-q', '-m', 'wip: committed on new branch');
    await p3.tracker.scan();
    assert.equal(p3.store.getTask(d3.id).meta.archived, false, 'draft must stay open while committed on unmerged branch');

    // Once merged into main, the draft can be archived
    git(p3.dir, 'merge', '-q', '--no-edit', 'feat-committed');
    await p3.tracker.scan();
    assert.equal(p3.store.getTask(d3.id).meta.archived, true, 'draft archives once merged into main');
  });

  it('a commit on a worktree branch that names the card moves it to IN_REVIEW and never further', async () => {
    const p = project();
    const t = p.card('Parser de grafos', ['src/g.js']);
    await p.tracker.scan();
    write(p.v2, 'src/g.js');
    git(p.v2, 'add', 'src/g.js');
    git(p.v2, 'commit', '-q', '-m', 'feat(graph): Parser de grafos');
    await p.tracker.scan();
    assert.equal(status(p, t), 'IN_REVIEW');
    const e = p.tracker.list({ taskId: t.id }).find((x) => x.type === 'commit');
    assert.equal(e.evidence.hash, git(p.v2, 'rev-parse', 'HEAD'));
  });

  it('gate runs reach the active card of that worktree with command and exit code', async () => {
    const p = project();
    const t = p.card('Alfa', ['src/a.js']);
    await p.tracker.scan();
    write(p.v2, 'src/a.js');
    await p.tracker.scan();
    write(p.v2, 'CLAUDE.md', '## Verification\n| Gate | Command | Baseline |\n|---|---|---|\n| unit | `node -e "process.exit(3)"` | exit0 |\n');
    spawnSync(process.execPath, [join(repo, 'scripts', 'gate.mjs'), '--root', p.v2]);
    await p.tracker.scan();
    const e = p.tracker.list({ taskId: t.id }).find((x) => x.source === 'gate');
    assert.equal(e.evidence.exitCode, 3);
    assert.equal(e.evidence.pass, false);
    assert.match(e.evidence.command, /process\.exit\(3\)/);
  });

  it('flags cards in progress with no activity', () => {
    const p = project();
    const t = p.card('Alfa', ['src/a.js']);
    p.store.moveTask(t.id, { toStatus: 'IN_PROGRESS' });
    const later = createTracker({ store: p.store, now: () => Date.now() + 25 * 3600_000 });
    assert.equal(later.summarize(p.store.listTasks()).get(t.id).stale, true);
    assert.equal(p.tracker.summarize(p.store.listTasks()).get(t.id).stale, false);
  });

  it('keeps events and pending work across a restart, and only one process tracks a project', async () => {
    const p = project();
    const t = p.card('Alfa', ['src/a.js']);
    await p.tracker.scan();
    await p.tracker.stop();
    write(p.dir, 'src/a.js'); // changed while the hub was off
    const again = createTracker({ store: p.store });
    cleanups.push(() => again.stop());
    await again.scan();
    assert.equal(status(p, t), 'IN_PROGRESS');
    await again.stop();

    write(p.dir, '.specs/logs/hub/tracker.lock', JSON.stringify({ pid: process.ppid }));
    const third = createTracker({ store: p.store });
    write(p.dir, 'src/a.js');
    const before = third.list().length;
    await third.scan();
    assert.equal(third.status().mode, 'passive');
    assert.equal(third.list().length, before);
  });
});

describe('the tracker lock', () => {
  const LOCK = '.specs/logs/hub/tracker.lock';
  const lock = (p) => JSON.parse(readFileSync(join(p.dir, LOCK), 'utf8'));
  const ago = (ms) => new Date(Date.now() - ms).toISOString();

  it('is taken from a live PID that stopped rewriting it: the number can belong to another program', async () => {
    const p = project();
    write(p.dir, LOCK, JSON.stringify({ pid: process.ppid, at: ago(3600_000) }));
    await p.tracker.scan();
    assert.equal(p.tracker.status().mode, 'active');
    assert.equal(lock(p).pid, process.pid);
  });

  it('is left alone while fresh, is rewritten by its holder and is given up to a newer holder', async () => {
    const p = project();
    await p.tracker.scan();
    write(p.dir, LOCK, JSON.stringify({ pid: process.pid, at: ago(3600_000) }));
    await p.tracker.scan();
    assert.ok(Date.now() - Date.parse(lock(p).at) < 60_000);

    write(p.dir, LOCK, JSON.stringify({ pid: process.ppid, at: ago(1000) }));
    await p.tracker.scan();
    assert.equal(p.tracker.status().mode, 'passive');
    assert.equal(lock(p).pid, process.ppid);
  });

  it('lost in the middle of a scan, nothing more is written and the lock of the other hub stays', async () => {
    const p = project();
    const card = p.card('Alfa', ['src/a.js']);
    await p.tracker.scan();
    write(p.dir, 'src/a.js');
    const running = p.tracker.scan(); // waiting on git from here on
    const state = '.specs/logs/hub/tracker-state.json';
    const theirs = readFileSync(join(p.dir, state), 'utf8');
    write(p.dir, LOCK, JSON.stringify({ pid: process.ppid, at: ago(1000) }));
    await running;
    assert.equal(p.tracker.status().mode, 'passive');
    assert.equal(readFileSync(join(p.dir, state), 'utf8'), theirs);
    assert.equal(status(p, card), 'PLANNING');
    await p.tracker.stop();
    assert.equal(lock(p).pid, process.ppid);
  });

  it('a lock dated ahead of this clock does not keep the hub passive', async () => {
    const p = project();
    write(p.dir, LOCK, JSON.stringify({ pid: process.ppid, at: ago(-3600_000) }));
    await p.tracker.scan();
    assert.equal(p.tracker.status().mode, 'active');
  });
});

describe('tracking health', () => {
  const LOCK = '.specs/logs/hub/tracker.lock';
  const NOW = Date.parse('2026-12-28T12:00:00.000Z');
  const iso = (ms) => new Date(ms).toISOString();
  /** A tracker with a clock of its own, whose timer never fires during the test. */
  function watched(p, clock, intervalMs = 60_000) {
    const tracker = createTracker({ store: p.store, now: () => clock.now });
    cleanups.push(() => tracker.stop());
    return { tracker, start: () => tracker.start(intervalMs), told: () => { const { health, since } = tracker.status(); return [health, since]; } };
  }

  it('off, then starting, then ok', async () => {
    const p = project();
    const { tracker, start, told } = watched(p, { now: NOW });
    assert.deepEqual(told(), ['off', null]);
    start();
    assert.deepEqual(told(), ['starting', null]);
    await tracker.scan();
    assert.deepEqual(told(), ['ok', null]);
    await tracker.stop();
    assert.deepEqual(told(), ['off', null]);
  });

  it('another process that keeps the lock: passive since the first time, and a full wait again after taking over', async () => {
    const p = project();
    const clock = { now: NOW };
    const { tracker, start, told } = watched(p, clock);
    const renew = () => write(p.dir, LOCK, JSON.stringify({ pid: process.ppid, at: iso(clock.now) }));
    renew();
    start();
    await tracker.scan();
    assert.deepEqual(told(), ['passive', iso(NOW)]);
    clock.now += 10 * 60_000;
    renew();
    await tracker.scan();
    assert.deepEqual(told(), ['passive', iso(NOW)]);

    clock.now += 10 * 60_000; // the other one died
    const scan = tracker.scan();
    assert.deepEqual(told(), ['starting', null], 'not stopped: it was not its turn until now');
    await scan;
    assert.deepEqual(told(), ['ok', null]);
    clock.now += 60_000;
    renew();
    await tracker.scan();
    assert.deepEqual(told(), ['passive', iso(clock.now)], 'a new date when it happens again');
  });

  it('a scan that always fails is stopped, although the mode stays active', async () => {
    const p = project();
    const clock = { now: NOW };
    const { tracker, start, told } = watched(p, clock);
    start();
    await tracker.scan();
    clock.now += 60_000;
    const last = clock.now;
    await tracker.scan();
    rmSync(join(p.dir, '.specs/logs/hub/tracker-state.json'));
    mkdirSync(join(p.dir, '.specs/logs/hub/tracker-state.json')); // a folder in its place: it cannot be saved
    clock.now = last + 5 * 60_000;
    await assert.rejects(tracker.scan());
    assert.deepEqual(told(), ['ok', null]);
    clock.now += 1;
    await assert.rejects(tracker.scan());
    assert.deepEqual(told(), ['stopped', iso(last)]);
    assert.equal(tracker.status().mode, 'active');
  });

  it('without any scan it counts from the start, and a long interval waits for 4 of them', async () => {
    const p = project();
    mkdirSync(join(p.dir, '.specs/logs/hub/tracker-state.json'), { recursive: true });
    const clock = { now: NOW };
    const { tracker, start, told } = watched(p, clock, 10 * 60_000);
    start();
    await assert.rejects(tracker.scan());
    clock.now += 40 * 60_000;
    assert.deepEqual(told(), ['starting', null]);
    clock.now += 1;
    assert.deepEqual(told(), ['stopped', iso(NOW)]);
  });

  it('an unreadable board is board_problem, never stopped, not even right after the repair', async () => {
    const p = project();
    p.card('Alfa', ['src/a.js']);
    const clock = { now: NOW };
    const { tracker, start, told } = watched(p, clock);
    start();
    await tracker.scan();
    const boardFile = join(p.dir, '.specs/hub/board.json');
    const good = readFileSync(boardFile);
    writeFileSync(boardFile, '<<<<<<< HEAD');
    clock.now += 60 * 60_000;
    await tracker.scan();
    assert.deepEqual(told(), ['board_problem', null]);
    writeFileSync(boardFile, good);
    assert.deepEqual(told(), ['ok', null]);
  });

  it('a folder without cards, or the worktree of another checkout, is unavailable even with tracking off', () => {
    const p = project();
    const bare = join(tempDir(), 'bare');
    mkdirSync(bare);
    write(p.v2, '.specs/tasks/.gitkeep', '');
    for (const dir of [bare, p.v2]) {
      const { start, told } = watched({ store: createStore(dir) }, { now: NOW });
      assert.deepEqual(told(), ['unavailable', null]);
      start();
      assert.deepEqual(told(), ['unavailable', null]);
    }
  });
});

describe('an agent that came back', () => {
  const NOW = Date.parse('2026-12-28T12:00:00.000Z');
  const iso = (ms) => new Date(ms).toISOString();
  const saved = (p, id) => JSON.parse(readFileSync(join(p.dir, '.specs/logs/hub/tracker-state.json'), 'utf8')).agents[id];
  function setup() {
    const p = project();
    const clock = { now: NOW };
    const tracker = createTracker({ store: p.store, now: () => clock.now });
    const t = p.card('Alfa', ['src/a.js']);
    const send = (event, extra = {}) => tracker.ingestAgentEvent({ event, agent: 'developer', session: 's', agentId: 'a1', taskIds: [t.id], ...extra });
    return { p, clock, tracker, t, send };
  }

  it('after its finish: the first start has no return date, the second has one', () => {
    const { p, clock, send } = setup();
    send('start');
    assert.equal(saved(p, 'a1').resumedAt, undefined);
    clock.now += 60_000;
    send('finish', { status: 'DONE' });
    clock.now += 60_000;
    send('start');
    assert.deepEqual([saved(p, 'a1').startedAt, saved(p, 'a1').resumedAt], [iso(clock.now), iso(clock.now)]);
  });

  it('cut off without a finish: a start 30 min later only leaves the date; a copy of a start leaves nothing', () => {
    const { p, clock, tracker, t, send } = setup();
    send('start');
    p.store.moveTask(t.id, { toStatus: 'PLANNING' });
    const events = tracker.list().length;
    const nothing = (message) => assert.deepEqual([saved(p, 'a1').startedAt, saved(p, 'a1').resumedAt], [iso(NOW), undefined], message);
    clock.now += 3000;
    send('start');
    nothing('a copy seconds later');
    clock.now = NOW + 30 * 60_000 - 1;
    send('start');
    nothing('just under 30 min');
    tracker.ingestAgentEvent({ event: 'start', agent: 'developer', agentId: 'a1' }, { ts: iso(NOW + 24 * 3600_000) });
    nothing('a date from the future');

    clock.now = NOW + 40 * 60_000;
    assert.deepEqual(send('start'), []);
    const back = iso(clock.now);
    assert.deepEqual([saved(p, 'a1').startedAt, saved(p, 'a1').resumedAt], [iso(NOW), back]);
    clock.now += 3000;
    send('start');
    assert.equal(saved(p, 'a1').resumedAt, back, 'a copy of the return');
    assert.equal(tracker.list().length, events);
    assert.equal(status(p, t), 'PLANNING');
  });
});

describe('agent dispatches', () => {
  it('start moves to IN_PROGRESS; finish is a claim, and the hub looks at git before IN_REVIEW', async () => {
    const p = project();
    const t = p.card('Alfa', ['src/a.js']);
    await p.tracker.scan();
    const send = (e) => p.tracker.ingestAgentEvent({ session: 's1', agent: 'developer', ...e });
    send({ event: 'dispatch', taskIds: [t.id] });
    assert.equal(status(p, t), 'PLANNING', 'a dispatch may still be refused');
    send({ event: 'start', agentId: 'a1' });
    assert.equal(status(p, t), 'IN_PROGRESS');
    assert.equal(p.tracker.summarize(p.store.listTasks()).get(t.id).agents[0].agent, '@developer');

    send({ event: 'finish', agentId: 'a1', status: 'DONE', files: ['src/a.js', '../../etc/passwd'] });
    let e = p.tracker.list({ taskId: t.id })[0];
    assert.equal(status(p, t), 'IN_PROGRESS');
    assert.equal(e.verified, false);
    assert.deepEqual([e.evidence.filesMissing, e.evidence.filesOutside], [['src/a.js'], ['../../etc/passwd']]);
    assert.match(e.note, /^1 arquivo\(s\) citados não existem/);

    write(p.v2, 'src/a.js');
    send({ event: 'start', agentId: 'a2', taskIds: [t.id] });
    send({ event: 'finish', agentId: 'a2', status: 'DONE', files: ['src/a.js'] });
    assert.equal(status(p, t), 'IN_PROGRESS', 'the word of the agent moves nothing');
    await p.tracker.scan();
    assert.equal(status(p, t), 'IN_REVIEW');
    e = p.tracker.list({ taskId: t.id }).find((x) => x.evidence.agentId === 'a2' && x.type === 'agent_finish');
    assert.deepEqual(e.evidence.filesFound, ['src/a.js']);
    assert.deepEqual([e.verified, e.change, e.evidence.confirmed], [false, { from: 'IN_PROGRESS', to: 'IN_REVIEW' }, true]);
    assert.equal(p.store.getTask(t.id).acceptanceCriteria[0].done, false, 'a claim never ticks a criterion');
  });

  it('a file outside the project is said not to be checked, never missing, and does not hold the card by itself', async () => {
    const p = project();
    write(p.base, 'fora/existe.md');
    const t = p.card('Alfa', ['src/a.js']);
    await p.tracker.scan();
    const run = async (agentId, files) => {
      const send = (e) => p.tracker.ingestAgentEvent({ agent: 'developer', session: 's', agentId, taskIds: [t.id], ...e });
      send({ event: 'start' });
      write(p.dir, 'src/a.js');
      send({ event: 'finish', status: 'DONE', files });
      await p.tracker.scan();
      return p.tracker.list({ taskId: t.id }).find((e) => e.type === 'agent_finish' && e.evidence.agentId === agentId);
    };
    const outside = [join(p.base, 'fora', 'existe.md'), join(p.base, 'fora', 'nao-existe.md')];
    let e = await run('only', outside);
    assert.equal(e.note, '2 arquivo(s) fora deste projeto: não conferido. Card não movido.');
    assert.deepEqual([e.evidence.filesFound, e.evidence.filesMissing, e.evidence.filesOutside], [[], [], outside], 'one that exists and one that does not look the same');
    assert.equal(status(p, t), 'IN_PROGRESS');
    e = await run('missing', [...outside, 'src/sumiu.js']);
    assert.match(e.note, /^1 arquivo\(s\) citados não existem/);
    assert.equal(status(p, t), 'IN_PROGRESS');
    e = await run('both', [...outside, 'src/a.js']);
    assert.equal(e.note, '2 arquivo(s) fora deste projeto: não conferido.');
    assert.equal(status(p, t), 'IN_REVIEW', 'the file of the card was seen changing in git');
  });

  it('a path that starts at a home folder, a variable or an address is outside, not a name inside the project', () => {
    const p = project();
    const outside = ['~/x.md', '~fulano/x.md', '$HOME/x.md', '${HOME}/x.md', '$env:TEMP/x.md', '%TEMP%\\x.md', 'file:///c/x.md', 'https://x.y/z.md'];
    const own = ['src/$id.tsx', '$id.tsx', '~x.md'];
    const [e] = p.tracker.ingestAgentEvent({ event: 'finish', agent: 'developer', session: 's', agentId: 'a', status: 'DONE', files: [...outside, ...own] });
    assert.deepEqual([e.evidence.filesOutside, e.evidence.filesMissing], [outside, own]);
  });

  it('a forged finish moves nothing: unchanged file, file outside the card, change older than the start, agent never seen', async () => {
    const p = project();
    write(p.dir, 'README.md');
    write(p.dir, 'src/old.js');
    const t = p.card('Alfa', ['src/a.js', 'src/old.js']);
    await p.tracker.scan();
    const run = async (agentId, files, { start = true, between = () => {} } = {}) => {
      if (start) p.tracker.ingestAgentEvent({ event: 'start', agent: 'developer', session: 's', agentId, taskIds: [t.id] });
      between();
      p.tracker.ingestAgentEvent({ event: 'finish', agent: 'developer', session: 's', agentId, taskIds: [t.id], status: 'DONE', files });
      await p.tracker.scan();
      assert.notEqual(status(p, t), 'IN_REVIEW', agentId);
      return p.tracker.list({ taskId: t.id }).find((e) => e.type === 'agent_finish' && e.evidence.agentId === agentId).note;
    };
    assert.match(await run('unchanged', ['src/old.js']), /não viu mudança/);
    assert.match(await run('outside', ['README.md'], { between: () => write(p.dir, 'README.md') }), /não viu mudança/);
    write(p.dir, 'src/a.js');
    await p.tracker.scan();
    await new Promise((r) => setTimeout(r, 5));
    assert.match(await run('older', ['src/a.js']), /não viu mudança/);
    assert.match(await run('unseen', ['src/a.js'], { start: false, between: () => write(p.dir, 'src/a.js') }), /não viu este agente começar/);
  });

  it('stores only checked fields: free text sent as evidence is dropped, also when another hub owns the project', async () => {
    const p = project();
    const t = p.card('Alfa', ['src/a.js']);
    const e = { event: 'finish', agent: 'developer', session: 's', agentId: 'a', taskIds: [t.id], status: 'DONE', files: ['src/a.js', 'DB_PASSWORD=falso'], evidence: 'falso', extra: 'falso' };
    await p.tracker.scan();
    p.tracker.ingestAgentEvent(e);
    assert.ok(!JSON.stringify(p.tracker.list()).includes('falso'));
    await p.tracker.stop();
    write(p.dir, '.specs/logs/hub/tracker.lock', JSON.stringify({ pid: process.ppid }));
    const passive = createTracker({ store: p.store });
    await passive.scan();
    passive.ingestAgentEvent({ ...e, agentId: 'b' });
    const spooled = readFileSync(join(p.dir, '.specs/logs/hub/agent-spool.jsonl'), 'utf8');
    assert.match(spooled, /"agentId":"b"/);
    assert.ok(!spooled.includes('falso'));
  });

  it('the same event by request and by spool counts once; a resumed agent counts again', async () => {
    const p = project();
    const t = p.card('Alfa', ['src/a.js']);
    await p.tracker.scan();
    const at = (s) => ({ ts: new Date(Date.UTC(2026, 11, 24, 12, 0, s)).toISOString() });
    const e = { agent: 'developer', session: 's', agentId: 'a1', taskIds: [t.id] };
    p.tracker.ingestAgentEvent({ ...e, event: 'start' }, at(0));
    p.tracker.ingestAgentEvent({ ...e, event: 'start' }, at(1));
    p.tracker.ingestAgentEvent({ ...e, event: 'finish', status: 'DONE' }, at(30));
    p.tracker.ingestAgentEvent({ ...e, event: 'start' }, at(0));
    assert.equal(p.tracker.list({ taskId: t.id }).length, 2);
    p.tracker.ingestAgentEvent({ ...e, event: 'start' }, at(50));
    assert.equal(p.tracker.list({ taskId: t.id }).length, 3);
  });

  it('an agent first seen without a card begins on the one a later start names, as in any start', async () => {
    const p = project();
    const t = p.card('Alfa', ['src/a.js']);
    const r = p.card('Beta', ['src/b.js']);
    const changes = [];
    const tracker = createTracker({ store: p.store, onChange: (why) => changes.push(why) });
    cleanups.push(() => tracker.stop());
    await tracker.scan();
    const start = (extra) => tracker.ingestAgentEvent({ event: 'start', session: 's', ...extra });
    start({ agent: 'developer', agentId: 'a1' });
    start({ agent: 'code-reviewer', agentId: 'r1' });
    changes.length = 0;
    const [event] = start({ agent: 'developer', agentId: 'a1', taskIds: [t.id] });
    assert.equal(status(p, t), 'IN_PROGRESS');
    assert.deepEqual([event.taskId, event.type, event.change, changes], [t.id, 'agent_start', { from: 'PLANNING', to: 'IN_PROGRESS' }, ['agent']]);
    assert.equal(start({ agent: 'code-reviewer', agentId: 'r1', taskIds: [r.id] }).length, 1);
    assert.equal(status(p, r), 'PLANNING', 'a reviewer moves nothing');
    assert.deepEqual(start({ agent: 'developer', agentId: 'a1', taskIds: [t.id] }), [], 'told once');
  });

  it('a reviewer finishing never moves the card', async () => {
    const p = project();
    const t = p.card('Alfa', ['src/a.js']);
    p.store.moveTask(t.id, { toStatus: 'IN_PROGRESS' });
    write(p.dir, 'src/a.js');
    p.tracker.ingestAgentEvent({ event: 'finish', agent: '@code-reviewer', taskIds: [t.id], status: 'DONE', files: ['src/a.js'] });
    assert.equal(status(p, t), 'IN_PROGRESS');
  });
});

describe('hub-events hook', () => {
  const finish = {
    hook_event_name: 'SubagentStop', session_id: 'abc', agent_id: 'a1', agent_type: 'developer', cwd: '/x',
    last_assistant_message: 'secret plan\n## Handoff\nSTATUS: DONE_WITH_CONCERNS\nSUMMARY: private words\nEVIDENCE: npm test → 3 passed, token=abcdef123456\nFILES: `src/a.js` (+3/-1), docs/b.md\nNEEDS: @qa-engineer — check it',
  };

  it('sends identifiers, structured handoff fields and the summary, no other free text', () => {
    const e = buildEvent(finish, {});
    assert.equal(e.status, 'DONE_WITH_CONCERNS');
    assert.deepEqual(e.files, ['src/a.js', 'docs/b.md']);
    assert.deepEqual(e.needs, ['@qa-engineer']);
    const sent = JSON.stringify(e);
    assert.deepEqual(Object.keys(e).sort(), ['agent', 'agentId', 'event', 'files', 'needs', 'root', 'session', 'status', 'summary']);
    assert.equal(e.summary, 'private words');
    assert.deepEqual(parseHandoff('## Handoff\nSTATUS: DONE\nFILES: src/a.js, DB_PASSWORD=a/b, see the notes in docs/x.md\n').files, ['src/a.js']);
    for (const leak of ['secret plan', 'npm test', 'abcdef123456', 'check it', '"abc"']) assert.ok(!sent.includes(leak), leak);

    const d = buildEvent({ hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: 'abc', tool_input: { subagent_type: 'developer', description: 'do', prompt: 'Build .specs/tasks/task-v2-core-01.md with hunter2' } }, {});
    assert.deepEqual(d.taskIds, ['task-v2-core-01']);
    assert.ok(!JSON.stringify(d).includes('hunter2'));
    assert.equal(parseHandoff('no block').status, 'UNKNOWN');
  });

  it('sends the dispatch id, and only that when the dispatch fails or is denied', () => {
    const call = (hook_event_name, extra = {}) => buildEvent({ hook_event_name, tool_name: 'Agent', tool_use_id: 'toolu_01AB', session_id: 'abc', cwd: '/x', tool_input: { subagent_type: 'developer', prompt: 'task-v2-core-01 hunter2' }, ...extra }, {});
    assert.equal(call('PreToolUse').dispatchId, 'toolu_01AB');
    for (const name of ['PostToolUseFailure', 'PermissionDenied']) {
      const e = call(name, { error: 'token=abcdef123456', reason: '[private reason]' });
      assert.deepEqual(Object.keys(e).sort(), ['agent', 'dispatchId', 'event', 'root', 'session'], name);
      assert.deepEqual([e.event, e.dispatchId, e.agent], ['dispatch_failed', 'toolu_01AB', 'developer']);
      assert.equal(call(name, { tool_use_id: 'free text here' }), null, 'no usable id: nothing to drop');
      assert.equal(call(name, { tool_name: 'Bash' }), null);
    }
    assert.ok(!('dispatchId' in call('PreToolUse', { tool_use_id: 'free text here' })));
  });

  it('hub down: exits 0, silent, fast, and the spooled event is read at the next scan', async () => {
    const p = project();
    const t = p.card('Alfa', ['src/a.js']);
    const run = (input) => spawnSync(process.execPath, [join(repo, '.claude', 'hooks', 'hub-events.mjs')], {
      input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: p.dir, HARNESS_HUB_PORT: '1' },
    });
    const at = Date.now();
    const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Task', session_id: 's', tool_input: { subagent_type: 'developer', prompt: t.id } });
    assert.ok(Date.now() - at < 3000);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
    run({ hook_event_name: 'SubagentStart', session_id: 's', agent_id: 'z', agent_type: 'developer' });
    assert.equal(spawnSync(process.execPath, [join(repo, '.claude', 'hooks', 'hub-events.mjs')], { input: 'not json' }).status, 0);
    await p.tracker.scan();
    assert.equal(status(p, t), 'IN_PROGRESS');
    assert.equal(existsSync(join(p.dir, '.specs', 'logs', 'hub', 'agent-spool.jsonl')), false);
  });

  // The harness repository turns the hook on for itself (user's decision); installed projects start without it.
  it('is not enabled in the settings shipped to other projects', () => {
    const f = '.claude/templates/settings.harness.json';
    assert.ok(!readFileSync(join(repo, f), 'utf8').includes('hub-events'), f);
  });
});

describe('API', () => {
  it('state carries project, origin and tracking; the hook event reaches the card; the timeline can be undone', async () => {
    const p = project();
    const t = p.card('CORE-01 Alfa', ['src/a.js'], { labels: ['m1'] });
    const tokenFile = join(p.base, 'home', 'agent-token');
    const agentToken = loadAgentToken(tokenFile);
    assert.equal(loadAgentToken(tokenFile), agentToken, 'kept across restarts');
    const hub = createServer({ rootDir: p.dir, workspacesDir: p.base, homeRootDir: p.base, pinnedRoots: [], port: 0, skipCliCheck: true, trackIntervalMs: 3600_000, agentToken });
    const { port } = await hub.start();
    cleanups.push(() => hub.stop());
    const call = (method, path, body, headers = { 'X-Hub-Token': agentToken }) => new Promise((ok, no) => {
      const req = http.request({ host: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
        let s = '';
        res.on('data', (c) => (s += c));
        res.on('end', () => ok({ code: res.statusCode, body: JSON.parse(s) }));
      });
      req.on('error', no);
      req.end(body ? JSON.stringify(body) : undefined);
    });
    // forged: no token, wrong token, and a page on another local port or on the hub itself, even with the token
    const forged = { root: p.dir, event: 'start', agent: 'developer', session: 's', agentId: 'f', taskIds: [t.id] };
    assert.equal((await call('POST', '/api/agent-events', forged, {})).code, 401);
    assert.equal((await call('POST', '/api/agent-events', forged, { 'X-Hub-Token': '0'.repeat(64) })).code, 401);
    for (const origin of ['http://localhost:5173', `http://127.0.0.1:${port}`]) {
      assert.equal((await call('POST', '/api/agent-events', forged, { 'X-Hub-Token': agentToken, Origin: origin })).code, 403);
    }
    assert.equal((await call('PATCH', `/api/tasks/${t.id}`, { priority: 'P0' }, { Origin: 'http://localhost:5173' })).code, 403, 'other local pages cannot write');
    assert.equal((await call('PATCH', `/api/tasks/${t.id}`, { priority: 'P0' }, { Origin: `http://127.0.0.1:${port}` })).code, 200);
    assert.equal(status(p, t), 'PLANNING');
    assert.ok(!JSON.stringify((await call('GET', '/api/state')).body).includes(agentToken), 'no page can read the token');

    // the hook sends that token and no Origin
    const seen = [];
    const probe = http.createServer((req, res) => {
      seen.push(req.headers);
      res.writeHead(202).end();
    });
    await new Promise((r) => probe.listen(0, '127.0.0.1', r));
    cleanups.push(() => probe.close());
    const hook = spawn(process.execPath, [join(repo, '.claude', 'hooks', 'hub-events.mjs')], { env: { ...process.env, CLAUDE_PROJECT_DIR: p.base, HARNESS_HUB_PORT: String(probe.address().port), HARNESS_HUB_TOKEN_FILE: tokenFile } });
    hook.stdin.end(JSON.stringify({ hook_event_name: 'SubagentStart', session_id: 'h', agent_id: 'h1', agent_type: 'researcher' }));
    assert.equal(await new Promise((r) => hook.on('close', r)), 0);
    assert.deepEqual([seen[0]?.['x-hub-token'], seen[0]?.origin], [agentToken, undefined]);

    // the session runs in the linked worktree; the board lives in the main checkout
    assert.equal((await call('POST', '/api/agent-events', { root: p.v2, event: 'dispatch', agent: 'developer', session: 's', taskIds: [t.id] })).code, 202);
    assert.equal((await call('POST', '/api/agent-events', { root: p.v2, event: 'start', agent: 'developer', session: 's', agentId: 'q' })).code, 202);
    const state = (await call('GET', '/api/state')).body;
    const card = state.tasks.find((x) => x.id === t.id);
    assert.equal(card.status, 'IN_PROGRESS');
    assert.deepEqual(card.project, { id: 'app', name: 'app' });
    assert.equal(card.origin.front, 'CORE');
    assert.equal(card.origin.milestone, 'm1');
    assert.equal(card.tracking.agents[0].agent, '@developer');
    assert.equal(state.roster.length ? state.roster.find((a) => a.name === '@developer').status : 'active', 'active');
    const { events } = (await call('GET', `/api/tasks/${t.id}/timeline`)).body;
    assert.equal((await call('POST', `/api/events/${events[0].id}/undo`, {})).code, 200);
    assert.equal((await call('GET', `/api/tasks/${t.id}`)).body.task.status, 'PLANNING');
    assert.equal((await call('POST', '/api/agent-events', { root: '//server/share', event: 'start', agent: 'developer' })).code, 404);
    assert.equal((await call('POST', '/api/agent-events', { root: 'C:/nowhere', event: 'start', agent: 'developer' })).code, 404);
    assert.equal((await call('POST', '/api/agent-events', { root: p.dir, event: 'start', agent: '<x>' })).code, 400);
  });

  it('origin names the parent card', () => {
    const o = deriveOrigin({ title: 'x', meta: { parentTaskId: 'task-p' } }, new Map([['task-p', { title: 'Pai' }]]));
    assert.equal(o.parentTitle, 'Pai');
  });
});

describe('defects found in the StreamGate use', () => {
  it('metadata written only in the card file is shown; board.json wins when it has a value', () => {
    const p = project();
    write(p.dir, '.specs/tasks/task-x.md', '# Task: X\n\n## Status: PLANNING\n\n## Orchestration\n- **Environment:** personal\n- **Agent:** @designer (desenho) e @developer (construção)\n- **Priority:** P0\n- **Labels:** v2, m1\n- **Parent:** none\n- **Depends on:** task-y, task-z\n');
    let { meta } = p.store.getTask('task-x');
    assert.deepEqual([meta.priority, meta.assignee, meta.environment, meta.parentTaskId], ['P0', '@designer', 'personal', null]);
    assert.deepEqual(meta.labels, ['v2', 'm1']);
    assert.deepEqual(meta.dependsOn, ['task-y', 'task-z']);
    p.store.updateTask('task-x', { priority: 'P3' });
    ({ meta } = p.store.getTask('task-x'));
    assert.equal(meta.priority, 'P3');
  });

  it('"Status: IN_PROGRESS" without the heading marks is not shown as planned, and is still reported', () => {
    const p = project();
    write(p.dir, '.specs/tasks/task-x.md', '# X\n\nStatus: IN_PROGRESS\n\n## Problem\nStatus: SHIPPED is only text here\n');
    const t = p.store.getTask('task-x');
    assert.equal(t.status, 'IN_PROGRESS');
    assert.ok(t.validationErrors.some((e) => /Status/.test(e)));
  });

  it('gate status comes from the recorded exit code; a log alone never reads as a pass', () => {
    const p = project();
    write(p.dir, 'CLAUDE.md', '## Verification\n| Gate | Command | Baseline |\n|---|---|---|\n| types | `tsc` | exit0 |\n| lint | `eslint` | exit0 |\n| old | `x` | exit0 |\n');
    write(p.dir, '.specs/logs/gate-types.log', '');
    write(p.dir, '.specs/logs/gate-lint.log', '3 problems');
    write(p.dir, '.specs/logs/gate-old.log', '3 problems');
    write(p.dir, '.specs/logs/gate-results.jsonl', '{"gate":"types","pass":true,"exitCode":0,"finishedAt":"2026-01-01T00:00:00.000Z"}\n{"gate":"lint","pass":false,"exitCode":1,"finishedAt":"2026-01-01T00:00:00.000Z"}\n');
    assert.deepEqual(p.store.readGates().map((g) => g.status), ['pass', 'fail', 'unrecorded']);
  });

  it('commit is refused when the declared files are not in this checkout, or when others staged files', () => {
    const p = project();
    const elsewhere = ready(p, 'Alfa', ['src/only-in-v2.js']);
    assert.throws(() => commitTask(p.dir, p.store, elsewhere.id, { runGate: false }), { code: 'FILES_NOT_FOUND' });
    assert.equal(status(p, elsewhere), 'READY_TO_COMMIT');
    write(p.dir, 'mine.js');
    write(p.dir, 'theirs.js');
    git(p.dir, 'add', 'theirs.js');
    const mine = ready(p, 'Beta', ['mine.js']);
    assert.throws(() => commitTask(p.dir, p.store, mine.id, { runGate: false }), { code: 'FOREIGN_STAGED_FILES' });
    git(p.dir, 'reset', '-q');
    assert.ok(commitTask(p.dir, p.store, mine.id, { runGate: false }).commitHash);
  });

  it('announces changes in a folder created after the watch started', async () => {
    const p = project();
    const dir = join(p.base, 'fresh');
    mkdirSync(join(dir, '.specs'), { recursive: true });
    const store = createStore(dir);
    const seen = new Promise((ok) => {
      const w = store.watch(() => ok(true));
      cleanups.push(() => w.close());
    });
    mkdirSync(join(dir, '.specs', 'tasks'));
    setTimeout(() => appendFileSync(join(dir, '.specs', 'tasks', 'task-a.md'), '# A\n'), 100);
    assert.equal(await Promise.race([seen, new Promise((ok) => setTimeout(() => ok(false), 4000).unref())]), true);
  });

  it('does not probe the AI CLIs again on every request', () => {
    let calls = 0;
    const probe = () => ({ installed: Boolean(++calls), version: null });
    detectCliBinary('fake-cli', { now: 1000, probe });
    detectCliBinary('fake-cli', { now: 2000, probe });
    assert.equal(calls, 1);
    detectCliBinary('fake-cli', { now: 1000 + 11 * 60_000, probe });
    assert.equal(calls, 2);
  });
});

describe('system git config', () => {
  withSystemConfig('[core]\n\tautocrlf = maybe\n\texcludesFile = C:/hidden-by-system\n\teol = lf\n');
  it('only known values of the line ending keys come back', async () => {
    assert.deepEqual(await reconcile.lineEndingConfig(tempDir()), ['-c', 'core.eol=lf']);
  });
});

describe('unreadable board.json', () => {
  const damaged = '<<<<<<< HEAD\n{"tasks":{}}\n=======\r\n';
  it('the tracker writes nothing, says why, and catches up when the file is repaired', async () => {
    const p = project();
    const boardFile = join(p.dir, '.specs/hub/board.json');
    const other = p.card('Beta', ['z.js'], { tier: 'T3', sensitiveSurface: true });
    const t = p.card('Alfa', ['src/a.js']);
    const gone = p.card('Gama', ['src/c.js']);
    await p.tracker.scan();
    const good = readFileSync(boardFile);
    const card = readFileSync(join(p.dir, t.filePath));
    writeFileSync(boardFile, damaged);
    write(p.dir, 'src/a.js');
    write(p.dir, 'lib/unowned.js');
    p.tracker.ingestAgentEvent({ event: 'start', agent: 'developer', session: 's', agentId: 'a', taskIds: [gone.id] });
    await p.tracker.scan();
    assert.equal(readFileSync(boardFile, 'utf8'), damaged);
    assert.deepEqual(readFileSync(join(p.dir, t.filePath)), card);
    assert.equal(p.store.listTasks().length, 3);
    assert.match(p.tracker.status().reason, /board\.json/);

    writeFileSync(boardFile, good);
    await p.tracker.scan();
    assert.equal(p.tracker.status().reason, null);
    assert.equal(status(p, t), 'IN_PROGRESS');
    assert.equal(status(p, gone), 'IN_PROGRESS', 'the agent event was kept');
    const { meta } = p.store.getTask(other.id);
    assert.deepEqual([meta.tier, meta.sensitiveSurface], ['T3', true]);
  });

  it('no git commit is made', () => {
    const p = project();
    write(p.dir, 'src/a.js');
    const t = ready(p, 'Alfa', ['src/a.js']);
    const head = git(p.dir, 'rev-parse', 'HEAD');
    writeFileSync(join(p.dir, '.specs/hub/board.json'), damaged);
    assert.throws(() => commitTask(p.dir, p.store, t.id, { runGate: false }), { code: 'BOARD_UNREADABLE' });
    assert.equal(git(p.dir, 'rev-parse', 'HEAD'), head);
  });
});

describe('the state file of the tracker', () => {
  const LOGS = '.specs/logs/hub';
  const file = (p, name = 'tracker-state.json') => join(p.dir, LOGS, name);
  const asides = (p) => readdirSync(join(p.dir, LOGS)).filter((f) => f.includes('.corrupt-'));
  const start = (tracker, agentId) => tracker.ingestAgentEvent({ event: 'start', agent: 'developer', session: 's', agentId });
  const again = (p, options) => {
    const tracker = createTracker({ store: p.store, ...options });
    cleanups.push(() => tracker.stop());
    return tracker;
  };
  const agentsOf = (p) => Object.keys(JSON.parse(readFileSync(file(p), 'utf8')).agents);

  it('damaged: set aside as it was, and the last good copy goes on', async () => {
    for (const content of ['', '\0'.repeat(500), '{"agents":', '[]', 'null']) {
      const p = project();
      start(p.tracker, 'a1');
      write(p.dir, `${LOGS}/tracker-state.json`, content);
      const tracker = again(p);
      tracker.list();
      assert.deepEqual([readFileSync(file(p), 'utf8'), asides(p)], [content, []], 'looking changes nothing');
      start(tracker, 'a2');
      assert.deepEqual(agentsOf(p), ['a1', 'a2'], JSON.stringify(content.slice(0, 9)));
      assert.equal(asides(p).length, 1);
      assert.match(asides(p)[0], /^tracker-state\.json\.corrupt-\d{4}-\d\d-\d\dT/);
      assert.equal(readFileSync(file(p, asides(p)[0]), 'utf8'), content);
      start(tracker, 'a3');
      assert.equal(asides(p).length, 1, 'once');
    }
  });

  it('missing: the last good copy goes on too, and there is nothing to set aside', () => {
    const p = project();
    start(p.tracker, 'a1');
    rmSync(file(p));
    start(again(p), 'a2');
    assert.deepEqual([agentsOf(p), asides(p)], [['a1', 'a2'], []]);
    for (const name of ['tracker-state.json', 'tracker-state.last-good.json']) rmSync(file(p, name));
    start(again(p), 'a3');
    assert.deepEqual([agentsOf(p), asides(p)], [['a3'], []], 'with neither, a new project');
  });

  it('with no good copy either it starts empty, still keeping the damaged file, for 30 days', async () => {
    const p = project();
    write(p.dir, `${LOGS}/tracker-state.json`, '{torn');
    write(p.dir, `${LOGS}/tracker-state.last-good.json`, '{torn too');
    await p.tracker.scan();
    assert.deepEqual([agentsOf(p), asides(p).length], [[], 1]);
    await p.tracker.stop();
    await again(p, { now: () => Date.now() + 31 * 24 * 3600_000 }).scan();
    assert.deepEqual(asides(p), []);
  });

  it('in use by another program: throws, writes nothing, and goes on once it can be read', async () => {
    const p = project();
    start(p.tracker, 'a1');
    const good = readFileSync(file(p), 'utf8');
    const real = fs.readFileSync;
    for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
      const tracker = again(p);
      const failing = mock.method(fs, 'readFileSync', (path, ...rest) => {
        if (String(path).endsWith('tracker-state.json')) throw Object.assign(new Error(code), { code });
        return real(path, ...rest);
      });
      syncBuiltinESMExports();
      try {
        assert.throws(() => start(tracker, 'a2'), { code });
        await assert.rejects(tracker.scan(), { code });
        assert.match(tracker.status().reason, /não pôde ser lido agora/);
        assert.equal(tracker.list().length, 1, 'the board still opens');
        assert.equal(tracker.summarize(p.store.listTasks()).size, 0);
      } finally {
        failing.mock.restore();
        syncBuiltinESMExports();
      }
      assert.deepEqual([readFileSync(file(p), 'utf8'), asides(p), existsSync(file(p, 'tracker.lock'))], [good, [], false]);
      await tracker.scan();
      assert.deepEqual([agentsOf(p), tracker.status().reason], [['a1'], null]);
      await tracker.stop();
      writeFileSync(file(p), good);
    }
  });

  it('a last good copy that cannot be written does not stop the save, and is tried again at the next one', () => {
    const p = project();
    const copy = file(p, 'tracker-state.last-good.json');
    start(p.tracker, 'a1');
    rmSync(copy);
    mkdirSync(copy); // a folder in its place: the rename over it fails
    start(p.tracker, 'a2');
    assert.deepEqual(agentsOf(p), ['a1', 'a2']);
    rmSync(copy, { recursive: true });
    start(p.tracker, 'a3');
    assert.equal(readFileSync(copy, 'utf8'), readFileSync(file(p), 'utf8'));
  });

  it('that cannot be read when the lock is taken back does not lose the event', async () => {
    for (const failures of [1, Infinity]) {
      const p = project();
      await p.tracker.scan();
      write(p.dir, `${LOGS}/tracker.lock`, JSON.stringify({ pid: process.ppid, at: new Date(Date.now() - 3600_000).toISOString() }));
      const real = fs.readFileSync;
      let failed = 0;
      const failing = mock.method(fs, 'readFileSync', (path, ...rest) => {
        if (String(path).endsWith('tracker-state.json') && (failed += 1) <= failures) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
        return real(path, ...rest);
      });
      syncBuiltinESMExports();
      let outcome;
      try {
        outcome = start(p.tracker, 'a1');
      } catch (err) {
        outcome = err;
      } finally {
        failing.mock.restore();
        syncBuiltinESMExports();
      }
      assert.ok(failed > 0);
      assert.deepEqual(outcome, [], `${failures}: kept for later`);
      await p.tracker.scan();
      assert.deepEqual(agentsOf(p), ['a1']);
    }
  });

  it('a field of the wrong kind is replaced alone', () => {
    const p = project();
    write(p.dir, `${LOGS}/tracker-state.json`, JSON.stringify({ agents: null, pending: 'x', done: [], since: 5, other: 1 }));
    start(p.tracker, 'a1');
    const saved = JSON.parse(readFileSync(file(p), 'utf8'));
    assert.deepEqual([Object.keys(saved.agents), saved.pending, saved.done, saved.since, saved.other], [['a1'], [], {}, 5, 1]);
    assert.deepEqual(asides(p), []);
  });

  it('is on the disk before it takes the place of the old one', () => {
    const p = project();
    const calls = [];
    const spies = ['fsyncSync', 'renameSync'].map((name) => {
      const real = fs[name];
      return mock.method(fs, name, (...args) => { calls.push(name); return real(...args); });
    });
    syncBuiltinESMExports();
    try {
      atomicWriteFile(join(p.dir, 'x.json'), 'conteúdo');
    } finally {
      for (const s of spies) s.mock.restore();
      syncBuiltinESMExports();
    }
    assert.deepEqual(calls, ['fsyncSync', 'renameSync']);
    assert.equal(readFileSync(join(p.dir, 'x.json'), 'utf8'), 'conteúdo');
  });
});

describe('the number of an agent', () => {
  it('is by name, fixed until the end, kept by one that comes back, and free again a day after', async () => {
    const p = project();
    let clock = Date.now();
    const tracker = createTracker({ store: p.store, now: () => clock });
    cleanups.push(() => tracker.stop());
    const stateFile = join(p.dir, '.specs/logs/hub/tracker-state.json');
    const numbers = () => Object.fromEntries(Object.entries(JSON.parse(readFileSync(stateFile, 'utf8')).agents).map(([id, a]) => [id, a.number]));
    const send = (event, agentId, agent = 'developer') => {
      clock += 10_000;
      return tracker.ingestAgentEvent({ event, agent, session: 's', agentId, ...(event === 'finish' && { status: 'DONE' }) });
    };
    for (const id of ['a', 'b']) send('start', id);
    send('start', 'c', 'designer');
    assert.deepEqual(numbers(), { a: 1, b: 2, c: 1 });
    assert.equal(send('finish', 'a')[0].evidence.number, 1);
    send('start', 'd');
    assert.deepEqual(numbers(), { b: 2, c: 1, d: 3 }, 'the one that ended is still on the screen');
    send('start', 'a');
    assert.equal(numbers().a, 1);
    send('finish', 'a');
    clock += 24 * 3600_000;
    send('start', 'e');
    assert.deepEqual(numbers(), { b: 2, c: 1, d: 3, e: 1 });
    send('start', 'a');
    assert.equal(numbers().a, 2, 'its number was given to another meanwhile, and nobody heard of b for 6 h');
    send('start', 'b'); // it was only cut off
    assert.equal(numbers().b, 3);
    assert.equal(new Set(['a', 'b', 'e'].map((id) => numbers()[id])).size, 3);
  });

  it('one still using tools after 6 h keeps its number; one that stopped using them does not', () => {
    const p = project();
    let clock = Date.now();
    const activity = createActivity({ now: () => clock });
    const tracker = createTracker({ store: p.store, now: () => clock, lastToolAt: activity.lastToolAt });
    cleanups.push(() => tracker.stop());
    const start = (agentId) => tracker.ingestAgentEvent({ event: 'start', agent: 'developer', session: 's', agentId });
    const numberOf = (id) => JSON.parse(readFileSync(join(p.dir, '.specs/logs/hub/tracker-state.json'), 'utf8')).agents[id].number;
    start('quiet');
    start('busy');
    clock += 5 * 3600_000;
    activity.record({ tool: 'Read', agentId: 'busy', agent: 'developer' }, 'app');
    clock += 2 * 3600_000;
    start('c');
    start('d');
    assert.deepEqual(['quiet', 'busy', 'c', 'd'].map(numberOf), [1, 2, 1, 3]);
    assert.equal(activity.lastToolAt('quiet'), null);
  });

  it('agents saved by an earlier version get one by the order they started', async () => {
    const p = project();
    const agent = (hours) => ({ agent: '@developer', session: 's', taskIds: [], startedAt: new Date(Date.now() - hours * 3600_000).toISOString() });
    write(p.dir, '.specs/logs/hub/tracker-state.json', JSON.stringify({ agents: { late: agent(1), early: agent(2), torn: null } }));
    p.tracker.ingestAgentEvent({ event: 'start', agent: 'explorer', session: 's', agentId: 'x' });
    const { agents } = JSON.parse(readFileSync(join(p.dir, '.specs/logs/hub/tracker-state.json'), 'utf8'));
    assert.deepEqual([agents.early.number, agents.late.number, agents.x.number], [1, 2, 1]);
  });
});

describe('late and archived agent events', () => {
  it('dispatches read long after they happened are matched by their own time', async () => {
    const p = project();
    const [a, b] = [p.card('Alfa', ['a.js']), p.card('Beta', ['b.js'])];
    await p.tracker.scan();
    const line = (event, agentId, taskIds, s) => JSON.stringify({ event, agent: 'developer', session: agentId, agentId, taskIds, ts: new Date(Date.now() - 20 * 60_000 + s * 1000).toISOString() });
    write(p.dir, '.specs/logs/hub/agent-spool.jsonl', [line('dispatch', 'x', [a.id], 0), line('dispatch', 'y', [b.id], 1), line('start', 'x', [], 2), line('start', 'y', [], 3)].join('\n'));
    await p.tracker.scan();
    assert.deepEqual([status(p, a), status(p, b)], ['IN_PROGRESS', 'IN_PROGRESS']);
  });

  it('an agent event does not move an archived card', async () => {
    const p = project();
    const t = p.card('Alfa', ['a.js']);
    p.store.archiveTask(t.id);
    await p.tracker.scan();
    p.tracker.ingestAgentEvent({ event: 'start', agent: 'developer', session: 's', agentId: 'a', taskIds: [t.id] });
    assert.equal(status(p, t), 'PLANNING');
  });
});

describe('events queued while the board was unreadable', () => {
  it('a finish that arrives right after the repair finds the queued start', async () => {
    const p = project();
    const boardFile = join(p.dir, '.specs/hub/board.json');
    const t = p.card('Alfa', ['src/a.js']);
    await p.tracker.scan();
    const good = readFileSync(boardFile);
    writeFileSync(boardFile, '<<<<<<< HEAD');
    const send = (e) => p.tracker.ingestAgentEvent({ session: 's', agent: 'developer', agentId: 'a', taskIds: [t.id], ...e });
    send({ event: 'start' });
    write(p.dir, 'src/a.js');
    writeFileSync(boardFile, good);
    send({ event: 'finish', status: 'DONE', files: ['src/a.js'] });
    await p.tracker.scan();
    assert.equal(status(p, t), 'IN_REVIEW');
    assert.deepEqual(p.tracker.summarize(p.store.listTasks()).get(t.id).agents, []);
    assert.deepEqual(p.tracker.list({ taskId: t.id }).filter((e) => e.source === 'agent').map((e) => e.type).sort(), ['agent_finish', 'agent_start']);
  });
});
