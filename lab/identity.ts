/** Pure preflight against a complete, synthetic directory. No user writes. */
export interface Identity {
  uid: number;
  userId: string;
}

export interface Directory {
  complete: boolean;
  users: readonly Identity[];
}

export function validIdentity(value: Identity): boolean {
  return Number.isInteger(value?.uid) && value.uid >= 1 && value.uid <= 65535
    && typeof value.userId === 'string' && value.userId.length > 0
    && value.userId === value.userId.trim() && !/[\x00-\x1f\x7f-\x9f]/u.test(value.userId);
}

export type UserPlan = 'invalid' | 'incomplete' | 'conflict' | 'existing' | 'vacant';

/** Both keys must refer to the same unique row. Never convert a PIN to a number. */
export function planUser(directory: Directory, target: Identity): UserPlan {
  if (!validIdentity(target)) return 'invalid';
  if (directory.complete !== true || !Array.isArray(directory.users)) return 'incomplete';
  let found = false;
  for (const row of directory.users) {
    if (!validIdentity(row)) return 'incomplete';
    const sameUid = row.uid === target.uid;
    const sameId = row.userId === target.userId;
    if (!sameUid && !sameId) continue;
    if (!sameUid || !sameId || found) return 'conflict';
    found = true;
  }
  return found ? 'existing' : 'vacant';
}
