import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EnrollmentLab } from '../lab-dist/enrollment.js';
import { simulation, target } from './simulation.js';

test('two coordinators for one peer cannot both pass preflight', async () => {
  const { lab, peer, calls } = simulation();
  const other = new EnrollmentLab(peer);
  const [first, second] = await Promise.all([lab.enroll(target), other.enroll(target)]);
  assert.equal(first.outcome.status, 'confirmed');
  assert.deepEqual(second.outcome, { status: 'not-started', reason: 'busy' });
  assert.equal(calls.filter(step => step === 'begin').length, 1);
});

test('a fresh coordinator cannot replay a lost start even if the slot still looks empty', async () => {
  const { lab, peer, calls, state } = simulation({ fail: ['begin'] });
  const existing = new EnrollmentLab(peer);
  const result = await lab.enroll(target);
  assert.equal(result.outcome.status, 'unknown');
  assert.equal(result.observedSlot, 'empty');
  const before = [...calls];
  for (const other of [existing, new EnrollmentLab(peer)]) {
    const blocked = await other.enroll(target);
    assert.deepEqual(blocked.outcome, { status: 'not-started', reason: 'review-required' });
    assert.equal(blocked.requiresReview, true);
    assert.equal(other.reviewObservation(state).slot, 'empty');
  }
  assert.deepEqual(calls, before);
});

test('a coordinator using the same peer waits out final inspection and sees its failure', async () => {
  const { peer, lab, calls } = simulation();
  const inspecting = Promise.withResolvers();
  const final = Promise.withResolvers();
  const restore = peer.restoreMask;
  peer.restoreMask = async mask => {
    await restore(mask);
    peer.inspect = async () => { inspecting.resolve(); return final.promise; };
  };
  const pending = lab.enroll(target);
  await inspecting.promise;
  const other = new EnrollmentLab(peer);
  const second = other.enroll(target);
  final.reject(new Error('lost final inspection'));
  const [report, concurrent] = await Promise.all([pending, second]);
  assert.equal(concurrent.outcome.reason, 'busy');
  assert.equal(report.outcome.status, 'confirmed');
  assert.equal(report.requiresReview, true);
  assert.equal((await other.enroll(target)).outcome.reason, 'review-required');
  assert.equal(calls.filter(step => step === 'begin').length, 1);
});

test('clean rejection releases the peer and independent peers never block one another', async () => {
  const a = simulation({ reject: true });
  const b = simulation();
  const [first, independent] = await Promise.all([a.lab.enroll(target), b.lab.enroll(target)]);
  assert.equal(first.outcome.status, 'rejected');
  assert.equal(independent.outcome.status, 'confirmed');
  const other = new EnrollmentLab(a.peer);
  assert.equal((await other.enroll(target)).outcome.status, 'rejected');
  assert.equal(a.calls.filter(step => step === 'begin').length, 2);
});
