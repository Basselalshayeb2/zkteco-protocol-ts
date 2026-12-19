import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice, RecordFormatError } from 'zkteco-protocol-ts';
import { loopback } from './fixtures/loopback.js';
import { peerPacket } from './fixtures/peer-packet.js';
import { user72, attendance40 } from './fixtures/records.js';
import { wire } from './fixtures/session.js';

const users = '5050827d13000000df05ead9341201000109000500000000000000';
const attendance = '5050827d13000000df05eada34120100010d000000000000000000';
const range = '5050827d10000000e0059de734120200000000004c000000';
const free = '5050827d08000000de05eae734120300';
const user = { uid: 0x1234, userId: '000007', name: 'Demo' };

function offer(size, duplicate = size) {
  const data = Buffer.alloc(13);
  data.writeUInt32LE(size, 1);
  data.writeUInt32LE(duplicate, 5);
  return peerPacket(2000, 1, data);
}

function prepare(size, id = 2) {
  const data = Buffer.alloc(8);
  data.writeUInt32LE(size);
  data.writeUInt32LE(0x1000, 4);
  return peerPacket(1500, id, data);
}

async function setup(t, respond, options = {}) {
  const peer = await loopback(t, (socket, hex) => {
    if (hex === wire.connect) return socket.write(wire.ready, 'hex');
    const bytes = Buffer.from(hex, 'hex');
    const code = bytes.readUInt16LE(8);
    const id = bytes.readUInt16LE(14);
    if (code === 1001) return socket.write(peerPacket(2000, id));
    respond(socket, hex, code, id, bytes.subarray(16));
  });
  const device = new TcpDevice({ host: peer.host, port: peer.port, ...options });
  t.after(() => device.close().catch(() => {}));
  return { peer, device };
}

test('direct user response matches an independent selector with no state-changing setup', async t => {
  const { device, peer } = await setup(t, socket => socket.write(peerPacket(1501, 1, user72())));
  assert.deepEqual(await device.getUsers({ layout: 'user72' }), [user]);
  await device.close();
  assert.deepEqual(peer.requests, [wire.connect, users, wire.exit]);
});

test('direct attendance does not read the user list to infer missing fields', async t => {
  const { device, peer } = await setup(t, socket => socket.write(peerPacket(1501, 1, attendance40())));
  const [record] = await device.getAttendance({ layout: 'attendance40' });
  assert.equal(record.uid, user.uid);
  assert.equal(record.userId, user.userId);
  assert.equal(record.time.hour, 1);
  await device.close();
  assert.deepEqual(peer.requests, [wire.connect, attendance, wire.exit]);
});

test('coalesced PREPARE, multiple DATA packets and ACK require final buffer release', async t => {
  const data = user72();
  const { device, peer } = await setup(t, (socket, hex) => {
    if (hex === users) return socket.write(offer(data.length));
    if (hex === range) {
      const frames = Buffer.concat([prepare(data.length), peerPacket(1501, 2, data.subarray(0, 13)),
        peerPacket(1501, 2, data.subarray(13)), peerPacket(2000, 2)]);
      socket.write(frames.subarray(0, 27));
      setImmediate(() => socket.write(frames.subarray(27)));
    } else socket.write(peerPacket(2000, 3));
  });
  assert.deepEqual(await device.getUsers({ layout: 'user72' }), [user]);
  assert.deepEqual(peer.requests, [wire.connect, users, range, free]);
});

test('multiple ranges preserve a row split across the 65472 byte boundary', async t => {
  const data = Buffer.alloc(4 + 910 * 72);
  data.writeUInt32LE(data.length - 4);
  data.set(user72().subarray(4), data.length - 72);
  const ranges = [];
  const { device } = await setup(t, (socket, _, code, id, payload) => {
    if (code === 1503) return socket.write(offer(data.length));
    if (code === 1502) return socket.write(peerPacket(2000, id));
    const start = payload.readUInt32LE(0);
    const size = payload.readUInt32LE(4);
    ranges.push([start, size]);
    socket.write(peerPacket(1501, id, data.subarray(start, start + size)));
  });
  const records = await device.getUsers({ layout: 'user72' });
  assert.deepEqual(ranges, [[0, 65472], [65472, 52]]);
  assert.equal(records.length, 910);
  assert.deepEqual(records.at(-1), user);
});

