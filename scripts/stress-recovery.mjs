// Compare explicit replacement with the opt-in retry policy on loopback.
import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import { test } from 'node:test';
import { AttendanceStream, AttendanceWatch } from 'zkteco-protocol-ts';
import { loopback } from '../test/fixtures/loopback.js';
import { wire } from '../test/fixtures/session.js';
import { peerPacket } from '../test/fixtures/peer-packet.js';

const { register, unregister, eventAck } = wire;

test('100 consecutive interrupted subscriptions, one watch and no lingering listeners', { timeout: 60000 }, async t => {
  let socket;
  let acks = 0;
  const peer = await loopback(t, (client, hex, n) => {
    if (hex === wire.connect) return client.write(wire.ready, 'hex');
    if (hex === register) {
      socket = client;
      return client.write(Buffer.concat([Buffer.from(wire.bye1, 'hex'), event(n)]));
    }
    if (hex === unregister) return client.write(wire.bye, 'hex');
    if (hex === wire.exit3) return client.write(wire.bye3, 'hex');
    assert.equal(hex, eventAck);
    if (++acks <= 100) client.end();
  });
  const controller = new AbortController();
  const { signal } = controller;
  const watch = new AttendanceWatch({
    host: peer.host, port: peer.port, layout: 'event32', signal,
    maxRetries: 100, initialDelayMs: 1, maxDelayMs: 1,
  });
  try {
    for (let attempt = 1; attempt <= 101; attempt++) {
      assert.deepEqual((await watch.next()).value, { type: 'connected', attempt });
      assert.equal((await watch.next()).value.event.userId, String(attempt));
      assert.equal(getEventListeners(signal, 'abort').length, 1);
      if (attempt <= 100) assert.deepEqual((await watch.next()).value,
        { type: 'gap', attempt, code: 'disconnected', retryInMs: 1 });
    }
    const closed = once(socket, 'close');
    await watch.close();
    await closed;
    assert.equal(peer.connections, 101);
    assert.equal(peer.sockets.size, 0);
    assert.equal(acks, 101);
    assert.equal(getEventListeners(signal, 'abort').length, 0);
  } finally {
    controller.abort();
  }
});

function event(index, reply = 0) {
  const data = Buffer.alloc(32);
  data.write(String(index));
  data.set([1, 0, 24, 2, 29, 1, 2, 3], 24);
  return peerPacket(500, reply, data, 1);
}

const faults = [
  ['truncated', (socket, i) => socket.end(event(i).subarray(0, 1 + i % 47))],
  ['disconnected', socket => socket.end()],
  ['overflow', async (socket, i) => {
    // Don't drain the capacity-one queue until the second frame has been handled.
    const closed = once(socket, 'close');
    socket.write(Buffer.concat([event(i), event(i)]));
    await closed;
  }],
  ['bad-checksum', (socket, i) => {
    const corrupt = event(i);
    corrupt[16] ^= 1;
    socket.write(corrupt);
  }],
  ['unexpected-event', (socket, i) => socket.write(event(i, 1))],
  ['unexpected-event', socket => socket.write(peerPacket(2001, 1))],
];

test('recover from 600 interruptions with fresh subscriptions', { timeout: 60000 }, async t => {
  let socket;
  let exits = 0;
  let acks = 0;
  const peer = await loopback(t, (client, hex) => {
    if (hex === wire.connect) return client.write(wire.ready, 'hex');
    if (hex === register) {
      socket = client;
      return client.write(wire.bye1, 'hex');
    }
    if (hex === unregister) return client.write(wire.bye, 'hex');
    if (hex === wire.exit3) {
      exits++;
      return client.write(wire.bye3, 'hex');
    }
    assert.equal(hex, eventAck);
    acks++;
  }, { recordRequests: false });

  const controller = new AbortController();
  const { signal } = controller;
  const open = () => AttendanceStream.open({
    host: peer.host, port: peer.port, layout: 'event32', capacity: 1, signal,
  });
  const rounds = 100;
  const total = rounds * faults.length;
  try {
    for (let i = 0; i < total; i++) {
      const [code, inject] = faults[i % faults.length];
      const stream = await open();
      await inject(socket, i);
      await assert.rejects(stream.next(), { code }, `fault ${i}`);
      await stream.close();
      assert.equal(getEventListeners(signal, 'abort').length, 0);

      const fresh = await open();
      const closed = once(socket, 'close');
      socket.write(event(total + i));
      assert.equal((await fresh.next()).value.userId, String(total + i));
      await fresh.close();
      await closed;
      assert.equal(getEventListeners(signal, 'abort').length, 0);
    }
    assert.equal(peer.connections, total * 2);
    assert.equal(peer.sockets.size, 0);
    assert.equal(exits, total);
    // Each overflow accepted one event before the interruption.
    assert.equal(acks, total + rounds);
  } finally {
    controller.abort();
  }
});
