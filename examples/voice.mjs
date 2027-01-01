// Source checkout only. Synthetic protocol replies, no audio or device endpoint.
import assert from 'node:assert/strict';
import { TcpDevice } from 'zkteco-protocol-ts';
import { loopback } from '../test/fixtures/loopback.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';
import { wire } from '../test/fixtures/session.js';

const request = peerPacket(1017, 1, Buffer.of(10, 0, 0, 0)).toString('hex');
const replies = new Map([
  [wire.connect, wire.ready],
  [request, peerPacket(2000, 1).toString('hex')],
  [wire.exit, wire.bye],
]);
let shutdown;
const peer = await loopback({ after: fn => { shutdown = fn; } }, (socket, hex) => {
  const response = replies.get(hex);
  if (!response) return socket.destroy();
  socket.write(response, 'hex');
});

const client = new TcpDevice({ host: peer.host, port: peer.port, allowVoicePlayback: true });
try {
  const result = await client.playVoice({ variant: 'index32le', index: 10 });
  assert.deepEqual(result, { status: 'acknowledged', audible: 'unverified' });
  console.log(result);
} finally {
  try {
    await client.close();
  } finally {
    await shutdown();
  }
}
assert.deepEqual(peer.requests, [...replies.keys()]);
