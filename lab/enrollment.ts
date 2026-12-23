// Offline design exercise. The lab has no socket, SDK import or template bytes.
import { planUser, validIdentity, type Directory } from './identity.js';

export interface Target {
  uid: number;
  userId: string;
  slot: number;
}

export interface Snapshot {
  directory: Directory;
  uid: number;
  userId: string;
  slot: number;
  occupied: boolean | 'unknown';
  mode: 'verifying' | 'idle' | 'busy' | 'unknown';
  eventMask: number;
}

export type Completion =
  | { kind: 'success'; target: Target }
  | { kind: 'failed'; reason: string };

/** Every operation in the simulation must settle, including cleanup operations. */
export interface EnrollmentPeer {
  inspect(target: Target): Promise<Snapshot>;
  observeEnrollment(previousMask: number): Promise<void>;
  pauseVerification(): Promise<void>;
  begin(target: Target): Promise<'accepted' | 'rejected'>;
  completion(): Promise<Completion>;
  cancelCapture(): Promise<void>;
  resumeVerification(): Promise<void>;
  restoreMask(mask: number): Promise<void>;
}

type Outcome =
  | { status: 'not-started'; reason: string }
  | { status: 'rejected' }
  | { status: 'confirmed' }
  | { status: 'failed'; reason: string }
  | { status: 'unknown'; reason: string };

export type CleanupStep = 'cancel-capture' | 'restore-verification' | 'restore-mask';
export interface EnrollmentReport {
  outcome: Outcome;
  cleanupFailures: CleanupStep[];
  requiresReview: boolean;
}

function blocked(reason: string): EnrollmentReport {
  return { outcome: { status: 'not-started', reason }, cleanupFailures: [], requiresReview: reason === 'review-required' };
}

function matches(state: Snapshot, target: Target): boolean {
  return state.uid === target.uid && state.userId === target.userId && state.slot === target.slot &&
    planUser(state.directory, target) === 'existing';
}

/** One instance models one terminal. Ambiguous writes quarantine it until external review. */
export class EnrollmentLab {
  private active = false;
  private review = false;

  constructor(private readonly peer: EnrollmentPeer) {}

  async enroll(input: Target, cancelled: () => boolean = () => false): Promise<EnrollmentReport> {
    if (this.active) return blocked('busy');
    if (this.review) return blocked('review-required');
    const target = Object.freeze({ uid: input?.uid, userId: input?.userId, slot: input?.slot });
    if (!validIdentity(target) || !Number.isInteger(target.slot) || target.slot < 0 || target.slot > 9) {
      return blocked('invalid-target');
    }

    this.active = true;
    const cleanup: [CleanupStep, () => Promise<void>][] = [];
    const cleanupFailures: CleanupStep[] = [];
    let dispatched = false;
    let outcome: Outcome;
    const run = async (): Promise<Outcome> => {
      if (cancelled()) return { status: 'not-started', reason: 'cancelled' };
      const state = await this.peer.inspect(target);
      if (!matches(state, target)) {
        return { status: 'not-started', reason: 'identity-mismatch' };
      }
      if (state.occupied !== false) return { status: 'not-started', reason: 'slot-unavailable' };
      if (!Number.isInteger(state.eventMask) || state.eventMask < 0 || state.eventMask > 0xffffffff) {
        return { status: 'not-started', reason: 'unknown-mask' };
      }
      if (state.mode !== 'verifying' && state.mode !== 'idle') {
        return { status: 'not-started', reason: 'unsafe-mode' };
      }
      if (cancelled()) return { status: 'not-started', reason: 'cancelled' };

      // Register compensation first. A lost acknowledgement can hide a state change.
      const mask = state.eventMask;
      cleanup.push(['restore-mask', () => this.peer.restoreMask(mask)]);
      await this.peer.observeEnrollment(mask);
      if (cancelled()) return { status: 'not-started', reason: 'cancelled' };
      if (state.mode === 'verifying') {
        cleanup.push(['restore-verification', () => this.peer.resumeVerification()]);
        await this.peer.pauseVerification();
      }
      if (cancelled()) return { status: 'not-started', reason: 'cancelled' };
      // The directory or slot might have changed while pausing verification.
      const current = await this.peer.inspect(target);
      if (!matches(current, target) || current.occupied !== false || current.mode !== 'idle') {
        return { status: 'not-started', reason: 'preflight-changed' };
      }
      if (cancelled()) return { status: 'not-started', reason: 'cancelled' };
      cleanup.push(['cancel-capture', () => this.peer.cancelCapture()]);
      dispatched = true;
      const start = await this.peer.begin(target);
      if (start === 'rejected') {
        // The peer explicitly refused this capture. There is nothing of ours to cancel.
        cleanup.pop();
        return { status: 'rejected' };
      }
      if (start !== 'accepted') return { status: 'unknown', reason: 'ambiguous-start' };
      if (cancelled()) return { status: 'unknown', reason: 'cancelled-after-dispatch' };
      const event = await this.peer.completion();
      if (cancelled()) return { status: 'unknown', reason: 'cancelled-after-dispatch' };
      if (event.kind === 'failed') return { status: 'failed', reason: event.reason };
      if (event.kind !== 'success' || event.target.uid !== target.uid || event.target.userId !== target.userId ||
        event.target.slot !== target.slot) return { status: 'unknown', reason: 'unmatched-completion' };
      const after = await this.peer.inspect(target);
      if (!matches(after, target) || after.occupied !== true) {
        return { status: 'unknown', reason: 'unverified-slot' };
      }
      if (cancelled()) return { status: 'unknown', reason: 'cancelled-after-dispatch' };
      return { status: 'confirmed' };
    };

    try {
      outcome = await run();
    } catch {
      outcome = dispatched
        ? { status: 'unknown', reason: 'lost-confirmation' }
        : { status: 'not-started', reason: 'setup-failed' };
    } finally {
      for (const [step, restore] of cleanup.reverse()) {
        try {
          await restore();
        } catch {
          cleanupFailures.push(step);
        }
      }
      this.active = false;
    }
    this.review = outcome.status === 'unknown' || cleanupFailures.length !== 0;
    return { outcome, cleanupFailures, requiresReview: this.review };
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
