// F0: the pure rules of "one main card holds its subtasks".
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeFamily, familyStatus, indexFamilies, parentProblem, waitCycle } from '../lib/families.mjs';

const card = (id, status = 'PLANNING', { meta, ...rest } = {}) => ({ id, title: `Card ${id}`, status, acceptanceCriteria: [], ...rest, meta: { dependsOn: [], ...meta } });
const child = (id, status, extra = {}) => card(id, status, { ...extra, meta: { parentTaskId: 'main', ...extra.meta } });
const proven = [{ text: 'conjunto', done: true, evidence: 'teste' }];
const open = [{ text: 'conjunto', done: false, evidence: '' }];
const statusOf = (main, ...statuses) => familyStatus(main, statuses.map((s, i) => (typeof s === 'string' ? child(`c${i}`, s) : s))).status;

describe('familyStatus, one test per rule', () => {
  it('nothing counts: keeps the status and marks allCancelled', () => {
    const r = familyStatus(card('main', 'IN_REVIEW'), [child('a', 'CANCELLED'), child('b', 'SUPERSEDED')]);
    assert.deepEqual(r, { status: 'IN_REVIEW', blockedReason: null, done: 0, total: 0, allCancelled: true });
    assert.equal(familyStatus(card('main'), []).allCancelled, false);
  });

  it('all saved, accepted and proven: COMMITTED', () => {
    assert.equal(statusOf(card('main', 'COMMITTED', { acceptanceCriteria: proven }), 'COMMITTED', 'SHIPPED', 'CANCELLED'), 'COMMITTED');
    assert.equal(statusOf(card('main', 'COMMITTED', { acceptanceCriteria: open }), 'COMMITTED'), 'IN_REVIEW');
    assert.equal(statusOf(card('main', 'COMMITTED', { acceptanceCriteria: [{ text: 'x', done: true, evidence: ' ' }] }), 'COMMITTED'), 'IN_REVIEW');
    assert.equal(statusOf(card('main', 'COMMITTED'), 'COMMITTED'), 'IN_REVIEW', 'a main card without criteria proves nothing');
    assert.equal(statusOf(card('main', 'IN_REVIEW', { acceptanceCriteria: proven }), 'COMMITTED'), 'IN_REVIEW', 'nobody accepted it yet');
  });

  it('all in review or later: IN_REVIEW', () => {
    assert.equal(statusOf(card('main'), 'IN_REVIEW', 'READY_TO_COMMIT', 'COMMITTED'), 'IN_REVIEW');
  });

  it('all the unsaved ones blocked: BLOCKED with the reasons', () => {
    const r = familyStatus(card('main'), [child('a', 'BLOCKED', { blockedReason: 'chave' }), child('b', 'BLOCKED', { blockedReason: 'acesso', blockedFrom: 'IN_PROGRESS' }), child('c', 'COMMITTED')]);
    assert.equal(r.status, 'BLOCKED');
    assert.equal(r.blockedReason, 'chave; acesso');
  });

  it('some left PLANNING: IN_PROGRESS; blocked from PLANNING did not start', () => {
    assert.equal(statusOf(card('main'), 'COMMITTED', 'PLANNING'), 'IN_PROGRESS');
    assert.equal(statusOf(card('main'), 'PLANNING', child('b', 'BLOCKED', { blockedFrom: 'IN_PROGRESS' })), 'IN_PROGRESS');
    assert.equal(statusOf(card('main'), 'PLANNING', child('b', 'BLOCKED', { blockedFrom: 'PLANNING' })), 'PLANNING');
    assert.equal(statusOf(card('main'), 'PLANNING', child('b', 'BLOCKED')), 'PLANNING');
  });

  it('none started: PLANNING', () => assert.equal(statusOf(card('main', 'IN_PROGRESS'), 'PLANNING', 'CANCELLED'), 'PLANNING'));

  it('reopening or adding a subtask voids the acceptance', () => {
    const main = card('main', 'COMMITTED', { acceptanceCriteria: proven });
    assert.equal(statusOf(main, 'COMMITTED', 'IN_PROGRESS'), 'IN_PROGRESS');
    assert.equal(statusOf(main, 'COMMITTED', 'PLANNING'), 'IN_PROGRESS');
  });

  it('3 of 8 becomes 3 of 7 when one is cancelled', () => {
    const kids = [...Array(8)].map((_, i) => child(`c${i}`, i < 3 ? 'COMMITTED' : 'PLANNING'));
    const count = (list) => { const { done, total } = familyStatus(card('main'), list); return [done, total]; };
    assert.deepEqual(count(kids), [3, 8]);
    kids[7] = child('c7', 'CANCELLED');
    assert.deepEqual(count(kids), [3, 7]);
  });
});

