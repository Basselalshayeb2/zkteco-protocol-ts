// Synthetic loopback only. No configuration or external endpoint.
import assert from 'node:assert/strict';
import { TcpDevice } from 'zkteco-protocol-ts';
import { loopback } from '../test/fixtures/loopback.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';
import { user72 } from '../test/fixtures/records.js';

let shutdown;
let writes = 0;
const peer = await loopback({ after: fn => { shutdown = fn; } }, (socket, hex) => {
  const request = Buffer.from(hex, 'hex');
  const code = request.readUInt16LE(8);
  const id = request.readUInt16LE(14);
  if (code === 50) {
    const capacity = Buffer.alloc(80);
    capacity.writeUInt32LE(writes, 16);
    capacity.writeUInt32LE(10, 60);
    capacity.writeUInt32LE(10 - writes, 72);
    return socket.write(peerPacket(2000, id, capacity));
  }
  if (code === 1503) return socket.write(peerPacket(1501, id, writes ? user72() : Buffer.alloc(4)));
  if (code === 8) {
    assert.deepEqual(request.subarray(16), user72().subarray(4));
    writes++;
  } else if (![1000, 1001, 1013].includes(code)) {
    return socket.destroy();
  }
  socket.write(peerPacket(2000, id));
});

const device = new TcpDevice({ host: peer.host, port: peer.port, allowUserCreation: true });
try {
  const input = { layout: 'user72', uid: 4660, userId: '000007', name: 'Demo' };
  const first = await device.createUser(input);
  assert.equal(first.status, 'created');
  console.log(first.status);
  const second = await device.createUser({ ...input, name: 'Changed' });
  assert.deepEqual(second, { status: 'not-started', reason: 'already-exists' });
  assert.equal(writes, 1);
  console.log(second.status, second.reason);
} finally {
  try {
    await device.close();
  } finally {
    await shutdown();
  }
}
