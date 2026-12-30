// Offline design exercise. The lab has no socket, SDK import or template bytes.
import { waitForCapture, type CaptureFailure } from './capture.js';
import { checkTimeout, deadline } from './deadline.js';
import type { Observation } from './enrollment-result.js';
import { validEnrollmentIdentity } from './identity.js';
import { inspectSlots, type SlotEvidence, type SlotInventory, type Target } from './slots.js';

export type { Target } from './slots.js';

export interface Snapshot extends SlotInventory {
  mode: 'verifying' | 'idle' | 'busy' | 'unknown';
  eventMask: number;
}

export type Completion =
  | { kind: 'success'; target: Target }
  | { kind: 'failed'; target: Target; reason: string };

/** Only a detached event reader can be abandoned while restoration proceeds. */
export interface EnrollmentPeer {
  inspect(target: Target): Promise<Snapshot>;
  /** Bits required by this simulated peer. No firmware mask is implied. */
  readonly enrollmentMask: number;
  observeEnrollment(mask: number): Promise<void>;
  pauseVerification(): Promise<void>;
  begin(target: Target): Promise<'accepted' | 'rejected'>;
  /** Read one event. Aborting must detach the reader without changing terminal state. */
  nextEvent(signal: AbortSignal): Promise<Completion | Observation>;
  cancelCapture(): Promise<void>;
  resumeVerification(): Promise<void>;
  restoreMask(mask: number): Promise<void>;
}

type Outcome =
  | { status: 'not-started'; reason: string }
  | { status: 'rejected' }
  | { status: 'confirmed' }
  | CaptureFailure;

export type CleanupStep = 'cancel-capture' | 'restore-verification' | 'restore-mask';
type PeerStep = 'initial-inspection' | 'observe' | 'pause' | 'preflight' | 'start' | 'readback'
  | CleanupStep | 'final-inspection';
type VerificationFailure = 'unobserved' | 'mode' | 'event-mask' | 'identity' | 'slot'
  | 'other-slots' | 'pending-save' | 'save-state-unknown';

type SlotObservation = SlotEvidence['slot'] | 'unobserved';

type Baseline = Pick<Snapshot, 'mode' | 'eventMask'> & { otherSlots: number };
type Comparison = 'matches' | 'changed' | 'unknown';
interface ReviewObservation {
  slot: SlotEvidence['slot'];
  otherSlots: Comparison;
  pendingSave: SlotEvidence['pendingSave'];
  mode: Comparison;
  eventMask: Comparison;
}

export interface EnrollmentReport {
  /** Primary observation before cleanup. Always check requiresReview as well. */
  outcome: Outcome;
  cleanupFailures: CleanupStep[];
  verificationFailures: VerificationFailure[];
  /** A point-in-time observation after an ambiguous capture, never proof of its cause. */
  observedSlot?: SlotObservation;
  /** A timed-out peer operation may still be in flight. No other commands may follow it. */
  interruption?: { step: PeerStep; skippedCleanup: CleanupStep[] };
  requiresReview: boolean;
}

function blocked(reason: string): EnrollmentReport {
  return {
    outcome: { status: 'not-started', reason }, cleanupFailures: [], verificationFailures: [],
    requiresReview: reason === 'review-required',
  };
}

