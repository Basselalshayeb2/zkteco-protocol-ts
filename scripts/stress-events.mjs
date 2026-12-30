// Optional loopback soak. No host argument, real device or retained event history.
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { AttendanceStream } from 'zkteco-protocol-ts';
import { loopback } from '../test/fixtures/loopback.js';
import { wire } from '../test/fixtures/session.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';

const seconds = Number(process.argv[2] ?? 10);
const intervalMs = Number(process.argv[3] ?? 25);
const duringClose = process.argv[4] === '--during-close';
if (process.argv.length > (duringClose ? 5 : 4) || !Number.isInteger(seconds) || seconds < 1 || seconds > 86400 ||
  !Number.isInteger(intervalMs) || intervalMs < 1 || intervalMs > 1000) {
  throw new RangeError('Expected seconds (1–86400) and interval milliseconds (1–1000), optionally --during-close');
}

const { register, unregister, eventAck } = wire;
let sent = 0;
let delivered = 0;
let acknowledged = 0;
let closingEvents = 0;
let maxBatchMs = 0;
let socket;
let peerClosed;
let stopPeer;
const peer = await loopback({ after: fn => { stopPeer = fn; } }, (client, hex) => {
  if (hex === wire.connect) return client.write(wire.ready, 'hex');
  if (hex === register) {
    socket = client;
    peerClosed = new Promise(resolve => client.once('close', resolve));
    return client.write(wire.bye1, 'hex');
  }
  if (hex === unregister || hex === wire.exit3) {
    const reply = hex === unregister ? wire.bye : wire.bye3;
    if (!duringClose) return client.write(reply, 'hex');
    // Keep shutdown events separate from the numbered delivery sequence.
    const extra = frame(999999999 - closingEvents++);
    return client.write(Buffer.concat([extra, Buffer.from(reply, 'hex')]));
  }
  assert.equal(hex, eventAck);
  acknowledged++;
}, { recordRequests: false });

const start = performance.now();
const controller = new AbortController();
const watchdog = setTimeout(() => {
  controller.abort();
  socket?.destroy();
}, seconds * 1000 + 30000);
function sample(stage) {
  global.gc?.();
  const { heapUsed, rss } = process.memoryUsage();
  console.log(JSON.stringify({
    stage, seconds: Math.round((performance.now() - start) / 1000),
    sent, delivered, closingEvents, acknowledged, connections: peer.connections, sockets: peer.sockets.size,
    maxBatchMs: Math.round(maxBatchMs), heapUsed, rss,
    listeners: getEventListeners(controller.signal, 'abort').length,
  }));
}

function frame(index) {
  const data = Buffer.alloc(32);
  data.write(String(index).padStart(9, '0'));
  data.set([1, 0, 24, 2, 29, 10, 20, 30], 24);
  return peerPacket(500, 0, data, 1);
}

let stream;
async function closeAndCheck() {
  await stream.close();
  // Local close can settle before the loopback peer processes the final ACK.
  await peerClosed;
  assert.equal(controller.signal.aborted, false, 'Event soak exceeded its deadline');
  assert.equal(delivered, sent);
  assert.equal(closingEvents, duringClose ? 2 * peer.connections : 0);
  assert.equal(acknowledged, sent + closingEvents);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
}

try {
  sample('start');
  let nextSample = start + 300000;
  let reopenAt = start;
  let batch = 0;
  while (performance.now() - start < seconds * 1000) {
    if (performance.now() >= reopenAt) {
      if (stream) await closeAndCheck();
      stream = await AttendanceStream.open({
        host: peer.host, port: peer.port, layout: 'event32', capacity: 32, signal: controller.signal,
      });
      reopenAt = performance.now() + Math.min(900000, seconds * 250);
    }
    const bytes = Buffer.concat(Array.from({ length: 8 }, () => frame(sent++)));
    const split = 1 + (batch++ % (bytes.length - 1));
    const before = performance.now();
    socket.write(bytes.subarray(0, split));
    socket.write(bytes.subarray(split));
    while (delivered < sent) {
      const { value, done } = await stream.next();
      assert.equal(done, false);
      assert.equal(value.userId, String(delivered).padStart(9, '0'));
      delivered++;
    }
    maxBatchMs = Math.max(maxBatchMs, performance.now() - before);
    if (performance.now() >= nextSample) {
      sample('running');
      nextSample += 300000;
    }
    await sleep(intervalMs);
  }
  await closeAndCheck();
} finally {
  clearTimeout(watchdog);
  controller.abort();
  await stopPeer();
}
assert.equal(peer.sockets.size, 0);
sample('finished');
