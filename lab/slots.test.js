import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectSlots } from '../lab-dist/slots.js';
import { simulation, target } from './simulation.js';

test('a count or an incomplete, duplicated or invalid inventory cannot declare a slot empty', async () => {
  for (const change of [
    { slotsComplete: false }, { slotsComplete: undefined }, { slotsComplete: 1 },
    { occupiedSlots: undefined, count: 0 }, { occupiedSlots: Buffer.of(0, 1) },
    ...[[0, 0], [10], [-1], [1.5], ['2'], [null], Array(2), [target.slot]].map(occupiedSlots => ({ occupiedSlots })),
  ]) {
    const { lab, calls } = simulation({ initial: change });
    const report = await lab.enroll(target);
    assert.equal(report.outcome.status, 'not-started');
    assert.deepEqual(calls, ['inspect']);
  }
});

test('missing, unknown or pending save state blocks setup even with an empty inventory', async () => {
  for (const pendingSave of [true, 'unknown', undefined, null, 0, 'false']) {
    const { lab, calls } = simulation({ initial: { pendingSave } });
    const report = await lab.enroll(target);
    assert.equal(report.outcome.status, 'not-started');
    assert.deepEqual(calls, ['inspect']);
  }
});

test('changing another slot or scheduling work during setup blocks dispatch', async () => {
  for (const change of [{ occupiedSlots: [0, 4] }, { pendingSave: true }, { pendingSave: 'unknown' }]) {
    const { lab, peer, state, calls } = simulation({ initial: { occupiedSlots: [0, 3] } });
    const pause = peer.pauseVerification;
    peer.pauseVerification = async () => { await pause(); Object.assign(state, change); };
    const report = await lab.enroll(target);
    assert.equal(report.outcome.reason, 'preflight-changed');
    assert.ok(!calls.includes('begin'));
    assert.equal(report.requiresReview, true);
    assert.deepEqual(calls.slice(-3), ['resume', 'mask', 'inspect']);
  }
});

test('a matching event and occupied target cannot hide another slot change or an unsettled save', async () => {
  for (const change of [
    { occupiedSlots: [2, 4] }, { occupiedSlots: [0, 2, 4] }, { occupiedSlots: [2] },
    { slotsComplete: false }, { pendingSave: true }, { pendingSave: 'unknown' },
  ]) {
    const { lab, peer, state } = simulation({ initial: { occupiedSlots: [0] } });
    const read = peer.nextEvent;
    peer.nextEvent = async signal => {
      const result = await read(signal);
      Object.assign(state, change);
      return result;
    };
    const report = await lab.enroll(target);
    assert.equal(report.outcome.status, 'unknown');
    assert.equal(report.requiresReview, true);
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
  }
});

test('a matching save tolerates reordering and preserves other occupied slots', async () => {
  const { lab, peer, state } = simulation({ initial: { occupiedSlots: [9, 0] } });
  const read = peer.nextEvent;
  peer.nextEvent = async signal => {
    const result = await read(signal);
    state.occupiedSlots.sort();
    return result;
  };
  const report = await lab.enroll(target);
  assert.equal(report.outcome.status, 'confirmed');
  assert.equal(report.requiresReview, false);
  assert.deepEqual(state.occupiedSlots, [0, 2, 9]);
});

test('a later change during restoration remains visible alongside the primary outcome', async () => {
  for (const [change, failure] of [
    [{ pendingSave: true }, 'pending-save'], [{ pendingSave: 'unknown' }, 'save-state-unknown'],
    [{ occupiedSlots: [2, 7] }, 'other-slots'],
  ]) {
    const { lab, peer, state } = simulation({ initial: { occupiedSlots: [9] } });
    const restore = peer.restoreMask;
    peer.restoreMask = async mask => { await restore(mask); Object.assign(state, change); };
    const report = await lab.enroll(target);
    assert.equal(report.outcome.status, 'confirmed');
    assert.deepEqual(report.verificationFailures, [failure]);
    assert.equal(report.requiresReview, true);
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
  }
});

