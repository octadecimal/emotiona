import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { browserShards, checkBrowser, checkJobs as checkEveryJob, checkMechanaria, checkShardJobs, selectWorkspace, skipExceptions } from './check.mjs';

const siteIndex = 10;
// Gives the site job the result its path needs, so that only the other jobs decide.
// The site tests below pass their own.
function checkJobs(...results) {
  return checkEveryJob(...results.toSpliced(siteIndex, 0, results[0] === 'true' ? 'skipped' : 'success'));
}

test('only configured protected main pushes in Emotiona select the trusted workspace', () => {
  const trusted = {
    CACHE_CONFIGURED: 'true',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REPOSITORY: 'octadecimal/slotbench',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
  };
  assert.equal(selectWorkspace('false', trusted), 'trusted');
  assert.equal(selectWorkspace('true', trusted), 'none');
  for (const overrides of [
    { CACHE_CONFIGURED: 'false' },
    { CACHE_CONFIGURED: undefined },
    { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/42/merge' },
    { GITHUB_EVENT_NAME: 'pull_request_target' },
    { GITHUB_REPOSITORY: 'fork/emotiona' },
    { GITHUB_REF: 'refs/heads/feature' },
    { GITHUB_REF_PROTECTED: 'false' },
  ]) {
    assert.equal(selectWorkspace('false', { ...trusted, ...overrides }), 'regular');
  }
  assert.throws(() => selectWorkspace('', trusted), /docs_only/);
});

test('required check accepts successful code jobs, scoped PR paths, and the docs-only skip path', () => {
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'true', 'true', 'true', 'push');
  checkJobs('false', 'trusted', 'success', 'skipped', 'success', 'success', 'success', 'success', 'success', 'skipped', 'true', 'true', 'true', 'push');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'skipped', 'success', 'false', 'false', 'false', 'pull_request');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'skipped', 'success', 'false', 'true', 'false', 'pull_request');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'skipped', 'true', 'false', 'true', 'pull_request');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'skipped', 'true', 'false', 'false', 'pull_request');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'skipped', 'false', 'false', 'true', 'pull_request');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'true', 'true', 'true', 'pull_request');
  checkJobs('true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'false', 'false', 'false', 'pull_request');
  checkJobs('true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'false', 'false', 'false', 'push');
});

test('required check rejects missing or non-successful code jobs and invalid docs-only results', () => {
  for (const args of [
    ['false', 'regular', 'success', 'success', 'skipped', 'failure'],
    ['false', 'trusted', 'success', 'skipped', 'success', 'cancelled'],
    ['false', 'regular', 'success', 'success', 'skipped', 'skipped'],
    ['false', 'trusted', 'success', 'skipped', 'success', undefined],
    ['false', 'regular', 'success', 'skipped', 'success', 'success'],
    ['false', 'trusted', 'success', 'skipped', 'failure', 'success'],
    ['false', 'trusted', 'success', 'skipped', 'skipped', 'success'],
    ['false', 'trusted', 'success', 'success', 'success', 'success'],
    ['false', 'none', 'success', 'skipped', 'skipped', 'success'],
    ['false', '', 'success', 'success', 'skipped', 'success'],
    ['true', 'none', 'success', 'failure', 'skipped', 'skipped'],
    ['true', 'none', 'success', 'skipped', 'success', 'skipped'],
    ['true', 'none', 'failure', 'skipped', 'skipped', 'skipped'],
    ['true', 'trusted', 'success', 'skipped', 'success', 'skipped'],
    ['', 'regular', 'success', 'success', 'skipped', 'success'],
  ]) {
    const expected = args[0] === 'true' ? 'skipped' : 'success';
    const flag = args[0] === 'true' ? 'false' : 'true';
    assert.throws(
      () => checkJobs(...args, expected, expected, expected, 'skipped', flag, flag, flag, 'push'),
      /Required CI jobs/,
      args.join(', '),
    );
  }
});

test('required check rejects failures in each parallel prerequisite', () => {
  for (const index of [6, 7, 8]) {
    const results = ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'true', 'true', 'true', 'push'];
    results[index] = 'failure';
    assert.throws(() => checkJobs(...results), /Required CI jobs/);
  }
});

