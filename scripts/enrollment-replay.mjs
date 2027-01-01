import { readFileSync } from 'node:fs';
import { Attempt } from '../dist/session/attempt.js';
import { PacketReader } from '../dist/session/packet-reader.js';
import { decodeEnrollmentEvent } from '../lab-dist/enrollment-result.js';

export const frames = Object.fromEntries(readFileSync('lab/enrollment-frames.txt', 'ascii').trim().split(/\r?\n/).map(line => {
  const [name, hex] = line.split(' ');
  return [name, Buffer.from(hex, 'hex')];
}));

export function* replay(chunks, expectStart = false) {
  const reader = new PacketReader('event');
  for (let chunk of chunks) {
    while (chunk.length) {
      let next;
      const { error, consumed } = reader.receive(chunk, packet => {
        next = packet;
        return false;
      });
      if (error) throw new Error(error);
      chunk = chunk.subarray(consumed);
      if (!next) continue;
      if (expectStart) {
        expectStart = false;
        // An event before the start reply cannot be attributed to this attempt.
        // Exercise the existing control matcher without sending its request.
        const start = new Attempt(61, 0x1234, 1, 1000, () => ({ status: 'complete' }));
        if (next.data.length !== 0) throw new Error('Unexpected start payload');
        start.receiveControl(next, 0);
        if (start.result.status === 'complete') yield 'accepted';
        else if (start.result.reason === 'device-rejected') yield 'rejected';
        else throw new Error('Unmatched start');
      } else {
        const event = decodeEnrollmentEvent(next);
        if (!event) throw new Error('Unexpected event');
        yield event;
      }
    }
  }
  if (reader.partial) throw new Error('Truncated event');
}
