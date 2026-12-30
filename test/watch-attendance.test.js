import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { AttendanceWatch } from 'zkteco-protocol-ts';
import { loopback } from './fixtures/loopback.js';
import { peerPacket } from './fixtures/peer-packet.js';
import { wire } from './fixtures/session.js';

function event() {
  const data = Buffer.alloc(32);
  data.write('000007');
  data.set([1, 0, 24, 2, 29, 1, 2, 3], 24);
  return peerPacket(500, 0, data, 1);
}

async function setup(t, respond, options = {}) {
  const controller = new AbortController();
  const peer = await loopback(t, respond);
  const config = {
    host: peer.host, port: peer.port, layout: 'event32', signal: controller.signal,
    initialDelayMs: 1, ...options,
  };
  const watch = new AttendanceWatch(config);
  t.after(() => watch.close().catch(() => {}));
  return { peer, watch, controller, config };
}

const value = async watch => (await watch.next()).value;
const connected = attempt => ({ type: 'connected', attempt });
const gap = (attempt, retryInMs, code = 'disconnected') => ({ type: 'gap', attempt, retryInMs, code });

function standard(socket, hex) {
  if (hex === wire.connect) return socket.write(wire.ready, 'hex');
  if (hex === wire.register) return socket.write(wire.bye1, 'hex');
  if (hex === wire.unregister) return socket.write(wire.bye, 'hex');
  if (hex === wire.exit3) return socket.write(wire.bye3, 'hex');
  assert.equal(hex, wire.eventAck);
}

test('re-register after partial EOF, preserve duplicates and snapshot caller options', async t => {
  let socket;
  const { peer, watch, config } = await setup(t, (client, hex) => {
    socket = client;
    standard(client, hex);
    if (hex === wire.register) client.write(event());
  }, { commKey: 12345, eventAck: 'omit' });
  assert.equal(peer.connections, 0);
  assert.doesNotMatch(inspect(watch) + JSON.stringify(watch), /12345|commKey|127\.0\.0\.1/);
  config.port = 0;
  config.eventAck = 'send';
  assert.deepEqual(await value(watch), connected(1));
  const first = await value(watch);
  assert.equal(first.type, 'attendance');
  assert.equal(first.event.userId, '000007');
  socket.end(event().subarray(0, 10));
  assert.deepEqual(await value(watch), gap(1, 1, 'truncated'));
  assert.equal(peer.connections, 1);
  assert.deepEqual(await value(watch), connected(2));
  assert.deepEqual(await value(watch), first);
  const closed = once(socket, 'close');
  await watch.return();
  await closed;
  assert.equal((await watch.next()).done, true);
  assert.deepEqual(peer.requests, [
    wire.connect, wire.register, wire.connect, wire.register, wire.unregister, wire.exit3,
  ]);
  assert.equal(getEventListeners(config.signal, 'abort').length, 0);
});

test('one budget across repeated interruptions and setup failures, capped delay and final gap', async t => {
  let socket;
  const { watch, peer, config } = await setup(t, (client, hex, n) => {
    if (n === 2 || n === 4) return client.end();
    socket = client;
    standard(client, hex);
  }, { maxRetries: 3, initialDelayMs: 2, maxDelayMs: 3 });
  assert.deepEqual(await value(watch), connected(1));
  socket.end();
  assert.deepEqual(await value(watch), gap(1, 2));
  assert.deepEqual(await value(watch), gap(2, 3));
  assert.deepEqual(await value(watch), connected(3));
  socket.end();
  assert.deepEqual(await value(watch), gap(3, 3));
  assert.deepEqual(await value(watch), gap(4, null));
  assert.equal(getEventListeners(config.signal, 'abort').length, 0);
  await assert.rejects(watch.next(), { code: 'disconnected' });
  assert.equal((await watch.next()).done, true);
  assert.equal(peer.connections, 4);
});

for (const stage of ['setup', 'backoff', 'listening']) {
  for (const action of ['close', 'abort']) {
    test(action + ' interrupts pending next during ' + stage, async t => {
      const started = Promise.withResolvers();
      const { peer, watch, controller } = await setup(t, (socket, hex) => {
        started.resolve();
        if (stage === 'backoff') return socket.end();
        if (stage === 'listening') standard(socket, hex);
      }, { initialDelayMs: 60000, maxDelayMs: 60000, timeoutMs: 60000 });
      if (stage === 'backoff') assert.deepEqual(await value(watch), gap(1, 60000));
      if (stage === 'listening') assert.deepEqual(await value(watch), connected(1));
      const pending = watch.next();
      await started.promise;
      await assert.rejects(watch.next(), { code: 'busy' });
      if (action === 'abort') {
        controller.abort('private reason');
        await assert.rejects(pending, { code: 'cancelled', message: 'Device session: cancelled' });
      } else {
        const closing = watch.close();
        assert.equal(await watch.close(), await closing);
        assert.equal((await pending).done, true);
      }
      await watch.close();
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
      assert.equal(peer.connections, 1);
      if (stage === 'listening' && action === 'close') assert.equal(peer.requests.at(-1), wire.exit3);
    });
  }
}

