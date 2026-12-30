// Disconnected replay. Feed synthetic TCP chunks into the production packet reader
// and pass only checked event observations to the isolated enrollment lab.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { encodePacket, encodeTcpFrame } from 'zkteco-protocol-ts/core';
import { Attempt } from '../dist/session/attempt.js';
import { PacketReader } from '../dist/session/packet-reader.js';
import { decodeEnrollmentEvent } from '../lab-dist/enrollment-result.js';
import { simulation, target } from '../lab/simulation.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';
import { wire } from '../test/fixtures/session.js';

const frames = Object.fromEntries(readFileSync('lab/enrollment-frames.txt', 'ascii').trim().split(/\r?\n/).map(line => {
  const [name, hex] = line.split(' ');
  return [name, Buffer.from(hex, 'hex')];
}));
const progress = Array(3).fill([frames.touch, frames.score]).flat();
const normal = [...progress, frames.success];
const bytes = Buffer.concat(normal);

function* replay(chunks, expectStart = false) {
  const reader = new PacketReader('event');
  for (let chunk of chunks) {
    while (chunk.length) {
      let next;
      const { error, consumed } = reader.receive(chunk, packet => {
        next = packet;
        return false;
      });
      if (error) throw new Error(error);
      chunk = chunk.subarray(consumed);
      if (!next) continue;
      if (expectStart) {
        expectStart = false;
        // An event before the start reply cannot be attributed to this attempt.
        // Exercise the existing control matcher without sending its request.
        const start = new Attempt(61, 0x1234, 1, 1000, () => ({ status: 'complete' }));
        if (next.data.length !== 0) throw new Error('Unexpected start payload');
        start.receiveControl(next, 0);
        if (start.result.status === 'complete') yield 'accepted';
        else if (start.result.reason === 'device-rejected') yield 'rejected';
        else throw new Error('Unmatched start');
      } else {
        const event = decodeEnrollmentEvent(next);
        if (!event) throw new Error('Unexpected event');
        yield event;
      }
    }
  }
  if (reader.partial) throw new Error('Truncated event');
}

async function run(chunks, occupied = true, expectStart = false) {
  const { lab, peer, state, calls } = simulation();
  const events = replay(chunks, expectStart);
  if (expectStart) peer.begin = async () => {
    calls.push('begin');
    return events.next().value;
  };
  const receipts = [];
  peer.nextEvent = async () => {
    const { value, done } = events.next();
    if (done) throw new Error('No more events');
    // Construct an acknowledgement in memory only. Use the assigned session, never the event type.
    receipts.push(Buffer.from(encodeTcpFrame(encodePacket({
      code: 2000, sessionId: 0x1234, replyId: 0, data: new Uint8Array(),
    }))).toString('hex'));
    if (value.kind === 'result') state.occupiedSlots = occupied ? [target.slot] : [];
    return value;
  };
  const report = await lab.enroll(target);
  assert.ok(receipts.every(ack => ack === wire.eventAck));
  return { report, receipts: receipts.length, calls };
}

test('the shared enrollment fixture has independent checksums and identifiers', () => {
  assert.deepEqual(frames.touch, peerPacket(500, 0, Buffer.alloc(0), 2));
  assert.deepEqual(frames.score, peerPacket(500, 0, Buffer.of(100), 256));
  assert.deepEqual(frames.failure, peerPacket(500, 0, Buffer.of(5, 0), 8));
  for (const [name, slot] of [['success', 2], ['other-slot', 1]]) {
    const payload = Buffer.alloc(14);
    payload.writeUInt16LE(0x1234, 2);
    payload.write('000007', 4);
    payload[13] = slot;
    assert.deepEqual(frames[name], peerPacket(500, 0, payload, 8));
  }
});

test('one frame, many frames, and split frames deliver one receipt per event', async () => {
  for (const chunks of [
    normal, [Buffer.concat(progress), frames.success], [bytes],
    [normal[0], normal[1].subarray(0, -1), normal[1].subarray(-1), ...normal.slice(2)],
    Array.from(bytes, byte => Buffer.of(byte)),
  ]) {
    const { report, receipts } = await run(chunks);
    assert.equal(report.outcome.status, 'confirmed');
    assert.equal(report.requiresReview, false);
    assert.equal(receipts, 7);
  }
});

