import { addAbortListener } from 'node:events';
import { deadline } from './deadline.js';
import type { EnrollmentPeer, Target } from './enrollment.js';
import { assessEnrollment } from './enrollment-result.js';
import type { Directory } from './identity.js';

export type CaptureFailure =
  | { status: 'failed'; reason: string }
  | { status: 'unknown'; reason: string; code?: number };

// Bound both silent waits and peers that continuously return already-resolved promises.
const maxEvents = 64;

export async function waitForCapture(
  peer: EnrollmentPeer, directory: Directory, target: Target, timeoutMs: number, signal?: AbortSignal,
): Promise<{ status: 'reported' } | CaptureFailure> {
  const limit = deadline(timeoutMs);
  const reader = new AbortController();
  let stop!: () => void;
  const stopped = new Promise<void>(resolve => { stop = resolve; });
  const abort = signal && addAbortListener(signal, stop);

  try {
    for (let count = 0; count < maxEvents; count++) {
      if (signal?.aborted) return { status: 'unknown', reason: 'cancelled-after-dispatch' };
      if (limit.expired()) return { status: 'unknown', reason: 'capture-timeout' };
      const event = await Promise.race([peer.nextEvent(reader.signal), stopped, limit.elapsed]);
      if (signal?.aborted) return { status: 'unknown', reason: 'cancelled-after-dispatch' };
      if (limit.expired()) return { status: 'unknown', reason: 'capture-timeout' };
      if (!event) return { status: 'unknown', reason: 'unmatched-completion' };

      // Only the richer synthetic peer can explicitly attribute a failure to this attempt.
      if (event.kind === 'success' || event.kind === 'failed') {
        if (event.target?.uid !== target.uid || event.target.userId !== target.userId || event.target.slot !== target.slot) {
          return { status: 'unknown', reason: 'unmatched-completion' };
        }
        return event.kind === 'failed' ? { status: 'failed', reason: event.reason } : { status: 'reported' };
      }
      const result = assessEnrollment(directory, target, event);
      switch (result.kind) {
        case 'progress': continue;
        case 'success-reported': return { status: 'reported' };
        case 'failure-reported': return { status: 'unknown', reason: 'uncorrelated-failure', code: result.code };
        case 'unknown': return { status: 'unknown', reason: 'unmatched-completion' };
      }
    }
    return { status: 'unknown', reason: 'event-limit' };
  } finally {
    limit.clear();
    abort?.[Symbol.dispose]();
    reader.abort();
  }
}
