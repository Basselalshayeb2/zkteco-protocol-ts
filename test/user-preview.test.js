import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice, RecordFormatError } from 'zkteco-protocol-ts';
import { loopback } from './fixtures/loopback.js';
import { peerPacket } from './fixtures/peer-packet.js';
import { user72 } from './fixtures/records.js';

const creation = { layout: 'user72', uid: 3, userId: '000009', name: 'Other' };
const rename = { layout: 'user72', uid: 4660, userId: '000007', expectedName: 'Demo', name: 'D' };

// This peer only implements reads. Any user write or refresh fails immediately.
async function setup(t, { flags = 0, full = false, change, allow = false } = {}) {
  const commands = [];
  let reads = 0;
  let client;
  t.after(() => client?.close());
  const peer = await loopback(t, (socket, hex) => {
    const packet = Buffer.from(hex, 'hex');
    const code = packet.readUInt16LE(8);
    const id = packet.readUInt16LE(14);
    commands.push(code);
    if (code === 50) {
      const capacity = Buffer.alloc(80);
      capacity.writeUInt32LE(1, 16);
      capacity.writeUInt32LE(full ? 1 : 2, 60);
      capacity.writeUInt32LE(full ? 0 : 1, 72);
      return socket.write(peerPacket(2000, id, capacity));
    }
    if (code === 1503) {
      const bytes = user72();
      bytes[4 + 2] = flags;
      bytes.fill(0x5a, 4 + 3, 4 + 11);
      bytes.fill(0xf1, 4 + 35, 4 + 48);
      change?.(bytes.subarray(4), ++reads);
      return socket.write(peerPacket(1501, id, bytes));
    }
    assert.ok([1000, 1001].includes(code), 'Unexpected command ' + code);
    socket.write(peerPacket(2000, id));
  });
  client = new TcpDevice({
    host: peer.host, port: peer.port, allowUserCreation: allow, allowUserRename: allow,
  });
  return { client, commands, peer };
}

test('read-only clients can preview both operations without enabling them or returning sensitive rows', async t => {
  for (const flags of [0, 1, 14, 255]) {
    const { client, commands } = await setup(t, { flags });
    const checked = { status: 'checked', hasNonzeroUserFlags: flags !== 0 };
    assert.deepEqual(await client.previewUserCreation(creation), checked);
    const input = { ...rename };
    const pending = client.previewUserRename(input);
    input.expectedName = 'Changed';
    await assert.rejects(client.getTime(), { code: 'busy' });
    assert.deepEqual(await pending, checked);
    await assert.rejects(client.createUser(creation), { code: 'writes-disabled' });
    await assert.rejects(client.renameUser(rename), { code: 'writes-disabled' });
    await client.close();
    assert.deepEqual(commands, [1000, 50, 1503, 50, 1503, 1503, 1001]);
  }
});

test('previews respect capacity, identity aliases, exact names and unchanged requests', async t => {
  const { client } = await setup(t);
  const blocked = reason => ({ status: 'not-started', reason });
  assert.deepEqual(await client.previewUserCreation({ ...creation, userId: '7' }), blocked('identity-conflict'));
  assert.deepEqual(await client.previewUserRename({ ...rename, expectedName: 'demo' }), blocked('name-mismatch'));
  assert.deepEqual(await client.previewUserRename({ ...rename, name: 'Demo' }), blocked('unchanged'));
  const { client: full } = await setup(t, { full: true });
  assert.deepEqual(await full.previewUserCreation(creation), blocked('capacity-full'));
  assert.equal((await full.previewUserRename(rename)).status, 'checked');
});

test('preview rechecks the entire directory even when the caller can write', async t => {
  const { client, commands } = await setup(t, {
    allow: true,
    change: (row, read) => { if (read === 2) row[39]++; },
  });
  assert.deepEqual(await client.previewUserRename(rename), { status: 'not-started', reason: 'directory-changed' });
  assert.deepEqual(commands, [1000, 50, 1503, 1503]);
});

test('no later mutation can reuse a successful preview', async t => {
  const { client, commands } = await setup(t, {
    allow: true,
    change: (row, read) => {
      if (read === 2) row.write('000009', 48);
      if (read === 5) row.write('X', 11);
    },
  });
  assert.equal((await client.previewUserCreation(creation)).status, 'checked');
  assert.deepEqual(await client.createUser(creation), { status: 'not-started', reason: 'identity-conflict' });
  assert.equal((await client.previewUserRename(rename)).status, 'checked');
  assert.deepEqual(await client.renameUser(rename), { status: 'not-started', reason: 'name-mismatch' });
  assert.deepEqual(commands, [1000, 50, 1503, 50, 1503, 50, 1503, 1503, 50, 1503]);
});

test('invalid, cancelled and closed previews never connect', async t => {
  const { client, peer } = await setup(t);
  await assert.rejects(client.previewUserRename({ ...rename, expectedName: undefined }), RecordFormatError);
  await assert.rejects(client.previewUserCreation({ ...creation, card: 0 }), TypeError);
  await assert.rejects(client.previewUserCreation({ ...creation, signal: AbortSignal.abort() }), { code: 'cancelled' });
  await client.close();
  await assert.rejects(client.previewUserRename(rename), { code: 'closed' });
  assert.equal(peer.connections, 0);
});
