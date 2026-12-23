import { addAbortListener } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { AttendanceEvent } from '../protocol/attendance-event.js';
import { SessionError } from '../session/errors.js';
import { AttendanceStream, streamOptions, type AttendanceStreamOptions } from './attendance-stream.js';

export interface WatchAttendanceOptions extends AttendanceStreamOptions {
  /** Total retries for this iterator, including failed setup. Defaults to 3. */
  maxRetries?: number;
  /** Doubles after each retry. Defaults to 250 ms. */
  initialDelayMs?: number;
  /** Defaults to 5000 ms. */
  maxDelayMs?: number;
}

type Interruption = 'network' | 'timeout' | 'disconnected' | 'truncated';
export type AttendanceUpdate =
  | { type: 'connected'; attempt: number }
  | { type: 'attendance'; event: AttendanceEvent }
  | { type: 'gap'; attempt: number; code: Interruption; retryInMs: number | null };

type Item = IteratorResult<AttendanceUpdate, undefined>;

/** Pull-driven recovery. Closing must be able to interrupt a pending next(). */
export class AttendanceWatch implements AsyncIterableIterator<AttendanceUpdate> {
  readonly #controller = new AbortController();
  readonly #maxRetries: number;
  readonly #maxDelay: number;
  #delay: number;
  #options: AttendanceStreamOptions | undefined;
  #stream: AttendanceStream | undefined;
  #listener: Disposable | undefined;
  #attempt = 1;
  #retry = false;
  #exhausted: Interruption | undefined;
  #pending: Promise<Item> | undefined;
  #closing: Promise<void> | undefined;
  #cancelled = false;

  constructor(options: WatchAttendanceOptions) {
    const { maxRetries = 3, initialDelayMs = 250, maxDelayMs = 5000 } = options;
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 100) {
      throw new RangeError('Invalid maxRetries');
    }
    if (!Number.isInteger(initialDelayMs) || !Number.isInteger(maxDelayMs)
      || initialDelayMs < 1 || maxDelayMs < initialDelayMs || maxDelayMs > 60000) {
      throw new RangeError('Invalid retry delay');
    }
    this.#options = streamOptions(options);
    this.#maxRetries = maxRetries;
    this.#delay = initialDelayMs;
    this.#maxDelay = maxDelayMs;
  }

  [Symbol.asyncIterator](): this { return this; }

  next(): Promise<Item> {
    if (this.#cancelled) return Promise.reject(new SessionError('cancelled'));
    if (this.#pending) return Promise.reject(new SessionError('busy'));
    if (this.#exhausted && !this.#closing) {
      const code = this.#exhausted;
      this.#exhausted = undefined;
      return Promise.reject(new SessionError(code));
    }
    if (!this.#options) return Promise.resolve({ done: true, value: undefined });
    const { signal } = this.#options;
    if (signal && !this.#listener) {
      if (signal.aborted) {
        this.#stop();
        return Promise.reject(new SessionError('cancelled'));
      }
      this.#listener = addAbortListener(signal, () => {
        this.#cancelled = true;
        this.#controller.abort();
        void this.close();
      });
    }
    return this.#pending = this.#pull(this.#options).finally(() => { this.#pending = undefined; });
  }

  async #pull(options: AttendanceStreamOptions): Promise<Item> {
    const { signal } = this.#controller;
    try {
      if (this.#retry) {
        await delay(this.#delay, undefined, { signal });
        if (signal.aborted) return this.#ended();
        this.#delay = Math.min(this.#maxDelay, this.#delay * 2);
        this.#attempt++;
        this.#retry = false;
      }
      if (!this.#stream) {
        this.#stream = await AttendanceStream.open({ ...options, signal });
        if (signal.aborted) {
          await this.#stream.close();
          return this.#ended();
        }
        return { done: false, value: { type: 'connected', attempt: this.#attempt } };
      }
      const item = await this.#stream.next();
      if (item.done || !this.#options) return this.#ended();
      return { done: false, value: { type: 'attendance', event: item.value } };
    } catch (error) {
      await this.#stream?.close();
      this.#stream = undefined;
      if (!this.#options) return this.#ended();
      const code = error instanceof SessionError ? error.code : undefined;
      if (code === 'network' || code === 'timeout' || code === 'disconnected' || code === 'truncated') {
        this.#retry = this.#attempt <= this.#maxRetries;
        if (!this.#retry) {
          this.#exhausted = code;
          this.#stop();
        }
        return { done: false, value: {
          type: 'gap', code, attempt: this.#attempt, retryInMs: this.#retry ? this.#delay : null,
        } };
      }
      this.#stop();
      throw error;
    }
  }

  #ended(): Item {
    if (this.#cancelled) throw new SessionError('cancelled');
    return { done: true, value: undefined };
  }

  #stop(): void {
    this.#listener?.[Symbol.dispose]();
    this.#listener = undefined;
    this.#options = undefined;
  }

  async return(): Promise<Item> {
    await this.close();
    return { done: true, value: undefined };
  }

  close(): Promise<void> {
    return this.#closing ??= this.#finish();
  }

  async #finish(): Promise<void> {
    this.#stop();
    // Let an established stream unregister. Interrupt setup or a sleeping retry.
    if (this.#stream) await this.#stream.close();
    else this.#controller.abort();
    await this.#pending?.catch(() => undefined);
    this.#stream = undefined;
  }
}
