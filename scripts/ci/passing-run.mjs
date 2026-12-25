// Finds a push run of this workflow on main that passed for a commit.
//
//   node scripts/ci/passing-run.mjs SHA
//
// Prints the run's ID. Being live is not proof that a release passed: an operator
// can activate one by hand, and `release` uploads its archive even when `check`
// fails. So both jobs must have succeeded in the run's latest attempt. An earlier
// attempt doesn't count, because a full rerun can take the docs-only path and
// pass `check` without running Rust. A partial rerun lists the jobs it carried
// over under the new attempt, so those still count.
//
// Any failed request, incomplete list or unexpected value is an error.

const requiredJobs = ['check', 'release'];

// Reads this workflow's push runs on main for a commit, and the latest jobs of a run.
export function mainRuns({ env = process.env, request = fetch } = {}) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GH_TOKEN } = env;
  if (!GITHUB_API_URL || !GITHUB_REPOSITORY || !GITHUB_RUN_ID || !GH_TOKEN) {
    throw new Error('GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID and GH_TOKEN are required.');
  }
  // One limit for the whole lookup, so a slow API cannot hold up CI.
  const signal = AbortSignal.timeout(30_000);

  const get = async (path) => {
    const response = await request(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/${path}`, {
      signal,
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${GH_TOKEN}` },
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}.`);
    return response.json();
  };
  const list = async (path, key) => {
    const items = [];
    for (let page = 1; ; page++) {
      const body = await get(`${path}&per_page=100&page=${page}`);
      if (!Array.isArray(body?.[key]) || !Number.isSafeInteger(body.total_count)) {
        throw new Error(`GitHub gave an unexpected answer for ${path}.`);
      }
      items.push(...body[key]);
      if (items.length === body.total_count) return items;
      if (items.length > body.total_count || body[key].length === 0) {
        throw new Error(`GitHub gave an incomplete list for ${path}.`);
      }
    }
  };

  return {
    // Every run is looked up by its commit, so any number of later runs can't hide it.
    async forCommit(sha) {
      if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Expected a full commit SHA.');
      const workflow = (await get(`runs/${GITHUB_RUN_ID}`))?.workflow_id;
      if (!Number.isSafeInteger(workflow)) throw new Error("GitHub did not give this run's workflow.");
      const runs = await list(`workflows/${workflow}/runs?branch=main&event=push&head_sha=${sha}`, 'workflow_runs');
      return runs.filter((run) => Number.isSafeInteger(run?.id) && run.workflow_id === workflow && run.head_sha === sha
        && run.event === 'push' && run.head_branch === 'main');
    },
    latestJobs: (id) => list(`runs/${id}/jobs?filter=latest`, 'jobs'),
  };
}

export async function findPassingRun(sha, options) {
  const runs = mainRuns(options);
  for (const run of await runs.forCommit(sha)) {
    // Without a real attempt number, the jobs below would match on a missing value.
    if (!Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) continue;
    const jobs = await runs.latestJobs(run.id);
    const passed = requiredJobs.every((name) => {
      const named = jobs.filter((job) => job?.name === name);
      return named.length === 1 && named[0].run_attempt === run.run_attempt
        && named[0].status === 'completed' && named[0].conclusion === 'success';
    });
    if (passed) return run.id;
  }
  throw new Error(`No run of this workflow on main passed ${requiredJobs.join(' and ')} for ${sha}.`);
}

if (import.meta.main) {
  try {
    console.log(await findPassingRun(process.argv[2] ?? ''));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
