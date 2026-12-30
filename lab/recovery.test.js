import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { simulation, target } from './simulation.js';

for (const reply of ['accepted', 'rejected', 'lost']) {
  test(`cancellation waits for the outstanding start (${reply})`, async () => {
    const { lab, peer, state, calls } = simulation();
    const started = Promise.withResolvers();
    const ack = Promise.withResolvers();
    const caller = new AbortController();
    peer.begin = async () => {
      calls.push('begin');
      started.resolve();
      await ack.promise;
      if (reply === 'lost') throw new Error('simulated disconnect');
      return reply;
    };
    const pending = lab.enroll(target, caller.signal);
    await started.promise;
    caller.abort();
    assert.equal((await lab.enroll(target)).outcome.reason, 'busy');
    assert.equal(calls.at(-1), 'begin');
    state.occupiedSlots = reply === 'rejected' ? [] : [target.slot];
    ack.resolve();
    const report = await pending;
    assert.equal(report.outcome.status, reply === 'rejected' ? 'rejected' : 'unknown');
    assert.equal(report.requiresReview, reply !== 'rejected');
    assert.equal(report.observedSlot, reply === 'rejected' ? undefined : 'occupied');
    assert.deepEqual(calls.slice(5), [
      ...(reply === 'rejected' ? [] : ['cancel']), 'resume', 'mask', 'inspect',
    ]);
  });
}

for (const observation of ['empty', 'occupied', 'unknown', 'identity-mismatch', 'unobserved']) {
  test(`a lost completion stays unknown when restoration sees ${observation}`, async () => {
    const { lab, state, peer, calls } = simulation();
    peer.nextEvent = async () => { throw new Error('lost result'); };
    const restore = peer.restoreMask;
    peer.restoreMask = async mask => {
      await restore(mask);
      if (observation === 'occupied') state.occupiedSlots = [...state.occupiedSlots, target.slot];
      if (observation === 'unknown') state.slotsComplete = false;
      if (observation === 'identity-mismatch') state.userId = '7';
      if (observation === 'unobserved') peer.inspect = async () => { throw new Error('lost inspection'); };
    };
    const report = await lab.enroll(target);
    assert.deepEqual(report.outcome, { status: 'unknown', reason: 'lost-confirmation' });
    assert.equal(report.observedSlot, observation);
    assert.equal(report.requiresReview, true);
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
    assert.equal(calls.filter(c => c === 'begin').length, 1);
  });
}

const cancel = 'cancel-capture';
const resume = 'restore-verification';
const mask = 'restore-mask';

// Index each inspection separately to reach every boundary of a successful run.
for (const [step, method, occurrence, outcome, skipped] of [
  ['initial-inspection', 'inspect', 1, 'not-started', []],
  ['observe', 'observeEnrollment', 1, 'not-started', [mask]],
  ['pause', 'pauseVerification', 1, 'not-started', [resume, mask]],
  ['preflight', 'inspect', 2, 'not-started', [resume, mask]],
  ['start', 'begin', 1, 'unknown', [cancel, resume, mask]],
  ['readback', 'inspect', 3, 'unknown', [cancel, resume, mask]],
  [cancel, 'cancelCapture', 1, 'confirmed', [resume, mask]],
  [resume, 'resumeVerification', 1, 'confirmed', [mask]],
  [mask, 'restoreMask', 1, 'confirmed', []],
  ['final-inspection', 'inspect', 4, 'confirmed', []],
]) {
  test(`an unresolved ${step} bounds the wait and stops further peer calls`, async () => {
    const { lab, peer, calls } = simulation({ operationTimeoutMs: 75 });
    const stalled = Promise.withResolvers();
    const waiting = Promise.withResolvers();
    const original = peer[method];
    let count = 0;
    peer[method] = async (...args) => {
      const result = await original(...args);
      if (++count === occurrence) {
        waiting.resolve();
        await stalled.promise;
      }
      return result;
    };
    const pending = lab.enroll(target);
    await waiting.promise;
    const before = [...calls];
    assert.equal((await lab.enroll(target)).outcome.reason, 'busy');
    const report = await pending;
    assert.equal(report.outcome.status, outcome);
    assert.deepEqual(report.interruption, { step, skippedCleanup: skipped });
    assert.deepEqual(report.cleanupFailures, [cancel, resume, mask].includes(step) ? [step] : []);
    assert.deepEqual(report.verificationFailures, ['unobserved']);
    if (outcome === 'unknown') assert.equal(report.observedSlot, 'unobserved');
    assert.equal(report.requiresReview, true);
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
    if (step === 'start') stalled.reject(new Error('late disconnect'));
    else stalled.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, before);
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
  });
}

