// Isolated in-memory simulator only. No audio device, file or terminal endpoint.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TcpDevice } from 'zkteco-protocol-ts';
import { Attempt } from '../dist/session/attempt.js';
import { connectAttempt } from '../dist/session/control.js';
import { TcpChannel } from '../dist/session/tcp-channel.js';
import { setup } from './simulator-fixture.mjs';

const limits = { timeout: 10000 };
const trial = { variant: 'index32le', index: 10 };

test('the simulated voice handler also accepts malformed data, so its ACK cannot validate an index', limits, async t => {
  const { endpoint, engine, unhandled } = await setup(t);
  assert.equal(endpoint.host, '127.0.0.1');
  const channel = new TcpChannel('127.0.0.1', engine.tcpPort);
  try {
    const deadline = performance.now() + 5000;
    const { sessionId } = await channel.exchange(connectAttempt(deadline), t.signal);
    for (const [i, payload] of [Buffer.alloc(0), Buffer.of(10), Buffer.of(10, 0, 0, 0)].entries()) {
      const result = await channel.exchange(new Attempt(1017, sessionId, i + 1, deadline,
        packet => ({ status: 'complete', length: packet.data.length }), payload), t.signal);
      assert.equal(result.length, 0);
    }
    assert.deepEqual(unhandled, []);
  } finally {
    await channel.destroy();
  }
});

test('one opt-in prompt yields only a command status, including a forced refusal', limits, async t => {
  const { endpoint, engine } = await setup(t);
  const client = new TcpDevice({ ...endpoint, allowVoicePlayback: true });
  try {
    assert.deepEqual(await client.playVoice(trial), { status: 'acknowledged', audible: 'unverified' });
    engine.setFault({ errorOnCommand: 1017 });
    assert.deepEqual(await client.playVoice(trial), { status: 'rejected', audible: 'unverified' });
  } finally {
    await client.close();
  }
});
