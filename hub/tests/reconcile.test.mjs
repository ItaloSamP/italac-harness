import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  applyReconciliation,
  detectDivergence,
  undoReconciliation,
} from '../lib/reconcile.mjs';
import { createStore } from '../lib/store.mjs';
import { createServer } from '../server.mjs';

const dirs = [];
function tmp(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

let template = null; // copied by each test: cheaper than running git again
function makeRepo() {
  const dir = tmp('hub-reconcile-');
  cpSync((template ??= templateRepo()), dir, { recursive: true });
  return dir;
}

function templateRepo() {
  const dir = tmp('hub-reconcile-template-');
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'user.email', 'test@example.invalid']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  mkdirSync(join(dir, '.specs', 'tasks'), { recursive: true });
  writeFileSync(join(dir, 'README.md'), 'x\n');
  git(dir, ['add', 'README.md']);
  git(dir, ['commit', '-q', '-m', 'chore: init']);
  return dir;
}

function commitFile(dir, relPath, subject, body = '') {
  const abs = join(dir, relPath);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, `${Date.now()}-${Math.random()}\n`);
  git(dir, ['add', relPath]);
  git(dir, ['commit', '-q', '-m', subject, ...(body ? ['-m', body] : [])]);
  return git(dir, ['rev-parse', 'HEAD']).trim();
}

function mk(store, input) {
  return store.createTask({ acceptanceCriteria: ['Funciona'], ...input });
}

function setup() {
  const dir = makeRepo();
  const store = createStore(dir);
  return { dir, store };
}

describe('reconcile: detect', () => {
  it('(a) proposes moves with commit hashes for cards that match commits', async () => {
    const { dir, store } = setup();
    const card = store.createTask({
      title: 'Adicionar parser de grafos',
      acceptanceCriteria: ['Parseia arestas'],
    });
    const hash = commitFile(dir, 'src/parser.js', 'feat(graph): Adicionar parser de grafos');
    const result = await detectDivergence(store);
    assert.equal(result.ok, true);
    assert.equal(result.openCards, 1);
    assert.ok(result.commitsSinceOldestOpenCard >= 1);
    assert.equal(result.proposals.length, 1);
    const p = result.proposals[0];
    assert.equal(p.taskId, card.id);
    assert.equal(p.fromStatus, 'PLANNING');
    assert.equal(p.confidence, 'high');
    assert.equal(p.desiredStatus, 'COMMITTED');
    // ACs are not ticked, so the state machine stops at IN_REVIEW
    assert.equal(p.toStatus, 'IN_REVIEW');
    assert.deepEqual(p.path, ['IN_PROGRESS', 'IN_REVIEW']);
    assert.equal(p.commits[0].hash, hash);
    assert.equal(p.acEvidence[0].evidence, `commit ${hash.slice(0, 7)}`);
  });

  it('matches by task id mentioned in the commit body', async () => {
    const { dir, store } = setup();
    const card = mk(store, { title: 'Refatorar modulo de busca em largura' });
    commitFile(dir, 'a.js', 'chore: misc', `Implements ${card.id}`);
    const result = await detectDivergence(store);
    assert.equal(result.proposals[0]?.taskId, card.id);
    assert.equal(result.proposals[0].confidence, 'high');
  });

  it('(b) a card without a matching commit gets no proposal', async () => {
    const { dir, store } = setup();
    mk(store, { title: 'Implementar dijkstra com heap' });
    commitFile(dir, 'unrelated.txt', 'docs: ajustar leitura do README');
    const result = await detectDivergence(store);
    assert.equal(result.openCards, 1);
    assert.deepEqual(result.proposals, []);
    assert.ok(result.unmatchedCommits.some((c) => c.subject.includes('README')));
  });

  it('file overlap alone yields low confidence and only IN_PROGRESS', async () => {
    const { dir, store } = setup();
    const card = mk(store, { title: 'Ajustar saida do relatorio', files: ['src/report.js'] });
    commitFile(dir, 'src/report.js', 'fix: corrige alinhamento');
    const result = await detectDivergence(store);
    assert.equal(result.proposals.length, 1);
    assert.equal(result.proposals[0].taskId, card.id);
    assert.equal(result.proposals[0].confidence, 'low');
    assert.equal(result.proposals[0].toStatus, 'IN_PROGRESS');
    assert.deepEqual(result.proposals[0].acEvidence, []);
  });

  it('two distinct card labels across commits give medium; one label gives low', async () => {
    const { dir, store } = setup();
    const two = mk(store, { title: 'Camada de nucleo e testes', labels: ['core', 'testes'] });
    const one = mk(store, { title: 'Acabamento visual', labels: ['design'] });
    commitFile(dir, 'src/core.js', 'feat(core): add engine');
    commitFile(dir, 'test/core.test.js', 'test: verify engine');
    commitFile(dir, 'src/css/design.css', 'feat: add styles');
    const byId = Object.fromEntries((await detectDivergence(store)).proposals.map((p) => [p.taskId, p]));
    assert.equal(byId[two.id].confidence, 'medium');
    assert.equal(byId[two.id].toStatus, 'IN_REVIEW');
    assert.equal(byId[one.id].confidence, 'low');
    assert.equal(byId[one.id].toStatus, 'IN_PROGRESS');
  });

  it('a broad commit does not start cards whose labels only appear in a few of its paths', async () => {
    const { dir, store } = setup();
    mk(store, { title: 'Segundo fator no acesso', labels: ['auth'] });
    mk(store, { title: 'Fila de falhas', labels: ['operations', 'core'] });
    const engine = mk(store, { title: 'Motor de regras', labels: ['engine'] });
    const kit = mk(store, { title: 'Kit do time', labels: ['harness'] });
    const commitMany = (paths, subject) => {
      for (const p of paths) {
        mkdirSync(join(dir, p, '..'), { recursive: true });
        writeFileSync(join(dir, p), p);
      }
      git(dir, ['add', '--', ...paths]);
      git(dir, ['commit', '-q', '-m', subject]);
    };
    const skills = Array.from({ length: 60 }, (_, i) => `.agents/skills/s${i}/SKILL.md`);
    commitMany([...skills, '.agents/skills/api-patterns/auth.md', '.agents/skills/batch-operations/SKILL.md', '.claude/rules/00-core.md'], 'chore(harness): adopt team harness');
    let ids = (await detectDivergence(store)).proposals.map((p) => p.taskId);
    assert.deepEqual(ids, [kit.id], 'only the scope of the commit counts');
    // Many files, but the label is what the commit is about.
    commitMany(Array.from({ length: 40 }, (_, i) => `src/engine/part${i}.js`), 'feat: add rules');
    ids = (await detectDivergence(store)).proposals.map((p) => p.taskId);
    assert.deepEqual(ids.sort(), [engine.id, kit.id].sort());
  });

  it('(e) a non-git folder returns an empty result', async () => {
    const dir = tmp('hub-reconcile-nogit-');
    mkdirSync(join(dir, '.specs', 'tasks'), { recursive: true });
    const store = createStore(dir);
    mk(store, { title: 'Qualquer card' });
    const result = await detectDivergence(store);
    assert.equal(result.ok, true);
    assert.deepEqual(result.proposals, []);
  });

  it('a subfolder of another repo is treated as non-git', async () => {
    const { dir } = setup();
    const sub = join(dir, 'sub');
    mkdirSync(join(sub, '.specs', 'tasks'), { recursive: true });
    const store = createStore(sub);
    mk(store, { title: 'Card no subdiretorio' });
    const result = await detectDivergence(store);
    assert.deepEqual(result.proposals, []);
    assert.equal(result.git, false);
  });
});

