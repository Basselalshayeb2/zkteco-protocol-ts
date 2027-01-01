// Opt-in tests against an isolated in-memory simulator. No device or endpoint arguments.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice } from 'zkteco-protocol-ts';
import { Attempt } from '../dist/session/attempt.js';
import { connectAttempt } from '../dist/session/control.js';
import { TcpChannel } from '../dist/session/tcp-channel.js';
import { planUser, unambiguousEnrollment } from '../lab-dist/identity.js';
import { EnrollmentLab } from '../lab-dist/enrollment.js';
import { simulatorStart } from '../lab-dist/enrollment-start.js';
import { frames, replay } from './enrollment-replay.mjs';
import { inspectSlots } from '../lab-dist/slots.js';
import { user72 } from '../test/fixtures/records.js';
import { setup, user } from './simulator-fixture.mjs';

const limits = { timeout: 10000 };
const rows = [{ ...user }, { uid: 7, userId: '7', name: 'Other' }];

function startData(flag, pin, slot) {
  const data = Buffer.alloc(26);
  data.write(pin);
  data[24] = slot;
  data[25] = flag;
  return data;
}

async function probe(t, {
  directory = rows, occupied = false, delayMs = 60000, capacity = 100,
  latencyMs = 0, startTimeoutMs = 5000, holdSave = false,
} = {}) {
  const calls = [];
  const users = directory.map(row => ({ ...row, role: 0, password: '', card: 0 }));
  const slots = new Set(occupied ? users.map(row => `${row.uid}:2`) : []);
  // Each test peer receives at most one start. Only the mock store observes a save.
  let pendingSave = false;
  const saving = Promise.withResolvers();
  const release = Promise.withResolvers();
  const saved = Promise.withResolvers();
  t.after(() => release.resolve());
  const { endpoint, engine } = await setup(t, { enrollDelayMs: delayMs, userCapacity: capacity }, {
    getUsers: async () => users,
    getUserByUserId: async id => users.find(row => row.userId === id),
    getUser: async uid => users.find(row => row.uid === uid),
    counts: async () => ({ users: users.length, templates: slots.size, attendance: 0 }),
    upsertUser: async row => {
      calls.push(['upsert', row.uid, row.userId]);
      users.push(row);
    },
    getTemplate: async (uid, finger) => {
      calls.push(['lookup', uid, finger]);
      return slots.has(`${uid}:${finger}`) ? { uid, finger } : undefined;
    },
    // The engine generates a synthetic value. The mock records only slot metadata.
    saveTemplate: async ({ uid, finger }) => {
      pendingSave = true;
      saving.resolve();
      if (holdSave) await release.promise;
      slots.add(`${uid}:${finger}`);
      calls.push(['save', uid, finger]);
      pendingSave = false;
      saved.resolve();
    },
  });
  assert.equal(endpoint.host, '127.0.0.1');
  assert.equal(endpoint.port, engine.tcpPort);
  const channel = new TcpChannel('127.0.0.1', engine.tcpPort);
  t.after(() => channel.destroy());
  const { sessionId } = await channel.exchange(connectAttempt(performance.now() + 5000), t.signal);
  if (latencyMs) engine.setFault({ latencyMs });
  let reply = 0;
  async function send(command, data, timeoutMs = 5000) {
    await channel.exchange(new Attempt(command, sessionId, ++reply, performance.now() + timeoutMs,
      packet => packet.data.length === 0 ? { status: 'complete' } : { status: 'failed', reason: 'bad-ack-length' },
      data, 'info'), t.signal);
  }
  function inventory(target) {
    const owner = users.find(row => row.uid === target.uid);
    assert.ok(owner);
    const occupiedSlots = [];
    for (let index = 0; index < 10; index++) {
      if (slots.has(`${owner.uid}:${index}`)) occupiedSlots.push(index);
    }
    return {
      uid: owner.uid, userId: owner.userId, slot: target.slot,
      directory: { complete: true, users: users.map(({ uid, userId }) => ({ uid, userId })) },
      slotsComplete: true, occupiedSlots, pendingSave,
    };
  }
  return {
    calls, saved: saved.promise, saving: saving.promise, release: release.resolve,
    // Local instrumentation only. Neither a device request nor a template lookup.
    inventory,
    inspectStorage: target => inspectSlots(inventory(target), target),
    register(mask) {
      const flags = Buffer.alloc(4);
      flags.writeUInt32LE(mask);
      return send(500, flags);
    },
    verify: () => send(60, Buffer.alloc(0)),
    safeStart(target) {
      const payload = simulatorStart(inventory(target), target);
      pendingSave = 'unknown';
      return send(61, payload, startTimeoutMs);
    },
    create: () => send(8, user72().subarray(4)),
    start: (flag, pin = user.userId, slot = 2) => {
      pendingSave = 'unknown';
      return send(61, startData(flag, pin, slot), startTimeoutMs);
    },
    cancel: () => send(62, Buffer.alloc(0)),
    disconnect: () => channel.destroy(),
    async cancelFromNewSession() {
      const other = new TcpChannel('127.0.0.1', engine.tcpPort);
      try {
        const deadline = performance.now() + 5000;
        const connected = await other.exchange(connectAttempt(deadline), t.signal);
        await other.exchange(new Attempt(62, connected.sessionId, 1, deadline,
          () => ({ status: 'complete' }), Buffer.alloc(0), 'info'), t.signal);
      } finally {
        await other.destroy();
      }
    },
    async readCapacity() {
      const client = new TcpDevice(endpoint);
      try {
        return await client.getDeviceCapacity();
      } finally {
        await client.close();
      }
    },
    read: async () => {
      const client = new TcpDevice(endpoint);
      try {
        return await client.getUsers({ layout: 'user72' });
      } finally {
        await client.close();
      }
    },
  };
}

