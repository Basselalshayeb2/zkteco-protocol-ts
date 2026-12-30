// Source checkout only. In-memory peers, synthetic metadata and no device adapter.
import assert from 'node:assert/strict';
import { simulation, target } from '../lab/simulation.js';

if (process.argv.length !== 2) throw new Error('This simulation accepts no arguments');

const completed = simulation({ initial: { occupiedSlots: [0, 9] } });
const events = [
  { kind: 'touch' },
  { kind: 'score', score: 100 },
  // F19-style report containing a size, a synthetic PIN and a finger index.
  { kind: 'result', data: Buffer.from('0000341230303030303700000002', 'hex') },
];
completed.peer.nextEvent = async () => {
  const event = events.shift();
  console.log('Simulated event', event.kind);
  if (event.kind === 'result') completed.state.occupiedSlots = [0, target.slot, 9];
  return event;
};
const success = await completed.lab.enroll(target);
assert.equal(success.outcome.status, 'confirmed');
assert.equal(success.requiresReview, false);
console.log('After matching result, slot readback and restoration', success.outcome.status);

const interrupted = simulation();
interrupted.peer.nextEvent = async () => {
  interrupted.state.pendingSave = true;
  throw new Error('Simulated missing reply');
};
const report = await interrupted.lab.enroll(target);
assert.equal(report.outcome.status, 'unknown');
assert.equal(report.observedSlot, 'empty');
assert.deepEqual(report.verificationFailures, ['pending-save']);
console.log('After a lost reply', report.outcome.status, 'with an empty slot and a pending save');

// Model an independent observation after delayed storage. No new command is sent.
const later = interrupted.lab.reviewObservation({ ...interrupted.state, occupiedSlots: [target.slot], pendingSave: false });
assert.equal(later.slot, 'occupied');
console.log('Later observation', later);
const retry = await interrupted.lab.enroll(target);
assert.equal(retry.outcome.reason, 'review-required');
assert.equal(interrupted.calls.filter(call => call === 'begin').length, 1);
console.log('Second attempt blocked', retry.outcome.reason);
