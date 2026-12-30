import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { loopback } from '../fixtures/loopback.js';
import { wire } from '../fixtures/session.js';

const before = '2000-02-29 23:59:59';
const after = '2000-03-01 01:02:03';

async function run(t, { inputs = [before, after], setup = wire.ready, reply = wire.ack, exit = wire.bye,
  flags = ['--approved-clock-read'], host = '127.0.0.1' } = {}) {
  const peer = await loopback(t, (socket, hex) => {
    const response = new Map([[wire.connect, setup], [wire.time, reply], [wire.exit, exit]]).get(hex);
    if (response === 'silent') return;
    if (!response) return socket.destroy();
    socket.write(response, 'hex');
  });
  const result = await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, ['scripts/clock-check.mjs', ...flags], {
      env: { ...process.env, ZK_TEST_HOST: host, ZK_TEST_PORT: String(peer.port) },
      windowsHide: true, timeout: 10000,
    }, (error, stdout, stderr) => {
      if (error && ![1, 2].includes(error.code)) return reject(error);
      resolve({ code: error?.code ?? 0, stdout, stderr });
    });
    child.stdin.end(inputs.join('\n') + '\n');
  });
  assert.doesNotMatch(result.stdout + result.stderr, /127\.0\.0\.1|2000-0|01:02:03|5050827d|Error:|at file:/);
  return { code: result.code, report: result.stdout ? JSON.parse(result.stdout) : undefined, peer };
}

test('the clock helper requires explicit approval, a literal IP and valid display input before connecting', async t => {
  for (const options of [{ flags: [] }, { host: 'invalid' }, { inputs: ['2000-02-30 01:01'] }, { inputs: [] }]) {
    const { code, report, peer } = await run(t, options);
    assert.equal(code, 2);
    assert.equal(report, undefined);
    assert.equal(peer.connections, 0);
  }
});

test('one approved local read compares inclusive display intervals across a leap day', async t => {
  const { code, report, peer } = await run(t);
  assert.equal(code, 0);
  assert.equal(report.precision, 'second');
  assert.equal(report.read, 'ok');
  assert.equal(report.close, 'returned');
  assert.equal(report.comparison, 'inside');
  assert.ok(report.elapsedMs >= 0);
  assert.equal(peer.connections, 1);
  assert.deepEqual(peer.requests, [wire.connect, wire.time, wire.exit]);
});

test('compare only the displayed precision and keep missing or reversed intervals inconclusive', async t => {
  for (const [inputs, comparison] of [
    [[after.slice(0, 16), after.slice(0, 16)], 'inside'],
    [[before, '2000-03-01 01:02:02'], 'outside'],
    [[after, before], 'inconclusive'],
    [[before, after.slice(0, 16)], 'inconclusive'],
    [[before], 'inconclusive'],
  ]) {
    const { code, report, peer } = await run(t, { inputs });
    assert.equal(code, comparison === 'inside' ? 0 : 1);
    assert.equal(report.comparison, comparison);
    assert.equal(peer.connections, 1);
  }
});

test('challenge stops before GET_TIME and no second connection is made', async t => {
  const { code, report, peer } = await run(t, { setup: wire.unauth });
  assert.equal(code, 1);
  assert.equal(report.read, 'auth-required');
  assert.equal(report.comparison, 'unavailable');
  assert.deepEqual(peer.requests, [wire.connect]);
});

test('a silent clock exhausts the full budget without a second request or retry', async t => {
  const { code, report, peer } = await run(t, { reply: 'silent' });
  assert.equal(code, 1);
  assert.equal(report.read, 'timeout');
  assert.equal(report.comparison, 'unavailable');
  assert.equal(peer.connections, 1);
  assert.deepEqual(peer.requests, [wire.connect, wire.time]);
});

test('invalid calendar fields and failed cleanup are independent observations', async t => {
  const { code, report, peer } = await run(t, { reply: wire.feb30, exit: null });
  assert.equal(code, 1);
  assert.equal(report.read, 'invalid-device-time');
  assert.equal(report.close, 'disconnected');
  assert.deepEqual(peer.requests, [wire.connect, wire.time, wire.exit]);
});

test('a successful clock comparison cannot hide an EXIT failure', async t => {
  const { code, report } = await run(t, { exit: null });
  assert.equal(code, 1);
  assert.equal(report.comparison, 'inside');
  assert.equal(report.read, 'ok');
  assert.equal(report.close, 'disconnected');
});
