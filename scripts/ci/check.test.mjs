import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { browserShards, checkBrowser, checkJobs, checkShardJobs, readRoute, skipExceptions } from './check.mjs';
import { jobNames, jobPurposes, otherProjectsJob, productJobs } from './route-table.mjs';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const jobBlock = (name) => {
  const match = workflow.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [A-Za-z0-9_-]+:\\n|(?![\\s\\S]))`, 'm'));
  assert.ok(match, `expected job ${name} in .github/workflows/ci.yml`);
  return match[1].replace(/^[ \t]*#.*\n/gm, '');
};

const studio = ['workspace', 'browser_api', 'browser', 'release_studio_preview'];
const rust = ['workspace', 'browser_api', 'browser', 'release'];
const everything = [...rust, 'deploy_checks', 'site', 'mechanaria'];
const live = 'a'.repeat(40);

// A valid route that runs these jobs.
function routeOf(jobs, { version = 'counted', documentsOnly = false, checksRust = true, rustReference = '' } = {}) {
  const works = jobs.includes('workspace') || jobs.includes('workspace_trusted');
  return {
    base: 'b'.repeat(40), version, documentsOnly, rust: works && checksRust, rustReference,
    jobs: Object.fromEntries(jobNames.map((job) => [job, jobs.includes(job)])),
    projects: {
      workspace: works ? 'emotiona-studio' : '', site: jobs.includes('site') ? 'site' : '',
      mechanaria: jobs.includes('mechanaria') ? 'mechanaria-tools' : '',
      other_projects: jobs.includes('other_projects') ? 'new-game' : '',
    },
  };
}
const passing = (route) => Object.fromEntries(jobNames.map((job) => [job, { result: route.jobs[job] ? 'success' : 'skipped' }]));
const needsOf = (route, results = {}) => ({
  hygiene: { result: 'success', outputs: { route: JSON.stringify(route) } }, ...passing(route), ...results,
});
const contextOf = (route, eventName) => ({ eventName, versionState: route.version });

const valid = {
  'documents in a pull request': [routeOf([], { version: 'uncounted', documentsOnly: true }), 'pull_request'],
  'documents without the version rule': [routeOf([], { version: 'off', documentsOnly: true }), 'push'],
  'the site': [routeOf(['site'], { version: 'uncounted' }), 'pull_request'],
  Mechanaria: [routeOf(['mechanaria'], { version: 'uncounted' }), 'pull_request'],
  Studio: [routeOf(studio, { checksRust: false }), 'pull_request'],
  'a crate': [routeOf(rust), 'pull_request'],
  'chat scripts': [routeOf(['workspace'], { version: 'uncounted', checksRust: false }), 'pull_request'],
  'deploy scripts': [routeOf(['deploy_checks'], { version: 'uncounted' }), 'pull_request'],
  'release scripts': [routeOf(['release'], { version: 'uncounted' }), 'pull_request'],
  'a new product': [routeOf(['other_projects'], { version: 'uncounted' }), 'pull_request'],
  'everything in a pull request': [routeOf(everything, { version: 'uncounted' }), 'pull_request'],
  'a counted push': [routeOf([...rust, 'deploy_checks']), 'push'],
  'a counted push with the site': [routeOf(everything), 'push'],
  'a counted push with the shared cache': [routeOf(['workspace_trusted', ...everything.slice(1)]), 'push'],
  'a counted push without Rust': [routeOf([...rust, 'deploy_checks'], { checksRust: false, rustReference: live }), 'push'],
  'a push without the version rule': [routeOf(everything, { version: 'off' }), 'push'],
  'an uncounted push of the site': [routeOf(['site'], { version: 'uncounted' }), 'push'],
  'an uncounted push that needs no job': [routeOf([], { version: 'uncounted' }), 'push'],
  'an uncounted push of CI': [routeOf(everything.filter((job) => job !== 'release'), { version: 'uncounted' }), 'push'],
};

test('required check passes when every job of the route succeeded and every other one was skipped', () => {
  for (const [name, [route, event]] of Object.entries(valid)) {
    assert.doesNotThrow(() => checkJobs(needsOf(route), contextOf(route, event)), name);
  }
});

test('required check rejects any other result of any job', () => {
  for (const [name, [route, event]] of Object.entries(valid)) {
    for (const job of jobNames) {
      const expected = route.jobs[job] ? 'success' : 'skipped';
      for (const result of ['success', 'failure', 'cancelled', 'skipped', '', undefined].filter((value) => value !== expected)) {
        assert.throws(() => checkJobs(needsOf(route, { [job]: { result } }), contextOf(route, event)), new RegExp(`${job} must be ${expected}`), `${name}: ${job} ${result}`);
      }
      const { [job]: _, ...missing } = needsOf(route);
      assert.throws(() => checkJobs(missing, contextOf(route, event)), new RegExp(`${job} must be ${expected} \\(got missing\\)`), `${name}: no ${job}`);
    }
  }
  const [route, event] = valid.Studio;
  assert.throws(() => checkJobs(needsOf(route, { new_job: { result: 'success' } }), contextOf(route, event)), /new_job is not in the route/);
  for (const hygiene of [undefined, { result: 'failure' }, { result: 'cancelled' }, { result: 'skipped' }]) {
    const needs = needsOf(route);
    assert.throws(() => checkJobs({ ...needs, hygiene: hygiene && { ...needs.hygiene, ...hygiene } }, contextOf(route, event)), /hygiene job must succeed/);
  }
  assert.throws(() => checkJobs({ ...needsOf(route), hygiene: { result: 'success' } }, contextOf(route, event)), /not JSON/);
});

test('required check rejects a missing, invalid or contradictory route', () => {
  const [push] = valid['a counted push'];
  const [pull] = valid.Studio;
  const [documents] = valid['documents in a pull request'];
  const [uncounted] = valid['an uncounted push of CI'];
  const change = (route, edits, jobs = {}, projects = {}) => ({
    ...route, ...edits, jobs: { ...route.jobs, ...jobs }, projects: { ...route.projects, ...projects },
  });
  const { site: _, ...jobsWithoutSite } = pull.jobs;
  for (const [name, event, route] of [
    ['no route', 'pull_request', ''],
    ['no JSON', 'pull_request', '{'],
    ['nothing', 'pull_request', 'null'],
    ['no answers', 'pull_request', '{}'],
    ['a job without an answer', 'pull_request', { ...pull, jobs: jobsWithoutSite }],
    ['an unknown job', 'pull_request', change(pull, {}, { new_job: false })],
    ['an answer in words', 'pull_request', change(pull, {}, { site: 'false' })],
    ['no documents answer', 'pull_request', change(pull, { documentsOnly: undefined })],
    ['no Rust answer', 'pull_request', change(pull, { rust: undefined })],
    ['no version state', 'pull_request', change(pull, { version: '' })],
    ['no projects', 'pull_request', { ...pull, projects: undefined }],
    ['a workspace job without projects', 'pull_request', change(pull, {}, {}, { workspace: '' })],
    ['projects without their job', 'pull_request', change(pull, {}, {}, { other_projects: 'new-game' })],
    ['another event', 'workflow_dispatch', push],
    ['no event', undefined, push],
    // Jobs that cannot run together, or not without each other.
    ['two workspace jobs', 'push', change(push, {}, { workspace_trusted: true })],
    ['the shared cache in a pull request', 'pull_request', change(pull, {}, { workspace: false, workspace_trusted: true })],
    ['browser tests without their API', 'pull_request', change(pull, {}, { browser_api: false })],
    ['browser tests without their list', 'pull_request', change(uncounted, {}, { workspace: false, release: true }, { workspace: '' })],
    ['two release jobs', 'pull_request', change(pull, {}, { release: true })],
    ['a rehearsal on main', 'push', change(uncounted, {}, { release_studio_preview: true })],
    // Documents, and changes beyond them.
    ['a job for documents', 'pull_request', change(documents, {}, { deploy_checks: true })],
    ['documents with a version', 'push', change(documents, { version: 'counted' })],
    ['a pull request without any job', 'pull_request', change(documents, { documentsOnly: false })],
    // A version needs all of Emotiona and a release, and no version means no release.
    ['a version without the browser tests', 'pull_request', change(pull, {}, { browser: false, browser_api: false, release: true, release_studio_preview: false })],
    ['a version without the workspace', 'push', change(push, {}, { workspace: false }, { workspace: '' })],
    ['a version without a rehearsal', 'pull_request', change(pull, {}, { release_studio_preview: false })],
    ['a counted push without a release', 'push', change(push, {}, { release: false })],
    ['a counted push without the deploy tests', 'push', change(push, {}, { deploy_checks: false })],
    ['a push without the rule and without a release', 'push', change(push, { version: 'off' }, { release: false })],
    ['an uncounted push with a release', 'push', change(uncounted, {}, { release: true })],
    // Rust is skipped only on a push that names the release that passed.
    ['a release without Rust checks', 'push', change(push, { rust: false })],
    ['a Rust skip that names no commit', 'push', change(push, { rust: false, rustReference: 'main' })],
    ['a Rust skip that runs Rust', 'push', change(push, { rustReference: live })],
    ['a Rust skip in a pull request', 'pull_request', change(pull, { rustReference: live })],
    ['a Rust skip without a version', 'push', change(uncounted, { rust: false, rustReference: live })],
  ]) {
    const text = typeof route === 'string' ? route : JSON.stringify(route);
    assert.throws(() => readRoute(text, { eventName: event, versionState: route.version ?? 'counted' }), /route from the hygiene job is not valid/, name);
  }
  // check judges the version for itself.
  for (const [route, event] of Object.values(valid)) {
    for (const versionState of ['off', 'counted', 'uncounted', '', undefined].filter((state) => state !== route.version)) {
      assert.throws(() => readRoute(JSON.stringify(route), { eventName: event, versionState }), /but this commit is/);
    }
  }
});

test('ci.yml runs each job of the route when the route says so, and check waits for all of them', () => {
  const inWorkflow = [...workflow.slice(workflow.indexOf('\njobs:\n')).matchAll(/^  ([A-Za-z0-9_-]+):\n/gm)].map(([, name]) => name);
  assert.deepEqual(inWorkflow.filter((name) => !['hygiene', 'check', 'deploy_dev'].includes(name)).sort(), [...jobNames].sort());
  for (const name of jobNames) {
    const job = jobBlock(name);
    assert.match(job, /^    needs: (?:hygiene|\[hygiene, browser_api\])$/m, name);
    if (name === 'workspace_trusted') {
      assert.match(job, /^    if: >-\n      \$\{\{ fromJSON\(needs\.hygiene\.outputs\.route\)\.jobs\.workspace_trusted &&\n/m);
      for (const condition of ["github.repository == 'octadecimal/slotbench'", "github.event_name == 'push'", "github.ref == 'refs/heads/main'", 'github.ref_protected']) {
        assert.ok(job.split('    runs-on:')[0].includes(condition), condition);
      }
    } else {
      assert.match(job, new RegExp(`^    if: fromJSON\\(needs\\.hygiene\\.outputs\\.route\\)\\.jobs\\.${name}$`, 'm'));
    }
  }
  const check = jobBlock('check');
  assert.deepEqual(check.match(/^    needs: \[(.*)\]$/m)[1].split(', ').sort(), ['hygiene', ...jobNames].sort());
  assert.match(check, /^    if: always\(\)$/m);
  assert.match(check, /^          NEEDS: \$\{\{ toJSON\(needs\) \}\}\n        run: node scripts\/ci\/check\.mjs jobs$/m);
  // One answer for every job, which a re-run of the failed ones keeps.
  assert.match(jobBlock('hygiene'), /^      route: \$\{\{ steps\.route\.outputs\.route \}\}$/m);
  assert.equal(workflow.match(/route\.mjs decide/g).length, 1);

  // Every job for projects checks the ones that the route names for it.
  for (const job of [...Object.values(productJobs), otherProjectsJob]) {
    assert.ok(Object.hasOwn(jobPurposes, job), job);
    if (job === 'site') continue; // Its product is a single project.
    assert.match(jobBlock(job), new RegExp(
      `^          PROJECTS: \\$\\{\\{ fromJSON\\(needs\\.hygiene\\.outputs\\.route\\)\\.projects\\.${job} \\}\\}\\n        run: corepack pnpm check --projects="\\$PROJECTS"$`, 'm',
    ));
  }
  // No change to one library decides whether the layout check runs.
  assert.match(jobBlock('mechanaria'), /^        run: corepack pnpm exec nx run mechanaria-tools:layout$/m);
  const { scripts } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  for (const script of ['check', 'check:site']) assert.match(scripts[script], / --targets=format,lint,typecheck,test,build /, script);
});

test('ci.yml runs the site apart from Emotiona, without a deploy or a Cloudflare credential', () => {
  const site = jobBlock('site');
  assert.match(site, /^    needs: hygiene$/m);
  assert.match(site, /corepack pnpm check:site$/m);
  assert.match(site, /nx run site:e2e$/m);
  assert.doesNotMatch(site, /secrets\.|vars\.|environment:|id-token|continue-on-error/);
  // Emotiona's jobs neither wait for the site nor repeat its checks.
  assert.equal(workflow.match(/^    needs:.*\bsite\b.*$/gm).length, 1);
  assert.doesNotMatch(jobBlock('workspace'), /pnpm check$|site/m);
  assert.doesNotMatch(workflow, /\bcf (?:deploy|auth)\b|wrangler|CLOUDFLARE_/i);
});

test('ci.yml workflow contract keeps release clean from source and isolates release_studio_preview to Studio-only PRs', () => {
  const release = jobBlock('release');
  assert.match(release, /^    needs:\s*hygiene$/m);
  assert.doesNotMatch(release, /\bbrowser_api\b/);
  assert.doesNotMatch(release, /--studio-only/);
  assert.match(release, /uses:\s*actions\/upload-artifact@/);

  const preview = jobBlock('release_studio_preview');
  assert.match(preview, /^    runs-on:\s*ubuntu-24\.04$/m);
  assert.match(preview, /^    timeout-minutes:\s*15$/m);
  assert.match(preview, /^    needs:\s*\[hygiene,\s*browser_api\]$/m);
  assert.match(preview, /^      BUILD_KIND:\s*preview$/m);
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

  const deploy = jobBlock('deploy_dev');
  assert.doesNotMatch(workflow, /^  deploy:$/m);
  assert.deepEqual(workflow.match(/^    environment:.*$/gm), ['    environment: dev']);
  assert.match(deploy, /^    needs:\s*\[check,\s*release\]$/m);
  assert.doesNotMatch(deploy, /\brelease_studio_preview\b/);
  // An uncounted push skips release, so this also keeps it from deploying.
  assert.match(deploy, /needs\.release\.result == 'success'/);
});

test('ci.yml gives hygiene the live release and the read access to confirm a Rust skip, and both jobs the whole history', () => {
  const hygiene = jobBlock('hygiene');
  const check = jobBlock('check');
  for (const job of [hygiene, check]) {
    assert.match(job, /^      actions: read$/m);
    assert.match(job, /^          fetch-depth: 0$/m);
  }
  const decide = hygiene.split('      - name: Decide which jobs run\n')[1].split('      - name: ')[0];
  assert.match(decide, /^          DEPLOY_ENABLED: \$\{\{ vars\.EMOTIONA_DEV_DEPLOY_ENABLED \}\}$/m);
  assert.match(decide, /^          PUBLIC_URL: https:\/\/dev\.emotiona\.app$/m);
  assert.match(decide, /^          GH_TOKEN: \$\{\{ github\.token \}\}$/m);
  // It always runs. Only changes beyond documents install the packages that it needs then.
  assert.doesNotMatch(decide, /^        if:/m);
  const install = hygiene.split('      - name: Install dependencies\n')[1].split('      - name: ')[0];
  assert.match(install, /^        if: steps\.changes\.outputs\.docs_only != 'true'$/m);
});

test('ci.yml runs, names and verifies exactly the browser shards that the guard expects', () => {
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
