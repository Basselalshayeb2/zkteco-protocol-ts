import { decodePacket, packetLimit, type Packet, type PacketProfile } from '../protocol/packet.js';
import { ENVELOPE_BYTES, readTcpFrame } from '../protocol/tcp-frame.js';

interface ReadResult {
  consumed: number;
  error?: 'bad-length' | 'bad-magic' | 'bad-checksum';
}

/** Reassemble at most one frame. A false callback leaves the next frame untouched. */
export class PacketReader {
  private readonly buffer: Uint8Array;
  private used = 0;
  private needed = ENVELOPE_BYTES;

  constructor(private readonly profile: PacketProfile) {
    this.buffer = new Uint8Array(ENVELOPE_BYTES + packetLimit(profile));
  }

  get partial(): boolean {
    return this.used !== 0;
  }

  receive(chunk: Uint8Array, route: (packet: Packet) => boolean): ReadResult {
    let consumed = 0;
    while (consumed < chunk.length) {
      const count = Math.min(this.needed, chunk.length - consumed);
      this.buffer.set(chunk.subarray(consumed, consumed + count), this.used);
      this.used += count;
      consumed += count;
      const frame = readTcpFrame(this.buffer.subarray(0, this.used), this.profile);
      if (frame.status === 'invalid') return { consumed, error: frame.reason };
      if (frame.status === 'incomplete') {
        this.needed = frame.needed;
        continue;
      }
      this.used = 0;
      this.needed = ENVELOPE_BYTES;
      const result = decodePacket(frame.packet, this.profile);
      if (result.status === 'invalid') return { consumed, error: result.reason };
      if (!route(result.packet)) break;
    }
    return { consumed };
  }
}
