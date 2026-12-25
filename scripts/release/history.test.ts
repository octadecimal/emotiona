import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateHistory } from './history.ts';
import { rulePath } from './rule.ts';

const checkout = fileURLToPath(new URL('../../', import.meta.url));
const cli = fileURLToPath(new URL('./history.ts', import.meta.url));
const releaseRoot = 'df01c60a851f1d7dfe1898c0db484e25236be76c';
const checkpoint = 'c86955d02a2e4ea6db65e2b05985a135ebf0a55f';
const tiedDate = '2026-01-02T23:45:00-08:00';

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: tiedDate, GIT_COMMITTER_DATE: tiedDate },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'emotiona-release-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, 'init', '-b', 'main');
  git(cwd, 'config', 'user.name', 'Release Test');
  git(cwd, 'config', 'user.email', 'release@example.invalid');
  git(cwd, 'config', 'commit.gpgSign', 'false');
  const commit = (...paragraphs: string[]) => {
    git(cwd, 'commit', '--quiet', '--allow-empty', ...paragraphs.flatMap((text) => ['-m', text]));
    return git(cwd, 'rev-parse', 'HEAD');
  };
  const root = commit('chore: initialize fixture');
  return { cwd, root, commit };
}

type Pull = {
  sha: string;
  pr: number;
  subjects: string[];
  title?: string;
  base?: string;
  head?: string;
  commitShas?: string[];
  merged?: false;
  mergeIndex?: number;
  titlesAfterMerge?: string[];
};

function github(pulls: readonly Pull[], pageSize = 2, initialSize = pageSize): typeof fetch {
  function page<T>(all: readonly T[], after: string | null) {
    const start = after === null ? 0 : Number(after);
    const nodes = all.slice(start, start + pageSize);
    const end = start + nodes.length;
    return {
      nodes,
      totalCount: all.length,
      pageInfo: { hasNextPage: end < all.length, endCursor: nodes.length ? String(end) : null },
    };
  }
  function originalNodes(pull: Pull) {
    return pull.subjects.map((subject, index) => ({
      commit: {
        oid: pull.commitShas?.[index] ?? (index + 1).toString(16).padStart(40, '0'),
        message: `${subject}\n\nPrivate body`,
        parents: { totalCount: index === pull.mergeIndex ? 2 : 1 },
      },
    }));
  }
  return async (_url, init) => {
    const { query, variables } = JSON.parse(String(init?.body));
    if (query.includes('query MergedPulls')) {
      return Response.json({
        data: { repository: { pullRequests: page(pulls.filter(({ merged }) => merged !== false).map((pull) => ({
          number: pull.pr,
          title: pull.titlesAfterMerge?.at(-1) ?? pull.title ?? 'PR title',
          baseRefName: pull.base ?? 'main',
          mergeCommit: { oid: pull.sha },
          commits: {
            ...page(originalNodes(pull), null),
            nodes: originalNodes(pull).slice(0, initialSize),
            pageInfo: {
              hasNextPage: pull.subjects.length > initialSize,
              endCursor: pull.subjects.length === 0 ? null : String(Math.min(initialSize, pull.subjects.length)),
            },
          },
        })), variables.after) } },
      });
    }
    const pull = pulls.find(({ pr }) => pr === variables.number);
    assert.ok(pull, 'GitHub request refers to a fixture PR');
    if (query.includes('query MergedTitle')) {
      const titles = [pull.title ?? 'PR title', ...pull.titlesAfterMerge ?? []];
      const timeline = [
        { __typename: 'MergedEvent', commit: { oid: pull.sha } },
        ...titles.slice(1).map((currentTitle, index) => ({
          __typename: 'RenamedTitleEvent', currentTitle, previousTitle: titles[index],
        })),
      ];
      const end = variables.before === null ? timeline.length : Number(variables.before);
      const start = Math.max(0, end - pageSize);
      return Response.json({
        data: { repository: { pullRequest: {
          number: pull.pr,
          title: titles.at(-1),
          mergeCommit: { oid: pull.sha },
          timelineItems: {
            nodes: timeline.slice(start, end),
            pageInfo: { hasPreviousPage: start > 0, startCursor: String(start) },
          },
        } } },
      });
    }
    if (query.includes('query PreviewPull')) {
      return Response.json({
        data: { repository: { pullRequest: {
          number: pull.pr,
          title: pull.title ?? 'PR title',
          baseRefName: pull.base ?? 'main',
          headRefOid: pull.head,
          commits: page(originalNodes(pull), variables.after),
        } } },
      });
    }
    assert.match(query, /query PullCommits/);
    return Response.json({
      data: { repository: { pullRequest: {
        number: pull.pr,
        baseRefName: pull.base ?? 'main',
        mergeCommit: { oid: pull.sha },
        commits: page(originalNodes(pull), variables.after),
      } } },
    });
  };
}