test('all ten selections and 1,024 possible inventories distinguish the selected slot from the other nine', () => {
  const { state } = simulation();
  const indices = Array.from({ length: 10 }, (_, i) => i);
  for (let mask = 0; mask < 1024; mask++) {
    const occupiedSlots = indices.filter(index => Math.floor(mask / 2 ** index) % 2).reverse();
    for (const slot of indices) {
      const expected = occupiedSlots.includes(slot);
      const selection = { ...target, slot };
      const evidence = inspectSlots({ ...state, slot, occupiedSlots }, selection);
      assert.equal(evidence.slot, expected ? 'occupied' : 'empty');
      assert.equal(evidence.otherSlots, expected ? mask - 2 ** slot : mask);
      assert.equal(evidence.pendingSave, false);
    }
  }
});

test('mutable storage cannot rewrite the recorded other slots or authorize retry', async () => {
  const occupiedSlots = [0, 9];
  const { lab, peer, state } = simulation({ initial: { occupiedSlots } });
  peer.nextEvent = async () => {
    occupiedSlots.splice(0, 1, target.slot);
    return { kind: 'success', target };
  };
  const report = await lab.enroll(target);
  assert.equal(report.outcome.status, 'unknown');
  assert.deepEqual(report.verificationFailures, ['other-slots']);
  assert.equal(lab.reviewObservation(state).otherSlots, 'changed');
  occupiedSlots.push(0);
  assert.equal(lab.reviewObservation(state).otherSlots, 'matches');
  assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
});

test('later observations distinguish unresolved work from an occupied or empty slot', async () => {
  const { lab, peer, state, calls } = simulation();
  peer.nextEvent = async () => { throw new Error('lost result'); };
  const report = await lab.enroll(target);
  const before = [...calls];
  for (const pendingSave of [true, false, 'unknown']) {
    for (const occupiedSlots of [[], [target.slot]]) {
      const observation = lab.reviewObservation({ ...state, pendingSave, occupiedSlots });
      assert.equal(observation.pendingSave, pendingSave);
      assert.equal(observation.slot, occupiedSlots.length ? 'occupied' : 'empty');
    }
  }
  assert.equal(lab.reviewObservation({ ...state, directory: undefined }).slot, 'identity-mismatch');
  assert.equal(report.outcome.status, 'unknown');
  assert.equal(report.requiresReview, true);
  assert.deepEqual(calls, before);
});

for (const [label, change, finding] of [
  ['occupied selection', { occupiedSlots: [target.slot] }, 'slot'],
  ['incomplete inventory', { slotsComplete: false }, 'slot'],
  ['missing owner', { directory: { complete: true, users: [] } }, 'identity'],
]) {
  test(`final inspection flags ${label} even when setup prevented dispatch`, async () => {
    const { lab, peer, state, calls } = simulation();
    const pause = peer.pauseVerification;
    peer.pauseVerification = async () => { await pause(); Object.assign(state, change); };
    const report = await lab.enroll(target);
    assert.deepEqual(report.outcome, { status: 'not-started', reason: 'preflight-changed' });
    assert.deepEqual(report.verificationFailures, [finding]);
    assert.equal(report.requiresReview, true);
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
    assert.deepEqual(calls, ['inspect', 'observe', 'pause', 'inspect', 'resume', 'mask', 'inspect']);
  });
}

test('cancellation before dispatch still checks the empty slot after restoring settings', async () => {
  const { lab, peer, state, calls } = simulation();
  const controller = new AbortController();
  const pause = peer.pauseVerification;
  peer.pauseVerification = async () => { await pause(); controller.abort(); };
  const restore = peer.restoreMask;
  peer.restoreMask = async mask => { await restore(mask); state.occupiedSlots = [target.slot]; };
  const report = await lab.enroll(target, controller.signal);
  assert.deepEqual(report.outcome, { status: 'not-started', reason: 'cancelled' });
  assert.deepEqual(report.verificationFailures, ['slot']);
  assert.equal(report.requiresReview, true);
  assert.ok(!calls.includes('begin'));
});
