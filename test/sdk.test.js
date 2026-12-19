import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { InvalidDeviceTimeError, SessionError, TcpDevice } from 'zkteco-protocol-ts';
import { decodeDeviceTime } from 'zkteco-protocol-ts/core';
import { loopback } from './fixtures/loopback.js';
import { wire } from './fixtures/session.js';

const expected = { year: 2000, month: 3, day: 1, hour: 1, minute: 2, second: 3 };
const normal = new Map([
  [wire.connect, wire.ready], [wire.time, wire.ack], [wire.time2, wire.ack2],
  [wire.exit, wire.bye], [wire.exit3, wire.bye3],
]);

async function setup(t, respond, options = {}) {
  const peer = await loopback(t, (socket, hex, connection) => {
    if (respond?.(socket, hex, connection)) return;
    socket.write(normal.get(hex), 'hex');
  });
  const device = new TcpDevice({ host: peer.host, port: peer.port, ...options });
  t.after(() => device.close().catch(() => {}));
  return { peer, device };
}

test('public SDK uses one connection and closes it exactly once', async t => {
  const { peer, device } = await setup(t);
  assert.equal(peer.connections, 0);
  const signal = new AbortController().signal;
  assert.deepEqual(await device.getTime({ signal }), expected);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  assert.deepEqual(await device.getTime(), { year: 2000, month: 1, day: 1, hour: 0, minute: 0, second: 0 });
  assert.equal(peer.connections, 1);
  const close = device.close();
  assert.equal(device.close(), close);
  await close;
  assert.deepEqual(peer.requests, [wire.connect, wire.time, wire.time2, wire.exit3]);
  await assert.rejects(device.getTime(), { code: 'closed' });
});

for (const [label, ack, fields] of [
  ['February 30', wire.feb30, { year: 2000, month: 2, day: 30, hour: 0, minute: 0, second: 0 }],
  ['2100', wire.outside, { year: 2100, month: 1, day: 1, hour: 0, minute: 0, second: 0 }],
]) {
  test(`core preserves ${label} and SDK rejects it with the original fields`, async t => {
    const { device } = await setup(t, (socket, hex) => {
      if (hex === wire.time) {
        socket.write(ack, 'hex');
        return true;
      }
    });
    assert.deepEqual(decodeDeviceTime(Buffer.from(ack, 'hex').subarray(16)), fields);
    await assert.rejects(device.getTime(), error => {
      assert.ok(error instanceof InvalidDeviceTimeError);
      assert.deepEqual(error.fields, fields);
      return true;
    });
    await device.close();
  });
}

test('authentication challenge stops after CONNECT', async t => {
  const { device, peer } = await setup(t, socket => {
    socket.write(wire.unauth, 'hex');
    return true;
  });
  await assert.rejects(device.getTime(), { name: 'SessionError', code: 'auth-required', responseCode: 2005 });
  assert.deepEqual(peer.requests, [wire.connect]);
});

for (const [code, response] of [
  ['device-rejected', wire.reject],
  ['disconnected', ''],
  ['truncated', wire.ack.slice(0, -2)],
  ['bad-checksum', wire.ack.slice(0, -2) + '01'],
]) {
  test(`${code} fails without a retry`, async t => {
    const { device, peer } = await setup(t, (socket, hex) => {
      if (hex === wire.time) {
        socket.end(response, 'hex');
        return true;
      }
    });
    await assert.rejects(device.getTime(), e => e instanceof SessionError && e.code === code);
    assert.deepEqual(peer.requests, [wire.connect, wire.time]);
    assert.equal(peer.connections, 1);
  });
}

test('a late reply on the retired socket cannot satisfy the fresh read', async t => {
  let first;
  let late = false;
  const peer = await loopback(t, (socket, hex, connection) => {
    if (hex === wire.time && connection === 1) {
      first = socket;
    } else if (hex === wire.time) {
      first.end(wire.feb30, 'hex');
      late = true;
      setImmediate(() => socket.write(wire.ack, 'hex'));
    } else {
      socket.write(normal.get(hex), 'hex');
    }
  }, { allowHalfOpen: true });
  const device = new TcpDevice({ host: peer.host, port: peer.port, timeoutMs: 800 });
  try {
    assert.deepEqual(await device.getTime(), expected);
    assert.ok(late);
    assert.equal(peer.connections, 2);
    assert.deepEqual(peer.requests, [wire.connect, wire.time, wire.connect, wire.time]);
  } finally {
    await device.close();
  }
});

