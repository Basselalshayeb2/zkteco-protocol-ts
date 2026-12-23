import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RecordFormatError, TcpDevice } from 'zkteco-protocol-ts';
import { decodeDeviceCapacity, readTcpFrame } from 'zkteco-protocol-ts/core';
import { loopback } from './fixtures/loopback.js';
import { peerPacket } from './fixtures/peer-packet.js';
import { wire } from './fixtures/session.js';

// Independently summed requests for session 0x1234.
const version = '5050827d080000004c047ee934120100';
const name = '5050827d140000000b004613341202007e4465766963654e616d6500';
const platform = '5050827d120000000b008262341203007e506c6174666f726d00';
const serial = '5050827d160000000b00b9a4341204007e53657269616c4e756d62657200';
const capacity = '5050827d08000000320094ed34120500';

// Sentinels include a deliberately inconsistent remaining count and a reserved word.
const counters = Buffer.from(
  '00000000000000000000000000000000' +
  '01000000000000000200000000000000' +
  '03000000000000000000000000000000' +
  '000000000000000064000000c8000000' +
  '000001006200000011000000fdff0000' +
  '04000000fffffffff4010000', 'hex');
const common = {
  users: { count: 1, capacity: 200, remaining: 17 },
  fingerprintTemplates: { count: 2, capacity: 100, remaining: 98 },
  attendanceRecords: { count: 3, capacity: 65536, remaining: 65533 },
};

test('capacity accepts only complete layouts, respects view bounds and preserves reported remaining counts', () => {
  const view = Buffer.concat([Buffer.of(42), counters, Buffer.of(0)]).subarray(1, 93);
  assert.deepEqual(decodeDeviceCapacity(view), { ...common, faces: { count: 4, capacity: 500 } });
  assert.deepEqual(decodeDeviceCapacity(view.subarray(0, 80)), common);
  for (const n of [0, 79, 81, 84, 88, 91, 93, 1024]) {
    assert.throws(() => decodeDeviceCapacity(new Uint8Array(n)), RecordFormatError);
  }
});

test('the info profile leaves smaller clock and event limits intact', () => {
  const packet = peerPacket(2000, 1, counters);
  assert.equal(readTcpFrame(packet, 'info').status, 'complete');
  for (const profile of ['control', 'event']) assert.equal(readTcpFrame(packet, profile).reason, 'bad-length');
});

async function setup(t, respond, options = {}) {
  const peer = await loopback(t, (socket, hex) => {
    if (hex === wire.connect) return socket.write(wire.ready, 'hex');
    const bytes = Buffer.from(hex, 'hex');
    const reply = bytes.readUInt16LE(14);
    if (bytes.readUInt16LE(8) === 1001) return socket.write(peerPacket(2000, reply));
    respond(socket, hex, reply);
  });
  const device = new TcpDevice({ host: peer.host, port: peer.port, ...options });
  t.after(() => device.close().catch(() => {}));
  return { peer, device };
}

test('firmware preserves label spacing, ignores unrelated replies and tolerates fragmentation', async t => {
  const label = 'Ver 3.2  2026-01-02';
  const { peer, device } = await setup(t, (socket, hex) => {
    if (hex === wire.time2) return socket.write(wire.ack2, 'hex');
    assert.equal(hex, version);
    const reply = peerPacket(2000, 1, Buffer.from(label + '\0\0'));
    socket.write(Buffer.concat([peerPacket(2000, 0), peerPacket(2000, 1, Buffer.alloc(0), 1), reply.subarray(0, 18)]));
    setImmediate(() => socket.write(reply.subarray(18)));
  });
  assert.equal(await device.getFirmwareVersion(), label);
  assert.equal((await device.getTime()).year, 2000);
  await device.close();
  assert.deepEqual(peer.requests, [wire.connect, version, wire.time2, wire.exit3]);
});

