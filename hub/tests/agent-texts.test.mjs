// The five short texts of an agent: what the hook sends, what the hub keeps, for how long, and what /api/live tells.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { buildEvent, cleanText, goalOf, handoffTexts } from '../../.claude/hooks/hub-events.mjs';
import { createActivity } from '../lib/activity.mjs';
import { loadAgentToken } from '../lib/agent-token.mjs';
import { cleanAgentText, createTracker, logsIgnored } from '../lib/tracker.mjs';
import { createServer } from '../server.mjs';
import { cleanups, project, repo, status, tempDir, write } from './tracker-helpers.mjs';

const LOGS = '.specs/logs/hub';
const DAY = 24 * 3600_000;
const stateOf = (p) => JSON.parse(readFileSync(join(p.dir, LOGS, 'tracker-state.json'), 'utf8'));
const saved = (p) => readdirSync(join(p.dir, LOGS)).map((f) => readFileSync(join(p.dir, LOGS, f), 'utf8')).join('\n');

/** A private value in a sentence, and what must not be left of it. */
const PRIVATE = [
  ['usa ghp_abcdefghijklmnopqrstuvwx1234 no teste', 'ghp_'],
  ['chave sk-abcdefghijklmnop1234', 'abcdefgh'],
  ['chave AKIAABCDEFGHIJKLMNOP', 'AKIA'],
  ['API_KEY=abc123 node x', 'abc123'],
  ['{"password": "hunter two"}', 'hunter'],
  ['Authorization: Bearer abcdefgh.ijk', 'abcdefgh'],
  ['postgres://user:s3nha@host/db', 's3nha'],
  ['a senha: segredo9 do banco', 'segredo9'],
  ['a senha é Morango do banco', 'Morango'],
  ['entra com password hunter2', 'hunter2'],
  ['jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-DEF', 'eyJ'],
  ['valor a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6 solto', 'a1b2c3'],
  ['sessão 00000000-1111-4222-8333-444444444444', '4222'],
  ['avisa fulano.tal+x@exemplo.com.br já', 'fulano'],
  ['CPF 123.456.789-09', '456.789'],
  ['abre C:\\Users\\fulano silva\\notas\\a.md', 'fulano|silva|notas'],
  ['abre "C:/Users/fulano/a.md"', 'fulano'],
  ['abre \\\\servidor\\pasta\\a.md', 'servidor'],
  ['abre /home/fulano/a.md', 'fulano'],
  ['abre file:///c/fulano/a.md', 'fulano'],
  ['abre /c/Estudos/x e ~/notas', 'Estudos|notas'],
  ['sen\u200bha: segre\u200bdo9', 'segre'],
  ['CPF 12345678909 solto', '4567'],
  ['CPF 123 456 789 09', '456'],
  ['CNPJ 12.345.678/0001-95', '345'],
  ['CNPJ 12345678000195', '4567'],
  ['CNPJ 12.ABC.345/01DE-35', 'ABC'],
  ['cartão 4111 1111 1111 1111', '1111'],
  ['cartão 5500-0000-0000-0004', '5500'],
  ['liga (11) 98765-4321', '4321'],
  ['liga 11 98765-4321', '4321'],
  ['liga 11 3333-4444', '4444'],
  ['liga +55 11 98765 4321', '4321'],
  ['liga 1133334444', '4444'],
  ['ag 0001 conta 12345-6', '0001|12345'],
  ['agência: 1234 c/c nº 98.765-X', '1234|765'],
  ['IBAN BR15 0000 0000 0000 1093 2840 814P 2', '1093|814P'],
  ['a senha do banco de testes é Morango', 'Morango'],
  ['trocar a senha do banco para Morango azul', 'Morango|azul'],
  ['password: correct horse battery staple', 'correct|horse|staple'],
  ['The password is correct horse battery', 'horse|battery'],
  ['senha do banco hunter2', 'hunter2'],
  ['senha M@rango', 'rango'],
  ['o token de teste é Abacaxi', 'Abacaxi'],
  ['usa pass=Morango', 'Morango'],
  ['DB_PASS=Morango node x', 'Morango'],
  ['mysql -u root -pMorango app', 'Morango'],
  ['mysql -u root -p "Morango azul" app', 'Morango|azul'],
  ['redis-cli -h x -a Morango', 'Morango'],
  ['curl -u fulano:Morango https://x', 'fulano|Morango'],
  ['cli --password Morango', 'Morango'],
  ['Authorization: Basic ZnVsYW5vOnNlbmhh', 'ZnVs'],
  ['whsec_abcdEFGHijkl', 'abcdEFGH'],
  ['SG.abcdefghijkl.mnopqrstuvwxyz', 'abcdef|mnop'],
  ['bot 123456789:AAabcdefghijklmnopqrstuvwxyz_abcdefg', 'AAabc'],
  ['https://api.telegram.org/bot123456789:AAabcdefghijklmnopqrstuvwxyz_abcdefg/send', 'AAabc'],
  ['https://hooks.slack.com/services/T000/B000/xxxx', 'T000|xxxx'],
  ['https://x.s3.amazonaws.com/a?X-Amz-Credential=ABC&X-Amz-Signature=def&z=1', 'ABC|def'],
  ['https://x.blob.core.windows.net/a?sv=1&sig=abc%3D', 'abc'],
  ['ｓｅｎｈａ： ｓｅｇｒｅｄｏ', 'segredo|ｓｅｇ'],
  ['ｇｈｐ_abcdefghijklmnopqrstuvwx1234', 'abcdef'],
  [`${'x '.repeat(1990)}ghp_abcdefghijklmnopqrstuvwx1234`, 'ghp_'],
];
const HARMLESS = [
  'Rodar testes de hub/lib/live.mjs e GET /api/live',
  'Card task-pente-fino-do-design-pelo-conselho-hub, 2 de 6',
  'Ação do @developer em https://exemplo.com/a às 12:30',
  'Corrigir <img onerror=x> no título',
  'Corrigir a tela de senha do login',
  'Renomear token de sessão no StreamGate',
  '476 testes, 0 falhas em 2026-12-29 14:30, porta 7331',
  'Basic functionality of the 2025-2026 plan',
  'conta 100 arquivos e 12 pastas',
  'tests: 107 pass, pass: 107',
];