for (const retryOnTimeout of [true, false]) {
  test(`silence respects the retry limit with retryOnTimeout=${retryOnTimeout}`, async t => {
    const { device, peer } = await setup(t, (_, hex) => hex === wire.time, {
      timeoutMs: 600, retryOnTimeout,
    });
    await assert.rejects(device.getTime(), { code: 'timeout' });
    assert.equal(peer.connections, retryOnTimeout ? 2 : 1);
    assert.equal(peer.requests.length, peer.connections * 2);
  });
}

test('an aborted call does not open a socket', async t => {
  const { peer, device } = await setup(t);
  await assert.rejects(device.getTime({ signal: AbortSignal.abort() }), { code: 'cancelled' });
  await device.close();
  assert.equal(peer.connections, 0);
});

test('invalid JavaScript signal cannot consume an ID or strand an established session', async t => {
  const { device, peer } = await setup(t);
  assert.deepEqual(await device.getTime(), expected);
  await assert.rejects(device.getTime({ signal: {} }), TypeError);
  assert.equal((await device.getTime()).year, 2000);
  await device.close();
  assert.deepEqual(peer.requests, [wire.connect, wire.time, wire.time2, wire.exit3]);
});

test('closing immediately after a read starts never dispatches another command', async t => {
  const { device, peer } = await setup(t);
  await device.getTime();
  const second = device.getTime();
  const closing = device.close();
  await assert.rejects(second, { code: 'closed' });
  await closing;
  assert.deepEqual(peer.requests, [wire.connect, wire.time]);
});

test('a trailing duplicate cannot invalidate the completed read or answer the next one', async t => {
  const { device, peer } = await setup(t, (socket, hex, connection) => {
    if (hex === wire.time && connection === 1) {
      socket.write(wire.ack + wire.feb30, 'hex');
      return true;
    }
  });
  assert.deepEqual(await device.getTime(), expected);
  assert.deepEqual(await device.getTime(), expected);
  assert.equal(peer.connections, 2);
  await device.close();
});

test('cancellation discards the session and a later call starts cleanly', async t => {
  const controller = new AbortController();
  const { device, peer } = await setup(t, (_, hex, connection) => {
    if (connection === 1 && hex === wire.time) {
      controller.abort();
      return true;
    }
  });
  const pending = device.getTime({ signal: controller.signal });
  await assert.rejects(device.getTime(), { code: 'busy' });
  await assert.rejects(pending, { code: 'cancelled' });
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  assert.deepEqual(await device.getTime(), expected);
  assert.equal(peer.connections, 2);
  await device.close();
});

test('close during a pending read settles both callers without sending EXIT', async t => {
  const { device, peer } = await setup(t, (_, hex) => {
    if (hex === wire.time) {
      void device.close();
      return true;
    }
  });
  await assert.rejects(device.getTime(), { code: 'closed' });
  await device.close();
  assert.deepEqual(peer.requests, [wire.connect, wire.time]);
});

test('EXIT timeout still closes the channel and preserves the close result', async t => {
  const { device } = await setup(t, (_, hex) => hex === wire.exit, { timeoutMs: 400 });
  await device.getTime();
  const closing = device.close();
  await assert.rejects(closing, { code: 'timeout' });
  assert.equal(device.close(), closing);
  await assert.rejects(device.getTime(), { code: 'closed' });
});

test('constructor rejects ambiguous or invalid connection settings', () => {
  for (const host of ['', '  ', undefined]) assert.throws(() => new TcpDevice({ host }), TypeError);
  for (const port of [0, -1, 1.5, 65536]) {
    assert.throws(() => new TcpDevice({ host: '127.0.0.1', port }), RangeError);
  }
  for (const timeoutMs of [0, Infinity, NaN, 0x80000000]) {
    assert.throws(() => new TcpDevice({ host: '127.0.0.1', timeoutMs }), RangeError);
  }
});