const noDelay = async () => {};
const api = (request: typeof fetch) => ({ request, token: 'fixture', wait: noDelay });

test('walks first parents through the requested SHA, applies one bump per integration and keeps original subjects', async (t) => {
  const { cwd, root, commit } = fixture(t);
  const squash = commit('docs: explain the API (#9)', '* feat!: illustrative changes\n* BREAKING CHANGE: sample');
  const feature = commit('feat(studio/player): show state (#8)', 'BREAKING CHANGE: example in the body', 'This is the final body paragraph.');
  const footer = commit('fix: read config (#12)', 'Adds a default', 'Refs: #3\nBREAKING CHANGE: legacy config is gone\n more context');
  const hyphen = commit('test: replace setup (#14)', 'BREAKING-CHANGE: another real footer');
  const bang = commit('refactor(core)!: simplify config (#13)');
  const direct = commit('ci: test release builds');
  git(cwd, 'switch', '-c', 'pr');
  const childOne = commit('feat: report status');
  const childTwo = commit('docs: record the result');
  git(cwd, 'switch', 'main');
  git(cwd, 'merge', '--no-ff', 'pr', '-m', 'Merge pull request #4 from fork/pr');
  const merge = git(cwd, 'rev-parse', 'HEAD');
  const outside = commit('feat: after the requested snapshot (#16)');
  const request = github([
    { sha: outside, pr: 16, subjects: [] },
    { sha: feature, pr: 8, subjects: ['feat: add the panel'] },
    { sha: merge, pr: 4, title: 'docs: PR title (#4)', subjects: ['feat: report status', 'merge main', 'docs: record the result'], mergeIndex: 1 },
    { sha: squash, pr: 9, subjects: ['feat!: unlanded text', 'docs: describe behavior', 'fix: tidy wording'] },
    { sha: footer, pr: 12, subjects: ['fix: read config'] },
    { sha: bang, pr: 13, subjects: ['refactor(core)!: simplify config'] },
    { sha: hyphen, pr: 14, subjects: ['test: replace setup'] },
    { sha: merge, pr: 99, base: 'other', subjects: [] },
  ]);
  const options = { cwd, root, ...api(request), reviewed: { direct: [direct] } };
  const output = await generateHistory(merge, options);
  assert.deepEqual(output.entries.map(({ sha, pr, version }) => [sha, pr, version]), [
    [merge, 4, '3.1.0'], [direct, undefined, '3.0.1'], [bang, 13, '3.0.0'], [hyphen, 14, '2.0.0'],
    [footer, 12, '1.0.0'], [feature, 8, '0.1.0'], [squash, 9, '0.0.1'], [root, undefined, '0.0.0'],
  ]);
  assert.deepEqual(output.entries[0], {
    sha: merge, pr: 4, version: '3.1.0', date: '2026-01-02',
    summary: 'docs: PR title', subjects: ['feat: report status', 'docs: record the result'],
  });
  assert.equal(output.entries[6]?.summary, 'docs: explain the API');
  assert.deepEqual(output.entries[6]?.subjects, ['feat!: unlanded text', 'docs: describe behavior', 'fix: tidy wording']);
  assert.deepEqual(output.entries[1]?.subjects, ['ci: test release builds']);
  assert.ok(Object.values(output.entries).every((entry) => entry.date === '2026-01-02'));
  assert.ok(!JSON.stringify(output).includes('Private body'));
  assert.ok(!output.entries.some(({ sha }) => sha === childOne || sha === childTwo));
  assert.equal(JSON.stringify(await generateHistory(merge, options)), JSON.stringify(output));
});

