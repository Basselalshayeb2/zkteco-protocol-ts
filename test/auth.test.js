import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { AttendanceStream, TcpDevice } from 'zkteco-protocol-ts';
import { loopback } from './fixtures/loopback.js';
import { peerPacket } from './fixtures/peer-packet.js';
import { wire } from './fixtures/session.js';

// Synthetic pyzk 0.9 exchange with a local peer. See E025.
const commKey = 12345;
const auth = '5050827d0c0000004e04dc9c341201006de1326b';
const firmware = peerPacket(1100, 2).toString('hex');
const accepted = Buffer.from(wire.bye1, 'hex');

async function setup(t, respond, options = {}) {
  const peer = await loopback(t, (socket, hex, connection) => {
    if (hex === wire.connect) return socket.write(wire.unauth, 'hex');
    respond(socket, hex, connection);
  });
  const endpoint = { host: peer.host, port: peer.port, commKey, ...options };
  const device = new TcpDevice(endpoint);
  t.after(() => device.close().catch(() => {}));
  return { peer, endpoint, device };
}

test('a challenged session matches the synthetic pyzk exchange and keeps credentials private', async t => {
  const { peer, device } = await setup(t, (socket, hex) => {
    if (hex === auth) {
      socket.write(Buffer.concat([peerPacket(2000, 1, Buffer.alloc(0), 9), peerPacket(2000, 0), accepted.subarray(0, 7)]));
      return setImmediate(() => socket.write(accepted.subarray(7)));
    }
    if (hex === firmware) return socket.write(peerPacket(2000, 2, Buffer.from('Lab\0')));
    assert.equal(hex, wire.exit3);
    socket.write(wire.bye3, 'hex');
  });
  assert.doesNotMatch(JSON.stringify(device) + inspect(device), /12345|commKey/);
  assert.equal(await device.getFirmwareVersion(), 'Lab');
  await device.close();
  assert.deepEqual(peer.requests, [wire.connect, auth, firmware, wire.exit3]);
});

test('a configured key is never sent when CONNECT succeeds normally', async t => {
  const peer = await loopback(t, (socket, hex) => {
    const reply = hex === wire.connect ? wire.ready : hex === wire.time ? wire.ack : wire.bye;
    socket.write(reply, 'hex');
  });
  const device = new TcpDevice({ host: peer.host, port: peer.port, commKey });
  await device.getTime();
  await device.close();
  assert.deepEqual(peer.requests, [wire.connect, wire.time, wire.exit]);
});

test('a later session uses its newly assigned ID and never replays the prior response', async t => {
  const secondId = 0x2401;
  const secondAuth = '5050827d0c0000004e040f99012401006de1325d';
  const peer = await loopback(t, (socket, hex, connection) => {
    if (connection === 1) {
      if (hex === wire.connect) return socket.write(wire.unauth, 'hex');
      if (hex === auth) return socket.write(accepted);
      assert.equal(hex, firmware);
      return socket.end();
    }
    if (hex === wire.connect) return socket.write(peerPacket(2005, 0, Buffer.alloc(0), secondId));
    if (hex === secondAuth) return socket.write(peerPacket(2000, 1, Buffer.alloc(0), secondId));
    if (hex === peerPacket(1100, 2, Buffer.alloc(0), secondId).toString('hex')) {
      return socket.write(peerPacket(2000, 2, Buffer.from('Lab\0'), secondId));
    }
    assert.equal(hex, peerPacket(1001, 3, Buffer.alloc(0), secondId).toString('hex'));
    socket.write(peerPacket(2000, 3, Buffer.alloc(0), secondId));
  });
  const device = new TcpDevice({ host: peer.host, port: peer.port, commKey });
  await assert.rejects(device.getFirmwareVersion(), { code: 'disconnected' });
  assert.equal(await device.getFirmwareVersion(), 'Lab');
  await device.close();
  assert.equal(peer.connections, 2);
  assert.deepEqual(peer.requests.slice(0, 5), [wire.connect, auth, firmware, wire.connect, secondAuth]);
});

