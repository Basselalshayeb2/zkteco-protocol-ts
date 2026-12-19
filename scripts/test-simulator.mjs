// Optional interop test. Run only with an explicitly supplied, reviewed local checkout.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { AttendanceStream, TcpDevice } from 'zkteco-protocol-ts';

const revision = '7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd';
if (process.argv.length !== 3) throw new Error('Provide the simulator checkout. See docs/SIMULATORS.md');
const cwd = resolve(process.argv[2]);
const run = (file, args) => execFileSync(file, args, {
  cwd, encoding: 'utf8', windowsHide: true, timeout: 30000,
}).trim();
assert.equal(run('git', ['rev-parse', 'HEAD']), revision, 'Unexpected simulator revision');
assert.equal(run('git', ['status', '--porcelain', '--', 'src', 'package.json']), '', 'Modified simulator source');

async function loadEngine() {
  const temp = mkdtempSync(join(tmpdir(), 'zk-engine-'));
  try {
    writeFileSync(join(temp, 'package.json'), '{"type":"module"}');
    run(process.execPath, [
      resolve('node_modules/typescript/bin/tsc'), '--ignoreConfig', '--noCheck', '--target', 'es2022',
      '--module', 'nodenext', '--rootDir', 'src', '--outDir', temp, 'src/core/engine.ts',
    ]);
    return await import(pathToFileURL(join(temp, 'core', 'engine.js')).href);
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

const { ProtocolEngine } = await loadEngine();
const time = { year: 2024, month: 2, day: 29, hour: 10, minute: 20, second: 30 };
const now = () => new Date('2024-02-29T10:20:30Z');
const user = { uid: 42, userId: '000007', name: 'Demo' };
const record = { userSn: user.uid, deviceUserId: user.userId, verifyType: 2, state: 1, time: now() };
const host = '127.0.0.1';

async function setup(t, overrides = {}) {
  const bus = new EventEmitter();
  const unhandled = [];
  const engine = new ProtocolEngine({
    config: {
      checksumStrict: true, checksumVariant: 'classic', timeZone: 'UTC', readMode: 'direct',
      commKey: 0, ...overrides, tcpHost: host, tcpPort: 0,
    },
    device: { now }, bus,
    store: {
      getUsers: async () => [{ ...user, role: 0, password: '', card: 0 }],
      getAttendance: async () => [record],
    },
    logger: {
      info() {}, warn() {}, error: console.error,
      debug(message, details) {
        if (message.startsWith('unhandled command')) unhandled.push(details.cmd);
      },
    },
  });
  await engine.start();
  t.after(() => engine.stop());
  const endpoint = { host, port: engine.tcpPort, timeoutMs: 2000 };
  return { bus, engine, endpoint, unhandled, device: new TcpDevice({ ...endpoint, retryOnTimeout: false }) };
}

test('direct clock, users and history on one session', async t => {
  const { device } = await setup(t);
  try {
    assert.deepEqual(await device.getTime(), time);
    assert.deepEqual(await device.getUsers({ layout: 'user72' }), [user]);
    assert.deepEqual(await device.getAttendance({ layout: 'attendance40' }), [
      { uid: user.uid, userId: user.userId, verification: 2, punch: 1, time },
    ]);
  } finally {
    await device.close();
  }
});

test('challenge stops the handshake', async t => {
  const { device } = await setup(t, { commKey: 1 });
  await assert.rejects(device.getTime(), { code: 'auth-required' });
  await device.close();
});

test('a command rejection leaves the next session usable', async t => {
  const { device, engine } = await setup(t);
  engine.setFault({ errorOnCommand: 201 });
  await assert.rejects(device.getTime(), { code: 'device-rejected' });
  engine.setFault({ errorOnCommand: undefined });
  assert.deepEqual(await device.getTime(), time);
  await device.close();
});

test('unsupported nine-byte transfer offer fails explicitly', async t => {
  const { device } = await setup(t, { readMode: 'chunked' });
  await assert.rejects(device.getUsers({ layout: 'user72' }), { code: 'bad-transfer' });
  await device.close();
});

test('live event and subsequent acknowledgement behavior', { timeout: 5000 }, async t => {
  const { bus, endpoint, unhandled } = await setup(t);
  const stream = await AttendanceStream.open({ ...endpoint, layout: 'event32', signal: t.signal });
  try {
    bus.emit('punch', record);
    assert.deepEqual(await stream.next(), {
      done: false, value: { userId: user.userId, verification: 2, punch: 0, time },
    });
    await assert.rejects(stream.next(), { code: 'unexpected-event' });
    assert.deepEqual(unhandled, [2000]); // The simulator replied to our event ACK.
  } finally {
    await stream.close();
  }
});