test('a vacant synthetic identity can be read back separately after creation', limits, async t => {
  const peer = await probe(t, { directory: [] });
  const target = { uid: 0x1234, userId: '000007' };
  assert.equal(planUser({ complete: true, users: [] }, target), 'vacant');
  await peer.create();
  const users = await peer.read();
  assert.equal(planUser({ complete: true, users }, target), 'existing');
  assert.deepEqual(peer.calls, [['upsert', target.uid, target.userId]]);
});

test('zero flag refuses a simulated occupied slot without saving', limits, async t => {
  const peer = await probe(t, { occupied: true });
  await assert.rejects(peer.start(0), { code: 'device-rejected' });
  assert.deepEqual(peer.calls, [['lookup', 42, 2]]);
});

test('narrowing a PIN changes lookup even while the exact entry is present', limits, async t => {
  // All slots are marked occupied and both requests are refused before scheduling.
  for (const alternate of [{ uid: 15, userId: '7' }, { uid: 7, userId: '990' }]) {
    const directory = [user, { ...alternate, name: 'Other' }];
    const snapshot = { complete: true, users: directory };
    assert.equal(planUser(snapshot, user), 'existing');
    assert.equal(unambiguousEnrollment(snapshot, user), false);
    for (const [pin, uid] of [[user.userId, user.uid], [String(Number(user.userId)), alternate.uid]]) {
      const peer = await probe(t, { directory, occupied: true });
      await assert.rejects(peer.start(0, pin), { code: 'device-rejected' });
      assert.deepEqual(peer.calls, [['lookup', uid, 2]]);
    }
  }
});

test('a full simulated directory rejects a new UID without a partial update', limits, async t => {
  const peer = await probe(t, { directory: [rows[1]], capacity: 1 });
  await assert.rejects(peer.create(), { code: 'device-rejected' });
  assert.deepEqual(peer.calls, []);
  assert.deepEqual((await peer.read()).map(row => row.uid), [7]);
});

test('the pyzk-style flag permits scheduling over an occupied slot, then cancel', limits, async t => {
  const peer = await probe(t, { occupied: true });
  await peer.start(1);
  await peer.cancel();
  assert.deepEqual(peer.calls, [['lookup', 42, 2]]);
});

test('simulator UID fallback can resolve a missing external ID to someone else', limits, async t => {
  const directory = [rows[1]];
  assert.equal(planUser({ complete: true, users: directory }, user), 'vacant');
  const peer = await probe(t, { directory });
  // Intentionally exercise a rejected lab precondition on the isolated simulator.
  await peer.start(0);
  await peer.cancel();
  assert.deepEqual(peer.calls, [['lookup', 7, 2]]);
});

