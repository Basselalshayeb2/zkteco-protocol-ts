// In-memory only. One fresh disposable peer per attempt and no endpoint or template input.
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { EnrollmentLab } from '../lab-dist/enrollment.js';
import { simulation, target } from '../lab/simulation.js';

const seconds = Number(process.argv[2] ?? 10);
if (process.argv.length > 3 || !Number.isInteger(seconds) || seconds < 1 || seconds > 86400) {
  throw new RangeError('Expected seconds (1–86400)');
}

const started = performance.now();
const result = Buffer.from('0000341230303030303700000002', 'hex');
const setupChanges = ['slot-during-setup', 'missing-owner', 'partial-inventory', 'abort-during-setup'];
const scenarios = ['match', 'raw-error', 'lost-result', 'abort', 'silent', 'rejected', 'flood', 'stalled-start',
  'lost-restore', 'late-change', 'pending-save', 'other-slots', ...setupChanges];
const counts = Object.fromEntries(scenarios.map(key => [key, 0]));
const shared = new AbortController().signal;
let attempts = 0;
let reviews = 0;
let reads = 0;
let detachments = 0;

function sample(stage) {
  global.gc?.();
  console.log(JSON.stringify({
    stage, node: process.version, seconds: Math.round((performance.now() - started) / 1000),
    attempts, reviews, reads, detachments, heap: process.memoryUsage().heapUsed, counts,
  }));
}

async function attempt(scenario) {
  const controller = new AbortController();
  const abortSetup = scenario === 'abort-during-setup';
  const signal = scenario === 'abort' || abortSetup ? controller.signal : shared;
  const { lab, state, peer, calls } = simulation({
    initial: { occupiedSlots: [0, 9] },
    reject: scenario === 'rejected',
    fail: scenario === 'lost-restore' ? ['mask'] : [],
    timeoutMs: scenario === 'silent' ? 100 : 5000,
    operationTimeoutMs: scenario === 'stalled-start' ? 250 : 5000,
  });
  const late = Promise.withResolvers();
  let events = 0;
  let detached = 0;
  const stopsEarly = setupChanges.includes(scenario);
  if (stopsEarly) {
    const pause = peer.pauseVerification;
    peer.pauseVerification = async () => {
      await pause();
      if (abortSetup) controller.abort();
      else if (scenario === 'missing-owner') state.directory = { complete: true, users: [] };
      else if (scenario === 'partial-inventory') state.slotsComplete = false;
      else state.occupiedSlots.push(target.slot);
    };
  }
  if (scenario === 'stalled-start') {
    peer.begin = async () => {
      calls.push('begin');
      await late.promise;
      state.occupiedSlots = [...state.occupiedSlots, target.slot];
      return 'accepted';
    };
  }
  if (scenario === 'late-change' || abortSetup) {
    const restore = peer.restoreMask;
    peer.restoreMask = async mask => {
      await restore(mask);
      state.occupiedSlots = abortSetup ? [0, 9, target.slot] : [0, 9];
    };
  }
  peer.nextEvent = async reader => {
    if (++events === 1) reader.addEventListener('abort', () => { detached++; }, { once: true });
    if (events > 64) throw new Error('Exceeded capture budget');
    if (scenario === 'flood' || events <= counts[scenario] % 64) return { kind: 'touch' };
    if (scenario === 'raw-error') return { kind: 'result', data: Buffer.from([5, 0]) };
    if (scenario === 'abort' || scenario === 'silent') {
      if (scenario === 'abort') queueMicrotask(() => controller.abort());
      return late.promise;
    }
    state.occupiedSlots = [...state.occupiedSlots, target.slot];
    if (scenario === 'pending-save') state.pendingSave = true;
    if (scenario === 'other-slots') state.occupiedSlots = [0, 8, target.slot];
    if (scenario === 'lost-result') throw new Error('Lost result');
    return { kind: 'result', data: result };
  };
  const pending = lab.enroll(target, signal);
  const concurrent = await new EnrollmentLab(peer).enroll(target);
  assert.equal(concurrent.outcome.reason, 'busy');
  const report = await pending;
  const before = [...calls];
  if (scenario === 'silent') late.reject(new Error('Late rejection'));
  else late.resolve({ kind: 'result', data: result });
  await new Promise(resolve => setImmediate(resolve));
  const review = scenario !== 'match' && scenario !== 'rejected';
  assert.equal(report.requiresReview, review);
  if (review) {
    assert.equal((await lab.enroll(target)).outcome.reason, 'review-required');
    assert.equal((await new EnrollmentLab(peer).enroll(target)).outcome.reason, 'review-required');
  }
  assert.deepEqual(calls, before);
  assert.equal(calls.filter(step => step === 'begin').length, stopsEarly ? 0 : 1);
  if (stopsEarly) {
    assert.equal(events, 0);
    assert.deepEqual(report.outcome, { status: 'not-started', reason: abortSetup ? 'cancelled' : 'preflight-changed' });
    assert.deepEqual(report.verificationFailures, [scenario === 'missing-owner' ? 'identity' : 'slot']);
  }
  assert.equal(detached, events ? 1 : 0);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  switch (scenario) {
    case 'match': assert.equal(report.outcome.status, 'confirmed'); break;
    case 'rejected': assert.equal(report.outcome.status, 'rejected'); break;
    case 'raw-error': assert.equal(report.outcome.reason, 'uncorrelated-failure'); break;
    case 'lost-result': assert.equal(report.observedSlot, 'occupied'); break;
    case 'abort': assert.equal(report.outcome.reason, 'cancelled-after-dispatch'); break;
    case 'silent': assert.equal(report.outcome.reason, 'capture-timeout'); break;
    case 'flood': assert.equal(report.outcome.reason, 'event-limit'); break;
    case 'stalled-start':
      assert.equal(report.interruption.step, 'start');
      assert.equal(calls.at(-1), 'begin');
      assert.ok(state.occupiedSlots.includes(target.slot));
      break;
    case 'lost-restore': assert.deepEqual(report.cleanupFailures, ['restore-mask']); break;
    case 'late-change': assert.deepEqual(report.verificationFailures, ['slot']); break;
    case 'pending-save':
    case 'other-slots':
      assert.equal(report.outcome.status, 'unknown');
      assert.deepEqual(report.verificationFailures, [scenario]);
      break;
  }
  if (scenario !== 'stalled-start') {
    assert.equal(state.mode, 'verifying');
    assert.equal(state.eventMask, scenario === 'lost-restore' ? 25 : 17);
  }
  attempts++;
  counts[scenario]++;
  reads += events;
  detachments += detached;
  if (review) reviews++;
}

sample('start');
let nextSample = started + 60000;
do {
  for (const scenario of scenarios) {
    await attempt(scenario);
    await delay(50);
  }
  if (performance.now() >= nextSample) {
    sample('progress');
    nextSample = performance.now() + 60000;
  }
} while (performance.now() - started < seconds * 1000);
sample('complete');
