import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';

const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run via npm run check:package');
const options = new Set(process.argv.slice(2));
for (const flag of options) {
  if (flag !== '--create-user' && flag !== '--rename-user' && flag !== '--voice') {
    throw new Error('Unsupported package check. Use --create-user, --rename-user or --voice.');
  }
}
const project = process.cwd();
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const temp = resolve(tmpdir());
const consumer = mkdtempSync(join(temp, 'zk-consumer-'));

function node(args, cwd = consumer) {
  return execFileSync(process.execPath, args, {
    cwd, encoding: 'utf8', timeout: 90000, windowsHide: true,
  });
}

try {
  const [archive] = JSON.parse(node([
    npm, 'pack', '--offline', '--json', '--ignore-scripts', '--pack-destination', consumer,
  ], project));
  assert.equal(archive.filename, basename(archive.filename));
  const expected = ['LICENSE', 'README.md', 'package.json', 'SECURITY.md', 'docs/API.md', 'examples/loopback.mjs'];
  for (const file of readdirSync('src', { recursive: true })) {
    if (!file.endsWith('.ts')) continue;
    const stem = file.slice(0, -3).split(sep).join('/');
    expected.push(`dist/${stem}.js`, `dist/${stem}.d.ts`);
  }
  assert.deepEqual(archive.files.map(f => f.path).sort(), expected.sort(), 'Unexpected archive contents');
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, 'MIT');
  assert.deepEqual(Object.keys(pkg.exports).sort(), ['.', './core']);
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);

  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  node([
    npm, 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--no-save',
    join(consumer, archive.filename),
  ]);
  const installed = join(consumer, 'node_modules', pkg.name);
  const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  assert.equal(manifest.name, lock.name);
  assert.equal(manifest.name, lock.packages[''].name);
  assert.equal(manifest.version, lock.packages[''].version);
  assert.equal(manifest.license, 'MIT');
  assert.equal(manifest.repository.url, pkg.repository.url);
  assert.deepEqual(manifest.keywords, pkg.keywords);
  assert.deepEqual(readFileSync(join(installed, 'LICENSE')), readFileSync('LICENSE'));
  const compiler = resolve('node_modules/typescript/bin/tsc');
  for (const entry of ['core', 'sdk']) {
    copyFileSync(`test/package/${entry}.ts`, join(consumer, entry + '.ts'));
    writeFileSync(join(consumer, 'tsconfig.json'), JSON.stringify({
      files: [entry + '.ts'],
      compilerOptions: {
        target: 'ES2022', module: 'NodeNext', strict: true, types: entry === 'core' ? [] : ['node'],
        // npm ci can install tarballs without caching the registry metadata.
        // Use the pinned development types instead of resolving them a second time.
        typeRoots: entry === 'core' ? [] : [resolve('node_modules/@types')],
        lib: ['ES2022'], outDir: 'out', rootDir: '.',
      },
    }));
    node([compiler, '-p', 'tsconfig.json']);
    if (entry === 'core') node(['out/core.js']);
  }
  const output = node([join('node_modules', pkg.name, 'examples', 'loopback.mjs')]);
  assert.match(output, /year: 2000, month: 3, day: 1, hour: 1, minute: 2, second: 3/);
  console.log(`Verified ${expected.length} packed files, both TypeScript consumers and the loopback example.`);
  // Exercise public entry points from the installed archive. Tests that import
  // internal modules stay in the source suite.
  const tests = ['test/events.test.js', 'test/watch-attendance.test.js', 'test/layout.test.js'];
  const fixtures = ['loopback', 'peer-packet', 'session'];
  if (options.has('--create-user')) tests.push('test/user-write.test.js', 'test/writes/create-user.test.js');
  if (options.has('--rename-user')) tests.push('test/rename-user.test.js', 'test/writes/rename-user.test.js');
  if (options.has('--voice')) tests.push('test/writes/voice.test.js');
  if (options.has('--create-user') || options.has('--rename-user')) {
    tests.push('test/user-preview.test.js');
    fixtures.push('records');
  }
  for (const file of [...tests, ...fixtures.map(name => `test/fixtures/${name}.js`)]) {
    const target = join(consumer, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
  }
  process.stdout.write(node(['--test', '--test-timeout=15000', ...tests]));
} finally {
  if (dirname(consumer) !== temp || !basename(consumer).startsWith('zk-consumer-')) {
    throw new Error('Unexpected temporary consumer directory');
  }
  rmSync(consumer, { recursive: true, force: true, maxRetries: 3 });
}
