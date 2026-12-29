import { MAX_DATASET_BYTES } from '../protocol/records.js';
import { encodeUser72 } from '../protocol/user-write.js';
import type { Connection } from '../session/control.js';
import type { DeviceUser } from './records.js';
import {
  collisionKey, encodeName, readDirectory, sendAndVerify, userCounts, type Checked, type WriteFailure, type WritePlan,
} from './user-write.js';

export interface CreateUserOptions extends DeviceUser {
  layout: 'user72';
  signal?: AbortSignal;
}

type CreationBlocked = {
  status: 'not-started';
  reason: 'already-exists' | 'identity-conflict' | 'capacity-full'
    | 'inconsistent-directory' | 'dataset-limit' | 'review-required';
};

export type CreateUserPreview = Checked | CreationBlocked;
export type CreateUserResult = { status: 'created'; user: DeviceUser } | CreationBlocked | WriteFailure;

/** Capture inputs before any asynchronous work. Do not silently drop privileged fields. */
export function prepareCreation(options: CreateUserOptions) {
  const { uid, userId, name, layout, signal } = options;
  if (layout !== 'user72') throw new TypeError('Creation requires the user72 layout');
  if (Object.keys(options).some(key => !['uid', 'userId', 'name', 'layout', 'signal'].includes(key))) {
    throw new TypeError('Unsupported user creation field');
  }
  const row = encodeUser72({ uid, userId, nameBytes: encodeName(name) });
  return { user: { uid, userId, name }, row, signal };
}

export async function planCreation(
  session: Connection, deadline: number, { user, row, signal }: ReturnType<typeof prepareCreation>,
): Promise<WritePlan | CreationBlocked> {
  const counts = await userCounts(session, deadline, signal);
  if (!counts) return { status: 'not-started', reason: 'inconsistent-directory' };
  if (!counts.remaining) return { status: 'not-started', reason: 'capacity-full' };
  if (4 + (counts.count + 1) * row.length > MAX_DATASET_BYTES) {
    return { status: 'not-started', reason: 'dataset-limit' };
  }
  const before = await readDirectory(session, deadline, signal);
  if (!before || before.users.size !== counts.count) {
    return { status: 'not-started', reason: 'inconsistent-directory' };
  }
  if (before.users.get(user.uid)?.userId === user.userId) {
    return { status: 'not-started', reason: 'already-exists' };
  }
  if (before.users.has(user.uid) || before.ids.has(collisionKey(user.userId))) {
    return { status: 'not-started', reason: 'identity-conflict' };
  }

  return { status: 'planned', before, row };
}

export async function createUserOnce(
  session: Connection, deadline: number, request: ReturnType<typeof prepareCreation>,
): Promise<CreateUserResult> {
  const plan = await planCreation(session, deadline, request);
  if (plan.status === 'not-started') return plan;
  const { signal, user } = request;
  const failure = await sendAndVerify(session, deadline, signal, plan.row, plan.before, user);
  return failure ?? { status: 'created', user };
}
