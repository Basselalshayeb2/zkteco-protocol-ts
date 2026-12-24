import { decodeDeviceTime, type DeviceTime } from './device-time.js';

export type UserLayout = 'user72' | 'user28';
export type AttendanceLayout = 'attendance40' | 'attendance16' | 'attendance8';

export interface UserRecord {
  uid: number;
  userId: string;
  nameBytes: Uint8Array;
}

export interface AttendanceRecord {
  /** Short layouts omit one of the identifiers. Never substitute one for the other. */
  uid?: number;
  userId?: string;
  verification: number;
  punch: number;
  time: DeviceTime;
}

// Bound both the raw transfer and the number of decoded objects.
export const MAX_DATASET_BYTES = 4 * 1024 * 1024;
const MAX_ROWS = 100_000;

export class RecordFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecordFormatError';
  }
}

function rows<T>(payload: Uint8Array, width: number, parse: (view: DataView, bytes: Uint8Array) => T): T[] {
  if (payload.length < 4 || payload.length > MAX_DATASET_BYTES) {
    throw new RecordFormatError('Unsupported dataset size');
  }
  const declared = new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true);
  if (declared !== payload.length - 4 || declared % width !== 0 || declared / width > MAX_ROWS) {
    throw new RecordFormatError('Dataset length does not match the selected record layout');
  }
  const result: T[] = [];
  for (let offset = 4; offset < payload.length; offset += width) {
    const bytes = payload.subarray(offset, offset + width);
    result.push(parse(new DataView(bytes.buffer, bytes.byteOffset, width), bytes));
  }
  return result;
}

function beforeNull(bytes: Uint8Array): Uint8Array {
  const end = bytes.indexOf(0);
  return end < 0 ? bytes : bytes.subarray(0, end);
}

/** Identifiers are opaque printable ASCII. Reject unsupported text instead of dropping bytes. */
export function readTextId(bytes: Uint8Array): string {
  const value = beforeNull(bytes);
  for (const byte of value) {
    if (byte < 0x20 || byte > 0x7e) throw new RecordFormatError('Unsupported user ID encoding');
  }
  return String.fromCharCode(...value);
}

export function decodeUsers(payload: Uint8Array, layout: UserLayout): UserRecord[] {
  if (layout !== 'user72' && layout !== 'user28') throw new RecordFormatError('Unknown user layout');
  const wide = layout === 'user72';
  return rows(payload, wide ? 72 : 28, (view, bytes) => {
    const name = wide ? bytes.subarray(11, 35) : bytes.subarray(8, 16);
    return {
      uid: view.getUint16(0, true),
      userId: wide ? readTextId(bytes.subarray(48, 72)) : String(view.getUint32(24, true)),
      // Copy only the name. A subarray would expose the entire user buffer.
      nameBytes: new Uint8Array(beforeNull(name)),
    };
  });
}

/** Strict comparison for creation. Keep all credential bytes inside the parser. */
export function inspectUsers72(payload: Uint8Array, expected?: Uint8Array) {
  return rows(payload, 72, (view, bytes) => {
    const field = bytes.subarray(48, 72);
    const userId = readTextId(field);
    if (!userId || userId.trim() !== userId || field.subarray(userId.length).some(byte => byte !== 0)) {
      throw new RecordFormatError('Ambiguous directory identifier');
    }
    return {
      uid: view.getUint16(0, true), userId,
      matches: expected?.length === 72 && bytes.every((byte, index) => byte === expected[index]),
    };
  });
}

export function decodeAttendance(payload: Uint8Array, layout: AttendanceLayout): AttendanceRecord[] {
  switch (layout) {
    case 'attendance40':
      return rows(payload, 40, (view, bytes) => ({
        uid: view.getUint16(0, true),
        userId: readTextId(bytes.subarray(2, 26)),
        verification: view.getUint8(26),
        time: decodeDeviceTime(bytes.subarray(27, 31)),
        punch: view.getUint8(31),
      }));
    case 'attendance16':
      return rows(payload, 16, (view, bytes) => ({
        userId: String(view.getUint32(0, true)),
        time: decodeDeviceTime(bytes.subarray(4, 8)),
        verification: view.getUint8(8),
        punch: view.getUint8(9),
      }));
    case 'attendance8':
      return rows(payload, 8, (view, bytes) => ({
        uid: view.getUint16(0, true),
        verification: view.getUint8(2),
        time: decodeDeviceTime(bytes.subarray(3, 7)),
        punch: view.getUint8(7),
      }));
    default:
      throw new RecordFormatError('Unknown attendance layout');
  }
}
