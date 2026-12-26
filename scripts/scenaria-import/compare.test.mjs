import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const RELEASE = {
  'MIGRATIONS.sha256': 'a'.repeat(64), 'REVISION': 'x', 'PROVENANCE.json': '{}', 'package.json': '{"type":"module"}',
  'node_modules/zod/package.json': '{"name":"zod","version":"4.6.7"}', 'node_modules/zod/index.js': 'zod',
  'node_modules/a/package.json': '{"name":"a","version":"1.0.0"}', 'node_modules/a/node_modules/zod/package.json': '{"name":"zod","version":"3.0.0"}',
};
// Two chunks share the name `renderer`, as in the real build. One only imports the other.
const editor = (main, one, two) => ({
  'dist/harness/index.html': `<script src="/assets/main-${main}.js">`, [`dist/harness/assets/main-${main}.js`]: `import './renderer-${one}.js'; run();`,
  [`dist/harness/assets/renderer-${one}.js`]: `import './renderer-${two}.js';`, [`dist/harness/assets/renderer-${two}.js`]: 'draw();',
  'dist/harness/assets/icon-maskable.png': 'icon',
});
const OLD = {
  ...RELEASE, ...editor('AbCd_123', 'aaaaaaaa', 'bbbbbbbb'),
  'dist/node/apps/api/http.js': "import { a } from '../../libs/contracts/index.js';\n", 'dist/node/libs/contracts/index.js': 'export const a = 1;\n',
  'dist/node/apps/worker/server.js': "import './index.js';\n", 'dist/node/apps/worker/index.js': '\n', 'dist/node/apps/hosted/dev/server.js': 'serve();\n',
};
const NEW = {
  ...RELEASE, ...editor('zYxW-987', 'dddddddd', 'cccccccc'),
  'dist/node/apps/scenaria/api/http.js': "import { a } from '../../../libs/scenaria/contracts/index.js';\n",
  'dist/node/libs/scenaria/contracts/index.js': 'export const a = 1;\n',
  'dist/node/apps/scenaria/worker/server.js': "import './index.js';\n", 'dist/node/apps/scenaria/worker/index.js': '\n',
  'dist/node/apps/scenaria/hosted/dev/server.js': 'serve();\n',
  'dist/node/apps/worker/server.js': "import '../../apps/scenaria/worker/server.js';\n",
  'dist/node/apps/hosted/dev/server.js': "import '../../../apps/scenaria/hosted/dev/server.js';\n",
};
const without = (files, ...names) => Object.fromEntries(Object.entries(files).filter(([name]) => !names.includes(name)));
const run = (name, ...args) => spawnSync(process.execPath, [join(import.meta.dirname, name), ...args], { encoding: 'utf8' });

