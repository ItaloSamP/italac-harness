import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { commitTask } from '../lib/committer.mjs';
import { git, project, ready, status, write } from './tracker-helpers.mjs';

describe('what a card may commit', () => {
  const commit = (p, t) => commitTask(p.dir, p.store, t.id, { runGate: false });
  const inHead = (p) => git(p.dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort();
  const seed = () => {
    const p = project();
    for (const f of ['.env', 'config/fake.pem', 'config/app.json', 'unrelated.txt']) write(p.dir, f);
    return p;
  };

  it('refuses the whole repository, wildcards at the root and git pathspec magic', () => {
    const p = seed();
    const head = git(p.dir, 'rev-parse', 'HEAD');
    for (const [i, scope] of ['.', '*', ':/', '**/*.txt', '{config,*}', ':(glob)**'].entries()) {
      const t = ready(p, `Card ${i}`, [scope]);
      assert.throws(() => commit(p, t), { code: 'SCOPE_TOO_BROAD' }, scope);
      assert.equal(status(p, t), 'READY_TO_COMMIT');
      p.store.moveTask(t.id, { toStatus: 'CANCELLED' }); // a ready card holds its files
    }
    assert.equal(git(p.dir, 'rev-parse', 'HEAD'), head);
    assert.equal(git(p.dir, 'diff', '--cached', '--name-only'), '');
  });

  it('a folder commits its changed files and leaves key files out', () => {
    const p = seed();
    const t = ready(p, 'Config', ['config']);
    const r = commit(p, t);
    assert.deepEqual(r.skippedFiles, ['config/fake.pem']);
    assert.deepEqual(inHead(p), [t.filePath, 'config/app.json'].sort());
    const only = ready(p, 'Chave', ['config/fake.pem']);
    assert.throws(() => commit(p, only), { code: 'FILES_NOT_FOUND' });
  });

  it('an unchanged file delivers nothing: refused, and the card does not read COMMITTED', () => {
    const p = project();
    write(p.dir, 'README.md');
    git(p.dir, 'add', 'README.md');
    git(p.dir, 'commit', '-q', '-m', 'docs: readme');
    const t = ready(p, 'Nada', ['README.md']);
    assert.throws(() => commit(p, t), { code: 'FILES_NOT_FOUND' });
    assert.equal(status(p, t), 'READY_TO_COMMIT');
  });

  it('deletions and names with git or shell characters go in; other changes stay out', () => {
    const p = project();
    write(p.dir, 'src/gone.js');
    git(p.dir, 'add', 'src/gone.js');
    git(p.dir, 'commit', '-q', '-m', 'chore: seed');
    rmSync(join(p.dir, 'src/gone.js'));
    write(p.dir, 'src/[a] é.js');
    write(p.dir, 'theirs.js');
    const t = ready(p, 'Apaga', ['src/**']);
    commit(p, t);
    const files = git(p.dir, '-c', 'core.quotepath=off', 'show', '--name-only', '--format=', 'HEAD').split('\n').sort();
    assert.deepEqual(files, [t.filePath, 'src/[a] é.js', 'src/gone.js'].sort());
  });
});

describe('staged states a card may not commit', () => {
  const commit = (p, t) => commitTask(p.dir, p.store, t.id, { runGate: false });
  const seedWith = (rel, content) => {
    const p = project();
    write(p.dir, rel, content);
    git(p.dir, 'add', rel);
    git(p.dir, 'commit', '-q', '-m', 'chore: seed');
    return p;
  };
  const refusedUntouched = (p, t, code) => {
    const before = [git(p.dir, 'rev-parse', 'HEAD'), git(p.dir, 'ls-files', '-s')];
    assert.throws(() => commit(p, t), { code });
    assert.deepEqual([git(p.dir, 'rev-parse', 'HEAD'), git(p.dir, 'ls-files', '-s')], before, 'HEAD and index unchanged');
    assert.equal(status(p, t), 'READY_TO_COMMIT');
  };

  it('a file taken out of git but still on disk is refused, so its content is not committed', () => {
    for (const ignored of [true, false]) {
      const p = seedWith('config/local.json', '{"v":"old"}\n');
      git(p.dir, 'rm', '-q', '--cached', 'config/local.json');
      if (ignored) write(p.dir, '.gitignore', '.specs/logs/\nconfig/local.json\n');
      write(p.dir, 'config/local.json', '{"v":"private"}\n');
      const t = ready(p, 'Tirar do git', ['config/local.json', '.gitignore']);
      refusedUntouched(p, t, 'REMOVED_BUT_ON_DISK');
      assert.equal(git(p.dir, 'show', 'HEAD:config/local.json'), '{"v":"old"}');
    }
  });

  it('a rename that changes only letter case is refused without telling anyone to delete the file', { skip: process.platform !== 'win32' && 'needs a disk that ignores letter case' }, () => {
    for (const [from, to, content] of [['src/Foo.js', 'src/foo.js', 'src/Foo.js'], ['src/Lib', 'src/lib', 'src/Lib/a.js']]) {
      const p = seedWith(content, 'x\n');
      git(p.dir, 'mv', from, `${to}.tmp`);
      git(p.dir, 'mv', `${to}.tmp`, to);
      const t = ready(p, 'Renomear', ['src/**']);
      refusedUntouched(p, t, 'CASE_ONLY_RENAME');
      assert.throws(() => commit(p, t), (err) => /terminal/.test(err.message) && !/apague/i.test(err.message));
    }
  });

  it('a file replaced by a folder is refused, and nothing in the folder is staged', () => {
    const p = seedWith('src/conf', 'x\n');
    rmSync(join(p.dir, 'src/conf'));
    mkdirSync(join(p.dir, 'src/conf'));
    write(p.dir, 'src/conf/server.key');
    refusedUntouched(p, ready(p, 'Conf', ['src/**']), 'REMOVED_BUT_ON_DISK');
  });

  it('a file staged and then deleted from disk stays out of the commit and in the index', () => {
    const p = project();
    write(p.dir, 'src/gone.js');
    git(p.dir, 'add', 'src/gone.js');
    rmSync(join(p.dir, 'src/gone.js'));
    const gone = ready(p, 'So o apagado', ['src/gone.js']);
    refusedUntouched(p, gone, 'FILES_NOT_FOUND');
    p.store.moveTask(gone.id, { toStatus: 'CANCELLED' }); // a ready card holds its files
    write(p.dir, 'src/a.js');
    const r = commit(p, ready(p, 'Alfa', ['src/**']));
    assert.deepEqual(r.skippedFiles, ['src/gone.js']);
    assert.equal(git(p.dir, 'show', '--name-only', '--format=', 'HEAD', '--', 'src'), 'src/a.js');
    assert.equal(git(p.dir, 'status', '--porcelain', '--', 'src'), 'AD src/gone.js');
    assert.equal(existsSync(join(p.dir, 'src/gone.js')), false);
  });

  it('private keys and credential files are left out by name; public keys go in', () => {
    const p = project();
    const secret = ['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'id_ed25519_sk', 'id_rsa.bak', 'id_rsa_work', '.npmrc', '.netrc', '_netrc', '.pypirc', 'key.ppk', 'prod.env', '.git-credentials', '.aws/credentials', '.docker/config.json', '.pgpass', '.htpasswd', '.envrc', '.npmrc.bak', 'apple.p8', 'app.keystore', 'server.key.bak', 'server.pem.old', 'service-account.json'].map((f) => `config/${f}`);
    const fine = ['id_rsa.pub', 'id_ed25519.pub', 'id_rsa_loader.js', 'npmrc.md', 'key.js', 'service-account.md'].map((f) => `config/${f}`);
    for (const f of [...secret, ...fine]) write(p.dir, f);
    const r = commit(p, ready(p, 'Config', ['config']));
    assert.deepEqual(r.skippedFiles.sort(), [...secret].sort());
    assert.deepEqual(git(p.dir, 'show', '--name-only', '--format=', 'HEAD', '--', 'config').split('\n').sort(), [...fine].sort());
    assert.throws(() => commit(p, ready(p, 'Chave', ['config/id_rsa'])), { code: 'FILES_NOT_FOUND' });
  });
});
