// Runs refresh.sh on small repositories. The step that makes the lockfile needs the network, so a
// stand-in takes its place. It fails while the workspace file says so.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const bash = process.platform === 'win32'
  ? resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe') : 'bash';
const LOCK = 'build(scenaria): add its packages to the lockfile';
const standIn = `set -euo pipefail
if grep -q broken pnpm-workspace.yaml; then echo 'stand-in: broken workspace' >&2; exit 1; fi
echo "packages of $2" >> pnpm-lock.yaml
git add pnpm-lock.yaml
git commit --quiet -m '${LOCK}'
`;

function repositories(t) {
  const root = mkdtempSync(join(tmpdir(), 'scenaria-refresh-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const at = name => {
    const cwd = join(root, name);
    const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const commit = (files, subject) => {
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(cwd, path)), { recursive: true });
        writeFileSync(join(cwd, path), content);
      }
      git('add', '-A');
      git('commit', '--quiet', '-m', subject);
      return git('rev-parse', 'HEAD');
    };
    return { cwd, git, commit, read: path => readFileSync(join(cwd, path), 'utf8') };
  };
  const make = (name, files) => {
    mkdirSync(join(root, name));
    const repo = at(name);
    repo.git('init', '--quiet', '--initial-branch=main');
    for (const [key, value] of [['user.name', 'test'], ['user.email', 'test@invalid'], ['core.autocrlf', 'false']]) repo.git('config', key, value);
    repo.commit(files, 'feat: start');
    return repo;
  };
  const clone = (from, name) => {
    execFileSync('git', ['clone', '--quiet', '-c', 'core.autocrlf=false', join(root, from), join(root, name)], { stdio: 'ignore' });
    const repo = at(name);
    repo.git('config', 'user.name', 'test');
    repo.git('config', 'user.email', 'test@invalid');
    return repo;
  };
  const tools = join(root, 'tools with a space');
  cpSync(import.meta.dirname, tools, { recursive: true });
  writeFileSync(join(tools, 'lockfile.sh'), standIn);

  const scenaria = make('scenaria', {
    'package.json': '{}\n', 'package-lock.json': '{}\n', '.github/workflows/plans.yml': 'timeout: 20\n', 'docs/plans.md': '# Plans\n',
    'apps/api/http.ts': 'export const a = 1;\n',
  });
  const slotbench = make('slotbench', { 'README.md': 'one\n', 'ci.yml': 'timeout: 20\n', 'pnpm-workspace.yaml': 'packages\n', 'pnpm-lock.yaml': 'lock\n' });
  const source = clone('scenaria', 'source');
  const move = clone('slotbench', 'move');
  move.git('switch', '--quiet', '--create', 'move');
  const imported = spawnSync(process.execPath, [join(tools, 'import.mjs'), '--source', source.cwd, '--commit', 'HEAD', '--out', 'first'], { cwd: move.cwd, encoding: 'utf8' });
  assert.equal(imported.status, 0, imported.stderr);
  move.git('reset', '--quiet', '--hard', 'first');
  move.commit({ 'README.md': 'one\nScenaria\n' }, 'docs(scenaria): name it');
  move.commit({ 'pnpm-lock.yaml': 'lock\npackages\n' }, LOCK);
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(bash, [join(tools, 'refresh.sh'), ...args], { cwd: move.cwd, encoding: 'utf8' });
    return { status, output: stdout + stderr };
  };
  const passes = (...args) => { const result = run(...args); assert.equal(result.status, 0, result.output); return result.output; };
  const stops = (reason, ...args) => { const result = run(...args); assert.notEqual(result.status, 0); assert.match(result.output, reason); return result.output; };
  const subjects = () => move.git('log', '--reverse', '--format=%s', 'origin/main..HEAD').split('\n');
  // The two printed ways on, run as they are printed.
  const printed = (output, option) => {
    const command = output.split('\n').map(line => line.trim()).find(line => line.endsWith(option));
    const result = spawnSync(bash, ['-c', command], { cwd: move.cwd, encoding: 'utf8' });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  return { scenaria, slotbench, source, move, passes, stops, subjects, printed, underWay: () => existsSync(join(move.cwd, '.git/scenaria-refresh')) };
}
const SUBJECTS = ['feat(scenaria): move Scenaria into the workspace', 'docs(scenaria): name it', LOCK];

test('it takes the newest commit of both repositories without a fetch by hand', t => {
  const { scenaria, slotbench, source, move, passes, subjects, underWay } = repositories(t);
  const newest = scenaria.commit({ 'apps/api/http.ts': 'export const a = 2;\n' }, 'feat: two');
  const main = slotbench.commit({ 'other.txt': 'new\n' }, 'feat: other');
  passes(source.cwd, 'origin/main');
  assert.equal(move.git('merge-base', 'HEAD', main), main);
  assert.match(move.git('log', '--format=%b', '--grep=^Files from'), new RegExp(newest));
  assert.deepEqual(subjects(), SUBJECTS);
  assert.equal(move.read('apps/scenaria/api/http.ts'), 'export const a = 2;\n');
  assert.equal(move.read('README.md'), 'one\nScenaria\n');
  assert.equal(underWay(), false);
});

