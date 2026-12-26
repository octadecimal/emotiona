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
    repo.git('init', '--quiet', `--initial-branch=${name === 'scenaria' ? 'master' : 'main'}`);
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
  // Answers for www.scenaria.app. `live.sha` is what it runs, and nothing means that it is down.
  const live = { sha: '' };
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin/curl'), '#!/usr/bin/env bash\n[[ $* == *https://www.scenaria.app/healthz && -n $LIVE ]] || exit 22\nprintf \'{"sha":"%s"}\' "$LIVE"\n', { mode: 0o755 });
  const shell = (command, args) => {
    const { status, stdout, stderr } = spawnSync(bash, ['-c', `PATH="$(cd "$BIN" && pwd):$PATH"; ${command}`, 'bash', ...args],
      { cwd: move.cwd, encoding: 'utf8', env: { ...process.env, BIN: join(root, 'bin'), LIVE: live.sha } });
    return { status, output: stdout + stderr };
  };
  const run = (...args) => shell('bash "$@"', [join(tools, 'refresh.sh'), ...args]);
  const passes = (...args) => { const result = run(...args); assert.equal(result.status, 0, result.output); return result.output; };
  const stops = (reason, ...args) => { const result = run(...args); assert.notEqual(result.status, 0); assert.match(result.output, reason); return result.output; };
  const subjects = () => move.git('log', '--reverse', '--format=%s', 'origin/main..HEAD').split('\n');
  // The two printed ways on, run as they are printed.
  const printed = (output, option) => {
    const command = output.split('\n').map(line => line.trim()).find(line => line.endsWith(option));
    return shell(command, []);
  };
  // The final import, or one of an unfinished state.
  const final = commit => { live.sha = commit; return [source.cwd, commit]; };
  const newest = () => final(scenaria.git('rev-parse', 'HEAD'));
  return { live, final, newest, scenaria, slotbench, source, move, passes, stops, subjects, printed, underWay: () => existsSync(join(move.cwd, '.git/scenaria-refresh')) };
}
const SUBJECTS = ['feat(scenaria): move Scenaria into the workspace', 'docs(scenaria): name it', LOCK];

test('it takes the newest commit of both repositories without a fetch by hand', t => {
  const { final, scenaria, slotbench, move, passes, subjects, underWay } = repositories(t);
  const newest = scenaria.commit({ 'apps/api/http.ts': 'export const a = 2;\n' }, 'feat: two');
  const main = slotbench.commit({ 'other.txt': 'new\n' }, 'feat: other');
  const output = passes(...final(newest));
  assert.match(output, new RegExp(`SOURCE: ${newest}\\s+MOVE: ${move.git('rev-parse', 'HEAD')}`));
  assert.equal(move.git('merge-base', 'HEAD', main), main);
  assert.match(move.git('log', '--format=%b', '--grep=^Files from'), new RegExp(newest));
  assert.deepEqual(subjects(), SUBJECTS);
  assert.equal(move.read('apps/scenaria/api/http.ts'), 'export const a = 2;\n');
  assert.equal(move.read('README.md'), 'one\nScenaria\n');
  assert.equal(underWay(), false);
});

test('a change to a file that is merged by hand is carried over in a commit of its own', t => {
  const { newest, scenaria, move, passes, stops, subjects } = repositories(t);
  scenaria.commit({ '.github/workflows/plans.yml': 'timeout: 40\n' }, 'ci: more time');
  const before = move.git('rev-parse', 'HEAD');
  stops(/merged by hand and changed[^]*plans\.yml/, ...newest());
  assert.equal(move.git('rev-parse', 'HEAD'), before);
  writeFileSync(join(move.cwd, 'ci.yml'), 'timeout: 40\n');
  stops(/Commit your changes first/, ...newest(), '--confirm', '.github/workflows/plans.yml');
  // On top of the lockfile's commit, where a person would put it.
  move.commit({}, 'ci(scenaria): more time');
  stops(/merged by hand and changed/, ...newest());
  passes(...newest(), '--confirm', '.github/workflows/plans.yml');
  assert.deepEqual(subjects(), [...SUBJECTS.slice(0, 2), 'ci(scenaria): more time', LOCK]);
  assert.equal(move.read('ci.yml'), 'timeout: 40\n');
  // The next refresh starts from the new commit, so it asks for nothing.
  passes(...newest());
});

test('a change that slipped into the commit of the lockfile stops it with the reason', t => {
  const { newest, move, stops, underWay } = repositories(t);
  writeFileSync(join(move.cwd, 'ci.yml'), 'timeout: 40\n');
  move.git('commit', '--quiet', '--all', '--amend', '--no-edit');
  stops(/also changes other files[^]*ci\.yml/, ...newest());
  move.git('reset', '--quiet', '--hard', 'HEAD~');
  move.commit({ 'pnpm-lock.yaml': 'mine\n' }, 'build: mine');
  stops(/changes pnpm-lock\.yaml\. Leave it out/, ...newest());
  assert.equal(underWay(), false);
});

