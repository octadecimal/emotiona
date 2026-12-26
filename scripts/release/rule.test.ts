import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { newestVersioned, parseRule, rulePath, versionState } from './rule.ts';

const cli = fileURLToPath(new URL('./rule.ts', import.meta.url));
const rule = readFileSync(new URL(`../../${rulePath}`, import.meta.url), 'utf8');

function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'emotiona-rule-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '--quiet', '-b', 'main');
  for (const [key, value] of [['user.name', 'Rule Test'], ['user.email', 'rule@example.invalid'], ['commit.gpgSign', 'false'], ['core.autocrlf', 'false']] as const) {
    git('config', key, value);
  }
  // A null value deletes the file.
  const commit = (files: Record<string, string | null>) => {
    for (const [path, content] of Object.entries(files)) {
      const file = join(cwd, path);
      if (content === null) {
        rmSync(file);
      } else {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
      }
    }
    git('add', '--all');
    git('commit', '--quiet', '--allow-empty', '-m', 'test: change');
    return git('rev-parse', 'HEAD');
  };
  return { cwd, git, commit, state: () => versionState(cwd, 'HEAD') };
}

const moved = {
  [rulePath]: rule,
  'apps/emotiona/studio/src/main.tsx': 'one\n',
  'apps/emotiona/studio/src/helper.ts': 'one\n',
  'libs/emotiona/core/src/lib.rs': 'one\n',
  'docs/emotiona/notes.md': 'one\n',
};

test('each kind of path counts or not, as the plan lists them', (t) => {
  const { commit, state } = fixture(t);
  commit({ 'README.md': 'one\n' });
  assert.equal(state(), 'off');
  commit(moved);
  const counted = [
    'apps/emotiona/studio/src/main.tsx',
    'apps/emotiona/studio/package.json',
    'apps/emotiona/studio/vite.config.ts',
    'apps/emotiona/studio/public/icon.png',
    'apps/emotiona/runtime-packages.json',
    'apps/emotiona/api/src/jobs/tests.rs',
    'apps/emotiona/api/Cargo.toml',
    'libs/shared/emotiona-consumer/src/index.ts',
    'libs/shared/emotiona-consumer/package.json',
    'libs/shared/ui/src/button/button.css',
    'libs/shared/ui/src/index.ts',
    'libs/emotiona/export/tests/fixtures/run-v2-core.tar',
    'libs/emotiona/contract/tests/fixtures/a.json',
    'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml',
  ];
  const uncounted = [
    'apps/emotiona/README.md',
    'apps/emotiona/chat-worker/src/main.rs',
    'apps/emotiona/chat-worker/Cargo.lock',
    'apps/emotiona/studio/src/main.test.tsx',
    'libs/shared/emotiona-consumer/src/deep/index.test.ts',
    'libs/shared/emotiona-consumer/README.md',
    'libs/shared/emotiona-consumer/project.json',
    'libs/shared/emotiona-consumer/eslint.config.mjs',
    'libs/shared/emotiona-consumer/vitest.config.ts',
    'apps/emotiona/studio/e2e/run.ts',
    'apps/emotiona/studio/e2e/fixtures/a.json',
    'apps/emotiona/api/tests/http.rs',
    'libs/emotiona/core/tests/common/mod.rs',
    'apps/emotiona/studio/project.json',
    'apps/emotiona/studio/eslint.config.mjs',
    'apps/emotiona/studio/vitest.config.ts',
    'apps/emotiona/studio/playwright.config.ts',
    'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json', '.nvmrc', 'nx.json', 'project.json', 'LICENSE',
    '.github/workflows/ci.yml', 'scripts/ci/changes.sh', 'scripts/release/build.sh', 'deploy/vps/install.sh',
    'docs/emotiona/symbol-model/v2/a.json', 'docs/plans/a.md',
    'libs/shared/ui/src/button/button.stories.tsx',
    'libs/shared/ui/src/button/button.test.tsx',
    'libs/shared/ui/src/test-setup.ts',
    'libs/shared/ui/src/rules.ts',
    'libs/shared/ui/src/base.css',
    'libs/shared/ui/package.json',
    'apps/site/src/main.ts', 'libs/mechanaria/engine/core/src/index.ts', 'crates/Cargo.toml',
  ];
  for (const [paths, expected] of [[counted, 'counted'], [uncounted, 'uncounted']] as const) {
    for (const path of paths) {
      commit({ [path]: 'changed\n' });
      assert.equal(state(), expected, path);
    }
  }
  commit({});
  assert.equal(state(), 'uncounted', 'an empty commit');
  commit({ 'apps/site/src/main.ts': 'mixed\n', 'apps/emotiona/studio/src/main.tsx': 'mixed\n' });
  assert.equal(state(), 'counted', 'a mixed change');
});

test('a rename or deletion counts when either path does', (t) => {
  const { commit, git, state } = fixture(t);
  commit(moved);
  git('mv', 'apps/emotiona/studio/src/helper.ts', 'apps/emotiona/studio/src/helper.test.ts');
  commit({});
  assert.equal(state(), 'counted', 'renamed out of the app');
  git('config', 'diff.renames', 'true');
  git('mv', 'apps/emotiona/studio/src/helper.test.ts', 'docs/helper.md');
  commit({});
  assert.equal(state(), 'uncounted', 'renamed between uncounted paths');
  commit({ 'libs/emotiona/core/src/lib.rs': null });
  assert.equal(state(), 'counted', 'deleted');
});

