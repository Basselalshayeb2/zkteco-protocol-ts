import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simulatorStart } from '../lab-dist/enrollment-start.js';
import { simulation, target } from './simulation.js';

test('the simulator start preserves leading zeros and explicitly disables replacement', () => {
  const { state } = simulation();
  const data = simulatorStart(state, target);
  assert.deepEqual([...data], [48, 48, 48, 48, 48, 55, ...Array(18).fill(0), 2, 0]);
  for (const slot of [0, 9]) {
    const chosen = { ...target, slot };
    assert.equal(simulatorStart({ ...state, slot }, chosen)[24], slot);
  }
});

test('the simulator encoder needs independent evidence for the selected slot', () => {
  const { state } = simulation();
  for (const change of [
    { occupiedSlots: [2] }, { occupiedSlots: [1, 1] }, { slotsComplete: false },
    { pendingSave: true }, { pendingSave: 'unknown' }, { uid: 7 }, { slot: 1 },
    { directory: { complete: false, users: [target] } },
    { directory: { complete: true, users: [target, { uid: 7, userId: 'other' }] } },
  ]) assert.throws(() => simulatorStart({ ...state, ...change }, target), /Unverified/);
  for (const change of [{ userId: '007x' }, { userId: '1234567890' }, { slot: 10 }, { slot: 0.1 }]) {
    const chosen = { ...target, ...change };
    const inventory = { ...state, ...chosen, directory: { complete: true, users: [chosen] } };
    assert.throws(() => simulatorStart(inventory, chosen), /Unverified/);
  }
});
