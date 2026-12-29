import { decodeDeviceCapacity } from '../protocol/device-capacity.js';
import { inspectUsers72, RecordFormatError } from '../protocol/records.js';
import { isWritableUserId } from '../protocol/user-write.js';
import type { Connection } from '../session/control.js';
import { readDataset } from '../session/dataset.js';
import { readCapacity } from '../session/device-info.js';
import { SessionError, type SessionErrorCode } from '../session/errors.js';
import { refreshData, writeUser } from '../session/user-write.js';

export type WriteFailure =
  | { status: 'rejected' }
  | { status: 'unknown'; stage: 'write' | 'refresh' | 'verify';
      reason: SessionErrorCode | 'invalid-directory' | 'verification-mismatch' | 'unexpected-error' };

export function encodeName(name: string): Uint8Array {
  if (typeof name !== 'string' || !/^[ -~]{1,24}$/.test(name) || !name.trim()) {
    throw new RecordFormatError('Expected a nonblank printable ASCII name of at most 24 bytes');
  }
  return Buffer.from(name, 'ascii');
}

export function collisionKey(userId: string): string {
  return userId.replace(/^0+(?=\d)/, '');
}

export async function userCounts(session: Connection, deadline: number, signal?: AbortSignal) {
  const { data } = await readCapacity(session, deadline, signal);
  const { count, capacity, remaining } = decodeDeviceCapacity(data).users;
  if (count > capacity || remaining !== capacity - count) return;
  return { count, remaining };
}

export async function readDirectory(session: Connection, deadline: number, signal?: AbortSignal) {
  const bytes = await readDataset(session, 'users', deadline, signal);
  let hasNonzeroUserFlags = false;
  const ids = new Set<string>();
  const users = new Map<number, { userId: string; bytes: Uint8Array }>();
  for (const row of inspectUsers72(bytes)) {
    if (!isWritableUserId(row.userId)) return;
    const key = collisionKey(row.userId);
    if (row.uid === 0 || users.has(row.uid) || ids.has(key)) return;
    hasNonzeroUserFlags ||= row.hasFlags;
    users.set(row.uid, row);
    ids.add(key);
  }
  return { ids, users, hasNonzeroUserFlags };
}

type Directory = NonNullable<Awaited<ReturnType<typeof readDirectory>>>;

export type WritePlan = { status: 'planned'; before: Directory; row: Uint8Array };
export type Checked = { status: 'checked'; hasNonzeroUserFlags: boolean };

/** No raw row, identity or reusable write plan crosses the preview boundary. */
export function summarizePlan<T extends { status: 'not-started' }>(plan: WritePlan | T): Checked | T {
  if (plan.status === 'not-started') return plan;
  return { status: 'checked', hasNonzeroUserFlags: plan.before.hasNonzeroUserFlags };
}

// Compare complete rows by UID. Peers may reorder rows between requests.
export function sameDirectory(expected: Directory['users'], actual: Directory['users']): boolean {
  if (actual.size !== expected.size) return false;
  for (const [uid, prior] of expected) {
    if (!sameRow(actual.get(uid)?.bytes, prior.bytes)) return false;
  }
  return true;
}

export function sameRow(a: Uint8Array | undefined, b: Uint8Array): boolean {
  return a !== undefined && a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** One dispatch. Once bytes may have left the socket, never mistake a failed read for a safe retry. */
export async function sendAndVerify(
  session: Connection, deadline: number, signal: AbortSignal | undefined, row: Uint8Array,
  before: Directory, user: { uid: number; userId: string },
): Promise<WriteFailure | undefined> {
  const expected = new Map(before.users);
  expected.set(user.uid, { userId: user.userId, bytes: row });
  let dispatched = false;
  let stage: 'write' | 'refresh' | 'verify' = 'write';
  try {
    const ack = await writeUser(session, row, deadline, signal, () => { dispatched = true; });
    if (ack.rejected) return { status: 'rejected' };
    stage = 'refresh';
    await refreshData(session, deadline, signal);
    stage = 'verify';
    const after = await readDirectory(session, deadline, signal);
    if (after && sameDirectory(expected, after.users)) return;
    return { status: 'unknown', stage, reason: 'verification-mismatch' };
  } catch (error) {
    if (!dispatched) throw error;
    const reason = error instanceof SessionError ? error.code
      : error instanceof RecordFormatError ? 'invalid-directory' : 'unexpected-error';
    return { status: 'unknown', stage, reason };
  }
}
