import type { Target } from './enrollment.js';
import { planUser, type Directory } from './identity.js';

// Restricted to the F19 community result layout in E028. No template data.
type Observation =
  | { kind: 'touch' }
  | { kind: 'score'; score: number }
  | { kind: 'result'; data: Uint8Array };

export type Assessment =
  | { kind: 'progress' }
  | { kind: 'failure-reported'; code: number }
  | { kind: 'success-reported'; size: number }
  | { kind: 'unknown' };

/** A success report still requires independent confirmation of the changed slot. */
export function assessEnrollment(
  directory: Directory, target: Target, event: Observation,
): Assessment {
  if (event.kind === 'touch' || event.kind === 'score') return { kind: 'progress' };
  const unknown = { kind: 'unknown' } as const;
  if (event.kind !== 'result' || !(event.data instanceof Uint8Array)) return unknown;
  const bytes = event.data;
  if (bytes.length !== 2 && bytes.length !== 14) return unknown;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const code = view.getUint16(0, true);
  if (code !== 0) return bytes.length === 2 ? { kind: 'failure-reported', code } : unknown;
  if (bytes.length !== 14 || target.slot < 0 || target.slot > 9 || bytes[13] !== target.slot) return unknown;

  // Conservative lab profile. Do not truncate IDs, accept suffixes after NUL or guess encodings.
  if (planUser(directory, target) !== 'existing' || !/^[0-9]{1,9}$/.test(target.userId)) return unknown;
  for (let i = 0; i < 9; i++) {
    const expected = i < target.userId.length ? target.userId.charCodeAt(i) : 0;
    if (bytes[i + 4] !== expected) return unknown;
  }
  const size = view.getUint16(2, true);
  return size > 0 ? { kind: 'success-reported', size } : unknown;
}
