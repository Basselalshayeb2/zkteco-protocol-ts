import { addAbortListener } from 'node:events';
import { Socket } from 'node:net';
import { performance } from 'node:perf_hooks';
import type { Attempt } from './attempt.js';
import { SessionError } from './errors.js';
import { EventReader } from './event-reader.js';
import type { Packet } from '../protocol/packet.js';

interface Pending {
  control(packet: Packet): void;
  receive(chunk: Uint8Array): void;
  end(): void;
  fail(error: SessionError): void;
}

/** One socket, one reader and at most one outstanding exchange. */
export class TcpChannel {
  private readonly socket = new Socket();
  private readonly closed: Promise<void>;
  private pending: Pending | undefined;
  private started = false;
  private events: EventReader | undefined;
  private interrupted: ((error: Error) => void) | undefined;

  constructor(private readonly host: string, private readonly port: number) {
    // A small live ACK can be followed immediately by unregistration or EXIT.
    // Let each leave without waiting for TCP to acknowledge the previous write.
    this.socket.setNoDelay(true);
    const end = () => {
      if (this.events?.partial) this.pending?.fail(new SessionError('truncated'));
      else this.pending?.end();
    };
    this.closed = new Promise(resolve => {
      this.socket.once('close', () => {
        end();
        this.interrupted?.(new SessionError(this.events?.partial ? 'truncated' : 'disconnected'));
        this.events = undefined;
        this.interrupted = undefined;
        resolve();
      });
    });
    this.socket.on('error', cause => {
      const error = new SessionError('network', undefined, { cause });
      this.pending?.fail(error);
      this.interrupted?.(error);
    });
    this.socket.on('end', end);
    this.socket.on('data', chunk => {
      if (this.events) {
        try {
          this.events.receive(chunk);
        } catch (cause) {
          const error = cause instanceof Error ? cause : new SessionError('unexpected-event');
          this.pending?.fail(error instanceof SessionError ? error : new SessionError('unexpected-event'));
          this.interrupted?.(error);
          this.socket.destroy();
        }
      } else if (this.pending) this.pending.receive(chunk);
      else this.socket.destroy();
    });
  }

  get destroyed(): boolean {
    return this.socket.destroyed;
  }

  listen(
    sessionId: number,
    acknowledgeEvents: boolean,
    deliver: (data: Uint8Array) => void,
    interrupted: (error: Error) => void,
  ): void {
    if (this.destroyed) throw new SessionError('disconnected');
    if (this.events || this.pending) throw new SessionError('busy');
    this.interrupted = interrupted;
    const writeAck = acknowledgeEvents ? (bytes: Uint8Array) => this.socket.write(bytes) : undefined;
    this.events = new EventReader(sessionId, deliver, writeAck, packet => {
      if (!this.pending) throw new SessionError('unexpected-event');
      this.pending.control(packet);
    });
  }

  destroy(): Promise<void> {
    this.pending?.fail(new SessionError('closed'));
    this.socket.destroy();
    return this.closed;
  }

  exchange<T extends object>(attempt: Attempt<T>, signal?: AbortSignal, onDispatch?: () => void): Promise<T> {
    if (this.pending) return Promise.reject(new SessionError('busy'));
    if (this.destroyed) return Promise.reject(new SessionError('disconnected'));
    if (signal?.aborted) return Promise.reject(new SessionError('cancelled'));

    return new Promise<T>((resolve, reject) => {
      const socket = this.socket;
      let timer: NodeJS.Timeout | undefined;
      let abort: Disposable | undefined;
      const cleanup = () => {
        this.pending = undefined;
        clearTimeout(timer);
        abort?.[Symbol.dispose]();
        socket.off('connect', send);
      };
      const fail = (error: SessionError) => {
        cleanup();
        socket.destroy();
        reject(error);
      };
      const settled = () => {
        const result = attempt.result;
        if (result.status === 'pending') return false;
        if (result.status === 'failed') {
          fail(new SessionError(result.reason, 'code' in result ? result.code : undefined));
        } else {
          cleanup();
          resolve(result);
        }
        return true;
      };
      const send = () => {
        attempt.tick(performance.now());
        if (settled()) return;
        // After this boundary, even a local error cannot establish that a write had no effect.
        onDispatch?.();
        socket.write(attempt.request);
      };
      const expire = () => {
        const now = performance.now();
        attempt.tick(now);
        // A timer may fire just before its fractional deadline.
        if (!settled()) timer = setTimeout(expire, Math.ceil(attempt.deadlineMs - now));
      };
      this.pending = {
        fail,
        control(packet) {
          attempt.receiveControl(packet, performance.now());
          settled();
        },
        end() {
          attempt.end(performance.now());
          settled();
        },
        receive(chunk) {
          const consumed = attempt.receive(chunk, performance.now());
          // A valid reply stays valid whether an unsolicited suffix arrives now
          // or in the next chunk. Retire this non-subscribing channel in both cases.
          const extra = attempt.result.status === 'complete' && consumed !== chunk.length;
          settled();
          if (extra) socket.destroy();
        },
      };
      try {
        if (signal) abort = addAbortListener(signal, () => fail(new SessionError('cancelled')));
        expire();
        if (!this.pending) return;
        if (this.started) {
          send();
        } else {
          this.started = true;
          socket.once('connect', send);
          socket.connect({ host: this.host, port: this.port });
        }
      } catch (cause) {
        fail(new SessionError('network', undefined, { cause }));
      }
    });
  }
}
