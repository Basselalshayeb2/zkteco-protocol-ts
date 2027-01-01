import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { loopback } from '../fixtures/loopback.js';
import { user72, attendance40 } from '../fixtures/records.js';
import { peerPacket } from '../fixtures/peer-packet.js';
import { wire } from '../fixtures/session.js';

async function run(t, args, { host = '127.0.0.1', port, challenge, badClose, quiet, invalidDate } = {}) {
  const commands = [];
  const peer = await loopback(t, (socket, hex) => {
    const frame = Buffer.from(hex, 'hex');
    const code = frame.readUInt16LE(8);
    const id = frame.readUInt16LE(14);
    commands.push(code);
    const reply = (bytes, response = 2000) => socket.write(peerPacket(response, id, bytes));
    if (code === 1000) return socket.write(challenge ? wire.unauth : wire.ready, 'hex');
    if (code === 1001) return reply(undefined, badClose ? 2001 : 2000);
    if (code === 1100 || code === 11) return reply(Buffer.from('PrivateLabel\0'));
    if (code === 50) {
      const capacity = Buffer.alloc(80);
      capacity.writeUInt32LE(1, 16);
      capacity.writeUInt32LE(98765, 60);
      capacity.writeUInt32LE(98764, 72);
      return reply(capacity);
    }
    if (code === 1503) return reply(frame[17] === 9 ? user72() : attendance40(), 1501);
    if (hex === wire.register) {
      const data = Buffer.alloc(32);
      data.write('000007');
      data.set([2, 1, 24, 2, invalidDate ? 30 : 29, 10, 20, 30], 24);
      reply();
      if (!quiet) socket.write(peerPacket(500, 0, data, 1));
      return;
    }
    if (hex === wire.unregister) return reply();
    assert.equal(hex, wire.eventAck);
  });
  const result = await new Promise((resolve, reject) => {
    execFile(process.execPath, ['scripts/diagnose.mjs', ...args], {
      env: { ...process.env, ZK_TEST_HOST: host, ZK_TEST_PORT: port ?? String(peer.port) },
      windowsHide: true, timeout: 15000,
    }, (error, stdout, stderr) => {
      if (error && ![1, 2].includes(error.code)) return reject(error);
      resolve({ code: error?.code ?? 0, stdout, stderr });
    });
  });
  assert.doesNotMatch(result.stdout + result.stderr, /127\.0\.0\.1|PrivateLabel|98765|000007|Demo|5050827d|Error:|at file:/);
  const report = result.stdout && JSON.parse(result.stdout);
  if (report) {
    assert.equal(report.transport, 'tcp');
    assert.equal(report.operation, args[1]);
    assert.match(report.sdk, /^\d+\.\d+\.\d+/);
    assert.match(report.revision, /^(?:[a-f0-9]{12}(?:-modified)?|unknown)$/);
    assert.equal(report.node, process.version);
    assert.equal(report.timeoutMs, 5000);
    assert.equal(result.stderr, '');
  }
  return { code: result.code, report, commands, peer };
}

const read = name => ['--approved-read', name];
const live = mode => ['--approved-live', 'event32', mode];

test('no discovery, serial read, implicit approval, endpoint arguments, or write mode', async t => {
  for (const [args, options] of [[[]], [read('serial')], [read('createUser')], [read('event32')],
    [live('auto')], [[...read('users'), 'another']], [read('users'), { host: 'localhost' }],
    [read('users'), { port: '0' }]]) {
    const { code, peer, report } = await run(t, args, options);
    assert.equal(code, 2);
    assert.equal(peer.connections, 0);
    assert.equal(report, '');
  }
});

test('one approved layout inspection returns a candidate without rows or counters', async t => {
  const { report, commands, code } = await run(t, read('users'));
  assert.equal(code, 0);
  assert.equal(report.result, 'candidate');
  assert.equal(report.layout, 'user72');
  assert.deepEqual(commands, [1000, 50, 1503, 50, 1001]);
  const empty = await run(t, read('attendance'));
  assert.equal(empty.code, 1);
  assert.equal(empty.report.result, 'empty');
  assert.deepEqual(empty.commands, [1000, 50, 1001]);
});

test('device labels and explicit reads omit private values and report shutdown separately', async t => {
  for (const [operation, command] of [['firmware', 1100], ['model', 11], ['platform', 11],
    ['capacity', 50], ['user72', 1503], ['attendance40', 1503]]) {
    const { report, code, commands } = await run(t, read(operation), { badClose: true });
    assert.equal(code, 1);
    assert.equal(report.result, 'decoded');
    assert.equal(report.close, 'device-rejected');
    assert.deepEqual(commands, [1000, command, 1001]);
  }
});

test('authentication challenge stops with redacted guidance and no retry', async t => {
  const { report, commands, code } = await run(t, read('users'), { challenge: true });
  assert.equal(code, 1);
  assert.equal(report.result, 'auth-required');
  assert.match(report.guidance, /credentials/);
  assert.deepEqual(commands, [1000]);
});

test('one live observation honors the explicit acknowledgement mode and closes', async t => {
  for (const mode of ['send', 'omit']) {
    const { report, commands, code } = await run(t, live(mode));
    assert.equal(code, 0);
    assert.equal(report.result, 'event-received');
    assert.equal(report.eventAck, mode);
    assert.deepEqual(commands, [1000, 500, ...(mode === 'send' ? [2000] : []), 500, 1001]);
  }
});

test('live calendar errors stay separate from a quiet subscription', async t => {
  const invalid = await run(t, live('send'), { invalidDate: true });
  assert.equal(invalid.code, 1);
  assert.equal(invalid.report.result, 'invalid-device-time');
  assert.deepEqual(invalid.commands, [1000, 500]);
  const quiet = await run(t, live('omit'), { quiet: true });
  assert.equal(quiet.code, 1);
  assert.equal(quiet.report.result, 'no-event');
  assert.equal(quiet.report.close, 'returned');
  assert.deepEqual(quiet.commands, [1000, 500, 500, 1001]);
});
