// The same cases run with system core.autocrlf true and false, each in its own test file so that they run at the same time.
// Not a test file itself.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { commitTask } from '../lib/committer.mjs';
import { createTracker } from '../lib/tracker.mjs';
import { cleanups, git, project, ready, status, withSystemConfig, write } from './tracker-helpers.mjs';

const commitIn = (dir, rel, message, date = null) => {
  write(dir, rel);
  git(dir, 'add', rel);
  execFileSync('git', ['commit', '-q', '-m', message], { cwd: dir, env: { ...process.env, ...(date ? { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } : {}) } });
  return git(dir, 'rev-parse', 'HEAD');
};

export function fileCases(autocrlf) {
  describe(`what the hub sees in git, system core.autocrlf=${autocrlf}`, () => {
    withSystemConfig(`[core]\n\tautocrlf = ${autocrlf}\n`);

    it('files git itself wrote again are not a change; a real edit is', async () => {
      const p = project();
      const names = ['src/1.js', 'src/2.js', 'src/3.js'];
      for (const f of names) commitIn(p.dir, f, 'chore: seed');
      for (const f of names) rmSync(join(p.dir, f));
      git(p.dir, 'checkout', '--', 'src');
      const t = p.card('Alfa', ['src/**']);
      await p.tracker.scan();
      const later = new Date(Date.now() + 10_000);
      for (const f of names) utimesSync(join(p.dir, f), later, later);
      await p.tracker.scan();
      assert.equal(status(p, t), 'PLANNING');
      assert.equal(p.tracker.list().length, 0);
      write(p.dir, 'src/2.js');
      await p.tracker.scan();
      assert.deepEqual(p.tracker.list({ taskId: t.id })[0].evidence.files, ['src/2.js']);
    });

    it('a draft the user edited is left alone; new work without a card gets a new draft', async () => {
      for (const edit of [{ files: ['lib/**', 'docs/x.md'] }, { labels: [] }]) {
        const p = project();
        await p.tracker.scan();
        write(p.dir, 'lib/one.js');
        await p.tracker.scan();
        const [draft] = p.store.listTasks();
        const edited = p.store.updateTask(draft.id, edit);
        write(p.dir, 'other/z.js');
        await p.tracker.scan();
        assert.deepEqual(p.store.getTask(draft.id).files, edited.files);
        const fresh = p.store.listTasks().filter((t) => t.id !== draft.id);
        assert.deepEqual(fresh.map((t) => t.files), [['other/z.js']]);
      }
    });

    it('a staged rename and a staged deletion are committed', () => {
      const p = project();
      for (const f of ['src/a.js', 'src/b.js']) commitIn(p.dir, f, 'chore: seed');
      git(p.dir, 'mv', 'src/a.js', 'src/new.js');
      const changes = () => git(p.dir, 'show', '--no-renames', '--name-status', '--format=', 'HEAD', '--', 'src').split('\n').sort();
      const moved = ready(p, 'Renomeia', ['src/**']);
      commitTask(p.dir, p.store, moved.id, { runGate: false });
      assert.deepEqual(changes(), ['A\tsrc/new.js', 'D\tsrc/a.js']);
      git(p.dir, 'rm', '-q', 'src/b.js');
      const removed = ready(p, 'Remove', ['src/b.js']);
      commitTask(p.dir, p.store, removed.id, { runGate: false });
      assert.deepEqual(changes(), ['D\tsrc/b.js']);
      assert.equal(git(p.dir, 'status', '--porcelain', '--', 'src'), '');
    });
  });
}

