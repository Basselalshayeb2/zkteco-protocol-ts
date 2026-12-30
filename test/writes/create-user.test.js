// Explicitly opted-in loopback writes. No facility endpoint is accepted.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getEventListeners } from 'node:events';
import { TcpDevice, RecordFormatError } from 'zkteco-protocol-ts';
import { loopback } from '../fixtures/loopback.js';
import { peerPacket } from '../fixtures/peer-packet.js';
import { user72 } from '../fixtures/records.js';

const user = { uid: 4660, userId: '000007', name: 'Demo' };
const input = { ...user, layout: 'user72' };
const expected = user72().subarray(4);
const selector = Buffer.from('0109000500000000000000', 'hex');

function other(uid, userId) {
  const row = Buffer.alloc(72);
  row.writeUInt16LE(uid);
  row.write('Other', 11);
  row.write(userId, 48);
  return row;
}

function dataset(rows) {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(rows.length * 72);
  return Buffer.concat([size, ...rows]);
}

async function setup(t, { before = [], count = before.length, capacity = 100, remaining = capacity - count,
  after = [expected, ...before], fault, timeoutMs = 3000 } = {}) {
  const commands = [];
  let reads = 0;
  let client;
  t.after(() => client?.close());
  const peer = await loopback(t, (socket, hex, connection) => {
    const packet = Buffer.from(hex, 'hex');
    const code = packet.readUInt16LE(8);
    const id = packet.readUInt16LE(14);
    commands.push(code);
    if (fault?.({ socket, code, id, connection, reads })) return;
    if (code === 50) {
      const data = Buffer.alloc(80);
      data.writeUInt32LE(count, 16);
      data.writeUInt32LE(capacity, 60);
      data.writeUInt32LE(remaining, 72);
      return socket.write(peerPacket(2000, id, data));
    }
    if (code === 1503) {
      assert.deepEqual(packet.subarray(16), selector);
      return socket.write(peerPacket(1501, id, dataset(reads++ ? after : before)));
    }
    if (code === 8) assert.deepEqual(packet, peerPacket(8, id, expected));
    else assert.ok([1000, 1001, 1013].includes(code), 'unexpected command ' + code);
    socket.write(peerPacket(2000, id));
  });
  client = new TcpDevice({ host: peer.host, port: peer.port, allowUserCreation: true, timeoutMs });
  return { commands, client, peer };
}

test('one write, refresh and exact readback on the same connection, allowing row reordering', async t => {
  const { client, commands, peer } = await setup(t, { before: [other(2, '8')] });
  const mutable = { ...input };
  const creation = client.createUser(mutable);
  mutable.name = 'Changed';
  mutable.uid = 1;
  await assert.rejects(client.getTime(), { code: 'busy' });
  await assert.rejects(client.createUser(input), { code: 'busy' });
  assert.deepEqual(await creation, { status: 'created', user });
  await client.close();
  assert.equal(peer.connections, 1);
  assert.deepEqual(commands, [1000, 50, 1503, 8, 1013, 1503, 1001]);
  assert.deepEqual(peer.requests.map(hex => Buffer.from(hex, 'hex').readUInt16LE(14)), [0, 1, 2, 3, 4, 5, 6]);
});

for (const [description, options, reason] of [
  ['existing user even if renamed', { before: [other(user.uid, user.userId)] }, 'already-exists'],
  ['occupied UID', { before: [other(user.uid, '8')] }, 'identity-conflict'],
  ['occupied PIN', { before: [other(1, user.userId)] }, 'identity-conflict'],
  ['numeric alias', { before: [other(2, '7')] }, 'identity-conflict'],
  ['duplicate UID', { before: [other(2, '5'), other(2, '6')] }, 'inconsistent-directory'],
  ['duplicate PIN', { before: [other(2, '5'), other(3, '5')] }, 'inconsistent-directory'],
  ['alias pair', { before: [other(2, '05'), other(3, '5')] }, 'inconsistent-directory'],
  ['wide ID', { before: [other(1, '1234567890')] }, 'inconsistent-directory'],
  ['mixed ID formats', { before: [other(1, 'A12')] }, 'inconsistent-directory'],
  ['zero UID', { before: [other(0, '9')] }, 'inconsistent-directory'],
  ['incomplete read', { count: 1 }, 'inconsistent-directory'],
  ['inconsistent counters', { remaining: 0 }, 'inconsistent-directory'],
  ['full directory', { capacity: 1, count: 1 }, 'capacity-full'],
  ['no room for readback', { capacity: 60000, count: 58254 }, 'dataset-limit'],
]) {
  test(description + ' prevents dispatch', async t => {
    const { client, commands } = await setup(t, options);
    assert.deepEqual(await client.createUser(input), { status: 'not-started', reason });
    assert.ok(!commands.includes(8) && !commands.includes(1013));
  });
}

test('ambiguous padded identifiers block creation before dispatch', async t => {
  const row = other(1, '9');
  row[52] = 65;
  const { client, commands } = await setup(t, { before: [row] });
  await assert.rejects(client.createUser(input), RecordFormatError);
  assert.deepEqual(commands, [1000, 50, 1503]);
});

