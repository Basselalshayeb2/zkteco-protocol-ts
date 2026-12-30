import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import { test } from 'node:test';
import { AttendanceStream, InvalidDeviceTimeError, RecordFormatError } from 'zkteco-protocol-ts';
import { decodeAttendanceEvent } from 'zkteco-protocol-ts/core';
import { EventReader } from '../dist/session/event-reader.js';
import { loopback } from './fixtures/loopback.js';
import { peerPacket } from './fixtures/peer-packet.js';
import { wire } from './fixtures/session.js';

const { register, unregister, eventAck } = wire;
const registered = Buffer.from(wire.bye1, 'hex');
const expected = {
  userId: '000007', verification: 2, punch: 1,
  time: { year: 2024, month: 2, day: 29, hour: 10, minute: 20, second: 30 },
};

function payload(size = 32, id = '000007') {
  const data = Buffer.alloc(size);
  if (size === 12) data.writeUInt32LE(7);
  else data.write(id);
  data.set([2, 1, 24, 2, 29, 10, 20, 30], size === 12 ? 4 : 24);
  return data;
}

const event = peerPacket(500, 0, payload(), 1);
const other = peerPacket(500, 0, payload(32, '000008'), 1);

async function setup(t, onRegister = socket => socket.write(registered), options = {}) {
  let live;
  const peer = await loopback(t, (socket, hex, connection) => {
    if (hex === wire.connect) return socket.write(wire.ready, 'hex');
    if (hex === register) {
      live = socket;
      return onRegister(socket, connection);
    }
    if (hex === unregister) return socket.write(wire.bye, 'hex');
    if (hex === wire.exit3) return socket.write(wire.bye3, 'hex');
    assert.equal(hex, eventAck);
  });
  const open = async () => {
    const stream = await AttendanceStream.open({
      host: peer.host, port: peer.port, layout: 'event32', timeoutMs: 2000, ...options,
    });
    t.after(() => stream.close().catch(() => {}));
    return stream;
  };
  const stream = await open();
  return { peer, stream, open, get socket() { return live; } };
}

test('event widths are explicit and use individual calendar bytes', () => {
  for (const width of [12, 32, 36, 52]) {
    const data = payload(width);
    const layout = 'event' + width;
    assert.deepEqual(decodeAttendanceEvent(data, layout),
      { ...expected, userId: width === 12 ? '7' : '000007' });
    assert.throws(() => decodeAttendanceEvent(data.subarray(1), layout), RecordFormatError);
  }
  assert.throws(() => decodeAttendanceEvent(payload(), 'guess'), RecordFormatError);
});

test('live layouts preserve two independent raw bytes without masking or inferring a punch', () => {
  for (const [width, offset] of [[12, 4], [32, 24], [36, 24], [52, 24]]) {
    const bytes = payload(width);
    for (const [verification, punch] of [[2, 0], [2, 1], [0xfe, 0x81]]) {
      bytes.set([verification, punch], offset);
      const event = decodeAttendanceEvent(bytes, 'event' + width);
      assert.equal(event.verification, verification);
      assert.equal(event.punch, punch);
      assert.deepEqual(event.time, expected.time);
    }
  }
});

test('routes events on both sides of the registration reply and acknowledges with assigned session ID', async t => {
  const { peer, stream } = await setup(t, socket => socket.write(Buffer.concat([event, registered, other])));
  assert.deepEqual(await stream.next(), { done: false, value: expected });
  assert.equal((await stream.next()).value.userId, '000008');
  await stream.close();
  assert.deepEqual(peer.requests, [wire.connect, register, eventAck, eventAck, unregister, wire.exit3]);
});

test('explicit send releases a peer that waits for the exact ACK before its next event', { timeout: 5000 }, async t => {
  let acks = 0;
  const peer = await loopback(t, (socket, hex) => {
    if (hex === wire.connect) return socket.write(wire.ready, 'hex');
    if (hex === register) return socket.write(Buffer.concat([registered, event]));
    if (hex === unregister) return socket.write(wire.bye, 'hex');
    if (hex === wire.exit3) return socket.write(wire.bye3, 'hex');
    assert.equal(hex, eventAck);
    if (++acks === 1) socket.write(other);
  });
  const stream = await AttendanceStream.open({
    host: peer.host, port: peer.port, layout: 'event32', eventAck: 'send', signal: t.signal,
  });
  try {
    assert.equal((await stream.next()).value.userId, '000007');
    assert.equal((await stream.next()).value.userId, '000008');
  } finally {
    await stream.close();
  }
  assert.deepEqual(peer.requests, [wire.connect, register, eventAck, eventAck, unregister, wire.exit3]);
});

