// Summarizes the old repository's last green first-attempt runs. Use: ci-times.mjs <until, ISO time> <out>
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { write } from './records.mjs';

const [until, out] = process.argv.slice(2);
const count = 10;
const run = promisify(execFile);
const api = async path => JSON.parse((await run('gh', ['api', `repos/octadecimal/scenaria/${path}`], { maxBuffer: 1 << 28 })).stdout);
const seconds = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 1000);
const median = values => { const sorted = values.toSorted((a, b) => a - b); const half = sorted.length >> 1; return sorted.length % 2 ? sorted[half] : Math.round((sorted[half - 1] + sorted[half]) / 2); };

async function kind(workflow, event, wanted) {
  const { workflow_runs: runs } = await api(`actions/workflows/${workflow}/runs?event=${event}&status=success&per_page=60&created=${encodeURIComponent(`<=${until}`)}`);
  const kept = [];
  for (let at = 0; at < runs.length && kept.length < count; at += 6) {
    const batch = await Promise.all(runs.slice(at, at + 6).filter(item => item.run_attempt === 1).map(async item => ({ item, jobs: (await api(`actions/runs/${item.id}/jobs`)).jobs })));
    for (const { item, jobs } of batch) {
      const done = jobs.filter(job => job.conclusion === 'success');
      const steps = done.flatMap(job => job.steps).filter(step => step.conclusion === 'success');
      if (!wanted(steps) || kept.length === count) continue;
      const step = name => { const found = steps.find(entry => entry.name === name); return found && seconds(found.started_at, found.completed_at); };
      kept.push({ run: item.id, commit: item.head_sha, elapsed: seconds(item.run_started_at, done.map(job => job.completed_at).toSorted().at(-1)),
        jobs: Object.fromEntries(done.map(job => [job.name, seconds(job.started_at, job.completed_at)])),
        ...(step('Run npm test') && { unitTests: step('Run npm test'), browserTests: step('Run npm run test:browser') }) });
    }
  }
  const of = name => { const values = kept.map(item => item[name]).filter(value => value !== undefined); return values.length ? median(values) : undefined; };
  return { median: { elapsed: of('elapsed'), unitTests: of('unitTests'), browserTests: of('browserTests') }, runs: kept };
}
const full = steps => steps.some(step => step.name === 'Run npm run test:browser');
const [pullRequest, master, documents, recovery] = await Promise.all([
  kind('plans.yml', 'pull_request', full), kind('plans.yml', 'push', full), kind('plans.yml', 'pull_request', steps => !full(steps)), kind('packaged-recovery.yml', 'pull_request', () => true)]);
write(out, "Times of Scenaria's old checks", { until, unit: 'seconds', pullRequest, master, documents, recovery });
