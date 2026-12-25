import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, it } from 'node:test';
import { checkDrift, uncommittedOwned } from '../lib/drift.mjs';
import { commitAll, git, harnessAndProject, installers, rule, temp, write } from './helpers.mjs';

describe('what sync and the installers refuse or take literally', () => {
  it('stops when a folder of the project is a link to somewhere else, and when git cannot tell what is committed', async () => {
    const { harness, app, sync } = harnessAndProject();
    write(harness, rule, 'v2\n');
    commitAll(harness, 'v2');
    const outside = temp();
    mkdirSync(join(outside, 'hooks'));
    rmSync(join(app, '.claude/hooks'), { recursive: true });
    symlinkSync(join(outside, 'hooks'), join(app, '.claude/hooks'), 'junction');
    const r = await sync();
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /links in the project[\s\S]*\.claude\/hooks/);
    assert.deepEqual(readdirSync(join(outside, 'hooks')), []);
    assert.ok(uncommittedOwned(outside).length > 0);
  });

  it('a pack the harness no longer has stops the sync and both installers before the first copy', async () => {
    const { harness, app, sync } = harnessAndProject();
    write(harness, 'optional/packs/demo/pack.json', '{"name":"demo"}\n');
    write(harness, 'optional/packs/demo/skills/demo/SKILL.md', 'demo\n');
    write(app, '.claude/packs/demo.json', '{"name":"demo"}\n');
    write(app, '.claude/skills/demo/SKILL.md', 'demo\n');
    commitAll(harness, 'pack');
    assert.equal((await sync('--check')).status, 0);
    git(harness, 'rm', '-rq', 'optional/packs/demo');
    write(harness, rule, 'v2\n');
    commitAll(harness, 'pack removed, rule v2');
    const ruleInApp = () => readFileSync(join(app, rule), 'utf8').replace(/\r/g, '');

    const r = await sync();
    assert.equal(ruleInApp(), 'v1\nline\n', 'sync copied half of the update');
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /packs[\s\S]*demo/);
    assert.equal((await sync('--check')).status, 2);
    for (const i of installers(harness, app)) {
      const out = i.run();
      assert.notEqual(out.status, 0, i.name);
      assert.match(out.stderr, /Unknown pack 'demo'/, i.name);
      assert.equal(ruleInApp(), 'v1\nline\n', `${i.name} copied half of the update`);
    }
  });

  it('stops when .specs is a link, before the installer creates folders on the other side', async () => {
    const { harness, app, sync } = harnessAndProject();
    write(harness, rule, 'v2\n');
    commitAll(harness, 'v2');
    const outside = temp();
    rmSync(join(app, '.specs'), { recursive: true, force: true });
    symlinkSync(outside, join(app, '.specs'), 'junction');
    const r = await sync();
    assert.deepEqual(readdirSync(outside), []);
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /links in the project[\s\S]*\.specs/);
  });

  it('a folder name with [ ] is a name, not a pattern, for both installers', async () => {
    const { harness, app } = harnessAndProject();
    const [neighbour, bracket, fresh] = ['p1', 'p[1]', 'new[2]'].map((n) => join(app, '..', n));
    for (const [i, installer] of installers(harness, bracket).entries()) {
      rmSync(bracket, { recursive: true, force: true });
      mkdirSync(neighbour, { recursive: true });
      mkdirSync(bracket);
      write(bracket, '.gitignore', 'dist/');
      for (const run of ['first', 'update']) {
        const r = installer.run();
        assert.equal(r.status, 0, `${installer.name} ${run}: ${r.stderr}`);
      }
      assert.deepEqual(readdirSync(neighbour), [], installer.name);
      assert.equal(checkDrift(harness, bracket).state, 'in_sync', installer.name);
      assert.equal(readFileSync(join(bracket, '.gitignore'), 'utf8').split(/\r?\n/)[0], 'dist/');
      for (const f of ['CLAUDE.md', 'AGENTS.md', '.claude/settings.json', '.specs/tasks', '.specs/logs']) assert.ok(existsSync(join(bracket, f)), `${installer.name} ${f}`);
      rmSync(fresh, { recursive: true, force: true });
      const created = installers(harness, fresh)[i].run();
      assert.equal(created.status, 0, `${installer.name} new folder: ${created.stderr}`);
      assert.equal(checkDrift(harness, fresh).state, 'in_sync', installer.name);
    }
  });

  it('text that did not change is never rewritten; changed and new files take the line endings of the project', async () => {
    const { harness, app, sync } = harnessAndProject();
    const [added, binary, noNul] = ['.claude/rules/01-new.md', '.claude/skills/build/logo.png', '.claude/skills/build/font.dat'];
    const bytes = { [binary]: Buffer.from([0x89, 0x50, 0x0d, 0x0a, 0x00, 0x0a, 0x0d, 0x0a]), [noNul]: Buffer.from([0xff, 0xfe, 0x0d, 0x0a, 0xc3, 0x0a]) };
    // The harness checkout has CRLF working files and LF history, as on Windows with core.autocrlf=true.
    const crlf = (rel) => write(harness, rel, readFileSync(join(harness, rel), 'utf8').replace(/\r?\n/g, '\r\n'));
    git(harness, 'config', 'core.autocrlf', 'true');
    write(harness, '.gitattributes', '*.png binary\n*.dat binary\n');
    for (const rel of git(harness, 'ls-files').split('\n')) crlf(rel);
    commitAll(harness, 'attributes');
    // The project declares LF, and has everything committed and checked out that way.
    write(app, '.gitattributes', '* text=auto eol=lf\n');
    git(app, 'init', '-q');
    commitAll(app, 'installed');
    for (const e of readdirSync(app)) if (e !== '.git') rmSync(join(app, e), { recursive: true });
    git(app, 'reset', '-q', '--hard');
    const status = () => git(app, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean).map((l) => l.trim());
    assert.deepEqual(status(), []);

    const list = installers(harness, app);
    for (const i of list) {
      for (const extra of [[], [i.name === 'install.ps1' ? '-Force' : '--force']]) {
        const r = i.run(...extra);
        assert.equal(r.status, 0, r.stderr);
        assert.deepEqual(status(), [], `${i.name} ${extra}: nothing changed in the harness`);
      }
    }
    write(harness, rule, 'v2\r\nline\r\n');
    write(harness, added, 'new\r\nrule\r\n');
    for (const f of [binary, noNul]) write(harness, f, bytes[f]);
    commitAll(harness, 'v2');
    const updated = (name) => {
      assert.deepEqual(status().sort(), [`?? ${added}`, `?? ${noNul}`, `?? ${binary}`, `M ${rule}`].sort(), name);
      assert.equal(readFileSync(join(app, rule), 'utf8'), 'v2\nline\n', name);
      assert.equal(readFileSync(join(app, added), 'utf8'), 'new\nrule\n', name);
      for (const f of [binary, noNul]) assert.deepEqual(readFileSync(join(app, f)), bytes[f], `${name} ${f}`);
      git(app, 'reset', '-q', '--hard');
      git(app, 'clean', '-fdq');
    };
    for (const i of list) {
      assert.equal(i.run().status, 0, i.name);
      updated(i.name);
    }
    const r = await sync();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    updated('sync');

    // Without a declaration a file keeps the line endings it has.
    git(app, 'rm', '-q', '.gitattributes');
    git(app, 'config', 'core.autocrlf', 'false');
    commitAll(app, 'no attributes');
    for (const i of list) {
      write(app, rule, 'v1\nline\n');
      assert.equal(i.run().status, 0, i.name);
      assert.equal(readFileSync(join(app, rule), 'utf8'), 'v2\nline\n', i.name);
    }
  });

  it('a new project that declares LF gets every file with LF', () => {
    const { harness, app } = harnessAndProject();
    for (const rel of ['.claude/templates/settings.harness.json', 'AGENTS.md', 'CLAUDE.md', rule]) write(harness, rel, readFileSync(join(harness, rel), 'utf8').replace(/\r?\n/g, '\r\n'));
    const fresh = join(app, '..', 'fresh');
    for (const i of installers(harness, fresh)) {
      rmSync(fresh, { recursive: true, force: true });
      write(fresh, '.gitattributes', '* text=auto eol=lf\n');
      git(fresh, 'init', '-q');
      assert.equal(i.run().status, 0, i.name);
      for (const f of ['CLAUDE.md', 'AGENTS.md', '.claude/settings.json', '.gitignore', rule]) assert.ok(!readFileSync(join(fresh, f), 'utf8').includes('\r'), `${i.name} ${f}`);
    }
  });

  it('updates a project whose path has a space and a final separator, and still sees its unported fixes', () => {
    const { harness, app } = harnessAndProject();
    const spaced = join(app, '..', 'my app');
    const list = installers(harness, `${spaced}${sep}`);
    for (const i of list) {
      rmSync(spaced, { recursive: true, force: true });
      write(harness, rule, 'v1\n');
      assert.equal(i.run().status, 0, i.name);
      write(harness, rule, 'v2\n');
      const r = i.run();
      assert.equal(r.status, 0, r.stderr);
      assert.equal(readFileSync(join(spaced, rule), 'utf8'), 'v2\n', `${i.name} reported success and copied nothing`);
      write(spaced, '.specs/harness/incidents.jsonl', `${JSON.stringify({ type: 'occurrence', key: 'x-y', layer: 'rule', what: 'z', date: '2026-12-01' })}\n${JSON.stringify({ type: 'fix', key: 'x-y', fix: 'local', upstream: 'pending', date: '2026-12-02' })}\n`);
      assert.equal(i.run().status, 3, `${i.name} must stop on a fix that was not ported`);
    }
  });

  it('the copy fails when it gets no pairs or an incomplete pair', () => {
    const { harness, app } = harnessAndProject();
    const copy = (...args) => spawnSync(process.execPath, [join(harness, 'hub/lib/drift.mjs'), '--copy', ...args], { encoding: 'utf8' }).status;
    assert.notEqual(copy(), 0);
    assert.notEqual(copy(app), 0);
    assert.notEqual(copy(app, rule), 0);
    assert.notEqual(copy(app, rule, rule, rule), 0);
    assert.equal(copy(app, rule, rule), 0);
  });

  it('a project that turns text conversion off keeps the line endings it has; what it declares binary is copied as is', () => {
    const { harness, app } = harnessAndProject();
    const data = '.claude/skills/build/table.dat';
    git(app, 'init', '-q');
    write(app, '.gitattributes', '* -text\n*.dat binary\n');
    write(harness, rule, 'v2\r\nline\r\n');
    write(harness, data, 'a\r\nb\r\n');
    for (const i of installers(harness, app)) {
      write(app, rule, 'v1\nline\n');
      write(app, data, 'old\n');
      assert.equal(i.run().status, 0, i.name);
      assert.equal(readFileSync(join(app, rule), 'utf8'), 'v2\nline\n', i.name);
      assert.equal(readFileSync(join(app, data), 'utf8'), 'a\r\nb\r\n', i.name);
    }
  });

  it('a harness folder with [ ] in its name installs, and still sees unported fixes', () => {
    const { harness, app } = harnessAndProject();
    const bracket = join(harness, '..', 'harness[1]');
    renameSync(harness, bracket);
    const fresh = join(app, '..', 'fresh[2]');
    for (const i of installers(bracket, fresh)) {
      rmSync(fresh, { recursive: true, force: true });
      const r = i.run();
      assert.equal(r.status, 0, `${i.name}: ${r.stderr}`);
      assert.equal(checkDrift(bracket, fresh).state, 'in_sync', i.name);
      assert.match(readFileSync(join(fresh, 'CLAUDE.md'), 'utf8'), /^# Constitution/, i.name);
      write(fresh, '.specs/harness/incidents.jsonl', `${JSON.stringify({ type: 'occurrence', key: 'x-y', layer: 'rule', what: 'z', date: '2026-12-01' })}\n${JSON.stringify({ type: 'fix', key: 'x-y', fix: 'local', upstream: 'pending', date: '2026-12-02' })}\n`);
      assert.equal(i.run().status, 3, `${i.name} must stop on a fix that was not ported`);
    }
  });
});
