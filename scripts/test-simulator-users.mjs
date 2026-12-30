// Opt-in comparison. The only possible endpoint is the newly started loopback engine.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice } from 'zkteco-protocol-ts';
import { setup } from './simulator-fixture.mjs';

const user = { uid: 4660, userId: '000007', name: 'Demo' };
const input = { ...user, layout: 'user72' };
const rename = { ...input, expectedName: user.name, name: 'D' };
const existing = { uid: 3, userId: '999', name: 'Other' };
const limits = { timeout: 10000 };

async function start(t, initial = [], config = {}) {
  const users = new Map(initial.map(row => [row.uid, { password: '', card: 0, role: 0, ...row }]));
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
  client = new TcpDevice({ ...endpoint, allowUserCreation: true, allowUserRename: true });
  return { client, engine, unhandled, users, get writes() { return writes; } };
}

test('both previews detect flags without triggering the simulator refresh side effect', limits, async t => {
  const peer = await start(t, [user, { ...existing, role: 14 }]);
  const checked = { status: 'checked', hasNonzeroUserFlags: true };
  const creation = { ...input, uid: 9, userId: '000009' };
  assert.deepEqual(await peer.client.previewUserCreation(creation), checked);
  assert.deepEqual(await peer.client.previewUserRename(rename), checked);
  assert.equal(peer.users.get(existing.uid).role, 14);
  assert.equal(peer.users.get(user.uid).name, 'Demo');
  assert.equal(peer.writes, 0);
  assert.deepEqual(peer.unhandled, []);
});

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
  assert.deepEqual(await peer.client.renameUser(rename), { status: 'not-started', reason: 'review-required' });
  assert.equal(peer.writes, 1);
});

test('rename in a full directory preserves every modeled field and the other user', limits, async t => {
  const prior = { ...user, role: 0, card: 123456, password: 'Test' };
  const peer = await start(t, [prior, existing], { userCapacity: 2 });
  const other = { ...peer.users.get(existing.uid) };
  assert.deepEqual(await peer.client.renameUser(rename), { status: 'renamed', user: { ...user, name: 'D' } });
  assert.deepEqual(peer.users.get(user.uid), { ...prior, name: 'D' });
  assert.deepEqual(peer.users.get(existing.uid), other);
  assert.deepEqual(await peer.client.getUsers({ layout: 'user72' }), [{ ...user, name: 'D' }, existing]);
  assert.equal(peer.writes, 1);
  assert.deepEqual(peer.unhandled, []);
});

// In this pinned engine refresh shares a handler with clear-admin. Count all
// store changes to distinguish the submitted row from later peer-side mutations.
for (const operation of ['create', 'rename']) {
  test(operation + ' detects refresh clearing a different user role', limits, async t => {
    const privileged = { ...existing, role: 14, password: '', card: 0 };
    const peer = await start(t, operation === 'create' ? [privileged] : [privileged, user]);
    const result = operation === 'create' ? await peer.client.createUser(input) : await peer.client.renameUser(rename);
    assert.deepEqual(result, { status: 'unknown', stage: 'verify', reason: 'verification-mismatch' });
    assert.deepEqual(peer.users.get(existing.uid), { ...privileged, role: 0 });
    assert.equal(peer.users.get(user.uid).name, operation === 'create' ? 'Demo' : 'D');
    assert.equal(peer.writes, 2);
    assert.deepEqual(await peer.client.renameUser(rename), { status: 'not-started', reason: 'review-required' });
  });
}

test('stale names, aliases, absent users and no-op renames never reach upsert', limits, async t => {
  const peer = await start(t, [user]);
  for (const [change, reason] of [
    [{ expectedName: 'Old' }, 'name-mismatch'], [{ userId: '7' }, 'identity-conflict'],
    [{ uid: 3, userId: '999' }, 'not-found'], [{ name: 'Demo' }, 'unchanged'],
  ]) {
    assert.deepEqual(await peer.client.renameUser({ ...rename, ...change }), { status: 'not-started', reason });
  }
  assert.equal(peer.writes, 0);
});

test('a rename can persist despite a failed refresh, blocking further writes on this client', limits, async t => {
  const peer = await start(t, [user]);
  peer.engine.setFault({ errorOnCommand: 1013 });
  assert.deepEqual(await peer.client.renameUser(rename),
    { status: 'unknown', stage: 'refresh', reason: 'device-rejected' });
  peer.engine.clearFaults();
  assert.deepEqual(await peer.client.getUsers({ layout: 'user72' }), [{ ...user, name: 'D' }]);
  assert.deepEqual(await peer.client.createUser({ ...existing, layout: 'user72' }),
    { status: 'not-started', reason: 'review-required' });
  assert.equal(peer.writes, 1);
});

