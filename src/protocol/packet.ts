import { checksum16 } from './checksum.js';

const HEADER_BYTES = 8;
const CHECKSUM_OFFSET = 2;
export const MAX_CHUNK_BYTES = 0xffc0;
export type PacketProfile = 'control' | 'bulk' | 'event' | 'info';

export function packetLimit(profile: PacketProfile): number {
  if (profile === 'bulk') return HEADER_BYTES + MAX_CHUNK_BYTES;
  if (profile === 'event') return HEADER_BYTES + 52;
  if (profile === 'info') return HEADER_BYTES + 1024;
  return HEADER_BYTES + 4;
}

export interface Packet {
  code: number;
  sessionId: number;
  /** Final wire value, selected by the caller. */
  replyId: number;
  data: Uint8Array;
}

export type PacketResult =
  | { status: 'valid'; packet: Packet }
  | { status: 'invalid'; reason: 'bad-length'; length: number }
  | { status: 'invalid'; reason: 'bad-checksum'; expected: number; received: number };

export function isSupportedPacketLength(length: number, profile: PacketProfile): boolean {
  return length >= HEADER_BYTES && length <= packetLimit(profile);
}

function assertUint16(field: string, value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new RangeError(`${field} must be an unsigned 16-bit integer`);
  }
}

/** Assemble the inner packet before applying any transport envelope. */
export function encodePacket({ code, sessionId, replyId, data }: Packet, profile: PacketProfile = 'control'): Uint8Array {
  const length = HEADER_BYTES + data.byteLength;
  if (!isSupportedPacketLength(length, profile)) {
    throw new RangeError(`Unsupported inner packet length: ${length}`);
  }
  assertUint16('code', code);
  assertUint16('sessionId', sessionId);
  assertUint16('replyId', replyId);

  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, code, true);
  // The zero-initialized checksum word stays zero until all other bytes are final.
  view.setUint16(4, sessionId, true);
  view.setUint16(6, replyId, true);
  bytes.set(data, HEADER_BYTES);
  view.setUint16(CHECKSUM_OFFSET, checksum16(bytes), true);
  return bytes;
}

/** Check a complete inner packet. Code and ID matching belong to the caller. */
export function decodePacket(input: Uint8Array, profile: PacketProfile = 'control'): PacketResult {
  if (!isSupportedPacketLength(input.byteLength, profile)) {
    return { status: 'invalid', reason: 'bad-length', length: input.byteLength };
  }

  // Work on a private copy, even when the caller supplied a Node Buffer view.
  const bytes = new Uint8Array(input);
  const view = new DataView(bytes.buffer);
  const received = view.getUint16(CHECKSUM_OFFSET, true);
  view.setUint16(CHECKSUM_OFFSET, 0, true);
  const expected = checksum16(bytes);
  if (received !== expected) {
    return { status: 'invalid', reason: 'bad-checksum', expected, received };
  }

  return {
    status: 'valid',
    packet: {
      code: view.getUint16(0, true),
      sessionId: view.getUint16(4, true),
      replyId: view.getUint16(6, true),
      data: bytes.subarray(HEADER_BYTES),
    },
  };
}
