import type { Result } from './attempt.js';

type AttemptFailure = Extract<Result<object>, { status: 'failed' }>;

export type SessionErrorCode = AttemptFailure['reason']
  | 'network' | 'closed' | 'cancelled' | 'busy' | 'overflow' | 'unexpected-event' | 'backpressure';

export class SessionError extends Error {
  constructor(
    readonly code: SessionErrorCode,
    readonly responseCode?: number,
    options?: ErrorOptions,
  ) {
    super(`Device session: ${code}${responseCode === undefined ? '' : ` (${responseCode})`}`, options);
    this.name = 'SessionError';
  }
}