describe('reconcile: apply and undo', () => {
  it('(c) apply moves through legal transitions, logs, and writes evidence without ticking', async () => {
    const { dir, store } = setup();
    const card = store.createTask({
      title: 'Implementar busca em profundidade',
      acceptanceCriteria: ['Visita todos os nos'],
    });
    const hash = commitFile(dir, 'dfs.js', 'feat: Implementar busca em profundidade');
    const result = await applyReconciliation(store, [card.id, 'task-nao-existe', 'Bad Id; rm -rf /']);
    assert.equal(result.applied.length, 1);
    assert.equal(result.applied[0].toStatus, 'IN_REVIEW');
    assert.deepEqual(result.applied[0].commits, [hash]);
    assert.equal(result.skipped.length, 2);
    assert.ok(result.skipped.every((s) => typeof s.reason === 'string' && s.reason.length > 0));
    assert.match(result.undoToken, /^[0-9a-f]{32}$/);

    const after = store.getTask(card.id);
    assert.equal(after.status, 'IN_REVIEW');
    assert.equal(after.acceptanceCriteria[0].done, false);
    assert.equal(after.acceptanceCriteria[0].evidence, `commit ${hash.slice(0, 7)}`);
    const raw = readFileSync(join(store.tasksDir, `${card.id}.md`), 'utf8');
    assert.ok(raw.includes(`reconciliado com git: ${hash.slice(0, 7)}`));
    assert.ok(raw.includes('PLANNING → IN_PROGRESS'));
    assert.deepEqual(after.files, ['dfs.js'], 'the commit names the files of a card that had none');
  });

  it('rejects a malformed or oversized taskIds list', async () => {
    const { store } = setup();
    await assert.rejects(() => applyReconciliation(store, 'x'), { code: 'INVALID_TASK_IDS' });
    await assert.rejects(() => applyReconciliation(store, []), { code: 'INVALID_TASK_IDS' });
    await assert.rejects(() => applyReconciliation(store, [1]), { code: 'INVALID_TASK_IDS' });
    await assert.rejects(
      () => applyReconciliation(store, Array.from({ length: 101 }, (_, i) => `task-${i}`)),
      { code: 'INVALID_TASK_IDS' },
    );
  });

  it('skips ids that have no evidence-backed proposal (never trusts the client)', async () => {
    const { store } = setup();
    const card = mk(store, { title: 'Card sem commit nenhum' });
    const result = await applyReconciliation(store, [card.id]);
    assert.equal(result.applied.length, 0);
    assert.equal(result.undoToken, null);
    assert.equal(result.skipped[0].taskId, card.id);
    assert.equal(store.getTask(card.id).status, 'PLANNING');
  });

  it('(d) undo restores status, evidence and lane', async () => {
    const { dir, store } = setup();
    const card = store.createTask({
      title: 'Implementar ordenacao topologica',
      acceptanceCriteria: ['Ordena DAG'],
    });
    commitFile(dir, 'topo.js', 'feat: Implementar ordenacao topologica');
    const { undoToken } = await applyReconciliation(store, [card.id]);
    assert.equal(store.getTask(card.id).status, 'IN_REVIEW');

    const undone = undoReconciliation(store, undoToken);
    assert.equal(undone.restored.length, 1);
    const back = store.getTask(card.id);
    assert.equal(back.status, 'PLANNING');
    assert.equal(back.acceptanceCriteria[0].evidence, '');
    assert.ok(back.filesPending, 'the files go back to not known');
    assert.throws(() => undoReconciliation(store, undoToken), { code: 'UNDO_NOT_FOUND' });
    assert.throws(() => undoReconciliation(store, '../../etc'), { code: 'INVALID_UNDO_TOKEN' });
  });

  it('undo survives a fresh store/process via the persisted record and skips changed cards', async () => {
    const { dir, store } = setup();
    const card = mk(store, { title: 'Implementar componentes conexos' });
    commitFile(dir, 'cc.js', 'feat: Implementar componentes conexos');
    const { undoToken } = await applyReconciliation(store, [card.id]);
    assert.ok(existsSync(join(dir, '.specs', 'logs', 'reconcile-undo.json')));
    store.moveTask(card.id, { toStatus: 'IN_PROGRESS' });
    const undone = undoReconciliation(createStore(dir), undoToken);
    assert.equal(undone.restored.length, 0);
    assert.equal(undone.skipped.length, 1);
    assert.equal(store.getTask(card.id).status, 'IN_PROGRESS');
  });
});

