import { performance } from 'node:perf_hooks';
import { TextDecoder } from 'node:util';
import { decodeDeviceCapacity, type DeviceCapacity } from '../protocol/device-capacity.js';
import type { DeviceTime } from '../protocol/device-time.js';
import {
  inspectRecordLayout, MAX_ROWS, type RecordDataset, type RecordLayoutInspection,
  type UserLayout, type AttendanceLayout, type AttendanceRecord,
} from '../protocol/records.js';
import { openSession, exitAttempt, nextReplyId, type Connection } from '../session/control.js';
import { readDataset } from '../session/dataset.js';
import { readCapacity, readDeviceText, type TextField } from '../session/device-info.js';
import { SessionError, type SessionErrorCode } from '../session/errors.js';
import { requestVoice } from '../session/voice.js';
import { TcpChannel } from '../session/tcp-channel.js';
import { TimeReadAttempt } from '../session/time-read-attempt.js';
import {
  createUserOnce, planCreation, prepareCreation, type CreateUserOptions, type CreateUserPreview, type CreateUserResult,
} from './create-user.js';
import {
  planRename, prepareRename, renameUserOnce, type RenameUserOptions, type RenameUserPreview, type RenameUserResult,
} from './rename-user.js';
import { summarizePlan } from './user-write.js';
import { validateDeviceTime } from './device-time.js';
import { parseDeviceText } from './device-info.js';
import { parseUsers, parseAttendance, type DeviceUser } from './records.js';
import { checkCommKey, checkSignal, endpoint, type Endpoint } from './options.js';

export type LayoutReport = RecordLayoutInspection
  | { status: 'inconclusive'; reason: 'inconsistent-capacity' | 'count-changed' };

export interface VoiceOptions {
  variant: 'index32le';
  index: number;
  signal?: AbortSignal;
}

export type VoiceResult =
  | { status: 'not-started'; reason: 'review-required' }
  | { status: 'acknowledged' | 'rejected'; audible: 'unverified' }
  | { status: 'unknown'; reason: SessionErrorCode | 'unexpected-error'; audible: 'unverified' };

export interface TcpDeviceOptions extends Endpoint {
  /** Answer a CONNECT challenge once per connection. Omit for unprotected peers. */
  commKey?: number;
  /** Reserve half of the budget for a single fresh-session read retry. Default true. */
  retryOnTimeout?: boolean;
  /** Experimental. Enable only with exclusive access to an isolated test peer. Defaults to false. */
  allowUserCreation?: boolean;
  /** Experimental. Independent of creation. Only for an isolated, single-writer peer. */
  allowUserRename?: boolean;
  /** Experimental. Request one indexed prompt only on an approved isolated peer. */
  allowVoicePlayback?: boolean;
}

/** Opens lazily on the first operation. Concurrent calls fail with a busy error. */
export class TcpDevice {
  private readonly options: Required<Omit<TcpDeviceOptions, 'commKey'>>;
  #commKey: number | undefined;
  #writeNeedsReview = false;
  #voiceNeedsReview = false;
  private channel: TcpChannel | undefined;
  private connection: Connection | undefined;
  private busy = false;
  private closing?: Promise<void>;

