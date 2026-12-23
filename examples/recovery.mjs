// Loopback only. Deliberately interrupt delivery after the first event ACK.
import assert from 'node:assert/strict';
import { AttendanceWatch } from 'zkteco-protocol-ts';
import { loopback } from '../test/fixtures/loopback.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';
import { wire } from '../test/fixtures/session.js';

let shutdown;
const peer = await loopback({ after: fn => { shutdown = fn; } }, (socket, request, connection) => {
  if (request === wire.connect) return socket.write(wire.ready, 'hex');
  if (request === wire.register) {
    const data = Buffer.alloc(32);
    data.write('000007');
    data.set([2, 0, 24, 2, 29, 1, 2, 3], 24);
    return socket.write(Buffer.concat([Buffer.from(wire.bye1, 'hex'), peerPacket(500, 0, data, 1)]));
  }
  if (request === wire.eventAck) {
    if (connection === 1) socket.end();
    return;
  }
  if (request === wire.unregister) return socket.write(wire.bye, 'hex');
  if (request === wire.exit3) return socket.write(wire.bye3, 'hex');
  socket.destroy();
});

const watch = new AttendanceWatch({
  host: peer.host, port: peer.port, layout: 'event32', maxRetries: 1, initialDelayMs: 25,
  signal: AbortSignal.timeout(10000),
});
let received = 0;
let gaps = 0;
try {
  for await (const update of watch) {
    if (update.type === 'attendance') {
      // Repeated deliveries are possible. Keep identifiers out of diagnostics.
      console.log('Delivery', ++received);
      if (received === 2) break;
    } else {
      console.log(update);
      if (update.type === 'gap') gaps++;
    }
  }
  assert.equal(gaps, 1);
  assert.equal(received, 2);
  assert.equal(peer.requests.at(-1), wire.exit3);
} finally {
  try {
    await watch.close();
  } finally {
    await shutdown();
  }
}
