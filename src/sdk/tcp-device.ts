import { performance } from 'node:perf_hooks';
import { TextDecoder } from 'node:util';
import { decodeDeviceCapacity, type DeviceCapacity } from '../protocol/device-capacity.js';
import type { DeviceTime } from '../protocol/device-time.js';
import type { UserLayout, AttendanceLayout, AttendanceRecord } from '../protocol/records.js';
import { openSession, exitAttempt, nextReplyId, type Connection } from '../session/control.js';
import { readDataset } from '../session/dataset.js';
import { readCapacity, readDeviceText, type TextField } from '../session/device-info.js';
import { SessionError } from '../session/errors.js';
import { TcpChannel } from '../session/tcp-channel.js';
import { TimeReadAttempt } from '../session/time-read-attempt.js';
import { createUserOnce, prepareCreation, type CreateUserOptions, type CreateUserResult } from './create-user.js';
import { validateDeviceTime } from './device-time.js';
import { parseDeviceText } from './device-info.js';
import { parseUsers, parseAttendance, type DeviceUser } from './records.js';
import { checkCommKey, checkSignal, endpoint, type Endpoint } from './options.js';

export interface TcpDeviceOptions extends Endpoint {
  /** Answer a CONNECT challenge once per connection. Omit for unprotected peers. */
  commKey?: number;
  /** Reserve half of the budget for a single fresh-session read retry. Default true. */
  retryOnTimeout?: boolean;
  /** Experimental. Enable only with exclusive access to an isolated test peer. Defaults to false. */
  allowUserCreation?: boolean;
}

/** Opens lazily on the first operation. Concurrent calls fail with a busy error. */
export class TcpDevice {
  private readonly options: Required<Omit<TcpDeviceOptions, 'commKey'>>;
  #commKey: number | undefined;
  #creationNeedsReview = false;
  private channel: TcpChannel | undefined;
  private connection: Connection | undefined;
  private busy = false;
  private closing?: Promise<void>;

  constructor({ retryOnTimeout = true, allowUserCreation = false, commKey, ...options }: TcpDeviceOptions) {
    if (typeof retryOnTimeout !== 'boolean') throw new TypeError('Expected a boolean retryOnTimeout');
    if (typeof allowUserCreation !== 'boolean') throw new TypeError('Expected a boolean allowUserCreation');
    checkCommKey(commKey);
    this.#commKey = commKey;
    this.options = { ...endpoint(options), retryOnTimeout, allowUserCreation };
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
    const connection = await openSession(channel, deadline, this.#commKey, signal);
    this.checkOpen(signal);
    if (channel.destroyed) throw new SessionError('disconnected');
    this.connection = connection;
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

  /** Read the firmware label without assuming a version or date format. */
  async getFirmwareVersion({ signal }: { signal?: AbortSignal } = {}): Promise<string> {
    return this.readText('firmware', signal);
  }

  async getDeviceName({ signal }: { signal?: AbortSignal } = {}): Promise<string> {
    return this.readText('name', signal);
  }

  async getPlatform({ signal }: { signal?: AbortSignal } = {}): Promise<string> {
    return this.readText('platform', signal);
  }

  /** Explicitly request a sensitive identifier. Preserve leading zeros. */
  async getSerialNumber({ signal }: { signal?: AbortSignal } = {}): Promise<string> {
    return this.readText('serial', signal);
  }

  /** Read reported storage counters without disabling input or fetching records. */
  async getDeviceCapacity({ signal }: { signal?: AbortSignal } = {}): Promise<DeviceCapacity> {
    return this.run(signal, false, async (session, deadline) => {
      const { data } = await readCapacity(session, deadline, signal);
      return decodeDeviceCapacity(data);
    });
  }

  private readText(field: TextField, signal?: AbortSignal): Promise<string> {
    return this.run(signal, false, async (session, deadline) => {
      const { data, key } = await readDeviceText(session, field, deadline, signal);
      return parseDeviceText(data, key);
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

  /** Experimental single-writer creation. An unknown outcome blocks further writes on this client. */
  async createUser(options: CreateUserOptions): Promise<CreateUserResult> {
    this.checkOpen();
    if (!this.options.allowUserCreation) throw new SessionError('writes-disabled');
    if (this.#creationNeedsReview) return { status: 'not-started', reason: 'review-required' };
    const request = prepareCreation(options);
    return this.run(request.signal, false, async (session, deadline) => {
      const result = await createUserOnce(session, deadline, request);
      if (result.status === 'unknown') {
        this.#creationNeedsReview = true;
        await this.discard();
      }
      return result;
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
    this.#commKey = undefined;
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
