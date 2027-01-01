// Offline datagram experiment. No external endpoint or transport selection in the SDK.
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { addAbortListener, getEventListeners, once } from 'node:events';
import { test } from 'node:test';
import { decodeDeviceTime, decodePacket, encodePacket } from 'zkteco-protocol-ts/core';
import { wire } from '../test/fixtures/session.js';

const host = '127.0.0.1';
const inner = key => Buffer.from(wire[key], 'hex').subarray(8);
const expectedTime = { year: 2000, month: 3, day: 1, hour: 1, minute: 2, second: 3 };

async function bind(t) {
  const socket = createSocket('udp4');
  socket.bind(0, host);
  await once(socket, 'listening');
  t.after(() => new Promise(resolve => socket.close(resolve)));
  return socket;
}

async function pair(t, respond) {
  const server = await bind(t);
  const client = await bind(t);
  const requests = [];
  server.on('message', (message, remote) => {
    requests.push(message);
    respond(message, bytes => server.send(bytes, remote.port, host));
  });
  client.connect(server.address().port, host);
  await once(client, 'connect');
  return { client, requests };
}

// Local policy for this experiment. Ignore unrelated IDs, never join datagrams,
// never extend a deadline for incoming traffic and never replay a request.
const sockets = new WeakMap();
async function exchange(client, code, sessionId, replyId, budget = 2000, signal) {
  signal?.throwIfAborted();
  const previous = sockets.get(client);
  if (previous?.pending) throw new Error('busy');
  if (previous?.retired) throw new Error('retired');
  // One session per socket. Do not wrap at 65535 or recycle IDs after a timeout.
  if (previous && (code === 1000 || replyId <= previous.replyId || sessionId !== previous.sessionId)) {
    throw new Error('fresh-socket-required');
  }
  const deadline = performance.now() + budget;
  const request = encodePacket({ code, sessionId, replyId, data: new Uint8Array() });
  const state = { pending: true, retired: false, replyId, sessionId };
  sockets.set(client, state);
  try {
    const packet = await new Promise((resolve, reject) => {
      const timeout = () => fail(new Error('timeout'));
      const timer = setTimeout(timeout, budget);
      const abort = signal && addAbortListener(signal, () => fail(signal.reason));
      function done() {
        clearTimeout(timer);
        abort?.[Symbol.dispose]();
        client.off('message', receive);
        client.off('error', fail);
      }
      function fail(error) {
        done();
        reject(error);
      }
      function receive(message) {
        if (performance.now() >= deadline) return timeout();
        const result = decodePacket(message);
        if (result.status !== 'valid') return fail(new Error(result.reason));
        const { packet } = result;
        if (packet.replyId !== replyId || (code !== 1000 && packet.sessionId !== sessionId)) return;
        if (packet.code !== 2000) return fail(new Error('refused'));
        if (packet.data.length !== (code === 201 ? 4 : 0)) return fail(new Error('bad-payload'));
        done();
        resolve(packet);
      }
      client.once('error', fail);
      client.on('message', receive);
      try {
        client.send(request, error => { if (error) fail(error); });
      } catch (error) {
        fail(error);
      }
    });
    state.sessionId = packet.sessionId;
    state.retired = code === 1001;
    return packet;
  } catch (error) {
    state.retired = true;
    throw error;
  } finally {
    state.pending = false;
  }
}

test('one inner packet per datagram through CONNECT, GET_TIME and EXIT', async t => {
  const { client, requests } = await pair(t, (message, send) => {
    const key = new Map([[1000, 'ready'], [201, 'ack'], [1001, 'bye']]).get(message.readUInt16LE(0));
    send(inner(key));
  });
  const { sessionId } = await exchange(client, 1000, 0, 0);
  assert.equal(sessionId, 0x1234);
  const reply = await exchange(client, 201, sessionId, 1);
  assert.deepEqual(decodeDeviceTime(reply.data), expectedTime);
  await exchange(client, 1001, sessionId, 2);
  assert.deepEqual(requests, ['connect', 'time', 'exit'].map(inner));
});

test('early, duplicate and wrong-session replies cannot satisfy the next request', async t => {
  const wrong = encodePacket({ code: 2000, replyId: 1, sessionId: 42, data: new Uint8Array(4) });
  const { client } = await pair(t, (message, send) => {
    if (message.equals(inner('time'))) {
      send(inner('ack2'));
      send(wrong);
      send(inner('ready'));
      send(inner('ack'));
      send(inner('ack'));
    } else {
      send(inner('ack'));
      send(inner('ack2'));
    }
  });
  const first = await exchange(client, 201, 0x1234, 1);
  assert.deepEqual(decodeDeviceTime(first.data), expectedTime);
  const second = await exchange(client, 201, 0x1234, 2);
  assert.deepEqual(decodeDeviceTime(second.data), { ...expectedTime, month: 1, hour: 0, minute: 0, second: 0 });
  assert.equal(client.listenerCount('message'), 0);
});

