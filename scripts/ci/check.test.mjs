import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBrowser, checkJobs, checkShardJobs, selectWorkspace } from './check.mjs';

test('only configured protected main pushes in Emotiona select the trusted workspace', () => {
  const trusted = {
    CACHE_CONFIGURED: 'true',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REPOSITORY: 'octadecimal/emotiona',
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
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'true', 'true', 'true', 'push');
  checkJobs('false', 'trusted', 'success', 'skipped', 'success', 'success', 'success', 'success', 'success', 'true', 'true', 'true', 'push');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'false', 'false', 'false', 'pull_request');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'true', 'false', 'true', 'pull_request');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'false', 'false', 'true', 'pull_request');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'false', 'true', 'false', 'pull_request');
  checkJobs('false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'true', 'true', 'true', 'pull_request');
  checkJobs('true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'false', 'false', 'false', 'pull_request');
  checkJobs('true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'false', 'false', 'false', 'push');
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
      () => checkJobs(...args, expected, expected, expected, flag, flag, flag, 'push'),
      /Required CI jobs/,
      args.join(', '),
    );
  }
});

test('required check rejects failures in each parallel prerequisite', () => {
  for (const index of [6, 7, 8]) {
    const results = ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'true', 'true', 'true', 'push'];
    results[index] = 'failure';
    assert.throws(() => checkJobs(...results), /Required CI jobs/);
  }
});

test('required check enforces explicit change flags, deploy_checks gating, and non-PR defense-in-depth', () => {
  for (const args of [
    // Missing or non-boolean flags
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', '', 'true', 'true', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'true', undefined, 'true', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'true', 'true', 'yes', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'true', 'true', 'true', ''],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'true', 'true', 'true', undefined],
    // deploy_checks mismatches deploy_changed
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'false', 'true', 'false', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'false', 'false', 'false', 'pull_request'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'failure', 'success', 'success', 'false', 'false', 'false', 'pull_request'],
    // Non-PR non-docs runs must not have any false change flags
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'false', 'true', 'true', 'push'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'true', 'false', 'true', 'push'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'success', 'success', 'success', 'true', 'true', 'false', 'push'],
    ['false', 'trusted', 'success', 'skipped', 'success', 'success', 'skipped', 'success', 'success', 'false', 'false', 'false', 'push'],
    ['false', 'regular', 'success', 'success', 'skipped', 'success', 'skipped', 'success', 'success', 'false', 'false', 'false', 'workflow_dispatch'],
    // docs_only=true must not have true flags
    ['true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'true', 'false', 'false', 'pull_request'],
    ['true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'false', 'true', 'false', 'pull_request'],
    ['true', 'none', 'success', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'false', 'false', 'true', 'push'],
  ]) {
    assert.throws(() => checkJobs(...args), /Required CI jobs/, args.join(', '));
  }
});

test('individual shard jobs must have a successful latest result, including after a partial rerun', () => {
  const job = (shard, attempt, conclusion) => ({
    name: `browser (${shard}/4)`, run_attempt: attempt, status: 'completed', conclusion,
  });
  const first = job(1, 1, 'success');
  const others = [job(3, 1, 'success'), job(4, 1, 'success')];
  const second = job(2, 1, 'success');
  checkShardJobs([...others, first, second, job(2, 2, 'success')]);
  checkShardJobs([...others, first, job(2, 2, 'success'), job(2, 1, 'failure')]);
  for (const conclusion of ['cancelled', 'skipped', 'failure', null]) {
    assert.throws(() => checkShardJobs([...others, first, second, job(2, 2, conclusion)]), /browser \(2\/4\).*success/);
  }
  assert.throws(() => checkShardJobs([...others, first]), /browser \(2\/4\).*missing/);
});

const setup = { project: 'setup', id: 'auth', status: 'passed', file: 'auth.setup.ts', title: 'sign in' };
const desktop = { project: 'desktop', id: 'shared', status: 'passed', file: 'tour.spec.ts', title: 'walk through' };
const phone = { ...desktop, project: 'narrow-phone' };
const phoneException = {
  ...phone,
  id: 'drag',
  file: 'reel-editor.spec.ts',
  title: 'reorders the middle reel by mouse drag',
  status: 'skipped',
  skipReason: 'The phone project exercises the touch action.',
};
const third = { ...desktop, id: 'third' };
const fourth = { ...phone, id: 'fourth' };
const inventory = [setup, desktop, phone, phoneException, third, fourth];

test('browser guard compares exact IDs by project and accepts documented skips alongside executed journeys', () => {
  checkBrowser(inventory, [setup, desktop], [setup, phone, phoneException], [setup, third], [setup, fourth]);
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
    assert.throws(() => checkBrowser(inventory, [setup, desktop], otherShard, [setup, third], [setup, fourth]), diagnostic);
  }
});
