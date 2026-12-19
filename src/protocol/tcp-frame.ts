import { isSupportedPacketLength, type PacketProfile } from './packet.js';

const MAGIC = [0x50, 0x50, 0x82, 0x7d] as const;
export const ENVELOPE_BYTES = 8;

export type TcpFrameResult =
  | { status: 'incomplete'; needed: number }
  | { status: 'invalid'; reason: 'bad-magic' }
  | { status: 'invalid'; reason: 'bad-length'; length: number }
  | { status: 'complete'; packet: Uint8Array; consumed: number };

/** Wrap an already assembled inner packet, including its checksum. */
export function encodeTcpFrame(packet: Uint8Array, profile: PacketProfile = 'control'): Uint8Array {
  if (!isSupportedPacketLength(packet.byteLength, profile)) {
    throw new RangeError(`Unsupported inner packet length: ${packet.byteLength}`);
  }

  const frame = new Uint8Array(ENVELOPE_BYTES + packet.byteLength);
  frame.set(MAGIC);
  new DataView(frame.buffer).setUint32(MAGIC.length, packet.byteLength, true);
  frame.set(packet, ENVELOPE_BYTES);
  return frame;
}

/**
 * Inspect the first TCP envelope at offset zero. For incomplete input, needed
 * counts bytes to finish the envelope header or, once known, its packet.
 * A complete packet still needs checksum and command validation.
 */
export function readTcpFrame(input: Uint8Array, profile: PacketProfile = 'control'): TcpFrameResult {
  for (let i = 0; i < Math.min(input.byteLength, MAGIC.length); i++) {
    if (input[i] !== MAGIC[i]) {
      return { status: 'invalid', reason: 'bad-magic' };
    }
  }

  if (input.byteLength < ENVELOPE_BYTES) {
    return { status: 'incomplete', needed: ENVELOPE_BYTES - input.byteLength };
  }

  const view = new DataView(input.buffer, input.byteOffset, ENVELOPE_BYTES);
  const length = view.getUint32(MAGIC.length, true);
  if (!isSupportedPacketLength(length, profile)) {
    return { status: 'invalid', reason: 'bad-length', length };
  }

  const consumed = ENVELOPE_BYTES + length;
  if (input.byteLength < consumed) {
    return { status: 'incomplete', needed: consumed - input.byteLength };
  }

  // Own the small packet so a reused receive buffer cannot change its bytes.
  const packet = new Uint8Array(input.subarray(ENVELOPE_BYTES, consumed));
  return { status: 'complete', packet, consumed };
}
