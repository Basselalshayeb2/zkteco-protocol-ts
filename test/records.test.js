import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TextDecoder } from 'node:util';
import { decodeUsers, decodeAttendance, RecordFormatError } from 'zkteco-protocol-ts/core';
import { InvalidDeviceTimeError } from 'zkteco-protocol-ts';
import { parseUsers, parseAttendance } from '../dist/sdk/records.js';
import { user72, attendance40 } from './fixtures/records.js';

const time = { year: 2000, month: 3, day: 1, hour: 1, minute: 2, second: 3 };

test('user72 separates identifiers and copies only the name into private storage', () => {
  const input = user72();
  const [record] = decodeUsers(input, 'user72');
  input.fill(0);
  assert.deepEqual(record, { uid: 0x1234, userId: '000007', nameBytes: Uint8Array.of(68, 101, 109, 111) });
  assert.equal(record.nameBytes.buffer.byteLength, 4);
});

test('user28 numeric external ID is unsigned and independent of UID', () => {
  const input = Buffer.alloc(32);
  input.writeUInt32LE(28);
  input.writeUInt16LE(9, 4);
  input.write('A', 12);
  input.writeUInt32LE(0xffffffff, 28);
  assert.deepEqual(decodeUsers(input, 'user28'), [
    { uid: 9, userId: '4294967295', nameBytes: Uint8Array.of(65) },
  ]);
});

test('full-width IDs, empty IDs and NUL padding survive without fallback', () => {
  const input = user72();
  input.write('000123456789012345678901', 52);
  assert.equal(decodeUsers(input, 'user72')[0].userId, '000123456789012345678901');
  input[52] = 0;
  assert.equal(decodeUsers(input, 'user72')[0].userId, '');
  input[52] = 0xff;
  assert.throws(() => decodeUsers(input, 'user72'), RecordFormatError);
});

test('SDK decodes multibyte names strictly and allows explicit legacy name encodings', () => {
  const input = user72();
  input.write('مثال', 15);
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  assert.equal(parseUsers(input, 'user72', utf8)[0].name, 'مثال');
  input.set([0xc9, 0], 15);
  assert.throws(() => parseUsers(input, 'user72', utf8), RecordFormatError);
  assert.equal(parseUsers(input, 'user72', new TextDecoder('windows-1252', { fatal: true }))[0].name, 'É');
});

test('attendance40 preserves both identifiers, raw flags and unaligned time across rows', () => {
  const row = attendance40().subarray(4);
  const input = Buffer.concat([Buffer.of(0, 80, 0, 0, 0), row, row]).subarray(1);
  input[4 + 40 + 31] = 0xab;
  const first = { uid: 0x1234, userId: '000007', verification: 2, time, punch: 1 };
  assert.deepEqual(decodeAttendance(input, 'attendance40'), [first, { ...first, punch: 0xab }]);
});

test('short attendance layouts never manufacture a missing identifier', () => {
  const a = Buffer.from('080000003412028bcb510001', 'hex');
  const b = Buffer.from('10000000ffffffff8bcb51000201000000000000', 'hex');
  assert.deepEqual(decodeAttendance(a, 'attendance8'), [{ uid: 0x1234, verification: 2, time, punch: 1 }]);
  assert.deepEqual(decodeAttendance(b, 'attendance16'), [{ userId: '4294967295', verification: 2, time, punch: 1 }]);
});

test('SDK rejects an impossible attendance time with the original fields', () => {
  const input = attendance40();
  input.set([0, 0x1a, 0x4f, 0], 31);
  assert.equal(decodeAttendance(input, 'attendance40')[0].time.day, 30);
  assert.throws(() => parseAttendance(input, 'attendance40'), InvalidDeviceTimeError);
});

test('requires a valid length prefix, explicit layout, complete rows and bounded counts', () => {
  assert.deepEqual(decodeAttendance(Buffer.alloc(4), 'attendance40'), []);
  assert.deepEqual(decodeUsers(Buffer.alloc(4), 'user72'), []);
  assert.throws(() => decodeUsers(user72(), 'guess'), RecordFormatError);
  assert.throws(() => decodeAttendance(attendance40(), 'guess'), RecordFormatError);
  for (const bad of [Buffer.alloc(3), user72().subarray(0, -1), Buffer.alloc(5), Buffer.alloc(4, 255)]) {
    assert.throws(() => decodeUsers(bad, 'user72'), RecordFormatError);
  }
  const oversized = Buffer.alloc(800012);
  oversized.writeUInt32LE(800008);
  assert.throws(() => decodeAttendance(oversized, 'attendance8'), RecordFormatError);
  assert.throws(() => decodeUsers(user72(), 'user28'), RecordFormatError);
});
