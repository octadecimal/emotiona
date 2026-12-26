// Records how the repository and its live instances behave, so a rename or a move
// can be compared with it. It only reads: signed-out GET requests, the GitHub API
// through `gh`, and `deploy.sh select-promotion`.
//
// Usage: node scripts/ci/baseline.mjs [--commit <sha>] [--out <file>]
// See docs/plans/evidence/slotbench-monorepo/README.md.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const instances = { dev: 'https://dev.emotiona.app', production: 'https://emotiona.app' };
const signedOutRoutes = [
  '/', '/index.html', '/sign-in', '/sign-in.html', '/verify', '/verify.html', '/no-such-page',
  '/.vite/manifest.json', '/.vite/release-history.json', '/assets/no-such-file.js',
  '/api/health', '/api/auth/me', '/api/changelog', '/api/games', '/api/admin/accounts', '/api/no-such-route',
];
// Only these are recorded. Others, such as dates, cookies and ray ids, change between calls.
const recordedHeaders = [
  'allow', 'cache-control', 'content-disposition', 'content-security-policy', 'content-type',
  'cross-origin-embedder-policy', 'cross-origin-opener-policy', 'cross-origin-resource-policy',
  'location', 'permissions-policy', 'referrer-policy', 'strict-transport-security', 'vary',
  'www-authenticate', 'x-content-type-options', 'x-frame-options', 'x-robots-tag',
];
const runsPerKind = 10;
const cargoStep = 'Test local Nx Cargo cache reuse and invalidation';
const rustCacheJobs = ['workspace', 'workspace_trusted', 'browser_api'];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const byName = ([left], [right]) => left < right ? -1 : left > right ? 1 : 0;

export function recordHeaders(headers) {
  return Object.fromEntries(recordedHeaders
    .filter((name) => headers.has(name))
    .map((name) => [name, headers.get(name)]));
}

// The job without its part: `workspace (web)` is part of `workspace`. Older runs have no parts.
const jobOf = ({ name }) => name.replace(/ \(.*\)$/, '');

// What kind of green run this is, or null for one the record does not time.
export function runKind(event, jobs) {
  const ran = (name) => jobs.some((job) => jobOf(job) === name && job.conclusion === 'success');
  // Only a push that built a release is timed; a shorter one would lower the median.
  if (event === 'push') return ran('release') ? 'main' : null;
  if (ran('release_studio_preview')) return 'studio';
  const cargo = jobs.some((job) => job.steps?.some((step) => step.name === cargoStep && step.conclusion === 'success'));
  if (cargo && ran('release')) return 'rust';
  const heavy = ['workspace', 'workspace_trusted', 'browser_api', 'release', 'deploy_checks'];
  return jobs.some((job) => job.name === 'hygiene') && !heavy.some(ran) ? 'docs' : null;
}

// The state of the Rust cache a job started with, read from its log.
export function cacheState(log) {
  if (/No cache found\./.test(log)) return 'cold';
  if (/Restored from cache key ".*" full match: false/.test(log)) return 'partial';
  if (/Restored from cache key ".*" full match: true/.test(log)) return 'warm';
  if (/Cache restored from key: browser-api-/.test(log)) return 'binary';
  return 'unused';
}

const seconds = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 1000);

export function timeRun(run, jobs) {
  const ran = jobs.filter((job) => job.conclusion !== 'skipped' && job.started_at && job.completed_at);
  const end = ran.map((job) => job.completed_at).sort().at(-1);
  return {
    run: run.id,
    sha: run.head_sha,
    createdAt: run.created_at,
    elapsedSeconds: seconds(run.run_started_at, end),
    runnerSeconds: ran.reduce((total, job) => total + seconds(job.started_at, job.completed_at), 0),
    jobs: Object.fromEntries(ran.map((job) => [job.name, seconds(job.started_at, job.completed_at)]).sort(byName)),
  };
}

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function output(command, args, options = {}) {
  return execFileSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options }).trim();
}