test('omit suppresses only event ACKs, including events before the registration reply', async t => {
  const { peer, stream } = await setup(t, socket =>
    socket.write(Buffer.concat([event, registered, event, other])), { eventAck: 'omit' });
  for (const id of ['000007', '000007', '000008']) {
    assert.equal((await stream.next()).value.userId, id);
  }
  await stream.close();
  assert.deepEqual(peer.requests, [wire.connect, register, unregister, wire.exit3]);
});

test('omit still rejects an unsolicited ACK_UNKNOWN after an event', async t => {
  const { peer, stream, socket } = await setup(t, undefined, { eventAck: 'omit' });
  socket.write(event);
  assert.deepEqual((await stream.next()).value, expected);
  socket.write(peerPacket(65535, 0));
  await assert.rejects(stream.next(), { code: 'unexpected-event' });
  await stream.close();
  assert.deepEqual(peer.requests, [wire.connect, register]);
});

test('coalesced duplicates are delivered in order and early loop exit unsubscribes', async t => {
  const { stream, socket, peer } = await setup(t);
  socket.write(event.subarray(0, 7));
  setImmediate(() => socket.write(Buffer.concat([event.subarray(7), event, other])));
  const ids = [];
  for await (const item of stream) {
    ids.push(item.userId);
    if (ids.length === 3) break;
  }
  assert.deepEqual(ids, ['000007', '000007', '000008']);
  assert.equal(peer.requests.filter(hex => hex === eventAck).length, 3);
  assert.deepEqual(peer.requests.slice(-2), [unregister, wire.exit3]);
  assert.deepEqual(await stream.next(), { done: true, value: undefined });
});

test('overflow interrupts the subscription instead of silently dropping history', async t => {
  const { stream, socket } = await setup(t, undefined, { capacity: 1 });
  const closed = once(socket, 'close');
  socket.write(Buffer.concat([event, other]));
  await closed;
  await assert.rejects(stream.next(), { code: 'overflow' });
  await stream.close();
});

test('pending next settles on close, double close shares the same promise', async t => {
  const { stream } = await setup(t);
  const next = stream.next();
  await assert.rejects(stream.next(), { code: 'busy' });
  const first = stream.close();
  assert.equal(stream.close(), first);
  await first;
  assert.deepEqual(await next, { done: true, value: undefined });
});

test('cancel removes signal listener and terminates pending iteration', async t => {
  const controller = new AbortController();
  const { stream } = await setup(t, undefined, { signal: controller.signal });
  const waiting = stream.next();
  controller.abort();
  await assert.rejects(waiting, { code: 'cancelled' });
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  await stream.close();
});

test('invalid stream options are rejected before connecting', async t => {
  const peer = await loopback(t, () => {});
  const options = { host: peer.host, port: peer.port, layout: 'event32' };
  await assert.rejects(AttendanceStream.open({ ...options, signal: {} }), TypeError);
  await assert.rejects(AttendanceStream.open({ ...options, capacity: 0 }), RangeError);
  await assert.rejects(AttendanceStream.open({ ...options, capacity: 4097 }), RangeError);
  await assert.rejects(AttendanceStream.open({ ...options, layout: ['event12'] }), RecordFormatError);
  for (const eventAck of [null, false, 'auto', ['omit']]) {
    await assert.rejects(AttendanceStream.open({ ...options, eventAck }), TypeError);
  }
  assert.equal(peer.connections, 0);
});

test('an array must not pass layout validation by implicit string conversion', () => {
  assert.throws(() => decodeAttendanceEvent(Buffer.alloc(12), ['event12']), RecordFormatError);
});

test('ACK backpressure stops processing the rest of the batch', () => {
  let delivered = 0;
  const reader = new EventReader(0x1234, () => delivered++, () => false, assert.fail);
  assert.throws(() => reader.receive(Buffer.concat([event, other])), { code: 'backpressure' });
  assert.equal(delivered, 1);
});

