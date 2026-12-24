import { decodeDeviceCapacity } from '../protocol/device-capacity.js';
import { inspectUsers72, MAX_DATASET_BYTES, RecordFormatError } from '../protocol/records.js';
import { encodeUser72, isWritableUserId } from '../protocol/user-write.js';
import type { Connection } from '../session/control.js';
import { readDataset } from '../session/dataset.js';
import { readCapacity } from '../session/device-info.js';
import { SessionError, type SessionErrorCode } from '../session/errors.js';
import { refreshData, writeUser } from '../session/user-write.js';
import type { DeviceUser } from './records.js';

export interface CreateUserOptions extends DeviceUser {
  layout: 'user72';
  signal?: AbortSignal;
}

export type CreateUserResult =
  | { status: 'created'; user: DeviceUser }
  | { status: 'not-started'; reason: 'already-exists' | 'identity-conflict' | 'capacity-full'
      | 'inconsistent-directory' | 'dataset-limit' | 'review-required' }
  | { status: 'rejected' }
  | { status: 'unknown'; stage: 'write' | 'refresh' | 'verify';
      reason: SessionErrorCode | 'invalid-directory' | 'verification-mismatch' | 'unexpected-error' };

/** Capture inputs before any asynchronous work. Do not silently drop privileged fields. */
export function prepareCreation(options: CreateUserOptions) {
  const { uid, userId, name, layout, signal } = options;
  if (layout !== 'user72') throw new TypeError('Creation requires the user72 layout');
  if (Object.keys(options).some(key => !['uid', 'userId', 'name', 'layout', 'signal'].includes(key))) {
    throw new TypeError('Unsupported user creation field');
  }
  if (typeof name !== 'string' || !/^[ -~]{1,24}$/.test(name) || !name.trim()) {
    throw new RecordFormatError('Expected a nonblank printable ASCII name of at most 24 bytes');
  }
  const row = encodeUser72({ uid, userId, nameBytes: Buffer.from(name, 'ascii') });
  return { user: { uid, userId, name }, row, signal };
}

// Treat zero-padded numeric aliases as unsafe for new writes, without changing stored IDs.
function collisionKey(userId: string): string {
  return userId.replace(/^0+(?=\d)/, '');
}

function directory(bytes: Uint8Array, expected?: Uint8Array) {
  const ids = new Set<string>();
  const users = new Map<number, string>();
  let matched = false;
  for (const { uid, userId, matches } of inspectUsers72(bytes, expected)) {
    // A wider or alphanumeric directory may use different identifier semantics.
    if (!isWritableUserId(userId)) return;
    const key = collisionKey(userId);
    if (uid === 0 || users.has(uid) || ids.has(key)) return;
    users.set(uid, userId);
    ids.add(key);
    if (matches) matched = true;
  }
  return { ids, users, matched };
}

/** Run once under the client's exclusive operation slot and a single absolute deadline. */
export async function createUserOnce(
  session: Connection, deadline: number, { user, row, signal }: ReturnType<typeof prepareCreation>,
): Promise<CreateUserResult> {
  const { data } = await readCapacity(session, deadline, signal);
  const { count, capacity, remaining } = decodeDeviceCapacity(data).users;
  if (count > capacity || remaining !== capacity - count) {
    return { status: 'not-started', reason: 'inconsistent-directory' };
  }
  if (!remaining) return { status: 'not-started', reason: 'capacity-full' };
  if (4 + (count + 1) * row.length > MAX_DATASET_BYTES) {
    return { status: 'not-started', reason: 'dataset-limit' };
  }
  const before = directory(await readDataset(session, 'users', deadline, signal));
  if (!before || before.users.size !== count) {
    return { status: 'not-started', reason: 'inconsistent-directory' };
  }
  if (before.users.get(user.uid) === user.userId) {
    return { status: 'not-started', reason: 'already-exists' };
  }
  if (before.users.has(user.uid) || before.ids.has(collisionKey(user.userId))) {
    return { status: 'not-started', reason: 'identity-conflict' };
  }

  let dispatched = false;
  let stage: 'write' | 'refresh' | 'verify' = 'write';
  try {
    const ack = await writeUser(session, row, deadline, signal, () => { dispatched = true; });
    if (ack.rejected) return { status: 'rejected' };
    stage = 'refresh';
    await refreshData(session, deadline, signal);
    stage = 'verify';
    const after = directory(await readDataset(session, 'users', deadline, signal), row);
    if (after?.matched && after.users.size === count + 1) {
      for (const [uid, id] of before.users) {
        if (after.users.get(uid) !== id) return { status: 'unknown', stage, reason: 'verification-mismatch' };
      }
      return { status: 'created', user };
    }
    return { status: 'unknown', stage, reason: 'verification-mismatch' };
  } catch (error) {
    if (!dispatched) throw error;
    const reason = error instanceof SessionError ? error.code
      : error instanceof RecordFormatError ? 'invalid-directory' : 'unexpected-error';
    return { status: 'unknown', stage, reason };
  }
}