test('do not retry authentication refusal', async t => {
  const { watch, peer } = await setup(t, (socket, hex) =>
    socket.write(hex === wire.connect ? wire.unauth : wire.reject, 'hex'), { commKey: 12345 });
  await assert.rejects(watch.next(), { code: 'auth-rejected' });
  assert.equal(peer.connections, 1);
  assert.equal((await watch.next()).done, true);
});

test('do not retry stream overflow or protocol errors', async t => {
  for (const code of ['overflow', 'bad-checksum']) {
    let socket;
    const { watch, peer } = await setup(t, (client, hex) => {
      socket = client;
      standard(client, hex);
    }, { capacity: 1 });
    await watch.next();
    const closed = once(socket, 'close');
    const corrupt = event();
    corrupt[16] ^= 1;
    socket.write(code === 'overflow' ? Buffer.concat([event(), event()]) : corrupt);
    await closed;
    await assert.rejects(watch.next(), { code });
    assert.equal(peer.connections, 1);
  }
});

test('no retries on zero budget, redact causes and stop on timeout', async t => {
  const { watch, peer } = await setup(t, () => {}, { maxRetries: 0, timeoutMs: 100 });
  assert.deepEqual(await value(watch), gap(1, null, 'timeout'));
  await assert.rejects(watch.next(), error => error.code === 'timeout' && !('cause' in error));
  assert.equal(peer.connections, 1);
});

test('a refused loopback connection cannot leak socket details through gap or exhaustion', async () => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  const watch = new AttendanceWatch({ host: '127.0.0.1', port, layout: 'event32', maxRetries: 0 });
  assert.deepEqual(await value(watch), gap(1, null, 'network'));
  await assert.rejects(watch.next(), error => error.code === 'network' && !('cause' in error));
});

test('for-await break surfaces an explicit unregistration failure without reconnect', async t => {
  const { watch, peer } = await setup(t, (socket, hex) => {
    if (hex === wire.unregister) return socket.write(peerPacket(2001, 2));
    standard(socket, hex);
  });
  await assert.rejects(async () => {
    for await (const item of watch) {
      assert.deepEqual(item, connected(1));
      break;
    }
  }, { code: 'device-rejected' });
  assert.equal(peer.connections, 1);
});

test('invalid recovery policies fail synchronously before network access', () => {
  const base = { host: '127.0.0.1', layout: 'event32' };
  for (const values of [
    { maxRetries: -1 }, { maxRetries: 101 }, { maxRetries: '1' }, { maxRetries: 0.1 },
    { initialDelayMs: 0 }, { initialDelayMs: 5001 }, { maxDelayMs: 60001 }, { maxDelayMs: NaN },
  ]) assert.throws(() => new AttendanceWatch({ ...base, ...values }), RangeError);
});

test('aborted before first pull, or returned before first pull, never dials', async t => {
  const { controller, watch, config, peer } = await setup(t, () => assert.fail('unexpected request'));
  controller.abort();
  await assert.rejects(watch.next(), { code: 'cancelled' });
  const unopened = new AttendanceWatch({ ...config, signal: undefined });
  await unopened.return();
  assert.equal((await unopened.next()).done, true);
  assert.equal(peer.connections, 0);
});

test('a malformed event during unregistration fails watch close without an ACK or retry', async t => {
  const { watch, peer, controller } = await setup(t, (socket, hex) => {
    if (hex !== wire.unregister) return standard(socket, hex);
    const wrongLayout = peerPacket(500, 0, Buffer.alloc(36), 1);
    socket.write(Buffer.concat([wrongLayout, Buffer.from(wire.bye, 'hex')]));
  });
  assert.deepEqual(await value(watch), connected(1));
  const pending = watch.next();
  await assert.rejects(watch.close(), { code: 'unexpected-event' });
  assert.equal((await pending).done, true);
  assert.equal((await watch.next()).done, true);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  assert.deepEqual(peer.requests, [wire.connect, wire.register, wire.unregister]);
  assert.equal(peer.connections, 1);
});