// Hold the first command 8 in the synthetic store. Later sessions can still
// observe the prior directory until the test explicitly releases the write.
async function delayedStore(t, creating) {
  const waiting = Promise.withResolvers();
  const release = Promise.withResolvers();
  const committed = Promise.withResolvers();
  const clients = [];
  t.after(async () => {
    release.resolve();
    await Promise.all(clients.map(client => client.close()));
  });
  let stored = creating ? undefined : { ...user, password: '', card: 0, role: 0 };
  let writes = 0;
  const { endpoint, unhandled } = await setup(t, {}, {
    counts: async () => ({ users: stored ? 1 : 0, templates: 0, attendance: 0 }),
    getUser: async uid => uid === stored?.uid ? stored : undefined,
    getUsers: async () => stored ? [stored] : [],
    upsertUser: async row => {
      const first = ++writes === 1;
      if (first) {
        waiting.resolve(true);
        await release.promise;
      }
      stored = row;
      if (first) committed.resolve();
    },
  });
  assert.equal(endpoint.host, '127.0.0.1');
  return {
    connect() {
      const client = new TcpDevice({ ...endpoint, allowUserCreation: creating, allowUserRename: !creating });
      clients.push(client);
      return client;
    },
    async waitForWrite(pending) {
      assert.equal(await Promise.race([waiting.promise, pending]), true, 'first write never paused');
    },
    release: release.resolve, committed: committed.promise, unhandled,
    get writes() { return writes; },
  };
}

for (const operation of ['create', 'rename']) {
  const creating = operation === 'create';
  // Deliberately violate the single-writer precondition. Let the second client
  // finish verification while the first write is waiting to reach storage.
  test(operation + ' readback cannot prevent a later commit from a second session', limits, async t => {
    const peer = await delayedStore(t, creating);
    const { connect } = peer;
    const first = connect();
    const second = connect();
    const earlier = { ...user, name: 'First' };
    const later = { ...user, userId: creating ? '000008' : user.userId, name: 'Second' };
    const change = (client, row) => creating
      ? client.createUser({ ...input, ...row }) : client.renameUser({ ...rename, ...row });
    const status = creating ? 'created' : 'renamed';
    const pending = change(first, earlier);
    try {
      await peer.waitForWrite(pending);
      assert.deepEqual(await change(second, later), { status, user: later });
      assert.deepEqual(await second.getUsers({ layout: 'user72' }), [later]);
    } finally {
      peer.release();
    }
    assert.deepEqual(await pending, { status, user: earlier });
    assert.deepEqual(await second.getUsers({ layout: 'user72' }), [earlier]);
    // With no overlap, the identical second request sees the conflicting ID or stale name.
    assert.deepEqual(await change(second, later), {
      status: 'not-started', reason: creating ? 'identity-conflict' : 'name-mismatch',
    });
    assert.equal(peer.writes, 2);
    assert.deepEqual(peer.unhandled, []);
  });

  test(operation + ' can commit after cancellation and an unchanged directory read', limits, async t => {
    const peer = await delayedStore(t, creating);
    const client = peer.connect();
    const controller = new AbortController();
    const { signal } = controller;
    const pending = creating ? client.createUser({ ...input, signal }) : client.renameUser({ ...rename, signal });
    const checkBlock = async () => {
      const blocked = { status: 'not-started', reason: 'review-required' };
      assert.deepEqual(await client.previewUserCreation(input), blocked);
      assert.deepEqual(await client.previewUserRename(rename), blocked);
      assert.deepEqual(await (creating ? client.createUser(input) : client.renameUser(rename)), blocked);
    };
    try {
      await peer.waitForWrite(pending);
      controller.abort();
      assert.deepEqual(await pending, { status: 'unknown', stage: 'write', reason: 'cancelled' });
      assert.deepEqual(await client.getUsers({ layout: 'user72' }), creating ? [] : [user]);
      await checkBlock();
    } finally {
      peer.release();
    }
    await peer.committed;
    const changed = creating ? user : { ...user, name: rename.name };
    assert.deepEqual(await client.getUsers({ layout: 'user72' }), [changed]);
    await checkBlock();
    assert.equal(peer.writes, 1);
    assert.deepEqual(peer.unhandled, []);
  });
}