describe('cleaning a text', () => {
  for (const [where, clean] of [['hook', cleanText], ['hub', cleanAgentText]]) {
    it(`${where}: hides what looks private, keeps the rest, and still does when done twice`, () => {
      for (const [text, leak] of PRIVATE) {
        const out = clean(text, 4000);
        assert.doesNotMatch(out, new RegExp(leak), text);
        assert.match(out, /\[REDACTED\]|^(x )+x$/, text);
        assert.doesNotMatch(clean(out, 4000), new RegExp(leak), text);
      }
      for (const text of HARMLESS) assert.equal(clean(text, 300), text);
    });

    it(`${where}: one line, no control characters, cut to the limit, and empty for anything but text`, () => {
      assert.equal(clean('  a\n\tb\u0000c\u001b[31m d\u202e e ', 80), 'a b c [31m d e');
      assert.equal(clean('é'.repeat(200), 80), 'é'.repeat(80));
      assert.equal(clean(`${'a'.repeat(79)}😀b`, 80), `${'a'.repeat(79)}😀`);
      for (const v of [null, undefined, 7, {}, ['a']]) assert.equal(clean(v, 80), '');
    });

    it(`${where}: a huge text takes no time`, () => {
      const at = Date.now();
      for (const part of ['a', 'a.', '\\', '/a', 'C:/a ', 'a@', 'senha ', '1a']) clean(part.repeat(500_000), 300);
      assert.ok(Date.now() - at < 2000, `${Date.now() - at} ms`);
    });
  }
});

