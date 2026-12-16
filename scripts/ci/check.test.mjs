import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBrowser, checkJobs, checkShardJobs } from './check.mjs';

test('required check accepts successful code jobs and the docs-only skip path', () => {
  checkJobs('false', 'success', 'success', 'success');
  checkJobs('true', 'success', 'skipped', 'skipped');
});

test('required check rejects missing or non-successful code jobs and invalid docs-only results', () => {
  for (const args of [
    ['false', 'success', 'success', 'failure'],
    ['false', 'success', 'success', 'cancelled'],
    ['false', 'success', 'success', 'skipped'],
    ['false', 'success', 'success'],
    ['false', 'success', 'skipped', 'success'],
    ['true', 'success', 'failure', 'skipped'],
    ['true', 'success', 'success', 'skipped'],
    ['true', 'failure', 'skipped', 'skipped'],
    ['', 'success', 'success', 'success'],
  ]) {
    assert.throws(() => checkJobs(...args), /Required CI jobs/, args.join(', '));
  }
});

test('individual shard jobs must have a successful latest result, including after a partial rerun', () => {
  const job = (shard, attempt, conclusion) => ({
    name: `browser (${shard}/2)`, run_attempt: attempt, status: 'completed', conclusion,
  });
  const first = job(1, 1, 'success');
  const second = job(2, 1, 'success');
  checkShardJobs([first, second, job(2, 2, 'success')]);
  checkShardJobs([first, job(2, 2, 'success'), job(2, 1, 'failure')]);
  for (const conclusion of ['cancelled', 'skipped', 'failure', null]) {
    assert.throws(() => checkShardJobs([first, second, job(2, 2, conclusion)]), /browser \(2\/2\).*success/);
  }
  assert.throws(() => checkShardJobs([first]), /browser \(2\/2\).*missing/);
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
const inventory = [setup, desktop, phone, phoneException];

test('browser guard compares exact IDs by project and accepts documented skips alongside executed journeys', () => {
  checkBrowser(inventory, [setup, desktop], [setup, phone, phoneException]);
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
    assert.throws(() => checkBrowser(inventory, [setup, desktop], otherShard), diagnostic);
  }
});
