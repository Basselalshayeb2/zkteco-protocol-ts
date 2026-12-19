import { MAX_CHUNK_BYTES } from '../protocol/packet.js';
import { MAX_DATASET_BYTES } from '../protocol/records.js';
import { Attempt } from './attempt.js';
import { nextReplyId } from './control.js';
import type { TcpChannel } from './tcp-channel.js';

const PREPARE = 1500;
const DATA = 1501;
const FREE = 1502;
const REQUEST = 1503;
const READ_CHUNK = 1504;

export interface Connection {
  channel: TcpChannel;
  sessionId: number;
  replyId: number;
}

type Dataset = 'users' | 'attendance';
type Offer = { bytes: Uint8Array } | { size: number };

function requestDataset(kind: Dataset, sessionId: number, replyId: number, deadline: number) {
  const selector = new Uint8Array(11);
  selector[0] = 1;
  selector[1] = kind === 'users' ? 9 : 13;
  selector[3] = kind === 'users' ? 5 : 0;
  return new Attempt<Offer>(REQUEST, sessionId, replyId, deadline, ({ code, data }) => {
    if (code === DATA) return { status: 'complete', bytes: data };
    if (data.length !== 13 || data[0] !== 0) return { status: 'failed', reason: 'bad-transfer' };
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const size = view.getUint32(1, true);
    if (size > MAX_DATASET_BYTES) return { status: 'failed', reason: 'dataset-too-large' };
    if (size < 4 || size !== view.getUint32(5, true)) return { status: 'failed', reason: 'bad-transfer' };
    return { status: 'complete', size };
  }, selector, 'bulk', [DATA]);
}

function chunkAttempt(sessionId: number, replyId: number, deadline: number, offset: number, target: Uint8Array) {
  const range = new Uint8Array(8);
  const view = new DataView(range.buffer);
  view.setUint32(0, offset, true);
  view.setUint32(4, target.length, true);
  let prepared = false;
  let used = 0;
  return new Attempt<object>(READ_CHUNK, sessionId, replyId, deadline, ({ code, data }) => {
    if (code === PREPARE) {
      if (prepared || data.length !== 8 ||
        new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true) !== target.length) {
        return { status: 'failed', reason: 'bad-transfer' };
      }
      prepared = true;
      return { status: 'pending' };
    }
    if (code === DATA) {
      if (!data.length || used + data.length > target.length) return { status: 'failed', reason: 'bad-transfer' };
      // Some pyzk responses skip PREPARE and carry the entire requested range.
      if (!prepared && data.length !== target.length) return { status: 'failed', reason: 'bad-transfer' };
      target.set(data, used);
      used += data.length;
      return prepared ? { status: 'pending' } : { status: 'complete' };
    }
    if (!prepared || used !== target.length || data.length !== 0) {
      return { status: 'failed', reason: 'bad-transfer' };
    }
    return { status: 'complete' };
  }, range, 'bulk', [PREPARE, DATA]);
}

/** One deadline covers the initial query, every range and final buffer release. */
export async function readDataset(session: Connection, kind: Dataset, deadline: number, signal?: AbortSignal) {
  const { channel, sessionId } = session;
  function next() {
    session.replyId = nextReplyId(session.replyId);
    return session.replyId;
  }
  const offer = await channel.exchange(requestDataset(kind, sessionId, next(), deadline), signal);
  if ('bytes' in offer) return offer.bytes;

  const bytes = new Uint8Array(offer.size);
  for (let offset = 0; offset < bytes.length; offset += MAX_CHUNK_BYTES) {
    const target = bytes.subarray(offset, offset + MAX_CHUNK_BYTES);
    await channel.exchange(chunkAttempt(sessionId, next(), deadline, offset, target), signal);
  }
  await channel.exchange(new Attempt<object>(FREE, sessionId, next(), deadline, packet =>
    packet.data.length === 0 ? { status: 'complete' } : { status: 'failed', reason: 'bad-ack-length' }), signal);
  return bytes;
}