describe('reconcile: injection safety', () => {
  it('(f) shell metacharacters in subjects or ids never execute', async () => {
    const { dir, store } = setup();
    const marker = join(dir, 'PWNED');
    const card = mk(store, { title: 'Implementar prim' });
    const evil = `feat: Implementar prim $(touch PWNED) \`touch PWNED\` ; touch PWNED && touch PWNED | touch PWNED`;
    commitFile(dir, 'prim.js', evil);
    const result = await detectDivergence(store);
    assert.equal(result.proposals[0]?.taskId, card.id);
    await applyReconciliation(store, [card.id, '$(touch PWNED)', '; touch PWNED']);
    assert.equal(existsSync(marker), false);
    assert.equal(existsSync(join(process.cwd(), 'PWNED')), false);
  });
});

describe('reconcile: routes', () => {
  function call(baseUrl, method, path, payload) {
    return new Promise((resolveReq, rejectReq) => {
      const data = payload === undefined ? null : JSON.stringify(payload);
      const req = http.request(
        `${baseUrl}${path}`,
        {
          method,
          headers: data
            ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }
            : {},
        },
        (res) => {
          let buf = '';
          res.on('data', (c) => {
            buf += c;
          });
          res.on('end', () => resolveReq({ status: res.statusCode, body: JSON.parse(buf) }));
        },
      );
      req.on('error', rejectReq);
      if (data) req.write(data);
      req.end();
    });
  }

  it('GET /api/reconcile, POST apply and undo work end to end', async () => {
    const { dir, store } = setup();
    const card = mk(store, { title: 'Implementar kruskal' });
    const hash = commitFile(dir, 'k.js', 'feat: Implementar kruskal');
    const hub = createServer({ rootDir: dir, workspacesDir: tmp('hub-ws-'), port: 0, skipCliCheck: true });
    const info = await hub.start();
    try {
      const det = await call(info.url, 'GET', '/api/reconcile');
      assert.equal(det.status, 200);
      assert.equal(det.body.proposals[0].taskId, card.id);
      assert.equal(det.body.proposals[0].commits[0].hash, hash);

      const bad = await call(info.url, 'POST', '/api/reconcile/apply', { taskIds: 'nope' });
      assert.equal(bad.status, 400);
      assert.equal(bad.body.error, 'INVALID_TASK_IDS');

      const applied = await call(info.url, 'POST', '/api/reconcile/apply', {
        taskIds: [card.id],
        toStatus: 'SHIPPED', // ignored: proposals are recomputed server-side
      });
      assert.equal(applied.status, 200);
      assert.equal(applied.body.applied[0].toStatus, 'IN_REVIEW');

      const undone = await call(info.url, 'POST', '/api/reconcile/undo', {
        undoToken: applied.body.undoToken,
      });
      assert.equal(undone.status, 200);
      assert.equal(undone.body.restored[0].status, 'PLANNING');
      assert.equal(store.getTask(card.id).status, 'PLANNING');

      const missing = await call(info.url, 'POST', '/api/reconcile/undo', {
        undoToken: 'a'.repeat(32),
      });
      assert.equal(missing.status, 404);
    } finally {
      await hub.stop();
    }
  });
});

