import { inspectSlots, type SlotInventory, type Target } from './slots.js';

/** Simulator profile only. The last byte must be present even when zero. */
export function simulatorStart(inventory: SlotInventory, target: Target): Uint8Array {
  const evidence = inspectSlots(inventory, target);
  if (evidence.slot !== 'empty' || evidence.pendingSave !== false) {
    throw new Error('Unverified empty slot');
  }
  // inspectSlots requires an exact, unambiguous 1–9 digit PIN and a slot in 0–9.
  const data = new Uint8Array(26);
  for (let i = 0; i < target.userId.length; i++) data[i] = target.userId.charCodeAt(i);
  data[24] = target.slot;
  data[25] = 0; // Refuse replacement in this simulator. Never infer firmware semantics.
  return data;
}
