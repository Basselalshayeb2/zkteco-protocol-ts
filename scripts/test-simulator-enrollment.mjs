// Opt-in tests against an isolated in-memory simulator. No device or endpoint arguments.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice } from 'zkteco-protocol-ts';
import { Attempt } from '../dist/session/attempt.js';
import { connectAttempt } from '../dist/session/control.js';
import { TcpChannel } from '../dist/session/tcp-channel.js';
import { planUser, unambiguousEnrollment } from '../lab-dist/identity.js';
import { user72 } from '../test/fixtures/records.js';
import { setup, user } from './simulator-fixture.mjs';

const limits = { timeout: 10000 };
const rows = [{ ...user }, { uid: 7, userId: '7', name: 'Other' }];

async function probe(t, { directory = rows, occupied = false, delayMs = 60000, capacity = 100 } = {}) {
  const calls = [];
  const users = directory.map(row => ({ ...row, role: 0, password: '', card: 0 }));
  const saved = Promise.withResolvers();
  const { endpoint, engine } = await setup(t, { enrollDelayMs: delayMs, userCapacity: capacity }, {
    getUsers: async () => users,
    getUserByUserId: async id => users.find(row => row.userId === id),
    getUser: async uid => users.find(row => row.uid === uid),
    counts: async () => ({ users: users.length, templates: occupied ? 1 : 0, attendance: 0 }),
    upsertUser: async row => {
      calls.push(['upsert', row.uid, row.userId]);
      users.push(row);
    },
    getTemplate: async (uid, finger) => {
      calls.push(['lookup', uid, finger]);
      return occupied ? { uid, finger } : undefined;
    },
    // The engine generates a synthetic value. The mock records only slot metadata.
    saveTemplate: async ({ uid, finger }) => {
      calls.push(['save', uid, finger]);
      saved.resolve();
    },
  });
  assert.equal(endpoint.host, '127.0.0.1');
  assert.equal(endpoint.port, engine.tcpPort);
  const channel = new TcpChannel('127.0.0.1', engine.tcpPort);
  t.after(() => channel.destroy());
  const deadline = performance.now() + 5000;
  const { sessionId } = await channel.exchange(connectAttempt(deadline), t.signal);
  let reply = 0;
  async function send(command, data) {
    await channel.exchange(new Attempt(command, sessionId, ++reply, deadline,
      () => ({ status: 'complete' }), data, 'info'), t.signal);
  }
  return {
    calls, saved: saved.promise,
    create: () => send(8, user72().subarray(4)),
    start: (flag, pin = user.userId) => {
      const data = Buffer.alloc(26);
      data.write(pin);
      data[24] = 2;
      data[25] = flag;
      return send(61, data);
    },
    cancel: () => send(62, Buffer.alloc(0)),
    disconnect: () => channel.destroy(),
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
