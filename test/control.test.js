import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectAttempt, exitAttempt, nextReplyId } from '../dist/session/control.js';
import { wire } from './fixtures/session.js';

test('CONNECT starts at zero and takes the assigned session ID from the ACK', () => {
  for (let split = 0; split < 16; split++) {
    const attempt = connectAttempt(100);
    assert.equal(Buffer.from(attempt.request).toString('hex'), wire.connect);
    const ack = Buffer.from(wire.ready, 'hex');
    attempt.receive(ack.subarray(0, split), 1);
    assert.equal(attempt.result.status, 'pending');
    attempt.receive(ack.subarray(split), 2);
    assert.deepEqual(attempt.result, { status: 'complete', sessionId: 0x1234 });
  }
});

test('authentication required stops the exchange', () => {
  const attempt = connectAttempt(100);
  attempt.receive(Buffer.from(wire.unauth, 'hex'), 1);
  assert.deepEqual(attempt.result, { status: 'failed', reason: 'auth-required', code: 2005 });
});

test('control packets require the expected reply number and empty data', () => {
  const connect = connectAttempt(100);
  connect.receive(Buffer.from(wire.bye1, 'hex'), 1);
  assert.equal(connect.result.status, 'pending');
  const exit = exitAttempt(0x1234, 1, 100);
  assert.equal(Buffer.from(exit.request).toString('hex'), wire.exit1);
  exit.receive(Buffer.from(wire.ack, 'hex'), 1);
  assert.deepEqual(exit.result, { status: 'failed', reason: 'bad-ack-length' });
});

test('counter wraps from 65534 to zero', () => {
  assert.equal(nextReplyId(0), 1);
  assert.equal(nextReplyId(65533), 65534);
  assert.equal(nextReplyId(65534), 0);
});
