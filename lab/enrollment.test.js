import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EnrollmentLab, voiceTrial } from '../lab-dist/enrollment.js';

const target = { uid: 42, userId: '000007', slot: 2 };

function simulation({ initial, fail = [], completion, reject = false } = {}) {
  const state = {
    ...target, directory: { complete: true, users: [target] },
    occupied: false, mode: 'verifying', eventMask: 17,
    ...initial,
  };
  const calls = [];
  function record(name) {
    calls.push(name);
    if (fail.includes(name)) throw new Error('injected failure');
  }
  const peer = {
    async inspect() { record('inspect'); return { ...state }; },
    enrollmentMask: 8,
    async observeEnrollment(mask) { state.eventMask = mask; record('observe'); },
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
  return { lab: new EnrollmentLab(peer), peer, state, calls };
}

test('ambiguous start and unexpected completion cannot be interpreted as success', async () => {
  for (const stage of ['begin', 'completion']) {
    const { lab, peer, calls } = simulation();
    peer[stage] = async () => ({ kind: 'progress', target });
    const result = await lab.enroll(target);
    assert.equal(result.outcome.status, 'unknown');
    assert.equal(result.requiresReview, true);
    assert.deepEqual(calls.slice(-4), ['cancel', 'resume', 'mask', 'inspect']);
    if (stage === 'begin') assert.ok(!calls.includes('completion'));
  }
});

test('cancellation while waiting for completion cannot erase a possible slot change', async () => {
  const { lab, state } = simulation();
  const result = await lab.enroll(target, () => state.occupied);
  assert.equal(result.outcome.reason, 'cancelled-after-dispatch');
  assert.equal(result.requiresReview, true);
  assert.equal(state.occupied, true);
  assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
});

test('a matching completion is required and previous settings are restored in reverse order', async () => {
  const { lab, calls, state } = simulation();
  const result = await lab.enroll(target);
  assert.deepEqual(result, { outcome: { status: 'confirmed' }, cleanupFailures: [], verificationFailures: [], requiresReview: false });
  assert.deepEqual(calls, [
    'inspect', 'observe', 'pause', 'inspect', 'begin', 'completion', 'inspect', 'cancel', 'resume', 'mask', 'inspect',
  ]);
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
  { eventMask: -1 }, { slot: 1 }, { directory: { complete: false, users: [target] } },
  { directory: { complete: true, users: [target, { uid: 7, userId: target.userId }] } },
]) {
  test(`refuses an unsafe preflight ${JSON.stringify(initial)}`, async () => {
    const { lab, calls, state } = simulation({ initial });
    const before = { ...state };
    assert.equal((await lab.enroll(target)).outcome.status, 'not-started');
    assert.deepEqual(calls, ['inspect']);
    assert.deepEqual(state, before);
  });
}

test('a second possible owner of a narrowed PIN blocks setup even with an exact pair', async () => {
  for (const other of [{ uid: 15, userId: '7' }, { uid: 15, userId: '007' }, { uid: 7, userId: '990' }]) {
    const { lab, calls } = simulation({ initial: { directory: { complete: true, users: [target, other] } } });
    assert.equal((await lab.enroll(target)).outcome.status, 'not-started');
    assert.deepEqual(calls, ['inspect']);
  }
});

test('a conflicting identity appearing during setup or completion is independently checked', async () => {
  for (const stage of ['pauseVerification', 'completion']) {
    const { lab, state, peer, calls } = simulation();
    const previous = peer[stage];
    peer[stage] = async () => {
      const result = await previous();
      state.directory.users.push({ uid: 7, userId: '700' });
      return result;
    };
    const result = await lab.enroll(target);
    const sent = stage === 'completion';
    assert.equal(result.outcome.status, sent ? 'unknown' : 'not-started');
    assert.equal(result.requiresReview, sent);
    assert.equal(calls.includes('begin'), sent);
    assert.deepEqual(calls.slice(-3), ['resume', 'mask', 'inspect']);
  }
});

test('the simulated terminal cannot run overlapping captures', async () => {
  const { lab, calls } = simulation();
  const first = lab.enroll(target);
  assert.equal((await lab.enroll(target)).outcome.reason, 'busy');
  await first;
  assert.equal(calls.filter(item => item === 'begin').length, 1);
});

test('a concurrent slot change during setup prevents dispatch and restores settings', async () => {
  const { lab, peer, state, calls } = simulation();
  const pause = peer.pauseVerification;
  peer.pauseVerification = async () => { await pause(); state.occupied = true; };
  const report = await lab.enroll(target);
  assert.equal(report.outcome.reason, 'preflight-changed');
  assert.equal(state.occupied, true);
  assert.equal(state.mode, 'verifying');
  assert.equal(state.eventMask, 17);
  assert.ok(!calls.includes('begin'));
});

test('a matching success report with no slot change requires review even on later calls', async () => {
  const { lab, peer, calls } = simulation();
  peer.completion = async () => ({ kind: 'success', target });
  const report = await lab.enroll(target);
  assert.equal(report.outcome.reason, 'unverified-slot');
  assert.equal(report.requiresReview, true);
  const again = await lab.enroll(target);
  assert.equal(again.outcome.reason, 'review-required');
  assert.equal(again.requiresReview, true);
  assert.equal(calls.filter(item => item === 'begin').length, 1);
});

test('cancellation before dispatch restores state and never dispatches', async () => {
  const { lab, state, calls } = simulation();
  const { outcome } = await lab.enroll(target, () => state.mode === 'idle');
  assert.deepEqual(outcome, { status: 'not-started', reason: 'cancelled' });
  assert.deepEqual(calls, ['inspect', 'observe', 'pause', 'resume', 'mask', 'inspect']);
});

test('cancellation after dispatch does not imply rollback', async () => {
  const { lab, state, calls } = simulation();
  const report = await lab.enroll(target, () => state.mode === 'capture');
  assert.equal(report.outcome.status, 'unknown');
  assert.ok(report.requiresReview);
  assert.deepEqual(calls.slice(-4), ['cancel', 'resume', 'mask', 'inspect']);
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
  assert.deepEqual(calls.slice(-3), ['resume', 'mask', 'inspect']);
});

test('rejects invalid targets before contacting even a simulated peer', async () => {
  const { lab, calls } = simulation();
  for (const change of [{ uid: 0 }, { userId: ' ' }, { userId: '7x' }, { userId: '0123456789' }, { slot: 10 }]) {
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
    verificationFailures: ['mode', 'event-mask'],
    requiresReview: true,
  });
});