describe('what the hook takes', () => {
  const agentCall = (extra = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'toolu_1', session_id: 's', cwd: '/x', tool_input: { subagent_type: 'developer', description: 'Capturar telas', prompt: 'SINAL antes\nGOAL: as telas existem\nCONTEXT: SINAL depois', ...extra } });

  it('of a dispatch: the description and the GOAL line, nothing else of the brief', () => {
    const e = buildEvent(agentCall(), {});
    assert.deepEqual([e.title, e.goal], ['Capturar telas', 'as telas existem']);
    assert.ok(!JSON.stringify(e).includes('SINAL'));
    assert.equal(goalOf('GOAL: tudo numa linha CONTEXT: SINAL SCOPE: x'), 'tudo numa linha');
    assert.equal(goalOf('GOAL:\nSINAL'), '');
    assert.equal(goalOf('o texto diz GOAL: SINAL'), '');
    for (const label of ['Context: SINAL', 'context : SINAL', '**Scope:** SINAL', 'Done when: SINAL', 'Contexto: SINAL', 'RULES: SINAL']) assert.equal(goalOf(`GOAL: abrir a tela ${label}`), 'abrir a tela', label);
    assert.equal(goalOf('GOAL: corrigir a tela: botão e título'), 'corrigir a tela: botão e título');
    assert.equal(goalOf(`GOAL: ${'a '.repeat(500)}`).length <= 240, true);
    const began = Date.now();
    goalOf(`GOAL: ${'A '.repeat(1_000_000)}`);
    assert.ok(Date.now() - began < 500);
    const bare = buildEvent(agentCall({ description: undefined, prompt: 'SINAL' }), {});
    assert.ok(!('title' in bare) && !('goal' in bare));
  });

  it('of a terminal command: what it is for, never the command; of another tool, no text', () => {
    const use = (tool_name) => buildEvent({ hook_event_name: 'PostToolUse', session_id: 's', cwd: '/x', tool_name, tool_input: { command: 'SINAL', description: `Rodar ${'x'.repeat(100)}` } }, {});
    for (const tool of ['Bash', 'PowerShell']) {
      assert.equal(use(tool).note.length, 80);
      assert.ok(!JSON.stringify(use(tool)).includes('SINAL'));
    }
    for (const tool of ['Agent', 'mcp__a__b', 'WebFetch']) assert.ok(!('note' in use(tool)), tool);
  });

  it('of an ending: the first paragraph of SUMMARY and of USER-DECISION, from the message or the transcript', () => {
    const block = '## Handoff\nSTATUS: BLOCKED\nSUMMARY: feito\nem duas linhas\n\nSINAL\nEVIDENCE: SINAL\nUSER-DECISION: Pode publicar?\n```\nSINAL';
    assert.deepEqual(handoffTexts(block), { summary: 'feito em duas linhas', userDecision: 'Pode publicar?' });
    for (const none of ['none', 'None.', 'nenhuma', 'n/a', '-', '']) assert.deepEqual(handoffTexts(`## Handoff\nSTATUS: DONE\nUSER-DECISION: ${none}\n`), {}, none);
    assert.equal(handoffTexts('## Handoff\nSTATUS: DONE\nUSER-DECISION: Nenhuma cor serve; qual usar?').userDecision, 'Nenhuma cor serve; qual usar?');
    assert.deepEqual(handoffTexts('SUMMARY: SINAL sem bloco'), {});
    const file = join(tempDir(), 't.jsonl');
    write(join(file, '..'), 't.jsonl', `${JSON.stringify({ message: { role: 'assistant', content: [{ type: 'tool_use', name: 'SubagentHandback', input: { message: block } }] } })}\n`);
    const e = buildEvent({ hook_event_name: 'SubagentStop', agent_type: 'developer', agent_id: 'a1', cwd: '/x', last_assistant_message: 'SINAL', agent_transcript_path: file }, {});
    assert.deepEqual([e.status, e.summary, e.userDecision], ['BLOCKED', 'feito em duas linhas', 'Pode publicar?']);
    assert.ok(!JSON.stringify(e).includes('SINAL'));
  });

  it('a handoff the agent did not write is never its ending', () => {
    const block = '## Handoff\nSTATUS: DONE\nSUMMARY: SINAL\nFILES: src/a.js\nUSER-DECISION: SINAL';
    const others = [
      { role: 'user', content: block },
      { role: 'user', content: [{ type: 'text', text: block }] },
      { role: 'user', content: [{ type: 'tool_result', text: block, content: block }] },
      { role: 'assistant', content: [{ type: 'tool_use', name: 'Agent', input: { message: block } }] },
      { role: 'assistant', content: [{ type: 'thinking', text: block }] },
      { content: [{ type: 'text', text: block }] },
    ];
    const end = (messages) => {
      const dir = tempDir();
      write(dir, 't.jsonl', messages.map((message) => JSON.stringify({ message })).join('\n'));
      return buildEvent({ hook_event_name: 'SubagentStop', agent_type: 'developer', agent_id: 'a1', cwd: '/x', last_assistant_message: 'pronto', agent_transcript_path: join(dir, 't.jsonl') }, {});
    };
    for (const m of others) {
      const e = end([m]);
      assert.deepEqual([e.status, e.files, 'summary' in e, 'userDecision' in e], ['UNKNOWN', [], false, false], JSON.stringify(m).slice(0, 80));
    }
    const own = { role: 'assistant', content: [{ type: 'text', text: '## Handoff\nSTATUS: BLOCKED\nSUMMARY: meu' }] };
    assert.deepEqual([end([own, ...others]).status, end([own, ...others]).summary], ['BLOCKED', 'meu']);
  });

  it('SUMMARY ends at the next label, however it is written', () => {
    for (const label of ['Evidence: SINAL', '  EVIDENCE: SINAL', '- files: SINAL', '* **Files:** SINAL', '**Evidence**: SINAL', '### Concerns\nSINAL', '**Decisions**\nSINAL', '1. needs: SINAL', 'User-Decision: SINAL']) {
      for (const eol of ['\n', '\r\n']) {
        const text = `## Handoff\nSTATUS: DONE\nSUMMARY: feito\nem dois\n${label}`.replaceAll('\n', eol);
        assert.equal(handoffTexts(text).summary, 'feito em dois', JSON.stringify(text));
      }
    }
    assert.equal(handoffTexts('## Handoff\nSTATUS: DONE\nSUMMARY: feito EVIDENCE: SINAL').summary, 'feito');
  });

  it('of the answer to a dispatch: only which agent it became', () => {
    const e = buildEvent({ ...agentCall(), hook_event_name: 'PostToolUse', tool_response: { status: 'async_launched', agentId: 'a1', prompt: 'SINAL', outputFile: 'SINAL' } }, {});
    assert.deepEqual([e.event, e.launched], ['tool', { agent: 'developer', dispatchId: 'toolu_1', agentId: 'a1' }]);
    assert.ok(!JSON.stringify(e).includes('SINAL') && !('agentId' in e));
    for (const tool_response of [undefined, 'SINAL', { agentId: 'with space' }, { agentId: 7 }]) {
      assert.ok(!('launched' in buildEvent({ ...agentCall(), hook_event_name: 'PostToolUse', tool_response }, {})));
    }
  });

  it('hub down: waits in the spool already clean, and without texts where git does not ignore the logs', async () => {
    const run = async (p) => {
      const hook = spawn(process.execPath, [join(repo, '.claude', 'hooks', 'hub-events.mjs')], { env: { ...process.env, CLAUDE_PROJECT_DIR: p.dir, HARNESS_HUB_PORT: '1', HARNESS_HUB_TOKEN_FILE: join(p.base, 'none') } });
      let out = '';
      for (const s of [hook.stdout, hook.stderr]) s.on('data', (c) => (out += c));
      hook.stdin.end(JSON.stringify(agentCall({ description: 'Capturar com senha: segredo9' })));
      assert.deepEqual([await new Promise((r) => hook.on('close', r)), out], [0, '']);
      return JSON.parse(readFileSync(join(p.dir, LOGS, 'agent-spool.jsonl'), 'utf8'));
    };
    const line = await run(project());
    assert.deepEqual([line.title, line.goal], ['Capturar com senha: [REDACTED]', 'as telas existem']);
    const open = project();
    write(open.dir, '.gitignore', 'node_modules\n');
    const bare = await run(open);
    assert.equal(bare.dispatchId, 'toolu_1');
    assert.ok(!('title' in bare) && !('goal' in bare));
  });

  it('hub down for long: the lines older than 30 days leave the spool with the next event', () => {
    const p = project();
    const line = (days, id) => JSON.stringify({ event: 'start', agentId: id, ts: new Date(Date.now() - days * DAY).toISOString() });
    write(p.dir, `${LOGS}/agent-spool.jsonl`, `${line(31, 'velho')}\n{torn\n${line(29, 'novo')}\n`);
    spawnSync(process.execPath, [join(repo, '.claude', 'hooks', 'hub-events.mjs')], { input: JSON.stringify(agentCall()), env: { ...process.env, CLAUDE_PROJECT_DIR: p.dir, HARNESS_HUB_PORT: '1', HARNESS_HUB_TOKEN_FILE: join(p.base, 'none') } });
    const kept = readFileSync(join(p.dir, LOGS, 'agent-spool.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(kept.map((e) => e.agentId ?? e.title), ['novo', 'Capturar telas']);
    assert.deepEqual(readdirSync(join(p.dir, LOGS)), ['agent-spool.jsonl']);
  });
});

describe('what the hub keeps', () => {
  /** A tracker with a clock of its own. */
  async function tracked({ gitignore } = {}) {
    const p = project();
    if (gitignore !== undefined) write(p.dir, '.gitignore', gitignore);
    const clock = { now: Date.now() };
    p.tracker = createTracker({ store: p.store, now: () => clock.now });
    cleanups.push(() => p.tracker.stop());
    await p.tracker.scan();
    const send = (event, extra = {}, at) => {
      clock.now += 1000;
      return p.tracker.ingestAgentEvent({ event, agent: 'developer', session: 's', ...extra }, at ? { ts: at } : {});
    };
    const asked = (id) => { const t = stateOf(p).texts[id]; return t && [t.title, t.sure]; };
    return { p, clock, send, asked };
  }

  it('keeps the texts with the agent, checked again, and never in an event', async () => {
    const { p, clock, send } = await tracked();
    send('dispatch', { dispatchId: 'd1', title: `Um ${'x'.repeat(100)}`, goal: 'ver C:/Users/fulano/a', prompt: 'SINAL', command: 'SINAL' });
    send('start', { agentId: 'a1' });
    send('finish', { agentId: 'a1', status: 'NEEDS_HELP', summary: { a: 'SINAL' }, userDecision: 'Pode?\u0000 token=abc123', evidence: 'SINAL' });
    const { at, endedAt, ...kept } = stateOf(p).texts.a1;
    assert.ok(Date.parse(at) < Date.parse(endedAt));
    assert.deepEqual(kept, { agent: '@developer', dispatchId: 'd1', title: `Um ${'x'.repeat(77)}`, goal: 'ver [REDACTED]', sure: true, status: 'NEEDS_HELP', userDecision: 'Pode? token=[REDACTED]' });
    assert.ok(!saved(p).includes('SINAL') && !saved(p).includes('fulano') && !saved(p).includes('abc123'));
    assert.ok(!readFileSync(join(p.dir, LOGS, 'events.jsonl'), 'utf8').includes('Pode?'));
    clock.now += 60_000;
    send('start', { agentId: 'a1' });
    assert.ok(!('userDecision' in stateOf(p).texts.a1), 'back at work: its question is no longer open');
    assert.equal(stateOf(p).texts.a1.title, kept.title);
  });

  it('an old hook without texts and one that finishes without a start both work', async () => {
    const { p, send } = await tracked();
    send('dispatch');
    send('start', { agentId: 'a1' });
    send('finish', { agentId: 'a1', status: 'DONE' });
    send('finish', { agentId: 'a2', status: 'DONE', summary: 'feito' });
    assert.equal(stateOf(p).texts.a2.summary, 'feito');
    assert.equal(p.tracker.list().length, 3);
  });

  it('keeps no text where git does not ignore the logs', async () => {
    const { p, send } = await tracked({ gitignore: 'dist\n' });
    send('dispatch', { dispatchId: 'd1', title: 'SINAL', goal: 'SINAL' });
    send('start', { agentId: 'a1' });
    send('finish', { agentId: 'a1', status: 'DONE', summary: 'SINAL', userDecision: 'SINAL' });
    assert.ok(!saved(p).includes('SINAL'));
    const root = (text) => { const dir = tempDir(); write(dir, '.gitignore', text); return dir; };
    for (const yes of ['.specs/logs/\n', 'a\r\n/.specs/logs\r\n', '.specs/', '.specs/logs/**', '!.env.example\n.specs/logs/']) assert.equal(logsIgnored(root(yes)), true, yes);
    for (const no of ['', '# .specs/logs/', '.specs/logs/\n!.specs/logs/hub/', '.specs/log', 'logs2/', '.specs/logs/\n!*.jsonl', '.specs/logs/\n!logs', '.specs/logs/\n!**/hub/', '.specs/logs/\n!agent-spool.jsonl']) assert.equal(logsIgnored(root(no)), false, no);
    assert.equal(logsIgnored(tempDir()), false);
  });

  it('drops the texts after 30 days, waiting ones too, and leaves the events', async () => {
    const { p, clock, send } = await tracked();
    send('dispatch', { dispatchId: 'd1', title: 'SINAL um' });
    send('start', { agentId: 'a1' });
    send('finish', { agentId: 'a1', status: 'DONE', summary: 'SINAL dois' });
    send('dispatch', { dispatchId: 'd2', title: 'SINAL tres' });
    clock.now += 29 * DAY;
    await p.tracker.scan();
    assert.equal(JSON.stringify(stateOf(p)).match(/SINAL/g).length, 3); // and as many in its last good copy
    clock.now += DAY;
    await p.tracker.scan();
    assert.ok(!saved(p).includes('SINAL'));
    assert.equal(p.tracker.list().filter((e) => e.source === 'agent').length, 2);
    send('dispatch', { dispatchId: 'd3', title: 'SINAL velho' }, new Date(clock.now - 31 * DAY).toISOString());
    assert.ok(!saved(p).includes('SINAL'), 'one that waited too long in the spool');
  });

  it('a damaged list of texts in the state file loses only what is damaged', async () => {
    for (const texts of [null, 'x', [1], { a0: null, a9: 'x' }]) {
      const p = project();
      write(p.dir, `${LOGS}/tracker-state.json`, JSON.stringify({ texts }));
      p.tracker.ingestAgentEvent({ event: 'dispatch', agent: 'developer', session: 's', dispatchId: 'd1', title: 'Um' });
      p.tracker.ingestAgentEvent({ event: 'dispatch_linked', agent: 'developer', session: 's', dispatchId: 'd1', agentId: 'a1' });
      p.tracker.ingestAgentEvent({ event: 'start', agent: 'developer', session: 's', agentId: 'a1' });
      assert.deepEqual(Object.values(stateOf(p).texts).map((t) => t.title), ['Um']);
    }
  });

  it('a hub that only watches leaves the texts for the other already clean', async () => {
    const { p, send } = await tracked();
    await p.tracker.stop();
    write(p.dir, `${LOGS}/tracker.lock`, JSON.stringify({ pid: process.ppid, at: new Date().toISOString() }));
    await p.tracker.scan();
    send('dispatch', { dispatchId: 'd1', title: 'Um senha: segredo9', extra: 'SINAL' });
    const line = JSON.parse(readFileSync(join(p.dir, LOGS, 'agent-spool.jsonl'), 'utf8'));
    assert.equal(line.title, 'Um senha: [REDACTED]');
    assert.ok(!('extra' in line));
  });

  it('two alike started out of order: not certain until the dispatch says its agent, then right, in any order', async () => {
    // One project for every order, with a session, two cards and two agents of its own each time: a new repository is slow.
    const { p, send, asked } = await tracked();
    let round = 0;
    const twins = () => {
      const session = `s${(round += 1)}`;
      const id = (name) => `${name}${round}`;
      const cards = { a: p.card(`Alfa ${round}`, [`src/a${round}.js`]).id, b: p.card(`Beta ${round}`, [`src/b${round}.js`]).id };
      for (const x of ['a', 'b']) send('dispatch', { session, dispatchId: `d${id(x)}`, title: x, taskIds: [cards[x]] });
      return { id, cards, start: (x) => send('start', { session, agentId: id(x) }), link: (x) => send('dispatch_linked', { session, dispatchId: `d${id(x)}`, agentId: id(x) }), finish: (x) => send('finish', { session, agentId: id(x), status: 'DONE', summary: `fim ${x}` }) };
    };
    const orders = (list) => (list.length < 2 ? [list] : list.flatMap((x) => orders(list.filter((y) => y !== x)).map((rest) => [x, ...rest])));
    for (const order of orders(['start a', 'start b', 'link a', 'link b'])) for (const ends of [[], ['a'], ['a', 'b']]) {
      const t = twins();
      for (const step of order) {
        const [what, x] = step.split(' ');
        t[what](x);
        if (what === 'start' && ends.includes(x)) t.finish(x);
      }
      const say = `${order.join(', ')}; ended at once: ${ends}`;
      const now = stateOf(p);
      for (const x of ['a', 'b']) {
        const id = t.id(x);
        assert.deepEqual(asked(id), [x, true], say);
        assert.deepEqual((now.agents[id]?.taskIds ?? now.done[id]), [t.cards[x]], say);
        assert.equal(p.store.getTask(t.cards[x]).status, 'IN_PROGRESS', say);
        const ended = p.tracker.list({ limit: 500 }).filter((e) => e.type === 'agent_finish' && e.evidence.agentId === id).map((e) => e.taskId);
        assert.deepEqual([ended, now.texts[id].summary], ends.includes(x) ? [[t.cards[x]], `fim ${x}`] : [[], undefined], say);
      }
      assert.deepEqual(now.pending, [], say);
    }
    const t = twins();
    t.start('b');
    t.start('a');
    assert.deepEqual([asked(t.id('a'))[1], asked(t.id('b'))[1]], [false, false]);
  });

  it('an agent that named its own card keeps it, whatever the dispatch says', async () => {
    const t = await tracked();
    const [own, asked] = [t.p.card('Alfa', ['src/a.js']).id, t.p.card('Beta', ['src/b.js']).id];
    for (const late of [false, true]) {
      const id = `n${late}`;
      t.clock.now += 60_000;
      if (late) t.send('start', { agentId: id });
      t.send('start', { agentId: id, taskIds: [own] });
      t.send('dispatch', { dispatchId: `d${late}`, title: 'Um', taskIds: [asked] });
      t.send('dispatch_linked', { dispatchId: `d${late}`, agentId: id });
      assert.deepEqual([t.asked(id), stateOf(t.p).agents[id].taskIds], [['Um', true], [own]], String(late));
    }
  });

  it('a link that names an unknown dispatch, or an agent that started first, breaks nothing', async () => {
    const { p, send, asked } = await tracked();
    const card = p.card('Alfa', ['src/a.js']);
    assert.deepEqual(send('dispatch_linked', { dispatchId: 'dX', agentId: 'a0' }), []);
    send('dispatch_linked', { dispatchId: 'bad id', agentId: 'a0' });
    send('start', { agentId: 'a1' });
    send('dispatch', { dispatchId: 'd1', title: 'Um', taskIds: [card.id] });
    send('dispatch_linked', { dispatchId: 'd1', agentId: 'a1' });
    assert.deepEqual(asked('a1'), ['Um', true]);
    assert.equal(status(p, card), 'IN_PROGRESS');
    assert.deepEqual(stateOf(p).pending, []);
  });
});

describe('the description of a command', () => {
  it('stays in memory with the last step, only for a terminal, and is gone after 30 days', () => {
    let now = Date.now();
    const a = createActivity({ now: () => now });
    a.record({ session: 's', tool: 'Read', note: 'SINAL' }, 'app');
    a.record({ session: 's', agentId: 'a1', tool: 'Bash', note: `Rodar com senha: segredo9, ${'x'.repeat(99)}`, command: 'SINAL' }, 'app');
    const step = () => a.snapshot().agents.get('agent:a1').note;
    assert.match(step(), /^Rodar com senha: \[REDACTED\], x+$/);
    assert.equal(step().length, 80);
    assert.ok(!JSON.stringify(a.snapshot().recent).includes('SINAL'));
    now += 30 * DAY;
    assert.equal(step(), null);
    assert.deepEqual(a.snapshot().recent.map((r) => r.activity.note), [null, null]);
  });
});

describe('API', () => {
  it('a dispatch told by the hook reaches /api/live, from the request to the question', async () => {
    const p = project();
    const agentToken = loadAgentToken(join(tempDir(), 'agent-token'));
    const hub = createServer({ rootDir: p.dir, workspacesDir: p.base, homeRootDir: p.base, pinnedRoots: [], port: 0, skipCliCheck: true, trackIntervalMs: 3600_000, agentToken });
    const { port } = await hub.start();
    cleanups.push(() => hub.stop());
    const call = (method, path, body) => new Promise((ok, no) => {
      const req = http.request({ host: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json', 'X-Hub-Token': agentToken } }, (res) => {
        let text = '';
        res.setEncoding('utf8').on('data', (c) => (text += c)).on('end', () => ok({ code: res.statusCode, text, body: JSON.parse(text) }));
      });
      req.on('error', no);
      req.end(body && JSON.stringify(body));
    });
    const hook = async (input) => assert.equal((await call('POST', '/api/agent-events', buildEvent({ session_id: 'raw-session', cwd: p.dir, ...input }, {}))).code, 202);
    const tool = { tool_name: 'Agent', tool_use_id: 'toolu_1', tool_input: { subagent_type: 'developer', description: 'Capturar telas', prompt: 'GOAL: as telas existem\nSINAL' } };
    await hook({ hook_event_name: 'PreToolUse', ...tool });
    await hook({ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'developer' });
    await hook({ hook_event_name: 'PostToolUse', ...tool, tool_response: { agentId: 'a1', prompt: 'SINAL' } });
    await hook({ hook_event_name: 'PostToolUse', agent_id: 'a1', agent_type: 'developer', tool_name: 'Bash', tool_input: { command: 'SINAL', description: 'Rodar os testes' } });
    const [r] = (await call('GET', '/api/live')).body.running;
    assert.deepEqual([r.id, r.title, r.goal, r.titleSure, r.activity.note], ['agent:a1', 'Capturar telas', 'as telas existem', true, 'Rodar os testes']);

    await hook({ hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'developer', last_assistant_message: '## Handoff\nSTATUS: BLOCKED\nSUMMARY: duas telas prontas\nEVIDENCE: SINAL\nUSER-DECISION: Pode publicar?' });
    const { text, body } = await call('GET', '/api/live');
    assert.deepEqual(body.running, []);
    assert.deepEqual(body.finished.map((f) => [f.title, f.status, f.summary, f.userDecision]), [['Capturar telas', 'BLOCKED', 'duas telas prontas', 'Pode publicar?']]);
    assert.ok(!('busy' in body));
    for (const leak of ['SINAL', 'raw-session', 'toolu_1', p.dir, p.dir.replaceAll('\\', '\\\\')]) assert.ok(!text.includes(leak), leak);
    assert.equal(existsSync(join(p.dir, LOGS, 'agent-spool.jsonl')), false);
  });
});