const gh = (path) => JSON.parse(output('gh', ['api', path]));

async function get(url) {
  return fetch(url, {
    redirect: 'manual',
    headers: { 'cache-control': 'no-cache', 'user-agent': 'emotiona-baseline' },
    signal: AbortSignal.timeout(20_000),
  });
}

async function release(origin) {
  const response = await get(`${origin}/api/health`);
  const body = await response.json();
  if (!response.ok || !/^[0-9a-f]{40}$/.test(body?.release)) throw new Error(`${origin} did not report a release`);
  return body.release;
}

async function routes(origin) {
  const record = [];
  const assets = new Set();
  const visit = async (path) => {
    const response = await get(origin + path);
    const body = Buffer.from(await response.arrayBuffer());
    record.push({ path, status: response.status, headers: recordHeaders(response.headers), bodySha256: sha256(body) });
    return body.toString('utf8');
  };
  for (const path of signedOutRoutes) {
    const body = await visit(path);
    if (path === '/' || path === '/verify') {
      for (const [, asset] of body.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) assets.add(asset);
    }
  }
  for (const asset of [...assets].sort()) await visit(asset);
  return record;
}

function hashTree(root) {
  return Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [relative(root, path).replaceAll('\\', '/'), sha256(readFileSync(path))])
    .sort(byName));
}

