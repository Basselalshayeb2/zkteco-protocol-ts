import { Attempt } from './attempt.js';
import { nextReplyId, type Connection } from './control.js';

const GET_VERSION = 1100;
const OPTIONS_RRQ = 11;
const GET_FREE_SIZES = 50;
const optionKeys = {
  name: '~DeviceName',
  platform: '~Platform',
  serial: '~SerialNumber',
} as const;
export type TextField = 'firmware' | keyof typeof optionKeys;

function readInfo(session: Connection, command: number, deadline: number, signal?: AbortSignal, key?: string) {
  session.replyId = nextReplyId(session.replyId);
  const attempt = new Attempt<{ data: Uint8Array }>(
    command, session.sessionId, session.replyId, deadline,
    ({ data }) => ({ status: 'complete', data }), key ? Buffer.from(key + '\0', 'ascii') : undefined, 'info',
  );
  return session.channel.exchange(attempt, signal);
}

export async function readDeviceText(session: Connection, field: TextField, deadline: number, signal?: AbortSignal) {
  const key = field === 'firmware' ? undefined : optionKeys[field];
  const { data } = await readInfo(session, key ? OPTIONS_RRQ : GET_VERSION, deadline, signal, key);
  return { data, key };
}

export function readCapacity(session: Connection, deadline: number, signal?: AbortSignal) {
  return readInfo(session, GET_FREE_SIZES, deadline, signal);
}