export function commitCases(autocrlf) {
  describe(`commits the hub sees, system core.autocrlf=${autocrlf}`, () => {
    withSystemConfig(`[core]\n\tautocrlf = ${autocrlf}\n`);

    it('a commit made by the hub is recorded on its card and creates no draft, whatever the message', async () => {
      const p = project();
      await p.tracker.scan();
      for (const [i, message] of [null, 'chore: outro texto'].entries()) {
        write(p.dir, `src/${i}.js`);
        const t = ready(p, `Card ${i}`, [`src/${i}.js`]);
        commitTask(p.dir, p.store, t.id, { runGate: false, message });
        await p.tracker.scan();
        assert.equal(p.store.listTasks().length, i + 1, 'no draft');
        assert.equal(status(p, t), 'COMMITTED');
        const e = p.tracker.list({ taskId: t.id }).find((x) => x.type === 'commit');
        assert.equal(e?.evidence.hash, git(p.dir, 'rev-parse', 'HEAD'));
      }
    });

    it('checking out an old branch moves no newer card and creates no draft', async () => {
      const p = project();
      const main = git(p.dir, 'branch', '--show-current');
      git(p.dir, 'checkout', '-q', '-b', 'old');
      commitIn(p.dir, 'src/g.js', 'feat(graph): Parser de grafos', '2026-01-01T00:00:00Z');
      commitIn(p.dir, 'lib/z.js', 'chore: resto', '2026-01-01T00:00:00Z');
      git(p.dir, 'checkout', '-q', main);
      const t = p.card('Parser de grafos', ['src/g.js']);
      await p.tracker.scan();
      git(p.dir, 'checkout', '-q', 'old');
      await p.tracker.scan();
      assert.equal(status(p, t), 'PLANNING');
      assert.equal(p.store.listTasks().length, 1);
    });

    it('commits made before the first scan stay part of the baseline after a checkout away and back', async () => {
      const p = project();
      const main = git(p.dir, 'branch', '--show-current');
      git(p.dir, 'branch', 'side');
      const t = p.card('Parser de grafos', ['src/g.js']);
      commitIn(p.dir, 'src/g.js', 'feat(graph): Parser de grafos');
      const later = createTracker({ store: p.store, now: () => Date.now() + 3600_000 });
      cleanups.push(() => later.stop());
      for (const branch of [main, 'side', main]) {
        git(p.dir, 'checkout', '-q', branch);
        await later.scan();
      }
      assert.equal(status(p, t), 'PLANNING');
    });

    it('a commit counts once: merging it does not take the card back from who returned it', async () => {
      const p = project();
      const t = p.card('Parser de grafos', ['src/g.js']);
      await p.tracker.scan();
      commitIn(p.v2, 'src/g.js', 'feat(graph): Parser de grafos');
      await p.tracker.scan();
      assert.equal(status(p, t), 'IN_REVIEW');
      p.store.moveTask(t.id, { toStatus: 'IN_PROGRESS' });
      git(p.dir, 'merge', '-q', '--ff-only', 'v2');
      await p.tracker.scan();
      assert.equal(status(p, t), 'IN_PROGRESS');
      assert.equal(p.tracker.list({ taskId: t.id }).filter((e) => e.type === 'commit').length, 1);
    });

    it('an undone commit is never applied again, not even after new work and in a third worktree', async () => {
      const p = project();
      const v3 = join(p.base, 'app-v3');
      git(p.dir, 'worktree', 'add', '-q', '-b', 'v3', v3);
      const t = p.card('Parser de grafos', ['src/**']);
      await p.tracker.scan();
      commitIn(p.v2, 'src/g.js', 'feat(graph): Parser de grafos');
      await p.tracker.scan();
      p.tracker.undo(p.tracker.list({ taskId: t.id }).find((e) => e.type === 'commit').id);
      write(p.dir, 'src/other.js');
      await p.tracker.scan();
      assert.equal(status(p, t), 'IN_PROGRESS', 'new work still counts');
      git(v3, 'merge', '-q', '--ff-only', 'v2');
      await p.tracker.scan();
      assert.equal(status(p, t), 'IN_PROGRESS');
    });

    it('undoing a commit gives the card back the note that its files are not known', async () => {
      const p = project();
      const t = p.card('Parser de grafos', ['TBD: @tech-lead define']);
      await p.tracker.scan();
      commitIn(p.v2, 'src/g.js', 'feat(graph): Parser de grafos');
      await p.tracker.scan();
      assert.deepEqual(p.store.getTask(t.id).files, ['src/g.js']);
      p.tracker.undo(p.tracker.list({ taskId: t.id }).find((e) => e.type === 'commit').id);
      const back = p.store.getTask(t.id);
      assert.deepEqual([back.status, back.filesPending], ['PLANNING', '@tech-lead define']);
    });
  });
}

/** Ways of writing the same work again: the commit gets another hash, the change stays the same. */
const REWRITES = {
  'a rebase': (p) => {
    commitIn(p.dir, 'docs/base.md', 'docs: base andou');
    git(p.v2, 'rebase', '-q', git(p.dir, 'branch', '--show-current'));
  },
  'an amend of the message only': (p) => git(p.v2, 'commit', '--amend', '-q', '-m', 'feat(graph): Parser de grafos, texto revisto'),
  'a squash merge of the single commit': (p) => {
    git(p.dir, 'merge', '-q', '--squash', 'v2');
    git(p.dir, 'commit', '-q', '-m', 'feat(graph): Parser de grafos (squash)');
  },
};

/** A card taken to IN_REVIEW by a commit on v2. */
async function reviewed(content = undefined) {
  const p = project();
  const t = p.card('Parser de grafos', ['src/**']);
  await p.tracker.scan();
  write(p.v2, 'src/g.js', content);
  git(p.v2, 'add', 'src/g.js');
  git(p.v2, 'commit', '-q', '-m', 'feat(graph): Parser de grafos');
  await p.tracker.scan();
  assert.equal(status(p, t), 'IN_REVIEW');
  return { p, t, commitEvent: () => p.tracker.list({ taskId: t.id }).find((e) => e.type === 'commit') };
}

