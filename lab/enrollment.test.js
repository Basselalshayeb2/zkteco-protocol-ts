import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { EnrollmentLab, voiceTrial } from '../lab-dist/enrollment.js';
import { simulation, target } from './simulation.js';

test('ambiguous start and unexpected completion cannot be interpreted as success', async () => {
  for (const stage of ['begin', 'nextEvent']) {
    const { lab, peer, calls } = simulation();
    peer[stage] = async () => ({ kind: 'progress', target });
    const result = await lab.enroll(target);
    assert.equal(result.outcome.status, 'unknown');
    assert.equal(result.requiresReview, true);
    assert.deepEqual(calls.slice(-4), ['cancel', 'resume', 'mask', 'inspect']);
    if (stage === 'begin') assert.ok(!calls.includes('nextEvent'));
  }
});

test('cancellation while waiting for completion cannot erase a possible slot change', async () => {
  const { lab, state, peer } = simulation();
  const controller = new AbortController();
  const read = peer.nextEvent;
  peer.nextEvent = async () => {
    const event = await read();
    controller.abort();
    return event;
  };
  const result = await lab.enroll(target, controller.signal);
  assert.equal(result.outcome.reason, 'cancelled-after-dispatch');
  assert.equal(result.requiresReview, true);
  assert.ok(state.occupiedSlots.includes(target.slot));
  assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
});