test('a change to a file that is merged by hand is carried over in a commit of its own', t => {
  const { scenaria, source, move, passes, stops, subjects } = repositories(t);
  scenaria.commit({ '.github/workflows/plans.yml': 'timeout: 40\n' }, 'ci: more time');
  const before = move.git('rev-parse', 'HEAD');
  stops(/merged by hand and changed[^]*plans\.yml/, source.cwd, 'origin/main');
  assert.equal(move.git('rev-parse', 'HEAD'), before);
  writeFileSync(join(move.cwd, 'ci.yml'), 'timeout: 40\n');
  stops(/Commit your changes first/, source.cwd, 'origin/main', '--confirm', '.github/workflows/plans.yml');
  // On top of the lockfile's commit, where a person would put it.
  move.commit({}, 'ci(scenaria): more time');
  stops(/merged by hand and changed/, source.cwd, 'origin/main');
  passes(source.cwd, 'origin/main', '--confirm', '.github/workflows/plans.yml');
  assert.deepEqual(subjects(), [...SUBJECTS.slice(0, 2), 'ci(scenaria): more time', LOCK]);
  assert.equal(move.read('ci.yml'), 'timeout: 40\n');
  // The next refresh starts from the new commit, so it asks for nothing.
  passes(source.cwd, 'origin/main');
});

test('a change that slipped into the commit of the lockfile stops it with the reason', t => {
  const { source, move, stops, underWay } = repositories(t);
  writeFileSync(join(move.cwd, 'ci.yml'), 'timeout: 40\n');
  move.git('commit', '--quiet', '--all', '--amend', '--no-edit');
  stops(/also changes other files[^]*ci\.yml/, source.cwd, 'origin/main');
  move.git('reset', '--quiet', '--hard', 'HEAD~');
  move.commit({ 'pnpm-lock.yaml': 'mine\n' }, 'build: mine');
  stops(/changes pnpm-lock\.yaml\. Leave it out/, source.cwd, 'origin/main');
  assert.equal(underWay(), false);
});

test('after a conflict, the printed commands go on or go back', t => {
  const { slotbench, source, move, passes, stops, subjects, printed, underWay } = repositories(t);
  slotbench.commit({ 'README.md': 'two\n' }, 'docs: two');
  const before = move.git('rev-parse', 'HEAD');
  let output = stops(/stopped halfway/, source.cwd, 'origin/main');
  stops(/A refresh is under way/, source.cwd, 'origin/main');
  assert.match(printed(output, '--continue').output, /still have conflicts[^]*README\.md/);
  assert.equal(printed(output, '--abort').status, 0);
  assert.equal(move.git('rev-parse', 'HEAD'), before);
  assert.equal(move.git('status', '--porcelain'), '');
  assert.equal(underWay(), false);

  output = stops(/stopped halfway/, source.cwd, 'origin/main');
  writeFileSync(join(move.cwd, 'README.md'), 'two\nScenaria\n');
  move.git('add', 'README.md');
  const resumed = printed(output, '--continue');
  assert.equal(resumed.status, 0, resumed.output);
  assert.match(resumed.output, /0 broken[^]*Hand edits, before and after/);
  assert.deepEqual(subjects(), SUBJECTS);
  assert.equal(move.git('rev-parse', 'move-before'), before);
  assert.equal(underWay(), false);
  passes(source.cwd, 'origin/main');
});

test('when the lockfile step fails, a fix in a commit of its own and one command go on', t => {
  const { slotbench, source, move, stops, subjects, printed } = repositories(t);
  slotbench.commit({ 'pnpm-workspace.yaml': 'packages\nbroken\n' }, 'build: break');
  const before = move.git('rev-parse', 'HEAD');
  const output = stops(/stand-in: broken workspace[^]*stopped halfway/, source.cwd, 'origin/main');
  // Trying again without a fix changes nothing and names the ways on again.
  assert.match(printed(output, '--continue').output, /stand-in: broken workspace[^]*--abort/);
  move.commit({ 'pnpm-workspace.yaml': 'packages\nfixed\n' }, 'build(scenaria): fix the workspace');
  const resumed = printed(output, '--continue');
  assert.equal(resumed.status, 0, resumed.output);
  assert.deepEqual(subjects(), [...SUBJECTS.slice(0, 2), 'build(scenaria): fix the workspace', LOCK]);
  assert.equal(move.git('rev-parse', 'move-before'), before);
});
