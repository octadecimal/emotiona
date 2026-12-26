import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { versionState as readVersionState } from '../release/rule.ts';

export function selectWorkspace(docsOnly, env = process.env) {
  if (docsOnly === 'true') return 'none';
  if (docsOnly !== 'false') throw new Error(`Invalid docs_only result: ${docsOnly}`);
  return env.CACHE_CONFIGURED === 'true'
    && env.GITHUB_EVENT_NAME === 'push'
    && env.GITHUB_REPOSITORY === 'octadecimal/slotbench'
    && env.GITHUB_REF === 'refs/heads/main'
    && env.GITHUB_REF_PROTECTED === 'true'
    ? 'trusted' : 'regular';
}

// Repeats the comparison for itself instead of trusting the flag from hygiene.
function confirmRustSkip(reference) {
  const script = join(import.meta.dirname, 'changes.sh').replaceAll('\\', '/');
  return spawnSync('bash', [script, 'confirm-rust-skip', reference], { stdio: 'inherit' }).status === 0;
}

// rustSkipConfirmed is true only when this job confirmed a push's skipped Rust checks.
// versionState says whether the commit gets a version: a push that counts must have
// built a release, and one that doesn't must not. "off" means that there is no rule.
export function checkJobs(
  docsOnly,
  path,
  hygiene,
  workspace,
  trustedWorkspace,
  browser,
  deployChecks,
  browserApi,
  release,
  releaseStudioPreview,
  site,
  rustChanged,
  deployChanged,
  releaseChanged,
  eventName,
  rustSkipConfirmed = false,
  versionState = 'off',
) {
  const isBoolean = (value) => value === 'true' || value === 'false';
  const validFlags =
    isBoolean(docsOnly) &&
    isBoolean(rustChanged) &&
    isBoolean(deployChanged) &&
    isBoolean(releaseChanged) &&
    typeof eventName === 'string' &&
    eventName.length > 0 &&
    (docsOnly === 'true'
      ? rustChanged === 'false' && deployChanged === 'false' && releaseChanged === 'false'
      : eventName === 'pull_request' || ((rustChanged === 'true' || eventName === 'push' && rustSkipConfirmed === true)
          && deployChanged === 'true' && releaseChanged === 'true'));
  const isPullRequest = eventName === 'pull_request';
  const validVersionState = ['off', 'counted', 'uncounted'].includes(versionState)
    && !(versionState === 'counted' && !isPullRequest && docsOnly === 'true');
  const addsNoVersion = versionState === 'uncounted' && !isPullRequest;
  const validPath = docsOnly === 'true' && path === 'none'
    || docsOnly === 'false' && ['regular', 'trusted'].includes(path);
  const expectedDeployChecks = docsOnly === 'false' && deployChanged === 'true' ? 'success' : 'skipped';
  const useStudioPreviewRelease =
    eventName === 'pull_request' &&
    docsOnly === 'false' &&
    rustChanged === 'false' &&
    releaseChanged === 'false';
  const expectedRelease = docsOnly === 'false' && !useStudioPreviewRelease && !addsNoVersion ? 'success' : 'skipped';
  const expectedReleaseStudioPreview = useStudioPreviewRelease ? 'success' : 'skipped';
  if (
    !validFlags ||
    !validVersionState ||
    !validPath ||
    hygiene !== 'success' ||
    workspace !== (path === 'regular' ? 'success' : 'skipped') ||
    trustedWorkspace !== (path === 'trusted' ? 'success' : 'skipped') ||
    browser !== (docsOnly === 'false' ? 'success' : 'skipped') ||
    deployChecks !== expectedDeployChecks ||
    browserApi !== (docsOnly === 'false' ? 'success' : 'skipped') ||
    release !== expectedRelease ||
    releaseStudioPreview !== expectedReleaseStudioPreview ||
    site !== (docsOnly === 'false' ? 'success' : 'skipped')
  ) {
    throw new Error(
      `Required CI jobs did not complete as expected (event_name=${eventName}, docs_only=${docsOnly}, rust_changed=${rustChanged}, deploy_changed=${deployChanged}, release_changed=${releaseChanged}, path=${path}, hygiene=${hygiene}, workspace=${workspace}, workspace_trusted=${trustedWorkspace}, browser=${browser}, deploy_checks=${deployChecks}, browser_api=${browserApi}, version_state=${versionState}, release=${release}, release_studio_preview=${releaseStudioPreview}, site=${site}).`,
    );
  }
}

// The mechanaria job runs exactly when hygiene says so. Every push that is not only
// documents must run it.
export function checkMechanaria(docsOnly, eventName, changed, result) {
  const validFlag = docsOnly === 'true' ? changed === 'false'
    : docsOnly === 'false' && (changed === 'true' || changed === 'false' && eventName === 'pull_request');
  if (!validFlag || result !== (changed === 'true' ? 'success' : 'skipped')) {
    throw new Error(`The mechanaria job did not complete as expected (event_name=${eventName}, docs_only=${docsOnly}, mechanaria_changed=${changed}, mechanaria=${result}).`);
  }
}

// The browser job in .github/workflows/ci.yml uses the same count.
// check.test.mjs fails when they differ.
export const browserShards = 6;

