import { encodePacket, type Packet } from '../protocol/packet.js';
import { encodeTcpFrame } from '../protocol/tcp-frame.js';
import { PacketReader } from './packet-reader.js';
import { SessionError } from './errors.js';
import { Attempt } from './attempt.js';

const REG_EVENT = 500;
const ATTENDANCE = 1;
const ACK_OK = 2000;

export function registration(sessionId: number, replyId: number, deadline: number, enable: boolean) {
  const mask = Uint8Array.of(enable ? ATTENDANCE : 0, 0, 0, 0);
  return new Attempt<object>(REG_EVENT, sessionId, replyId, deadline, packet =>
    packet.data.length === 0 ? { status: 'complete' } : { status: 'failed', reason: 'bad-ack-length' }, mask);
}

/** Separate unsolicited event frames from registration and shutdown replies. */
export class EventReader {
  private readonly reader = new PacketReader('event');
  private readonly ack: Uint8Array;

  constructor(
    sessionId: number,
    private readonly deliver: (payload: Uint8Array) => void,
    private readonly write: ((ack: Uint8Array) => boolean) | undefined,
    private readonly control: (packet: Packet) => void,
  ) {
    this.ack = encodeTcpFrame(encodePacket({ code: ACK_OK, sessionId, replyId: 0, data: new Uint8Array() }));
  }

  get partial(): boolean {
    return this.reader.partial;
  }

  receive(chunk: Uint8Array): void {
    const { error } = this.reader.receive(chunk, packet => {
      const { code, sessionId, replyId, data } = packet;
      if (code !== REG_EVENT) {
        this.control(packet);
        return true;
      }
      // The session word of a live packet holds the event type.
      if (sessionId !== ATTENDANCE || replyId !== 0) throw new SessionError('unexpected-event');
      this.deliver(data);
      if (this.write && !this.write(this.ack)) throw new SessionError('backpressure');
      return true;
    });
    if (error) throw new SessionError(error);
  }
}
