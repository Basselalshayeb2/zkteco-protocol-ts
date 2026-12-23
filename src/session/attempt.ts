import { encodePacket, type Packet, type PacketProfile } from '../protocol/packet.js';
import { encodeTcpFrame } from '../protocol/tcp-frame.js';
import { PacketReader } from './packet-reader.js';

const REG_EVENT = 500;
const ACK_OK = 2000;
const ACK_ERROR = 2001;
const ACK_UNAUTH = 2005;

type Failure =
  | { status: 'failed'; reason: 'device-rejected' | 'unexpected-code' | 'auth-required' | 'auth-rejected'; code: number }
  | { status: 'failed'; reason: 'bad-magic' | 'bad-length' | 'bad-checksum' | 'bad-time-length'
      | 'bad-ack-length' | 'timeout' | 'disconnected' | 'truncated' | 'bad-transfer' | 'dataset-too-large' };

export type Result<T> =
  | { status: 'pending' }
  | ({ status: 'complete' } & T)
  | Failure;

/**
 * One request expecting an acknowledgement. The driver sends request
 * once, supplies monotonic timestamps and calls tick at the deadline on silence.
 */
export class Attempt<T extends object> {
  readonly request: Uint8Array;
  private readonly reader: PacketReader;
  private outcome: Result<T> = { status: 'pending' };

  constructor(
    code: number,
    private readonly sessionId: number | undefined,
    private readonly replyId: number,
    readonly deadlineMs: number,
    private readonly accept: (packet: Packet) => Result<T>,
    data: Uint8Array = new Uint8Array(),
    profile: PacketProfile = 'control',
    private readonly additionalCodes: readonly number[] = [],
  ) {
    if (!Number.isFinite(deadlineMs)) throw new RangeError('Expected a finite deadline');
    this.reader = new PacketReader(profile);
    this.request = encodeTcpFrame(encodePacket({
      code, sessionId: sessionId ?? 0, replyId, data,
    }, profile), profile);
  }

  get result(): Result<T> {
    return this.outcome;
  }

  tick(nowMs: number): void {
    if (this.outcome.status !== 'pending') return;
    if (!Number.isFinite(nowMs)) throw new RangeError('Expected a finite timestamp');
    if (nowMs >= this.deadlineMs) {
      this.outcome = { status: 'failed', reason: 'timeout' };
    }
  }

  end(nowMs: number): void {
    this.tick(nowMs);
    if (this.outcome.status === 'pending') {
      this.outcome = { status: 'failed', reason: this.reader.partial ? 'truncated' : 'disconnected' };
    }
  }

  /** Returns the number of bytes consumed. The caller owns any trailing frames. */
  receive(chunk: Uint8Array, nowMs: number): number {
    this.tick(nowMs);
    if (this.outcome.status !== 'pending') return 0;
    const { consumed, error } = this.reader.receive(chunk, packet => {
      this.route(packet);
      return this.outcome.status === 'pending';
    });
    if (error) this.outcome = { status: 'failed', reason: error };
    return consumed;
  }

  /** A subscription's packet reader has already checked framing and checksum. */
  receiveControl(packet: Packet, nowMs: number): void {
    this.tick(nowMs);
    if (this.outcome.status === 'pending') this.route(packet);
  }

  private route(packet: Packet): void {
    // CONNECT is the only exchange in which the peer assigns the session ID.
    if (this.sessionId !== undefined && packet.sessionId !== this.sessionId) return;
    if (packet.replyId !== this.replyId || packet.code === REG_EVENT) return;

    if (packet.code === ACK_OK || this.additionalCodes.includes(packet.code)) {
      this.outcome = this.accept(packet);
      return;
    }
    let reason: 'unexpected-code' | 'auth-required' | 'device-rejected' = 'unexpected-code';
    if (packet.code === ACK_ERROR) reason = 'device-rejected';
    if (packet.code === ACK_UNAUTH) reason = 'auth-required';
    this.outcome = { status: 'failed', reason, code: packet.code };
  }
}
