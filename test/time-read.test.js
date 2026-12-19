import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TimeReadAttempt } from '../dist/session/time-read-attempt.js';
import { request, reply } from './fixtures/time-exchange.js';

const success = {
  status: 'complete',
  time: { year: 2000, month: 3, day: 1, hour: 1, minute: 2, second: 3 },
};

// Independently summed packets. Changing an ID without fixing the checksum
// would only exercise corruption handling, never correlation.
const otherSession = Uint8Array.of(
  0x50, 0x50, 0x82, 0x7d, 12, 0, 0, 0, 0xd0, 7, 0xf5, 0xe5, 0x35, 0x12, 5, 0, 0, 0, 0, 0,
);
const otherReply = Uint8Array.of(
  0x50, 0x50, 0x82, 0x7d, 12, 0, 0, 0, 0xd0, 7, 0xf5, 0xe5, 0x34, 0x12, 6, 0, 0, 0, 0, 0,
);
const event = Uint8Array.of(
  0x50, 0x50, 0x82, 0x7d, 8, 0, 0, 0, 0xf4, 1, 0xd2, 0xeb, 0x34, 0x12, 5, 0,
);

// A synchronous fake transport. Each test scripts delivery, silence and EOF.
class ScriptedPeer {
  now = 0;

  constructor(attempt = new TimeReadAttempt(0x1234, 5, 100), expected = request) {
    this.attempt = attempt;
    assert.deepEqual(attempt.request, expected);
  }

  get result() {
    return this.attempt.result;
  }

  send(chunk) {
    const consumed = this.attempt.receive(chunk, this.now);
    return chunk.subarray(consumed);
  }

  advance(ms) {
    this.now += ms;
    this.attempt.tick(this.now);
  }

  close() {
    this.attempt.end(this.now);
  }
}

test('reads the fixed response at every TCP split before the deadline', () => {
  for (let split = 0; split < reply.length; split++) {
    const peer = new ScriptedPeer();
    assert.equal(peer.send(reply.subarray(0, split)).length, 0);
    assert.equal(peer.result.status, 'pending');
    peer.advance(99);
    assert.equal(peer.send(reply.subarray(split)).length, 0);
    assert.deepEqual(peer.result, success);
  }
});

test('copies fragments even if the transport reuses its one-byte buffer', () => {
  const peer = new ScriptedPeer();
  const fragment = new Uint8Array(1);
  for (const byte of reply) {
    fragment[0] = byte;
    peer.send(fragment);
  }
  assert.deepEqual(peer.result, success);
});

test('skips unrelated packets and returns the suffix after the matching reply', () => {
  const peer = new ScriptedPeer();
  peer.send(otherSession.subarray(0, 9));
  const tail = peer.send(Uint8Array.of(
    ...otherSession.subarray(9), ...otherReply, ...event, ...reply, ...otherReply,
  ));
  assert.deepEqual(peer.result, success);
  assert.deepEqual(tail, otherReply);
  peer.advance(100);
  peer.close();
  assert.deepEqual(peer.send(reply), reply);
  assert.deepEqual(peer.result, success);
});

test('uses the supplied session and wrapped reply ID for both directions', () => {
  const expected = Uint8Array.of(
    0x50, 0x50, 0x82, 0x7d, 8, 0, 0, 0, 0xc9, 0, 0x15, 0xbc, 0x21, 0x43, 0, 0,
  );
  const peer = new ScriptedPeer(new TimeReadAttempt(0x4321, 0, 100), expected);
  peer.send(reply);
  assert.equal(peer.result.status, 'pending');
  peer.send(Uint8Array.of(
    0x50, 0x50, 0x82, 0x7d, 12, 0, 0, 0, 0xd0, 7, 0x0e, 0xb5, 0x21, 0x43, 0, 0, 0, 0, 0, 0,
  ));
  assert.deepEqual(peer.result, {
    status: 'complete', time: { year: 2000, month: 1, day: 1, hour: 0, minute: 0, second: 0 },
  });
});

