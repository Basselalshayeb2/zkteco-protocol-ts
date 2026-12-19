import { Attempt } from './attempt.js';

const CONNECT = 1000;
const EXIT = 1001;

export function connectAttempt(deadlineMs: number) {
  return new Attempt<{ sessionId: number }>(CONNECT, undefined, 0, deadlineMs, packet =>
    packet.data.length === 0
      ? { status: 'complete', sessionId: packet.sessionId }
      : { status: 'failed', reason: 'bad-ack-length' });
}

export function exitAttempt(sessionId: number, replyId: number, deadlineMs: number) {
  return new Attempt<object>(EXIT, sessionId, replyId, deadlineMs, packet =>
    packet.data.length === 0
      ? { status: 'complete' }
      : { status: 'failed', reason: 'bad-ack-length' });
}

/** Match pyzk's counter sequence. The first request after CONNECT uses 1. */
export function nextReplyId(previous: number): number {
  return (previous + 1) % 0xffff;
}
