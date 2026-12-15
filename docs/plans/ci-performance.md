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

- **Status:** proposed

**Outcome** Enable Nx caching for deterministic Cargo targets whose declared inputs fully describe their results. Start with targets that only report a verdict. Keep build caching disabled until necessary artifacts can be restored in a clean workspace.

**Verify** Compare a clean run, a warm hit, and a forced fresh run. Confirm that relevant source, manifests and lockfile, Rust version, platform, flags and configuration invalidate their affected tasks. Include shared fixtures such as the reference JSON under `docs/` when tests read them. Verify that changed failing input runs the task and fails CI.

### Slice 2: Share Nx results across trusted CI runs

- **Status:** proposed
- **Depends on:** Slice 1
- **Gates:** Confirm the Emotiona cache endpoint, identity and retention policy, and which CI events can read or write.

**Outcome** Use an authenticated Emotiona-specific Nx cache. Start from protected-branch writes, with read-only or isolated PR access if approved, and no fork credentials. Continue running tasks when configuration is missing or the cache is unavailable. Production builds use fresh task results. Infrastructure deployment requires its own approval.

**Verify** With a disposable authenticated server and separate workspaces, show that warm CI reuses the expected task result. Verify unauthorized writes are denied and entries cannot be overwritten. Exercise missing configuration, revoked access, timeout, and invalid or partial entries. Each case must run the underlying task when it cannot restore a result, and a failing task must still fail CI.

### Slice 3: Shard browser journeys

- **Status:** proposed
- **Gates:** The Studio plan has delivered an isolated browser target through Nx, with enough independent journeys to measure sharding benefit.

**Outcome** Run browser journeys on a GitHub Actions matrix using isolated synthetic data and failure traces unique to each shard. Choose the shard count from measured suite and runner startup times. Require each intended shard through the existing `check` status while allowing the docs-only fast path. Browser sharding can ship before remote caching.

**Verify** Compare the combined shard test IDs against the unsharded suite, including browser projects, with every journey present exactly once. Confirm that a failing, missing, unexpectedly skipped, or cancelled shard blocks the required check, and that docs-only PRs still pass on hygiene. If shard results are cached later, include shard index and count, browser, config, fixtures, and application inputs in the cache key.
