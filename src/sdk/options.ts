export interface Endpoint {
  host: string;
  /** Defaults to 4370. */
  port?: number;
  /** Milliseconds per operation, including setup. Defaults to 5000. */
  timeoutMs?: number;
}

export function checkCommKey(value?: number): void {
  if (value !== undefined && (!Number.isInteger(value) || value <= 0 || value > 0xffffffff)) {
    throw new RangeError('Expected a positive 32-bit communication key');
  }
}

/** JavaScript callers can bypass the static AbortSignal type. Check before allocating IDs. */
export function checkSignal(signal?: AbortSignal): void {
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new TypeError('Expected an AbortSignal');
  }
}

export function endpoint({ host, port = 4370, timeoutMs = 5000 }: Endpoint): Required<Endpoint> {
  if (typeof host !== 'string' || !host.trim()) throw new TypeError('Expected a host');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError('Invalid port');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 0x7fffffff) {
    throw new RangeError('Invalid timeoutMs');
  }
  return { host, port, timeoutMs };
}