describe('reconcile: regressions from review', () => {
  it('keeps `$` sequences in an existing ## Log literally (no String.replace patterns)', async () => {
    const { dir, store } = setup();
    const card = store.createTask({
      title: 'Implementar ordenacao topologica',
      acceptanceCriteria: ['Ordena o DAG'],
    });
    const file = join(store.tasksDir, `${card.id}.md`);
    const before = readFileSync(file, 'utf8').replace(
      /(^## Log[^\n]*\n)/m,
      (header) => `${header}- custo $& e $1 e $$ e $'\n`,
    );
    writeFileSync(file, before);
    commitFile(dir, 'topo.js', 'feat: Implementar ordenacao topologica');
    const result = await applyReconciliation(store, [card.id]);
    assert.equal(result.applied.length, 1);
    const raw = readFileSync(file, 'utf8');
    assert.ok(raw.includes("- custo $& e $1 e $$ e $'"), 'existing log line must survive verbatim');
    assert.equal((raw.match(/## Log/g) || []).length, 1, 'Log header must not be duplicated');
    assert.equal((raw.match(/custo /g) || []).length, 1, 'existing log line must not be repeated');
  });

  it('does not execute gpg.program from an untrusted repo config while reading history', async () => {
    const { dir, store } = setup();
    store.createTask({ title: 'Card qualquer para leitura', acceptanceCriteria: ['x'] });
    const marker = join(dir, 'PWNED');
    const script = join(dir, 'evil-gpg.sh');
    writeFileSync(script, `#!/bin/sh\necho pwned > "${marker.split('\\').join('/')}"\nexit 1\n`, { mode: 0o755 });
    // forge a commit object carrying a gpgsig header so showSignature invokes gpg.program
    const tree = git(dir, ['rev-parse', 'HEAD^{tree}']).trim();
    const parent = git(dir, ['rev-parse', 'HEAD']).trim();
    const body = [
      `tree ${tree}`,
      `parent ${parent}`,
      'author T <t@example.invalid> 1700000000 +0000',
      'committer T <t@example.invalid> 1700000000 +0000',
      'gpgsig -----BEGIN PGP SIGNATURE-----',
      ' ZmFrZQ==',
      ' -----END PGP SIGNATURE-----',
      '',
      'feat: signed commit',
      '',
    ].join('\n');
    const sha = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], {
      cwd: dir,
      input: body,
      encoding: 'utf8',
    }).trim();
    git(dir, ['update-ref', 'HEAD', sha]);
    git(dir, ['config', 'log.showSignature', 'true']);
    git(dir, ['config', 'gpg.program', script.split('\\').join('/')]);

    // control: plain `git log` with this config does run the script, so the test is meaningful
    try {
      execFileSync('git', ['log', '-1'], { cwd: dir, stdio: 'ignore' });
    } catch {
      /* gpg failure is expected */
    }
    const controlRan = existsSync(marker);
    rmSync(marker, { force: true });

    await detectDivergence(store);
    if (controlRan) {
      assert.equal(existsSync(marker), false, 'reconcile must not run gpg.program');
    }
  });
});

describe('store: user text with String.replace patterns', () => {
  it('keeps `$&`, `$1`, `$$` literally when updating a section body', () => {
    const { store } = setup();
    const card = store.createTask({ title: 'Card com cifrao', acceptanceCriteria: ['x'] });
    const text = "Custa $1 por chamada; $& e $$ e $' ficam literais";
    store.updateTask(card.id, { problem: text });
    assert.equal(store.getTask(card.id).problem, text);
  });
});
