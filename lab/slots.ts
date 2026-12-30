import { unambiguousEnrollment, type Directory, type Identity } from './identity.js';

export interface Target extends Identity {
  slot: number;
}

/** Independent metadata for one selected user. No template contents or aggregate counts. */
export interface SlotInventory extends Target {
  directory: Directory;
  slotsComplete: boolean;
  occupiedSlots: readonly number[];
  /** Includes scheduled work as well as a save already in progress. */
  pendingSave: boolean | 'unknown';
}

export interface SlotEvidence {
  slot: 'empty' | 'occupied' | 'unknown' | 'identity-mismatch';
  otherSlots: number | undefined;
  pendingSave: boolean | 'unknown';
}

export function inspectSlots(state: SlotInventory, target: Target): SlotEvidence {
  const pendingSave = typeof state.pendingSave === 'boolean' ? state.pendingSave : 'unknown';
  if (state.uid !== target.uid || state.userId !== target.userId || state.slot !== target.slot ||
    !unambiguousEnrollment(state.directory, target)) {
    return { slot: 'identity-mismatch', otherSlots: undefined, pendingSave };
  }

  const unknown = { slot: 'unknown', otherSlots: undefined, pendingSave } as const;
  const slots = state.occupiedSlots;
  if (!Number.isInteger(target.slot) || target.slot < 0 || target.slot > 9 ||
    state.slotsComplete !== true || !Array.isArray(slots) || slots.length > 10) return unknown;

  // This mask is local to the comparison. No wire representation is assumed.
  let mask = 0;
  for (const index of slots) {
    if (!Number.isInteger(index) || index < 0 || index > 9 || (mask & (1 << index))) return unknown;
    mask |= 1 << index;
  }
  const selected = 1 << target.slot;
  return { slot: mask & selected ? 'occupied' : 'empty', otherSlots: mask & ~selected, pendingSave };
}
