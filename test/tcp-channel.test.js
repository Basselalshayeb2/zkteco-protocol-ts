import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { TcpChannel } from '../dist/session/tcp-channel.js';
import { connectAttempt, exitAttempt } from '../dist/session/control.js';
import { TimeReadAttempt } from '../dist/session/time-read-attempt.js';
import { loopback } from './fixtures/loopback.js';
import { wire } from './fixtures/session.js';

const deadline = () => performance.now() + 2000;

async function openChannel(t, respond) {
  const peer = await loopback(t, respond);
  const channel = new TcpChannel(peer.host, peer.port);
  t.after(() => channel.destroy());
  return { peer, channel };
}

test('real loopback socket handles CONNECT, two reads and EXIT on one connection', async t => {
  const replies = new Map([
    [wire.connect, wire.ready], [wire.time, wire.ack], [wire.time2, wire.ack2], [wire.exit3, wire.bye3],
  ]);
  const { peer, channel } = await openChannel(t, (socket, hex) => {
    const response = Buffer.from(replies.get(hex), 'hex');
    socket.write(response.subarray(0, 5));
    setImmediate(() => socket.write(response.subarray(5)));
  });
  const { sessionId } = await channel.exchange(connectAttempt(deadline()));
  assert.equal(sessionId, 0x1234);
  const controller = new AbortController();
  const first = await channel.exchange(new TimeReadAttempt(sessionId, 1, deadline()), controller.signal);
  assert.equal(first.time.month, 3);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  const second = await channel.exchange(new TimeReadAttempt(sessionId, 2, deadline()));
  assert.equal(second.time.month, 1);
  await channel.exchange(exitAttempt(sessionId, 3, deadline()));
  await channel.destroy();
  assert.equal(peer.connections, 1);
  assert.deepEqual(peer.requests, [...replies.keys()]);
});

test('a silent peer expires and releases the abort listener and socket', async t => {
  const { channel } = await openChannel(t, () => {});
  const controller = new AbortController();
  await assert.rejects(channel.exchange(connectAttempt(performance.now() + 80), controller.signal),
    { code: 'timeout' });
  assert.equal(channel.destroyed, true);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  await channel.destroy();
});

test('cancellation while waiting for CONNECT cannot strand another exchange', async t => {
  const controller = new AbortController();
  const { channel } = await openChannel(t, () => controller.abort());
  const first = channel.exchange(connectAttempt(deadline()), controller.signal);
  await assert.rejects(channel.exchange(connectAttempt(deadline())), { code: 'busy' });
  await assert.rejects(first, { code: 'cancelled' });
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  await Promise.all([channel.destroy(), channel.destroy()]);
});

test('mid-frame disconnect surfaces truncation', async t => {
  const { channel } = await openChannel(t, socket => socket.end(wire.ready.slice(0, 20), 'hex'));
  await assert.rejects(channel.exchange(connectAttempt(deadline())), { code: 'truncated' });
});

test('an expired deadline does not send anything', async t => {
  const { peer, channel } = await openChannel(t, () => {});
  await assert.rejects(channel.exchange(connectAttempt(0)), { code: 'timeout' });
  await channel.destroy();
  assert.equal(peer.connections, 0);
});

test('destroy settles an outstanding request and is idempotent', async t => {
  const { channel } = await openChannel(t, () => {});
  const pending = channel.exchange(connectAttempt(deadline()));
  const closed = channel.destroy();
  await assert.rejects(pending, { code: 'closed' });
  await Promise.all([closed, channel.destroy()]);
});
