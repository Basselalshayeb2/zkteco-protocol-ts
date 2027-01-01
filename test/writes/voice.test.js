import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { TcpDevice } from 'zkteco-protocol-ts';
import { loopback } from '../fixtures/loopback.js';
import { peerPacket } from '../fixtures/peer-packet.js';
import { wire } from '../fixtures/session.js';

const prompt = { variant: 'index32le', index: 10 };

async function setup(t, respond, options = {}) {
  let client;
  t.after(() => client?.close());
  const peer = await loopback(t, (socket, hex) => {
    if (hex === wire.connect) return socket.write(wire.ready, 'hex');
    const frame = Buffer.from(hex, 'hex');
    const id = frame.readUInt16LE(14);
    const command = frame.readUInt16LE(8);
    if (command === 1001) return socket.write(peerPacket(2000, id));
    if (command === 201) return socket.write(peerPacket(2000, id, Buffer.alloc(4)));
    assert.equal(command, 1017);
    return respond(socket, id, frame);
  });
  const endpoint = { host: peer.host, port: peer.port };
  client = new TcpDevice({ ...endpoint, allowVoicePlayback: true, ...options });
  return { peer, client, endpoint };
}

test('voice permission is separate from both user writes, no default index or inferred format', async t => {
  const { peer, client, endpoint } = await setup(t, assert.fail);
  const readonly = new TcpDevice({ ...endpoint, allowUserCreation: true, allowUserRename: true });
  await assert.rejects(readonly.playVoice(prompt), { code: 'writes-disabled' });
  assert.throws(() => new TcpDevice({ ...endpoint, allowVoicePlayback: 1 }), TypeError);
  await assert.rejects(client.createUser({}), { code: 'writes-disabled' });
  await assert.rejects(client.renameUser({}), { code: 'writes-disabled' });
  for (const index of [undefined, -1, 56, 1.5, '10', NaN, 0x100000000]) {
    await assert.rejects(client.playVoice({ ...prompt, index }), RangeError);
  }
  for (const options of [{ index: 10 }, { ...prompt, variant: 'address' }, { ...prompt, repeat: 2 }]) {
    await assert.rejects(client.playVoice(options), TypeError);
  }
  await assert.rejects(client.playVoice({ ...prompt, signal: AbortSignal.abort() }), { code: 'cancelled' });
  await readonly.close();
  assert.equal(peer.connections, 0);
});

test('one exact little-endian index per explicit call, no playback claim', async t => {
  const { client, peer } = await setup(t, (socket, id) => socket.write(peerPacket(2000, id)));
  for (const [i, index] of [0, 10, 55].entries()) {
    const input = { ...prompt, index };
    const pending = client.playVoice(input);
    input.index = 3;
    await assert.rejects(client.playVoice(prompt), { code: 'busy' });
    assert.deepEqual(await pending, { status: 'acknowledged', audible: 'unverified' });
    assert.equal(peer.requests[i + 1], peerPacket(1017, i + 1, Buffer.of(index, 0, 0, 0)).toString('hex'));
  }
  await client.close();
  assert.equal(peer.requests.length, 5);
});

test('an empty error reply is a refusal, never replayed', async t => {
  const { client, peer } = await setup(t, (socket, id) => socket.write(peerPacket(2001, id)));
  assert.deepEqual(await client.playVoice(prompt), { status: 'rejected', audible: 'unverified' });
  assert.equal(peer.requests.length, 2);
});

for (const [reason, reply] of [
  ['disconnected', socket => socket.end()],
  ['timeout', (socket, id) => socket.write(peerPacket(2000, id - 1))],
  ['bad-ack-length', (socket, id) => socket.write(peerPacket(2001, id, Buffer.of(1)))],
  ['bad-ack-length', (socket, id) => socket.write(peerPacket(2000, id, Buffer.of(1)))],
  ['cancelled', (_socket, _id, controller) => controller.abort('private reason')],
]) {
  test('uncertain prompt blocks playback even after a fresh read: ' + reason, async t => {
    const controller = new AbortController();
    const { client, peer } = await setup(t, (socket, id) => reply(socket, id, controller), { timeoutMs: 1000 });
    const result = await client.playVoice({ ...prompt, signal: controller.signal });
    assert.deepEqual(result, { status: 'unknown', reason, audible: 'unverified' });
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    assert.equal(peer.connections, 1);
    assert.equal(peer.requests.length, 2);
    assert.equal((await client.getTime()).year, 2000);
    assert.deepEqual(await client.playVoice(prompt), { status: 'not-started', reason: 'review-required' });
    assert.equal(peer.connections, 2);
    assert.equal(peer.requests.length, 4);
  });
}
