import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cacheState, median, recordHeaders, runKind, timeRun } from './baseline.mjs';

const job = (name, conclusion = 'success', steps = []) => ({ name, conclusion, steps });

test('headers that change between calls are left out', () => {
  const headers = new Headers({
    date: 'Fri, 25 Dec 2026 00:00:00 GMT',
    'set-cookie': 'session=secret',
    'cf-ray': '1234',
    vary: 'Cookie',
    'cache-control': 'no-store',
  });
  assert.deepEqual(recordHeaders(headers), { 'cache-control': 'no-store', vary: 'Cookie' });
});

test('runs are sorted by the jobs that ran', () => {
  const cargo = [{ name: 'Test local Nx Cargo cache reuse and invalidation', conclusion: 'success' }];
  assert.equal(runKind('push', [job('workspace'), job('release'), job('deploy_dev')]), 'main');
  // A documentation push, then one that runs checks but builds no release.
  assert.equal(runKind('push', [job('hygiene'), job('release', 'skipped'), job('check')]), null);
  assert.equal(runKind('push', [job('hygiene'), job('workspace'), job('browser_api'), job('release', 'skipped')]), null);
  assert.equal(runKind('pull_request', [job('workspace'), job('release_studio_preview')]), 'studio');
  assert.equal(runKind('pull_request', [job('workspace', 'success', cargo), job('release')]), 'rust');
  // The workspace job has run in parts since then.
  assert.equal(runKind('pull_request', [job('workspace (web)'), job('workspace (rust-apps)', 'success', cargo), job('release')]), 'rust');
  assert.equal(runKind('pull_request', [job('hygiene'), job('workspace (rust-apps)', 'success', cargo), job('check')]), null);
  assert.equal(runKind('pull_request', [job('hygiene'), job('workspace', 'skipped'), job('check')]), 'docs');
  assert.equal(runKind('pull_request', [job('hygiene'), job('workspace'), job('release')]), null);
});

test('a job log shows how warm its Rust cache was', () => {
  assert.equal(cacheState('... Restoring cache ...\nNo cache found.'), 'cold');
  assert.equal(cacheState('Restored from cache key "v0-rust-a" full match: false.'), 'partial');
  assert.equal(cacheState('Restored from cache key "v0-rust-a" full match: true.'), 'warm');
  assert.equal(cacheState('Cache restored from key: browser-api-v1-x'), 'binary');
  assert.equal(cacheState('$ vitest run'), 'unused');
});

test('a run is timed from its start to its last job, without skipped jobs', () => {
  const at = (second) => `2026-12-25T00:00:${String(second).padStart(2, '0')}Z`;
  const run = { id: 1, head_sha: 'a', created_at: at(0), run_started_at: at(0) };
  const jobs = [
    { name: 'check', conclusion: 'success', started_at: at(30), completed_at: at(40) },
    { name: 'hygiene', conclusion: 'success', started_at: at(5), completed_at: at(25) },
    { name: 'release', conclusion: 'skipped', started_at: at(50), completed_at: at(50) },
  ];
  assert.deepEqual(timeRun(run, jobs), {
    run: 1, sha: 'a', createdAt: at(0), elapsedSeconds: 40, runnerSeconds: 30, jobs: { check: 10, hygiene: 20 },
  });
});

test('the median of an even count is the mean of the middle pair', () => {
  assert.equal(median([9, 1, 5, 3]), 4);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([]), null);
});
