export const DEVICE_TIME_BYTES = 4;

/** Device-local fields. Month and day start at 1 and may form an impossible date. */
export interface DeviceTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Read the complete GET_TIME data field after removing the frame headers. */
export function readDeviceTimeValue(payload: Uint8Array): number {
  if (payload.byteLength !== DEVICE_TIME_BYTES) {
    throw new RangeError(`Expected ${DEVICE_TIME_BYTES} device-time bytes, received ${payload.byteLength}`);
  }

  // The payload may be a view into a larger frame.
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  return view.getUint32(0, true);
}

/**
 * Decode a four-byte GET_TIME payload using the assumed base year 2000.
 * Preserve raw fields for SDK validation, including years beyond 2099.
 * @throws RangeError if the payload length is not four bytes.
 */
export function decodeDeviceTime(payload: Uint8Array): DeviceTime {
  const seconds = readDeviceTimeValue(payload);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  // Every month has 31 slots on the wire, including February.
  const months = Math.floor(days / 31);
  return {
    year: 2000 + Math.floor(months / 12),
    month: (months % 12) + 1,
    day: (days % 31) + 1,
    hour: hours % 24,
    minute: minutes % 60,
    second: seconds % 60,
  };
}
