import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checksum16, decodeDeviceTime, decodePacket, encodePacket, encodeTcpFrame, readTcpFrame, replaceUserName72,
} from 'zkteco-protocol-ts/core';
import { PacketReader } from '../dist/session/packet-reader.js';
import { peerPacket } from './fixtures/peer-packet.js';

// Keep failures reproducible. A case number plus its initial seed is sufficient.
function generator(seed) {
  let state = seed;
  return limit => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % limit;
  };
}

test('seed 0x720039: rename preserves every flag and group byte pair in opaque records', () => {
  const random = generator(0x720039);
  const input = Buffer.alloc(80);
  const name = new Uint8Array(24);
  for (let pair = 0; pair <= 0xffff; pair++) {
    for (let i = 0; i < input.length; i++) input[i] = random(256);
    for (let i = 0; i < name.length; i++) name[i] = 1 + random(255);
    const start = random(9);
    const row = input.subarray(start, start + 72);
    row[2] = pair >>> 8;
    row[39] = pair & 0xff;
    const before = Buffer.from(input);
    const length = pair % 24 + 1;
    const expected = Buffer.concat([
      row.subarray(0, 11), name.subarray(0, length), Buffer.alloc(24 - length), row.subarray(35),
    ]);
    const result = replaceUserName72(row, name.subarray(0, length));
    assert.ok(expected.equals(result), 'altered row, pair ' + pair);
    assert.ok(before.equals(input), 'mutated input, pair ' + pair);
  }
});

test('seed 0x5eed1234: 10,000 calendar tuples match independent forward arithmetic', () => {
  const random = generator(0x5eed1234);
  const payload = Buffer.alloc(4);
  for (let i = 0; i < 10_000; i++) {
    const year = 2000 + random(100);
    const month = random(12) + 1;
    const day = random(31) + 1;
    const hour = random(24);
    const minute = random(60);
    const second = random(60);
    const slots = (year - 2000) * 372 + (month - 1) * 31 + day - 1;
    payload.writeUInt32LE(slots * 86400 + hour * 3600 + minute * 60 + second);
    assert.deepEqual(decodeDeviceTime(payload), { year, month, day, hour, minute, second }, `case ${i}`);
  }
});

test('seed 0xabcd0123: checksum handles adversarial carries and every supported boundary', () => {
  const random = generator(0xabcd0123);
  for (const size of [0, 1, 2, 3, 4, 5, 11, 12, 31, 32, 52, 255, 256, 65471, 65472, 65480]) {
    const bytes = Buffer.alloc(size);
    for (let i = 0; i < size; i++) bytes[i] = random(256);
    let total = 0;
    for (let i = 0; i < size; i++) total += bytes[i] * (i % 2 ? 256 : 1);
    const expected = total === 0 ? 65535 : (65535 - total % 65535) % 65535;
    assert.equal(checksum16(bytes), expected, `size ${size}`);
    bytes.fill(255);
    assert.equal(checksum16(bytes), size === 0 ? 65535 : size % 2 ? 65280 : 0);
  }
});

test('seed 0x41232: frames match independent wire bytes and survive random chunk boundaries', () => {
  const random = generator(0x41232);
  for (const [profile, limit] of [['control', 4], ['bulk', 65472], ['event', 52]]) {
    const frames = [];
    const expected = [];
    for (let i = 0; i < 128; i++) {
      const length = i === 0 ? limit : random(Math.min(limit + 1, 1024));
      const data = Uint8Array.from({ length }, () => random(256));
      const code = 1 + random(65535);
      const sessionId = random(65536);
      const replyId = random(65536);
      const packet = { code, sessionId, replyId, data };
      const frame = peerPacket(code, replyId, data, sessionId);
      assert.deepEqual(Buffer.from(encodeTcpFrame(encodePacket(packet, profile), profile)), frame, `${profile} ${i}`);
      frames.push(frame);
      expected.push(packet);
    }

    const input = Buffer.concat(frames);
    const reader = new PacketReader(profile);
    let received = 0;
    for (let start = 0; start < input.length;) {
      const part = input.subarray(start, start + 1 + random(113));
      const result = reader.receive(part, packet => {
        assert.deepEqual(packet, expected[received], `${profile} packet ${received}`);
        received++;
        return true;
      });
      assert.deepEqual(result, { consumed: part.length });
      start += part.length;
    }
    assert.equal(received, frames.length);
    assert.equal(reader.partial, false);
    const oversized = peerPacket(1501, 1, Buffer.alloc(limit + 1));
    assert.equal(readTcpFrame(oversized.subarray(0, 8), profile).reason, 'bad-length');
    assert.equal(decodePacket(oversized.subarray(8), profile).reason, 'bad-length');
  }
});

test('seed 0xf18: no prefix of a large valid packet is a complete frame', () => {
  const random = generator(0xf18);
  const frame = peerPacket(1501, 65534, Uint8Array.from({ length: 65472 }, () => random(256)));
  for (let i = 0; i < frame.length; i++) {
    const result = readTcpFrame(frame.subarray(0, i), 'bulk');
    assert.equal(result.status, 'incomplete', `offset ${i}`);
    assert.equal(result.needed, i < 8 ? 8 - i : frame.length - i);
  }
  assert.equal(readTcpFrame(frame, 'bulk').consumed, frame.length);
});
