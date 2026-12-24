import { RecordFormatError, type UserRecord } from './records.js';

export function isWritableUserId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{1,9}$/.test(value);
}

/** One unprefixed 72-byte ordinary user. No credentials, card or privilege bits. */
export function encodeUser72({ uid, userId, nameBytes }: UserRecord): Uint8Array {
  if (!Number.isInteger(uid) || uid < 1 || uid > 0xffff) {
    throw new RecordFormatError('Expected a positive 16-bit UID');
  }
  if (!isWritableUserId(userId)) {
    throw new RecordFormatError('Expected one to nine ASCII digits for the external ID');
  }
  if (!(nameBytes instanceof Uint8Array) || nameBytes.length < 1 || nameBytes.length > 24
    || nameBytes.includes(0)) {
    throw new RecordFormatError('Expected one to 24 nonzero name bytes');
  }
  const row = new Uint8Array(72);
  new DataView(row.buffer).setUint16(0, uid, true);
  row.set(nameBytes, 11);
  for (let i = 0; i < userId.length; i++) row[48 + i] = userId.charCodeAt(i);
  return row;
}