test('after disconnection the engine can still change synthetic slot metadata', limits, async t => {
  const peer = await probe(t, { delayMs: 200 });
  await peer.start(0);
  await peer.disconnect();
  assert.deepEqual(peer.calls, [['lookup', 42, 2]]);
  await peer.saved;
  assert.deepEqual(peer.calls, [['lookup', 42, 2], ['save', 42, 2]]);
});

test('cancellation before the scheduled save leaves no change during the observation window', limits, async t => {
  const peer = await probe(t, { delayMs: 300 });
  await peer.start(0);
  await peer.cancel();
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.deepEqual(peer.calls, [['lookup', 42, 2]]);
});

test('synthetic storage can change before a delayed start acknowledgement', limits, async t => {
  const peer = await probe(t, { delayMs: 20, latencyMs: 300 });
  const start = peer.start(0);
  assert.equal(await Promise.race([peer.saved.then(() => 'saved'), start.then(() => 'accepted')]), 'saved');
  await start;
  assert.deepEqual(peer.calls, [['lookup', 42, 2], ['save', 42, 2]]);
});

test('a timed-out start can still change synthetic storage after the channel closes', limits, async t => {
  const peer = await probe(t, { delayMs: 50, latencyMs: 800, startTimeoutMs: 350, holdSave: true });
  const timeout = assert.rejects(peer.start(0), { code: 'timeout' });
  await Promise.all([peer.saving, timeout]);
  await peer.disconnect();
  assert.deepEqual(peer.calls, [['lookup', 42, 2]]);
  peer.release();
  await peer.saved;
  assert.deepEqual(peer.calls, [['lookup', 42, 2], ['save', 42, 2]]);
});

test('a new session can acknowledge cancellation while the old timer still runs', limits, async t => {
  const peer = await probe(t, { delayMs: 1000 });
  await peer.start(0);
  await peer.disconnect();
  await peer.cancelFromNewSession();
  assert.deepEqual(peer.calls, [['lookup', 42, 2]]);
  await peer.saved;
  assert.deepEqual(peer.calls, [['lookup', 42, 2], ['save', 42, 2]]);
});

test('even same-session cancellation cannot undo an in-flight save', limits, async t => {
  const peer = await probe(t, { delayMs: 50, holdSave: true });
  await peer.start(0);
  await peer.saving;
  await peer.cancel();
  assert.deepEqual(peer.calls, [['lookup', 42, 2]]);
  peer.release();
  await peer.saved;
  assert.deepEqual(peer.calls, [['lookup', 42, 2], ['save', 42, 2]]);
});

test('capacity and directory reads cannot identify the user or slot that changed', limits, async t => {
  const other = { uid: 73, userId: '000171', name: 'Other' };
  const observations = [];
  for (const [owner, slot] of [[user, 2], [user, 3], [other, 2]]) {
    const peer = await probe(t, { directory: [user, other], delayMs: 20 });
    const before = await peer.readCapacity();
    const directory = await peer.read();
    await peer.start(0, owner.userId, slot);
    await peer.saved;
    const after = await peer.readCapacity();
    assert.equal(after.fingerprintTemplates.count, before.fingerprintTemplates.count + 1);
    assert.deepEqual(await peer.read(), directory);
    assert.deepEqual(peer.calls, [['lookup', owner.uid, slot], ['save', owner.uid, slot]]);
    const selected = peer.inspectStorage({ uid: user.uid, userId: user.userId, slot: 2 });
    assert.equal(selected.slot, owner.uid === user.uid && slot === 2 ? 'occupied' : 'empty');
    assert.equal(selected.otherSlots, owner.uid === user.uid && slot === 3 ? 1 << 3 : 0);
    assert.equal(selected.pendingSave, false);
    observations.push({ before, after, directory });
  }
  assert.deepEqual(observations[0], observations[1]);
  assert.deepEqual(observations[0], observations[2]);
});

test('the mock observes a pending save even after a cancellation acknowledgement', limits, async t => {
  const target = { uid: user.uid, userId: user.userId, slot: 2 };
  const peer = await probe(t, { directory: [user], delayMs: 20, holdSave: true });
  const before = peer.inspectStorage(target);
  assert.deepEqual(before, { slot: 'empty', otherSlots: 0, pendingSave: false });
  assert.deepEqual(peer.calls, []);
  await peer.start(0);
  await peer.saving;
  await peer.cancel();
  assert.deepEqual(peer.inspectStorage(target), { slot: 'empty', otherSlots: 0, pendingSave: true });
  peer.release();
  await peer.saved;
  assert.deepEqual(peer.inspectStorage(target), { slot: 'occupied', otherSlots: 0, pendingSave: false });
  assert.equal(peer.inspectStorage({ ...target, userId: '7' }).slot, 'identity-mismatch');
  assert.deepEqual(peer.calls, [['lookup', 42, 2], ['save', 42, 2]]);
});

