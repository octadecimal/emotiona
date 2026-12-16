import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const scriptPath = resolve('scripts/ci/changes.sh').replaceAll('\\', '/');
const script = process.platform === 'win32' ? `/${scriptPath[0].toLowerCase()}${scriptPath.slice(2)}` : scriptPath;
const bash = process.env.CI_TEST_BASH ?? (process.platform === 'win32'
  ? resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe')
  : 'bash');

test('CI compares a verified test merge with its first parent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-changes-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (name, content, subject) => {
    writeFileSync(join(dir, name), content);
    git('add', '-A');
    git('commit', '-qm', subject);
    return git('rev-parse', 'HEAD');
  };
  const run = (event, base, head) => {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const result = spawnSync(bash, [script], { cwd: dir, encoding: 'utf8', env: {
      ...process.env, GITHUB_EVENT_NAME: event, BASE_SHA: base, PR_HEAD_SHA: head,
      GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_OUTPUT: output.replaceAll('\\', '/'),
    } });
    return { ...result, output: readFileSync(output, 'utf8') };
  };
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'core.autocrlf', 'false');
    const stale = commit('runtime.js', 'old\n', 'chore: initial');
    const base = commit('runtime.js', 'new\n', 'invalid base subject');
    git('checkout', '-qb', 'pr');
    const head = commit('readme.md', 'documentation\n', 'docs: update');
    git('checkout', '-q', '-');
    git('merge', '--no-ff', '-qm', 'merge', 'pr');
    let result = run('pull_request', stale, head);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, new RegExp(`base_sha=${base}`));
    assert.match(result.output, /docs_only=true/);
    assert.match(git('log', '--no-merges', '--format=%s', `${stale}..${head}`), /invalid base subject/);
    assert.equal(git('log', '--no-merges', '--format=%s', `${base}..${head}`), 'docs: update');
    result = run('pull_request', stale, base);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.output, /docs_only=true/);
    result = run('push', base, '');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=true/);
    result = run('push', 'f'.repeat(40), '');
    assert.notEqual(result.status, 0);
    result = run('push', stale, '');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=false/);
    result = run('push', '0'.repeat(40), '');
    assert.equal(result.status, 0, result.stderr);
    git('checkout', '-q', 'pr');
    const mixed = commit('feature.js', 'feature\n', 'feat: feature');
    git('checkout', '-q', '-');
    git('merge', '--no-ff', '-qm', 'merge mixed', 'pr');
    result = run('pull_request', stale, mixed);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=false/);
    // The prior merge put feature.js on the base, so the rename removes a runtime file.
    git('checkout', '-q', 'pr');
    git('mv', 'feature.js', 'feature.md');
    git('commit', '-qm', 'docs: rename');
    const renamed = git('rev-parse', 'HEAD');
    result = run('pull_request', stale, renamed);
    assert.notEqual(result.status, 0);
    git('checkout', '-q', '-');
    git('merge', '--no-ff', '-qm', 'merge rename', 'pr');
    result = run('pull_request', stale, renamed);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=false/);
    result = run('push', mixed, '');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=false/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