describe('indexFamilies', () => {
  it('archived subtasks stay in the count', () => {
    const tasks = [card('main'), child('a', 'SHIPPED', { meta: { archived: true } }), child('b')];
    const { mains, parentOf } = indexFamilies(tasks);
    const { done, total } = familyStatus(tasks[0], mains.get('main'));
    assert.deepEqual([done, total], [1, 2]);
    assert.equal(parentOf.get('a'), 'main');
  });

  it('bad links become loose cards with a warning', () => {
    const link = (id, parentTaskId) => card(id, 'PLANNING', { meta: { parentTaskId } });
    const { mains, parentOf, problems } = indexFamilies([
      link('a', 'b'), link('b', 'a'), // circle
      link('lost', 'gone'), link('self', 'self'),
      card('top'), link('mid', 'top'), link('deep', 'mid'), // third level
    ]);
    assert.deepEqual(Object.fromEntries(problems), { a: 'PARENT_IS_SUBTASK', b: 'PARENT_IS_SUBTASK', lost: 'PARENT_MISSING', self: 'SELF_PARENT', deep: 'PARENT_IS_SUBTASK' });
    assert.deepEqual([...mains.keys()], ['top']);
    assert.deepEqual([...parentOf], [['mid', 'top']]);
  });
});

describe('parentProblem', () => {
  const code = (childCard, parent, ...others) => parentProblem(childCard, 'main', [parent, ...others].filter(Boolean))?.code ?? null;
  const draft = { title: 'novo', meta: {} };

  it('accepts a planned, a committed and an existing main card', () => {
    assert.equal(code(draft, card('main')), null);
    assert.equal(code(draft, card('main', 'COMMITTED')), null);
    assert.equal(code(draft, card('main', 'IN_PROGRESS'), child('a', 'IN_PROGRESS')), null);
  });

  it('names each refusal', () => {
    assert.equal(code(card('main'), card('main')), 'SELF_PARENT');
    assert.equal(code(draft, null), 'PARENT_NOT_FOUND');
    assert.equal(code(draft, card('main', 'PLANNING', { meta: { parentTaskId: 'x' } })), 'PARENT_IS_SUBTASK');
    assert.equal(code(card('c'), card('main'), card('g', 'PLANNING', { meta: { parentTaskId: 'c' } })), 'HAS_SUBTASKS');
    assert.equal(code(draft, card('main', 'PLANNING', { meta: { archived: true } })), 'PARENT_ARCHIVED');
    for (const s of ['SHIPPED', 'CANCELLED', 'SUPERSEDED']) assert.equal(code(draft, card('main', s)), 'PARENT_CLOSED');
    for (const s of ['IN_PROGRESS', 'IN_REVIEW', 'READY_TO_COMMIT']) assert.equal(code(draft, card('main', s)), 'PARENT_HAS_OWN_WORK');
    assert.equal(code(draft, card('main', 'PLANNING', { lock: { agent: '@developer' } })), 'PARENT_HAS_OWN_WORK');
    assert.equal(code(draft, card('main', 'BLOCKED', { blockedFrom: 'IN_REVIEW' })), 'PARENT_HAS_OWN_WORK');
    assert.equal(code(draft, card('main', 'PLANNING', { meta: { dependsOn: ['c'] } })), 'FAMILY_DEPENDENCY');
    assert.equal(code(card('c', 'PLANNING', { meta: { dependsOn: ['main'] } }), card('main')), 'FAMILY_DEPENDENCY');
  });
});

describe('waitCycle', () => {
  const dep = (id, parentTaskId, dependsOn, status) => card(id, status, { meta: { parentTaskId, dependsOn } });

  it('finds A1 -> B -> B1 -> A', () => {
    const tasks = [card('A'), card('B'), dep('A1', 'A', ['B']), dep('B1', 'B', ['A'])];
    assert.deepEqual(waitCycle(tasks).sort(), ['A', 'A1', 'B', 'B1']);
  });

  it('two families may wait for different subtasks of each other', () => {
    assert.deepEqual(waitCycle([card('A'), card('B'), dep('A1', 'A', ['B2']), dep('A2', 'A', []), dep('B1', 'B', ['A2']), dep('B2', 'B', [])]), []);
  });

  it('what is already saved or cancelled waits for nothing', () => {
    assert.deepEqual(waitCycle([card('A'), card('B'), dep('A1', 'A', ['B'], 'COMMITTED'), dep('B1', 'B', ['A'])]), []);
    assert.deepEqual(waitCycle([card('A'), card('B'), dep('A1', 'A', ['B'], 'CANCELLED'), dep('B1', 'B', ['A'])]), []);
  });
});

