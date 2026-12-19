import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeDeviceTime } from '../dist/protocol/device-time.js';
import { decodePacket, encodePacket } from '../dist/protocol/packet.js';
import { encodeTcpFrame, readTcpFrame } from '../dist/protocol/tcp-frame.js';

import { request, reply } from './fixtures/time-exchange.js';

test('builds the E002 GET_TIME request from the final IDs', () => {
  const packet = encodePacket({
    code: 201, sessionId: 0x1234, replyId: 5, data: new Uint8Array(),
  });
  assert.deepEqual(encodeTcpFrame(packet), request);
});

test('checks the E002 reply before decoding the device clock', () => {
  const frame = readTcpFrame(reply);
  assert.equal(frame.status, 'complete');
  const result = decodePacket(frame.packet);
  assert.equal(result.status, 'valid');
  assert.deepEqual(result.packet, {
    code: 2000, sessionId: 0x1234, replyId: 5, data: Uint8Array.of(0x8b, 0xcb, 0x51, 0x00),
  });
  assert.deepEqual(decodeDeviceTime(result.packet.data), {
    year: 2000, month: 3, day: 1, hour: 1, minute: 2, second: 3,
  });
});

test('a complete envelope can contain a corrupt packet', () => {
  const damaged = reply.slice();
  damaged[16] ^= 1;
  const frame = readTcpFrame(damaged);
  assert.equal(frame.status, 'complete');
  assert.deepEqual(decodePacket(frame.packet), {
    status: 'invalid', reason: 'bad-checksum', expected: 0x1a1b, received: 0x1a1a,
  });
});

for (const [label, frame] of [['request', request], ['reply', reply]]) {
  const packet = frame.slice(8);

  test(`encodes the E002 ${label} envelope`, () => {
    assert.deepEqual(encodeTcpFrame(packet), frame);
  });

  test(`accepts the E002 ${label} at every split point`, () => {
    for (let split = 0; split < frame.length; split++) {
      const prefix = frame.subarray(0, split);
      const expected = split < 8 ? 8 : frame.length;
      assert.deepEqual(readTcpFrame(prefix), {
        status: 'incomplete', needed: expected - split,
      });

      const joined = Uint8Array.of(...prefix, ...frame.subarray(split));
      assert.deepEqual(readTcpFrame(joined), {
        status: 'complete', packet, consumed: frame.length,
      });
    }
  });
}

test('consumes one frame at a time and leaves a partial third frame untouched', () => {
  const stream = Uint8Array.of(...request, ...reply, ...reply.subarray(0, 10));
  const first = readTcpFrame(stream);
  assert.equal(first.status, 'complete');
  assert.deepEqual(first.packet, request.slice(8));
  const rest = stream.subarray(first.consumed);
  const second = readTcpFrame(rest);
  assert.equal(second.status, 'complete');
  assert.deepEqual(second.packet, reply.slice(8));
  assert.deepEqual(readTcpFrame(rest.subarray(second.consumed)), {
    status: 'incomplete', needed: 10,
  });
});

test('a complete short time reply cannot borrow a byte from the next frame', () => {
  const short = reply.slice(0, -1);
  assert.deepEqual(readTcpFrame(short), { status: 'incomplete', needed: 1 });
  short[4] = 11;
  const stream = Uint8Array.of(...short, ...reply);
  const result = readTcpFrame(stream);
  assert.equal(result.status, 'complete');
  assert.equal(result.consumed, short.length);
  // The missing high byte was zero. Odd-byte padding leaves the checksum unchanged.
  const decoded = decodePacket(result.packet);
  assert.equal(decoded.status, 'valid');
  assert.throws(() => decodeDeviceTime(decoded.packet.data), RangeError);
  assert.deepEqual(stream.subarray(result.consumed), reply);
});

test('the packet survives reuse of the input buffer', () => {
  const source = reply.slice();
  const result = readTcpFrame(source);
  assert.equal(result.status, 'complete');
  source.fill(0);
  assert.deepEqual(result.packet, reply.slice(8));
});

test('rejects the first mismatched magic byte without scanning ahead', () => {
  for (let i = 0; i < 4; i++) {
    const prefix = reply.slice(0, i + 1);
    prefix[i] ^= 1;
    const invalid = { status: 'invalid', reason: 'bad-magic' };
    assert.deepEqual(readTcpFrame(prefix), invalid);
    assert.deepEqual(readTcpFrame(Uint8Array.of(...prefix, ...reply)), invalid);
  }
});

test('rejects invalid lengths from the header alone, including high bits', () => {
  for (const [bytes, length] of [
    [[0, 0, 0, 0], 0],
    [[7, 0, 0, 0], 7],
    [[13, 0, 0, 0], 13],
    [[12, 0, 1, 0], 65_548],
    [[255, 255, 255, 255], 4_294_967_295],
  ]) {
    const header = Uint8Array.of(0x50, 0x50, 0x82, 0x7d, ...bytes);
    assert.deepEqual(readTcpFrame(header), { status: 'invalid', reason: 'bad-length', length });
  }
});

test('refuses to emit packets outside the same bounds', () => {
  for (const length of [0, 7, 13]) {
    assert.throws(() => encodeTcpFrame(new Uint8Array(length)), RangeError);
  }
});
