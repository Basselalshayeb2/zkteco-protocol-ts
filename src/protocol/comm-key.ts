/** Encode the legacy CMD_AUTH response for a supplied key and assigned session.
 * The wire format here matches pyzk 0.9's default tick value (E025).
 */
export function encodeCommKeyResponse(key: number, sessionId: number): Uint8Array {
  let word = 0;
  for (let bit = 0; bit < 32; bit++) {
    word = (word * 2) + ((key >>> bit) & 1);
  }
  const mixed = (word + sessionId) ^ 0x4f534b5a;
  const tick = 50;
  return Uint8Array.of((mixed >>> 16) ^ tick, (mixed >>> 24) ^ tick, tick, (mixed >>> 8) ^ tick);
}
