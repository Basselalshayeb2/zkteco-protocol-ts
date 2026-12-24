// Opt-in comparison. The only possible endpoint is the newly started loopback engine.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice } from 'zkteco-protocol-ts';
import { setup } from './simulator-fixture.mjs';

const user = { uid: 4660, userId: '000007', name: 'Demo' };
const input = { ...user, layout: 'user72' };
const existing = { uid: 3, userId: '999', name: 'Other' };
const limits = { timeout: 10000 };

async function start(t, initial = [], config = {}) {
  const users = new Map(initial.map(row => [row.uid, { ...row, password: '', card: 0, role: 0 }]));
  let writes = 0;
  let client;
  t.after(() => client?.close());
  const { engine, endpoint, unhandled } = await setup(t, config, {
    counts: async () => ({ users: users.size, templates: 0, attendance: 0 }),
    getUser: async uid => users.get(uid),
    getUsers: async () => [...users.values()],
    upsertUser: async row => {
      writes++;
      users.set(row.uid, row);
    },
  });
  assert.equal(endpoint.host, '127.0.0.1');
  assert.equal(endpoint.port, engine.tcpPort);
  client = new TcpDevice({ ...endpoint, allowUserCreation: true });
  return { client, engine, unhandled, users, get writes() { return writes; } };
}

test('create an ordinary user in an empty directory, then refuse replay', limits, async t => {
  const peer = await start(t);
  assert.deepEqual(await peer.client.createUser(input), { status: 'created', user });
  const row = peer.users.get(user.uid);
  assert.equal(row.role, 0);
  assert.equal(row.password, '');
  assert.equal(row.card, 0);
  assert.deepEqual(await peer.client.getUsers({ layout: 'user72' }), [user]);
  assert.deepEqual(await peer.client.createUser({ ...input, name: 'Replace' }),
    { status: 'not-started', reason: 'already-exists' });
  assert.equal(peer.writes, 1);
  assert.equal(peer.users.get(user.uid).name, 'Demo');
  await peer.client.close();
  assert.deepEqual(peer.unhandled, []);
});

test('preserve the existing directory and round-trip full-width text', limits, async t => {
  const peer = await start(t, [existing]);
  const full = { uid: 65535, userId: '000012345', name: 'A'.repeat(24) };
  assert.deepEqual(await peer.client.createUser({ ...full, layout: 'user72' }), { status: 'created', user: full });
  assert.deepEqual(await peer.client.getUsers({ layout: 'user72' }), [existing, full]);
  assert.equal(peer.writes, 1);
});

test('the client refuses conflicting identifiers and PIN aliases before upsert', limits, async t => {
  const peer = await start(t, [existing, { ...user, uid: 7, userId: '7' }]);
  for (const change of [{ uid: 3, userId: '8' }, { userId: '999' }, { userId: '000007' }]) {
    assert.deepEqual(await peer.client.createUser({ ...input, ...change }),
      { status: 'not-started', reason: 'identity-conflict' });
  }
  assert.equal(peer.writes, 0);
  assert.equal(peer.users.size, 2);
});

test('a full simulated directory cannot accept a new identity', limits, async t => {
  const peer = await start(t, [existing], { userCapacity: 1 });
  assert.deepEqual(await peer.client.createUser(input), { status: 'not-started', reason: 'capacity-full' });
  assert.equal(peer.writes, 0);
});

test('command 8 refusal does not install a user', limits, async t => {
  const peer = await start(t);
  peer.engine.setFault({ errorOnCommand: 8 });
  assert.deepEqual(await peer.client.createUser(input), { status: 'rejected' });
  assert.equal(peer.writes, 0);
});

test('a failed refresh after a successful change requires review, while reads remain available', limits, async t => {
  const peer = await start(t);
  peer.engine.setFault({ errorOnCommand: 1013 });
  assert.deepEqual(await peer.client.createUser(input),
    { status: 'unknown', stage: 'refresh', reason: 'device-rejected' });
  peer.engine.clearFaults();
  assert.deepEqual(await peer.client.getUsers({ layout: 'user72' }), [user]);
  assert.deepEqual(await peer.client.createUser({ ...input, uid: 6, userId: '88' }),
    { status: 'not-started', reason: 'review-required' });
  assert.equal(peer.writes, 1);
});
