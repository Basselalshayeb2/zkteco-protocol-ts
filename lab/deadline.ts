import { performance } from 'node:perf_hooks';

export function checkTimeout(ms: number): void {
  if (!Number.isInteger(ms) || ms < 1 || ms > 0x7fffffff) throw new RangeError('Invalid timeout');
}

/** One monotonic cutoff. The timer wakes a silent peer, the clock catches delayed callbacks. */
export function deadline(ms: number) {
  const end = performance.now() + ms;
  let timer: ReturnType<typeof setTimeout>;
  const elapsed = new Promise<void>(resolve => {
    function expire() {
      const remaining = end - performance.now();
      if (remaining > 0) timer = setTimeout(expire, Math.ceil(remaining));
      else resolve();
    }
    timer = setTimeout(expire, ms);
  });
  return { elapsed, expired: () => performance.now() >= end, clear: () => clearTimeout(timer) };
}
