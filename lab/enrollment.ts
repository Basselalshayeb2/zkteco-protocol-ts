// Offline design exercise. The lab has no socket, SDK import or template bytes.
export interface Target {
  uid: number;
  userId: string;
  slot: number;
}

export interface Snapshot {
  uid: number;
  userId: string;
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
  return { outcome: { status: 'not-started', reason }, cleanupFailures: [], requiresReview: false };
}

/** One instance models one terminal. Ambiguous writes quarantine it until external review. */
export class EnrollmentLab {
  private active = false;
  private review = false;

  constructor(private readonly peer: EnrollmentPeer) {}

  async enroll(input: Target, cancelled: () => boolean = () => false): Promise<EnrollmentReport> {
    if (this.active) return blocked('busy');
    if (this.review) return blocked('review-required');
    const target = Object.freeze({ ...input });
    if (!Number.isInteger(target.uid) || target.uid < 1 || target.uid > 65535 ||
      !target.userId?.trim() || !Number.isInteger(target.slot) || target.slot < 0 || target.slot > 9) {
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
      if (state.uid !== target.uid || state.userId !== target.userId) {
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
      cleanup.push(['cancel-capture', () => this.peer.cancelCapture()]);
      dispatched = true;
      if (await this.peer.begin(target) === 'rejected') {
        // The peer explicitly refused this capture. There is nothing of ours to cancel.
        cleanup.pop();
        return { status: 'rejected' };
      }
      if (cancelled()) return { status: 'unknown', reason: 'cancelled-after-dispatch' };
      const event = await this.peer.completion();
      if (event.kind === 'failed') return { status: 'failed', reason: event.reason };
      if (event.target.uid !== target.uid || event.target.userId !== target.userId ||
        event.target.slot !== target.slot) return { status: 'unknown', reason: 'unmatched-completion' };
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
