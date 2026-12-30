import { EnrollmentLab } from '../lab-dist/enrollment.js';

export const target = { uid: 42, userId: '000007', slot: 2 };

export function simulation({ initial, fail = [], completion, reject = false, timeoutMs, operationTimeoutMs } = {}) {
  const state = {
    ...target, directory: { complete: true, users: [target] },
    slotsComplete: true, occupiedSlots: [], pendingSave: false,
    mode: 'verifying', eventMask: 17,
    ...initial,
  };
  const calls = [];
  function record(name) {
    calls.push(name);
    if (fail.includes(name)) throw new Error('injected failure');
  }
  const peer = {
    async inspect() { record('inspect'); return { ...state }; },
    enrollmentMask: 8,
    async observeEnrollment(mask) { state.eventMask = mask; record('observe'); },
    async pauseVerification() { state.mode = 'idle'; record('pause'); },
    async begin() {
      if (!reject) state.mode = 'busy';
      record('begin');
      return reject ? 'rejected' : 'accepted';
    },
    async nextEvent() {
      const event = completion ?? { kind: 'success', target };
      if (event.kind === 'success') state.occupiedSlots = [...state.occupiedSlots, target.slot];
      record('nextEvent');
      return event;
    },
    async cancelCapture() { record('cancel'); state.mode = 'idle'; },
    async resumeVerification() { record('resume'); state.mode = 'verifying'; },
    async restoreMask(mask) { record('mask'); state.eventMask = mask; },
  };
  return { lab: new EnrollmentLab(peer, timeoutMs, operationTimeoutMs), peer, state, calls };
}
