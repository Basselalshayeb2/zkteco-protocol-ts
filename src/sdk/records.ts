import { TextDecoder } from 'node:util';
import { decodeUsers, decodeAttendance, RecordFormatError,
  type UserLayout, type AttendanceLayout, type AttendanceRecord } from '../protocol/records.js';
import { validateDeviceTime } from './device-time.js';

export interface DeviceUser {
  uid: number;
  userId: string;
  name: string;
}

export function parseUsers(data: Uint8Array, layout: UserLayout, decoder: TextDecoder): DeviceUser[] {
  return decodeUsers(data, layout).map(({ uid, userId, nameBytes }) => {
    try {
      return { uid, userId, name: decoder.decode(nameBytes) };
    } catch {
      throw new RecordFormatError('Invalid user name for the selected encoding');
    }
  });
}

export function parseAttendance(data: Uint8Array, layout: AttendanceLayout): AttendanceRecord[] {
  const records = decodeAttendance(data, layout);
  for (const record of records) validateDeviceTime(record.time);
  return records;
}
