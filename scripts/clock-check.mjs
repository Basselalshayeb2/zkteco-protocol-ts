// Source checkout only. One explicitly approved TCP read, never a discovery tool.
import { isIP } from 'node:net';
import { createInterface } from 'node:readline';
import { InvalidDeviceTimeError, SessionError, TcpDevice } from 'zkteco-protocol-ts';
import { validateDeviceTime } from '../dist/sdk/device-time.js';

function parseDisplay(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match) return;
  const [, year, month, day, hour, minute, second] = match;
  try {
    validateDeviceTime({
      year: Number(year), month: Number(month), day: Number(day),
      hour: Number(hour), minute: Number(minute), second: Number(second ?? 0),
    });
    return text;
  } catch {
    return;
  }
}

function compare(before, time, after) {
  if (!after || after.length !== before.length || after < before) return 'inconclusive';
  const pad = n => String(n).padStart(2, '0');
  const date = [time.year, time.month, time.day].map(pad).join('-');
  const clock = [time.hour, time.minute, time.second].map(pad).join(':');
  const reading = (date + ' ' + clock).slice(0, before.length);
  return before <= reading && reading <= after ? 'inside' : 'outside';
}

function category(error) {
  if (error instanceof SessionError) return error.code;
  if (error instanceof InvalidDeviceTimeError) return 'invalid-device-time';
  return 'unexpected-error';
}

async function run() {
  const host = process.env.ZK_TEST_HOST ?? '';
  const port = process.env.ZK_TEST_PORT ?? '4370';
  if (process.argv.length !== 3 || process.argv[2] !== '--approved-clock-read'
    || !isIP(host) || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    console.error('No connection attempted. See docs/CLOCK-CHECK.md for the authorized one-read procedure.');
    return 2;
  }
  const input = createInterface({ input: process.stdin, terminal: false });
  const lines = input[Symbol.asyncIterator]();
  async function observe(when) {
    console.error('Type the displayed date and time ' + when + ' the read (YYYY-MM-DD HH:MM or YYYY-MM-DD HH:MM:SS).');
    const line = await lines.next();
    return line.done ? undefined : parseDisplay(line.value);
  }
  try {
    const before = await observe('before');
    if (!before) {
      console.error('Invalid or missing display reading. No connection attempted.');
      return 2;
    }
    const timeoutMs = 5000;
    const client = new TcpDevice({ host, port: Number(port), timeoutMs, retryOnTimeout: false });
    const report = {
      node: process.version, transport: 'tcp', operation: 'getTime', timeoutMs,
      precision: before.length === 16 ? 'minute' : 'second',
      read: 'pending', close: 'pending', comparison: 'unavailable',
    };
    let time;
    const start = performance.now();
    try {
      time = await client.getTime();
      report.read = 'ok';
    } catch (error) {
      report.read = category(error);
    } finally {
      report.elapsedMs = Math.round(performance.now() - start);
      try {
        await client.close();
        report.close = 'returned';
      } catch (error) {
        report.close = category(error);
      }
    }
    if (time) report.comparison = compare(before, time, await observe('after'));
    console.log(JSON.stringify(report));
    return report.read === 'ok' && report.close === 'returned' && report.comparison === 'inside' ? 0 : 1;
  } finally {
    input.close();
  }
}

try {
  process.exitCode = await run();
} catch {
  console.error('Check interrupted. Record an inconclusive outcome and review before any further attempt.');
  process.exitCode = 1;
}
