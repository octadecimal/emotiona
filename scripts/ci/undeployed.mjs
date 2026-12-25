// Says when an app change is still waiting to deploy. A push that adds no version
// builds no release, so it can't pick up a deploy that an earlier push missed.
//
//   node scripts/ci/undeployed.mjs LIVE_SHA
//
// Compares the live release with the newest commit up to HEAD that has a version,
// and links that commit's CI run. Prints nothing when they are the same.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { newestVersioned } from '../release/rule.ts';
import { mainRuns } from './passing-run.mjs';

function isAncestor(cwd, ancestor, commit) {
  const { status } = spawnSync('git', ['merge-base', '--is-ancestor', ancestor, commit], { cwd });
  // Git answers 128 for a commit that this checkout does not have.
  return status === 0;
}

export async function describeUndeployed(live, { cwd = process.cwd(), env = process.env, request = fetch } = {}) {
  if (!/^[0-9a-f]{40}$/.test(live)) throw new Error('Expected the full SHA of the live release.');
  const wanted = newestVersioned(cwd, 'HEAD');
  // A run can start before a newer release goes live.
  if (isAncestor(cwd, wanted, live)) return undefined;
  if (!isAncestor(cwd, live, 'HEAD')) {
    return { level: 'warning', message: `The live release ${live} is not in the history of this commit. The newest app change is ${wanted}.` };
  }
  let run;
  let problem = 'No CI run was found for it.';
  try {
    run = (await mainRuns({ env, request }).forCommit(wanted)).sort((a, b) => b.id - a.id)[0];
  } catch (error) {
    problem = `Its CI run could not be read: ${error.message}`;
  }
  const waiting = `App change ${wanted} is not live yet; dev runs ${live}.`;
  if (!run) return { level: 'warning', message: `${waiting} ${problem} The next app change carries it along.` };
  const url = `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${env.GITHUB_REPOSITORY}/actions/runs/${run.id}`;
  return run.status === 'completed'
    ? { level: 'warning', message: `${waiting} Re-run its CI run to deploy it: ${url}` }
    : { level: 'notice', message: `${waiting} Its CI run has not finished: ${url}` };
}

if (import.meta.main) {
  try {
    const found = await describeUndeployed(process.argv[2] ?? '');
    if (found) {
      console.log(`::${found.level}::${found.message}`);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${found.message}\n\n`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