for (const [label, response, error] of [
  ['oversized transfer', offer(0xffffffff), 'dataset-too-large'],
  ['conflicting sizes', offer(76, 80), 'bad-transfer'],
  ['short offer', peerPacket(2000, 1, Buffer.alloc(5)), 'bad-transfer'],
  ['impossible size', offer(3), 'bad-transfer'],
]) {
  test(label, async t => {
    const { device, peer } = await setup(t, socket => socket.write(response));
    await assert.rejects(device.getUsers({ layout: 'user72' }), { code: error });
    assert.deepEqual(peer.requests, [wire.connect, users]);
  });
}

for (const [label, bytes] of [
  ['early ACK', Buffer.concat([prepare(76), peerPacket(2000, 2)])],
  ['repeated PREPARE', Buffer.concat([prepare(76), prepare(76)])],
  ['wrong preparation size', prepare(75)],
  ['short direct range', peerPacket(1501, 2, Buffer.alloc(75))],
  ['overflowing DATA', Buffer.concat([prepare(76), peerPacket(1501, 2, Buffer.alloc(77))])],
  ['empty DATA', Buffer.concat([prepare(76), peerPacket(1501, 2)])],
]) {
  test(label, async t => {
    const { device, peer } = await setup(t, (socket, hex) => socket.write(hex === users ? offer(76) : bytes));
    await assert.rejects(device.getUsers({ layout: 'user72' }), { code: 'bad-transfer' });
    assert.deepEqual(peer.requests, [wire.connect, users, range]);
  });
}

test('failure to release the peer buffer does not report a successful read', async t => {
  const { device } = await setup(t, (socket, hex) => {
    const response = hex === users ? offer(76) : hex === range ? peerPacket(1501, 2, user72()) : peerPacket(2001, 3);
    socket.write(response);
  });
  await assert.rejects(device.getUsers({ layout: 'user72' }), { code: 'device-rejected' });
});

test('release happens before decoding malformed rows', async t => {
  const { device, peer } = await setup(t, (socket, hex) => {
    const response = hex === users ? offer(76) : hex === range ? peerPacket(1501, 2, Buffer.alloc(76)) : peerPacket(2000, 3);
    socket.write(response);
  });
  await assert.rejects(device.getUsers({ layout: 'user72' }), RecordFormatError);
  assert.equal(peer.requests.at(-1), free);
});

test('cancellation during the buffered read stops without replay', async t => {
  const controller = new AbortController();
  const { device, peer } = await setup(t, (socket, hex) => {
    if (hex === users) socket.write(offer(76));
    else controller.abort();
  });
  await assert.rejects(device.getUsers({ layout: 'user72', signal: controller.signal }), { code: 'cancelled' });
  assert.deepEqual(peer.requests, [wire.connect, users, range]);
});

test('timed out bulk commands never inherit clock retries', async t => {
  const { device, peer } = await setup(t, () => {}, { timeoutMs: 350 });
  await assert.rejects(device.getAttendance({ layout: 'attendance40' }), { code: 'timeout' });
  assert.deepEqual(peer.requests, [wire.connect, attendance]);
});

test('select a known layout and encoding before any socket opens', async t => {
  const { device, peer } = await setup(t, () => {});
  await assert.rejects(device.getUsers({ layout: 'guess' }), TypeError);
  await assert.rejects(device.getAttendance({ layout: 'guess' }), TypeError);
  await assert.rejects(device.getUsers({ layout: 'user72', encoding: 'no-such-encoding' }), RangeError);
  assert.equal(peer.connections, 0);
});