test('required check enforces explicit change flags, deploy_checks gating, and non-PR defense-in-depth', () => {
  for (const args of [
    // Missing or non-boolean flags
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', '', 'true', 'true', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'true', undefined, 'true', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'true', 'true', 'yes', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'true', 'true', 'true', ''],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'true', 'true', 'true', undefined],
    // deploy_checks mismatches deploy_changed
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'skipped', 'success', 'false', 'true', 'false', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'skipped', 'success', 'false', 'false', 'false', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'failure', 'success', 'skipped', 'success', 'false', 'false', 'false', 'pull_request'],
    // Non-PR non-docs runs must not have any false change flags
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'false', 'true', 'true', 'push'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'skipped', 'true', 'false', 'true', 'push'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'true', 'true', 'false', 'push'],
    ['false', 'trusted', 'success', 'skipped', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'false', 'false', 'false', 'push'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'skipped', 'success', 'false', 'false', 'false', 'workflow_dispatch'],
    // docs_only=true must not have true flags
    ['true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'true', 'false', 'false', 'pull_request'],
    ['true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'false', 'true', 'false', 'pull_request'],
    ['true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'false', 'false', 'true', 'push'],
  ]) {
    assert.throws(() => checkJobs(...args), /Required CI jobs/, args.join(', '));
  }
});

test('required check accepts skipped Rust on a push only when it confirmed the skip itself', () => {
  const args = ['false', 'trusted', 'success', 'skipped', 'success', 'success', 'success', 'success', 'success', 'skipped'];
  checkJobs(...args, 'false', 'true', 'true', 'push', true);
  for (const [flags, event, confirmed] of [
    [['false', 'true', 'true'], 'push', false],
    [['false', 'true', 'true'], 'push', undefined],
    [['false', 'true', 'true'], 'push', 'true'],
    [['false', 'true', 'true'], 'workflow_dispatch', true],
    [['false', 'false', 'true'], 'push', true],
    [['false', 'true', 'false'], 'push', true],
    [['true', 'false', 'true'], 'push', true],
    [['true', 'true', 'false'], 'push', true],
  ]) {
    assert.throws(() => checkJobs(...args, ...flags, event, confirmed), /Required CI jobs/, `${flags} ${event} ${confirmed}`);
  }
  // deploy_checks and release still have to pass.
  for (const index of [6, 8]) {
    const results = [...args];
    results[index] = 'skipped';
    assert.throws(() => checkJobs(...results, 'false', 'true', 'true', 'push', true), /Required CI jobs/);
  }
});

test('required check wants a release from a counted push and none from an uncounted one', () => {
  const push = (release, state, rustConfirmed = false) => checkJobs(
    'false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', release, 'skipped',
    rustConfirmed ? 'false' : 'true', 'true', 'true', 'push', rustConfirmed, state,
  );
  for (const state of ['off', 'counted']) {
    push('success', state);
    for (const release of ['skipped', 'failure', 'cancelled', undefined]) {
      assert.throws(() => push(release, state), /Required CI jobs/, `${state} ${release}`);
    }
  }
  push('skipped', 'uncounted');
  push('skipped', 'uncounted', true);
  for (const release of ['success', 'failure', 'cancelled', undefined]) {
    assert.throws(() => push(release, 'uncounted'), /Required CI jobs/, `uncounted ${release}`);
  }
  for (const state of ['', 'on', null]) assert.throws(() => push('success', state), /Required CI jobs/, `state ${state}`);

  // A counted push never takes the short path. Without the rule, documents still do.
  const documents = (event, state) => checkJobs(
    'true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'false', 'false', 'false', event, false, state,
  );
  documents('push', 'off');
  documents('push', 'uncounted');
  documents('pull_request', 'uncounted');
  assert.throws(() => documents('push', 'counted'), /Required CI jobs/);

  // A pull request rehearses the release whether or not it will count.
  const pull = (release, preview, releaseChanged, state) => checkJobs(
    'false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', release, preview, 'false', 'false', releaseChanged, 'pull_request', false, state,
  );
  for (const state of ['off', 'counted', 'uncounted']) {
    pull('success', 'skipped', 'true', state);
    pull('skipped', 'success', 'false', state);
    assert.throws(() => pull('skipped', 'skipped', 'true', state), /Required CI jobs/, state);
  }
});

test('required check wants the site job on every path except documents', () => {
  const paths = {
    'pull request': ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'true', 'true', 'true', 'pull_request', false, 'uncounted'],
    'Studio-only pull request': ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'skipped', 'success', 'false', 'false', 'false', 'pull_request', false, 'counted'],
    'counted push': ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'true', 'true', 'true', 'push', false, 'counted'],
    'uncounted push': ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'skipped', 'skipped', 'true', 'true', 'true', 'push', false, 'uncounted'],
    'documents': ['true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'false', 'false', 'false', 'push', false, 'uncounted'],
  };
  for (const [name, results] of Object.entries(paths)) {
    const check = (site) => checkEveryJob(...results.toSpliced(siteIndex, 0, site));
    const expected = name === 'documents' ? 'skipped' : 'success';
    check(expected);
    for (const site of ['success', 'failure', 'cancelled', 'skipped', '', undefined].filter((result) => result !== expected)) {
      assert.throws(() => check(site), /Required CI jobs/, `${name}: site ${site}`);
    }
  }
});