  constructor({
    retryOnTimeout = true, allowUserCreation = false, allowUserRename = false, allowVoicePlayback = false,
    commKey, ...options
  }: TcpDeviceOptions) {
    if (typeof retryOnTimeout !== 'boolean') throw new TypeError('Expected a boolean retryOnTimeout');
    if (typeof allowUserCreation !== 'boolean') throw new TypeError('Expected a boolean allowUserCreation');
    if (typeof allowUserRename !== 'boolean') throw new TypeError('Expected a boolean allowUserRename');
    if (typeof allowVoicePlayback !== 'boolean') throw new TypeError('Expected a boolean allowVoicePlayback');
    checkCommKey(commKey);
    this.#commKey = commKey;
    this.options = { ...endpoint(options), retryOnTimeout, allowUserCreation, allowUserRename, allowVoicePlayback };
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

  /** Compare capacity reports around one transfer. Never select a layout for a subsequent operation. */
  async inspectRecordLayout({ dataset, signal }: {
    dataset: RecordDataset; signal?: AbortSignal;
  }): Promise<LayoutReport> {
    if (dataset !== 'users' && dataset !== 'attendance') throw new TypeError('Expected users or attendance');
    return this.run<LayoutReport>(signal, false, async (session, deadline) => {
      const counts = async () => {
        const { data } = await readCapacity(session, deadline, signal);
        const info = decodeDeviceCapacity(data);
        const { count, capacity, remaining } = dataset === 'users' ? info.users : info.attendanceRecords;
        return count <= capacity && capacity - count === remaining ? count : undefined;
      };
      const before = await counts();
      if (before === undefined) return { status: 'inconclusive', reason: 'inconsistent-capacity' };
      if (!before) return { status: 'inconclusive', reason: 'empty' };
      if (before > MAX_ROWS) return { status: 'inconclusive', reason: 'row-limit' };
      const bytes = await readDataset(session, dataset, deadline, signal);
      const observation = inspectRecordLayout(bytes, dataset, before);
      const after = await counts();
      if (after === undefined) return { status: 'inconclusive', reason: 'inconsistent-capacity' };
      if (after !== before) return { status: 'inconclusive', reason: 'count-changed' };
      return observation;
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

  /** Read-only preflight. Does not reserve an identity or enable writes. */
  async previewUserCreation(options: CreateUserOptions): Promise<CreateUserPreview> {
    this.checkOpen();
    if (this.#writeNeedsReview) return { status: 'not-started', reason: 'review-required' };
    const request = prepareCreation(options);
    return this.run(request.signal, false, async (session, deadline) =>
      summarizePlan(await planCreation(session, deadline, request)));
  }

  /** Read-only preflight. Compares both snapshots without sending a row or refresh. */
  async previewUserRename(options: RenameUserOptions): Promise<RenameUserPreview> {
    this.checkOpen();
    if (this.#writeNeedsReview) return { status: 'not-started', reason: 'review-required' };
    const request = prepareRename(options);
    return this.run(request.signal, false, async (session, deadline) =>
      summarizePlan(await planRename(session, deadline, request)));
  }

  /** Experimental single-writer creation. An unknown outcome blocks further writes on this client. */
  async createUser(options: CreateUserOptions): Promise<CreateUserResult> {
    this.checkOpen();
    if (!this.options.allowUserCreation) throw new SessionError('writes-disabled');
    if (this.#writeNeedsReview) return { status: 'not-started', reason: 'review-required' };
    const request = prepareCreation(options);
    return this.runUserWrite(request.signal, (session, deadline) => createUserOnce(session, deadline, request));
  }

  /** Change only the name on an existing, exactly identified user. Never create on a miss. */
  async renameUser(options: RenameUserOptions): Promise<RenameUserResult> {
    this.checkOpen();
    if (!this.options.allowUserRename) throw new SessionError('writes-disabled');
    if (this.#writeNeedsReview) return { status: 'not-started', reason: 'review-required' };
    const request = prepareRename(options);
    return this.runUserWrite(request.signal, (session, deadline) => renameUserOnce(session, deadline, request));
  }

  private runUserWrite<T extends CreateUserResult | RenameUserResult>(
    signal: AbortSignal | undefined, operation: (session: Connection, deadline: number) => Promise<T>,
  ): Promise<T> {
    return this.run(signal, false, async (session, deadline) => {
      const result = await operation(session, deadline);
      if (result.status === 'unknown') {
        this.#writeNeedsReview = true;
        await this.discard();
      }
      return result;
    });
  }

  /** One command with no automatic replay. An acknowledgement cannot certify audible playback. */
  async playVoice(options: VoiceOptions): Promise<VoiceResult> {
    this.checkOpen();
    if (!this.options.allowVoicePlayback) throw new SessionError('writes-disabled');
    if (this.#voiceNeedsReview) return { status: 'not-started', reason: 'review-required' };
    const { variant, index, signal } = options;
    if (variant !== 'index32le' || Object.keys(options).some(key => !['variant', 'index', 'signal'].includes(key))) {
      throw new TypeError('Expected an indexed voice request');
    }
    if (!Number.isInteger(index) || index < 0 || index > 55) {
      throw new RangeError('Expected a voice index between 0 and 55');
    }
    return this.run<VoiceResult>(signal, false, async (session, deadline) => {
      let dispatched = false;
      try {
        const ack = await requestVoice(session, index, deadline, signal, () => { dispatched = true; });
        return { status: ack.rejected ? 'rejected' : 'acknowledged', audible: 'unverified' };
      } catch (error) {
        if (!dispatched) throw error;
        this.#voiceNeedsReview = true;
        await this.discard();
        return {
          status: 'unknown', reason: error instanceof SessionError ? error.code : 'unexpected-error',
          audible: 'unverified',
        };
      }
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
