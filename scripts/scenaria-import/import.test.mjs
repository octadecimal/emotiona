import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { rewrite, toNew, toOld } from './map.mjs';

function repository(t, files) {
  const cwd = mkdtempSync(join(tmpdir(), 'scenaria-import-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const commit = (changes, subject) => {
    for (const [path, content] of Object.entries(changes)) {
      if (content === null) { rmSync(join(cwd, path)); continue; }
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), content);
    }
    git('add', '-A');
    git('commit', '--quiet', '-m', subject);
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test@invalid');
  git('config', 'core.autocrlf', 'false');
  return { cwd, git, commit, first: commit(files, 'feat: start') };
}
const scenaria = {
  'package.json': '{}\n', 'package-lock.json': '{}\n', '.gitignore': 'dist/\n', 'docs/plans.md': '# Plans\n',
  'apps/api/http.ts': "import { a } from '../../libs/contracts/index.ts';\n", 'libs/contracts/index.ts': 'export const a = 1;\n',
  'tests/icon.png': Buffer.from([0, 255, 13, 10]), 'docs/plans/tours.md': '[index](../plans.md) `apps/editor/**`\n', 'apps/editor/main.tsx': 'export {};\n',
};
function setUp(t) {
  const source = repository(t, scenaria);
  const target = repository(t, { 'README.md': 'x\n', 'docs/plans.md': '# Plans\n' });
  const run = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, 'import.mjs'), '--source', source.cwd, '--onto', 'main', ...args], { cwd: target.cwd, encoding: 'utf8' });
  return { source, target, run };
}

test('two runs give the same commit, with mapped files and the source commit in the message', t => {
  const { source, target, run } = setUp(t);
  for (const out of ['one', 'two']) assert.equal(run('--commit', source.first, '--out', out).status, 0);
  assert.equal(target.git('rev-parse', 'one'), target.git('rev-parse', 'two'));
  assert.equal(target.git('show', 'one:apps/scenaria/api/http.ts'), "import { a } from '../../../libs/scenaria/contracts/index.ts';");
  assert.equal(target.git('show', 'one:docs/plans/tours.md'), '[index](../plans.md) `apps/scenaria/studio/**`');
  assert.equal(target.git('rev-parse', 'one:apps/scenaria/tests/icon.png'), source.git('rev-parse', 'HEAD:tests/icon.png'));
  assert.match(target.git('show', '-s', '--format=%B', 'one'), new RegExp(source.first));
  assert.equal(target.git('ls-tree', '-r', '--name-only', 'one').includes('package-lock.json'), false);
});

test('a file without a rule stops the import', t => {
  const { source, run } = setUp(t);
  const commit = source.commit({ 'packages/new/index.ts': '\n' }, 'feat: elsewhere');
  const result = run('--commit', commit, '--out', 'one');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /No rule for:\s+packages\/new\/index\.ts/);
});

test('a changed file that is merged by hand stops a branch until it is confirmed', t => {
  const { source, target, run } = setUp(t);
  const branch = source.commit({ 'package-lock.json': '{"a":1}\n', 'apps/editor/main.tsx': null, 'tests/a.test.ts': '\n' }, 'feat: branch');
  const args = ['--commit', source.first, '--branch', branch, '--out', 'one'];
  const stopped = run(...args);
  assert.notEqual(stopped.status, 0);
  assert.match(stopped.stderr, /merged by hand[^]*package-lock\.json/);
  assert.equal(run(...args, '--confirm', 'package-lock.json').status, 0);
  assert.equal(target.git('diff', '--no-renames', '--name-status', 'one~', 'one'), 'D\tapps/scenaria/studio/main.tsx\nA\tapps/scenaria/tests/a.test.ts');
  const later = run('--commit', branch, '--since', source.first, '--out', 'two');
  assert.match(later.stderr, /merged by hand[^]*package-lock\.json/);
  assert.match(run('--commit', source.first, '--branch', branch, '--out', 'three', '--confirm', 'package-lock.json', '--confirm', '.gitignore').stderr, /Nothing to confirm in \.gitignore/);
});

test('a branch without the main commit stops the import', t => {
  const { source, run } = setUp(t);
  source.git('switch', '--quiet', '-c', 'side');
  const side = source.commit({ 'tests/a.test.ts': '\n' }, 'feat: side');
  source.git('switch', '--quiet', 'main');
  const main = source.commit({ 'tests/b.test.ts': '\n' }, 'feat: main');
  assert.match(run('--commit', main, '--branch', side, '--out', 'one').stderr, /into the branch first/);
});

test('each mapped path leads back to its old path', () => {
  for (const path of ['apps/editor/main.tsx', 'apps/hosted/dev/server.ts', 'libs/provider/tests/layers.test.ts', 'libs/provider/tests/reel-area.test.ts', 'libs/provider/tests/smoke.test.ts',
    'tests/browser/a.spec.ts', 'tools/a.mjs', 'docs/design/README.md', 'package.json']) assert.equal(toOld(toNew(path)), path);
});

