// Synthetic loopback only. No configuration or external endpoint.
import assert from 'node:assert/strict';
import { TcpDevice } from 'zkteco-protocol-ts';
import { loopback } from '../test/fixtures/loopback.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';
import { user72 } from '../test/fixtures/records.js';

const mode = process.argv[2];
if (process.argv.length > 3 || ![undefined, '--preview', '--rename', '--review'].includes(mode)) {
  throw new Error('Use no option, --preview, --rename or --review');
}
const preview = mode === '--preview';
const rename = mode === '--rename';
const review = mode === '--review';
let delayedRow;
let directory = preview || rename ? user72() : Buffer.alloc(4);
if (rename) directory[4 + 39] = 7;
if (preview) directory[4 + 2] = 14;

let shutdown;
let writes = 0;
const peer = await loopback({ after: fn => { shutdown = fn; } }, (socket, hex) => {
  const request = Buffer.from(hex, 'hex');
  const code = request.readUInt16LE(8);
  const id = request.readUInt16LE(14);
  if (preview) assert.ok([1000, 1001, 50, 1503].includes(code), 'Unexpected preview command');
  if (code === 50) {
    const capacity = Buffer.alloc(80);
    const count = directory.length > 4 ? 1 : 0;
    capacity.writeUInt32LE(count, 16);
    capacity.writeUInt32LE(10, 60);
    capacity.writeUInt32LE(10 - count, 72);
    return socket.write(peerPacket(2000, id, capacity));
  }
  if (code === 1503) return socket.write(peerPacket(1501, id, directory));
  if (code === 8) {
    const expected = user72();
    if (rename) {
      expected.fill(0, 4 + 11, 4 + 35);
      expected.write('D', 4 + 11);
      expected[4 + 39] = 7;
    }
    assert.deepEqual(request.subarray(16), expected.subarray(4));
    writes++;
    if (review) {
      delayedRow = expected;
      return socket.end(); // Lose the write reply before the synthetic store commits.
    }
    directory = expected;
  } else if (![1000, 1001, 1013].includes(code)) {
    return socket.destroy();
  }
  socket.write(peerPacket(2000, id));
});

const device = new TcpDevice({
  host: peer.host, port: peer.port, allowUserCreation: !preview && !rename, allowUserRename: rename,
});
try {
  const input = { layout: 'user72', uid: 4660, userId: '000007', name: 'Demo' };
  const change = { ...input, expectedName: input.name, name: 'D' };
  if (preview) {
    const creation = await device.previewUserCreation({ ...input, uid: 3, userId: '000009' });
    const update = await device.previewUserRename(change);
    for (const result of [creation, update]) {
      assert.deepEqual(result, { status: 'checked', hasNonzeroUserFlags: true });
    }
    console.log('Creation and rename checked. Nonzero flags detected. No writes or refresh sent.');
  } else if (review) {
    const result = await device.createUser(input);
    assert.deepEqual(result, { status: 'unknown', stage: 'write', reason: 'disconnected' });
    console.log('Connection lost during write. Outcome', result.status);
    const read = () => device.getUsers({ layout: 'user72' });
    const checkBlock = async () => {
      const check = await device.previewUserCreation(input);
      assert.deepEqual(check, { status: 'not-started', reason: 'review-required' });
    };
    assert.deepEqual(await read(), []);
    await checkBlock();
    console.log('First read is empty. Review still required.');

    // Only the test peer controls this step. No client command triggers the save.
    directory = delayedRow;
    const { uid, userId, name } = input;
    assert.deepEqual(await read(), [{ uid, userId, name }]);
    await checkBlock();
    assert.equal(peer.connections, 2);
    console.log('Later read matches. Review still required. One write sent.');
  } else if (rename) {
    const first = await device.renameUser(change);
    assert.equal(first.status, 'renamed');
    console.log(first.status);
    const stale = await device.renameUser({ ...change, name: 'Changed' });
    assert.deepEqual(stale, { status: 'not-started', reason: 'name-mismatch' });
    console.log(stale.status, stale.reason);
  } else {
    const first = await device.createUser(input);
    assert.equal(first.status, 'created');
    console.log(first.status);
    const second = await device.createUser({ ...input, name: 'Changed' });
    assert.deepEqual(second, { status: 'not-started', reason: 'already-exists' });
    console.log(second.status, second.reason);
  }
  assert.equal(writes, preview ? 0 : 1);
} finally {
  try {
    await device.close();
  } finally {
    await shutdown();
  }
}
