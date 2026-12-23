// Optional interop test. Run only with an explicitly supplied, reviewed local checkout.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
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

export async function setup(t, overrides = {}, rows = {}) {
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
  return { bus, engine, endpoint, unhandled };
}
export { time, now, user, record, records };