test('the live services keep the paths of the entry files, and other mentions move', () => {
  const at = { files: new Set(), folders: new Set() };
  const line = 'node dist/node/apps/worker/server.js dist/node/apps/hosted/r2.js';
  assert.equal(rewrite('apps/hosted/dev/a.service', line, at), 'node dist/node/apps/worker/server.js dist/node/apps/scenaria/hosted/r2.js');
  assert.equal(rewrite('apps/hosted/a.service', line, at), 'node dist/node/apps/scenaria/worker/server.js dist/node/apps/scenaria/hosted/r2.js');
  assert.equal(rewrite('apps/hosted/a.md', 'node <ARCHIVED_OLD_RELEASE>/dist/node/apps/hosted/r2.js', at), 'node <ARCHIVED_OLD_RELEASE>/dist/node/apps/hosted/r2.js');
});

test('a command in a document names its paths from the folder where it runs', () => {
  const at = { files: new Set(['libs/provider/smoke.ts', 'tests/a.ts']), folders: new Set(['libs/provider', 'tests']) };
  const text = 'Run `node --test libs/provider/smoke.ts tests/a.ts`, then `npm --prefix libs/provider test`. See `libs/provider/smoke.ts`.';
  assert.equal(rewrite('README.md', text, at), 'Run `node --test ../../libs/scenaria/provider/smoke.ts tests/a.ts`, then `npm --prefix ../../libs/scenaria/provider test`. See `libs/scenaria/provider/smoke.ts`.');
});

test('the check names an untouched path after `./` and a library that imports the app', t => {
  const { source, target, run } = setUp(t);
  const check = out => spawnSync(process.execPath, [join(import.meta.dirname, 'check.mjs'), out], { cwd: target.cwd, encoding: 'utf8' });
  for (const [out, files, expected] of [
    ['dot', { 'tests/a.ts': "const a = './' + b + ' ./apps/api/http.ts';\n" }, /1 lines of code still name an old path/],
    ['upward', { 'tests/a.ts': '\n', 'libs/contracts/use.ts': "import '../../apps/api/http.ts';\n" }, /1 libraries import the app\s+libs\/scenaria\/contracts\/use\.ts/],
  ]) {
    assert.equal(run('--commit', source.commit(files, 'test: check'), '--out', out).status, 0);
    const result = check(out);
    assert.equal(result.status, 1, out);
    assert.match(result.stdout, expected);
  }
});

test('a symbolic link stops the import', t => {
  const { source, run } = setUp(t);
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: source.cwd, input: '../../libs/contracts/index.ts', encoding: 'utf8' }).trim();
  source.git('update-index', '--add', '--cacheinfo', `120000,${blob},apps/api/link.ts`);
  source.git('commit', '--quiet', '-m', 'feat: link');
  const result = run('--commit', source.git('rev-parse', 'HEAD'), '--out', 'one');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /apps\/api\/link\.ts/);
});

test("a branch's new file may not replace a file that is already here", t => {
  const { source, target, run } = setUp(t);
  target.commit({ 'docs/plans/existing.md': 'ours\n' }, 'docs: plan');
  const branch = source.commit({ 'docs/plans/existing.md': 'theirs\n' }, 'docs: plan');
  const result = run('--commit', source.first, '--branch', branch, '--out', 'one');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /already holds:\s+docs\/plans\/existing\.md/);
});

test('a file of an unknown kind stops the import', t => {
  const { source, run } = setUp(t);
  const commit = source.commit({ 'apps/api/http.mts': "import '../../libs/contracts/index.ts';\n" }, 'feat: kind');
  const result = run('--commit', commit, '--out', 'one');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /apps\/api\/http\.mts/);
});

test('a path after a shell variable moves, and the check names one that a rule cannot move', t => {
  const { source, target, run } = setUp(t);
  const commit = source.commit({
    'apps/hosted/dev/a.nft': '\n', 'tests/net.sh': 'cp "$repo_root/apps/hosted/dev/a.nft" "${root}/apps/hosted/dev/a.nft"\n',
  }, 'test: net');
  assert.equal(run('--commit', commit, '--out', 'one').status, 0);
  assert.equal(target.git('show', 'one:apps/scenaria/tests/net.sh'), 'cp "$repo_root/hosted/dev/a.nft" "${root}/hosted/dev/a.nft"');
  const check = out => spawnSync(process.execPath, [join(import.meta.dirname, 'check.mjs'), out], { cwd: target.cwd, encoding: 'utf8' });
  assert.equal(check('one').status, 0, check('one').stdout);
  const lines = ['const a = `libs/${dir}/index.ts`;', 'const b = `${root}/apps/api/http.ts`;', 'const c = `../libs/${dir}.ts`;', "const d = root + '/libs/contracts';"];
  lines.forEach((line, index) => {
    const bad = source.commit({ 'tests/paths.ts': `${line}\n` }, 'test: paths');
    assert.equal(run('--commit', bad, '--out', `bad-${index}`).status, 0);
    const result = check(`bad-${index}`);
    assert.equal(result.status, 1, line);
    assert.match(result.stdout, /paths\.ts/);
  });
});