test('after a conflict, the printed commands go on or go back', t => {
  const { newest, slotbench, move, passes, stops, subjects, printed, underWay } = repositories(t);
  slotbench.commit({ 'README.md': 'two\n' }, 'docs: two');
  const before = move.git('rev-parse', 'HEAD');
  let output = stops(/stopped halfway/, ...newest());
  stops(/A refresh is under way/, ...newest());
  assert.match(printed(output, '--continue').output, /still have conflicts[^]*README\.md/);
  assert.equal(printed(output, '--abort').status, 0);
  assert.equal(move.git('rev-parse', 'HEAD'), before);
  assert.equal(move.git('status', '--porcelain'), '');
  assert.equal(underWay(), false);

  output = stops(/stopped halfway/, ...newest());
  writeFileSync(join(move.cwd, 'README.md'), 'two\nScenaria\n');
  move.git('add', 'README.md');
  const resumed = printed(output, '--continue');
  assert.equal(resumed.status, 0, resumed.output);
  assert.match(resumed.output, /0 broken[^]*Hand edits, before and after/);
  assert.deepEqual(subjects(), SUBJECTS);
  assert.equal(move.git('rev-parse', 'move-before'), before);
  assert.equal(underWay(), false);
  passes(...newest());
});

test('when the lockfile step fails, a fix in a commit of its own and one command go on', t => {
  const { newest, slotbench, move, stops, subjects, printed } = repositories(t);
  slotbench.commit({ 'pnpm-workspace.yaml': 'packages\nbroken\n' }, 'build: break');
  const before = move.git('rev-parse', 'HEAD');
  const output = stops(/stand-in: broken workspace[^]*stopped halfway/, ...newest());
  // Trying again without a fix changes nothing and names the ways on again.
  assert.match(printed(output, '--continue').output, /stand-in: broken workspace[^]*--abort/);
  move.commit({ 'pnpm-workspace.yaml': 'packages\nfixed\n' }, 'build(scenaria): fix the workspace');
  const resumed = printed(output, '--continue');
  assert.equal(resumed.status, 0, resumed.output);
  assert.deepEqual(subjects(), [...SUBJECTS.slice(0, 2), 'build(scenaria): fix the workspace', LOCK]);
  assert.equal(move.git('rev-parse', 'move-before'), before);
});

// Three hand edits, of which the first one conflicts.
function conflicting(t) {
  const all = repositories(t);
  const { slotbench, move } = all;
  move.commit({ 'second.txt': '2\n' }, 'ci(scenaria): second (with [signs] and a $)');
  move.commit({ 'third.txt': '3\n' }, 'ci(scenaria): third');
  slotbench.commit({ 'README.md': 'two\n' }, 'docs: two');
  return { ...all, resolve: () => { writeFileSync(join(move.cwd, 'README.md'), 'two\nScenaria\n'); move.git('add', 'README.md'); } };
}
const ALL = [...SUBJECTS.slice(0, 2), 'ci(scenaria): second (with [signs] and a $)', 'ci(scenaria): third', LOCK];

test('however a conflict is committed, no later hand edit is lost', t => {
  for (const commit of [
    move => move.git('commit', '--quiet', '--no-edit'),
    move => move.git('-c', 'core.editor=true', 'cherry-pick', '--continue'),
    () => {},
  ]) {
    const { newest, move, stops, subjects, printed, resolve } = conflicting(t);
    const output = stops(/stopped halfway/, ...newest());
    resolve();
    commit(move);
    const resumed = printed(output, '--continue');
    assert.equal(resumed.status, 0, resumed.output);
    assert.deepEqual(subjects(), ALL);
    assert.equal(move.read('third.txt'), '3\n');
  }
});

test('a resolution under another name does not pass as the hand edit', t => {
  const { newest, move, stops, subjects, printed, resolve } = conflicting(t);
  const output = stops(/stopped halfway/, ...newest());
  resolve();
  move.git('commit', '--quiet', '-m', 'docs: something else');
  // The edit is tried again, and stops again, until a commit has its name.
  assert.match(printed(output, '--continue').output, /could not apply [^]*name it[^]*stopped halfway/);
  move.git('checkout', '--ours', 'README.md');
  move.git('add', 'README.md');
  move.git('commit', '--quiet', '--allow-empty', '--no-edit');
  const resumed = printed(output, '--continue');
  assert.equal(resumed.status, 0, resumed.output);
  assert.deepEqual(subjects(), ['feat(scenaria): move Scenaria into the workspace', 'docs: something else', ...ALL.slice(1)]);
  assert.equal(move.read('README.md'), 'two\nScenaria\n');
  assert.equal(move.read('third.txt'), '3\n');
});

test('a resolution that leaves nothing has to be said', t => {
  const { newest, move, stops, subjects, printed } = conflicting(t);
  const output = stops(/stopped halfway/, ...newest());
  move.git('checkout', '--ours', 'README.md');
  move.git('add', 'README.md');
  assert.match(printed(output, '--continue').output, /Nothing is left of "docs\(scenaria\): name it"/);
  move.git('commit', '--quiet', '--allow-empty', '--no-edit');
  const resumed = printed(output, '--continue');
  assert.equal(resumed.status, 0, resumed.output);
  assert.deepEqual(subjects(), ALL);
});