for (const [label, command, reply] of [
  ['unsubscribe', unregister, 2],
  ['EXIT', wire.exit3, 3],
]) {
  test(`rejected ${label} is observable and leaves no open subscription`, async t => {
    const controller = new AbortController();
    let closed;
    const peer = await loopback(t, (socket, hex) => {
      if (hex === wire.connect) {
        closed = once(socket, 'close');
        return socket.write(wire.ready, 'hex');
      }
      if (hex === register) return socket.write(registered);
      if (hex === command) return socket.write(peerPacket(2001, reply, Buffer.alloc(0)));
      assert.equal(hex, unregister);
      socket.write(wire.bye, 'hex');
    });
    const stream = await AttendanceStream.open({
      host: peer.host, port: peer.port, layout: 'event32', signal: controller.signal,
    });
    const pending = stream.next();
    const result = stream.close();
    await assert.rejects(result, { code: 'device-rejected', responseCode: 2001 });
    assert.equal(stream.close(), result);
    assert.deepEqual(await pending, { done: true, value: undefined });
    await closed;
    assert.equal(peer.sockets.size, 0);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    assert.deepEqual(peer.requests, [wire.connect, register, unregister, wire.exit3].slice(0, reply + 1));
  });
}

test('a truncated registration acknowledgement is not a clean disconnect', async t => {
  await assert.rejects(setup(t, socket => socket.end(registered.subarray(0, 7))), { code: 'truncated' });
});

test('interruption is visible, a fresh subscription has no stale events', async t => {
  const live = await setup(t);
  live.socket.end(event.subarray(0, 8));
  await assert.rejects(live.stream.next(), { code: 'truncated' });
  await live.stream.close();
  const fresh = await live.open();
  live.socket.write(other);
  assert.equal((await fresh.next()).value.userId, '000008');
  assert.equal(live.peer.connections, 2);
  await fresh.close();
});

const corrupt = Buffer.from(event);
corrupt[16] ^= 1;
const badClock = payload();
badClock[29] = 24;
for (const [label, bytes, failure] of [
  ['wrong event type', peerPacket(500, 0, payload(), 2), { code: 'unexpected-event' }],
  ['nonzero event reply', peerPacket(500, 9, payload(), 1), { code: 'unexpected-event' }],
  ['checksum', corrupt, { code: 'bad-checksum' }],
  ['malformed name width', peerPacket(500, 0, payload(36), 1), RecordFormatError],
  ['hour 24', peerPacket(500, 0, badClock, 1), InvalidDeviceTimeError],
  ['oversized event', peerPacket(500, 0, Buffer.alloc(53), 1), { code: 'bad-length' }],
]) {
  test(`event failure: ${label}`, async t => {
    const { stream, socket, peer } = await setup(t);
    socket.write(bytes);
    await assert.rejects(stream.next(), failure);
    await stream.close();
    assert.deepEqual(peer.requests, [wire.connect, register]);
  });
}

for (const mode of ['send', 'omit']) {
  for (const [phase, command, reply] of [
    ['unregistration', unregister, wire.bye],
    ['EXIT', wire.exit3, wire.bye3],
  ]) {
    for (const kind of ['valid', 'wrong size', 'invalid date']) {
      test(`${kind} event during ${phase} with eventAck ${mode}`, async t => {
        const bytes = payload(kind === 'wrong size' ? 36 : 32);
        if (kind === 'invalid date') bytes[28] = 30; // February 30, correct frame and checksum.
        const late = peerPacket(500, 0, bytes, 1);
        let closed;
        const peer = await loopback(t, (socket, hex) => {
          if (hex === wire.connect) {
            closed = once(socket, 'close');
            return socket.write(wire.ready, 'hex');
          }
          if (hex === register) return socket.write(registered);
          if (hex === command) return socket.write(Buffer.concat([late, Buffer.from(reply, 'hex')]));
          if (hex === unregister) return socket.write(wire.bye, 'hex');
          if (hex === wire.exit3) return socket.write(wire.bye3, 'hex');
          assert.equal(hex, eventAck);
        });
        const stream = await AttendanceStream.open({
          host: peer.host, port: peer.port, layout: 'event32', eventAck: mode, timeoutMs: 2000,
        });
        const pending = stream.next();
        const closing = stream.close();
        if (kind === 'valid') await closing;
        else await assert.rejects(closing, { code: 'unexpected-event' });
        assert.deepEqual(await pending, { done: true, value: undefined });
        assert.equal((await stream.next()).done, true);
        await closed;
        const requests = [wire.connect, register, unregister];
        if (command === wire.exit3) requests.push(wire.exit3);
        if (kind === 'valid' && mode === 'send') requests.push(eventAck);
        if (kind === 'valid' && command === unregister) requests.push(wire.exit3);
        assert.deepEqual(peer.requests, requests);
      });
    }
  }
}