test('setup acknowledgement loss compensates even if the state already changed', async () => {
  const { lab, calls, state } = simulation({ fail: ['pause'] });
  const result = await lab.enroll(target);
  assert.equal(result.outcome.status, 'not-started');
  assert.deepEqual(calls, ['inspect', 'observe', 'pause', 'resume', 'mask', 'inspect']);
  assert.equal(state.mode, 'verifying');
});

test('successful capture and failed cleanup do not justify another capture', async () => {
  const { lab } = simulation({ fail: ['resume'] });
  const report = await lab.enroll(target);
  assert.equal(report.outcome.status, 'confirmed');
  assert.deepEqual(report.cleanupFailures, ['restore-verification']);
  assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
});

test('an acknowledged subscription that did not install the requested mask cannot start a capture', async () => {
  const { lab, peer, calls } = simulation();
  peer.observeEnrollment = async () => {};
  const result = await lab.enroll(target);
  assert.deepEqual(result.outcome, { status: 'not-started', reason: 'preflight-changed' });
  assert.equal(result.requiresReview, false);
  assert.ok(!calls.includes('begin'));
});

test('the original unsigned mask survives adding the lab observation bit', async () => {
  for (const original of [0, 0x80000001, 0xffffffff]) {
    const { lab, peer, state } = simulation({ initial: { eventMask: original } });
    const requested = [];
    const subscribe = peer.observeEnrollment;
    peer.observeEnrollment = async mask => {
      requested.push(mask);
      await subscribe(mask);
    };
    assert.equal((await lab.enroll(target)).requiresReview, false);
    assert.deepEqual(requested, [(original | 8) >>> 0]);
    assert.equal(state.eventMask, original);
  }
});

test('successful cleanup calls can silently leave a changed terminal', async () => {
  const { lab, peer, calls } = simulation();
  peer.resumeVerification = async () => {};
  peer.restoreMask = async () => {};
  const report = await lab.enroll(target);
  assert.deepEqual(report.cleanupFailures, []);
  assert.deepEqual(report.verificationFailures, ['mode', 'event-mask']);
  assert.equal(report.outcome.status, 'confirmed');
  assert.equal(report.requiresReview, true);
  assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
  assert.equal(calls.filter(item => item === 'begin').length, 1);
});

test('a late slot change contradicts either a failure or a success', async () => {
  for (const failed of [false, true]) {
    const completion = failed ? { kind: 'failed', reason: 'capture-failed' } : { kind: 'success', target };
    const { lab, peer, state } = simulation({ completion });
    const restore = peer.restoreMask;
    peer.restoreMask = async mask => { await restore(mask); state.occupied = failed; };
    const report = await lab.enroll(target);
    assert.equal(report.outcome.status, failed ? 'failed' : 'confirmed');
    assert.deepEqual(report.verificationFailures, ['slot']);
    assert.equal(report.requiresReview, true);
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
  }
});

test('a missing final inspection or changed identity cannot clear a review requirement', async () => {
  for (const fault of ['unobserved', 'identity']) {
    const { lab, peer, state } = simulation();
    const restore = peer.restoreMask;
    peer.restoreMask = async mask => {
      await restore(mask);
      if (fault === 'unobserved') peer.inspect = async () => { throw new Error('disconnected'); };
      else state.uid++;
    };
    const report = await lab.enroll(target);
    assert.deepEqual(report.verificationFailures, [fault]);
    assert.equal(report.requiresReview, true);
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
  }
});

test('a second request stays busy until final verification settles', async () => {
  const { lab, peer } = simulation();
  const waiting = Promise.withResolvers();
  const release = Promise.withResolvers();
  const restore = peer.restoreMask;
  const inspect = peer.inspect;
  peer.restoreMask = async mask => {
    await restore(mask);
    peer.inspect = async () => {
      waiting.resolve();
      await release.promise;
      return inspect();
    };
  };
  const pending = lab.enroll(target);
  await waiting.promise;
  assert.equal((await lab.enroll(target)).outcome.reason, 'busy');
  release.resolve();
  assert.equal((await pending).requiresReview, false);
});

test('voice acknowledgement does not prove a sound was played and timeouts never replay', async () => {
  assert.deepEqual(await voiceTrial(async () => true), { outcome: 'acknowledged', audible: 'unverified' });
  assert.equal((await voiceTrial(async () => false)).outcome, 'rejected');
  let calls = 0;
  const result = await voiceTrial(async () => { calls++; throw new Error('timeout'); });
  assert.equal(result.outcome, 'unknown');
  assert.equal(calls, 1);
});
