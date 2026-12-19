import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeDeviceTime, readDeviceTimeValue } from '../dist/protocol/device-time.js';

// Fixed synthetic examples from E001 and E004. These values count encoded
// slots, so elapsed seconds from a Gregorian calendar would be misleading.
const vectors = [
  // Wire bytes, unsigned value, [year, month, day, hour, minute, second]
  [[0x00, 0x00, 0x00, 0x00], 0, [2000, 1, 1, 0, 0, 0]],
  [[0x7f, 0x51, 0x01, 0x00], 86_399, [2000, 1, 1, 23, 59, 59]],
  [[0x80, 0x51, 0x01, 0x00], 86_400, [2000, 1, 2, 0, 0, 0]],
  [[0x80, 0xde, 0x28, 0x00], 2_678_400, [2000, 2, 1, 0, 0, 0]],
  [[0x80, 0xc8, 0x4d, 0x00], 5_097_600, [2000, 2, 29, 0, 0, 0]],
  [[0x00, 0x1a, 0x4f, 0x00], 5_184_000, [2000, 2, 30, 0, 0, 0]],
  [[0xff, 0xbc, 0x51, 0x00], 5_356_799, [2000, 2, 31, 23, 59, 59]],
  [[0x00, 0xbd, 0x51, 0x00], 5_356_800, [2000, 3, 1, 0, 0, 0]],
  [[0x8b, 0xcb, 0x51, 0x00], 5_360_523, [2000, 3, 1, 1, 2, 3]],
  [[0xff, 0x6d, 0xea, 0x01], 32_140_799, [2000, 12, 31, 23, 59, 59]],
  [[0x00, 0x6e, 0xea, 0x01], 32_140_800, [2001, 1, 1, 0, 0, 0]],
  [[0x00, 0x8a, 0xa8, 0xbd], 3_181_939_200, [2099, 1, 1, 0, 0, 0]],
  [[0xff, 0xf7, 0x92, 0xbf], 3_214_079_999, [2099, 12, 31, 23, 59, 59]],
  [[0x00, 0xf8, 0x92, 0xbf], 3_214_080_000, [2100, 1, 1, 0, 0, 0]],
  [[0xff, 0xff, 0xff, 0xff], 4_294_967_295, [2133, 8, 18, 6, 28, 15]],
];

for (const [bytes, value, fields] of vectors) {
  const [year, month, day, hour, minute, second] = fields;
  test(`decodes ${value} as ${year}-${month}-${day} ${hour}:${minute}:${second}`, () => {
    const payload = Uint8Array.from(bytes);
    assert.equal(readDeviceTimeValue(payload), value);
    assert.deepEqual(decodeDeviceTime(payload), { year, month, day, hour, minute, second });
  });
}

test('reads only the selected bytes of a larger buffer', () => {
  const bytes = Uint8Array.of(0xaa, 0x8b, 0xcb, 0x51, 0x00, 0xff);
  const payload = bytes.subarray(1, 5);
  assert.equal(readDeviceTimeValue(payload), 5_360_523);
  assert.deepEqual(decodeDeviceTime(payload), {
    year: 2000, month: 3, day: 1, hour: 1, minute: 2, second: 3,
  });
});

for (const length of [0, 1, 2, 3, 5, 6]) {
  test(`rejects a payload of ${length} bytes`, () => {
    const bytes = Uint8Array.of(0x8b, 0xcb, 0x51, 0x00, 0xff, 0xaa);
    const payload = bytes.subarray(0, length);
    assert.throws(() => readDeviceTimeValue(payload), RangeError);
    assert.throws(() => decodeDeviceTime(payload), RangeError);
  });
}