test('a late acknowledgement cannot beat a delayed timer callback', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const ms of [999, 1000, 1001]) {
    const { lab, peer, calls } = simulation({ operationTimeoutMs: 1000 });
    const begin = peer.begin;
    peer.begin = async () => {
      const result = await begin();
      now += ms;
      return result;
    };
    const report = await lab.enroll(target);
    if (ms < 1000) {
      assert.equal(report.outcome.status, 'confirmed');
      assert.equal(report.requiresReview, false);
    } else {
      assert.equal(report.interruption.step, 'start');
      assert.equal(report.outcome.reason, 'operation-timeout');
      assert.equal(calls.at(-1), 'begin');
    }
  }
});

test('a delayed state change after timeout cannot trigger cleanup or automatic retry', async () => {
  const { lab, peer, state, calls } = simulation({ operationTimeoutMs: 75 });
  const start = Promise.withResolvers();
  const late = Promise.withResolvers();
  peer.begin = async () => {
    calls.push('begin');
    start.resolve();
    await late.promise;
    state.occupiedSlots = [...state.occupiedSlots, target.slot];
    return 'accepted';
  };
  const caller = new AbortController();
  const pending = lab.enroll(target, caller.signal);
  await start.promise;
  caller.abort();
  const report = await pending;
  assert.equal(report.interruption.step, 'start');
  assert.deepEqual(state.occupiedSlots, []);
  late.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(state.occupiedSlots.includes(target.slot));
  assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
  assert.deepEqual(calls.slice(4), ['begin']);
  assert.equal(report.observedSlot, 'unobserved');
});

test('later observations can change without rewriting history or unblocking the coordinator', async () => {
  const { lab, peer, state, calls } = simulation();
  const request = { ...target };
  assert.equal(lab.reviewObservation(state), undefined);
  peer.nextEvent = async () => { throw new Error('lost result'); };
  const report = await lab.enroll(request);
  request.slot = 9;
  const before = [...calls];
  assert.equal(report.observedSlot, 'empty');
  const first = lab.reviewObservation(state);
  assert.deepEqual(first, { slot: 'empty', otherSlots: 'matches', pendingSave: false, mode: 'matches', eventMask: 'matches' });
  state.occupiedSlots = [...state.occupiedSlots, target.slot];
  state.mode = 'idle';
  state.eventMask++;
  assert.deepEqual(lab.reviewObservation(state), { slot: 'occupied', otherSlots: 'matches', pendingSave: false, mode: 'changed', eventMask: 'changed' });
  assert.equal(first.slot, 'empty');
  assert.equal(report.observedSlot, 'empty');
  assert.equal(report.outcome.status, 'unknown');
  assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
  assert.deepEqual(calls, before);
});

test('review does not attribute occupancy when either identity or the slot is ambiguous', async () => {
  const { lab, state } = simulation({ fail: ['nextEvent'] });
  await lab.enroll(target);
  for (const change of [
    { uid: 7 }, { userId: '7' }, { slot: 1 }, { directory: { complete: false, users: [target] } },
    { directory: { complete: true, users: [target, { uid: 7, userId: '99' }] } },
  ]) {
    assert.equal(lab.reviewObservation({ ...state, ...change }).slot, 'identity-mismatch');
  }
  assert.deepEqual(lab.reviewObservation({ ...state, slotsComplete: false, pendingSave: 'unknown', mode: 'unknown', eventMask: -1 }),
    { slot: 'unknown', otherSlots: 'unknown', pendingSave: 'unknown', mode: 'unknown', eventMask: 'unknown' });
});

test('a clean run or missing initial observation has no review baseline', async () => {
  const normal = simulation();
  await normal.lab.enroll(target);
  assert.equal(normal.lab.reviewObservation(normal.state), undefined);
  const missing = simulation({ operationTimeoutMs: 75 });
  missing.peer.inspect = () => new Promise(() => {});
  assert.equal((await missing.lab.enroll(target)).requiresReview, true);
  assert.equal(missing.lab.reviewObservation(missing.state), undefined);
});