test('stream registration and shutdown advance after AUTH while per-event ACK keeps reply zero', async t => {
  const register = peerPacket(500, 2, Buffer.of(1, 0, 0, 0)).toString('hex');
  const unregister = peerPacket(500, 3, Buffer.alloc(4)).toString('hex');
  const exit = peerPacket(1001, 4).toString('hex');
  const event = peerPacket(500, 0, Buffer.of(7, 0, 0, 0, 2, 1, 24, 2, 29, 1, 2, 3), 1);
  const { peer, endpoint } = await setup(t, (socket, hex) => {
    if (hex === auth) return socket.write(accepted);
    if (hex === register) return socket.write(Buffer.concat([peerPacket(2000, 2), event]));
    if (hex === wire.eventAck) return;
    if (hex === unregister) return socket.write(peerPacket(2000, 3));
    assert.equal(hex, exit);
    socket.write(peerPacket(2000, 4));
  });
  const stream = await AttendanceStream.open({ ...endpoint, layout: 'event12', signal: t.signal });
  try {
    assert.equal((await stream.next()).value.userId, '7');
  } finally {
    await stream.close();
  }
  assert.deepEqual(peer.requests, [wire.connect, auth, register, wire.eventAck, unregister, exit]);
});

for (const code of [2001, 2005]) {
  test(`AUTH refusal ${code} stops reads and subscriptions without trying another key`, async t => {
    const { peer, endpoint, device } = await setup(t, (socket, hex) => {
      assert.equal(hex, auth);
      socket.write(peerPacket(code, 1));
    });
    const rejected = { code: 'auth-rejected', responseCode: code };
    await assert.rejects(device.getTime(), rejected);
    await assert.rejects(AttendanceStream.open({ ...endpoint, layout: 'event32' }), rejected);
    assert.deepEqual(peer.requests, [wire.connect, auth, wire.connect, auth]);
  });
}

test('a malformed challenge cannot elicit AUTH and a malformed AUTH acknowledgement cannot start a read', async t => {
  const peer = await loopback(t, (socket, hex, connection) => {
    if (connection === 1) return socket.write(peerPacket(2005, 0, Buffer.of(1)));
    if (hex === wire.connect) return socket.write(wire.unauth, 'hex');
    socket.write(peerPacket(2000, 1, Buffer.of(1)));
  });
  const device = new TcpDevice({ host: peer.host, port: peer.port, commKey });
  await assert.rejects(device.getTime(), { code: 'bad-ack-length' });
  await assert.rejects(device.getTime(), { code: 'bad-ack-length' });
  await device.close();
  assert.deepEqual(peer.requests, [wire.connect, wire.connect, auth]);
});

test('timeout during AUTH is a handshake failure and cannot trigger the clock retry', async t => {
  const { device, peer } = await setup(t, () => {}, { timeoutMs: 1000 });
  await assert.rejects(device.getTime(), { code: 'timeout' });
  assert.deepEqual(peer.requests, [wire.connect, auth]);
});

test('cancellation during AUTH closes the stream socket and clears listeners', async t => {
  const controller = new AbortController();
  let closed;
  const { endpoint, peer } = await setup(t, socket => {
    closed = once(socket, 'close');
    controller.abort();
  });
  await assert.rejects(AttendanceStream.open({
    ...endpoint, layout: 'event32', signal: controller.signal,
  }), { code: 'cancelled' });
  await closed;
  assert.deepEqual(peer.requests, [wire.connect, auth]);
  assert.equal(peer.sockets.size, 0);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('invalid keys fail before opening a socket and a missing stream key stops at CONNECT', async t => {
  const peer = await loopback(t, socket => socket.write(wire.unauth, 'hex'));
  const opts = { host: peer.host, port: peer.port, layout: 'event32' };
  for (const commKey of [null, false, NaN, 0, -1, 1.5, 2 ** 32, '12345']) {
    assert.throws(() => new TcpDevice({ ...opts, commKey }), RangeError);
    await assert.rejects(AttendanceStream.open({ ...opts, commKey }), RangeError);
  }
  assert.equal(peer.connections, 0);
  await assert.rejects(AttendanceStream.open(opts), { code: 'auth-required' });
  assert.deepEqual(peer.requests, [wire.connect]);
});
