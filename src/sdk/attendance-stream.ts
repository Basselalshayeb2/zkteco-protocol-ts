import { addAbortListener } from 'node:events';
import { performance } from 'node:perf_hooks';
import {
  assertEventLayout, decodeAttendanceEvent, type AttendanceEvent, type EventLayout,
} from '../protocol/attendance-event.js';
import { openSession, exitAttempt, nextReplyId } from '../session/control.js';
import { SessionError } from '../session/errors.js';
import { registration } from '../session/event-reader.js';
import { TcpChannel } from '../session/tcp-channel.js';
import { validateDeviceTime } from './device-time.js';
import { checkCommKey, checkSignal, endpoint, type Endpoint } from './options.js';

export interface AttendanceStreamOptions extends Endpoint {
  /** Answer a CONNECT challenge once when opening this subscription. */
  commKey?: number;
  layout: EventLayout;
  /** Defaults to 'send'. Use 'omit' only for peers known to reject live event ACKs. */
  eventAck?: 'send' | 'omit';
  /** Maximum unconsumed events, 1 to 4096. Defaults to 64. */
  capacity?: number;
  /** Aborting terminates the dedicated socket, including any pending next(). */
  signal?: AbortSignal;
}

type Item = IteratorResult<AttendanceEvent, undefined>;

/** Snapshot exactly the supported fields before opening or scheduling a retry. */
export function streamOptions(options: AttendanceStreamOptions) {
  const address = endpoint(options);
  const { signal, layout, capacity = 64, eventAck = 'send', commKey } = options;
  checkCommKey(commKey);
  checkSignal(signal);
  assertEventLayout(layout);
  if (eventAck !== 'send' && eventAck !== 'omit') {
    throw new TypeError('Invalid event acknowledgement mode');
  }
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 4096) {
    throw new RangeError('Invalid event capacity');
  }
  return {
    ...address, layout, capacity, eventAck,
    ...(signal && { signal }), ...(commKey !== undefined && { commKey }),
  };
}

/** One subscription, with no background reconnect or replay guarantee. */
export class AttendanceStream implements AsyncIterableIterator<AttendanceEvent> {
  private readonly queue: AttendanceEvent[] = [];
  private waiter: { resolve(value: Item): void; reject(error: Error): void } | undefined;
  private failure?: Error;
  private closing?: Promise<void>;
  private abort?: Disposable;

  private constructor(
    private readonly channel: TcpChannel,
    private readonly sessionId: number,
    private readonly registrationId: number,
    private readonly layout: EventLayout,
    private readonly capacity: number,
    private readonly timeoutMs: number,
  ) {}

  static async open(options: AttendanceStreamOptions): Promise<AttendanceStream> {
    const { host, port, timeoutMs, signal, layout, capacity, eventAck, commKey } = streamOptions(options);
    if (signal?.aborted) throw new SessionError('cancelled');
    const deadline = performance.now() + timeoutMs;
    const channel = new TcpChannel(host, port);
    try {
      const { sessionId, replyId } = await openSession(channel, deadline, commKey, signal);
      const registrationId = nextReplyId(replyId);
      const stream = new AttendanceStream(channel, sessionId, registrationId, layout, capacity, timeoutMs);
      channel.listen(sessionId, eventAck === 'send', data => stream.deliver(data), error => stream.interrupt(error));
      await channel.exchange(registration(sessionId, registrationId, deadline, true), signal);
      if (stream.failure) throw stream.failure;
      if (signal?.aborted) throw new SessionError('cancelled');
      if (signal) {
        stream.abort = addAbortListener(signal, () => stream.interrupt(new SessionError('cancelled')));
      }
      return stream;
    } catch (error) {
      await channel.destroy();
      throw error;
    }
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  next(): Promise<Item> {
    if (this.failure) return Promise.reject(this.failure);
    if (this.closing) return Promise.resolve({ done: true, value: undefined });
    if (this.waiter) return Promise.reject(new SessionError('busy'));
    const event = this.queue.shift();
    if (event) return Promise.resolve({ done: false, value: event });
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
    });
  }

  private deliver(bytes: Uint8Array): void {
    // EventReader may acknowledge a successful return even while closing.
    // Validate in-flight events before discarding them during shutdown.
    const event = decodeAttendanceEvent(bytes, this.layout);
    validateDeviceTime(event.time);
    if (this.closing || this.failure) return;
    if (this.waiter) {
      this.waiter.resolve({ done: false, value: event });
      this.waiter = undefined;
    } else {
      if (this.queue.length >= this.capacity) throw new SessionError('overflow');
      this.queue.push(event);
    }
  }

  private interrupt(error: Error): void {
    if (this.closing || this.failure) return;
    this.failure = error;
    this.abort?.[Symbol.dispose]();
    this.queue.length = 0;
    this.waiter?.reject(error);
    this.waiter = undefined;
    void this.channel.destroy();
  }

  async return(): Promise<Item> {
    await this.close();
    return { done: true, value: undefined };
  }

  close(): Promise<void> {
    return this.closing ??= this.finish();
  }

  private async finish(): Promise<void> {
    this.abort?.[Symbol.dispose]();
    this.queue.length = 0;
    this.waiter?.resolve({ done: true, value: undefined });
    this.waiter = undefined;
    try {
      if (!this.failure && !this.channel.destroyed) {
        const deadline = performance.now() + this.timeoutMs;
        const unsubscribeId = nextReplyId(this.registrationId);
        await this.channel.exchange(registration(this.sessionId, unsubscribeId, deadline, false));
        await this.channel.exchange(exitAttempt(this.sessionId, nextReplyId(unsubscribeId), deadline));
      }
    } finally {
      await this.channel.destroy();
    }
  }
}