test('publishes only the first line and keeps email addresses out of release text', async (t) => {
  const { cwd, root, commit } = fixture(t);
  const sha = commit('fix: notify owner@example.invalid (#7)\nPrivate note without a blank separator');
  const pull = { sha, pr: 7, subjects: ['fix: contact User+tag@example.invalid about @studio/ui'] };
  const { entries } = await generateHistory(sha, { cwd, root, ...api(github([pull])) });
  assert.equal(entries[0]?.summary, 'fix: notify [email]');
  assert.deepEqual(entries[0]?.subjects, ['fix: contact [email] about @studio/ui']);
  await assert.rejects(generateHistory(sha, {
    cwd, root, ...api(github([{ ...pull, subjects: [''] }])),
  }), /#7/);
});

test('fails closed for unsuffixed, missing, mismatched and ambiguous PR mappings', async (t) => {
  const { cwd, root, commit } = fixture(t);
  const unsuffixed = commit('fix: no GitHub metadata yet');
  const squash = commit('docs: mapped subject (#13)');
  const first = { sha: unsuffixed, pr: 9, subjects: ['fix: original'] };
  const second = { sha: squash, pr: 13, subjects: ['docs: original'] };
  const run = (pulls: Pull[]) => generateHistory(squash, { cwd, root, ...api(github(pulls)) });
  await assert.rejects(run([second]), new RegExp(unsuffixed));
  await assert.rejects(run([first]), new RegExp(`${squash}.*#13`));
  await assert.rejects(run([first, { ...second, pr: 12 }]), new RegExp(`${squash}.*#13`));
  await assert.rejects(run([first, second, { ...second, pr: 14 }]), new RegExp(squash));
  await assert.rejects(run([first, second, { ...second, sha: unsuffixed }]), /#13/);
  await assert.rejects(run([first, { ...second, subjects: [] }]), /#13/);
  await assert.rejects(generateHistory(squash, {
    cwd, root, ...api(github([first, second])), reviewed: { direct: [unsuffixed] },
  }), new RegExp(unsuffixed));
});

test('retries transport and metadata lag and rejects incomplete or repeated pages', async (t) => {
  const { cwd, root, commit } = fixture(t);
  const sha = commit('feat: paginate (#22)');
  const subjects = Array.from({ length: 251 }, (_, index) => `fix: original ${index + 1}`);
  subjects[250] = `test: ${'long original subject '.repeat(8)}end`;
  const pull = { sha, pr: 22, subjects };
  const complete = github([pull], 100, 20);
  let mergedRequests = 0;
  let commitRequests = 0;
  const recovering: typeof fetch = async (url, init) => {
    if (String(init?.body).includes('query MergedPulls')) {
      mergedRequests += 1;
      if (mergedRequests === 1) return new Response(null, { status: 503 });
      if (mergedRequests === 2) return github([])(url, init);
      if (mergedRequests === 3) return github([{ ...pull, subjects: [] }])(url, init);
    } else {
      commitRequests += 1;
    }
    return complete(url, init);
  };
  const result = await generateHistory(sha, { cwd, root, ...api(recovering) });
  assert.deepEqual(result.entries[0]?.subjects, subjects);
  assert.equal(mergedRequests, 3);
  assert.equal(commitRequests, 3);
  let followUps = 0;
  const batched: typeof fetch = async (url, init) => {
    if (String(init?.body).includes('query PullCommits')) followUps += 1;
    return complete(url, init);
  };
  assert.deepEqual((await generateHistory(sha, { cwd, root, ...api(batched) })).entries[0]?.subjects, subjects);
  assert.equal(followUps, 3, 'continues after the bundled first 20 originals');

  for (const mode of ['early end', 'repeated cursor', 'malformed commit'] as const) {
    const malformed: typeof fetch = async (url, init) => {
      const response = await complete(url, init);
      const body = await response.json();
      const connection = body.data.repository.pullRequest?.commits;
      if (connection && mode === 'early end') connection.pageInfo.hasNextPage = false;
      if (connection && mode === 'repeated cursor') connection.pageInfo.endCursor = 'same';
      if (connection && mode === 'malformed commit') connection.nodes[0].commit.message = null;
      return Response.json(body);
    };
    await assert.rejects(generateHistory(sha, { cwd, root, ...api(malformed) }), /#22/);
  }
});

test('requires a reviewed contiguous range for a rebase and emits one version at the final SHA', async (t) => {
  const { cwd, root, commit } = fixture(t);
  const first = commit('feat(core): add schema');
  const last = commit('fix: remove old schema', 'BREAKING CHANGE: migrate to the new schema');
  const request = github([{ sha: last, pr: 27, subjects: ['feat(core): original one', 'fix: original two'], title: 'feat: migrate schema' }]);
  const options = { cwd, root, ...api(request) };
  await assert.rejects(generateHistory(last, options), new RegExp(first));
  const reviewed = { rebases: [{ first, last, pr: 27 }] };
  const result = await generateHistory(last, { ...options, reviewed });
  assert.deepEqual(result.entries.map(({ sha, pr, version }) => [sha, pr, version]), [
    [last, 27, '1.0.0'], [root, undefined, '0.0.0'],
  ]);
  assert.deepEqual(result.entries[0]?.subjects, ['feat(core): original one', 'fix: original two']);
  assert.equal(result.entries[0]?.summary, 'feat: migrate schema');
  await assert.rejects(generateHistory(first, { ...options, reviewed }), new RegExp(first));
  const competing = github([
    { sha: first, pr: 28, subjects: ['feat: competing metadata'] },
    { sha: last, pr: 27, subjects: ['feat: first', 'fix: second'] },
  ]);
  await assert.rejects(generateHistory(last, { ...options, ...api(competing), reviewed }), new RegExp(first));
});

test('strips merge headers and validates their PR numbers, using the strongest introduced non-merge commit', async (t) => {
  const { cwd, root, commit } = fixture(t);
  git(cwd, 'switch', '-c', 'branch');
  commit('fix!: remove old feature');
  commit('feat: add a replacement');
  git(cwd, 'switch', 'main');
  git(cwd, 'merge', '--no-ff', 'branch', '-m', 'Merge pull request #7 from example/branch');
  const sha = git(cwd, 'rev-parse', 'HEAD');
  const pull = { sha, pr: 7, title: 'fix: replace feature', subjects: ['fix!: remove old feature', 'feat: add a replacement'] };
  const result = await generateHistory(sha, { cwd, root, ...api(github([pull])) });
  assert.equal(result.entries[0]?.version, '1.0.0');
  const renamed = { ...pull, title: 'fix: replace feature', titlesAfterMerge: ['new title', 'edited again'] };
  assert.deepEqual(await generateHistory(sha, { cwd, root, ...api(github([renamed], 1)) }), result);
  await assert.rejects(generateHistory(sha, { cwd, root, ...api(github([{ ...pull, pr: 8 }])) }), new RegExp(`${sha}.*#7`));
});

test('requires full SHA pins and full first-parent ancestry for final and provisional runs', async (t) => {
  const { cwd, root, commit } = fixture(t);
  git(cwd, 'switch', '-c', 'incoming');
  const first = commit('feat: new feature');
  const head = commit('fix: polish the feature');
  git(cwd, 'switch', '--orphan', 'divergent');
  const other = commit('chore: unrelated root');
  git(cwd, 'switch', 'main');
  git(cwd, 'merge', '--no-ff', 'incoming', '-m', 'test merge');
  const sha = git(cwd, 'rev-parse', 'HEAD');
  const pull: Pull = {
    sha, pr: 5, head, merged: false, commitShas: [first, head], title: 'feat: shipped title',
    subjects: ['feat: new feature', 'fix: polish the feature'],
  };
  const options = { cwd, root, ...api(github([pull], 1)) };
  const preview = { pr: 5, head };
  const result = await generateHistory(sha, { ...options, preview });
  assert.deepEqual(result.entries.map(({ sha, pr, version }) => [sha, pr, version]), [
    [sha, 5, '0.1.0'], [root, undefined, '0.0.0'],
  ]);
  assert.equal(result.entries[0]?.summary, 'feat: shipped title');
  assert.deepEqual(result.entries[0]?.subjects, pull.subjects);
  await assert.rejects(generateHistory(sha, { ...options, preview: { ...preview, head: root } }), /head/i);
  await assert.rejects(generateHistory(sha, { ...options, ...api(github([{ ...pull, head: other }])), preview }), /#5.*head/i);
  for (const commitShas of [[first, other], [other, head]]) {
    await assert.rejects(generateHistory(sha, {
      ...options, ...api(github([{ ...pull, commitShas }], 1)), preview,
    }), /#5.*pinned head/i);
  }
  await assert.rejects(generateHistory(sha, {
    ...options, ...api(github([{ sha, pr: 5, subjects: pull.subjects }])), preview,
  }), /#5.*overlaps merged/i);
  await assert.rejects(generateHistory(sha.slice(0, 8), { ...options, preview }), /full.*SHA/i);
  await assert.rejects(generateHistory(other, options), new RegExp(other));
  const shallow = join(cwd, 'shallow');
  git(cwd, 'clone', '--quiet', '--depth=1', pathToFileURL(cwd).href, shallow);
  await assert.rejects(generateHistory(sha, { ...options, cwd: shallow, preview }), /shallow/i);
});

test('racing previews and out-of-order releases preserve the landed versions during backfill', async (t) => {
  const { cwd, root, commit } = fixture(t);
  const base = commit('feat: checkpoint (#8)');
  const basePull = { sha: base, pr: 8, subjects: ['feat: checkpoint'] };
  const preview = (pr: number, subject: string) => {
    git(cwd, 'switch', '-c', `head-${pr}`, base);
    const head = commit(subject);
    git(cwd, 'switch', '-c', `test-merge-${pr}`, base);
    git(cwd, 'merge', '--no-ff', head, '-m', `Merge pull request #${pr}`);
    const sha = git(cwd, 'rev-parse', 'HEAD');
    return { sha, pr, head, title: subject, subjects: [subject], commitShas: [head], merged: false as const };
  };
  const first = preview(9, 'docs: first preview');
  const second = preview(10, 'test: second preview');
  const fixtureApi = github([basePull, first, second]);
  const options = { cwd, root, ...api(fixtureApi) };
  const checkpoint = await generateHistory(base, options);
  const predictions = await Promise.all([first, second].map(({ sha, pr, head }) =>
    generateHistory(sha, { ...options, preview: { pr, head } })));
  assert.deepEqual(predictions.map(({ entries }) => [entries[0]?.pr, entries[0]?.version, entries[1]?.sha]), [
    [9, '0.1.1', base], [10, '0.1.1', base],
  ]);

  git(cwd, 'switch', 'main');
  const earlier = commit('test: second preview (#10)');
  const earlierPull = { sha: earlier, pr: 10, subjects: second.subjects };
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let merged = [basePull, earlierPull];
  const slowRequest: typeof fetch = async (...args) => {
    started.resolve();
    await resume.promise;
    return github(merged)(...args);
  };
  const slow = generateHistory(earlier, { cwd, root, ...api(slowRequest) });
  await started.promise;
  const later = commit('docs: first preview (#9)');
  merged = [...merged, { sha: later, pr: 9, subjects: first.subjects }];
  let latest;
  try {
    latest = await generateHistory(later, { cwd, root, ...api(github(merged)) });
  } finally {
    resume.resolve();
  }
  const previous = await slow;
  assert.deepEqual(latest.entries.map(({ sha, version, pr }) => [sha, version, pr]), [
    [later, '0.1.2', 9], [earlier, '0.1.1', 10], [base, '0.1.0', 8], [root, '0.0.0', undefined],
  ]);
  assert.deepEqual(latest.entries.slice(1), previous.entries);
  assert.deepEqual(latest.entries.slice(2), checkpoint.entries);
});

test('matches all 49 independently audited mappings and the shared snapshot', async () => {
  const audit: (Pull & { version: string })[] = JSON.parse(
    readFileSync(new URL('./fixtures/integrations.json', import.meta.url), 'utf8'),
  );
  const options = { cwd: checkout, ...api(github([...audit].reverse(), 10)) };
  const output = await generateHistory(checkpoint, options);
  const { entries } = output;
  assert.equal(audit.length, 49);
  assert.deepEqual(entries.slice(0, -1).reverse().map(({ sha, version, pr, subjects }) => ({ sha, version, pr, subjects })), audit);
  assert.equal(entries.at(-1)?.sha, releaseRoot);
  assert.equal(entries.at(-1)?.version, '0.0.0');
  assert.equal(entries.at(-1)?.pr, undefined);
  for (const [pr, version] of [[1, '0.0.1'], [2, '0.0.2'], [9, '0.0.6'], [8, '0.1.0'], [49, '0.18.1'], [48, '0.19.0']]) {
    assert.equal(entries.find((entry) => entry.pr === pr)?.version, version);
  }
  assert.equal(entries.find(({ pr }) => pr === 46)?.subjects.length, 2);
  assert.equal(entries.find(({ pr }) => pr === 38)?.subjects.length, 13);
  assert.equal(JSON.stringify(await generateHistory(checkpoint, options)), JSON.stringify(output));

  const snapshot = JSON.parse(readFileSync(new URL('./fixtures/release-history.json', import.meta.url), 'utf8'));
  assert.match(snapshot.runtimeDigest, /^[0-9a-f]{64}$/);
  assert.deepEqual(snapshot.entries, entries);
});

// The fixture lists every commit on main in order, as "<sha> <version> <pull request>".
// A commit without a version, or the root's missing pull request, has "-".
test('matches the checkpoint of every past version', async () => {
  const recorded = readFileSync(new URL('./fixtures/versions.txt', import.meta.url), 'utf8').trim().split(/\r?\n/)
    .map((line) => line.split(' ') as [sha: string, version: string, pr: string]);
  const tip = recorded.at(-1)![0];
  assert.deepEqual(recorded.map(([sha]) => sha), git(checkout, 'rev-list', '--first-parent', '--reverse', tip).split('\n'));
  const pulls = recorded.flatMap(([sha, , pr]) => pr === '-' ? [] : [{ sha, pr: Number(pr), subjects: ['docs: original'] }]);
  const { entries } = await generateHistory(tip, { cwd: checkout, ...api(github(pulls, 1000)) });
  assert.deepEqual(entries.reverse().map(({ sha, version }) => [sha, version]),
    recorded.filter(([, version]) => version !== '-').map(([sha, version]) => [sha, version]));
});

test('with the version rule on, only app changes get a version and every commit still needs its merged PR', async (t) => {
  const { cwd, root } = fixture(t);
  const rule = readFileSync(new URL('./fixtures/release-rule.json', import.meta.url), 'utf8');
  const pulls: Pull[] = [];
  const land = (subject: string, files: Record<string, string>) => {
    const pr = pulls.length + 1;
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), content);
    }
    git(cwd, 'add', '--all');
    git(cwd, 'commit', '--quiet', '-m', `${subject} (#${pr})`);
    const sha = git(cwd, 'rev-parse', 'HEAD');
    pulls.push({ sha, pr, subjects: [subject] });
    return sha;
  };
  const app = 'apps/emotiona/studio/src/main.tsx';
  const site = 'apps/site/src/main.ts';
  const docs = land('docs: before the move', { 'docs/a.md': 'one' });
  const move = land('refactor: move Emotiona', { [rulePath]: rule, [app]: 'one' });
  land('feat: add the site', { [site]: 'one' });
  land('docs: explain', { 'docs/a.md': 'two' });
  const fix = land('fix: repair the app', { [app]: 'two' });
  land('test: cover the app', { 'apps/emotiona/studio/src/main.test.tsx': 'one' });
  land('ci: change routing', { '.github/workflows/ci.yml': 'one' });
  const mixed = land('feat!: change the site and the app', { [site]: 'two', [app]: 'three' });
  const tip = land('feat!: change the site alone', { [site]: 'three' });

  const run = (target: string, known = pulls) => generateHistory(target, { cwd, root, ...api(github(known, 100)) });
  const versions = ({ entries }: Awaited<ReturnType<typeof run>>) => entries.map(({ sha, version }) => [sha, version]);
  const counted = [[mixed, '1.0.0'], [fix, '0.0.3'], [move, '0.0.2'], [docs, '0.0.1'], [root, '0.0.0']];
  assert.deepEqual(versions(await run(tip)), counted);
  assert.deepEqual(versions(await run(mixed)), counted, 'the newest entry is the released commit');
  for (const missing of [2, 3, 5, 6, 8]) {
    const { sha } = pulls[missing]!;
    await assert.rejects(run(tip, pulls.toSpliced(missing, 1)), new RegExp(`Missing merged PR mapping for ${sha}`));
  }

  // An uncounted pull request still rehearses a release with a provisional entry.
  git(cwd, 'switch', '--quiet', '-c', 'incoming');
  writeFileSync(join(cwd, site), 'preview');
  git(cwd, 'commit', '--quiet', '-am', 'feat: preview');
  const head = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'switch', '--quiet', 'main');
  git(cwd, 'merge', '--quiet', '--no-ff', 'incoming', '-m', 'test merge');
  const merge = git(cwd, 'rev-parse', 'HEAD');
  const preview = { sha: merge, pr: 50, head, title: 'feat: preview', subjects: ['feat: preview'], commitShas: [head], merged: false as const };
  assert.deepEqual(versions(await generateHistory(merge, {
    cwd, root, ...api(github([...pulls, preview], 100)), preview: { pr: 50, head },
  })), [[merge, '1.1.0'], ...counted]);
});

test('the native CLI writes JSON on stdout and rejects invalid arguments without stdout', () => {
  const valid = spawnSync(process.execPath, [cli, releaseRoot], { cwd: checkout, encoding: 'utf8' });
  assert.equal(valid.status, 0, valid.stderr);
  assert.deepEqual(JSON.parse(valid.stdout), { entries: [{
    sha: releaseRoot, version: '0.0.0', date: '2026-12-14',
    summary: 'chore: initialize repository', subjects: ['chore: initialize repository'],
  }] });
  const invalid = spawnSync(process.execPath, [cli, releaseRoot, '--pr', '5'], { cwd: checkout, encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /usage:/i);
});
