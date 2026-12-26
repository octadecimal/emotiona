import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { rulePath } from '../release/rule.ts';
import { findPassingRun } from './passing-run.mjs';

function parseOutputs(text) {
  return Object.fromEntries(
    text
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const index = line.indexOf('=');
        return [line.slice(0, index), line.slice(index + 1)];
      }),
  );
}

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
    assert.deepEqual(
      {
        rust_changed: parseOutputs(result.output).rust_changed,
        deploy_changed: parseOutputs(result.output).deploy_changed,
        release_changed: parseOutputs(result.output).release_changed,
      },
      { rust_changed: 'true', deploy_changed: 'true', release_changed: 'true' },
    );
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
    assert.deepEqual(
      {
        rust_changed: parseOutputs(result.output).rust_changed,
        deploy_changed: parseOutputs(result.output).deploy_changed,
        release_changed: parseOutputs(result.output).release_changed,
      },
      { rust_changed: 'false', deploy_changed: 'false', release_changed: 'false' },
    );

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

test('PR path classification scopes rust_changed, deploy_changed, and release_changed and fails closed on non-PR events', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-changes-scope-'));
  const repoDir = join(dir, 'repo');
  mkdirSync(repoDir, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' }).trim();
  const writeRepoFile = (relPath, content) => {
    const full = join(repoDir, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  const commitFiles = (files, subject) => {
    for (const [relPath, content] of Object.entries(files)) {
      writeRepoFile(relPath, content);
    }
    git('add', '-A');
    git('commit', '-qm', subject);
    return git('rev-parse', 'HEAD');
  };
  const run = (event, base, head) => {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const result = spawnSync(bash, [script], {
      cwd: repoDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: event,
        BASE_SHA: base,
        PR_HEAD_SHA: head,
        GITHUB_SHA: git('rev-parse', 'HEAD'),
        GITHUB_OUTPUT: output.replaceAll('\\', '/'),
      },
    });
    return { ...result, outputs: parseOutputs(readFileSync(output, 'utf8')) };
  };

  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'core.autocrlf', 'false');

    const base = commitFiles(
      {
        'README.md': 'initial\n',
        'apps/emotiona/studio/src/main.tsx': 'export const app = 1;\n',
        'apps/emotiona/studio/src/a.ts': 'export const a = 1;\n',
        'libs/emotiona/consumer/src/index.ts': 'export const sdk = 1;\n',
        'apps/emotiona/api/src/lib.rs': 'pub fn api() {}\n',
        'deploy/ci/helper.sh': 'echo deploy\n',
        'scripts/release/helper.sh': 'echo release\n',
        'scripts/ci/helper.sh': 'echo ci\n',
      },
      'chore: initial',
    );

    const runPrCase = (name, mutate) => {
      git('checkout', '-q', 'main');
      git('checkout', '-qB', 'pr', 'main');
      mutate();
      git('add', '-A');
      git('commit', '-qm', `test: ${name}`);
      const head = git('rev-parse', 'HEAD');
      git('checkout', '-qB', 'merge-test', 'main');
      git('merge', '--no-ff', '-qm', `merge ${name}`, 'pr');
      const result = run('pull_request', base, head);
      assert.equal(result.status, 0, `${name}: ${result.stderr}`);
      assert.equal(result.outputs.base_sha, base, name);
      return {
        docs_only: result.outputs.docs_only,
        rust_changed: result.outputs.rust_changed,
        deploy_changed: result.outputs.deploy_changed,
        release_changed: result.outputs.release_changed,
      };
    };

    // Docs-only PR
    assert.deepEqual(
      runPrCase('docs only', () => {
        writeRepoFile('README.md', 'updated\n');
        writeRepoFile('docs/plans/mockups/plan-a/1.html', '<html></html>\n');
        writeRepoFile('docs/img/diagram.svg', '<svg></svg>\n');
      }),
      { docs_only: 'true', rust_changed: 'false', deploy_changed: 'false', release_changed: 'false' },
    );

    // Frontend-only PR (with docs, mockup, and studio assets)
    assert.deepEqual(
      runPrCase('frontend only', () => {
        writeRepoFile('apps/emotiona/studio/src/main.tsx', 'export const app = 2;\n');
        writeRepoFile('apps/emotiona/studio/public/icon.png', 'png\n');
        writeRepoFile('docs/plans/frontend-rust-isolation.md', '# plan\n');
        writeRepoFile('docs/plans/mockups/plan-a/1.html', '<html></html>\n');
        writeRepoFile('docs/diagrams/flow.png', 'png\n');
      }),
      { docs_only: 'false', rust_changed: 'false', deploy_changed: 'false', release_changed: 'false' },
    );

    // Consumer SDK-only PR stays on the non-Rust fast path
    assert.deepEqual(
      runPrCase('consumer sdk only', () => {
        writeRepoFile('libs/emotiona/consumer/src/index.ts', 'export const sdk = 2;\n');
        writeRepoFile('libs/emotiona/consumer/README.md', '# sdk\n');
      }),
      { docs_only: 'false', rust_changed: 'false', deploy_changed: 'false', release_changed: 'false' },
    );

    // Deploy-only PR
    assert.deepEqual(
      runPrCase('deploy only', () => {
        writeRepoFile('deploy/vps/install.sh', 'echo install\n');
      }),
      { docs_only: 'false', rust_changed: 'false', deploy_changed: 'true', release_changed: 'false' },
    );

    // Release-script-only PR
    assert.deepEqual(
      runPrCase('release script only', () => {
        writeRepoFile('scripts/release/build.sh', 'echo build\n');
      }),
      { docs_only: 'false', rust_changed: 'false', deploy_changed: 'false', release_changed: 'true' },
    );

    // Rust PR
    assert.deepEqual(
      runPrCase('rust crate', () => {
        writeRepoFile('apps/emotiona/api/src/lib.rs', 'pub fn api() -> u32 { 1 }\n');
      }),
      { docs_only: 'false', rust_changed: 'true', deploy_changed: 'false', release_changed: 'true' },
    );

    // Shared fixture PR under docs/
    assert.deepEqual(
      runPrCase('shared fixture', () => {
        writeRepoFile('docs/emotiona/reel-strips/v3/base.json', '{}\n');
      }),
      { docs_only: 'false', rust_changed: 'true', deploy_changed: 'false', release_changed: 'true' },
    );

    // Nested mockup HTML deeper than one segment fails closed as non-docs
    assert.deepEqual(
      runPrCase('nested mockup html', () => {
        writeRepoFile('docs/plans/mockups/plan-a/sub/nested.html', '<html></html>\n');
      }),
      { docs_only: 'false', rust_changed: 'true', deploy_changed: 'false', release_changed: 'true' },
    );

    // Root/config/new top-level files fail closed to rust + release
    for (const relPath of ['Cargo.toml', 'package.json', 'project.json', 'nx.json', 'LICENSE', 'new-area/file.txt']) {
      assert.deepEqual(
        runPrCase(`root or unknown path ${relPath}`, () => {
          writeRepoFile(relPath, 'changed\n');
        }),
        { docs_only: 'false', rust_changed: 'true', deploy_changed: 'false', release_changed: 'true' },
        relPath,
      );
    }

    // CI workflow and scripts/ci PRs fail closed to all three flags
    for (const relPath of ['.github/workflows/ci.yml', 'scripts/ci/changes.sh']) {
      assert.deepEqual(
        runPrCase(`ci path ${relPath}`, () => {
          writeRepoFile(relPath, 'changed\n');
        }),
        { docs_only: 'false', rust_changed: 'true', deploy_changed: 'true', release_changed: 'true' },
        relPath,
      );
    }

    // Cross-boundary git mv renames must trigger the removed path's flags via --no-renames
    assert.deepEqual(
      runPrCase('git mv rust to studio', () => {
        git('mv', 'apps/emotiona/api/src/lib.rs', 'apps/emotiona/studio/src/moved.rs');
      }),
      { docs_only: 'false', rust_changed: 'true', deploy_changed: 'false', release_changed: 'true' },
    );
    assert.deepEqual(
      runPrCase('git mv deploy to studio', () => {
        git('mv', 'deploy/ci/helper.sh', 'apps/emotiona/studio/src/moved-deploy.sh');
      }),
      { docs_only: 'false', rust_changed: 'false', deploy_changed: 'true', release_changed: 'false' },
    );
    assert.deepEqual(
      runPrCase('git mv release script to studio', () => {
        git('mv', 'scripts/release/helper.sh', 'apps/emotiona/studio/src/moved-release.sh');
      }),
      { docs_only: 'false', rust_changed: 'false', deploy_changed: 'false', release_changed: 'true' },
    );
    assert.deepEqual(
      runPrCase('git mv ci script to studio', () => {
        git('mv', 'scripts/ci/helper.sh', 'apps/emotiona/studio/src/moved-ci.sh');
      }),
      { docs_only: 'false', rust_changed: 'true', deploy_changed: 'true', release_changed: 'true' },
    );
    assert.deepEqual(
      runPrCase('git mv within studio', () => {
        git('mv', 'apps/emotiona/studio/src/a.ts', 'apps/emotiona/studio/src/b.ts');
      }),
      { docs_only: 'false', rust_changed: 'false', deploy_changed: 'false', release_changed: 'false' },
    );

    // Push to main touching only apps/emotiona/studio/ still forces all flags true (defense-in-depth)
    git('checkout', '-q', 'main');
    commitFiles({ 'apps/emotiona/studio/src/main.tsx': 'export const app = 3;\n' }, 'feat: studio on main');
    let result = run('push', base, '');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      {
        docs_only: result.outputs.docs_only,
        rust_changed: result.outputs.rust_changed,
        deploy_changed: result.outputs.deploy_changed,
        release_changed: result.outputs.release_changed,
      },
      { docs_only: 'false', rust_changed: 'true', deploy_changed: 'true', release_changed: 'true' },
    );

    // Non-PR, non-push events fail closed to full checks
    result = run('workflow_dispatch', base, '');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      {
        docs_only: result.outputs.docs_only,
        rust_changed: result.outputs.rust_changed,
        deploy_changed: result.outputs.deploy_changed,
        release_changed: result.outputs.release_changed,
      },
      { docs_only: 'false', rust_changed: 'true', deploy_changed: 'true', release_changed: 'true' },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const WORKFLOW = 77;
const CURRENT_RUN = 900;
const passed = (name, attempt = 1) => ({ name, run_attempt: attempt, status: 'completed', conclusion: 'success' });
const ended = (name, conclusion, attempt = 1) => ({ ...passed(name, attempt), conclusion });
const pushRun = (id, sha, jobs, overrides = {}) => ({
  id, head_sha: sha, head_branch: 'main', event: 'push', workflow_id: WORKFLOW,
  run_attempt: Math.max(...jobs.map((job) => job.run_attempt)), jobs, ...overrides,
});

// Answers the GitHub API calls findPassingRun makes from a list of runs. Like
// GitHub, filter=latest returns only the jobs of a run's latest attempt.
function answerGitHub(url, runs) {
  const { pathname, searchParams } = new URL(url, 'http://localhost');
  const prefix = '/repos/octadecimal/slotbench/actions';
  if (pathname === `${prefix}/runs/${CURRENT_RUN}`) return { id: CURRENT_RUN, workflow_id: WORKFLOW };
  const size = Number(searchParams.get('per_page'));
  const start = (Number(searchParams.get('page')) - 1) * size;
  if (pathname === `${prefix}/workflows/${WORKFLOW}/runs`) {
    assert.equal(searchParams.get('branch'), 'main');
    assert.equal(searchParams.get('event'), 'push');
    const matching = runs.filter((run) => run.head_sha === searchParams.get('head_sha'));
    return {
      total_count: matching.length,
      workflow_runs: matching.slice(start, start + size).map(({ jobs: _, ...run }) => run),
    };
  }
  const run = runs.find(({ id }) => pathname === `${prefix}/runs/${id}/jobs`);
  assert.ok(run, `unexpected GitHub API request ${url}`);
  assert.equal(searchParams.get('filter'), 'latest');
  const latest = Math.max(...run.jobs.map((job) => job.run_attempt));
  const jobs = run.jobs.filter((job) => job.run_attempt === latest);
  return { total_count: jobs.length, jobs: jobs.slice(start, start + size) };
}

const apiEnv = {
  GITHUB_API_URL: 'http://localhost', GITHUB_REPOSITORY: 'octadecimal/slotbench',
  GITHUB_RUN_ID: String(CURRENT_RUN), GH_TOKEN: 'test-token',
};

test('a commit counts as passing only when one run passed check and release in its latest attempt', async () => {
  const sha = 'a'.repeat(40);
  const find = (runs) => findPassingRun(sha, {
    env: apiEnv,
    request: async (url, { headers }) => {
      assert.equal(headers.authorization, 'Bearer test-token');
      return Response.json(answerGitHub(url, runs));
    },
  });
  const both = [passed('check'), passed('release')];
  const manyJobs = Array.from({ length: 150 }, (_, index) => passed(`job ${index}`));

  assert.equal(await find([pushRun(1, sha, both)]), 1);
  // A later failure, such as the public check, does not undo the proof.
  assert.equal(await find([pushRun(1, sha, [...both, ended('deploy', 'failure')])]), 1);
  // A partial rerun lists carried-over jobs again under the new attempt.
  assert.equal(await find([pushRun(1, sha, [
    ended('check', 'failure'), passed('release'), passed('check', 2), passed('release', 2),
  ])]), 1);
  // The jobs sit on the second page.
  assert.equal(await find([pushRun(1, sha, [...manyJobs, ...both])]), 1);
  // Another run for the same commit meets the whole rule by itself.
  assert.equal(await find([pushRun(1, sha, [ended('check', 'failure'), passed('release')]), pushRun(2, sha, both)]), 2);

  for (const [name, runs] of Object.entries({
    'no run': [],
    'check failed but release uploaded': [pushRun(1, sha, [ended('check', 'failure'), passed('release')])],
    'release failed': [pushRun(1, sha, [passed('check'), ended('release', 'failure')])],
    'docs-only run': [pushRun(1, sha, [passed('check'), ended('release', 'skipped')])],
    'full rerun passed only check': [pushRun(1, sha, [...both, passed('check', 2), ended('release', 'skipped', 2)])],
    'full rerun failed check': [pushRun(1, sha, [...both, ended('check', 'failure', 2), passed('release', 2)])],
    'full rerun still running': [pushRun(1, sha, [...both, { ...passed('release', 2) }])],
    'jobs lag behind a new attempt': [pushRun(1, sha, both, { run_attempt: 2 })],
    'unfinished check': [pushRun(1, sha, [{ ...passed('check'), status: 'in_progress', conclusion: null }, passed('release')])],
    'halves from two runs': [
      pushRun(1, sha, [passed('check'), ended('release', 'skipped')]),
      pushRun(2, sha, [ended('check', 'failure'), passed('release')]),
    ],
    'duplicate job names': [pushRun(1, sha, [...both, passed('check')])],
    'another event': [pushRun(1, sha, both, { event: 'workflow_dispatch' })],
    'another branch': [pushRun(1, sha, both, { head_branch: 'feature' })],
    'another workflow': [pushRun(1, sha, both, { workflow_id: 78 })],
  })) {
    await assert.rejects(find(runs), /No run of this workflow on main passed/, name);
  }
});

test('any doubtful GitHub API answer is an error, never a passing run', async () => {
  const sha = 'a'.repeat(40);
  const runs = [pushRun(1, sha, [passed('check'), passed('release')])];
  const find = (change, { env = apiEnv, commit = sha } = {}) => findPassingRun(commit, {
    env,
    request: async (url) => change(url, answerGitHub(url, runs)),
  });
  const same = async (_, body) => Response.json(body);
  assert.equal(await find(same), 1);
  for (const part of [`/runs/${CURRENT_RUN}`, `/workflows/${WORKFLOW}/runs`, '/runs/1/jobs']) {
    const only = (answer) => (url, body) => (url.split('?')[0].endsWith(part) ? answer(body) : Response.json(body));
    for (const [name, answer] of Object.entries({
      'HTTP error': () => new Response('{}', { status: 502 }),
      'rate limit': () => new Response('{}', { status: 403 }),
      'not JSON': () => new Response('<html>'),
      'empty object': () => Response.json({}),
      null: () => Response.json(null),
      'network failure': () => { throw new TypeError('fetch failed'); },
    })) {
      await assert.rejects(find(only(answer)), Error, `${part}: ${name}`);
    }
  }
  for (const part of ['/jobs', `/workflows/${WORKFLOW}/runs`]) {
    // A list that promises more than its pages hold is incomplete.
    await assert.rejects(
      find((url, body) => Response.json(url.split('?')[0].endsWith(part) ? { ...body, total_count: 102 } : body)),
      /incomplete/,
      part,
    );
  }
  // A run and its jobs that agree on a missing or invalid attempt prove nothing.
  for (const attempt of [undefined, null, 0, -1, 1.5, '1']) {
    const replace = (items) => items?.map((item) => ({ ...item, run_attempt: attempt }));
    await assert.rejects(
      find(async (_, body) => Response.json({ ...body, workflow_runs: replace(body.workflow_runs), jobs: replace(body.jobs) })),
      /No run of this workflow on main passed/,
      `run_attempt ${attempt}`,
    );
  }
  for (const name of Object.keys(apiEnv)) {
    await assert.rejects(find(same, { env: { ...apiEnv, [name]: '' } }), /are required/, name);
  }
  await assert.rejects(find(same, { commit: 'main' }), /full commit SHA/);
});

test('a push to main skips Rust only when nothing but listed paths differ from a confirmed live release', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-changes-rust-'));
  const repoDir = join(dir, 'repo');
  mkdirSync(repoDir);
  const git = (...args) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' }).trim();
  const commit = (files, subject = 'test: change') => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repoDir, path)), { recursive: true });
      writeFileSync(join(repoDir, path), content);
    }
    git('add', '-A');
    git('commit', '-qm', subject);
    return git('rev-parse', 'HEAD');
  };
  const studio = (content) => commit({ 'apps/emotiona/studio/src/main.tsx': `${content}\n` });
  const rust = (content) => commit({ 'apps/emotiona/api/src/lib.rs': `${content}\n` });

  let live = '';
  let runs = [];
  let apiStatus = 200;
  let apiRequests = 0;
  const server = createServer((req, res) => {
    if (req.url === '/api/health') {
      res.writeHead(live ? 200 : 503);
      res.end(JSON.stringify({ status: 'ok', release: live }));
      return;
    }
    apiRequests++;
    res.writeHead(apiStatus, { 'content-type': 'application/json' });
    res.end(JSON.stringify(answerGitHub(req.url, runs)));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const output = join(dir, 'output');
  const start = (command, args, env) => new Promise((done, reject) => {
    writeFileSync(output, '');
    const child = spawn(command, args, { cwd: repoDir, env: {
      ...process.env, ...apiEnv, GITHUB_API_URL: origin, GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main',
      DEPLOY_ENABLED: 'true', GITHUB_SHA: git('rev-parse', 'HEAD'), ...env,
    } });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (status) => done({ status, stderr }));
  });
  const classify = async (env = {}) => {
    const { status, stderr } = await start(bash, [script], {
      BASE_SHA: git('rev-parse', 'HEAD^'), PR_HEAD_SHA: '', GITHUB_OUTPUT: output.replaceAll('\\', '/'), PUBLIC_URL: origin, ...env,
    });
    assert.equal(status, 0, stderr);
    const { base_sha: _, ...flags } = parseOutputs(readFileSync(output, 'utf8'));
    return flags;
  };
  const everything = {
    docs_only: 'false', rust_changed: 'true', deploy_changed: 'true', release_changed: 'true', rust_reference: '',
    version_state: 'off', packages_changed: 'false', mechanaria_changed: 'true',
  };
  const skipsRust = (reference) => ({ ...everything, rust_changed: 'false', rust_reference: reference });
  const confirm = (reference, env) => start(bash, [script, 'confirm-rust-skip', reference], env);

  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'core.autocrlf', 'false');
    const base = commit({
      'apps/emotiona/studio/src/main.tsx': 'one\n',
      'apps/emotiona/api/src/lib.rs': 'one\n',
      'libs/emotiona/contract/tests/fixtures/a.json': '{}\n',
      'docs/emotiona/reel-strips/v3/examples.json': '{}\n',
    });
    const confirmedRuns = [pushRun(1, base, [passed('check'), passed('release')])];
    live = base;
    runs = confirmedRuns;

    const first = studio('two');
    assert.deepEqual(await classify(), skipsRust(base), 'Studio-only push');
    assert.equal((await confirm(base)).status, 0, 'the check job agrees');
    // With everything else in order, each of these alone refuses the skip.
    for (const env of [
      { GITHUB_REF: 'refs/heads/other' }, { GITHUB_REF: '' }, { GITHUB_EVENT_NAME: 'workflow_dispatch' },
      { DEPLOY_ENABLED: '' }, { DEPLOY_ENABLED: 'false' },
    ]) {
      const { status, stderr } = await confirm(base, env);
      assert.equal(status, 1, JSON.stringify(env));
      assert.match(stderr, /only skipped on pushes to main with deployment enabled/, JSON.stringify(env));
    }

    // The pushed commit changed Rust, but the checkout is another, Studio-only commit.
    git('checkout', '-qb', 'pushed', base);
    const pushed = rust('pushed');
    git('checkout', '-q', 'main');
    for (const sha of [pushed, '', first.slice(0, 12)]) {
      assert.deepEqual(await classify({ GITHUB_SHA: sha }), everything, `HEAD is not GITHUB_SHA "${sha}"`);
      assert.equal((await confirm(base, { GITHUB_SHA: sha })).status, 1, `check refuses GITHUB_SHA "${sha}"`);
    }

    // The check job runs confirm-rust-skip itself and refuses a flag it cannot confirm.
    const jobs = (reference, env = {}) => start(process.execPath, [
      resolve('scripts/ci/check.mjs'), 'jobs', 'false', 'trusted', 'success', 'skipped', 'success', 'success', 'success',
      'success', 'success', 'skipped', 'success', 'false', 'true', 'true', 'push', reference, 'off',
    ], { PATH: `${dirname(bash)}${delimiter}${process.env.PATH}`, ...env });
    let result = await jobs(base);
    assert.equal(result.status, 0, result.stderr);
    for (const [reference, env] of [['', {}], [first, {}], [base, { DEPLOY_ENABLED: '' }], [base, { GH_TOKEN: '' }]]) {
      result = await jobs(reference, env);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Required CI jobs/);
    }

    // Anything in doubt runs everything, without failing the job.
    assert.deepEqual(await classify({ DEPLOY_ENABLED: '' }), everything, 'deployment disabled');
    assert.deepEqual(await classify({ GITHUB_REF: 'refs/heads/other' }), everything, 'another branch');
    assert.deepEqual(await classify({ GH_TOKEN: '' }), everything, 'no token');
    assert.deepEqual(await classify({ PUBLIC_URL: '' }), everything, 'no public URL');
    apiStatus = 500;
    assert.deepEqual(await classify(), everything, 'GitHub API error');
    apiStatus = 200;
    runs = [];
    assert.deepEqual(await classify(), everything, 'live release activated by hand');
    runs = [pushRun(1, base, [passed('check'), passed('release'), passed('check', 2), ended('release', 'skipped', 2)])];
    assert.deepEqual(await classify(), everything, 'full rerun passed only check');
    assert.notEqual((await confirm(base)).status, 0, 'check refuses an unconfirmed run');
    runs = confirmedRuns;
    live = '';
    assert.deepEqual(await classify(), everything, 'unreadable live release');
    live = first;
    assert.deepEqual(await classify(), everything, 'nothing differs from the live release');
    live = 'b'.repeat(40);
    assert.deepEqual(await classify(), everything, 'unknown live release');

    // A live release on another line of history is not an ancestor.
    git('checkout', '-qb', 'side', base);
    const side = studio('side');
    git('checkout', '-q', 'main');
    live = side;
    runs = [...confirmedRuns, pushRun(2, side, [passed('check'), passed('release')])];
    assert.deepEqual(await classify(), everything, 'live release is not an ancestor');
    assert.notEqual((await confirm(side)).status, 0, 'check refuses a commit that is not an ancestor');

    // A documentation push over an undeployed Studio change deploys without the Rust checks.
    live = base;
    runs = confirmedRuns;
    commit({ 'README.md': 'docs\n' });
    assert.deepEqual(await classify(), skipsRust(base), 'docs push over an undeployed Studio change');
    commit({
      'deploy/ci/a.sh': 'a\n', 'scripts/release/a.sh': 'a\n', 'libs/emotiona/consumer/src/a.ts': 'a\n', 'docs/a.svg': 'a\n',
    });
    assert.deepEqual(await classify(), skipsRust(base), 'every listed area');

    // A Rust commit that has not deployed, whether it failed or is waiting, keeps Rust on.
    rust('broken');
    const requestsBefore = apiRequests;
    assert.deepEqual(await classify(), everything, 'Rust push');
    studio('three');
    assert.deepEqual(await classify(), everything, 'Studio push after an undeployed Rust commit');
    assert.equal(apiRequests, requestsBefore, 'a Rust difference settles it without the API');
    assert.notEqual((await confirm(base)).status, 0, 'check refuses a changed Rust file');
    const deployedRust = git('rev-parse', 'HEAD');

    // Reverting that undeployed commit leaves Rust as the live release has it.
    rust('one');
    studio('four');
    assert.deepEqual(await classify(), skipsRust(base), 'Studio push after reverting an undeployed Rust commit');

    // Reverting a deployed Rust commit is a Rust change.
    live = deployedRust;
    runs = [pushRun(3, deployedRust, [passed('check'), passed('release')])];
    assert.deepEqual(await classify(), everything, 'Studio push after reverting a deployed Rust commit');

    // Reverting everything undeployed leaves no difference, which runs everything.
    git('checkout', '-qB', 'reverted', base);
    rust('undeployed');
    rust('one');
    live = base;
    runs = confirmedRuns;
    assert.deepEqual(await classify(), everything, 'revert back to the live release');

    for (const path of [
      'libs/emotiona/contract/tests/fixtures/a.json', 'docs/emotiona/reel-strips/v3/examples.json', 'new-area/file.txt',
      '.github/workflows/ci.yml', 'scripts/ci/changes.sh', 'Cargo.lock', 'package.json',
    ]) {
      git('checkout', '-qB', 'path', base);
      commit({ [path]: 'changed\n', 'apps/emotiona/studio/src/main.tsx': 'changed\n' });
      assert.deepEqual(await classify(), everything, path);
    }
    // A rename out of a crate counts both names.
    git('checkout', '-qB', 'path', base);
    git('mv', 'apps/emotiona/api/src/lib.rs', 'apps/emotiona/studio/src/lib.rs');
    commit({});
    assert.deepEqual(await classify(), everything, 'rename out of a crate');

    // A live release from before Emotiona moved has the old paths, so the move builds everything.
    const old = commit({ 'apps/studio/src/old.tsx': 'one\n' });
    live = old;
    runs = [pushRun(4, old, [passed('check'), passed('release')])];
    git('mv', 'apps/studio/src/old.tsx', 'apps/emotiona/studio/src/old.tsx');
    commit({});
    assert.deepEqual(await classify(), everything, 'the move out of the old Studio folder');
    studio('after the move');
    assert.deepEqual(await classify(), everything, 'Studio push while the live release is from before the move');
  } finally {
    await new Promise((done) => server.close(done));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('with the version rule on, only a counted push releases, and documents keep the short path while a deploy is outstanding', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-changes-version-'));
  const repoDir = join(dir, 'repo');
  mkdirSync(repoDir);
  const git = (...args) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' }).trim();
  const commit = (files) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repoDir, path)), { recursive: true });
      writeFileSync(join(repoDir, path), content);
    }
    git('add', '-A');
    git('commit', '-qm', 'test: change');
    return git('rev-parse', 'HEAD');
  };
  let live = '';
  let runs = [];
  const server = createServer((req, res) => {
    if (req.url === '/api/health') {
      res.writeHead(live ? 200 : 503);
      res.end(JSON.stringify({ status: 'ok', release: live }));
    } else {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answerGitHub(req.url, runs)));
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const output = join(dir, 'output');
  const summary = join(dir, 'summary');
  const classify = (env = {}) => new Promise((done, reject) => {
    writeFileSync(output, '');
    writeFileSync(summary, '');
    const child = spawn(bash, [script], { cwd: repoDir, env: {
      ...process.env, ...apiEnv, GITHUB_API_URL: origin, GITHUB_SERVER_URL: 'https://github.test', PUBLIC_URL: origin,
      GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main', DEPLOY_ENABLED: 'true',
      GITHUB_SHA: git('rev-parse', 'HEAD'), BASE_SHA: git('rev-parse', 'HEAD^'), PR_HEAD_SHA: '',
      GITHUB_OUTPUT: output.replaceAll('\\', '/'), GITHUB_STEP_SUMMARY: summary.replaceAll('\\', '/'), ...env,
    } });
    let log = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { log += chunk; });
    child.on('error', reject);
    child.on('close', (status) => done({
      status, log, summary: readFileSync(summary, 'utf8'), ...parseOutputs(readFileSync(output, 'utf8')),
    }));
  });
  const expectFlags = (result, expected, name) => {
    assert.equal(result.status, 0, `${name}: ${result.log}`);
    assert.deepEqual(Object.fromEntries(Object.keys(expected).map((key) => [key, result[key]])), expected, name);
  };

  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'core.autocrlf', 'false');
    const app = 'apps/emotiona/studio/src/main.tsx';
    const before = commit({ [app]: 'one\n', 'README.md': 'one\n' });
    commit({ 'README.md': 'two\n' });

    // Rule off: documents take the short path only when nothing waits to deploy, as before.
    live = before;
    expectFlags(await classify(), { docs_only: 'true', version_state: 'off', packages_changed: 'false' }, 'documents, rule off');
    commit({ [app]: 'two\n' });
    commit({ 'README.md': 'three\n' });
    expectFlags(await classify(), { docs_only: 'false', version_state: 'off' }, 'documents over an outstanding deploy, rule off');

    // A Windows checkout can have CRLF line endings, which changes.sh rejects as trailing whitespace.
    const rule = readFileSync(resolve(rulePath), 'utf8').replaceAll('\r\n', '\n');
    const move = commit({ [rulePath]: rule, 'apps/emotiona/runtime-packages.json': '[]\n' });
    expectFlags(await classify(), { docs_only: 'false', version_state: 'counted', packages_changed: 'true' }, 'the commit that adds the rule');

    // App change A fails to deploy, then documents and the site change.
    live = move;
    const a = commit({ [app]: 'three\n' });
    expectFlags(await classify(), { docs_only: 'false', version_state: 'counted', packages_changed: 'false' }, 'app change');
    runs = [
      pushRun(41, a, [passed('check'), passed('release'), ended('deploy_dev', 'failure')], { status: 'completed' }),
      ...Array.from({ length: 150 }, (_, index) => pushRun(100 + index, 'c'.repeat(40), [passed('check')], { status: 'completed' })),
    ];
    const link = `App change ${a} is not live yet; dev runs ${move}. Re-run its CI run to deploy it: https://github.test/octadecimal/slotbench/actions/runs/41`;
    commit({ 'README.md': 'four\n' });
    let result = await classify();
    expectFlags(result, {
      docs_only: 'true', rust_changed: 'false', deploy_changed: 'false', release_changed: 'false', version_state: 'uncounted',
    }, 'documents over an outstanding deploy, rule on');
    assert.ok(result.log.includes(`::warning::${link}`), result.log);
    assert.equal(result.summary, `${link}\n\n`);

    commit({ 'apps/site/src/main.ts': 'one\n', 'pnpm-lock.yaml': 'two\n' });
    result = await classify();
    expectFlags(result, { docs_only: 'false', version_state: 'uncounted', packages_changed: 'true' }, 'site change');
    assert.ok(result.log.includes(`::warning::${link}`), result.log);

    // The re-run deployed A, so nothing waits. Without a live release, only a warning is possible.
    live = a;
    result = await classify();
    expectFlags(result, { version_state: 'uncounted' }, 'site change after the re-run');
    assert.doesNotMatch(result.log, /not live yet|::warning::/);
    live = '';
    commit({ 'README.md': 'five\n' });
    result = await classify();
    expectFlags(result, { docs_only: 'true', version_state: 'uncounted' }, 'documents with an unreadable live release, rule on');
    assert.match(result.log, /::warning::Cannot read the live release/);
    live = move;
    result = await classify({ DEPLOY_ENABLED: '' });
    assert.doesNotMatch(result.log, /::warning::/, 'deployment disabled');
    // A failed lookup still names the change, and never fails the job.
    result = await classify({ GH_TOKEN: '' });
    assert.equal(result.status, 0, result.log);
    assert.ok(result.log.includes(`::warning::App change ${a} is not live yet`), result.log);

    // The check job judges the commit again.
    const jobs = (release, state, site = 'success') => spawnSync(process.execPath, [
      resolve('scripts/ci/check.mjs'), 'jobs', 'false', 'regular', 'success', 'success', 'skipped', 'success', 'success',
      'success', release, 'skipped', site, 'true', 'true', 'true', 'push', '', state,
    ], { cwd: repoDir, encoding: 'utf8' });
    assert.equal(jobs('skipped', 'uncounted').status, 0);
    for (const site of ['failure', 'cancelled', 'skipped', '']) {
      assert.match(jobs('skipped', 'uncounted', site).stderr, /Required CI jobs/, `site ${site}`);
    }
    assert.match(jobs('success', 'uncounted').stderr, /Required CI jobs/);
    assert.match(jobs('success', 'counted').stderr, /reported version state "counted", but this commit is uncounted/);
    assert.match(jobs('skipped', '').stderr, /reported version state ""/);
    git('checkout', '-q', a);
    assert.equal(jobs('success', 'counted').status, 0);
    assert.match(jobs('skipped', 'counted').stderr, /Required CI jobs/);
    assert.match(jobs('skipped', 'uncounted').stderr, /this commit is counted/);
    git('checkout', '-q', 'main');

    // The revert removes the rule file, and with it the package list check.
    git('revert', '--no-edit', move);
    expectFlags(await classify(), { docs_only: 'false', version_state: 'counted', packages_changed: 'false' }, 'revert of the move');
    commit({ [rulePath]: '{' });
    result = await classify();
    assert.notEqual(result.status, 0, 'a broken rule file fails the job');
  } finally {
    await new Promise((done) => server.close(done));
    rmSync(dir, { recursive: true, force: true });
  }
});

