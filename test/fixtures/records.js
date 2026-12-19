// Synthetic records intentionally use unrelated internal and external identifiers.
export function user72() {
  const bytes = Buffer.alloc(76);
  bytes.writeUInt32LE(72);
  bytes.writeUInt16LE(0x1234, 4);
  bytes.write('Demo', 4 + 11);
  bytes.write('000007', 4 + 48);
  return bytes;
}

export function attendance40() {
  const bytes = Buffer.alloc(44);
  bytes.writeUInt32LE(40);
  bytes.writeUInt16LE(0x1234, 4);
  bytes.write('000007', 6);
  bytes[30] = 2;
  bytes.set([0x8b, 0xcb, 0x51, 0], 31);
  bytes[35] = 1;
  bytes[40] = 255;
  return bytes;
}
