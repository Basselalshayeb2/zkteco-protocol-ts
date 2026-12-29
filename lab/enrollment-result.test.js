import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planUser, unambiguousEnrollment } from '../lab-dist/identity.js';
import { assessEnrollment } from '../lab-dist/enrollment-result.js';

const target = { uid: 42, userId: '000007', slot: 2 };
const other = { uid: 7, userId: '7' };
const directory = { complete: true, users: [target] };
const success = Buffer.from('0000341230303030303700000002', 'hex');
function assess(data, identity = target, snapshot = directory) {
  return assessEnrollment(snapshot, identity, { kind: 'result', data });
}

test('planning distinguishes a free pair from an exact, case-sensitive match', () => {
  const aliases = { complete: true, users: [other, target] };
  assert.equal(planUser(aliases, target), 'existing');
  assert.equal(planUser(aliases, other), 'existing');
  assert.equal(planUser(aliases, { uid: 43, userId: '0007' }), 'vacant');
  assert.equal(unambiguousEnrollment(aliases, target), false);
  assert.equal(unambiguousEnrollment(aliases, other), false);
  assert.equal(assess(success, target, aliases).kind, 'unknown');
  assert.equal(planUser({ complete: true, users: [{ uid: 42, userId: 'a' }] },
    { uid: 42, userId: 'A' }), 'conflict');
});

test('normalization can veto a capture but cannot supply an identity', () => {
  const unrelated = { uid: 13, userId: '013' };
  const clean = { complete: true, users: [target, unrelated] };
  assert.equal(unambiguousEnrollment(clean, target), true);
  assert.equal(unambiguousEnrollment(clean, unrelated), true);
  assert.equal(unambiguousEnrollment(clean, { uid: 42, userId: '7' }), false);
  for (let zeros = 0; zeros <= 8; zeros++) {
    const alias = { uid: 56, userId: '0'.repeat(zeros) + '7' };
    assert.equal(unambiguousEnrollment({ complete: true, users: [alias, target] }, target), false);
  }
  for (const userId of ['0000000007', 'A', '7X', '٧']) {
    const item = { uid: 42, userId };
    assert.equal(unambiguousEnrollment({ complete: true, users: [item] }, item), false);
  }
});

test('missing evidence, collisions, ID coercion and duplicate rows block planning', () => {
  assert.equal(planUser({ complete: false, users: [] }, target), 'incomplete');
  assert.equal(planUser({ complete: true, users: [target, null] }, target), 'incomplete');
  for (const userId of [7, ' 7', '7 ', '7\0', '', null]) {
    assert.equal(planUser(directory, { ...target, userId }), 'invalid');
  }
  for (const users of [[target, target], [{ ...target, userId: '7' }], [{ ...target, uid: 7 }]]) {
    assert.equal(planUser({ complete: true, users }, target), 'conflict');
  }
});

test('touch and score cannot complete an enrollment, even at score 100', () => {
  for (const event of [{ kind: 'touch' }, { kind: 'score', score: 0 }, { kind: 'score', score: 100 }]) {
    assert.deepEqual(assessEnrollment(directory, target, event), { kind: 'progress' });
  }
});

test('correlate a bounded completion report without claiming persistence', () => {
  const offset = Buffer.concat([Buffer.alloc(7), success]).subarray(7);
  assert.deepEqual(assess(offset), { kind: 'success-reported', size: 0x1234 });
  assert.deepEqual(assess(Buffer.from([5, 0])), { kind: 'failure-reported', code: 5 });
  assert.deepEqual(assess(Buffer.from([0, 1])), { kind: 'failure-reported', code: 256 });
  const full = { ...target, userId: '123456789' };
  const nine = Buffer.from(success);
  nine.write(full.userId, 4);
  assert.equal(assess(nine, full, { complete: true, users: [full] }).kind, 'success-reported');
});

test('never correlate truncated, oversized, padded, mismatched or ambiguous results', () => {
  for (let i = 0; i < success.length; i++) assert.equal(assess(success.subarray(0, i)).kind, 'unknown');
  assert.equal(assess(Buffer.concat([success, Buffer.alloc(1)])).kind, 'unknown');
  for (const index of [0, 1, 4, 9, 10, 11, 12, 13]) {
    const changed = Buffer.from(success);
    changed[index] ^= 1;
    assert.equal(assess(changed).kind, 'unknown');
  }
  const empty = Buffer.from(success);
  empty.fill(0, 2, 4);
  assert.equal(assess(empty).kind, 'unknown');
  assert.equal(assess(success, { ...target, uid: 7 }).kind, 'unknown');
  assert.equal(assess(success, target, { complete: true, users: [target, target] }).kind, 'unknown');
  assert.equal(assess(success, target, { complete: false, users: [target] }).kind, 'unknown');
});
