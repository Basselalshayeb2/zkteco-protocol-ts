/** One's complement of the little-endian 16-bit word sum. */
export function checksum16(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;
  for (let offset = 0; offset < view.byteLength; offset += 2) {
    // An unpaired byte occupies the low half of the final word.
    const word = offset + 1 < view.byteLength
      ? view.getUint16(offset, true)
      : view.getUint8(offset);
    sum += word;
    // Fold each carry immediately so the accumulator stays within 16 bits.
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  return 0xffff - sum;
}
