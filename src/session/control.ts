import { encodeCommKeyResponse } from '../protocol/comm-key.js';
import { Attempt } from './attempt.js';
import type { TcpChannel } from './tcp-channel.js';

export interface Connection {
  readonly channel: TcpChannel;
  readonly sessionId: number;
  replyId: number;
}

const CONNECT = 1000;
const EXIT = 1001;
const AUTH = 1102;
const ACK_ERROR = 2001;
const ACK_UNAUTH = 2005;

export function connectAttempt(deadlineMs: number, allowChallenge = false) {
  return new Attempt<{ sessionId: number; challenged?: true }>(CONNECT, undefined, 0, deadlineMs, packet => {
    if (packet.data.length !== 0) return { status: 'failed', reason: 'bad-ack-length' };
    if (packet.code === ACK_UNAUTH) return { status: 'complete', sessionId: packet.sessionId, challenged: true };
    return { status: 'complete', sessionId: packet.sessionId };
  }, undefined, 'control', allowChallenge ? [ACK_UNAUTH] : []);
}

/** CONNECT and any requested AUTH share the opening deadline and the same socket. */
export async function openSession(
  channel: TcpChannel, deadline: number, commKey?: number, signal?: AbortSignal,
): Promise<Connection> {
  const { sessionId, challenged } = await channel.exchange(connectAttempt(deadline, commKey !== undefined), signal);
  if (challenged && commKey !== undefined) {
    const auth = new Attempt<object>(AUTH, sessionId, 1, deadline, ({ code, data }) => {
      if (code === ACK_ERROR || code === ACK_UNAUTH) return { status: 'failed', reason: 'auth-rejected', code };
      return data.length === 0 ? { status: 'complete' } : { status: 'failed', reason: 'bad-ack-length' };
    }, encodeCommKeyResponse(commKey, sessionId), 'control', [ACK_ERROR, ACK_UNAUTH]);
    await channel.exchange(auth, signal);
    return { channel, sessionId, replyId: 1 };
  }
  return { channel, sessionId, replyId: 0 };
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
