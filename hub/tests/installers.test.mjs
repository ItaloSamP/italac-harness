import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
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
});
