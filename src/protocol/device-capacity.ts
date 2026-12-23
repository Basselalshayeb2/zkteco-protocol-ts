import { RecordFormatError } from './records.js';

interface CapacityCounts {
  count: number;
  capacity: number;
  remaining: number;
}

export interface DeviceCapacity {
  users: CapacityCounts;
  fingerprintTemplates: CapacityCounts;
  attendanceRecords: CapacityCounts;
  faces?: { count: number; capacity: number };
}

/** Decode the device's reported counters. Never derive free space or allocate from a count. */
export function decodeDeviceCapacity(bytes: Uint8Array): DeviceCapacity {
  if (bytes.length !== 80 && bytes.length !== 92) {
    throw new RecordFormatError('Unsupported capacity response length');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const field = (offset: number) => view.getUint32(offset, true);
  const result: DeviceCapacity = {
    users: { count: field(16), capacity: field(60), remaining: field(72) },
    fingerprintTemplates: { count: field(24), capacity: field(56), remaining: field(68) },
    attendanceRecords: { count: field(32), capacity: field(64), remaining: field(76) },
  };
  if (bytes.length === 92) result.faces = { count: field(80), capacity: field(88) };
  return result;
}