describe('describeFamily', () => {
  const live = (agent, taskId, state = 'working') => ({ agent, startedAt: '2026-12-29T12:00:00.000Z', state, cards: [{ id: taskId }] });

  it('gives the shape the board reads', () => {
    const tasks = [
      card('main', 'PLANNING', { acceptanceCriteria: open }),
      child('a', 'COMMITTED', { meta: { assignee: '@developer', archived: true } }),
      child('b', 'IN_PROGRESS', { meta: { dependsOn: ['o1', 'a'] } }),
      child('c', 'PLANNING', { meta: { dependsOn: ['o1', 'o2'] } }),
      child('d', 'CANCELLED', { meta: { dependsOn: ['o1'] } }),
      card('other'),
      card('o1', 'PLANNING', { meta: { parentTaskId: 'other' } }),
      card('o2', 'COMMITTED', { meta: { parentTaskId: 'other' } }),
    ];
    const index = indexFamilies(tasks);
    const f = describeFamily(tasks[0], index.mains.get('main'), { running: [live('@developer', 'b'), live('@qa-engineer', 'o1')], index });
    assert.deepEqual([f.status, f.lane, f.done, f.total], ['IN_PROGRESS', 'in_progress', 1, 3]);
    assert.deepEqual(f.children[0], { id: 'a', title: 'Card a', status: 'COMMITTED', assignee: '@developer', archived: true, counted: true, fill: 'full' });
    assert.deepEqual(f.children.map((c) => [c.fill, c.counted]), [['full', true], ['half', true], ['empty', true], ['empty', false]]);
    assert.deepEqual(f.ownAcs, { done: 0, total: 1, missing: ['conjunto'] });
    assert.deepEqual(f.agents, [{ agent: '@developer', taskId: 'b', startedAt: '2026-12-29T12:00:00.000Z' }]);
    assert.deepEqual(f.waitsFor, [{ id: 'other', title: 'Card other', count: 2 }]);
    assert.equal(f.notice, null);
    assert.equal(f.moreNotices, 0);
  });

  it('shows the gravest notice and counts the others', () => {
    const f = describeFamily(card('main'), [
      child('a', 'BLOCKED', { blockedReason: 'chave' }),
      child('b', 'BLOCKED', { blockedReason: 'qual?', meta: { blockedNeedsUser: true } }),
      child('c', 'IN_PROGRESS'),
    ], { running: [live('@developer', 'c', 'no_signal')] });
    assert.deepEqual(f.notice, { kind: 'waiting_user', taskId: 'b', reason: 'qual?' });
    assert.equal(f.moreNotices, 2, 'blocked and no_signal; silent agents are not also "idle"');
    assert.deepEqual(f.agents, [], 'an agent without a sign is not working');
  });

  it('an open subtask with a question for the user waits for the user, blocked or not', () => {
    const noticeOf = (status, extra) => describeFamily(card('main'), [child('a', status, extra)]).notice;
    const asks = { needsFromUser: ' Qual cor? ' };
    const waiting = { kind: 'waiting_user', taskId: 'a', reason: 'Qual cor?' };
    for (const s of ['PLANNING', 'IN_PROGRESS', 'IN_REVIEW', 'READY_TO_COMMIT']) assert.deepEqual(noticeOf(s, asks), waiting, s);
    assert.deepEqual(noticeOf('BLOCKED', { ...asks, blockedReason: 'CI fora' }), waiting, 'the question, not the block');
    for (const text of ['', 'Nada.', '- none', 'N/A', '-']) assert.equal(noticeOf('IN_PROGRESS', { needsFromUser: text }), null, text);
    for (const s of ['COMMITTED', 'SHIPPED', 'CANCELLED', 'SUPERSEDED']) assert.notEqual(noticeOf(s, asks)?.kind, 'waiting_user', s);
    assert.equal(noticeOf('IN_PROGRESS', { ...asks, meta: { archived: true } }), null);
  });

  it('a block or a question written on the main card itself is told too', () => {
    const noticeOf = (status, extra) => describeFamily(card('main', status, extra), [child('a', 'IN_PROGRESS')]).notice;
    assert.deepEqual(noticeOf('BLOCKED', { blockedReason: 'CI fora' }), { kind: 'blocked', taskId: 'main', reason: 'CI fora' });
    assert.deepEqual(noticeOf('BLOCKED', { blockedReason: 'qual?', meta: { blockedNeedsUser: true } }), { kind: 'waiting_user', taskId: 'main', reason: 'qual?' });
    assert.deepEqual(noticeOf('IN_PROGRESS', { needsFromUser: 'Qual cor?' }), { kind: 'waiting_user', taskId: 'main', reason: 'Qual cor?' });
  });

  it('separates waiting for the acceptance from a missing proof', () => {
    const saved = [child('a', 'COMMITTED')];
    assert.equal(describeFamily(card('main', 'PLANNING', { acceptanceCriteria: proven }), saved).notice.kind, 'accept');
    assert.deepEqual(describeFamily(card('main', 'PLANNING', { acceptanceCriteria: open }), saved).notice, { kind: 'proof_missing', taskId: 'main', reason: 'conjunto' });
    assert.equal(describeFamily(card('main', 'COMMITTED', { acceptanceCriteria: proven }), saved).notice, null);
  });

  it('says nobody is working only when the live list was read', () => {
    const kids = [child('a', 'IN_PROGRESS')];
    assert.equal(describeFamily(card('main'), kids, { running: [] }).notice.kind, 'idle');
    assert.equal(describeFamily(card('main'), kids).notice, null);
  });

  it('all cancelled is a notice; a planned main card keeps its lane', () => {
    const f = describeFamily(card('main', 'PLANNING', { meta: { boardLane: 'queued' } }), [child('a', 'CANCELLED')]);
    assert.deepEqual([f.notice.kind, f.lane], ['all_cancelled', 'queued']);
  });
});