test('a matching completion is required and previous settings are restored in reverse order', async () => {
  const { lab, calls, state } = simulation();
  const result = await lab.enroll(target);
  assert.deepEqual(result, { outcome: { status: 'confirmed' }, cleanupFailures: [], verificationFailures: [], requiresReview: false });
  assert.deepEqual(calls, [
    'inspect', 'observe', 'pause', 'inspect', 'begin', 'nextEvent', 'inspect', 'cancel', 'resume', 'mask', 'inspect',
  ]);
  assert.ok(state.occupiedSlots.includes(target.slot));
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
  { occupiedSlots: [target.slot] }, { slotsComplete: false }, { userId: '7' }, { uid: 7 }, { mode: 'busy' }, { mode: 'unknown' },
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
  for (const stage of ['pauseVerification', 'nextEvent']) {
    const { lab, state, peer, calls } = simulation();
    const previous = peer[stage];
    peer[stage] = async () => {
      const result = await previous();
      state.directory.users.push({ uid: 7, userId: '700' });
      return result;
    };
    const result = await lab.enroll(target);
    const sent = stage === 'nextEvent';
    assert.equal(result.outcome.status, sent ? 'unknown' : 'not-started');
    assert.deepEqual(result.verificationFailures, ['identity']);
    assert.equal(result.requiresReview, true);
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
  peer.pauseVerification = async () => { await pause(); state.occupiedSlots = [...state.occupiedSlots, target.slot]; };
  const report = await lab.enroll(target);
  assert.equal(report.outcome.reason, 'preflight-changed');
  assert.ok(state.occupiedSlots.includes(target.slot));
  assert.equal(state.mode, 'verifying');
  assert.equal(state.eventMask, 17);
  assert.ok(!calls.includes('begin'));
});

test('a matching success report with no slot change requires review even on later calls', async () => {
  const { lab, peer, calls } = simulation();
  peer.nextEvent = async () => ({ kind: 'success', target });
  const report = await lab.enroll(target);
  assert.equal(report.outcome.reason, 'unverified-slot');
  assert.equal(report.requiresReview, true);
  const again = await lab.enroll(target);
  assert.equal(again.outcome.reason, 'review-required');
  assert.equal(again.requiresReview, true);
  assert.equal(calls.filter(item => item === 'begin').length, 1);
});

test('cancellation before dispatch restores state and never dispatches', async () => {
  const { lab, peer, calls } = simulation();
  const controller = new AbortController();
  const pause = peer.pauseVerification;
  peer.pauseVerification = async () => { await pause(); controller.abort(); };
  const { outcome } = await lab.enroll(target, controller.signal);
  assert.deepEqual(outcome, { status: 'not-started', reason: 'cancelled' });
  assert.deepEqual(calls, ['inspect', 'observe', 'pause', 'resume', 'mask', 'inspect']);
});

test('cancellation after dispatch does not imply rollback', async () => {
  const { lab, peer, calls } = simulation();
  const controller = new AbortController();
  const begin = peer.begin;
  peer.begin = async () => { const result = await begin(); controller.abort(); return result; };
  const report = await lab.enroll(target, controller.signal);
  assert.ok(!calls.includes('nextEvent'));
  assert.equal(report.outcome.status, 'unknown');
  assert.ok(report.requiresReview);
  assert.deepEqual(calls.slice(-4), ['cancel', 'resume', 'mask', 'inspect']);
});

for (const step of ['begin', 'nextEvent']) {
  test(`lost ${step} confirmation quarantines the simulation even after cleanup`, async () => {
    const { lab, calls, state } = simulation({ fail: [step] });
    assert.equal((await lab.enroll(target)).outcome.status, 'unknown');
    assert.equal(state.occupiedSlots.includes(target.slot), step === 'nextEvent');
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
  assert.ok(!calls.includes('nextEvent'));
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
    completion: { kind: 'failed', target, reason: 'capture-failed' }, fail: ['cancel', 'resume', 'mask'],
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
    const completion = failed ? { kind: 'failed', target, reason: 'capture-failed' } : { kind: 'success', target };
    const { lab, peer, state } = simulation({ completion });
    const restore = peer.restoreMask;
    peer.restoreMask = async mask => { await restore(mask); state.occupiedSlots = failed ? [target.slot] : []; };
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

const resultBytes = Buffer.from('0000341230303030303700000002', 'hex');

test('touch and score lead to a matching result, then independent slot and restoration checks', async () => {
  const { lab, peer, state, calls } = simulation();
  const events = [{ kind: 'touch' }, { kind: 'score', score: 100 }, { kind: 'result', data: resultBytes }];
  peer.nextEvent = async () => {
    const event = events.shift();
    calls.push(event.kind);
    if (event.kind === 'result') state.occupiedSlots = [...state.occupiedSlots, target.slot];
    return event;
  };
  const report = await lab.enroll(target);
  assert.equal(report.outcome.status, 'confirmed');
  assert.equal(report.requiresReview, false);
  assert.deepEqual(calls.slice(-9), ['begin', 'touch', 'score', 'result', 'inspect', 'cancel', 'resume', 'mask', 'inspect']);
});

test('a failure code without a target cannot certify a failed capture', async () => {
  const { lab, calls } = simulation({ completion: { kind: 'result', data: Buffer.from([0, 1]) } });
  const report = await lab.enroll(target);
  assert.deepEqual(report.outcome, { status: 'unknown', reason: 'uncorrelated-failure', code: 256 });
  assert.equal(report.requiresReview, true);
  assert.deepEqual(calls.slice(-4), ['cancel', 'resume', 'mask', 'inspect']);
  assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
});

test('a synthetic failure needs the same identity and slot as a synthetic success', async () => {
  for (const identity of [undefined, { ...target, uid: 7 }, { ...target, userId: '7' }, { ...target, slot: 1 }]) {
    const { lab } = simulation({ completion: { kind: 'failed', target: identity, reason: 'failed-elsewhere' } });
    const report = await lab.enroll(target);
    assert.deepEqual(report.outcome, { status: 'unknown', reason: 'unmatched-completion' });
    assert.equal(report.requiresReview, true);
  }
});

test('a matching raw result without independent occupancy cannot confirm enrollment', async () => {
  const { lab } = simulation({ completion: { kind: 'result', data: resultBytes } });
  const report = await lab.enroll(target);
  assert.deepEqual(report.outcome, { status: 'unknown', reason: 'unverified-slot' });
  assert.equal(report.requiresReview, true);
});

test('invalid deadlines and pre-cancelled attempts never reach a peer', async () => {
  const { lab, peer, calls } = simulation();
  for (const timeout of [0, -1, 0.1, NaN, Infinity, '5000', 2 ** 31]) {
    assert.throws(() => new EnrollmentLab(peer, timeout), RangeError);
  }
  await assert.rejects(lab.enroll(target, () => true), TypeError);
  const report = await lab.enroll(target, AbortSignal.abort());
  assert.deepEqual(report.outcome, { status: 'not-started', reason: 'cancelled' });
  assert.deepEqual(calls, []);
});

test('one deadline includes progress and declines even a matching result exactly at expiry', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const elapsed of [999, 1000, 1001]) {
    now = 0;
    const { lab, peer, state } = simulation({ timeoutMs: 1000 });
    let count = 0;
    peer.nextEvent = async () => {
      if (++count === 1) {
        now = 700;
        return { kind: 'touch' };
      }
      now = elapsed;
      state.occupiedSlots = [...state.occupiedSlots, target.slot];
      return { kind: 'result', data: resultBytes };
    };
    const report = await lab.enroll(target);
    assert.equal(count, 2);
    assert.deepEqual(report.outcome, elapsed < 1000
      ? { status: 'confirmed' } : { status: 'unknown', reason: 'capture-timeout' });
    assert.equal(report.requiresReview, elapsed >= 1000);
  }
});

for (const cancel of [true, false]) {
  test(`a silent reader is detached on ${cancel ? 'abort' : 'timeout'} before restoration`, async () => {
    const { lab, peer, calls, state } = simulation({ timeoutMs: cancel ? 30_000 : 50 });
    const waiting = Promise.withResolvers();
    const late = Promise.withResolvers();
    const controller = new AbortController();
    peer.nextEvent = async signal => {
      signal.addEventListener('abort', () => calls.push('detach'), { once: true });
      waiting.resolve();
      return late.promise;
    };
    const pending = lab.enroll(target, controller.signal);
    await waiting.promise;
    assert.equal((await lab.enroll(target)).outcome.reason, 'busy');
    if (cancel) controller.abort();
    const report = await pending;
    assert.deepEqual(report.outcome, {
      status: 'unknown', reason: cancel ? 'cancelled-after-dispatch' : 'capture-timeout',
    });
    assert.equal(report.requiresReview, true);
    assert.deepEqual(calls.slice(-5), ['detach', 'cancel', 'resume', 'mask', 'inspect']);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    assert.equal(state.mode, 'verifying');
    assert.equal(state.eventMask, 17);
    const before = [...calls];
    state.occupiedSlots = [...state.occupiedSlots, target.slot];
    late.resolve({ kind: 'result', data: resultBytes });
    await late.promise;
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
    assert.deepEqual(calls, before);
    assert.equal(report.outcome.status, 'unknown');
  });
}

test('even a flood of immediately resolved progress events has a fixed limit', async () => {
  for (const success of [true, false]) {
    const { lab, peer, calls, state } = simulation();
    const controller = new AbortController();
    let count = 0;
    peer.nextEvent = async () => {
      if (++count === 64 && success) {
        state.occupiedSlots = [...state.occupiedSlots, target.slot];
        return { kind: 'result', data: resultBytes };
      }
      if (count > 64) throw new Error('read past budget');
      return { kind: 'score', score: 100 };
    };
    const report = await lab.enroll(target, controller.signal);
    assert.equal(count, 64);
    assert.deepEqual(report.outcome, success ? { status: 'confirmed' } : { status: 'unknown', reason: 'event-limit' });
    assert.equal(report.requiresReview, !success);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    assert.equal(calls.filter(item => item === 'begin').length, 1);
  }
});

test('a malformed or mismatched result ends the attempt without scanning ahead for success', async () => {
  const wrongSlot = Buffer.from(resultBytes);
  wrongSlot[13]++;
  for (const data of [resultBytes.subarray(0, 13), wrongSlot]) {
    const { lab, peer } = simulation();
    let reads = 0;
    peer.nextEvent = async () => ({ kind: 'result', data: ++reads === 1 ? data : resultBytes });
    const report = await lab.enroll(target);
    assert.deepEqual(report.outcome, { status: 'unknown', reason: 'unmatched-completion' });
    assert.equal(report.requiresReview, true);
    assert.equal(reads, 1);
  }
});

test('voice acknowledgement does not prove a sound was played and timeouts never replay', async () => {
  assert.deepEqual(await voiceTrial(async () => true), { outcome: 'acknowledged', audible: 'unverified' });
  assert.equal((await voiceTrial(async () => false)).outcome, 'rejected');
  let calls = 0;
  const result = await voiceTrial(async () => { calls++; throw new Error('timeout'); });
  assert.equal(result.outcome, 'unknown');
  assert.equal(calls, 1);
});
