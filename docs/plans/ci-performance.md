# CI performance

**Status:** active

This plan covers task caching and browser test sharding for Emotiona.

[Planning index](../plans.md)

**Goal** Reuse verified task results across CI runs and run independent browser journeys in parallel while preserving the required `check` and the docs-only fast path.

## Why

Emotiona runs Cargo checks through Nx and Studio browser journeys through Playwright. In [the main run for 93a9d25](https://github.com/octadecimal/emotiona/actions/runs/49526165535), the workspace step took 3 minutes 22 seconds and the Studio browser step took 5 minutes 42 seconds, including setup.

## Decisions

1. Adopt remote caching and browser sharding for Emotiona (user, December 14, 2026).
2. Benchmark sharding against the 25 Studio spec files at `93a9d25` and include newer journeys in the implementation. The desktop and narrow-phone projects use isolated test data. Measure end-to-end elapsed time and total runner minutes, including setup and the final required check. Keep the unsharded path if no measured configuration reduces elapsed time.
3. Target a private cache endpoint at `https://emotiona:8443` on the existing tailnet, configurable for the host's certificate name. Use a dedicated cache-only runner identity and service account, separate from deployment credentials. Require verified GitHub OIDC claims for `octadecimal/emotiona`, `.github/workflows/ci.yml`, the cache audience and a push to protected `refs/heads/main`. Deny PR and fork access. Keep the cache disabled when unconfigured.
4. Use a separate cache directory and quota outside application data, backups and releases. Retain entries for up to seven days with a hard 1 GiB total cap including temporary writes. Refuse uploads safely when full. Allow no new paid services. Confirm disk headroom, tailnet access and TLS before enabling anything. Infrastructure changes and activation require separate approval. Verify the implementation against a disposable endpoint first.

## Slices

### Slice 1: Make deterministic checks cacheable

- **Status:** merged in #117
- **Merge:** on green

Nx now reuses successful Rust format, lint and typecheck results locally. An isolated regression test checks cache hits, forced runs, invalidation and failure reporting.

Rules:

- Include Rust sources, tests, manifests, lockfile, toolchain, platform and configuration in cache decisions. Include external fixtures for checks that compile the tests. Run Cargo again when overrides make reuse unsafe.
- Keep the mixed Rust test suite uncached because it exercises host networking, filesystem permissions and timing. Keep the build uncached until a clean workspace can restore its artifacts.

### Slice 2: Share Nx results across trusted CI runs

- **Status:** in progress
- **Depends on:** Slice 1
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Use an authenticated Emotiona-specific Nx cache. The identity provider and cache service enforce write access using verified GitHub OIDC claims for the repository, approved workflow, and push to protected `main`. PRs have no access by default. Any later PR access is read-only or isolated from the trusted cache, and forks receive no credentials. Cache errors fall back to running tasks, and a rejected upload leaves a passing task successful. Release and deployment builds run with `--skip-nx-cache`. Infrastructure deployment requires its own approval.

**Verify** With a disposable authenticated server and separate workspaces, show that warm CI reuses the expected task result. Verify a same-repository PR cannot obtain a trusted write identity, a read-only miss can complete successfully without uploading, and entries cannot be overwritten. Exercise missing configuration, revoked access, timeout, invalid or partial entries, and storage at capacity. Verify the storage cap holds, a task runs whenever its result cannot be restored, and a failing task still fails CI.

### Slice 3: Shard browser journeys

- **Status:** in progress
- **Depends on:** solar-ridge/3
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Shard the integrated Studio browser suite in a GitHub Actions matrix with isolated synthetic data and failure traces unique to each shard. Choose the shard count from measured suite and runner startup times, and keep every shard nonempty. Move hygiene and the docs-only decision into their own job. Have the workspace and browser jobs depend on it, and run browser journeys once through the matrix. Keep the required `check` name on an aggregator with `if: always()` that requires successful hygiene and accepts skipped workspace or browser jobs only on the docs-only path. Browser sharding can ship before remote caching.

**Verify** At implementation, compare the combined shard test IDs against the unsharded suite, including browser projects, with every journey present exactly once. Keep a CI guard that fails when a shard executes no tests or a test is skipped without an explicitly documented exception for that browser project. Confirm that a failing, missing, skipped, or cancelled shard job blocks the required check on a code PR, and that docs-only PRs still pass on hygiene. If shard results are cached later, include shard index and count, browser, config, fixtures, and application inputs in the cache key.

#### Benchmark the two-shard candidate

For each fresh run, collect timestamps for the workflow and its jobs. Replace `RUN_ID` with the run ID and use attempt 1 to avoid mixing partial reruns.

```bash
repo=octadecimal/emotiona
run=RUN_ID
gh api "repos/$repo/actions/runs/$run" --jq '{event, head_sha, created_at, run_attempt}'
gh api --paginate "repos/$repo/actions/runs/$run/attempts/1/jobs?per_page=100" --jq '
  .jobs[] | select(.started_at and .completed_at) |
  {name, conclusion, started_at, completed_at, runner_seconds:
    ((.completed_at | fromdateiso8601) - (.started_at | fromdateiso8601)), steps:
    [.steps[] | select(.started_at and .completed_at) |
      {name, seconds: ((.completed_at | fromdateiso8601) - (.started_at | fromdateiso8601))}]}'
```

- **Time to the required check** is `check.completed_at - run.created_at`. It includes queueing, job startup, the slowest dependency, and the aggregator.
- **Runner minutes through the required check** are the sum of each gate job's `runner_seconds / 60`, including overlapping jobs. Sum `hygiene`, `workspace`, both `browser` jobs, and `check` for the candidate. The unsharded workflow has one `check` job. The full-workflow total also includes any executed `release` and `deploy` jobs.
- Compare both successful runs on the same suite revision, event type, runner image, and cache conditions where possible. Use the step breakdown to compare setup costs and shard balance. The historical main run `49526165535` took 11m44s to the required check and used 11m42s of gate runner time. Its workspace and browser steps took 3m22s and 5m42s. New journeys and the push-versus-PR difference make that run a reference point for a fresh unsharded baseline on the candidate's base.
