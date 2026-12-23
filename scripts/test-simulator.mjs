// Optional interop test. Run only with an explicitly supplied, reviewed local checkout.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { AttendanceStream, AttendanceWatch, TcpDevice } from 'zkteco-protocol-ts';
import { decodeAttendance, decodeUsers } from 'zkteco-protocol-ts/core';
import { Attempt } from '../dist/session/attempt.js';
import { connectAttempt, exitAttempt } from '../dist/session/control.js';
import { TcpChannel } from '../dist/session/tcp-channel.js';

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
    const { ProtocolEngine } = await import(pathToFileURL(join(temp, 'core', 'engine.js')).href);
    const records = await import(pathToFileURL(join(temp, 'protocol', 'records.js')).href);
    return { ProtocolEngine, records };
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

const { ProtocolEngine, records } = await loadEngine();
const time = { year: 2024, month: 2, day: 29, hour: 10, minute: 20, second: 30 };
const now = () => new Date('2024-02-29T10:20:30Z');
const user = { uid: 42, userId: '000007', name: 'Demo' };
const record = { userSn: user.uid, deviceUserId: user.userId, verifyType: 2, state: 1, time: now() };
const host = '127.0.0.1';

async function setup(t, overrides = {}, rows = {}) {
  const bus = new EventEmitter();
  const unhandled = [];
  const config = {
    checksumStrict: true, checksumVariant: 'classic', timeZone: 'UTC', readMode: 'direct',
    commKey: 0, ...overrides, tcpHost: host, tcpPort: 0,
  };
  const engine = new ProtocolEngine({
    config,
    device: { now, getIdentity: () => ({ name: 'Lab', platform: 'Sample', serial: '000042' }) }, bus,
    store: {
      getUsers: async () => [{ ...user, role: 0, password: '', card: 0 }],
      getAttendance: async () => [record],
      ...rows,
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
  config.tcpPort = endpoint.port; // Reuse the ephemeral loopback port if this test restarts the peer.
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

test('the pinned peer rejects the pyzk-style AUTH response even with the same synthetic key', async t => {
  const commKey = 12345;
  const { endpoint } = await setup(t, { commKey });
  const device = new TcpDevice({ ...endpoint, commKey });
  try {
    await assert.rejects(device.getTime(), { code: 'auth-rejected', responseCode: 2001 });
  } finally {
    await device.close();
  }
});

test('firmware, bare option values and clock share one connected client', async t => {
  const { device } = await setup(t);
  try {
    assert.equal(await device.getFirmwareVersion(), 'BITS-VIRTUAL-K14 8.0.4.1-2026');
    assert.equal(await device.getDeviceName(), 'Lab');
    assert.equal(await device.getPlatform(), 'Sample');
    assert.equal(await device.getSerialNumber(), '000042');
    assert.deepEqual(await device.getTime(), time);
  } finally {
    await device.close();
  }
});

test('80-byte capacity response reports independently configured limits and counts', async t => {
  const { device } = await setup(t, { userCapacity: 100, templateCapacity: 300, logCapacity: 15000 }, {
    counts: async () => ({ users: 12, templates: 23, attendance: 456 }),
  });
  try {
    assert.deepEqual(await device.getDeviceCapacity(), {
      users: { count: 12, capacity: 100, remaining: 88 },
      fingerprintTemplates: { count: 23, capacity: 300, remaining: 277 },
      attendanceRecords: { count: 456, capacity: 15000, remaining: 14544 },
    });
  } finally {
    await device.close();
  }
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
  await assert.rejects(device.getAttendance({ layout: 'attendance40' }), { code: 'bad-transfer' });
  await device.close();
});

// Research only. Inspect the pinned peer below the SDK's offer check. Both fixed
// datasets occupy 65,524 bytes. Never use a peer-supplied size for allocation.
const idFor = i => String(i + 1).padStart(6, '0');
const largeStore = {
  getUsers: async () => Array.from({ length: 910 }, (_, i) =>
    ({ ...user, uid: i + 1, userId: idFor(i), role: 0, password: '', card: 0 })),
  getAttendance: async () => Array.from({ length: 1638 }, (_, i) =>
    ({ ...record, userSn: i + 1, deviceUserId: idFor(i) })),
};

async function probeTransfer(t, inspect) {
  const { endpoint } = await setup(t, { readMode: 'chunked' }, largeStore);
  const channel = new TcpChannel(endpoint.host, endpoint.port);
  const deadline = performance.now() + 10000;
  try {
    const { sessionId } = await channel.exchange(connectAttempt(deadline));
    let reply = 0;
    async function request(code, payload, expectedCode = 2000) {
      const { packet } = await channel.exchange(new Attempt(code, sessionId, ++reply, deadline,
        packet => ({ status: 'complete', packet }), payload, 'bulk', [1501]));
      assert.equal(packet.code, expectedCode);
      return Buffer.from(packet.data);
    }
    await inspect(request);
    if (!channel.destroyed) await channel.exchange(exitAttempt(sessionId, ++reply, deadline));
  } finally {
    await channel.destroy();
  }
}

function range(offset, size) {
  const bytes = Buffer.alloc(8);
  bytes.writeUInt32LE(offset);
  bytes.writeUInt32LE(size, 4);
  return bytes;
}

const userQuery = Buffer.from('0109000500000000000000', 'hex');
const attendanceQuery = Buffer.from('010d000000000000000000', 'hex');

test('probe: requesting 65,472 bytes leaves no room for the eight-byte prefix', async t => {
  await probeTransfer(t, async request => {
    assert.equal((await request(1503, userQuery)).toString('hex'), '00f4ff000000000000');
    await assert.rejects(request(1504, range(0, 65472), 1501), { code: 'bad-length' });
  });
});

test('probe: early FREE_DATA is acknowledged but only the last range clears the read buffer', async t => {
  await probeTransfer(t, async request => {
    await request(1503, userQuery);
    assert.equal((await request(1502)).length, 0);
    const tail = await request(1504, range(65464, 60), 1501);
    assert.equal(tail.length, 68);
    assert.equal(tail.readUInt32LE(0), 60);
    await assert.rejects(request(1504, range(0, 4), 1501), { code: 'device-rejected' });
  });
});

test('probe: two prefixed ranges reconstruct users and history on one connection', async t => {
  await probeTransfer(t, async request => {
    for (const query of [userQuery, attendanceQuery]) {
      assert.equal((await request(1503, query)).toString('hex'), '00f4ff000000000000');
      const slices = [];
      for (const [offset, size] of [[0, 65464], [65464, 60]]) {
        const data = await request(1504, range(offset, size), 1501);
        assert.equal(data.length, size + 8);
        assert.equal(data.readUInt32LE(0), size);
        assert.equal(data.readUInt32LE(4), 0);
        slices.push(data.subarray(8));
      }
      assert.equal((await request(1502)).length, 0);
      const bytes = Buffer.concat(slices);
      assert.equal(bytes.readUInt32LE(0), 65520);
      const users = query === userQuery;
      const rows = users ? decodeUsers(bytes, 'user72') : decodeAttendance(bytes, 'attendance40');
      assert.equal(rows.length, users ? 910 : 1638);
      for (const [i, row] of rows.entries()) {
        assert.equal(row.uid, i + 1);
        assert.equal(row.userId, idFor(i));
        if (users) assert.equal(Buffer.from(row.nameBytes).toString(), user.name);
        else assert.deepEqual(row, { uid: i + 1, userId: idFor(i), verification: 2, punch: 1, time });
      }
    }
  });
});

test('history stores state but live byte 25 follows the high byte of verification', { timeout: 5000 }, async t => {
  // Hold ID and time fixed. 0x0102 is a synthetic bit pattern, not a known verification method.
  const inputs = [
    { ...record, verifyType: 2, state: 0 },
    { ...record, verifyType: 2, state: 1 },
    { ...record, verifyType: 1, state: 1 },
    { ...record, verifyType: 0x0102, state: 5 },
  ];
  const payloads = inputs.map(row => records.encodeEventRecord(row, now(), 'UTC'));
  assert.deepEqual(payloads[0], payloads[1]);
  assert.deepEqual(payloads.map(bytes => bytes.toString('hex', 24, 26)), ['0200', '0200', '0100', '0201']);

  const { device, bus, endpoint } = await setup(t, {}, { getAttendance: async () => inputs });
  try {
    const history = await device.getAttendance({ layout: 'attendance40' });
    assert.deepEqual(history.map(row => [row.verification, row.punch]), [[2, 0], [2, 1], [1, 1], [2, 5]]);
  } finally {
    await device.close();
  }

  const stream = await AttendanceStream.open({
    ...endpoint, layout: 'event32', eventAck: 'omit', signal: t.signal,
  });
  try {
    const live = [];
    for (const row of inputs) {
      bus.emit('punch', row);
      const { value } = await stream.next();
      live.push([value.verification, value.punch]);
    }
    assert.deepEqual(live, [[2, 0], [2, 0], [1, 0], [2, 1]]);
  } finally {
    await stream.close();
  }
});

test('default live ACK is rejected by this peer', { timeout: 5000 }, async t => {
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

test('omitting event ACKs sustains this peer through orderly shutdown', { timeout: 10000 }, async t => {
  const { bus, endpoint, unhandled } = await setup(t);
  const stream = await AttendanceStream.open({
    ...endpoint, layout: 'event32', eventAck: 'omit', signal: t.signal,
  });
  try {
    for (let i = 1; i <= 100; i++) {
      const userId = String(i).padStart(6, '0');
      bus.emit('punch', { ...record, deviceUserId: userId });
      assert.deepEqual(await stream.next(), {
        done: false, value: { userId, verification: 2, punch: 0, time },
      });
    }
  } finally {
    await stream.close();
  }
  assert.deepEqual(unhandled, []);
});

test('a restart and dropped registration produce separate gaps before delivery resumes', { timeout: 10000 }, async t => {
  const { bus, endpoint, engine, unhandled } = await setup(t);
  const watch = new AttendanceWatch({
    ...endpoint, layout: 'event32', eventAck: 'omit', signal: t.signal, initialDelayMs: 5, maxRetries: 2,
  });
  const next = async () => (await watch.next()).value;
  try {
    assert.deepEqual(await next(), { type: 'connected', attempt: 1 });
    bus.emit('punch', record);
    const first = await next();
    assert.equal(first.type, 'attendance');
    await engine.stop();
    assert.deepEqual(await next(), { type: 'gap', code: 'disconnected', attempt: 1, retryInMs: 5 });
    bus.emit('punch', { ...record, deviceUserId: '000009' });
    engine.setFault({ dropOnCommand: 500 });
    await engine.start();
    assert.deepEqual(await next(), { type: 'gap', code: 'disconnected', attempt: 2, retryInMs: 10 });
    engine.clearFaults();
    assert.deepEqual(await next(), { type: 'connected', attempt: 3 });
    bus.emit('punch', record);
    assert.deepEqual(await next(), first);
  } finally {
    await watch.close();
  }
  assert.deepEqual(unhandled, []);
});
