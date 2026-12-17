import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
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

test('main docs-only pushes check live release for undeployed runtime changes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-changes-main-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (name, content, subject) => {
    writeFileSync(join(dir, name), content);
    git('add', '-A');
    git('commit', '-qm', subject);
    return git('rev-parse', 'HEAD');
  };
  let healthStatus = 200;
  let healthBody = '';
  let healthRequests = 0;
  const server = createServer((req, res) => {
    healthRequests++;
    assert.equal(req.url, '/api/health');
    assert.equal(req.headers['cache-control'], 'no-cache');
    res.writeHead(healthStatus, { 'content-type': 'application/json' });
    res.end(healthBody);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  const publicUrl = `http://127.0.0.1:${port}`;

  const runAsync = (extraEnv) => new Promise((done, reject) => {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const child = spawn(bash, [script], {
      cwd: dir,
      env: {
        ...process.env,
        GITHUB_SHA: git('rev-parse', 'HEAD'),
        GITHUB_OUTPUT: output.replaceAll('\\', '/'),
        ...extraEnv,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (status) => {
      done({ status, stdout, stderr, output: readFileSync(output, 'utf8') });
    });
  });

  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'core.autocrlf', 'false');

    const deployed = commit('app.js', 'v1\n', 'feat: v1');
    const docs1 = commit('README.md', 'doc 1\n', 'docs: first');
    const code = commit('app.js', 'v2\n', 'feat: v2');
    const docs2 = commit('README.md', 'doc 2\n', 'docs: second');

    // Undeployed code commit sits between deployed and HEAD -> must run full CI.
    healthBody = JSON.stringify({ status: 'ok', release: deployed });
    let result = await runAsync({
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      BASE_SHA: code,
      PR_HEAD_SHA: '',
      DEPLOY_ENABLED: 'true',
      PUBLIC_URL: publicUrl,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=false/);
    assert.equal(healthRequests, 1);

    // Live release is already at the latest code commit -> docs-only push stays fast.
    healthBody = JSON.stringify({ status: 'ok', release: code });
    result = await runAsync({
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      BASE_SHA: code,
      PR_HEAD_SHA: '',
      DEPLOY_ENABLED: 'true',
      PUBLIC_URL: publicUrl,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=true/);

    // Live release is ahead of HEAD (e.g. rerun of older docs-only commit) -> stays docs-only.
    git('checkout', '-q', docs1);
    healthBody = JSON.stringify({ status: 'ok', release: docs2 });
    result = await runAsync({
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      BASE_SHA: deployed,
      PR_HEAD_SHA: '',
      DEPLOY_ENABLED: 'true',
      PUBLIC_URL: publicUrl,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=true/);

    git('checkout', '-q', docs2);

    // Unknown live commit fails closed to full CI with a warning.
    healthBody = JSON.stringify({ status: 'ok', release: 'a'.repeat(40) });
    result = await runAsync({
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      BASE_SHA: code,
      PR_HEAD_SHA: '',
      DEPLOY_ENABLED: 'true',
      PUBLIC_URL: publicUrl,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=false/);
    assert.match(result.stderr, /::warning::/);

    // Unreachable or failing health endpoint fails closed to full CI with a warning.
    healthStatus = 503;
    healthBody = 'unavailable';
    result = await runAsync({
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      BASE_SHA: code,
      PR_HEAD_SHA: '',
      DEPLOY_ENABLED: 'true',
      PUBLIC_URL: publicUrl,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=false/);
    assert.match(result.stderr, /::warning::/);

    // When DEPLOY_ENABLED is not true, health is not queried and docs-only stays true.
    const requestsBefore = healthRequests;
    result = await runAsync({
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      BASE_SHA: code,
      PR_HEAD_SHA: '',
      DEPLOY_ENABLED: 'false',
      PUBLIC_URL: publicUrl,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /docs_only=true/);
    assert.equal(healthRequests, requestsBefore);
  } finally {
    await new Promise((done) => server.close(done));
    rmSync(dir, { recursive: true, force: true });
  }
});
