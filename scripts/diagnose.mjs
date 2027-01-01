// Source checkout only. One explicitly authorized observation, no device discovery.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { AttendanceStream, InvalidDeviceTimeError, RecordFormatError, SessionError, TcpDevice } from 'zkteco-protocol-ts';

const info = new Map([
  ['firmware', 'getFirmwareVersion'], ['model', 'getDeviceName'],
  ['platform', 'getPlatform'], ['capacity', 'getDeviceCapacity'],
]);
const inspections = ['users', 'attendance'];
const users = ['user72', 'user28'];
const logs = ['attendance40', 'attendance16', 'attendance8'];
const live = ['event12', 'event32', 'event36', 'event52'];
const timeoutMs = 5000;

function revision() {
  const options = { cwd: new URL('../', import.meta.url), encoding: 'utf8', windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 };
  try {
    const hash = execFileSync('git', ['rev-parse', '--verify', 'HEAD'], options).trim();
    if (!/^[a-f0-9]{40,64}$/.test(hash)) return 'unknown';
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'src', 'scripts/diagnose.mjs', 'package.json'], options);
    return hash.slice(0, 12) + (dirty ? '-modified' : '');
  } catch {
    return 'unknown';
  }
}

function category(error) {
  if (error instanceof SessionError) return error.code;
  if (error instanceof InvalidDeviceTimeError) return 'invalid-device-time';
  if (error instanceof RecordFormatError) return 'invalid-record';
  return 'unexpected-error';
}

function advice(reason) {
  switch (reason) {
    case 'network': case 'timeout': case 'disconnected':
      return 'Confirm the approved TCP endpoint and connection availability with the owner.';
    case 'auth-required': case 'auth-rejected':
      return 'Stop. This tool does not supply credentials. Review the authorized authentication setup.';
    case 'bad-transfer': case 'dataset-too-large': case 'row-limit':
      return 'Check the supported transfer format and read limits. Do not retry with a different layout.';
    case 'empty': case 'count-changed': case 'inconsistent-capacity': case 'count-mismatch':
      return 'The counters cannot establish a layout. Leave it unselected.';
    case 'unsupported-width': case 'invalid-record': case 'invalid-device-time':
      return 'Review the model, firmware, record width and encoding without sharing record contents.';
    case 'candidate':
      return 'Confirm the field meanings independently before selecting a layout.';
    case 'no-event':
      return 'A quiet interval is inconclusive. Confirm the test window and event settings.';
    default:
      return 'Review the fixed error category and last operation. Keep payloads and raw errors private.';
  }
}

async function diagnose() {
  const [approval, selection, ack] = process.argv.slice(2);
  const host = process.env.ZK_TEST_HOST ?? '';
  const port = process.env.ZK_TEST_PORT ?? '4370';
  const event = approval === '--approved-live' && live.includes(selection)
    && ['send', 'omit'].includes(ack) && process.argv.length === 5;
  const read = approval === '--approved-read' && process.argv.length === 4
    && (info.has(selection) || [...inspections, ...users, ...logs].includes(selection));
  if ((!event && !read) || !isIP(host) || host.includes('%') || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    console.error('No connection attempted. See docs/COMPATIBILITY.md for the authorized single-operation checks.');
    return 2;
  }
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const endpoint = { host, port: Number(port), timeoutMs };
  const report = {
    sdk: version, revision: revision(), node: process.version, transport: 'tcp', timeoutMs, operation: selection,
    ...(event && { eventAck: ack }), result: 'pending', close: 'not-opened',
  };
  let client;
  let timer;
  try {
    if (event) {
      client = await AttendanceStream.open({ ...endpoint, layout: selection, eventAck: ack });
      // A quiet stream must still attempt normal unregistration. close() settles next().
      timer = setTimeout(() => { void client.close().catch(() => {}); }, timeoutMs);
      report.result = (await client.next()).done ? 'no-event' : 'event-received';
    } else {
      client = new TcpDevice({ ...endpoint, retryOnTimeout: false });
      if (inspections.includes(selection)) {
        const observation = await client.inspectRecordLayout({ dataset: selection });
        if (observation.status === 'candidate') {
          report.result = 'candidate';
          report.layout = observation.layout;
        } else report.result = observation.reason;
      } else if (info.has(selection)) {
        await client[info.get(selection)]();
        report.result = 'decoded';
      } else {
        const rows = users.includes(selection)
          ? await client.getUsers({ layout: selection }) : await client.getAttendance({ layout: selection });
        report.result = rows.length ? 'decoded' : 'empty';
      }
    }
  } catch (error) {
    report.result = category(error);
  } finally {
    clearTimeout(timer);
    if (client) {
      try {
        await client.close();
        report.close = 'returned';
      } catch (error) {
        report.close = category(error);
      }
    }
  }
  const ok = ['decoded', 'event-received', 'candidate'].includes(report.result);
  if (!ok || report.result === 'candidate') report.guidance = advice(report.result);
  if (client && report.close !== 'returned') report.cleanupGuidance = 'Remote cleanup is uncertain. Check the terminal before another session.';
  console.log(JSON.stringify(report));
  return ok && report.close === 'returned' ? 0 : 1;
}

process.exitCode = await diagnose().catch(() => {
  console.error('No report available. Check the local build.');
  return 2;
});