function validMask(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function compareObservation(state: Snapshot, target: Target, original: Baseline): ReviewObservation {
  const { slot, otherSlots, pendingSave } = inspectSlots(state, target);
  const knownMode = state.mode === 'idle' || state.mode === 'verifying' || state.mode === 'busy';
  return {
    slot, pendingSave,
    otherSlots: otherSlots === undefined ? 'unknown' : otherSlots === original.otherSlots ? 'matches' : 'changed',
    mode: !knownMode ? 'unknown' : state.mode === original.mode ? 'matches' : 'changed',
    eventMask: !validMask(state.eventMask) ? 'unknown' : state.eventMask === original.eventMask ? 'matches' : 'changed',
  };
}

async function verifyRestoration(
  inspect: () => Promise<Snapshot>, target: Target, original: Baseline, outcome: Outcome,
): Promise<Pick<EnrollmentReport, 'verificationFailures' | 'observedSlot'>> {
  const failures: VerificationFailure[] = [];
  try {
    const final = await inspect();
    const settings = compareObservation(final, target, original);
    if (settings.mode !== 'matches') failures.push('mode');
    if (settings.eventMask !== 'matches') failures.push('event-mask');
    if (settings.pendingSave !== false) {
      failures.push(settings.pendingSave === true ? 'pending-save' : 'save-state-unknown');
    }
    if (settings.otherSlots === 'changed') failures.push('other-slots');
    // Setup can change terminal settings before dispatch. Compare against the
    // original empty slot even if setup stopped or the caller cancelled.
    const observedSlot = settings.slot;
    if (observedSlot === 'identity-mismatch') failures.push('identity');
    if (outcome.status === 'unknown') return { verificationFailures: failures, observedSlot };
    const expected = outcome.status === 'confirmed' ? 'occupied' : 'empty';
    if (observedSlot !== 'identity-mismatch' && observedSlot !== expected) failures.push('slot');
  } catch {
    failures.push('unobserved');
    if (outcome.status === 'unknown') return { verificationFailures: failures, observedSlot: 'unobserved' };
  }
  return { verificationFailures: failures };
}

// One simulated peer may be passed to multiple coordinators. Retain the block for
// that object's lifetime without holding the peer alive or pretending to lock a device.
type PeerState =
  | { status: 'busy' }
  | { status: 'review-required'; target: Target; original: Baseline | undefined };
const peerStates = new WeakMap<EnrollmentPeer, PeerState>();

export class EnrollmentLab {
  readonly #peer: EnrollmentPeer;

  constructor(
    peer: EnrollmentPeer,
    private readonly captureTimeoutMs = 30_000,
    private readonly operationTimeoutMs = 5_000,
  ) {
    this.#peer = peer;
    checkTimeout(captureTimeoutMs);
    checkTimeout(operationTimeoutMs);
  }

  /** Compare externally supplied evidence. Never contact the peer or authorize another attempt. */
  reviewObservation(state: Snapshot): ReviewObservation | undefined {
    const held = peerStates.get(this.#peer);
    if (held?.status !== 'review-required' || !held.original) return undefined;
    return compareObservation(state, held.target, held.original);
  }

  async enroll(input: Target, signal?: AbortSignal): Promise<EnrollmentReport> {
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError('Expected an AbortSignal');
    const cancelled = () => signal?.aborted;
    const target = Object.freeze({ uid: input?.uid, userId: input?.userId, slot: input?.slot });
    const held = peerStates.get(this.#peer);
    if (held) return blocked(held.status);
    if (!validEnrollmentIdentity(target) || !Number.isInteger(target.slot) || target.slot < 0 || target.slot > 9) {
      return blocked('invalid-target');
    }

    peerStates.set(this.#peer, { status: 'busy' });
    const cleanup: [CleanupStep, () => Promise<void>][] = [];
    const cleanupFailures: CleanupStep[] = [];
    let original: Baseline | undefined;
    let dispatched = false;
    let outcome: Outcome;
    let interruption: EnrollmentReport['interruption'];
    // Cancellation waits for a bounded reply. A local timeout cannot stop an in-flight mutation.
    const call = async <T>(step: PeerStep, operation: () => Promise<T>): Promise<T> => {
      const limit = deadline(this.operationTimeoutMs);
      try {
        const expire = (): never => { throw new Error('Peer deadline expired'); };
        const result = await Promise.race([operation(), limit.elapsed.then(expire)]);
        if (limit.expired()) expire();
        return result;
      } catch (error) {
        if (limit.expired()) interruption = { step, skippedCleanup: [] };
        throw error;
      } finally {
        limit.clear();
      }
    };
    const run = async (): Promise<Outcome> => {
      if (cancelled()) return { status: 'not-started', reason: 'cancelled' };
      const state = await call('initial-inspection', () => this.#peer.inspect(target));
      const initial = inspectSlots(state, target);
      if (initial.slot === 'identity-mismatch') {
        return { status: 'not-started', reason: 'identity-mismatch' };
      }
      if (initial.slot !== 'empty' || initial.otherSlots === undefined) {
        return { status: 'not-started', reason: 'slot-unavailable' };
      }
      if (initial.pendingSave !== false) return { status: 'not-started', reason: 'save-not-settled' };
      const required = this.#peer.enrollmentMask;
      if (!validMask(state.eventMask) || !validMask(required) || !required) {
        return { status: 'not-started', reason: 'unknown-mask' };
      }
      if (state.mode !== 'verifying' && state.mode !== 'idle') {
        return { status: 'not-started', reason: 'unsafe-mode' };
      }
      if (cancelled()) return { status: 'not-started', reason: 'cancelled' };

      // Register compensation first. A lost acknowledgement can hide a state change.
      const { mode, eventMask: mask } = state;
      original = { mode, eventMask: mask, otherSlots: initial.otherSlots };
      const requestedMask = (mask | required) >>> 0;
      cleanup.push(['restore-mask', () => this.#peer.restoreMask(mask)]);
      await call('observe', () => this.#peer.observeEnrollment(requestedMask));
      if (cancelled()) return { status: 'not-started', reason: 'cancelled' };
      if (mode === 'verifying') {
        cleanup.push(['restore-verification', () => this.#peer.resumeVerification()]);
        await call('pause', () => this.#peer.pauseVerification());
      }
      if (cancelled()) return { status: 'not-started', reason: 'cancelled' };
      // The directory or slot might have changed while pausing verification.
      const current = await call('preflight', () => this.#peer.inspect(target));
      const ready = inspectSlots(current, target);
      if (ready.slot !== 'empty' || ready.pendingSave !== false || ready.otherSlots !== initial.otherSlots
        || current.mode !== 'idle' || current.eventMask !== requestedMask) {
        return { status: 'not-started', reason: 'preflight-changed' };
      }
      if (cancelled()) return { status: 'not-started', reason: 'cancelled' };
      cleanup.push(['cancel-capture', () => this.#peer.cancelCapture()]);
      dispatched = true;
      const start = await call('start', () => this.#peer.begin(target));
      if (start === 'rejected') {
        // The peer explicitly refused this capture. There is nothing of ours to cancel.
        cleanup.pop();
        return { status: 'rejected' };
      }
      if (start !== 'accepted') return { status: 'unknown', reason: 'ambiguous-start' };
      const capture = await waitForCapture(this.#peer, current.directory, target, this.captureTimeoutMs, signal);
      if (cancelled()) return { status: 'unknown', reason: 'cancelled-after-dispatch' };
      if (capture.status !== 'reported') return capture;
      const after = await call('readback', () => this.#peer.inspect(target));
      const saved = inspectSlots(after, target);
      if (saved.slot !== 'occupied' || saved.pendingSave !== false || saved.otherSlots !== initial.otherSlots) {
        return { status: 'unknown', reason: 'unverified-slot' };
      }
      if (cancelled()) return { status: 'unknown', reason: 'cancelled-after-dispatch' };
      return { status: 'confirmed' };
    };

    try {
      outcome = await run();
    } catch {
      outcome = dispatched
        ? { status: 'unknown', reason: interruption ? 'operation-timeout' : 'lost-confirmation' }
        : { status: 'not-started', reason: interruption ? 'operation-timeout' : 'setup-failed' };
    } finally {
      for (const [step, restore] of cleanup.reverse()) {
        if (interruption) {
          interruption.skippedCleanup.push(step);
          continue;
        }
        try {
          await call(step, restore);
        } catch {
          cleanupFailures.push(step);
        }
      }
    }
    const checks: Pick<EnrollmentReport, 'verificationFailures' | 'observedSlot'> = { verificationFailures: [] };
    if (interruption) {
      checks.verificationFailures.push('unobserved');
      if (outcome.status === 'unknown') checks.observedSlot = 'unobserved';
    } else if (original) {
      const inspect = () => call('final-inspection', () => this.#peer.inspect(target));
      Object.assign(checks, await verifyRestoration(inspect, target, original, outcome));
    }
    const requiresReview = outcome.status === 'unknown' || cleanupFailures.length !== 0 || checks.verificationFailures.length !== 0;
    if (requiresReview) peerStates.set(this.#peer, { status: 'review-required', target, original });
    else peerStates.delete(this.#peer);
    return { outcome, cleanupFailures, ...checks, ...(interruption && { interruption }), requiresReview };
  }
}

/** An acknowledgement cannot certify physical playback. Never automatically repeat a prompt. */
export async function voiceTrial(play: () => Promise<boolean>) {
  try {
    return { outcome: await play() ? 'acknowledged' : 'rejected', audible: 'unverified' } as const;
  } catch {
    return { outcome: 'unknown', audible: 'unverified' } as const;
  }
}