test('a disconnect before dispatch permits a later explicit attempt on a fresh session', async t => {
  const { client, commands, peer } = await setup(t, {
    fault: ({ socket, code, connection }) => code === 1503 && connection === 1 && socket.end(),
  });
  await assert.rejects(client.createUser(input), { code: 'disconnected' });
  assert.deepEqual(commands, [1000, 50, 1503]);
  assert.deepEqual(await client.createUser(input), { status: 'created', user });
  assert.equal(peer.connections, 2);
  assert.equal(commands.filter(code => code === 8).length, 1);
});

test('only an explicit empty refusal of the write is rejected', async t => {
  const { client, commands } = await setup(t, {
    fault: ({ socket, code, id }) => code === 8 && socket.write(peerPacket(2001, id)),
  });
  assert.deepEqual(await client.createUser(input), { status: 'rejected' });
  assert.deepEqual(commands, [1000, 50, 1503, 8]);
});

for (const [description, stage, reason, fault] of [
  ['lost write acknowledgement', 'write', 'disconnected', ({ socket, code }) => code === 8 && socket.end()],
  ['malformed refusal', 'write', 'bad-ack-length',
    ({ socket, code, id }) => code === 8 && socket.write(peerPacket(2001, id, Buffer.of(1)))],
  ['malformed acceptance', 'write', 'bad-ack-length',
    ({ socket, code, id }) => code === 8 && socket.write(peerPacket(2000, id, Buffer.of(1)))],
  ['failed refresh', 'refresh', 'device-rejected',
    ({ socket, code, id }) => code === 1013 && socket.write(peerPacket(2001, id))],
  ['lost readback', 'verify', 'disconnected', ({ socket, code, reads }) => code === 1503 && reads && socket.end()],
  ['malformed readback', 'verify', 'invalid-directory',
    ({ socket, code, id, reads }) => code === 1503 && reads && socket.write(peerPacket(1501, id, Buffer.alloc(1)))],
  ['stale ACK', 'write', 'timeout', ({ socket, code, id }) => code === 8 && socket.write(peerPacket(2000, id - 1))],
]) {
  test(description + ' is unknown and never replays', async t => {
    const { client, commands, peer } = await setup(t, { fault, timeoutMs: reason === 'timeout' ? 750 : 3000 });
    assert.deepEqual(await client.createUser(input), { status: 'unknown', stage, reason });
    assert.deepEqual(await client.createUser(input), { status: 'not-started', reason: 'review-required' });
    assert.equal(commands.filter(code => code === 8).length, 1);
    assert.equal(peer.connections, 1);
  });
}

test('readback must include exactly one matching row and preserve all previous rows', async t => {
  const old = other(1, '9');
  const changed = Buffer.from(old);
  changed[2] = 14;
  const privileged = Buffer.from(expected);
  privileged[2] = 14;
  for (const after of [[old], [old, privileged], [old, other(user.uid, user.userId)],
    [changed, expected], [old, expected, expected], [other(2, '9'), expected], [expected]]) {
    const { client } = await setup(t, { before: [old], after });
    assert.deepEqual(await client.createUser(input), {
      status: 'unknown', stage: 'verify', reason: 'verification-mismatch',
    });
  }
});

for (const when of ['preflight', 'write', 'refresh', 'verify']) {
  test('abort during ' + when + ' preserves dispatch certainty and removes listeners', async t => {
    const controller = new AbortController();
    const { client, commands } = await setup(t, {
      fault: ({ code, reads }) => {
        if (when === 'preflight' && code === 1503 && !reads || when === 'write' && code === 8
          || when === 'refresh' && code === 1013 || when === 'verify' && code === 1503 && reads) {
          controller.abort('private reason');
          return true;
        }
      },
    });
    const creation = client.createUser({ ...input, signal: controller.signal });
    if (when === 'preflight') {
      await assert.rejects(creation, { code: 'cancelled' });
      assert.ok(!commands.includes(8));
    } else {
      assert.deepEqual(await creation, { status: 'unknown', stage: when, reason: 'cancelled' });
      assert.equal(commands.filter(code => code === 8).length, 1);
    }
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  });
}

test('close during the write leaves the result unknown and the client closed', async t => {
  const { client } = await setup(t, { fault: ({ code }) => code === 8 && client.close() });
  assert.deepEqual(await client.createUser(input), { status: 'unknown', stage: 'write', reason: 'closed' });
  await assert.rejects(client.createUser(input), { code: 'closed' });
});

test('unchanged then matching reads cannot authorize replay after a lost write reply', async t => {
  const visible = [];
  const { client, commands, peer } = await setup(t, {
    after: visible,
    fault: ({ socket, code }) => code === 8 && socket.end(),
  });
  const result = await client.createUser(input);
  assert.deepEqual(result, { status: 'unknown', stage: 'write', reason: 'disconnected' });
  const blocked = { status: 'not-started', reason: 'review-required' };
  const checkReview = async rows => {
    assert.deepEqual(await client.getUsers({ layout: 'user72' }), rows);
    assert.deepEqual(await client.previewUserCreation(input), blocked);
    assert.deepEqual(await client.createUser(input), blocked);
  };
  await checkReview([]);
  visible.push(expected);
  await checkReview([user]);
  assert.equal(peer.connections, 2);
  assert.deepEqual(commands, [1000, 50, 1503, 8, 1000, 1503, 1503]);
});
