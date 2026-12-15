# CI performance

**Status:** proposed

This plan applies Folkstead's shared task caching and browser test sharding to Emotiona. All slices are proposed.

[Planning index](../plans.md)

**Goal** Reuse verified task results across CI runs and run independent browser journeys in parallel while preserving the required `check` and the docs-only fast path.

## Why

Emotiona's five Nx targets delegate to Cargo and currently disable caching. The Studio implementation has no browser test target yet. Folkstead's CI measures and runs real Playwright journeys across runners and reuses deterministic Nx results across runs.

## Decisions

1. Adopt remote caching and browser sharding for Emotiona (user, December 14, 2026).

## Slices

### Slice 1: Make deterministic checks cacheable

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Enable Nx caching for deterministic Cargo targets whose declared inputs fully describe their results. Start with targets that only report a verdict. Keep build caching disabled until necessary artifacts can be restored in a clean workspace.

**Verify** Compare a clean run, a warm hit, and a forced fresh run. Confirm that relevant source, manifests and lockfile, Rust version, platform, flags and configuration invalidate their affected tasks. Include shared fixtures such as the reference JSON under `docs/` when tests read them. Verify that changed failing input runs the task and fails CI.

### Slice 2: Share Nx results across trusted CI runs

- **Status:** proposed
- **Depends on:** Slice 1
- **Gates:** Confirm the endpoint, identity, retention, and storage cap within the approved operating budget. Keep cache storage isolated from application data.

**Outcome** Use an authenticated Emotiona-specific Nx cache. The identity provider and cache service enforce write access using verified GitHub OIDC claims for the repository, approved workflow, and push to protected `main`. PRs have no access by default. Any later PR access is read-only or isolated from the trusted cache, and forks receive no credentials. Cache errors fall back to running tasks, and a rejected upload leaves a passing task successful. Release and deployment builds run with `--skip-nx-cache`. Infrastructure deployment requires its own approval.

**Verify** With a disposable authenticated server and separate workspaces, show that warm CI reuses the expected task result. Verify a same-repository PR cannot obtain a trusted write identity, a read-only miss can complete successfully without uploading, and entries cannot be overwritten. Exercise missing configuration, revoked access, timeout, invalid or partial entries, and storage at capacity. Verify the storage cap holds, a task runs whenever its result cannot be restored, and a failing task still fails CI.

### Slice 3: Shard browser journeys

- **Status:** proposed
- **Depends on:** solar-ridge/3
- **Gates:** The isolated Studio browser suite has enough independent journeys to measure a sharding benefit.

**Outcome** Shard the integrated Studio browser suite in a GitHub Actions matrix with isolated synthetic data and failure traces unique to each shard. Choose the shard count from measured suite and runner startup times, and keep every shard nonempty. Move hygiene and the docs-only decision into their own job. Have the workspace and browser jobs depend on it, and run browser journeys once through the matrix. Keep the required `check` name on an aggregator with `if: always()` that requires successful hygiene and accepts skipped workspace or browser jobs only on the docs-only path. Browser sharding can ship before remote caching.

**Verify** At implementation, compare the combined shard test IDs against the unsharded suite, including browser projects, with every journey present exactly once. Keep a CI guard that fails when a shard executes no tests or a test is skipped without an explicitly documented exception for that browser project. Confirm that a failing, missing, skipped, or cancelled shard job blocks the required check on a code PR, and that docs-only PRs still pass on hygiene. If shard results are cached later, include shard index and count, browser, config, fixtures, and application inputs in the cache key.