test('the commit that adds or removes the rule counts, and each side of a later rule change applies', (t) => {
  const { cwd, commit, git, state } = fixture(t);
  const before = commit({ 'apps/studio/src/main.tsx': 'one\n' });
  const move = commit({ ...moved, 'apps/studio/src/main.tsx': null });
  assert.equal(state(), 'counted', 'the move');
  assert.equal(versionState(cwd, before), 'off', 'a commit before the move is judged by no rule');

  const site = commit({ 'apps/site/src/main.ts': 'one\n' });
  const wider = JSON.parse(rule);
  wider.include.push('apps/site/**');
  commit({ [rulePath]: JSON.stringify(wider) });
  assert.equal(state(), 'uncounted', 'a rule change alone');
  assert.equal(versionState(cwd, site), 'uncounted', 'a new rule does not reach an earlier commit');
  commit({ 'apps/site/src/main.ts': 'two\n' });
  assert.equal(state(), 'counted', 'the wider rule applies from its own commit');
  commit({ [rulePath]: rule, 'apps/site/src/main.ts': 'three\n' });
  assert.equal(state(), 'counted', "the parent's wider rule still judges the commit that narrows it");
  commit({ 'apps/site/src/main.ts': 'four\n' });
  assert.equal(state(), 'uncounted');
  commit({ [rulePath]: JSON.stringify(wider), 'apps/site/src/main.ts': 'five\n' });
  assert.equal(state(), 'counted', 'the commit that widens the rule is judged by it');

  git('checkout', '--quiet', '-B', 'reverted', site);
  git('revert', '--no-edit', move);
  assert.equal(state(), 'counted', 'the revert of the move');
  commit({ 'docs/a.md': 'one\n' });
  assert.equal(state(), 'off', 'after the revert every commit gets a version again');
});

test('a merge commit is judged against its first parent, and the newest versioned commit skips uncounted ones', (t) => {
  const { cwd, commit, git, state } = fixture(t);
  const app = commit(moved);
  git('switch', '--quiet', '-c', 'incoming');
  commit({ 'apps/site/src/main.ts': 'one\n' });
  git('switch', '--quiet', 'main');
  const latest = commit({ 'libs/emotiona/core/src/lib.rs': 'two\n' });
  git('merge', '--quiet', '--no-ff', 'incoming', '-m', 'test merge');
  assert.equal(state(), 'uncounted');
  assert.equal(newestVersioned(cwd, 'HEAD'), latest);
  assert.equal(newestVersioned(cwd, app), app);
});

test('rejects a broken rule file and a shallow checkout instead of guessing', (t) => {
  for (const text of ['', '[]', '{}', '{"include":["a"]}', '{"include":[],"exclude":[]}', '{"include":["a"],"exclude":[1]}',
    '{"include":["/a"],"exclude":[]}', '{"include":["a"],"exclude":[""]}', '{"include":["a\\\\b"],"exclude":[]}',
    '{"include":["a"],"exclude":[],"note":"x"}']) {
    assert.throws(() => parseRule(text, 'the test'), /version rule in the test/, text);
  }
  const { cwd, commit, git, state } = fixture(t);
  commit(moved);
  commit({ [rulePath]: '{' });
  assert.throws(state, /version rule/);
  commit({ [rulePath]: rule });
  commit({ 'docs/a.md': 'one\n' });
  const shallow = join(cwd, 'shallow');
  git('clone', '--quiet', '--depth=1', pathToFileURL(cwd).href, shallow);
  assert.throws(() => versionState(shallow, 'HEAD'), /non-shallow/);
  assert.throws(() => versionState(cwd, 'f'.repeat(40)), /Git could not read/);
});

test('the CLI prints one state, and lists the tracked files that a rule leaves out', (t) => {
  const { cwd, commit } = fixture(t);
  commit({ ...moved, 'apps/emotiona/studio/src/a b.test.ts': 'one\n' });
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  assert.equal(run('state', 'HEAD').stdout, 'counted\n');
  const listed = run('left-out', join(cwd, rulePath));
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(listed.stdout.split('\0').filter(Boolean).sort(), [
    'apps/emotiona/release-rule.json', 'apps/emotiona/studio/src/a b.test.ts', 'docs/emotiona/notes.md',
  ]);
  for (const args of [[], ['state'], ['state', 'missing'], ['left-out', 'missing.json'], ['other', 'HEAD']]) {
    const result = run(...args);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Version rule:/);
  }
});

test('the rule is on, and every folder in it holds files', () => {
  const checkout = fileURLToPath(new URL('../../', import.meta.url));
  assert.notEqual(versionState(checkout, 'HEAD'), 'off');
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: checkout, encoding: 'utf8' }).split('\0').filter(Boolean);
  // Each folder in the rule holds tracked files, so a typo can't silently leave the app out.
  for (const pattern of parseRule(rule, rulePath).include) {
    const prefix = pattern.replace(/\*\*$/, '');
    assert.ok(tracked.some((path) => path === prefix || path.startsWith(prefix)), pattern);
  }
});
