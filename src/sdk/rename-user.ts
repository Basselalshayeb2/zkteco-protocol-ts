import { RecordFormatError } from '../protocol/records.js';
import { checkUserIdentity, hasUserName72, replaceUserName72 } from '../protocol/user-write.js';
import type { Connection } from '../session/control.js';
import type { DeviceUser } from './records.js';
import {
  collisionKey, encodeName, readDirectory, sameDirectory, sameRow, sendAndVerify, userCounts,
  type Checked, type WriteFailure, type WritePlan,
} from './user-write.js';

export interface RenameUserOptions extends DeviceUser {
  layout: 'user72';
  /** Current name from the selected user. Compared exactly, including spaces. */
  expectedName: string;
  signal?: AbortSignal;
}

type RenameBlocked = {
  status: 'not-started';
  reason: 'not-found' | 'identity-conflict' | 'inconsistent-directory'
    | 'name-mismatch' | 'unchanged' | 'directory-changed' | 'review-required';
};

export type RenameUserPreview = Checked | RenameBlocked;
export type RenameUserResult = { status: 'renamed'; user: DeviceUser } | RenameBlocked | WriteFailure;

export function prepareRename(options: RenameUserOptions) {
  const { uid, userId, name, expectedName, layout, signal } = options;
  if (layout !== 'user72') throw new TypeError('Rename requires the user72 layout');
  if (Object.keys(options).some(key => !['uid', 'userId', 'name', 'expectedName', 'layout', 'signal'].includes(key))) {
    throw new TypeError('Unsupported user rename field');
  }
  checkUserIdentity(uid, userId);
  if (typeof expectedName !== 'string' || !/^[ -~]{0,24}$/.test(expectedName)) {
    throw new RecordFormatError('Expected a current printable ASCII name of at most 24 bytes');
  }
  const expected = Buffer.from(expectedName, 'ascii');
  return { user: { uid, userId, name }, expected, nameBytes: encodeName(name), signal };
}

export async function planRename(
  session: Connection, deadline: number, { user, expected, nameBytes, signal }: ReturnType<typeof prepareRename>,
): Promise<WritePlan | RenameBlocked> {
  const counts = await userCounts(session, deadline, signal);
  if (!counts) return { status: 'not-started', reason: 'inconsistent-directory' };
  const before = await readDirectory(session, deadline, signal);
  if (!before || before.users.size !== counts.count) {
    return { status: 'not-started', reason: 'inconsistent-directory' };
  }
  const target = before.users.get(user.uid);
  if (!target && !before.ids.has(collisionKey(user.userId))) {
    return { status: 'not-started', reason: 'not-found' };
  }
  if (target?.userId !== user.userId) return { status: 'not-started', reason: 'identity-conflict' };
  if (!hasUserName72(target.bytes, expected)) {
    return { status: 'not-started', reason: 'name-mismatch' };
  }
  const row = replaceUserName72(target.bytes, nameBytes);
  if (sameRow(target.bytes, row)) return { status: 'not-started', reason: 'unchanged' };

  // Command 8 is unconditional. This recheck narrows the race, but cannot lock a device.
  const current = await readDirectory(session, deadline, signal);
  if (!current || !sameDirectory(before.users, current.users)) {
    return { status: 'not-started', reason: 'directory-changed' };
  }
  return { status: 'planned', before, row };
}

export async function renameUserOnce(
  session: Connection, deadline: number, request: ReturnType<typeof prepareRename>,
): Promise<RenameUserResult> {
  const plan = await planRename(session, deadline, request);
  if (plan.status === 'not-started') return plan;
  const { signal, user } = request;
  const failure = await sendAndVerify(session, deadline, signal, plan.row, plan.before, user);
  return failure ?? { status: 'renamed', user };
}
