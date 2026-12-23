// Source checkout only. All data is synthetic and the peer binds to IPv4 loopback.
import assert from 'node:assert/strict';
import { TcpDevice } from 'zkteco-protocol-ts';
import { loopback } from '../test/fixtures/loopback.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';
import { wire } from '../test/fixtures/session.js';

const counts = Buffer.alloc(80);
counts.writeUInt32LE(12, 16);
counts.writeUInt32LE(100, 60);
counts.writeUInt32LE(88, 72);
const replies = new Map([
  [wire.connect, Buffer.from(wire.ready, 'hex')],
  [peerPacket(1100, 1).toString('hex'), peerPacket(2000, 1, Buffer.from('Lab 1.0\0'))],
  [peerPacket(11, 2, Buffer.from('~DeviceName\0')).toString('hex'), peerPacket(2000, 2, Buffer.from('~DeviceName=Lab\0'))],
  [peerPacket(11, 3, Buffer.from('~Platform\0')).toString('hex'), peerPacket(2000, 3, Buffer.from('Sample\0'))],
  [peerPacket(11, 4, Buffer.from('~SerialNumber\0')).toString('hex'), peerPacket(2000, 4, Buffer.from('000042\0'))],
  [peerPacket(50, 5).toString('hex'), peerPacket(2000, 5, counts)],
  [peerPacket(1001, 6).toString('hex'), peerPacket(2000, 6)],
]);
let shutdown;
const peer = await loopback({ after: fn => { shutdown = fn; } }, (socket, request) => {
  const reply = replies.get(request);
  if (!reply) return socket.destroy();
  socket.write(reply);
});

const device = new TcpDevice({ host: peer.host, port: peer.port });
try {
  const firmware = await device.getFirmwareVersion();
  const name = await device.getDeviceName();
  const platform = await device.getPlatform();
  // Only request a serial when needed. Never print it in diagnostic logs.
  const serial = await device.getSerialNumber();
  const { users } = await device.getDeviceCapacity();
  assert.ok(serial === '000042', 'Unexpected synthetic serial');
  assert.deepEqual(users, { count: 12, capacity: 100, remaining: 88 });
  console.log({ firmware, name, platform, users });
} finally {
  try {
    await device.close();
  } finally {
    await shutdown();
  }
}
assert.deepEqual(peer.requests, [...replies.keys()]);