test('ci.yml runs the site apart from Emotiona, without a deploy or a Cloudflare credential', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const job = (name) => {
    const block = workflow.split(new RegExp(`^  ${name}:\\n`, 'm'))[1]?.split(/^  [A-Za-z0-9_-]+:\n/m)[0];
    assert.ok(block, `expected job ${name} in .github/workflows/ci.yml`);
    return block.replace(/^ *#.*\n/gm, '');
  };
  const site = job('site');
  assert.match(site, /^    needs: hygiene$/m);
  assert.match(site, /^    if: needs\.hygiene\.outputs\.docs_only == 'false'$/m);
  assert.match(site, /corepack pnpm check:site$/m);
  assert.match(site, /nx run site:e2e$/m);
  assert.doesNotMatch(site, /secrets\.|vars\.|environment:|id-token|continue-on-error/);
  assert.match(job('check'), /^    needs: \[[^\]]*\bsite\]$/m);
  assert.match(job('check'), /^          SITE: \$\{\{ needs\.site\.result \}\}$/m);
  assert.match(job('check'), /"\$RELEASE_STUDIO_PREVIEW" "\$SITE" "\$RUST_CHANGED"/);
  // Emotiona's jobs neither wait for the site nor repeat its checks.
  assert.equal(workflow.match(/^    needs:.*\bsite\b.*$/gm).length, 1);
  assert.doesNotMatch(job('workspace'), /pnpm check$|site/m);
  assert.doesNotMatch(workflow, /\bcf (?:deploy|auth)\b|wrangler|CLOUDFLARE_/i);
});

test('required check enforces release and release_studio_preview mutual exclusivity', () => {
  for (const args of [
    // docs_only=true requires both release jobs to be skipped
    ['true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'success', 'skipped', 'false', 'false', 'false', 'pull_request'],
    ['true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'success', 'false', 'false', 'false', 'pull_request'],
    ['true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'failure', 'false', 'false', 'false', 'push'],
    // Studio-only PR requires release=skipped and release_studio_preview=success
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'skipped', 'false', 'false', 'false', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'success', 'false', 'false', 'false', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'skipped', 'skipped', 'false', 'false', 'false', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'skipped', 'failure', 'false', 'false', 'false', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'skipped', 'cancelled', 'false', 'false', 'false', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'skipped', undefined, 'false', 'false', 'false', 'pull_request'],
    // Deploy-only PR also uses release_studio_preview
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'false', 'true', 'false', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'skipped', 'skipped', 'false', 'true', 'false', 'pull_request'],
    // Rust or release-input PRs require release=success and release_studio_preview=skipped
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'skipped', 'success', 'true', 'false', 'true', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'success', 'true', 'false', 'true', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'skipped', 'success', 'false', 'false', 'true', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'failure', 'false', 'false', 'true', 'pull_request'],
    // Push to main always requires release=success and release_studio_preview=skipped
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'skipped', 'success', 'true', 'true', 'true', 'push'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'success', 'true', 'true', 'true', 'push'],
    ['false', 'trusted', 'success', 'skipped', 'success', 'success', 'success', 'success', 'skipped', 'success', 'true', 'true', 'true', 'push'],
    ['false', 'trusted', 'success', 'skipped', 'success', 'success', 'success', 'success', 'success', 'failure', 'true', 'true', 'true', 'push'],
  ]) {
    assert.throws(() => checkJobs(...args), /Required CI jobs/, args.join(', '));
  }
});

