import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice, RecordFormatError } from 'zkteco-protocol-ts';
import { encodeUser72 } from 'zkteco-protocol-ts/core';
import { loopback } from './fixtures/loopback.js';

const fields = { uid: 4660, userId: '000007', nameBytes: Buffer.from('Demo') };
const input = { uid: 4660, userId: '000007', name: 'Demo', layout: 'user72' };

test('ordinary user row matches the synthetic pyzk 0.9 set_user payload in E033', () => {
  const hex = '341200000000000000000044656d6f000000000000000000000000000000000000000000000000000000000000000000303030303037000000000000000000000000000000000000';
  assert.equal(Buffer.from(encodeUser72(fields)).toString('hex'), hex);
});

test('the maximum name and PIN fit without truncating, borrowing or populating other fields', () => {
  const nameBytes = new Uint8Array(26).fill(65).subarray(1, 25);
  const bytes = encodeUser72({ uid: 65535, userId: '000000007', nameBytes });
  nameBytes.fill(66);
  const expected = Buffer.alloc(72);
  expected.writeUInt16LE(65535);
  expected.fill(65, 11, 35);
  expected.write('000000007', 48);
  assert.deepEqual(Buffer.from(bytes), expected);
});

test('the core refuses an invalid UID, nondecimal PIN or unsupported name bytes', () => {
  for (const uid of [0, -1, 65536, 1.5, '1', NaN]) {
    assert.throws(() => encodeUser72({ ...fields, uid }), RecordFormatError);
  }
  for (const userId of ['', 7, '0000000000', '1\0', '1\n', '007 ', 'A']) {
    assert.throws(() => encodeUser72({ ...fields, userId }), RecordFormatError);
  }
  for (const nameBytes of [[65], Uint8Array.of(1, 0), new Uint8Array(), new Uint8Array(25).fill(65)]) {
    assert.throws(() => encodeUser72({ ...fields, nameBytes }), RecordFormatError);
  }
});

test('creation requires explicit opt-in and valid input before making any connection', async t => {
  const peer = await loopback(t, () => assert.fail('unexpected packet'));
  const { host, port } = peer;
  const readOnly = new TcpDevice({ host, port });
  await assert.rejects(readOnly.createUser(input), { code: 'writes-disabled' });
  await readOnly.close();
  assert.throws(() => new TcpDevice({ host, port, allowUserCreation: 'true' }), TypeError);
  const client = new TcpDevice({ host, port, allowUserCreation: true });
  for (const options of [{ layout: 'user28' }, { signal: {} }, { role: 14 }, { password: 'x' }, { card: 1 }]) {
    await assert.rejects(client.createUser({ ...input, ...options }), TypeError);
  }
  for (const name of ['', ' ', 'X\n', 'A'.repeat(25), 'Δ', 'A\0B', 7]) {
    await assert.rejects(client.createUser({ ...input, name }), RecordFormatError);
  }
  await assert.rejects(client.createUser({ ...input, signal: AbortSignal.abort() }), { code: 'cancelled' });
  await client.close();
  await assert.rejects(client.createUser(input), { code: 'closed' });
  assert.equal(peer.connections, 0);
});