// Builds Studio from a clean LF export of the commit, without the release stamp.
// The package is found by its name, so a moved tree builds the same way.
function buildStudio(commit) {
  const work = mkdtempSync(join(tmpdir(), 'emotiona-baseline-'));
  try {
    const source = join(work, 'source');
    mkdirSync(source);
    output('git', ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'archive', '--output', join(work, 'source.tar'), commit]);
    output('tar', ['-xf', '../source.tar'], { cwd: source });
    output('git', ['init', '--quiet'], { cwd: source });
    const manifest = output('git', ['ls-tree', '-r', '--name-only', commit]).split('\n')
      .filter((path) => path.endsWith('/package.json'))
      .find((path) => JSON.parse(readFileSync(join(source, path), 'utf8')).name === '@emotiona/studio');
    if (!manifest) throw new Error(`${commit} has no @emotiona/studio package`);
    const env = { ...process.env, SOURCE_DATE_EPOCH: '0', TZ: 'UTC', LC_ALL: 'C' };
    // A shell finds corepack.cmd on Windows. Both commands are fixed text.
    const run = (command) => {
      const result = spawnSync(command, { cwd: source, env, shell: true, stdio: ['ignore', 2, 2] });
      if (result.status !== 0) throw new Error(`${command} failed`);
    };
    run('corepack pnpm install --frozen-lockfile');
    run('corepack pnpm --filter @emotiona/studio exec vite build');
    return {
      builtWith: { platform: process.platform, arch: process.arch, node: process.version },
      files: hashTree(join(source, dirname(manifest), 'dist')),
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function versions(commit, repository) {
  const history = output(process.execPath, ['scripts/release/history.ts', commit], {
    env: { ...process.env, GITHUB_REPOSITORY: repository, GITHUB_TOKEN: output('gh', ['auth', 'token']) },
  });
  return JSON.parse(history).entries;
}

// Git's own bash on Windows, where a bare `bash` can be WSL's.
function bash() {
  return process.platform === 'win32'
    ? resolve(output('git', ['--exec-path']), '../../../bin/bash.exe')
    : 'bash';
}

function promotion(repository) {
  const work = mkdtempSync(join(tmpdir(), 'emotiona-baseline-'));
  try {
    const out = join(work, 'output').replaceAll('\\', '/');
    writeFileSync(out, '');
    output(bash(), ['deploy/ci/deploy.sh', 'select-promotion'], {
      env: { ...process.env, GITHUB_REPOSITORY: repository, GITHUB_OUTPUT: out, REQUESTED_SHA: '', ALLOW_OLDER: 'false' },
    });
    const fields = Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').map((line) => line.split('=')));
    return { sha: fields.sha, runId: Number(fields['run-id']), provenanceArtifactId: Number(fields['provenance-id']) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function jobLog(repository, job) {
  try {
    return cacheState(output('gh', ['api', `repos/${repository}/actions/jobs/${job}/logs`], { stdio: 'pipe' }));
  } catch {
    return 'unknown'; // GitHub drops logs after 90 days.
  }
}

// The newest green runs of each kind that were created up to `asOf`.
function ciTimes(repository, asOf) {
  const kinds = { studio: [], rust: [], docs: [], main: [] };
  const full = () => Object.values(kinds).every((runs) => runs.length === runsPerKind);
  for (const event of ['pull_request', 'push']) {
    const wanted = event === 'push' ? ['main'] : ['studio', 'rust', 'docs'];
    const branch = event === 'push' ? '&branch=main' : '';
    for (let page = 1; !wanted.every((kind) => kinds[kind].length === runsPerKind); page++) {
      const { workflow_runs: runs } = gh(`repos/${repository}/actions/workflows/ci.yml/runs?event=${event}${branch}` +
        `&status=success&created=%3C%3D${asOf}&per_page=100&page=${page}`);
      if (!runs.length) break;
      // A rerun's times mix attempts, so only first attempts are timed.
      for (const run of runs.filter((candidate) => candidate.run_attempt === 1)) {
        if (wanted.every((kind) => kinds[kind].length === runsPerKind) || full()) break;
        const { jobs } = gh(`repos/${repository}/actions/runs/${run.id}/jobs?per_page=100`);
        const kind = runKind(run.event, jobs);
        if (!kind || kinds[kind].length === runsPerKind) continue;
        const rustCache = Object.fromEntries(jobs
          .filter((job) => rustCacheJobs.includes(jobOf(job)) && job.conclusion === 'success')
          .map((job) => [job.name, jobLog(repository, job.id)])
          .sort(byName));
        kinds[kind].push({
          ...timeRun(run, jobs),
          coldRust: Object.values(rustCache).includes('cold'),
          rustCache,
        });
      }
    }
  }
  const medians = Object.fromEntries(Object.entries(kinds).map(([kind, runs]) => [kind, {
    runs: runs.length,
    elapsedSeconds: median(runs.map((run) => run.elapsedSeconds)),
    runnerSeconds: median(runs.map((run) => run.runnerSeconds)),
  }]));
  return { asOf, medians, ...kinds };
}

async function record(commitArg) {
  const repository = process.env.GITHUB_REPOSITORY
    ?? output('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']);
  const commit = output('git', ['rev-parse', '--verify', `${commitArg}^{commit}`]);
  // CI runs are cut off at the commit's own time, so a later run changes nothing.
  const asOf = new Date(output('git', ['show', '-s', '--format=%cI', commit])).toISOString().replace('.000Z', 'Z');
  const progress = (text) => console.error(`baseline: ${text}`);

  progress('building Studio');
  const studio = buildStudio(commit);
  progress('generating the version list');
  const entries = versions(commit, repository);
  progress('reading the live instances');
  const dev = { release: await release(instances.dev), routes: await routes(instances.dev) };
  const production = { release: await release(instances.production) };
  progress('looking up the promotion');
  const promoted = promotion(repository);
  if (promoted.sha !== dev.release) throw new Error('Dev changed its release while this ran; run it again');
  progress('reading CI times');
  return { commit, repository, studio, versions: entries, dev, production, promotion: promoted, ci: ciTimes(repository, asOf) };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { commit: { type: 'string' }, out: { type: 'string' } } });
  const out = values.out ?? 'docs/plans/evidence/slotbench-monorepo/baseline.json';
  const result = await record(values.commit ?? 'origin/main');
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`);
  console.error(`baseline: wrote ${out}`);
}