test('a matching reply from another port cannot complete the exchange', async t => {
  const other = await bind(t);
  const sent = Promise.withResolvers();
  const { client } = await pair(t, () => {
    other.send(inner('ack'), client.address().port, host, error => {
      if (error) sent.reject(error);
      else sent.resolve();
    });
  });
  await Promise.all([sent.promise, assert.rejects(exchange(client, 201, 0x1234, 1, 200), /timeout/)]);
});

test('loss and stale replies time out without retransmission', async t => {
  const { client, requests } = await pair(t, (_, send) => {
    send(inner('ready'));
    send(inner('ack2'));
  });
  await assert.rejects(exchange(client, 201, 0x1234, 1, 150), /timeout/);
  assert.deepEqual(requests, [inner('time')]);
  assert.equal(client.listenerCount('message'), 0);
  assert.equal(client.listenerCount('error'), 0);
});

for (const [label, datagrams, reason] of [
  ['split payload', [inner('ack').subarray(0, 6), inner('ack').subarray(6)], /bad-length/],
  ['combined packets', [Buffer.concat([inner('ack'), inner('ack')])], /bad-length/],
  ['TCP envelope', [Buffer.from(wire.ack, 'hex')], /bad-length/],
  ['corrupt checksum', [Buffer.from(inner('ack')).fill(0, 2, 4)], /bad-checksum/],
  ['empty success payload', [inner('bye1')], /bad-payload/],
  ['refusal', [inner('reject')], /refused/],
]) {
  test(label + ' terminates the exchange', async t => {
    const { client } = await pair(t, (_, send) => datagrams.forEach(send));
    await assert.rejects(exchange(client, 201, 0x1234, 1), reason);
    assert.equal(client.listenerCount('message'), 0);
  });
}

test('overlap, reusing an ID or switching sessions cannot send a second request', async t => {
  const { client, requests } = await pair(t, (_, send) => send(inner('ack')));
  const first = exchange(client, 201, 0x1234, 1);
  await assert.rejects(exchange(client, 201, 0x1234, 2), /busy/);
  await first;
  for (const args of [[201, 0x1234, 1], [201, 0x1234, 0], [1000, 0, 2], [201, 42, 2]]) {
    await assert.rejects(exchange(client, ...args), /fresh-socket-required/);
  }
  assert.deepEqual(requests, [inner('time')]);
});

test('clock replies cannot be distinguished by ID after wrap, so a new socket is required', async t => {
  const last = encodePacket({ code: 2000, sessionId: 0x1234, replyId: 65535, data: new Uint8Array(4) });
  const { client, requests } = await pair(t, (_, send) => send(last));
  await exchange(client, 201, 0x1234, 65535);
  await assert.rejects(exchange(client, 201, 0x1234, 0), /fresh-socket-required/);
  assert.equal(requests.length, 1);
});

test('pre-dispatch cancellation leaves the socket available and EXIT retires it', async t => {
  const { client, requests } = await pair(t, (_, send) => send(inner('bye')));
  await assert.rejects(exchange(client, 201, 0x1234, 1, 2000, AbortSignal.abort()), { name: 'AbortError' });
  const controller = new AbortController();
  await exchange(client, 1001, 0x1234, 2, 2000, controller.signal);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  await assert.rejects(exchange(client, 201, 0x1234, 3), /retired/);
  assert.deepEqual(requests, [inner('exit')]);
});

test('a late matching response after cancellation cannot revive a socket', async t => {
  const controller = new AbortController();
  const { client, requests } = await pair(t, (_, send) => {
    controller.abort();
    send(inner('ack'));
  });
  const late = once(client, 'message');
  await assert.rejects(exchange(client, 201, 0x1234, 1, 2000, controller.signal), { name: 'AbortError' });
  const [delayed] = await late;
  assert.deepEqual(delayed, inner('ack'));
  await assert.rejects(exchange(client, 201, 0x1234, 2), /retired/);
  assert.deepEqual(requests, [inner('time')]);
  assert.equal(client.listenerCount('message'), 0);
  assert.equal(client.listenerCount('error'), 0);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('unrelated traffic cannot renew the clock deadline', async t => {
  let interval;
  const { client, requests } = await pair(t, (_, send) => {
    interval = setInterval(() => send(inner('ack2')), 5);
  });
  const controller = new AbortController();
  try {
    await assert.rejects(exchange(client, 201, 0x1234, 1, 250, controller.signal), /timeout/);
    await assert.rejects(exchange(client, 201, 0x1234, 2), /retired/);
    assert.deepEqual(requests, [inner('time')]);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    assert.equal(client.listenerCount('message'), 0);
  } finally {
    clearInterval(interval);
  }
});