test('ci.yml workflow contract keeps release clean from source and isolates release_studio_preview to Studio-only PRs', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const jobBlock = (name) => {
    const match = workflow.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [A-Za-z0-9_-]+:\\n|(?![\\s\\S]))`, 'm'));
    assert.ok(match, `expected job ${name} in .github/workflows/ci.yml`);
    return match[1].replace(/^[ \t]*#.*$/gm, '');
  };

  const release = jobBlock('release');
  assert.match(release, /^    needs:\s*hygiene$/m);
  assert.doesNotMatch(release, /\bbrowser_api\b/);
  assert.doesNotMatch(release, /--studio-only/);
  assert.match(
    release,
    /if:\s*\$\{\{\s*!cancelled\(\)\s*&&\s*needs\.hygiene\.result == 'success'\s*&&\s*needs\.hygiene\.outputs\.docs_only == 'false'\s*&&\s*\(github\.event_name != 'pull_request'\s*&&\s*needs\.hygiene\.outputs\.version_state != 'uncounted'\s*\|\|\s*github\.event_name == 'pull_request'\s*&&\s*\(needs\.hygiene\.outputs\.rust_changed != 'false'\s*\|\|\s*needs\.hygiene\.outputs\.release_changed != 'false'\)\)\s*\}\}/,
  );
  assert.match(release, /uses:\s*actions\/upload-artifact@/);

  const preview = jobBlock('release_studio_preview');
  assert.match(preview, /^    runs-on:\s*ubuntu-24\.04$/m);
  assert.match(preview, /^    timeout-minutes:\s*15$/m);
  assert.match(preview, /^    needs:\s*\[hygiene,\s*browser_api\]$/m);
  assert.match(preview, /^      BUILD_KIND:\s*preview$/m);
  assert.match(
    preview,
    /if:\s*\$\{\{\s*!cancelled\(\)\s*&&\s*needs\.hygiene\.result == 'success'\s*&&\s*needs\.browser_api\.result == 'success'\s*&&\s*github\.event_name == 'pull_request'\s*&&\s*needs\.hygiene\.outputs\.docs_only == 'false'\s*&&\s*needs\.hygiene\.outputs\.rust_changed == 'false'\s*&&\s*needs\.hygiene\.outputs\.release_changed == 'false'\s*\}\}/,
  );
  assert.doesNotMatch(preview, /actions\/upload-artifact/);
  assert.doesNotMatch(preview, /^    outputs:/m);
  assert.doesNotMatch(preview, /\brustc\b|\bgcc-13\b/);
  assert.match(preview, /needs\.hygiene\.outputs\.history-artifact-id/);
  assert.match(preview, /needs\.browser_api\.outputs\.artifact-id/);
  assert.match(preview, /bash scripts\/release\/test-smoke\.sh/);
  assert.match(preview, /bash scripts\/release\/build\.sh --studio-only \./);
  assert.match(preview, /bash scripts\/release\/reproducibility\.sh --studio-only \./);
  assert.match(preview, /bash scripts\/release\/package\.sh target\/release\/emotiona-api apps\/emotiona\/studio\/dist/);
  assert.match(preview, /node scripts\/release\/stamp\.ts verify/);
  assert.match(preview, /bash scripts\/release\/smoke\.sh/);

  const check = jobBlock('check');
  assert.match(check, /^    needs:\s*\[[^\]]*\brelease\b[^\]]*\brelease_studio_preview\b[^\]]*\]$/m);
  assert.match(check, /RELEASE_STUDIO_PREVIEW:\s*\$\{\{\s*needs\.release_studio_preview\.result\s*\}\}/);
  assert.match(check, /"\$RELEASE"\s+"\$RELEASE_STUDIO_PREVIEW"/);

  const deploy = jobBlock('deploy_dev');
  assert.doesNotMatch(workflow, /^  deploy:$/m);
  assert.deepEqual(workflow.match(/^    environment:.*$/gm), ['    environment: dev']);
  assert.match(deploy, /^    needs:\s*\[check,\s*release\]$/m);
  assert.doesNotMatch(deploy, /\brelease_studio_preview\b/);
  // An uncounted push skips release, so this also keeps it from deploying.
  assert.match(deploy, /needs\.release\.result == 'success'/);
});

test('ci.yml gives hygiene and check the same deployment switch and the read access to confirm a Rust skip', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const [hygiene, check] = ['hygiene', 'check'].map((name) => {
    const block = workflow.split(new RegExp(`^  ${name}:\\n`, 'm'))[1]?.split(/^  [A-Za-z0-9_-]+:\n/m)[0];
    assert.ok(block, `expected job ${name} in .github/workflows/ci.yml`);
    return block;
  });
  for (const job of [hygiene, check]) {
    assert.match(job, /^      actions: read$/m);
    assert.match(job, /^          fetch-depth: 0$/m);
    assert.match(job, /^          GH_TOKEN: \$\{\{ github\.token \}\}$/m);
  }
  // One value for both jobs, so pointing hygiene at another instance moves check too.
  assert.match(hygiene, /^          DEPLOY_ENABLED: &deploy-enabled \$\{\{ vars\.EMOTIONA_DEV_DEPLOY_ENABLED \}\}$/m);
  assert.match(hygiene, /^          PUBLIC_URL: https:\/\/dev\.emotiona\.app$/m);
  assert.match(check, /^          DEPLOY_ENABLED: \*deploy-enabled$/m);
  assert.match(hygiene, /^      rust_reference: \$\{\{ steps\.changes\.outputs\.rust_reference \}\}$/m);
  assert.match(check, /^          RUST_REFERENCE: \$\{\{ needs\.hygiene\.outputs\.rust_reference \}\}$/m);
  assert.match(hygiene, /^      version_state: \$\{\{ steps\.changes\.outputs\.version_state \}\}$/m);
  assert.match(check, /^          VERSION_STATE: \$\{\{ needs\.hygiene\.outputs\.version_state \}\}$/m);
  assert.match(check, /"\$GITHUB_EVENT_NAME" "\$RUST_REFERENCE" "\$VERSION_STATE"$/m);
});

test('ci.yml runs, names and verifies exactly the browser shards that the guard expects', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const only = (pattern) => {
    const matches = [...workflow.matchAll(pattern)];
    assert.equal(matches.length, 1, `expected one match for ${pattern} in .github/workflows/ci.yml`);
    return matches[0][1];
  };
  const shards = Array.from({ length: browserShards }, (_, index) => index + 1);
  assert.equal(only(/^        shard: \[(.*)\]$/gm), shards.join(', '));
  assert.equal(only(/^    name: browser \(\$\{\{ matrix\.shard \}\}\/(.*)\)$/gm), String(browserShards));
  assert.equal(only(/ --shard="\$SHARD\/(.*?)"/g), String(browserShards));
  assert.equal(
    only(/check\.mjs" browser studio-inventory\.json (.*)$/gm),
    shards.map((shard) => `studio-shard-${shard}.json`).join(' '),
  );
});

test('individual shard jobs must have a successful latest result, including after a partial rerun', () => {
  const job = (shard, attempt, conclusion) => ({
    name: `browser (${shard}/${browserShards})`, run_attempt: attempt, status: 'completed', conclusion,
  });
  const first = job(1, 1, 'success');
  const others = Array.from({ length: browserShards - 2 }, (_, index) => job(index + 3, 1, 'success'));
  const second = job(2, 1, 'success');
  checkShardJobs([...others, first, second, job(2, 2, 'success')]);
  checkShardJobs([...others, first, job(2, 2, 'success'), job(2, 1, 'failure')]);
  for (const conclusion of ['cancelled', 'skipped', 'failure', null]) {
    assert.throws(() => checkShardJobs([...others, first, second, job(2, 2, conclusion)]), /browser \(2\/\d\).*success/);
  }
  assert.throws(() => checkShardJobs([...others, first]), /browser \(2\/\d\).*missing/);
});

const setup = { project: 'setup', id: 'auth', status: 'passed', file: 'auth.setup.ts', title: 'sign in' };
const desktop = { project: 'desktop', id: 'shared', status: 'passed', file: 'tour.spec.ts', title: 'walk through' };
const phone = { ...desktop, project: 'narrow-phone' };
const phoneException = {
  ...phone,
  id: 'drag',
  file: 'drag.spec.ts',
  title: 'drags with a mouse',
  status: 'skipped',
  skipReason: 'The phone project exercises touch.',
};
skipExceptions.set(
  `${phoneException.project}:${phoneException.file}:${phoneException.title}`,
  phoneException.skipReason,
);
// One journey for each shard after the second.
const otherJourneys = Array.from({ length: browserShards - 2 }, (_, index) => ({ ...desktop, id: `shard-${index + 3}` }));
const otherShards = otherJourneys.map((journey) => [setup, journey]);
const inventory = [setup, desktop, phone, phoneException, ...otherJourneys];

test('browser guard compares exact IDs by project and accepts documented skips alongside executed journeys', () => {
  checkBrowser(inventory, [setup, desktop], [setup, phone, phoneException], ...otherShards);
});

test('browser guard rejects incomplete, duplicate, empty, skipped or failed shard results', () => {
  for (const [otherShard, diagnostic] of [
    [undefined, /Missing browser shard 2/],
    [[setup, phoneException], /no browser journeys passed/],
    [[setup, phone], /Missing browser test.*drag/],
    [[setup, desktop, phone, phoneException], /Duplicate browser test.*shared/],
    [[setup, { ...phone, id: 'different' }, phoneException], /Unexpected browser test.*different/],
    [[phone, phoneException], /setup test IDs/],
    [[setup, { ...phone, status: 'skipped' }, phoneException], /Unexpected skip/],
    [[setup, phone, { ...phoneException, skipReason: 'different reason' }], /Unexpected skip/],
    [[setup, { ...phone, status: 'failed' }, phoneException], /Browser test did not pass/],
  ]) {
    assert.throws(() => checkBrowser(inventory, [setup, desktop], otherShard, ...otherShards), diagnostic);
  }
  const complete = [[setup, desktop], [setup, phone, phoneException], ...otherShards];
  for (const shards of [complete.slice(0, -1), [...complete, [setup]]]) {
    assert.throws(() => checkBrowser(inventory, ...shards), /Expected \d browser shards/);
  }
});

test('required check wants the mechanaria job exactly when the change needs it', () => {
  checkMechanaria('false', 'pull_request', 'true', 'success');
  checkMechanaria('false', 'pull_request', 'false', 'skipped');
  checkMechanaria('false', 'push', 'true', 'success');
  checkMechanaria('true', 'pull_request', 'false', 'skipped');
  checkMechanaria('true', 'push', 'false', 'skipped');
  for (const args of [
    ...['failure', 'cancelled', 'skipped', '', undefined].map((result) => ['false', 'pull_request', 'true', result]),
    ['false', 'pull_request', 'false', 'success'],
    ['false', 'pull_request', 'false', 'failure'],
    ['false', 'pull_request', '', 'skipped'],
    ['false', 'pull_request', undefined, 'skipped'],
    ['false', 'push', 'false', 'skipped'],
    ['true', 'pull_request', 'true', 'success'],
    ['', 'pull_request', 'false', 'skipped'],
  ]) {
    assert.throws(() => checkMechanaria(...args), /mechanaria job did not complete/, args.join(', '));
  }
});

test('ci.yml runs the mechanaria job from its flag, and check reads its result', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const job = /^  mechanaria:\n([\s\S]*?)(?=^  [a-z_]+:\n)/m.exec(workflow)?.[1] ?? '';
  assert.match(job, /^    if: needs\.hygiene\.outputs\.mechanaria_changed == 'true'$/m);
  assert.match(job, /nx run mechanaria-tools:layout$/m);
  const check = /^  check:\n([\s\S]*?)(?=^  [a-z_]+:\n|^  # )/m.exec(workflow)?.[1] ?? '';
  assert.match(check, /^    needs: \[.*\bmechanaria\b.*\]$/m);
  assert.match(check, /^          MECHANARIA: \$\{\{ needs\.mechanaria\.result \}\}$/m);
  assert.match(check, /check\.mjs mechanaria "\$DOCS_ONLY" "\$GITHUB_EVENT_NAME" "\$MECHANARIA_CHANGED" "\$MECHANARIA"$/m);
});
