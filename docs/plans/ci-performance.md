# CI performance

**Status:** complete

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

- **Status:** merged in #162
- **Depends on:** Slice 1
- **Merge:** on green

CI can reuse successful Nx results across protected main pushes when the private cache is configured. The disposable endpoint tests verify cache hits across workspaces, fallback on rejected access and invalid entries, and capacity under concurrent uploads. Live activation requires separate approval.

Rules:

- Restrict cache access to the opted-in, protected-main workspace job using verified GitHub OIDC claims and a dedicated cache-only tailnet identity.
- Accept only immutable, successful outputless results. Retain entries for up to seven days and reserve space for pending uploads within the 1 GiB cap.
- Treat cache failures as misses or skipped uploads and preserve the task's exit status. Keep the remote cache off by default and keep release and deployment builds uncached.

### Slice 3: Shard browser journeys

- **Status:** merged in #160
- **Depends on:** solar-ridge/3
- **Merge:** on green

The two-shard workflow reached the required check in 13m 11s, down from 19m 54s for the comparable unsharded PR with the same Studio source. Gate jobs consumed 23m 53s of runner time, up from 19m 36s. These first-attempt measurements include setup and aggregation. [Unsharded run](https://github.com/octadecimal/emotiona/actions/runs/49667082279), [two-shard run](https://github.com/octadecimal/emotiona/actions/runs/49676740670).

Rules:

- Run Studio browser journeys once across two isolated shards. Keep failure traces separate for each shard and attempt.
- Require both shard jobs to succeed and cover the complete unsharded desktop and narrow-phone inventory exactly once. Reject empty shards and any skip outside the documented project exceptions.
- Keep the required check on the aggregator. Docs-only changes require successful hygiene and skip workspace and browser jobs. Forward the hygiene job's release-history artifact to the release job.