export function checkShardJobs(jobs) {
  for (let shard = 1; shard <= browserShards; shard++) {
    const name = `browser (${shard}/${browserShards})`;
    // A partial rerun can retain a successful sibling from a previous attempt.
    const latest = jobs.filter((job) => job.name === name)
      .sort((a, b) => b.run_attempt - a.run_attempt)[0];
    if (latest?.status !== 'completed' || latest.conclusion !== 'success') {
      throw new Error(`Required job ${name} must complete with success (got ${latest?.conclusion ?? latest?.status ?? 'missing'}).`);
    }
  }
}

// Each exception records the in-test skip reason for one journey and project,
// keyed `<project>:<file>:<title>`. No journey skips today.
export const skipExceptions = new Map();

function indexTests(tests, label) {
  if (!Array.isArray(tests)) throw new Error(`Missing ${label} test manifest`);
  const indexed = new Map();
  for (const entry of tests) {
    if (
      !entry || !['setup', 'desktop', 'narrow-phone'].includes(entry.project) ||
      !['id', 'file', 'title', 'status'].every((field) => typeof entry[field] === 'string' && entry[field])
    ) {
      throw new Error(`Invalid browser test entry in ${label}`);
    }
    const key = `${entry.project}:${entry.id}`;
    if (indexed.has(key)) throw new Error(`Duplicate browser test ${key} in ${label}`);
    indexed.set(key, entry);
  }
  return indexed;
}

export function checkBrowser(inventory, ...shards) {
  if (shards.length !== browserShards) {
    throw new Error(`Expected ${browserShards} browser shards, got ${shards.length}`);
  }
  const expected = indexTests(inventory, 'unsharded');
  if (!['setup', 'desktop', 'narrow-phone'].every(
    (project) => inventory.some((entry) => entry.project === project),
  )) {
    throw new Error('Unsharded inventory must include setup and both browser projects');
  }
  const seen = new Set();
  const counts = [];
  const setupIds = [...expected.keys()].filter((key) => key.startsWith('setup:'));
  for (const [offset, tests] of shards.entries()) {
    const label = `browser shard ${offset + 1}`;
    const shard = indexTests(tests, label);
    if (!setupIds.every((key) => shard.has(key))) {
      throw new Error(`Missing setup test IDs in ${label}`);
    }
    let passed = 0;
    let skipped = 0;
    for (const [key, entry] of shard) {
      const original = expected.get(key);
      if (!original || original.file !== entry.file || original.title !== entry.title) {
        throw new Error(`Unexpected browser test ${key} in ${label}`);
      }
      if (entry.project !== 'setup') {
        if (seen.has(key)) throw new Error(`Duplicate browser test ${key} in ${label}`);
        seen.add(key);
      }
      if (entry.status === 'skipped') {
        const exception = skipExceptions.get(`${entry.project}:${entry.file}:${entry.title}`);
        if (!exception || entry.skipReason !== exception) {
          throw new Error(`Unexpected skip in ${label}: ${entry.project} ${entry.file} ${entry.title}`);
        }
        skipped++;
      } else if (entry.status !== 'passed') {
        throw new Error(`Browser test did not pass in ${label}: ${key} ${entry.title} (${entry.status})`);
      } else if (entry.project !== 'setup') {
        passed++;
      }
    }
    if (passed === 0) throw new Error(`${label}: no browser journeys passed`);
    counts.push({ label, passed, skipped });
  }
  for (const key of expected.keys()) {
    if (!key.startsWith('setup:') && !seen.has(key)) throw new Error(`Missing browser test ${key}`);
  }
  return counts;
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'workspace') {
    console.log(`path=${selectWorkspace(args[0])}`);
  } else if (command === 'jobs' && args.length === 17) {
    const reportedState = args.pop();
    const rustReference = args.pop();
    const [docsOnly, rustChanged, eventName] = [args[0], args[11], args[14]];
    const skipsRustOnPush = eventName === 'push' && docsOnly === 'false' && rustChanged === 'false';
    // Judges the commit for itself instead of trusting the result from hygiene.
    const versionState = readVersionState(process.cwd(), 'HEAD');
    if (versionState !== reportedState) {
      throw new Error(`The hygiene job reported version state "${reportedState}", but this commit is ${versionState}.`);
    }
    checkJobs(...args, skipsRustOnPush && confirmRustSkip(rustReference), versionState);
  } else if (command === 'mechanaria' && args.length === 4) {
    checkMechanaria(...args);
  } else if (command === 'shard-jobs') {
    checkShardJobs(JSON.parse(readFileSync(0, 'utf8')).flatMap((page) => page.jobs));
  } else if (command === 'browser' && args.length > 0) {
    const counts = checkBrowser(...args.map((path) => JSON.parse(readFileSync(path, 'utf8'))));
    for (const { label, passed, skipped } of counts) {
      console.log(`${label}: ${passed} passed, ${skipped} documented skips`);
    }
    console.log('Desktop and narrow-phone test IDs match the unsharded inventory.');
  } else {
    throw new Error('Use check.mjs workspace DOCS_ONLY, jobs DOCS_ONLY PATH HYGIENE WORKSPACE TRUSTED_WORKSPACE BROWSER DEPLOY_CHECKS BROWSER_API RELEASE RELEASE_STUDIO_PREVIEW SITE RUST_CHANGED DEPLOY_CHANGED RELEASE_CHANGED EVENT_NAME RUST_REFERENCE VERSION_STATE, mechanaria DOCS_ONLY EVENT_NAME MECHANARIA_CHANGED MECHANARIA, shard-jobs, or browser INVENTORY and one manifest for each shard in order');
  }
}
