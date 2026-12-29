// Explicitly opted-in synthetic write soak. The endpoint is always a new loopback peer.
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { TcpDevice } from 'zkteco-protocol-ts';
import { loopback } from '../test/fixtures/loopback.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';
import { wire } from '../test/fixtures/session.js';

const seconds = Number(process.argv[2] ?? 10);
const interval = Number(process.argv[3] ?? 200);
const preview = process.argv[4] === '--preview';
if (process.argv.length > (preview ? 5 : 4) || !Number.isInteger(seconds) || seconds < 1 || seconds > 86400
  || !Number.isInteger(interval) || interval < 1 || interval > 1000) {
  throw new RangeError('Expected seconds (1–86400) and pacing in milliseconds (1–1000), optionally --preview');
}

const maxRows = Math.floor((4 * 1024 * 1024 - 4) / 72);
const longName = 'A'.repeat(24);
function directory(count) {
  const data = Buffer.alloc(4 + 72 * count);
  data.writeUInt32LE(data.length - 4);
  for (let uid = 1; uid <= count; uid++) {
    const start = 4 + 72 * (uid - 1);
    data.writeUInt16LE(uid, start);
    data.fill(0x5a, start + 2, start + 11);
    data.write(longName, start + 11);
    data.fill(0xa5, start + 35, start + 48);
    data[start + 39] = uid % 8;
    data.write(String(uid + 10).padStart(9, '0'), start + 48);
  }
  // With a 65,472-byte range the boundary falls inside row 910's name.
  const uid = Math.min(910, count);
  const start = 4 + (uid - 1) * 72;
  return { data, count, uid, row: data.subarray(start, start + 72), name: longName };
}

const small = directory(2);
const split = directory(911);
const large = directory(maxRows);
let active;
let next;
let offset;
let stopPeer;
let commands = 0;
let ranges = 0;
let releases = 0;
let writes = 0;
let refreshes = 0;
let stale = 0;
let previews = 0;
let largest = 0;
const peer = await loopback({ after: fn => { stopPeer = fn; } }, (socket, hex, connection) => {
  assert.equal(connection, 1);
  if (hex === wire.connect) return socket.write(wire.ready, 'hex');
  const packet = Buffer.from(hex, 'hex');
  const code = packet.readUInt16LE(8);
  const id = ++commands % 65535;
  const bytes = packet.subarray(16);
  assert.deepEqual(packet, peerPacket(code, id, bytes));
  const { data, count, row } = active;
  if (code === 50) {
    const capacity = Buffer.alloc(80);
    capacity.writeUInt32LE(count, 16);
    capacity.writeUInt32LE(count, 60);
    return socket.write(peerPacket(2000, id, capacity));
  }
  if (code === 1503) {
    assert.equal(offset, undefined);
    assert.equal(bytes.toString('hex'), '0109000500000000000000');
    if (active === small) return socket.write(peerPacket(1501, id, data));
    offset = 0;
    const offer = Buffer.alloc(13);
    offer.writeUInt32LE(data.length, 1);
    offer.writeUInt32LE(data.length, 5);
    return socket.write(peerPacket(2000, id, offer));
  }
  if (code === 1504) {
    const length = Math.min(65472, data.length - offset);
    assert.ok(length > 0);
    assert.equal(bytes.readUInt32LE(0), offset);
    assert.equal(bytes.readUInt32LE(4), length);
    const header = Buffer.alloc(8);
    header.writeUInt32LE(length);
    const chunk = data.subarray(offset, offset + length);
    offset += length;
    ranges++;
    return socket.write(Buffer.concat([
      peerPacket(1500, id, header), peerPacket(1501, id, chunk), peerPacket(2000, id),
    ]));
  }
  if (code === 1502) {
    assert.equal(offset, data.length);
    offset = undefined;
    releases++;
  } else if (code === 8) {
    assert.equal(offset, undefined);
    assert.equal(refreshes, writes);
    const expected = Buffer.from(row);
    expected.fill(0, 11, 35);
    expected.write(next, 11);
    assert.deepEqual(bytes, expected);
    bytes.copy(row);
    writes++;
  } else if (code === 1013) {
    assert.equal(++refreshes, writes);
  } else assert.equal(code, 1001);
  socket.write(peerPacket(2000, id));
}, { recordRequests: false });

const device = new TcpDevice({ host: peer.host, port: peer.port, allowUserRename: true, timeoutMs: 15000 });
const { signal } = new AbortController();
const start = performance.now();
function sample(stage) {
  global.gc?.();
  const { heapUsed, rss, arrayBuffers } = process.memoryUsage();
  console.log(JSON.stringify({
    stage, seconds: Math.round((performance.now() - start) / 1000), writes, previews, stale, largest, commands,
    wraps: Math.floor(commands / 65535), ranges, releases, refreshes, heapUsed, arrayBuffers, rss,
  }));
}
let nextSample = start + 60000;
let nextLarge = start;
try {
  sample('start');
  do {
    const now = performance.now();
    if (now >= nextLarge) {
      active = large;
      largest++;
      nextLarge = now + 900000;
    } else active = writes % 4 === 1 ? split : small;
    next = active.name === longName ? 'D' : longName;
    const user = { uid: active.uid, userId: String(active.uid + 10).padStart(9, '0'), name: next };
    const request = { ...user, layout: 'user72', expectedName: active.name, signal };
    const prior = writes;
    if (preview) {
      assert.deepEqual(await device.previewUserRename(request), { status: 'checked', hasNonzeroUserFlags: true });
      assert.equal(writes, prior);
      previews++;
    }
    assert.deepEqual(await device.renameUser(request), { status: 'renamed', user });
    active.name = next;
    if (prior % 50 === 0) {
      assert.deepEqual(await device.renameUser(request), { status: 'not-started', reason: 'name-mismatch' });
      stale++;
    }
    assert.equal(writes, prior + 1);
    assert.equal(refreshes, writes);
    assert.equal(offset, undefined);
    assert.equal(getEventListeners(signal, 'abort').length, 0);
    if (performance.now() >= nextSample) {
      sample('progress');
      nextSample += 60000;
    }
    await delay(interval);
  } while (performance.now() - start < seconds * 1000);
  await device.close();
  assert.equal(peer.connections, 1);
  sample('complete');
} finally {
  try {
    await device.close();
  } finally {
    await stopPeer();
  }
}