// Pushes that add no version run no deploy job, so the last activation can be older than
// the 100 runs that deploy.sh reads. The live release then decides. If that can't be read
// either, the run goes ahead, and the server refuses an older release with exit 66. These
// cases cover that refusal:
// - case_ordering_guard_refuses_older_and_preserves_on_failure in deploy/vps/test-activate-release.sh
// - "order: server refuses older release (exit 66) skips cleanly with warning" in deploy/ci/test-deploy.sh
test('deploy order holds after more than 100 runs without a deploy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-deploy-order-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const [live, older, current] = ['a', 'b', 'c'].map((digit) => digit.repeat(40));
  const stub = (name, body) => writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}`, { mode: 0o755 });
  const runLines = Array.from({ length: 100 }, (_, index) =>
    `${1000 + index} ${String(index).padStart(40, '0')} completed 2026-12-25T00:00:00Z`).join('\n');
  writeFileSync(join(dir, 'runs'), `100\n${runLines}\n`);
  stub('gh', `case "$2" in
  */workflows/77/runs*'&page=1') cat "$STUB_DIR/runs" ;;
  */runs/900) echo 77 ;;
  */jobs*) echo 12 ;; # Twelve jobs, none with a marker step.
  */compare/${current}...${live}) echo behind ;;
  */compare/${older}...${live}) echo ahead ;;
  *) echo "unexpected request $2" >&2; exit 1 ;;