test('an abort saves what was added after the stop', t => {
  const { newest, move, stops, printed, resolve } = conflicting(t);
  const before = move.git('rev-parse', 'HEAD');
  const output = stops(/stopped halfway/, ...newest());
  resolve();
  move.git('commit', '--quiet', '--no-edit');
  move.commit({ 'fix.txt': 'committed\n' }, 'fix: committed');
  writeFileSync(join(move.cwd, 'ci.yml'), 'changed\n');
  writeFileSync(join(move.cwd, 'new.txt'), 'untracked\n');
  const aborted = printed(output, '--abort');
  assert.equal(aborted.status, 0, aborted.output);
  const [, saved] = /is on (move-aborted-[\d-]+)\./.exec(aborted.output);
  assert.equal(move.git('rev-parse', 'HEAD'), before);
  for (const [path, content] of [['fix.txt', 'committed'], ['ci.yml', 'changed'], ['new.txt', 'untracked'], ['README.md', 'two\nScenaria']]) {
    assert.equal(move.git('show', `${saved}:${path}`), content, path);
  }
  assert.equal(move.git('log', '-1', '--format=%s', `${saved}~2`), 'fix: committed');
});

test('a reference that leads nowhere stops it before the lockfile, and a fix goes on', t => {
  const { newest, scenaria, move, stops, subjects, printed } = repositories(t);
  scenaria.commit({ 'apps/api/http.ts': "import './gone.ts';\n" }, 'feat: broken');
  const output = stops(/1 broken[^]*stopped halfway/, ...newest());
  assert.ok(!subjects().includes(LOCK));
  move.commit({ 'apps/scenaria/api/gone.ts': 'export {};\n' }, 'fix(scenaria): add it');
  const resumed = printed(output, '--continue');
  assert.equal(resumed.status, 0, resumed.output);
  assert.deepEqual(subjects(), [...SUBJECTS.slice(0, 2), 'fix(scenaria): add it', LOCK]);
});

test('the final import takes only the newest commit, in full, while the old site runs it', t => {
  const { live, final, scenaria, source, move, passes, stops } = repositories(t);
  const older = scenaria.git('rev-parse', 'HEAD');
  const newest = scenaria.commit({ 'apps/api/http.ts': 'export const a = 2;\n' }, 'feat: two');
  const before = move.git('rev-parse', 'HEAD');
  for (const name of ['master', 'origin/master', 'HEAD', newest.slice(0, 12)]) stops(/Name the commit in full/, source.cwd, name);
  stops(/The newest master is/, ...final(older));
  live.sha = older;
  stops(/runs \{"sha":"[0-9a-f]+"\}, not/, source.cwd, newest);
  live.sha = '';
  stops(/Cannot read what/, source.cwd, newest);
  assert.equal(move.git('rev-parse', 'HEAD'), before);
  passes(source.cwd, older, '--trial');
  passes(...final(newest));
});

test('an abort keeps the staged and the unstaged version of a file, also during a conflict', t => {
  const { newest, move, stops, printed } = conflicting(t);
  const output = stops(/stopped halfway/, ...newest());
  for (const [content, add] of [['staged\n', true], ['later\n', false]]) {
    writeFileSync(join(move.cwd, 'ci.yml'), content);
    if (add) move.git('add', 'ci.yml');
  }
  writeFileSync(join(move.cwd, 'README.md'), 'half resolved\n');
  const aborted = printed(output, '--abort');
  assert.equal(aborted.status, 0, aborted.output);
  const [, saved] = /is on (move-aborted-[\d-]+)\./.exec(aborted.output);
  assert.equal(move.git('show', `${saved}~:ci.yml`), 'staged');
  assert.equal(move.git('show', `${saved}:ci.yml`), 'later');
  assert.equal(move.git('show', `${saved}:README.md`), 'half resolved');
  assert.equal(move.read('ci.yml'), 'timeout: 20\n');
});

test('another commit with the subject of a hand edit does not pass as it', t => {
  const { newest, move, stops, subjects, printed, resolve } = conflicting(t);
  const output = stops(/stopped halfway/, ...newest());
  move.git('reset', '--quiet', '--hard');
  move.git('-c', 'user.name=test', 'commit', '--quiet', '--allow-empty', '--date=2020-01-01T00:00:00Z', '-m', 'docs(scenaria): name it');
  assert.match(printed(output, '--continue').output, /could not apply [^]*name it/);
  resolve();
  const resumed = printed(output, '--continue');
  assert.equal(resumed.status, 0, resumed.output);
  assert.deepEqual(subjects(), [SUBJECTS[0], ...ALL.slice(1, 2), ...ALL.slice(1)]);
  assert.equal(move.read('README.md'), 'two\nScenaria\n');
});
