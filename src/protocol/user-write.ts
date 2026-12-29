import { RecordFormatError, type UserRecord } from './records.js';

export function isWritableUserId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{1,9}$/.test(value);
}

export function checkUserIdentity(uid: number, userId: string): void {
  if (!Number.isInteger(uid) || uid < 1 || uid > 0xffff) {
    throw new RecordFormatError('Expected a positive 16-bit UID');
  }
  if (!isWritableUserId(userId)) {
    throw new RecordFormatError('Expected one to nine ASCII digits for the external ID');
  }
}

function checkNameBytes(nameBytes: Uint8Array): void {
  if (!(nameBytes instanceof Uint8Array) || nameBytes.length < 1 || nameBytes.length > 24
    || nameBytes.includes(0)) {
    throw new RecordFormatError('Expected one to 24 nonzero name bytes');
  }
}

/** Compare the full padded field, including bytes after the first NUL. Internal only. */
export function hasUserName72(row: Uint8Array, expected: Uint8Array): boolean {
  return row.length === 72 && expected.length <= 24
    && row.subarray(11, 35).every((byte, index) => byte === (expected[index] ?? 0));
}

/** Copy one unprefixed row, including sensitive fields. Clear the complete old name. */
export function replaceUserName72(row: Uint8Array, nameBytes: Uint8Array): Uint8Array {
  if (!(row instanceof Uint8Array) || row.length !== 72) {
    throw new RecordFormatError('Expected one unprefixed 72-byte user row');
  }
  checkNameBytes(nameBytes);
  const updated = new Uint8Array(row);
  updated.fill(0, 11, 35);
  updated.set(nameBytes, 11);
  return updated;
}

/** One unprefixed 72-byte ordinary user. No credentials, card or privilege bits. */
export function encodeUser72({ uid, userId, nameBytes }: UserRecord): Uint8Array {
  checkUserIdentity(uid, userId);
  checkNameBytes(nameBytes);
  const row = new Uint8Array(72);
  new DataView(row.buffer).setUint16(0, uid, true);
  row.set(nameBytes, 11);
  for (let i = 0; i < userId.length; i++) row[48 + i] = userId.charCodeAt(i);
  return row;
}
