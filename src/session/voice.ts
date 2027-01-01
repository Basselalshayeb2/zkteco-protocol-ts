import { Attempt } from './attempt.js';
import { nextReplyId, type Connection } from './control.js';

const TEST_VOICE = 1017;
const ACK_ERROR = 2001;

/** Indexed prompt variant only. The older address/length format is a different contract. */
export function requestVoice(
  session: Connection, index: number, deadline: number, signal: AbortSignal | undefined, onDispatch: () => void,
) {
  const payload = new Uint8Array(4);
  new DataView(payload.buffer).setUint32(0, index, true);
  session.replyId = nextReplyId(session.replyId);
  const attempt = new Attempt<{ rejected: boolean }>(
    TEST_VOICE, session.sessionId, session.replyId, deadline, ({ code, data }) =>
      data.length === 0
        ? { status: 'complete', rejected: code === ACK_ERROR }
        : { status: 'failed', reason: 'bad-ack-length' },
    payload, 'control', [ACK_ERROR],
  );
  return session.channel.exchange(attempt, signal, onDispatch);
}
