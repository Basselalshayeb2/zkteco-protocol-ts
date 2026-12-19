// Test-only wire oracle. Sum once, then reduce modulo 65535 independently of the SDK.
export function peerPacket(code, replyId, data = Buffer.alloc(0), sessionId = 0x1234) {
  const frame = Buffer.alloc(16 + data.length);
  frame.write('5050827d', 0, 'hex');
  frame.writeUInt32LE(8 + data.length, 4);
  frame.writeUInt16LE(code, 8);
  frame.writeUInt16LE(sessionId, 12);
  frame.writeUInt16LE(replyId, 14);
  frame.set(data, 16);
  let total = 0;
  for (let i = 8; i < frame.length; i += 2) total += frame[i] + 256 * (frame[i + 1] ?? 0);
  frame.writeUInt16LE((65535 - total % 65535) % 65535, 10);
  return frame;
}
