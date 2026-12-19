// A synthetic user and attendance record have two different kinds of ID.
import assert from 'node:assert/strict';
import { TcpDevice } from 'zkteco-protocol-ts';
import { loopback } from '../test/fixtures/loopback.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';
import { user72, attendance40 } from '../test/fixtures/records.js';
import { wire } from '../test/fixtures/session.js';

const replies = new Map([
  [wire.connect, Buffer.from(wire.ready, 'hex')],
  ['5050827d13000000df05ead9341201000109000500000000000000', peerPacket(1501, 1, user72())],
  ['5050827d13000000df05e9da34120200010d000000000000000000', peerPacket(1501, 2, attendance40())],
  [wire.exit3, Buffer.from(wire.bye3, 'hex')],
]);
let shutdown;
const peer = await loopback({ after: fn => { shutdown = fn; } }, (socket, request) => {
  const reply = replies.get(request);
  if (!reply) return socket.destroy();
  socket.write(reply);
});

const device = new TcpDevice({ host: peer.host, port: peer.port });
try {
  const [user] = await device.getUsers({ layout: 'user72' });
  const [record] = await device.getAttendance({ layout: 'attendance40' });
  assert.equal(record.uid, user.uid);
  assert.equal(record.userId, user.userId);
  assert.equal(record.userId, '000007');
  console.log({ user, record });
} finally {
  try {
    await device.close();
  } finally {
    await shutdown();
  }
}
assert.deepEqual(peer.requests, [...replies.keys()]);