function setUp(t) {
  const work = mkdtempSync(join(tmpdir(), 'scenaria-compare-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const isNew = files => 'dist/node/apps/scenaria/api/http.js' in files;
  return (name, files, unit = ['adds', 'removes'], browser = ['opens', 'closes']) => {
    const folder = isNew(files) ? 'apps/scenaria/tests' : 'tests';
    const root = join(work, isNew(files) ? 'new-root' : 'old-root');
    // Vite copies this folder without adding hashes.
    const icons = join(root, isNew(files) ? 'apps/scenaria/studio' : 'apps/editor', 'public/assets');
    mkdirSync(icons, { recursive: true });
    writeFileSync(join(icons, 'icon-maskable.png'), 'icon');
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(work, 'releases', name, path)), { recursive: true });
      writeFileSync(join(work, 'releases', name, path), content);
    }
    writeFileSync(join(work, `${name}.unit`), JSON.stringify(unit.map(test => ({ file: join(root, folder, 'a.test.ts'), name: test, result: 'passed' }))));
    writeFileSync(join(work, `${name}.browser`), JSON.stringify({ errors: [], config: { rootDir: join(root, folder, 'browser') },
      suites: [{ title: 'a.spec.ts', file: 'a.spec.ts', specs: browser.map(title => ({ title, file: 'a.spec.ts', tests: [{ projectName: '', expectedStatus: 'passed' }] })) }] }));
    const out = join(work, name.endsWith('.md') ? name : `${name}.json`);
    const result = run('record.mjs', '--root', root, '--release', join(work, 'releases', name), '--unit', join(work, `${name}.unit`),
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
    'server: added: apps/api/extra.js': [{ ...NEW, 'dist/node/apps/scenaria/api/extra.js': '\n' }],
    'server: added: apps/api/.hidden.js': [{ ...NEW, 'dist/node/apps/scenaria/api/.hidden.js': '\n' }],
    // The old text, which leads nowhere from the new folder.
    'server: changed: apps/api/http.js ': [{ ...NEW, 'dist/node/apps/scenaria/api/http.js': OLD['dist/node/apps/api/http.js'] }],
    'unit: missing: tests/a.test.ts > removes': [NEW, ['adds']],
    'unit: changed: tests/a.test.ts > adds': [NEW, ['adds', 'adds', 'removes']],
    'browser: missing: tests/browser/a.spec.ts > closes': [NEW, undefined, ['opens']],
    'migrations: changed': [{ ...NEW, 'MIGRATIONS.sha256': 'b'.repeat(64) }],
    'editor: changed: index.html': [{ ...NEW, 'dist/harness/index.html': '<html >' }],
    'editor: changed: assets/main.js': [{ ...NEW, 'dist/harness/assets/main-zYxW-987.js': "import './renderer-cccccccc.js'; run();" }],
    'editor: added: extra.js': [{ ...NEW, 'dist/harness/extra.js': '\n' }],
    'editor: missing: assets/icon-maskable.png': [{ ...without(NEW, 'dist/harness/assets/icon-maskable.png'), 'dist/harness/assets/icon-renamed1.png': 'icon' }],
    'manifest: missing: type': [{ ...NEW, 'package.json': '{}' }],
    'other: added: dist/extra.js': [{ ...NEW, 'dist/extra.js': '\n' }],
    'other: added: node_modules/.stray': [{ ...NEW, 'node_modules/.stray': '\n' }],
    'packages: changed: zod': [{ ...NEW, 'node_modules/zod/package.json': '{"name":"zod","version":"4.6.8"}' }],
    'packages: changed: zod ': [{ ...NEW, 'node_modules/zod/index.js': 'other' }],
    'packages: missing: a/node_modules/zod': [{ ...without(NEW, 'node_modules/a/node_modules/zod/package.json'), 'node_modules/b/package.json': '{"name":"zod","version":"3.0.0"}' }],
    'entries: apps/worker/server.js is missing': [without(NEW, 'dist/node/apps/worker/server.js')],
    'entries: apps/api/http.js is not expected': [{ ...NEW, 'dist/node/apps/api/http.js': "import '../../apps/scenaria/api/http.js';\n" }],
    'entries: apps/worker/server.js does more': [{ ...NEW, 'dist/node/apps/worker/server.js': "import '../../apps/scenaria/worker/server.js';\nrun();\n" }],
  };
  const silent = [];
  Object.entries(cases).forEach(([expected, [files, unit, browser]], index) => {
    const result = run('compare.mjs', old, record(`case-${index}`, files, unit, browser));
    if (result.status !== 1 || !result.stdout.includes(expected.trim())) silent.push(`${expected}: exit ${result.status}, ${result.stdout}`);
  });
  assert.deepEqual(silent, []);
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

test('a record in a document compares like one in a JSON file', t => {
  const record = setUp(t);
  const old = record('old.md', OLD);
  assert.match(readFileSync(old, 'utf8'), /^# .*\n[^]*```json\n/);
  assert.equal(run('compare.mjs', old, record('new', NEW)).status, 0);
});

test('a reason for one change in a file covers no other change in it', t => {
  const record = setUp(t);
  const old = record('old', { ...OLD, 'package.json': '{"scripts":{"build":"one","test":"t"}}' });
  const path = 'dist/node/apps/scenaria/api/http.js';
  const changed = (name, line, build) => record(name, { ...NEW, [path]: `${NEW[path]}${line}`, 'package.json': JSON.stringify({ scripts: { build, test: 't' } }) });
  const known = changed('known', '//\n', 'two');
  const lines = run('compare.mjs', old, known).stdout.split('\n').slice(0, 2);
  assert.match(lines[0], /^server: changed: apps\/api\/http\.js \([0-9a-f]{16} to [0-9a-f]{16}\)$/);
  assert.equal(lines[1], 'manifest: changed: scripts.build ("one" to "two")');
  const reasons = join(dirname(old), 'reasons.json');
  writeFileSync(reasons, JSON.stringify(Object.fromEntries(lines.map(line => [line, 'known']))));
  assert.equal(run('compare.mjs', old, known, reasons).status, 0);
  assert.equal(run('compare.mjs', old, changed('more', '//\nrun();\n', 'two'), reasons).status, 1);
  assert.equal(run('compare.mjs', old, changed('other', '//\n', 'three'), reasons).status, 1);
});

test('the editor can be compared with another build of the old commit', t => {
  const record = setUp(t);
  const old = record('old', OLD);
  const patched = record('patched', { ...OLD, 'dist/harness/assets/renderer-bbbbbbbb.js': 'drawBetter();' });
  const next = record('new', { ...NEW, 'dist/harness/assets/renderer-cccccccc.js': 'drawBetter();' });
  const reasons = join(dirname(old), 'reasons.json');
  writeFileSync(reasons, '{}');
  assert.equal(run('compare.mjs', old, next, reasons).status, 1);
  assert.equal(run('compare.mjs', old, next, reasons, patched).status, 0);
});
