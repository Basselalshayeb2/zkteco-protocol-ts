import { Attempt } from './attempt.js';
import { nextReplyId, type Connection } from './control.js';

const USER_WRQ = 8;
const REFRESH_DATA = 1013;
const ACK_ERROR = 2001;

/** A write refusal is distinct from a malformed reply or an unconfirmed refresh. */
export function writeUser(
  session: Connection, row: Uint8Array, deadline: number, signal: AbortSignal | undefined,
  onDispatch: () => void,
) {
  session.replyId = nextReplyId(session.replyId);
  const attempt = new Attempt<{ rejected: boolean }>(
    USER_WRQ, session.sessionId, session.replyId, deadline, ({ code, data }) =>
      data.length === 0
        ? { status: 'complete', rejected: code === ACK_ERROR }
        : { status: 'failed', reason: 'bad-ack-length' },
    row, 'info', [ACK_ERROR],
  );
  return session.channel.exchange(attempt, signal, onDispatch);
}

export function refreshData(session: Connection, deadline: number, signal?: AbortSignal) {
  session.replyId = nextReplyId(session.replyId);
  const attempt = new Attempt<object>(REFRESH_DATA, session.sessionId, session.replyId, deadline,
    ({ data }) => data.length === 0
      ? { status: 'complete' } : { status: 'failed', reason: 'bad-ack-length' });
  return session.channel.exchange(attempt, signal);
}