esac
`);
  stub('curl', `[[ -z "\${HEALTH_DOWN:-}" ]] || exit 22
printf '{"status":"ok","release":"${live}"}'\n`);
  const output = join(dir, 'output');
  const deploy = resolve('deploy/ci/deploy.sh').replaceAll('\\', '/');
  const checkOrder = (sha, env = {}) => {
    writeFileSync(output, '');
    const result = spawnSync(bash, ['-c', 'PATH="$(cd "$STUB_DIR/bin" && pwd):$PATH" exec bash "$1" current', 'bash', deploy], { encoding: 'utf8', env: {
      ...process.env, STUB_DIR: dir.replaceAll('\\', '/'),
      DEPLOY_INSTANCE: 'dev', GITHUB_SHA: sha, GITHUB_REPOSITORY: 'octadecimal/slotbench', GITHUB_RUN_ID: '900',
      GITHUB_OUTPUT: output.replaceAll('\\', '/'), ...env,
    } });
    assert.equal(result.status, 0, result.stderr);
    return { log: result.stdout, warnings: result.stderr, output: readFileSync(output, 'utf8') };
  };
  try {
    assert.equal(checkOrder(current).output, 'ok=true\n', 'a newer app change deploys');
    const skipped = checkOrder(older);
    assert.equal(skipped.output, '', 'an older app change never replaces the live release');
    assert.match(skipped.log, new RegExp(`the active release ${live} is newer`));
    const unknown = checkOrder(older, { HEALTH_DOWN: '1' });
    assert.equal(unknown.output, 'ok=true\n', 'with no marker and no live release, only the server can refuse an older one');
    assert.match(unknown.log, /No earlier activation found in the recent runs/);
    assert.match(unknown.warnings, /::warning::Cannot read the release from/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the mechanaria job runs for what Mechanaria reads, and not for what only Emotiona does', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-changes-mechanaria-'));
  const repo = join(dir, 'repo');
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  const commit = (...paths) => {
    for (const path of paths) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), `${paths.length} changed\n`);
    }
    git('add', '-A');
    git('commit', '-qm', 'test: change');
    return git('rev-parse', 'HEAD');
  };
  const flag = (event, base, head) => {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const result = spawnSync(bash, [script], { cwd: repo, encoding: 'utf8', env: {
      ...process.env, GITHUB_EVENT_NAME: event, BASE_SHA: base, PR_HEAD_SHA: head, DEPLOY_ENABLED: '',
      GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_OUTPUT: output.replaceAll('\\', '/'),
    } });
    assert.equal(result.status, 0, result.stderr);
    return parseOutputs(readFileSync(output, 'utf8')).mechanaria_changed;
  };
  try {
    mkdirSync(repo);
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'core.autocrlf', 'false');
    const base = commit('README.md', 'libs/mechanaria/moving.ts');
    const pull = (change) => {
      git('checkout', '-qB', 'pr', base);
      const head = change();
      git('checkout', '-qB', 'merged', base);
      git('merge', '--no-ff', '-qm', 'merge', 'pr');
      return flag('pull_request', base, head);
    };
    for (const paths of [
      ['libs/mechanaria/engine/core/src/contract/index.ts'],
      ['apps/mechanaria/client/src/main.ts'],
      ['libs/mechanaria/tools/src/eslint.ts'],
      ['libs/mechanaria/modules/reels/frontend/package.json', 'pnpm-lock.yaml'],
      ['libs/shared/emotiona-consumer/src/index.ts'],
      ['apps/emotiona/studio/src/main.tsx', 'libs/mechanaria/tools/src/eslint.ts'],
      ['pnpm-lock.yaml'], ['package.json'], ['nx.json'], ['.nvmrc'], ['new-area/file.txt'],
      ['scripts/ci/changes.sh'], ['.github/workflows/ci.yml'],
    ]) {
      assert.equal(pull(() => commit(...paths)), 'true', paths.join(', '));
    }
    for (const paths of [
      ['apps/emotiona/studio/src/main.tsx'], ['apps/emotiona/api/src/lib.rs'], ['libs/emotiona/core/src/lib.rs'],
      ['apps/site/src/index.ts'],
      ['deploy/vps/install.sh'], ['scripts/release/build.sh'], ['Cargo.toml', 'Cargo.lock'], ['rust-toolchain.toml'],
      ['docs/emotiona/reel-strips/v3/base.json'],
      ['libs/mechanaria/AGENTS.md', 'docs/plans/mechanaria-engine.md'],
    ]) {
      assert.equal(pull(() => commit(...paths)), 'false', paths.join(', '));
    }
    // A file that leaves Mechanaria still changes it.
    assert.equal(pull(() => {
      mkdirSync(join(repo, 'apps/emotiona'), { recursive: true });
      git('mv', 'libs/mechanaria/moving.ts', 'apps/emotiona/moving.ts');
      git('commit', '-qm', 'test: move');
      return git('rev-parse', 'HEAD');
    }), 'true');

    git('checkout', '-q', 'main');
    commit('apps/emotiona/studio/src/main.tsx');
    assert.equal(flag('push', base, ''), 'true');
    assert.equal(flag('workflow_dispatch', base, ''), 'true');
    const code = git('rev-parse', 'HEAD');
    commit('docs/guide.md');
    assert.equal(flag('push', code, ''), 'false');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
