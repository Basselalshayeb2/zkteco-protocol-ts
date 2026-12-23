import { readTextId, RecordFormatError } from './records.js';
import type { DeviceTime } from './device-time.js';

export type EventLayout = 'event12' | 'event32' | 'event36' | 'event52';

export interface AttendanceEvent {
  userId: string;
  /** First raw byte of the verification and punch pair. */
  verification: number;
  /** Second raw byte. A peer using 16-bit verification sends its high byte here. */
  punch: number;
  time: DeviceTime;
}

const sizes = { event12: 12, event32: 32, event36: 36, event52: 52 } as const;

export function assertEventLayout(layout: EventLayout): void {
  if (typeof layout !== 'string' || !Object.hasOwn(sizes, layout)) {
    throw new RecordFormatError('Unsupported event layout');
  }
}

/** Decode one attendance event. Live time uses six individual bytes. */
export function decodeAttendanceEvent(bytes: Uint8Array, layout: EventLayout): AttendanceEvent {
  assertEventLayout(layout);
  if (bytes.length !== sizes[layout]) throw new RecordFormatError('Unexpected event size');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numeric = layout === 'event12';
  const offset = numeric ? 4 : 24;
  return {
    userId: numeric ? String(view.getUint32(0, true)) : readTextId(bytes.subarray(0, offset)),
    verification: view.getUint8(offset),
    punch: view.getUint8(offset + 1),
    time: {
      year: 2000 + view.getUint8(offset + 2),
      month: view.getUint8(offset + 3),
      day: view.getUint8(offset + 4),
      hour: view.getUint8(offset + 5),
      minute: view.getUint8(offset + 6),
      second: view.getUint8(offset + 7),
    },
  };
}