test('invalid text is rejected without disclosing the contents', async t => {
  const invalid = [Buffer.alloc(0), Buffer.of(0), Buffer.from('   \0'), Buffer.from('private'),
    Buffer.from('private\0extra'), Buffer.from('private\n\0'), Buffer.of(0xff, 0)];
  const { device } = await setup(t, (socket, _, id) => socket.write(peerPacket(2000, id, invalid[id - 1])));
  for (const _ of invalid) {
    await assert.rejects(device.getFirmwareVersion(), error => {
      assert.ok(error instanceof RecordFormatError);
      assert.doesNotMatch(error.stack, /private|extra/);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});

test('only the requested identity fields are sent and their echoed keys must match', async t => {
  const replies = ['Build=1', '~DeviceName=Lab=Δ', '~Platform=Demo', '~SerialNumber=000007'];
  const { peer, device } = await setup(t, (socket, _, id) =>
    socket.write(peerPacket(2000, id, id === 5 ? counters : Buffer.from(replies[id - 1] + '\0'))));
  assert.equal(await device.getFirmwareVersion(), 'Build=1');
  assert.equal(await device.getDeviceName(), 'Lab=Δ');
  assert.equal(await device.getPlatform(), 'Demo');
  assert.deepEqual(peer.requests, [wire.connect, version, name, platform]);
  assert.equal(await device.getSerialNumber(), '000007');
  assert.deepEqual(await device.getDeviceCapacity(), { ...common, faces: { count: 4, capacity: 500 } });
  assert.deepEqual(peer.requests, [wire.connect, version, name, platform, serial, capacity]);
  assert.equal(peer.connections, 1);
});

test('capacity refusal never triggers a disable, alternate command or retry', async t => {
  const { peer, device } = await setup(t, (socket, _, id) => socket.write(peerPacket(2001, id)));
  await assert.rejects(device.getDeviceCapacity(), { code: 'device-rejected', responseCode: 2001 });
  assert.deepEqual(peer.requests, [wire.connect, peerPacket(50, 1).toString('hex')]);
});

test('mismatched and empty option values never surface a serial number', async t => {
  const replies = ['~SerialNumber=private', '~Platform=', '~Platform=  ', 'other=private'];
  const { device } = await setup(t, (socket, _, id) =>
    socket.write(peerPacket(2000, id, Buffer.from(replies[id - 1] + '\0'))));
  for (const _ of replies) {
    await assert.rejects(device.getPlatform(), error => {
      assert.ok(error instanceof RecordFormatError);
      assert.doesNotMatch(error.stack, /private|SerialNumber/);
      return true;
    });
  }
});

test('an unsupported option is observable and the next call opens a fresh session', async t => {
  const { peer, device } = await setup(t, (socket, hex, id) => {
    socket.write(hex === version ? peerPacket(2000, id, Buffer.from('Lab\0')) : peerPacket(65535, id));
  });
  await assert.rejects(device.getPlatform(), { code: 'unexpected-code', responseCode: 65535 });
  assert.equal(await device.getFirmwareVersion(), 'Lab');
  assert.equal(peer.connections, 2);
});

test('abort interrupts a serial request without a retry or stale data', async t => {
  const controller = new AbortController();
  const { peer, device } = await setup(t, (socket, hex, id) => {
    if (hex === version) return socket.write(peerPacket(2000, id, Buffer.from('OK\0')));
    controller.abort();
  });
  const pending = device.getSerialNumber({ signal: controller.signal });
  await assert.rejects(device.getDeviceName(), { code: 'busy' });
  await assert.rejects(pending, { code: 'cancelled' });
  assert.equal(await device.getFirmwareVersion(), 'OK');
  assert.equal(peer.connections, 2);
});

test('info replies are bounded independently of control and bulk packets', async t => {
  const { device } = await setup(t, (socket, _, id) => {
    const data = Buffer.alloc(1023 + id, 65);
    data[data.length - 1] = 0;
    socket.write(peerPacket(2000, id, data));
  });
  assert.equal((await device.getFirmwareVersion()).length, 1023);
  await assert.rejects(device.getFirmwareVersion(), { code: 'bad-length' });
});

test('authentication challenge stops before any information request', async t => {
  const peer = await loopback(t, socket => socket.write(wire.unauth, 'hex'));
  const device = new TcpDevice({ host: peer.host, port: peer.port });
  await assert.rejects(device.getFirmwareVersion(), { code: 'auth-required' });
  await device.close();
  assert.deepEqual(peer.requests, [wire.connect]);
});

test('clock retry policy never replays a timed out information request', async t => {
  const { peer, device } = await setup(t, () => {}, { timeoutMs: 400 });
  await assert.rejects(device.getFirmwareVersion(), { code: 'timeout' });
  assert.deepEqual(peer.requests, [wire.connect, version]);
});
