// Synthetic rows on a fresh loopback socket. No external endpoint is accepted.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice, RecordFormatError } from 'zkteco-protocol-ts';
import { loopback } from '../fixtures/loopback.js';
import { peerPacket } from '../fixtures/peer-packet.js';
import { user72 } from '../fixtures/records.js';

const user = { uid: 4660, userId: '000007', name: 'D' };
const input = { ...user, expectedName: 'Demo', layout: 'user72' };
const target = user72().subarray(4);
target[2] = 15;
target.fill(0x5a, 3, 11);
target.fill(0xbc, 35, 48);
target[39] = 7;
const renamed = Buffer.from(target);
renamed.fill(0, 11, 35);
renamed.write('D', 11);
const other = Buffer.from(target);
other.writeUInt16LE(2);
other.write('000008', 48);

function changed(row, offset) {
  const copy = Buffer.from(row);
  copy[offset] ^= 1;
  return copy;
}

async function setup(t, {
  before = [target, other], count = before.length, recheck = [...before].reverse(),
  after = [other, renamed], expected = renamed, fault,
} = {}) {
  const commands = [];
  let reads = 0;
  let client;
  t.after(() => client?.close());
  const peer = await loopback(t, (socket, hex) => {
    const packet = Buffer.from(hex, 'hex');
    const code = packet.readUInt16LE(8);
    const id = packet.readUInt16LE(14);
    commands.push(code);
    if (fault?.({ socket, code, id, reads })) return;
    if (code === 50) {
      const data = Buffer.alloc(80);
      data.writeUInt32LE(count, 16);
      data.writeUInt32LE(count, 60); // Full directory.
      return socket.write(peerPacket(2000, id, data));
    }
    if (code === 1503) {
      assert.equal(packet.subarray(16).toString('hex'), '0109000500000000000000');
      const rows = [before, recheck, after][reads++];
      const size = Buffer.alloc(4);
      size.writeUInt32LE(72 * rows.length);
      return socket.write(peerPacket(1501, id, Buffer.concat([size, ...rows])));
    }
    if (code === 8) assert.deepEqual(packet, peerPacket(8, id, expected));
    else assert.ok([1000, 1001, 1013].includes(code), 'unexpected command ' + code);
    socket.write(peerPacket(2000, id));
  });
  client = new TcpDevice({ host: peer.host, port: peer.port, allowUserRename: true, allowUserCreation: true });
  return { client, commands, peer };
}

test('snapshot the input, recheck a full directory and dispatch exactly one preserved row', async t => {
  const { client, commands, peer } = await setup(t);
  const mutable = { ...input };
  const pending = client.renameUser(mutable);
  Object.assign(mutable, { uid: 2, expectedName: '', name: 'Different' });
  await assert.rejects(client.createUser({ ...user, layout: 'user72' }), { code: 'busy' });
  assert.deepEqual(await pending, { status: 'renamed', user });
  await client.close();
  assert.equal(peer.connections, 1);
  assert.deepEqual(commands, [1000, 50, 1503, 1503, 8, 1013, 1503, 1001]);
});

test('group and adjacent schedule bytes survive a rename without any translation', async t => {
  for (const group of [0, 1, 7]) {
    const row = Buffer.from(target);
    row[39] = group;
    row.set([1, 0, 7, 0, 23, 0, 45, 0], 40);
    const expected = Buffer.from(row);
    expected.fill(0, 11, 35);
    expected.write('D', 11);
    const { client } = await setup(t, { before: [row], expected, after: [expected] });
    assert.deepEqual(await client.renameUser(input), { status: 'renamed', user });
  }
});

test('accept an empty previous name or exact significant spaces', async t => {
  for (const expectedName of ['', ' Demo ', 'Z'.repeat(24)]) {
    const row = Buffer.from(target);
    row.fill(0, 11, 35);
    row.write(expectedName, 11);
    const { client } = await setup(t, { before: [row, other] });
    assert.deepEqual(await client.renameUser({ ...input, expectedName }), { status: 'renamed', user });
  }
});

test('refuse missing, conflicting, stale, unchanged and inconsistent entries without dispatch', async t => {
  const alias = Buffer.from(other);
  alias.fill(0, 48);
  alias.write('7', 48);
  for (const [options, change, reason] of [
    [{ before: [] }, {}, 'not-found'],
    [{}, { uid: 5 }, 'identity-conflict'],
    [{}, { userId: '7' }, 'identity-conflict'],
    [{}, { userId: '000008' }, 'identity-conflict'],
    [{}, { expectedName: 'demo' }, 'name-mismatch'],
    [{}, { expectedName: 'Demo ' }, 'name-mismatch'],
    [{ before: [changed(target, 34)] }, {}, 'name-mismatch'],
    [{}, { name: 'Demo' }, 'unchanged'],
    [{ before: [target, alias] }, {}, 'inconsistent-directory'],
    [{ before: [target, target] }, {}, 'inconsistent-directory'],
    [{ count: 1 }, {}, 'inconsistent-directory'],
  ]) {
    const { client, commands } = await setup(t, options);
    assert.deepEqual(await client.renameUser({ ...input, ...change }), { status: 'not-started', reason });
    assert.deepEqual(commands, [1000, 50, 1503]);
  }
});

