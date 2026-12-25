import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { rulePath } from '../release/rule.ts';
import { describeUndeployed } from './undeployed.mjs';

test('names the newest app change that is not live and links its newest CI run', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'ci-undeployed-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const commit = (path, content) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
    git('add', '--all');
    git('commit', '--quiet', '-m', 'test: change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  const rule = readFileSync(new URL('../release/fixtures/release-rule.json', import.meta.url), 'utf8');
  const move = commit(rulePath, rule);
  commit('apps/emotiona/studio/src/main.tsx', 'one');
  const app = commit('libs/emotiona/core/src/lib.rs', 'one');
  for (const content of ['one', 'two', 'three']) commit('apps/site/src/main.ts', content);

  const run = (id, status) => ({ id, status, workflow_id: 7, head_sha: app, event: 'push', head_branch: 'main' });
  const env = {
    GITHUB_API_URL: 'http://localhost', GITHUB_SERVER_URL: 'https://github.test', GITHUB_REPOSITORY: 'owner/repo',
    GITHUB_RUN_ID: '9', GH_TOKEN: 'test-token',
  };
  const describe = (live, runs, options = {}) => describeUndeployed(live, {
    cwd, env,
    request: async (url) => {
      if (url.endsWith('/runs/9')) return Response.json({ id: 9, workflow_id: 7 });
      // The lookup is by commit, so it doesn't matter how many runs came later.
      assert.match(url, new RegExp(`[?&]head_sha=${app}&`));
      return Response.json({ total_count: runs.length, workflow_runs: runs });
    },
    ...options,
  });
  const waiting = `App change ${app} is not live yet; dev runs ${move}.`;
  const link = (id) => `https://github.test/owner/repo/actions/runs/${id}`;

  assert.deepEqual(await describe(move, [run(3, 'completed'), run(5, 'completed'), run(4, 'completed')]), {
    level: 'warning', message: `${waiting} Re-run its CI run to deploy it: ${link(5)}`,
  });
  assert.deepEqual(await describe(move, [run(5, 'in_progress')]), {
    level: 'notice', message: `${waiting} Its CI run has not finished: ${link(5)}`,
  });
  assert.deepEqual(await describe(move, []), {
    level: 'warning', message: `${waiting} No CI run was found for it. The next app change carries it along.`,
  });
  const failed = await describe(move, [], { request: async () => new Response('{}', { status: 502 }) });
  assert.equal(failed.level, 'warning');
  assert.match(failed.message, /could not be read: GitHub answered 502/);

  const noRequest = { request: async () => assert.fail('no lookup is needed') };
  assert.equal(await describe(app, [], noRequest), undefined, 'the newest app change is live');
  assert.equal(await describe(git('rev-parse', 'HEAD'), [], noRequest), undefined, 'a newer commit is live');
  assert.match((await describe('b'.repeat(40), [], noRequest)).message, /not in the history of this commit/);
  await assert.rejects(describe('', [], noRequest), /full SHA/);
});
