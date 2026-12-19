import { performance } from 'node:perf_hooks';
import { TextDecoder } from 'node:util';
import type { DeviceTime } from '../protocol/device-time.js';
import type { UserLayout, AttendanceLayout, AttendanceRecord } from '../protocol/records.js';
import { connectAttempt, exitAttempt, nextReplyId } from '../session/control.js';
import { readDataset, type Connection } from '../session/dataset.js';
import { SessionError } from '../session/errors.js';
import { TcpChannel } from '../session/tcp-channel.js';
import { TimeReadAttempt } from '../session/time-read-attempt.js';
import { validateDeviceTime } from './device-time.js';
import { parseUsers, parseAttendance, type DeviceUser } from './records.js';
import { checkSignal, endpoint, type Endpoint } from './options.js';

export interface TcpDeviceOptions extends Endpoint {
  /** Reserve half of the budget for a single fresh-session read retry. Default true. */
  retryOnTimeout?: boolean;
}

/** Opens lazily on the first read. Concurrent calls fail with a busy error. */
export class TcpDevice {
  private readonly options: Required<TcpDeviceOptions>;
  private channel: TcpChannel | undefined;
  private connection: Connection | undefined;
  private busy = false;
  private closing?: Promise<void>;

  constructor({ retryOnTimeout = true, ...options }: TcpDeviceOptions) {
    if (typeof retryOnTimeout !== 'boolean') throw new TypeError('Expected a boolean retryOnTimeout');
    this.options = { ...endpoint(options), retryOnTimeout };
  }

  private checkOpen(signal?: AbortSignal): void {
    if (this.closing) throw new SessionError('closed');
    if (signal?.aborted) throw new SessionError('cancelled');
  }

  private async connect(deadline: number, signal?: AbortSignal): Promise<Connection> {
    this.checkOpen(signal);
    if (this.connection && !this.connection.channel.destroyed) return this.connection;
    this.connection = undefined;
    const channel = new TcpChannel(this.options.host, this.options.port);
    this.channel = channel;
    const { sessionId } = await channel.exchange(connectAttempt(deadline), signal);
    this.checkOpen(signal);
    if (channel.destroyed) throw new SessionError('disconnected');
    this.connection = { channel, sessionId, replyId: 0 };
    return this.connection;
  }

  /** Return validated local calendar fields without assuming an offset. */
  async getTime({ signal }: { signal?: AbortSignal } = {}): Promise<DeviceTime> {
    return this.run(signal, this.options.retryOnTimeout, async (session, deadline) => {
      session.replyId = nextReplyId(session.replyId);
      const attempt = new TimeReadAttempt(session.sessionId, session.replyId, deadline);
      const { time } = await session.channel.exchange(attempt, signal);
      return validateDeviceTime(time);
    });
  }

  /** Read an explicitly selected user layout. Never returns password or card fields. */
  async getUsers({ layout, encoding = 'utf-8', signal }: {
    layout: UserLayout; encoding?: string; signal?: AbortSignal;
  }): Promise<DeviceUser[]> {
    if (layout !== 'user72' && layout !== 'user28') throw new TypeError('Expected a user layout');
    const decoder = new TextDecoder(encoding, { fatal: true });
    return this.run(signal, false, async (session, deadline) => {
      const bytes = await readDataset(session, 'users', deadline, signal);
      return parseUsers(bytes, layout, decoder);
    });
  }

  /** Preserve device IDs as supplied. No user lookup or check-in interpretation. */
  async getAttendance({ layout, signal }: {
    layout: AttendanceLayout; signal?: AbortSignal;
  }): Promise<AttendanceRecord[]> {
    if (!['attendance40', 'attendance16', 'attendance8'].includes(layout)) {
      throw new TypeError('Expected an attendance layout');
    }
    return this.run(signal, false, async (session, deadline) => {
      const bytes = await readDataset(session, 'attendance', deadline, signal);
      return parseAttendance(bytes, layout);
    });
  }

  private async run<T>(signal: AbortSignal | undefined, retry: boolean,
    operation: (session: Connection, deadline: number) => Promise<T>): Promise<T> {
    checkSignal(signal);
    this.checkOpen(signal);
    if (this.busy) throw new SessionError('busy');
    this.busy = true;
    const { timeoutMs } = this.options;
    const start = performance.now();
    const deadline = start + timeoutMs;
    let attemptDeadline = retry ? start + timeoutMs / 2 : deadline;
    try {
      for (;;) {
        const session = await this.connect(attemptDeadline, signal);
        this.checkOpen(signal);
        try {
          return await operation(session, attemptDeadline);
        } catch (error) {
          if (!(error instanceof SessionError) || error.code !== 'timeout'
            || attemptDeadline === deadline || performance.now() >= deadline) throw error;
          await this.discard();
          attemptDeadline = deadline;
        }
      }
    } catch (error) {
      if (error instanceof SessionError || this.channel?.destroyed || !this.connection) await this.discard();
      throw error;
    } finally {
      this.busy = false;
    }
  }

  private async discard(): Promise<void> {
    const channel = this.channel;
    this.connection = undefined;
    this.channel = undefined;
    await channel?.destroy();
  }

  /** Cancel pending work or acknowledge EXIT when idle. Safe to call repeatedly. */
  close(): Promise<void> {
    return this.closing ??= this.finish();
  }

  private async finish(): Promise<void> {
    const session = this.connection;
    try {
      if (!this.busy && session && !session.channel.destroyed) {
        const deadline = performance.now() + Math.min(this.options.timeoutMs, 1000);
        await session.channel.exchange(exitAttempt(session.sessionId, nextReplyId(session.replyId), deadline));
      }
    } finally {
      await this.discard();
    }
  }
}
