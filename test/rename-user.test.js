import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice, RecordFormatError } from 'zkteco-protocol-ts';
import { replaceUserName72 } from 'zkteco-protocol-ts/core';
import { loopback } from './fixtures/loopback.js';

const input = { uid: 4660, userId: '000007', expectedName: 'Demo', name: 'D', layout: 'user72' };

test('replaceUserName72 changes only bytes 11 through 34 and never aliases a Buffer view', () => {
  for (const group of [0, 1, 7]) {
    const storage = Buffer.from(Array.from({ length: 76 }, (_, i) => i + 128));
    const row = storage.subarray(4);
    row[39] = group;
    const original = Buffer.from(storage);
    for (let size = 1; size <= 24; size++) {
      const expected = Buffer.from(row);
      expected.fill(0, 11, 35);
      // The input name can overlap the old name field.
      row.copy(expected, 11, 10, 10 + size);
      const result = replaceUserName72(row, row.subarray(10, 10 + size));
      assert.deepEqual(Buffer.from(result), expected);
      result.fill(0);
      assert.deepEqual(storage, original);
    }
  }
});

test('the core refuses a prefixed or partial row, empty, NUL or overlong byte names', () => {
  for (const row of [new Uint8Array(71), new Uint8Array(76), Array(72)]) {
    assert.throws(() => replaceUserName72(row, Uint8Array.of(65)), RecordFormatError);
  }
  for (const bytes of [[], new Uint8Array(), Uint8Array.of(65, 0), new Uint8Array(25).fill(65)]) {
    assert.throws(() => replaceUserName72(new Uint8Array(72), bytes), RecordFormatError);
  }
});

test('each write permission is independent and malformed renames never connect', async t => {
  const peer = await loopback(t, () => assert.fail('unexpected packet'));
  const { host, port } = peer;
  for (const options of [{}, { allowUserCreation: true }]) {
    const client = new TcpDevice({ host, port, ...options });
    await assert.rejects(client.renameUser(input), { code: 'writes-disabled' });
    await client.close();
  }
  assert.throws(() => new TcpDevice({ host, port, allowUserRename: 1 }), TypeError);
  const client = new TcpDevice({ host, port, allowUserRename: true });
  await assert.rejects(client.createUser({ layout: 'user72', uid: 1, userId: '2', name: 'A' }),
    { code: 'writes-disabled' });
  for (const change of [{ layout: 'user28' }, { signal: {} }, { role: 14 }, { password: 'x' }, { card: 1 }]) {
    await assert.rejects(client.renameUser({ ...input, ...change }), TypeError);
  }
  for (const change of [{ expectedName: undefined }, { expectedName: 'X\n' }, { expectedName: 'X'.repeat(25) },
    { expectedName: 'Δ' }, { uid: 0 }, { userId: '0x1' }, { name: ' ' }, { name: 'Δ' }, { name: 'A\0B' }]) {
    await assert.rejects(client.renameUser({ ...input, ...change }), RecordFormatError);
  }
  await assert.rejects(client.renameUser({ ...input, signal: AbortSignal.abort() }), { code: 'cancelled' });
  await client.close();
  await assert.rejects(client.renameUser(input), { code: 'closed' });
  assert.equal(peer.connections, 0);
});