test('all one- and two-cut partitions of the same stream preserve the sequence', () => {
  const expected = [...replay(normal)];
  let cases = 0;
  for (let a = 1; a < bytes.length; a++) {
    for (let b = a + 1; b <= bytes.length; b++) {
      const actual = [...replay([bytes.subarray(0, a), bytes.subarray(a, b), bytes.subarray(b)])];
      assert.deepEqual(actual, expected);
      cases++;
    }
  }
  assert.equal(cases, 8256);
});

test('wrong slot, bare error, missing result and missing slot change all require review', async () => {
  for (const [last, occupied, reason, count] of [
    [frames['other-slot'], true, 'unmatched-completion', 7],
    [frames.failure, false, 'uncorrelated-failure', 7],
    [Buffer.alloc(0), false, 'lost-confirmation', 6],
    [frames.success, false, 'unverified-slot', 7],
  ]) {
    const { report, receipts } = await run([...progress, last], occupied);
    assert.equal(report.outcome.status, 'unknown');
    assert.equal(report.outcome.reason, reason);
    assert.equal(report.requiresReview, true);
    assert.equal(receipts, count);
  }
});

test('truncated or corrupt final frames cannot produce a result or a receipt', async () => {
  const corrupt = Buffer.from(frames.success);
  corrupt[17] ^= 1;
  for (const last of [corrupt, ...Array.from(frames.success, (_, i) => frames.success.subarray(0, i))]) {
    const { report, receipts } = await run([Buffer.concat([...progress, last])]);
    assert.equal(report.outcome.status, 'unknown');
    assert.equal(receipts, 6);
  }
});

test('unexpected controls, event codes, reply numbers and payloads stop replay', async () => {
  for (const packet of [
    peerPacket(2000, 0), peerPacket(500, 0, Buffer.alloc(0), 1), peerPacket(500, 1, Buffer.alloc(0), 2),
    peerPacket(500, 0, Buffer.of(0), 2), peerPacket(500, 0, Buffer.of(64), 256),
    peerPacket(500, 0, Buffer.of(100, 0), 256), peerPacket(500, 0, Buffer.alloc(15), 8),
  ]) {
    const { report, receipts } = await run([Buffer.concat([packet, frames.success])]);
    assert.equal(report.requiresReview, true);
    assert.equal(receipts, 0);
  }
});

test('a start ACK and first event may share any TCP read boundary', async () => {
  const stream = Buffer.concat([peerPacket(2000, 1), bytes]);
  for (let cut = 0; cut <= stream.length; cut++) {
    const { report, receipts, calls } = await run([stream.subarray(0, cut), stream.subarray(cut)], true, true);
    assert.equal(report.outcome.status, 'confirmed');
    assert.equal(receipts, 7);
    assert.equal(calls.filter(item => item === 'begin').length, 1);
  }
});

test('a refusal ends capture without consuming any trailing event or issuing cancellation', async () => {
  const { report, receipts, calls } = await run([Buffer.concat([peerPacket(2001, 1), bytes])], false, true);
  assert.equal(report.outcome.status, 'rejected');
  assert.equal(receipts, 0);
  assert.ok(!calls.includes('cancel'));
});

test('a missing, early, mismatched or duplicate start reply cannot certify a later result', async () => {
  const ack = peerPacket(2000, 1);
  for (const prefix of [
    Buffer.alloc(0), ack.subarray(0, 12), Buffer.concat([frames.touch, ack]), Buffer.concat([frames.success, ack]),
    peerPacket(2000, 2), peerPacket(2000, 1, Buffer.alloc(0), 0x1235), peerPacket(2000, 1, Buffer.of(0)),
    peerPacket(2001, 2), Buffer.concat([ack, ack]),
  ]) {
    const { report, receipts } = await run([Buffer.concat([prefix, bytes])], true, true);
    assert.equal(report.outcome.status, 'unknown');
    assert.equal(report.requiresReview, true);
    assert.equal(receipts, 0);
  }
});
