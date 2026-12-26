import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const editor = hash => ({ 'dist/harness/index.html': `<script src="/assets/main-${hash}.js">`, [`dist/harness/assets/main-${hash}.js`]: 'run();' });
const OLD = {
  'MIGRATIONS.sha256': 'a'.repeat(64), ...editor('AbCd_123'),
  'dist/node/apps/api/http.js': "import { a } from '../../libs/contracts/index.js';\n", 'dist/node/libs/contracts/index.js': 'export const a = 1;\n',
  'dist/node/apps/worker/server.js': "import './index.js';\n", 'dist/node/apps/worker/index.js': '\n',
  'node_modules/zod/package.json': '{"name":"zod","version":"4.6.7"}',
};
const NEW = {
  'MIGRATIONS.sha256': 'a'.repeat(64), ...editor('zYxW-987'),
  'dist/node/apps/scenaria/api/http.js': "import { a } from '../../../libs/scenaria/contracts/index.js';\n",
  'dist/node/libs/scenaria/contracts/index.js': 'export const a = 1;\n',
  'dist/node/apps/scenaria/worker/server.js': "import './index.js';\n", 'dist/node/apps/scenaria/worker/index.js': '\n',
  'dist/node/apps/worker/server.js': "import '../../apps/scenaria/worker/server.js';\n",
  'node_modules/zod/package.json': '{"name":"zod","version":"4.6.7"}',
};
const run = (name, ...args) => spawnSync(process.execPath, [join(import.meta.dirname, name), ...args], { encoding: 'utf8' });

function setUp(t) {
  const work = mkdtempSync(join(tmpdir(), 'scenaria-compare-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const isNew = files => 'dist/node/apps/scenaria/api/http.js' in files;
  return (name, files, unit = ['adds', 'removes']) => {
    const folder = isNew(files) ? 'apps/scenaria/tests' : 'tests';
    const root = join(work, 'root');
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(work, name, path)), { recursive: true });
      writeFileSync(join(work, name, path), content);
    }
    writeFileSync(join(work, `${name}.unit`), JSON.stringify(unit.map(test => ({ file: join(root, folder, 'a.test.ts'), name: test, result: 'passed' }))));
    writeFileSync(join(work, `${name}.browser`), JSON.stringify({ errors: [], config: { rootDir: join(root, folder, 'browser') },
      suites: [{ title: 'a.spec.ts', file: 'a.spec.ts', specs: [{ title: 'opens', file: 'a.spec.ts', tests: [{ projectName: '', expectedStatus: 'passed' }] }] }] }));
    const out = join(work, `${name}.json`);
    const result = run('record.mjs', '--root', root, '--release', join(work, name), '--unit', join(work, `${name}.unit`),
      '--browser', join(work, `${name}.browser`), '--commit', name, '--out', out);
    assert.equal(result.status, 0, result.stderr);
    return out;
  };
}

test('two builds of one commit, and the same build in the new layout, are the same', t => {
  const record = setUp(t);
  const old = record('old', OLD);
  for (const other of [record('again', OLD), record('new', NEW)]) {
    const result = run('compare.mjs', old, other);
    assert.equal(result.status, 0, result.stdout);
    assert.match(result.stdout, /^0 unexplained, 0 explained/);
  }
});

test('each kind of difference fails', t => {
  const record = setUp(t);
  const old = record('old', OLD);
  const cases = {
    'server: changed: apps/api/http.js': [{ ...NEW, 'dist/node/apps/scenaria/api/http.js': `${NEW['dist/node/apps/scenaria/api/http.js']}//\n` }],
    'unit: missing: tests/a.test.ts > removes': [NEW, ['adds']],
    'unit: changed: tests/a.test.ts > adds': [NEW, ['adds', 'adds', 'removes']],
    'migrations: changed': [{ ...NEW, 'MIGRATIONS.sha256': 'b'.repeat(64) }],
    'editor: changed: index.html': [{ ...NEW, 'dist/harness/index.html': '<html >' }],
    'editor: changed: assets/main.js': [{ ...NEW, 'dist/harness/assets/main-zYxW-987.js': 'walk();' }],
    'packages: missing: zod@4.6.7': [{ ...NEW, 'node_modules/zod/package.json': '{"name":"zod","version":"4.6.8"}' }],
    'entries: apps/worker/server.js does more': [{ ...NEW, 'dist/node/apps/worker/server.js': "import '../../apps/scenaria/worker/server.js';\nrun();\n" }],
  };
  Object.entries(cases).forEach(([expected, [files, unit]], index) => {
    const result = run('compare.mjs', old, record(`case-${index}`, files, unit));
    assert.equal(result.status, 1, expected);
    assert.ok(result.stdout.includes(expected), `${expected} is not in:\n${result.stdout}`);
  });
});

test('a difference passes with a reason, a stale reason fails, and no reason covers a migration', t => {
  const record = setUp(t);
  const old = record('old', OLD);
  const reasons = join(dirname(old), 'reasons.json');
  writeFileSync(reasons, JSON.stringify({ 'unit: added: tests/a.test.ts > new': 'a hand edit' }));
  assert.equal(run('compare.mjs', old, record('more', NEW, ['adds', 'removes', 'new']), reasons).status, 0);
  assert.match(run('compare.mjs', old, old, reasons).stdout, /no longer a difference/);
  const migrated = record('migrated', { ...NEW, 'MIGRATIONS.sha256': 'b'.repeat(64) }, ['adds', 'removes', 'new']);
  assert.equal(run('compare.mjs', old, migrated, reasons).status, 1);
});
