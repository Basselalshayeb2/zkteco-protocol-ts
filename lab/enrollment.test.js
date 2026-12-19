import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EnrollmentLab, voiceTrial } from '../lab-dist/enrollment.js';

const target = { uid: 42, userId: '000007', slot: 2 };

function simulation({ initial, fail = [], completion, reject = false } = {}) {
  const state = {
    uid: 42, userId: '000007', occupied: false, mode: 'verifying', eventMask: 17,
    ...initial,
  };
  const calls = [];
  function record(name) {
    calls.push(name);
    if (fail.includes(name)) throw new Error('injected failure');
  }
  const peer = {
    async inspect() { record('inspect'); return { ...state }; },
    async observeEnrollment() { state.eventMask |= 8; record('observe'); },
    async pauseVerification() { state.mode = 'idle'; record('pause'); },
    async begin() {
      if (!reject) state.mode = 'capture';
      record('begin');
      return reject ? 'rejected' : 'accepted';
    },
    async completion() {
      const event = completion ?? { kind: 'success', target };
      if (event.kind === 'success') state.occupied = true;
      record('completion');
      return event;
    },
    async cancelCapture() { record('cancel'); state.mode = 'idle'; },
    async resumeVerification() { record('resume'); state.mode = 'verifying'; },
    async restoreMask(mask) { record('mask'); state.eventMask = mask; },
  };
  return { lab: new EnrollmentLab(peer), state, calls };
}

test('a matching completion is required and previous settings are restored in reverse order', async () => {
  const { lab, calls, state } = simulation();
  const result = await lab.enroll(target);
  assert.deepEqual(result, { outcome: { status: 'confirmed' }, cleanupFailures: [], requiresReview: false });
  assert.deepEqual(calls, ['inspect', 'observe', 'pause', 'begin', 'completion', 'cancel', 'resume', 'mask']);
  assert.equal(state.occupied, true);
  assert.equal(state.mode, 'verifying');
  assert.equal(state.eventMask, 17);
});

test('an initially idle terminal remains idle and its subscription mask survives', async () => {
  const { lab, state, calls } = simulation({ initial: { mode: 'idle', eventMask: 33 } });
  await lab.enroll(target);
  assert.equal(state.mode, 'idle');
  assert.equal(state.eventMask, 33);
  assert.ok(!calls.includes('pause') && !calls.includes('resume'));
});

for (const initial of [
  { occupied: true }, { occupied: 'unknown' }, { userId: '7' }, { uid: 7 }, { mode: 'busy' }, { mode: 'unknown' },
  { eventMask: -1 },
]) {
  test(`refuses an unsafe preflight ${JSON.stringify(initial)}`, async () => {
    const { lab, calls, state } = simulation({ initial });
    const before = { ...state };
    assert.equal((await lab.enroll(target)).outcome.status, 'not-started');
    assert.deepEqual(calls, ['inspect']);
    assert.deepEqual(state, before);
  });
}

test('the simulated terminal cannot run overlapping captures', async () => {
  const { lab, calls } = simulation();
  const first = lab.enroll(target);
  assert.equal((await lab.enroll(target)).outcome.reason, 'busy');
  await first;
  assert.equal(calls.filter(item => item === 'begin').length, 1);
});

test('cancellation before dispatch restores state and never dispatches', async () => {
  const { lab, state, calls } = simulation();
  const { outcome } = await lab.enroll(target, () => state.mode === 'idle');
  assert.deepEqual(outcome, { status: 'not-started', reason: 'cancelled' });
  assert.deepEqual(calls, ['inspect', 'observe', 'pause', 'resume', 'mask']);
});

test('cancellation after dispatch does not imply rollback', async () => {
  const { lab, state, calls } = simulation();
  const report = await lab.enroll(target, () => state.mode === 'capture');
  assert.equal(report.outcome.status, 'unknown');
  assert.ok(report.requiresReview);
  assert.deepEqual(calls.slice(-3), ['cancel', 'resume', 'mask']);
});

for (const step of ['begin', 'completion']) {
  test(`lost ${step} confirmation quarantines the simulation even after cleanup`, async () => {
    const { lab, calls, state } = simulation({ fail: [step] });
    assert.equal((await lab.enroll(target)).outcome.status, 'unknown');
    assert.equal(state.occupied, step === 'completion');
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
    assert.equal(calls.filter(item => item === 'begin').length, 1);
  });
}

test('a completion event for a different slot cannot confirm this request', async () => {
  const { lab } = simulation({ completion: { kind: 'success', target: { ...target, slot: 3 } } });
  assert.deepEqual((await lab.enroll(target)).outcome, { status: 'unknown', reason: 'unmatched-completion' });
});

test('a rejected start never waits for a completion', async () => {
  const { lab, calls } = simulation({ reject: true });
  assert.equal((await lab.enroll(target)).outcome.status, 'rejected');
  assert.ok(!calls.includes('completion'));
  assert.ok(!calls.includes('cancel'));
  assert.deepEqual(calls.slice(-2), ['resume', 'mask']);
});

test('rejects invalid targets before contacting even a simulated peer', async () => {
  const { lab, calls } = simulation();
  for (const change of [{ uid: 0 }, { userId: ' ' }, { slot: 10 }]) {
    assert.equal((await lab.enroll({ ...target, ...change })).outcome.reason, 'invalid-target');
  }
  assert.deepEqual(calls, []);
});

test('failed capture and each restoration error remain visible together', async () => {
  const { lab } = simulation({
    completion: { kind: 'failed', reason: 'capture-failed' }, fail: ['cancel', 'resume', 'mask'],
  });
  assert.deepEqual(await lab.enroll(target), {
    outcome: { status: 'failed', reason: 'capture-failed' },
    cleanupFailures: ['cancel-capture', 'restore-verification', 'restore-mask'],
    requiresReview: true,
  });
});

test('setup acknowledgement loss compensates even if the state already changed', async () => {
  const { lab, calls, state } = simulation({ fail: ['pause'] });
  const result = await lab.enroll(target);
  assert.equal(result.outcome.status, 'not-started');
  assert.deepEqual(calls, ['inspect', 'observe', 'pause', 'resume', 'mask']);
  assert.equal(state.mode, 'verifying');
});

test('successful capture and failed cleanup do not justify another capture', async () => {
  const { lab } = simulation({ fail: ['resume'] });
  const report = await lab.enroll(target);
  assert.equal(report.outcome.status, 'confirmed');
  assert.deepEqual(report.cleanupFailures, ['restore-verification']);
  assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
});

test('voice acknowledgement does not prove a sound was played and timeouts never replay', async () => {
  assert.deepEqual(await voiceTrial(async () => true), { outcome: 'acknowledged', audible: 'unverified' });
  assert.equal((await voiceTrial(async () => false)).outcome, 'rejected');
  let calls = 0;
  const result = await voiceTrial(async () => { calls++; throw new Error('timeout'); });
  assert.equal(result.outcome, 'unknown');
  assert.equal(calls, 1);
});
