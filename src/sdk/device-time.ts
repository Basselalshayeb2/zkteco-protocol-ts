import type { DeviceTime } from '../protocol/device-time.js';

export class InvalidDeviceTimeError extends Error {
  constructor(readonly fields: DeviceTime) {
    super('Device returned an invalid calendar date or a year outside 2000–2099');
    this.name = 'InvalidDeviceTimeError';
  }
}

/** Live events can contain out-of-range clock bytes as well as impossible dates. */
export function validateDeviceTime(fields: DeviceTime): DeviceTime {
  const { year, month, day } = fields;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 2000 || year > 2099 || day < 1 || day > (days[month - 1] ?? 0)
    || fields.hour > 23 || fields.minute > 59 || fields.second > 59) {
    throw new InvalidDeviceTimeError(fields);
  }
  return fields;
}