test('a successful cancel and unchanged storage do not supply a pending-work observation', limits, async t => {
  const target = { uid: user.uid, userId: user.userId, slot: 2 };
  const peer = await probe(t, { directory: [user] });
  await peer.start(0);
  await peer.cancel();
  assert.deepEqual(peer.inspectStorage(target), { slot: 'empty', otherSlots: 0, pendingSave: 'unknown' });
  assert.deepEqual(peer.calls, [['lookup', 42, 2]]);
});

test('two simulator sessions can schedule the same empty slot before the first save settles', limits, async t => {
  const firstSaving = Promise.withResolvers();
  const releaseFirst = Promise.withResolvers();
  const firstSaved = Promise.withResolvers();
  const secondSaved = Promise.withResolvers();
  t.after(() => releaseFirst.resolve());

  // A separate store lets the second save finish while the first is still pending.
  // Never retain generated contents. Each callback records only the slot and order.
  const commits = [];
  const lookups = [];
  let started = 0;
  const { engine, endpoint } = await setup(t, { enrollDelayMs: 20 }, {
    getUserByUserId: async pin => pin === user.userId ? user : undefined,
    getTemplate: async (uid, finger) => {
      const match = commits.find(item => item.uid === uid && item.finger === finger);
      lookups.push(Boolean(match));
      return match;
    },
    counts: async () => ({ users: 1, templates: Number(commits.length > 0), attendance: 0 }),
    saveTemplate: async ({ uid, finger }) => {
      const order = ++started;
      if (order === 1) {
        firstSaving.resolve();
        await releaseFirst.promise;
      }
      commits.push({ order, uid, finger });
      if (order === 1) firstSaved.resolve();
      else secondSaved.resolve();
    },
  });
  assert.equal(endpoint.host, '127.0.0.1');
  assert.equal(endpoint.port, engine.tcpPort);
  async function connect() {
    const channel = new TcpChannel('127.0.0.1', engine.tcpPort);
    t.after(() => channel.destroy());
    const { sessionId } = await channel.exchange(connectAttempt(performance.now() + 5000), t.signal);
    let reply = 0;
    return () => channel.exchange(new Attempt(61, sessionId, ++reply, performance.now() + 5000,
      () => ({ status: 'complete' }), startData(0, user.userId, 2), 'info'), t.signal);
  }

  const first = await connect();
  const second = await connect();
  await first();
  await firstSaving.promise;
  await second();
  await secondSaved.promise;
  assert.deepEqual(commits, [{ order: 2, uid: user.uid, finger: 2 }]);
  releaseFirst.resolve();
  await firstSaved.promise;
  assert.deepEqual(commits, [{ order: 2, uid: user.uid, finger: 2 }, { order: 1, uid: user.uid, finger: 2 }]);
  // Once a save has committed the same zero flag must refuse the occupied slot.
  await assert.rejects(second(), { code: 'device-rejected' });
  assert.deepEqual(lookups, [false, false, true]);
  assert.equal(started, 2);
});

// The engine exposes storage through our mock, but has no enrollment result
// event. Only the explicitly selected replay cases supply a completion frame.
// Mode and mask observations are local bookkeeping, never device readback.
const selected = { uid: user.uid, userId: user.userId, slot: 2 };
async function coordinated(t, { frame, holdSave = false, occupied = false, directory = [user] } = {}) {
  const mock = await probe(t, { directory, delayMs: 20, holdSave, occupied });
  const commands = [];
  let mode = 'verifying';
  let eventMask = 0;
  async function register(mask) {
    await mock.register(mask);
    commands.push(['mask', mask]);
    eventMask = mask;
  }
  async function inspect(target) {
    const users = await mock.read();
    return { ...mock.inventory(target), mode, eventMask, directory: { complete: true, users } };
  }
  const lab = new EnrollmentLab({
    inspect, enrollmentMask: 8, observeEnrollment: register, restoreMask: register,
    async pauseVerification() {
      await mock.cancel();
      commands.push('pause');
      mode = 'idle';
    },
    async begin(target) {
      await mock.safeStart(target);
      commands.push('start');
      mode = 'busy';
      return 'accepted';
    },
    async nextEvent(signal) {
      if (!frame) {
        return new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      }
      await (holdSave ? mock.saving : mock.saved);
      return replay([frame]).next().value;
    },
    async cancelCapture() {
      await mock.cancel();
      commands.push('cancel');
      mode = 'idle';
    },
    async resumeVerification() {
      await mock.verify();
      commands.push('verify');
      mode = 'verifying';
    },
  }, 1000);
  return { lab, mock, commands, observe: () => inspect(selected) };
}

