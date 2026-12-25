import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { checkDrift } from '../lib/drift.mjs';
import { listImprovements } from '../lib/improvements.mjs';
import { commitAll, git, harnessAndProject, rule, write } from './helpers.mjs';

describe('drift and sync', () => {
  it('ignores line endings and tells an older copy from a local change', async () => {
    const { harness, app } = harnessAndProject();
    assert.equal(checkDrift(harness, app).state, 'in_sync');
    write(app, rule, 'v1\r\nline\r\n');
    assert.equal(checkDrift(harness, app).state, 'in_sync');
    write(harness, rule, 'v2\n');
    commitAll(harness, 'v2');
    assert.deepEqual(checkDrift(harness, app).files, [{ path: rule, kind: 'outdated', direction: 'harness → projeto' }]);
    write(app, rule, 'v1\nchanged here\n');
    const d = checkDrift(harness, app);
    assert.equal(d.state, 'conflict');
    assert.equal(d.files[0].direction, 'projeto → harness');
  });

  it('syncs through the installer, keeps what the project owns, and records the proof', async () => {
    const { harness, app, sync, workspaces } = harnessAndProject();
    write(app, 'CLAUDE.md', '# Constitution\n\n# Project\nMeu projeto\n');
    write(app, '.claude/settings.json', '{"mine":true}');
    write(app, 'context/API.md', 'rotas\n');
    write(app, '.claude/agents/local.md', 'agente do projeto\n');
    write(app, '.gitignore', 'dist/'); // no newline at the end
    write(harness, rule, 'v2\n');
    assert.equal((await sync()).status, 3, 'uncommitted harness files are not distributed');
    assert.equal(readFileSync(join(app, rule), 'utf8').replace(/\r/g, ''), 'v1\nline\n');
    commitAll(harness, 'v2');
    assert.equal((await sync('--check')).status, 2);
    const done = await sync();
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.equal(readFileSync(join(app, rule), 'utf8'), 'v2\n');
    assert.match(readFileSync(join(app, 'CLAUDE.md'), 'utf8'), /Meu projeto/);
    assert.equal(readFileSync(join(app, '.claude/settings.json'), 'utf8'), '{"mine":true}');
    assert.equal(readFileSync(join(app, 'context/API.md'), 'utf8'), 'rotas\n');
    assert.ok(existsSync(join(app, '.claude/agents/local.md')));
    assert.equal(readFileSync(join(app, '.gitignore'), 'utf8').split(/\r?\n/)[0], 'dist/', 'the last line is not glued to a new one');
    assert.equal((await sync('--check')).status, 0);
    assert.equal(listImprovements({ harnessRoot: harness, workspaces }).targets[0].lastSync.ok, true);
  });

  it('stops on a file changed in the project and on a fix not ported, writing nothing', async () => {
    const { harness, app, sync } = harnessAndProject();
    write(harness, '.claude/skills/build/SKILL.md', 'v2\n');
    commitAll(harness, 'v2');
    write(app, rule, 'minha regra\n');
    const conflict = await sync();
    assert.equal(conflict.status, 3);
    assert.match(conflict.stdout, /00-core\.md/);
    assert.equal(readFileSync(join(app, rule), 'utf8'), 'minha regra\n');
    assert.equal(readFileSync(join(app, '.claude/skills/build/SKILL.md'), 'utf8').replace(/\r/g, ''), 'v1\nline\n');
    write(app, rule, 'v1\nline\n');
    write(app, '.specs/harness/incidents.jsonl', `${JSON.stringify({ type: 'occurrence', key: 'x-y', layer: 'rule', what: 'z', date: '2026-12-01' })}\n${JSON.stringify({ type: 'fix', key: 'x-y', fix: 'local', upstream: 'pending', date: '2026-12-02' })}\n`);
    const unported = await sync();
    assert.equal(unported.status, 3);
    assert.match(unported.stderr, /not ported/);
  });

  it('a validator that fails in the project means not proven', async () => {
    const { harness, app, sync } = harnessAndProject();
    write(app, 'BREAK', '');
    write(harness, rule, 'v2\n');
    commitAll(harness, 'v2');
    const r = await sync();
    assert.equal(r.status, 4);
    assert.match(r.stdout, /NOT PROVEN/);
  });

  it('an installer that fails is recorded as a failed sync', async () => {
    const { harness, app, sync, workspaces } = harnessAndProject();
    assert.equal((await sync()).status, 0);
    write(harness, 'install.ps1', 'exit 7\n');
    write(harness, 'install.sh', 'exit 7\n');
    assert.equal((await sync()).status, 1);
    assert.equal(listImprovements({ harnessRoot: harness, workspaces }).targets[0].lastSync.ok, false);
    assert.ok(existsSync(join(app, rule)));
  });

  it('a file removed from the harness is reported and never deleted; files the project added are not flagged', async () => {
    const { harness, app, sync } = harnessAndProject();
    const [gone, edited, reused] = ['.claude/rules/77-gone.md', '.claude/rules/78-edited.md', '.claude/agents/reused.md'];
    for (const f of [gone, edited, reused]) write(harness, f, `harness ${f}\n`);
    write(harness, 'optional/packs/demo/pack.json', '{"name":"demo"}\n');
    write(harness, 'optional/packs/demo/skills/demo/SKILL.md', 'demo\n');
    commitAll(harness, 'more files');
    write(app, gone, `harness ${gone}\r\n`);
    write(app, edited, `harness ${edited}\n`);
    git(app, 'init', '-q');
    commitAll(app, 'installed');
    write(app, edited, 'edited in the project\n');
    commitAll(app, 'edited');
    write(app, reused, 'an agent the project wrote, same name\n');
    write(app, '.claude/rules/99-own.md', 'own\n');
    write(app, '.claude/skills/demo/SKILL.md', 'demo\n'); // the harness still has this pack
    git(harness, 'rm', '-q', gone, edited, reused);
    commitAll(harness, 'removed');

    const d = checkDrift(harness, app);
    assert.deepEqual(d.files.map((f) => [f.path, f.kind]), [[gone, 'removed_upstream'], [edited, 'removed_upstream']]);
    assert.equal(d.state, 'pending');
    assert.deepEqual(d.localOnly.sort(), [reused, '.claude/rules/99-own.md', '.claude/skills/demo/SKILL.md'].sort());
    const check = await sync('--check');
    assert.equal(check.status, 2);
    assert.match(check.stdout, /Removed from the harness[\s\S]*77-gone\.md/);
    const r = await sync();
    assert.equal(r.status, 4, 'not proven while the leftovers are loaded');
    assert.ok(existsSync(join(app, gone)) && existsSync(join(app, edited)), 'sync never deletes');
    rmSync(join(app, gone));
    rmSync(join(app, edited));
    assert.equal((await sync()).status, 0);
  });
});
