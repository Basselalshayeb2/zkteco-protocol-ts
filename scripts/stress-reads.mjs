// Optional synthetic peer. Cross the reply counter boundary inside a bulk transfer.
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { TcpDevice } from 'zkteco-protocol-ts';
import { loopback } from '../test/fixtures/loopback.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';
import { wire } from '../test/fixtures/session.js';

const attendanceCount = 100_000;
const userCount = Math.floor((4 * 1024 * 1024 - 4) / 72);
const clockReads = 65_533;
let commands = 0;
let ranges = 0;
let releases = 0;
let offset = 0;
let dataset;
let stopPeer;

function syntheticRows(users) {
  const count = users ? userCount : attendanceCount;
  const width = users ? 72 : 40;
  const data = Buffer.alloc(4 + width * count);
  data.writeUInt32LE(data.length - 4);
  for (let i = 0; i < count; i++) {
    const row = 4 + i * width;
    data.writeUInt16LE(i % 65536, row);
    data.write(String(i).padStart(6, '0'), row + (users ? 48 : 2));
  }
  return data;
}

const peer = await loopback({ after: fn => { stopPeer = fn; } }, (socket, hex, connection) => {
  assert.equal(connection, 1);
  if (hex === wire.connect) return socket.write(wire.ready, 'hex');
  const packet = Buffer.from(hex, 'hex');
  const code = packet.readUInt16LE(8);
  const id = ++commands % 65535;
  const bytes = packet.subarray(16);
  assert.deepEqual(packet, peerPacket(code, id, bytes));
  if (code === 201) return socket.write(peerPacket(2000, id, Buffer.alloc(4)));
  if (code === 1503) {
    assert.equal(dataset, undefined);
    assert.equal(bytes[1], releases === 0 ? 13 : 9);
    dataset = syntheticRows(releases === 1);
    offset = 0;
    const offer = Buffer.alloc(13);
    offer.writeUInt32LE(dataset.length, 1);
    offer.writeUInt32LE(dataset.length, 5);
    return socket.write(peerPacket(2000, id, offer));
  }
  if (code === 1504) {
    if (ranges++ === 0) assert.equal(id, 0);
    const length = Math.min(65472, dataset.length - offset);
    assert.ok(length > 0);
    assert.equal(bytes.readUInt32LE(0), offset);
    assert.equal(bytes.readUInt32LE(4), length);
    const prepare = Buffer.alloc(8);
    prepare.writeUInt32LE(length);
    const data = dataset.subarray(offset, offset + length);
    offset += length;
    return socket.write(Buffer.concat([
      peerPacket(1500, id, prepare), peerPacket(1501, id, data), peerPacket(2000, id),
    ]));
  }
  if (code === 1502) {
    assert.equal(offset, dataset.length);
    dataset = undefined;
    releases++;
  } else assert.equal(code, 1001);
  socket.write(peerPacket(2000, id));
}, { recordRequests: false });

function checkRows(rows, count) {
  assert.equal(rows.length, count);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.uid, i % 65536);
    assert.equal(row.userId, String(i).padStart(6, '0'));
  }
}

const device = new TcpDevice({ host: peer.host, port: peer.port, timeoutMs: 15000, retryOnTimeout: false });
const { signal } = new AbortController();
try {
  for (let i = 0; i < clockReads; i++) {
    assert.equal((await device.getTime({ signal })).year, 2000);
    assert.equal(getEventListeners(signal, 'abort').length, 0);
  }
  checkRows(await device.getAttendance({ layout: 'attendance40', signal }), attendanceCount);
  checkRows(await device.getUsers({ layout: 'user72', signal }), userCount);
  assert.equal(releases, 2);
  assert.equal((await device.getTime({ signal })).year, 2000);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  await device.close();
  assert.equal(commands, clockReads + ranges + 6);
  console.log({ commands, ranges, releases, attendanceCount, userCount });
} finally {
  try {
    await device.close();
  } finally {
    await stopPeer();
  }
}
