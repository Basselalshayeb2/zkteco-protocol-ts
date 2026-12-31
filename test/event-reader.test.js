import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventReader } from '../dist/session/event-reader.js';
import { peerPacket } from './fixtures/peer-packet.js';

test('ACK backpressure stops processing the rest of the batch', () => {
  const first = peerPacket(500, 0, Buffer.alloc(32, 1), 1);
  const second = peerPacket(500, 0, Buffer.alloc(32, 2), 1);
  const delivered = [];
  const reader = new EventReader(0x1234, bytes => delivered.push(bytes[0]), () => false, assert.fail);
  assert.throws(() => reader.receive(Buffer.concat([first, second])), { code: 'backpressure' });
  assert.deepEqual(delivered, [1]);
});
