import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice, RecordFormatError } from 'zkteco-protocol-ts';
import { inspectRecordLayout } from 'zkteco-protocol-ts/core';
import { peerPacket } from './fixtures/peer-packet.js';
import { loopback } from './fixtures/loopback.js';

function dataset(n) {
  const b = Buffer.alloc(n + 4, 0xfd);
  b.writeUInt32LE(n);
  return b;
}

test('the same length can imply different widths depending on the independent count', () => {
  for (const [kind, size, counts] of [
    ['attendance', 80, [[2, 'attendance40'], [5, 'attendance16'], [10, 'attendance8']]],
    ['users', 504, [[7, 'user72'], [18, 'user28']]],
  ]) {
    const bytes = dataset(size);
    for (const [count, layout] of counts) {
      assert.deepEqual(inspectRecordLayout(bytes, kind, count), { status: 'candidate', layout });
    }
  }
});

test('reject malformed framing and invalid input, distinguish missing or conflicting evidence', () => {
  for (const bytes of [Buffer.alloc(3), dataset(28).subarray(0, 31), dataset(4194301)]) {
    assert.throws(() => inspectRecordLayout(bytes, 'users', 1), RecordFormatError);
  }
  assert.throws(() => inspectRecordLayout(dataset(0), 'other', 0), TypeError);
  for (const n of [-1, NaN, 1.5, '1', 4294967296]) {
    assert.throws(() => inspectRecordLayout(dataset(8), 'attendance', n), RangeError);
  }
  for (const [size, count, reason] of [[0, 0, 'empty'], [8, 0, 'count-mismatch'],
    [0, 1, 'count-mismatch'], [40, 3, 'count-mismatch'], [24, 1, 'unsupported-width'],
    [800008, 100001, 'row-limit']]) {
    assert.deepEqual(inspectRecordLayout(dataset(size), 'attendance', count), { status: 'inconclusive', reason });
  }
  assert.equal(inspectRecordLayout(dataset(800000), 'attendance', 100000).layout, 'attendance8');
});

async function setup(t, { kind = 'users', counts = [1, 1], bytes = dataset(72), buffered = false, onRead } = {}) {
  let client;
  t.after(() => client?.close());
  const commands = [];
  let reports = 0;
  const peer = await loopback(t, (socket, hex) => {
    const frame = Buffer.from(hex, 'hex');
    const code = frame.readUInt16LE(8);
    const id = frame.readUInt16LE(14);
    commands.push(code);
    const send = (payload, response = 2000) => socket.write(peerPacket(response, id, payload));
    if (code === 50) {
      const count = counts[reports++];
      const info = Buffer.alloc(80);
      info.writeUInt32LE(count, kind === 'users' ? 16 : 32);
      info.writeUInt32LE(200000, kind === 'users' ? 60 : 64);
      info.writeUInt32LE(Math.max(0, 200000 - count), kind === 'users' ? 72 : 76);
      return send(info);
    }
    if (code === 1503) {
      assert.equal(frame[17], kind === 'users' ? 9 : 13);
      if (onRead) return onRead();
      if (!buffered) return send(bytes, 1501);
      const offer = Buffer.alloc(13);
      offer.writeUInt32LE(bytes.length, 1);
      offer.writeUInt32LE(bytes.length, 5);
      return send(offer);
    }
    if (code === 1504) return send(bytes, 1501);
    assert.ok([1000, 1001, 1502].includes(code));
    send();
  });
  client = new TcpDevice({ host: peer.host, port: peer.port });
  return { client, commands, peer };
}

test('direct inspection returns only a width candidate and leaves reads explicit', async t => {
  const { client, commands } = await setup(t);
  const request = { dataset: 'users' };
  const pending = client.inspectRecordLayout(request);
  request.dataset = 'attendance';
  await assert.rejects(client.getTime(), { code: 'busy' });
  assert.deepEqual(await pending, { status: 'candidate', layout: 'user72' });
  await assert.rejects(client.getUsers({}), TypeError);
  await client.close();
  assert.deepEqual(commands, [1000, 50, 1503, 50, 1001]);
});

test('release the buffer before checking the count again, flag concurrent changes', async t => {
  const { client, commands } = await setup(t, { kind: 'attendance', counts: [2, 3], bytes: dataset(80), buffered: true });
  assert.deepEqual(await client.inspectRecordLayout({ dataset: 'attendance' }),
    { status: 'inconclusive', reason: 'count-changed' });
  await client.close();
  assert.deepEqual(commands, [1000, 50, 1503, 1504, 1502, 50, 1001]);
});

test('skip transfers on empty, oversized or inconsistent initial counts', async t => {
  for (const [count, reason] of [[0, 'empty'], [100001, 'row-limit'], [200001, 'inconsistent-capacity']]) {
    const { client, commands } = await setup(t, { counts: [count] });
    assert.deepEqual(await client.inspectRecordLayout({ dataset: 'users' }), { status: 'inconclusive', reason });
    await client.close();
    assert.deepEqual(commands, [1000, 50, 1001]);
  }
});

test('reject invalid selection before connecting and cancel in flight without retry', async t => {
  const controller = new AbortController();
  const { client, peer, commands } = await setup(t, { onRead: () => controller.abort() });
  await assert.rejects(client.inspectRecordLayout({ dataset: ['users'] }), TypeError);
  assert.equal(peer.connections, 0);
  await assert.rejects(client.inspectRecordLayout({ dataset: 'users', signal: controller.signal }), { code: 'cancelled' });
  assert.deepEqual(commands, [1000, 50, 1503]);
  assert.equal(peer.connections, 1);
});

test('a later impossible counter invalidates a plausible width', async t => {
  const { client } = await setup(t, { counts: [1, 200001] });
  assert.deepEqual(await client.inspectRecordLayout({ dataset: 'users' }),
    { status: 'inconclusive', reason: 'inconsistent-capacity' });
});

test('bad prefix in a buffered transfer is reported only after releasing the buffer', async t => {
  const { client, commands } = await setup(t, { bytes: dataset(72).subarray(0, 75), buffered: true });
  await assert.rejects(client.inspectRecordLayout({ dataset: 'users' }), RecordFormatError);
  await client.close();
  assert.deepEqual(commands, [1000, 50, 1503, 1504, 1502, 1001]);
});