test('passes February 30 through for later SDK validation', () => {
  const peer = new ScriptedPeer();
  peer.send(Uint8Array.of(
    0x50, 0x50, 0x82, 0x7d, 12, 0, 0, 0, 0xd0, 7, 0xa7, 0xcb, 0x34, 0x12, 5, 0, 0, 0x1a, 0x4f, 0,
  ));
  assert.deepEqual(peer.result, {
    status: 'complete', time: { year: 2000, month: 2, day: 30, hour: 0, minute: 0, second: 0 },
  });
});

test('silence, partial data and unrelated traffic share one fixed deadline', () => {
  for (const bytes of [new Uint8Array(), reply.subarray(0, 19), otherSession, otherReply, event]) {
    const peer = new ScriptedPeer();
    peer.advance(99);
    peer.send(bytes);
    assert.equal(peer.result.status, 'pending');
    peer.advance(1);
    assert.deepEqual(peer.send(reply), reply);
    peer.close();
    assert.deepEqual(peer.result, { status: 'failed', reason: 'timeout' });
  }
});

test('a late timer callback cannot make a reply at the deadline succeed', () => {
  const peer = new ScriptedPeer();
  peer.now = 100;
  assert.deepEqual(peer.send(reply), reply);
  assert.deepEqual(peer.result, { status: 'failed', reason: 'timeout' });
});

test('rejects non-finite times instead of leaving the read pending forever', () => {
  assert.throws(() => new TimeReadAttempt(0x1234, 5, Infinity), RangeError);
  const attempt = new TimeReadAttempt(0x1234, 5, 100);
  assert.throws(() => attempt.receive(reply, NaN), RangeError);
  assert.equal(attempt.result.status, 'pending');
});

test('checks integrity before trusting a mismatched reply ID', () => {
  const peer = new ScriptedPeer();
  const damaged = reply.slice();
  damaged[14] ^= 1;
  assert.deepEqual(peer.send(Uint8Array.of(...damaged, ...reply)), reply);
  assert.deepEqual(peer.result, { status: 'failed', reason: 'bad-checksum' });
});

test('distinguishes disconnect from EOF inside the header or packet', () => {
  for (let split = 0; split < reply.length; split++) {
    const peer = new ScriptedPeer();
    peer.send(reply.subarray(0, split));
    peer.close();
    peer.advance(101);
    assert.deepEqual(peer.result, {
      status: 'failed', reason: split === 0 ? 'disconnected' : 'truncated',
    });
  }
});

const corrupt = reply.slice();
corrupt[16] ^= 1;
const short = reply.slice(0, -1);
short[4] = 11;
const rejection = Uint8Array.of(
  0x50, 0x50, 0x82, 0x7d, 8, 0, 0, 0, 0xd1, 7, 0xf5, 0xe5, 0x34, 0x12, 5, 0,
);
const dataPacket = Uint8Array.of(
  0x50, 0x50, 0x82, 0x7d, 12, 0, 0, 0, 0xdd, 5, 0x0d, 0x1c, 0x34, 0x12, 5, 0, 0x8b, 0xcb, 0x51, 0,
);

for (const [bytes, error] of [
  [Uint8Array.of(0x01), { reason: 'bad-magic' }],
  [Uint8Array.of(0x50, 0x50, 0x82, 0x7d, 255, 255, 255, 255), { reason: 'bad-length' }],
  [corrupt, { reason: 'bad-checksum' }],
  [short, { reason: 'bad-time-length' }],
  [rejection, { reason: 'device-rejected', code: 2001 }],
  [dataPacket, { reason: 'unexpected-code', code: 1501 }],
]) {
  test(`fails on ${error.reason} and ignores subsequent replies`, () => {
    const peer = new ScriptedPeer();
    peer.send(bytes);
    assert.deepEqual(peer.result, { status: 'failed', ...error });
    assert.deepEqual(peer.send(reply), reply);
    peer.advance(100);
    assert.deepEqual(peer.result, { status: 'failed', ...error });
  });
}