const sequence = [['mask', 8], 'pause', 'start', 'cancel', 'verify', ['mask', 0]];

test('a completed simulator save without a result expires and blocks another start', limits, async t => {
  const { lab, mock, commands } = await coordinated(t);
  const report = await lab.enroll(selected);
  assert.deepEqual(report.outcome, { status: 'unknown', reason: 'capture-timeout' });
  assert.equal(report.observedSlot, 'occupied');
  assert.equal(report.requiresReview, true);
  assert.equal((await lab.enroll(selected)).outcome.reason, 'review-required');
  assert.deepEqual(commands, sequence);
  assert.deepEqual(mock.calls, [['lookup', user.uid, 2], ['save', user.uid, 2]]);
});

test('only an explicitly injected matching result plus settled storage confirms in the lab', limits, async t => {
  const { lab, commands } = await coordinated(t, { frame: frames.success });
  const report = await lab.enroll(selected);
  assert.deepEqual(report.outcome, { status: 'confirmed' });
  assert.equal(report.requiresReview, false);
  assert.deepEqual(commands, sequence);
});

test('a replay for a different slot cannot claim an actual simulator save', limits, async t => {
  const { lab, commands } = await coordinated(t, { frame: frames['other-slot'] });
  const report = await lab.enroll(selected);
  assert.deepEqual(report.outcome, { status: 'unknown', reason: 'unmatched-completion' });
  assert.equal(report.observedSlot, 'occupied');
  assert.equal(report.requiresReview, true);
  assert.deepEqual(commands, sequence);
});

test('a replay before the save settles leaves review required even after cleanup and later readback', limits, async t => {
  const { lab, mock, observe, commands } = await coordinated(t, { frame: frames.success, holdSave: true });
  const report = await lab.enroll(selected);
  assert.deepEqual(report.outcome, { status: 'unknown', reason: 'unverified-slot' });
  assert.deepEqual(report.verificationFailures, ['pending-save']);
  assert.deepEqual(commands, sequence);
  mock.release();
  await mock.saved;
  const later = lab.reviewObservation(await observe());
  assert.equal(later.slot, 'occupied');
  assert.equal(later.pendingSave, false);
  assert.equal((await lab.enroll(selected)).outcome.reason, 'review-required');
});

test('coordinated preflight prevents occupied and ambiguous starts before registration', limits, async t => {
  for (const [options, reason] of [[{ occupied: true }, 'slot-unavailable'], [{ directory: rows }, 'identity-mismatch']]) {
    const { lab, commands, mock } = await coordinated(t, options);
    assert.deepEqual((await lab.enroll(selected)).outcome, { status: 'not-started', reason });
    assert.deepEqual(commands, []);
    assert.deepEqual(mock.calls, []);
  }
});

test('cancellation during an in-flight save cannot release the enrollment guard', limits, async t => {
  const { lab, mock, observe, commands } = await coordinated(t, { holdSave: true });
  const controller = new AbortController();
  const attempt = lab.enroll(selected, controller.signal);
  await mock.saving;
  controller.abort();
  const report = await attempt;
  assert.deepEqual(report.outcome, { status: 'unknown', reason: 'cancelled-after-dispatch' });
  assert.equal(report.observedSlot, 'empty');
  assert.deepEqual(report.verificationFailures, ['pending-save']);
  assert.deepEqual(commands, sequence);
  mock.release();
  await mock.saved;
  assert.equal(lab.reviewObservation(await observe()).slot, 'occupied');
  assert.equal((await lab.enroll(selected)).outcome.reason, 'review-required');
});