test('abort before sending if either row changes or a user disappears', async t => {
  for (const recheck of [[changed(target, 39), other], [target, changed(other, 3)], [target], [renamed, other]]) {
    const { client, commands } = await setup(t, { recheck });
    assert.deepEqual(await client.renameUser(input), { status: 'not-started', reason: 'directory-changed' });
    assert.deepEqual(commands, [1000, 50, 1503, 1503]);
  }
});

test('a malformed second read throws before dispatch', async t => {
  const { client, commands } = await setup(t, { recheck: [changed(target, 71), other] });
  await assert.rejects(client.renameUser(input), RecordFormatError);
  assert.ok(!commands.includes(8));
});

// Deliver every dataset through PREPARE + DATA + ACK followed by explicit FREE.
// Even a complete set of matching bytes cannot substitute for a successful release.
for (const failRelease of [1, 2, 3]) {
  test('buffer release failure on directory read ' + failRelease + ' respects dispatch', async t => {
    let transfer;
    let releases = 0;
    let written = false;
    const { client, commands, peer } = await setup(t, {
      fault: ({ code, id, socket }) => {
        if (code === 1503) {
          assert.equal(transfer, undefined);
          const size = Buffer.alloc(4);
          size.writeUInt32LE(144);
          transfer = Buffer.concat([size, written ? renamed : target, other]);
          const offer = Buffer.alloc(13);
          offer.writeUInt32LE(transfer.length, 1);
          offer.writeUInt32LE(transfer.length, 5);
          return socket.write(peerPacket(2000, id, offer));
        }
        if (code === 1504) {
          const header = Buffer.alloc(8);
          header.writeUInt32LE(transfer.length);
          return socket.write(Buffer.concat([
            peerPacket(1500, id, header), peerPacket(1501, id, transfer.subarray(0, 17)),
            peerPacket(1501, id, transfer.subarray(17)), peerPacket(2000, id),
          ]));
        }
        if (code === 1502) {
          transfer = undefined;
          return socket.write(peerPacket(++releases === failRelease ? 2001 : 2000, id));
        }
        if (code === 8) {
          assert.equal(transfer, undefined);
          written = true;
        }
      },
    });
    if (failRelease < 3) {
      await assert.rejects(client.renameUser(input), { code: 'device-rejected' });
      assert.equal(releases, failRelease);
      assert.ok(!commands.includes(8));
      assert.deepEqual(await client.renameUser(input), { status: 'renamed', user });
      assert.equal(releases, failRelease + 3);
      assert.equal(peer.connections, 2);
    } else {
      assert.deepEqual(await client.renameUser(input), {
        status: 'unknown', stage: 'verify', reason: 'device-rejected',
      });
      assert.deepEqual(await client.renameUser(input), { status: 'not-started', reason: 'review-required' });
      assert.equal(peer.connections, 1);
    }
    assert.equal(commands.filter(code => code === 8).length, 1);
    assert.equal(commands.filter(code => code === 1013).length, 1);
  });
}

test('a matching refusal skips refresh and verification', async t => {
  const { client, commands } = await setup(t, {
    fault: ({ code, socket, id }) => code === 8 && socket.write(peerPacket(2001, id)),
  });
  assert.deepEqual(await client.renameUser(input), { status: 'rejected' });
  assert.deepEqual(commands, [1000, 50, 1503, 1503, 8]);
});

test('require exact readback for every byte of both rows and block both writes on uncertainty', async t => {
  for (const after of [[target, other], [renamed], [renamed, other, other], [renamed, changed(other, 3)],
    ...[2, 10, 34, 35, 39, 47].map(offset => [changed(renamed, offset), other])]) {
    const { client, commands, peer } = await setup(t, { after });
    assert.deepEqual(await client.renameUser(input), {
      status: 'unknown', stage: 'verify', reason: 'verification-mismatch',
    });
    const blocked = { status: 'not-started', reason: 'review-required' };
    assert.deepEqual(await client.renameUser(input), blocked);
    assert.deepEqual(await client.previewUserCreation({ ...user, layout: 'user72' }), blocked);
    assert.deepEqual(await client.previewUserRename(input), blocked);
    assert.deepEqual(await client.createUser({ ...user, layout: 'user72' }), blocked);
    assert.equal(commands.filter(code => code === 8).length, 1);
    assert.equal(peer.connections, 1);
  }
});

test('a malformed readback is unknown and never includes raw fields', async t => {
  const { client } = await setup(t, { after: [changed(renamed, 71), other] });
  assert.deepEqual(await client.renameUser(input), { status: 'unknown', stage: 'verify', reason: 'invalid-directory' });
});

test('cancellation on the second read is safe, cancellation after dispatch is unknown', async t => {
  for (const atWrite of [false, true]) {
    const controller = new AbortController();
    const { client, commands } = await setup(t, {
      fault: ({ code, reads }) => {
        if (atWrite ? code === 8 : code === 1503 && reads === 1) {
          controller.abort();
          return true;
        }
      },
    });
    const pending = client.renameUser({ ...input, signal: controller.signal });
    if (atWrite) assert.deepEqual(await pending, { status: 'unknown', stage: 'write', reason: 'cancelled' });
    else await assert.rejects(pending, { code: 'cancelled' });
    assert.equal(commands.filter(code => code === 8).length, Number(atWrite));
  }
});
