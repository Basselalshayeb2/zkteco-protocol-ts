// Offline datagram experiment. No external endpoint or transport selection in the SDK.
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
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
function exchange(client, code, sessionId, replyId, budget = 2000) {
  const deadline = performance.now() + budget;
  const request = encodePacket({ code, sessionId, replyId, data: new Uint8Array() });
  return new Promise((resolve, reject) => {
    const timeout = () => fail(new Error('timeout'));
    const timer = setTimeout(timeout, budget);
    function done() {
      clearTimeout(timer);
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
    client.send(request, error => { if (error) fail(error); });
  });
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
