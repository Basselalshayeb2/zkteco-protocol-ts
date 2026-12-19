import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checksum16 } from '../dist/protocol/checksum.js';
import { decodePacket, encodePacket } from '../dist/protocol/packet.js';

test('checksums little-endian words, including odd lengths and repeated carries', () => {
  assert.equal(checksum16(new Uint8Array()), 0xffff);
  assert.equal(checksum16(Uint8Array.of(0x01)), 0xfffe);
  assert.equal(checksum16(Uint8Array.of(0x00, 0x01)), 0xfeff);
  assert.equal(checksum16(Uint8Array.of(0xff, 0xff)), 0);
  const input = Uint8Array.of(0xaa, 0xff, 0xff, 0x01, 0x00, 0xff, 0xff, 0xbb);
  assert.equal(checksum16(input.subarray(1, 7)), 0xfffe);
  assert.equal(checksum16(Uint8Array.of(0xff, 0xff, 0x01)), 0xfffe);
});

// E008 fixed wire examples. The extra odd byte exercises arithmetic only.
const vectors = [
  ['carry', 0xfffe, 5, [], [0xc9, 0, 0x32, 0xff, 0xfe, 0xff, 5, 0]],
  ['odd byte', 0x1234, 5, [1], [0xc9, 0, 0xfc, 0xec, 0x34, 0x12, 5, 0, 1]],
  ['wrapped ID', 0x1234, 0, [], [0xc9, 0, 0x02, 0xed, 0x34, 0x12, 0, 0]],
  ['zero checksum', 0x1234, 0xed02, [], [0xc9, 0, 0, 0, 0x34, 0x12, 0x02, 0xed]],
];

for (const [label, sessionId, replyId, data, wire] of vectors) {
  test(`matches E008 for ${label}`, () => {
    const packet = { code: 201, sessionId, replyId, data: Uint8Array.from(data) };
    const expected = Uint8Array.from(wire);
    assert.deepEqual(encodePacket(packet), expected);
    assert.deepEqual(decodePacket(expected), { status: 'valid', packet });
    assert.deepEqual(expected, Uint8Array.from(wire));
  });
}

test('rejects every single-bit change in the E002 reply', () => {
  const reply = Uint8Array.of(0xd0, 7, 0x1a, 0x1a, 0x34, 0x12, 5, 0, 0x8b, 0xcb, 0x51, 0);
  for (let bit = 0; bit < reply.length * 8; bit++) {
    const changed = reply.slice();
    changed[Math.floor(bit / 8)] ^= 1 << (bit % 8);
    const result = decodePacket(changed);
    assert.equal(result.status, 'invalid');
    assert.equal(result.reason, 'bad-checksum');
  }
});

test('requires the exact zero checksum when the other words sum to 0xffff', () => {
  const bytes = Uint8Array.of(0xc9, 0, 0xff, 0xff, 0x34, 0x12, 0x02, 0xed);
  assert.deepEqual(decodePacket(bytes), {
    status: 'invalid', reason: 'bad-checksum', expected: 0, received: 0xffff,
  });
});

test('decodes an offset view without modifying or retaining caller storage', () => {
  const input = Uint8Array.of(0xaa, 0xc9, 0, 0xfc, 0xec, 0x34, 0x12, 5, 0, 1, 0xbb);
  const original = input.slice();
  const result = decodePacket(input.subarray(1, 10));
  assert.equal(result.status, 'valid');
  assert.deepEqual(input, original);
  input.fill(0);
  assert.deepEqual(result.packet.data, Uint8Array.of(1));
});

test('rejects out-of-range fields before integer coercion', () => {
  const base = { code: 201, sessionId: 0x1234, replyId: 5, data: new Uint8Array() };
  for (const field of ['code', 'sessionId', 'replyId']) {
    for (const value of [-1, 65536, 1.5, NaN, Infinity]) {
      assert.throws(() => encodePacket({ ...base, [field]: value }), RangeError);
    }
  }
});

test('bounds the inner packet before processing the checksum', () => {
  for (const length of [0, 7, 13]) {
    assert.deepEqual(decodePacket(new Uint8Array(length)), {
      status: 'invalid', reason: 'bad-length', length,
    });
  }
  assert.throws(() => encodePacket({
    code: 201, sessionId: 0x1234, replyId: 5, data: new Uint8Array(5),
  }), RangeError);
});
