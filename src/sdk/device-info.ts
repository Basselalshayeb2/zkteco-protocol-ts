import { TextDecoder } from 'node:util';
import { RecordFormatError } from '../protocol/records.js';

/** Never include device text or underlying decoder errors in a public error. */
export function parseDeviceText(bytes: Uint8Array, key?: string): string {
  const end = bytes.indexOf(0);
  if (end < 1 || bytes.subarray(end).some(byte => byte !== 0)) {
    throw new RecordFormatError('Expected a NUL-terminated device value');
  }
  let value: string;
  try {
    value = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end));
  } catch {
    throw new RecordFormatError('Invalid device text encoding');
  }
  // Some devices echo the requested key. The comparison simulator sends a bare value.
  if (key && value.includes('=')) {
    if (!value.startsWith(key + '=')) throw new RecordFormatError('Unexpected device option');
    value = value.slice(key.length + 1);
  }
  if (!value.trim() || /[\x00-\x1f\x7f-\x9f]/u.test(value)) {
    throw new RecordFormatError('Invalid device text');
  }
  return value;
}