export function rewriteCases(autocrlf) {
  describe(`rewritten commits, system core.autocrlf=${autocrlf}`, () => {
    withSystemConfig(`[core]\n\tautocrlf = ${autocrlf}\n`);

    for (const [name, rewrite] of Object.entries(REWRITES)) {
      it(`${name} does not take the card back from the reviewer who returned it`, async () => {
        const { p, t } = await reviewed();
        p.store.moveTask(t.id, { toStatus: 'IN_PROGRESS' });
        rewrite(p);
        await p.tracker.scan();
        assert.equal(status(p, t), 'IN_PROGRESS');
      });
    }

    it('a rebase of older work does not start a card created after it', async () => {
      const p = project();
      let clock = Date.now() - 3 * 24 * 3600_000;
      const tracker = createTracker({ store: p.store, now: () => clock });
      cleanups.push(() => tracker.stop());
      await tracker.scan();
      clock = Date.now();
      commitIn(p.v2, 'src/g.js', 'chore: rascunho', new Date(Date.now() - 24 * 3600_000).toISOString());
      const t = p.card('Alfa', ['src/**']);
      REWRITES['a rebase'](p);
      await tracker.scan();
      assert.equal(status(p, t), 'PLANNING');
    });

    it('an amend that changes the content is new work, in text and in binary files', async () => {
      const bytes = (n) => Buffer.from([0, 1, 2, n, 0, 255]);
      for (const [first, second] of [['a\n', 'b\n'], [bytes(1), bytes(2)]]) {
        const { p, t } = await reviewed(first);
        p.store.moveTask(t.id, { toStatus: 'IN_PROGRESS' });
        write(p.v2, 'src/g.js', second);
        git(p.v2, 'commit', '-q', '-a', '--amend', '--no-edit');
        await p.tracker.scan();
        assert.equal(status(p, t), 'IN_REVIEW');
      }
    });

    it('merge and empty commits that name the card move nothing', async () => {
      const p = project();
      const t = p.card('Parser de grafos', ['src/**']);
      git(p.dir, 'branch', 'side');
      await p.tracker.scan();
      git(p.dir, 'commit', '-q', '--allow-empty', '-m', 'feat(graph): Parser de grafos');
      git(p.dir, 'commit', '-q', '--allow-empty', '-m', 'chore: vazio');
      git(p.v2, 'commit', '-q', '--allow-empty', '-m', 'chore: outro lado');
      git(p.dir, 'merge', '-q', '--no-ff', 'v2', '-m', 'feat(graph): Parser de grafos');
      await p.tracker.scan();
      assert.equal(status(p, t), 'PLANNING');
    });

    it('a commit made with git, whose message names no card, belongs to the card just committed', async () => {
      const p = project();
      await p.tracker.scan();
      write(p.dir, 'src/a.js');
      const t = ready(p, 'Alfa', ['src/a.js']);
      git(p.dir, 'add', 'src/a.js');
      git(p.dir, 'commit', '-q', '-m', 'chore: ajuste');
      p.store.moveTask(t.id, { toStatus: 'COMMITTED', actor: '@committer' });
      await p.tracker.scan();
      assert.deepEqual(p.store.listTasks().map((x) => x.id), [t.id], 'no draft');
      assert.equal(p.tracker.list({ taskId: t.id }).find((e) => e.type === 'commit')?.evidence.hash, git(p.dir, 'rev-parse', 'HEAD'));
      commitIn(p.dir, 'lib/z.js', 'chore: resto');
      await p.tracker.scan();
      assert.equal(p.store.listTasks().length, 2, 'files outside that card are still work without a card');
    });

    it('a later commit that names no card does not go to a card that already has its commit', async () => {
      const p = project();
      await p.tracker.scan();
      write(p.dir, 'src/a.js');
      const t = ready(p, 'Alfa', ['src/**']);
      git(p.dir, 'add', 'src/a.js');
      git(p.dir, 'commit', '-q', '-m', 'chore: ajuste');
      p.store.moveTask(t.id, { toStatus: 'COMMITTED', actor: '@committer' });
      await p.tracker.scan();
      commitIn(p.dir, 'src/b.js', 'chore: outra coisa');
      await p.tracker.scan();
      assert.equal(p.tracker.list({ taskId: t.id }).filter((e) => e.type === 'commit').length, 1);
      assert.equal(p.store.listTasks().length, 2, 'it is work without a card');
    });
  });
}

export function undoneCases(autocrlf) {
  describe(`rewritten commits after an undo, system core.autocrlf=${autocrlf}`, () => {
    withSystemConfig(`[core]\n\tautocrlf = ${autocrlf}\n`);

    for (const [name, rewrite] of Object.entries(REWRITES)) {
      it(`${name} does not apply an undone commit again`, async () => {
        const { p, t, commitEvent } = await reviewed();
        p.tracker.undo(commitEvent().id);
        write(p.dir, 'src/other.js');
        await p.tracker.scan();
        assert.equal(status(p, t), 'IN_PROGRESS', 'new work still counts');
        rewrite(p);
        await p.tracker.scan();
        assert.equal(status(p, t), 'IN_PROGRESS');
      });
    }
  });
}
