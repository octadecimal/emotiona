# Frontend and Rust build isolation

**Status:** proposed

Proposed on Dec 18, 2026. No slices are authorized yet.

[Planning index](../plans.md)

**Goal** Contributors and pull-request CI skip unchanged Rust builds, checks, and tests when only frontend (`apps/studio/`) or other non-Rust files change—locally across Windows GNU/MSVC and multiple worktrees as well as in CI—while preserving full verification when Rust, Cargo, or shared fixtures change and keeping `push` to `main` release builds 100% clean from source.

## Why

An audit of the last 28 non-docs merged pull requests showed that 19 (**67.9%**) changed only frontend or non-Rust files, with zero changes to Rust sources, Cargo manifests, lockfiles, or shared fixtures. Yet both local workflows and CI rebuild and re-test Rust unconditionally:

- **CI pull requests** (verified across four frontend-only runs: `50257882216`, `50257169270`, `50256102511`, `50246906651`) took **6m 43s–9m 37s** wall time and **29.4–33.8 runner-minutes**:
  - `workspace` ran **314–524s** (critical path in three of four PRs); Rust targets consumed **184–323s** (**67.0–68.6%** of `corepack pnpm check`, led by `rust-workspace:test` at **160–285s**) plus **9–13s** for Rust toolchain/cache setup.
  - `browser_api` ran **69–95s** (including **53–73s** compiling workspace crates in `--release` because `Swatinem/rust-cache` defaults to `cache-workspace-crates: false`, plus **9–16s** cache restore), blocking all four Playwright shards.
  - `release` spent **133–163s** running two clean uncached `cargo build --release -p emotiona-api` passes compared to **~1.8s** total for two `studio:build` passes.
  - `deploy_checks` consumed **150–193s** off the critical path even when `deploy/`, workflows, and CI change-detection scripts were untouched.
  - Combined Rust overhead on frontend-only PRs totaled **7.2–9.1 runner-minutes** per PR, plus **2.5–3.2 runner-minutes** for unchanged `deploy_checks`.
  - Remote Nx caching (`EMOTIONA_CACHE_*`) is unconfigured and intentionally restricted to protected `push` to `main` runs (`ci-performance/2`).
- **Local development** hits four separate sources of unnecessary work:
  - `scripts/ci/cargo-cache-input.mjs` unconditionally invokes `vswhere.exe` on `win32`, throwing `ENOENT` on Windows GNU (`x86_64-pc-windows-gnu`) hosts and falling back to `randomUUID()` on every invocation (causing 0% local Nx cache hits for Rust format/lint/typecheck).
  - `project.json` omits `docs/reel-strips/v3/*.json` from `cargoCompile`, even though `crates/emotiona-api` (`src/v3/search.rs`, `tests/drain.rs`, `tests/games.rs`, `tests/reels.rs`) and `crates/emotiona-core` (`src/reels/stream.rs`, `src/reels/tests.rs`) embed those fixtures via `include_str!`.
  - `apps/studio/project.json` defines no `cache: true`, `inputs`, `outputs`, or `implicitDependencies`, so Studio checks never hit local Nx cache and `nx affected` misses Studio when shared fixtures under `crates/emotiona-contract/tests/fixtures/` or `docs/` change.
  - `apps/studio/e2e/run.ts` always runs `cargo build --locked --release` unless `EMOTIONA_E2E_PREBUILT_API=true`. In fresh worktrees this incurs a **~2m 00s** cold release build (119.7s measured) and duplicates **~8.3–12.0 GB** `target/` trees across worktrees.

The workspace dependency graph is strictly asymmetric: `crates/` has zero references to `apps/studio/`, and non-test binary builds (`emotiona-api`, `inspect`) depend strictly on `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`, and `crates/**` (every `docs/` `include_str!` sits inside `#[cfg(test)]` or `tests/`). Conversely, `apps/studio/` imports JSON and text fixtures from `crates/emotiona-contract/tests/fixtures/**` and `docs/{solar-ridge,symbol-model,reel-strips}/**/*.json`, so Rust or fixture changes must continue running Studio checks and browser E2E.

## Decisions

1. Fix local Nx caching for Rust on Windows GNU and MSVC (`scripts/ci/cargo-cache-input.mjs`), add the missing `docs/reel-strips/v3/*.json` input to `project.json`, enable Nx caching with complete inputs on `apps/studio/project.json`, add an automatic content-addressed prebuilt binary cache to `apps/studio/e2e/run.ts` (keyed on Rust inputs and toolchain, with opt-out), and add Studio/affected local check scripts in `package.json` while keeping `corepack pnpm check` full-workspace by default (user, Dec 18, 2026).
2. Extend `scripts/ci/changes.sh` to emit fail-closed change flags (`rust_changed`, `deploy_changed`, `release_changed`) from the verified merge-parent diff. On pull requests, skip unchanged `rust-workspace` checks in `workspace` and skip `deploy_checks` when deploy inputs are untouched. On `push` to `main`, keep full Rust checks, full `deploy_checks`, and full from-source `release` builds whenever `docs_only` is `false` as defense-in-depth (user, Dec 18, 2026).
3. Cache compiled `target/release/emotiona-api` and `target/release/examples/inspect` in the CI `browser_api` job via `actions/cache` keyed on runner OS/arch and the hash of `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`, and `crates/**`, falling back to `Swatinem/rust-cache` and `cargo build --locked --release` on cache miss. Keep `browser_api` strictly as a test/PR-preview binary, never used for `main` production releases (user, Dec 18, 2026).
4. On `pull_request` when Rust and release inputs are unchanged (`rust_changed == 'false'` and `release_changed == 'false'`), verify release packaging in Studio-only preview mode (Option A): reuse the current run's `browser_api` `emotiona-api` binary to run 2× clean `studio:build` reproducibility checks, `package.sh`, `stamp.ts verify`, and `smoke.sh`. On `push` to `main` and on Rust or release-input PRs, keep `release` 100% unchanged: clean from-source double build of both `emotiona-api` and Studio, full reproducibility check, smoke test, and upload/deploy on `main` (user, Dec 18, 2026).
5. Every slice in this plan uses `- **Merge:** on green` (user, Dec 18, 2026).

## Slices

Slices 1 and 3 are independent and can start immediately in parallel. Once Slice 1 merges, Slices 2 and 4 can run in parallel (Slice 2 imports Slice 1's shared Cargo override/toolchain helpers; Slice 4 gates Slice 1's `cargo-cache.test.mjs` CI step and calls `check:studio`). Slice 5 starts once Slices 3 and 4 merge. Shared-surface ownership and work in flight:

- `.github/workflows/ci.yml`: Slice 1 adds `cargo-cache.test.mjs` and `studio-cache.test.mjs` to `&workspace-steps`; Slice 3 owns `browser_api`; Slice 4 owns `hygiene`, `deploy_checks`, `&workspace-steps` Rust-scoping, and `check` after Slice 1 merges; Slice 5 owns `release`, `release_studio_preview`, and `check`'s release-path validation after Slices 3 and 4 merge. Open PR #316 (`hosting/10`) edits only the `deploy` job (`fetch-depth: 0`), which does not overlap any job in this plan.
- `scripts/ci/cargo-cache-input.mjs` and `scripts/ci/cargo-cache-input.d.ts`: owned by Slice 1 (self-contained single `.mjs` file so `remote-cache.test.mjs`'s single-file copy stays intact); consumed read-only by Slice 2.
- `apps/studio/project.json` and `README.md`: owned by Slice 1 first, then extended by Slice 2 after Slice 1 merges (zero concurrent conflict).
- `scripts/ci/check.mjs` and `scripts/ci/check.test.mjs`: owned by Slice 4 first (`checkJobs` flag validation), then extended by Slice 5 (`release` vs `release_studio_preview` mutual exclusivity and workflow-contract tests).

### Slice 1: Fix local Nx caching, fixture inputs, and scoped Studio checks

- **Status:** in progress
- **Merge:** on green

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/323 (96b235b8bb2b0eb7da966a3443c38477ac7e6d4e) on Dec 18, 2026.

**Outcome** Local Nx caching works on Windows GNU and MSVC for Rust checks, includes all Rust and Studio fixture inputs, caches deterministic Studio checks cleanly without breaking the outputless remote-cache protocol, runs both local-cache regression suites in CI, and provides fast local Studio and affected check commands alongside full `corepack pnpm check`.

The slice covers:

- Updating `scripts/ci/cargo-cache-input.mjs` to inspect the active `host:` triple from `rustc -vV` on `win32` (Decision 1): use `vswhere.exe` (guarding missing `ProgramFiles(x86)`) only for `-msvc` hosts, probe `gcc --version`, `ar --version`, and `ld --version` for `-gnu` hosts, and fail closed (throw so `fingerprint()` falls back to `randomUUID()`) for unknown `win32` triples or missing tools. Keep the existing `cc`/`ar`/`ld` probe on Linux and macOS.
- Exporting reusable, parameterized helpers from `scripts/ci/cargo-cache-input.mjs` (guarded with `if (import.meta.main)` so standalone CLI invocation and `remote-cache.test.mjs`'s single-file copy stay unchanged) plus a sibling `scripts/ci/cargo-cache-input.d.ts` declaration file so TypeScript consumers (Slice 2) reuse the exact audited env-override regexes, custom `.cargo/config*` discovery, and Windows GNU/MSVC native-tool probing without drift.
- Adding `"{projectRoot}/docs/reel-strips/v3/*.json"` to `namedInputs.cargoCompile` in `project.json` so `rust-workspace:lint` and `rust-workspace:typecheck` invalidate when v3 reel-strip fixtures change (Decision 1). Keep `rust-workspace:test` and `rust-workspace:build` uncached (`ci-performance/1`).
- Extending `scripts/ci/cargo-cache.test.mjs` to verify `docs/reel-strips/v3/*.json` invalidation and add focused unit tests covering Windows `-gnu`, `-msvc`, and unknown-triple fail-closed native-tool resolution.
- Updating `apps/studio/project.json` to add `implicitDependencies: ["rust-workspace"]` (so `nx affected` preserves the asymmetric dependency graph: Studio changes affect only `studio`, while Rust or fixture changes affect both `rust-workspace` and `studio`), complete `namedInputs` (`studioSources` excluding `dist`, `playwright-report`, `test-results`, `e2e/.auth`; workspace lockfile, `package.json`, `pnpm-workspace.yaml`, `.nvmrc`, and `{ "runtime": "node -v" }`; plus `studioFixtures` covering `crates/emotiona-contract/tests/fixtures/**/*`, `docs/solar-ridge/reference/*.json`, `docs/solar-ridge/service/*.json`, `docs/symbol-model/v2/*.json`, and `docs/reel-strips/v3/*.json`), and `cache: true` with `outputs: []` on `format`, `lint`, `typecheck`, and `test` (keeping `build`, `dev`, and `e2e` as `cache: false` to stay consistent with `ci-performance/1` and `ci-performance/2`'s outputless-only remote cache).
- Adding `scripts/ci/studio-cache.test.mjs` using a lightweight isolated sandbox workspace (symlinking `node_modules` and `apps/studio/node_modules`, mirroring `cargo-cache.test.mjs`) to verify Studio Nx cache hits, `--skip-nx-cache`, invalidation on Studio source and external fixture edits (`crates/emotiona-contract/tests/fixtures/` and `docs/`), asymmetric `nx show projects --affected` resolution, and uncached `studio:build`.
- Wiring `node --test scripts/ci/cargo-cache.test.mjs` and `node --test scripts/ci/studio-cache.test.mjs` into `&workspace-steps` in `.github/workflows/ci.yml` so CI executes both cache regression suites on merge (Slice 4 will later gate `cargo-cache.test.mjs` on `rust_changed != 'false'` while keeping `studio-cache.test.mjs` running on every non-docs PR).
- Adding `check:studio` (`node scripts/ci/remote-cache-client.mjs run-many --projects=studio --targets=format,lint,typecheck,test,build --parallel=1 --nxBail`) and `check:affected` (`nx affected --targets=format,lint,typecheck,test,build --parallel=1 --nxBail` with `defaultBase: "main"` in `nx.json`) to `package.json` while keeping `check` full-workspace by default (Decision 1).
- Updating `README.md` under `### Workspace checks` to document Windows GNU/MSVC caching, `corepack pnpm check:studio`, and `corepack pnpm check:affected`.

**Verify** Run `node --test scripts/ci/cargo-cache.test.mjs scripts/ci/studio-cache.test.mjs`, verify back-to-back `corepack pnpm exec nx run rust-workspace:format` and `corepack pnpm exec nx run studio:typecheck` hit the local Nx cache, verify `corepack pnpm exec nx show projects --affected --files=apps/studio/src/main.tsx` returns only `studio` while `--files=docs/reel-strips/v3/examples.json` and `--files=crates/emotiona-contract/tests/fixtures/lines-v1.json` return both `rust-workspace` and `studio`, run `corepack pnpm check` and `bash deploy/ci/test-deploy.sh`, and confirm both new cache test steps pass in CI.

### Slice 2: Add content-addressed local E2E binary cache

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/323 (96b235b8bb2b0eb7da966a3443c38477ac7e6d4e) on Dec 18, 2026.

**Outcome** Local `studio:e2e` runs across worktrees automatically reuse content-addressed `emotiona-api` and `examples/inspect` release binaries whenever Rust inputs and toolchain match, avoiding ~2-minute cold builds and multi-gigabyte per-worktree `target/` directories while remaining fail-closed against env overrides, custom target dirs, mid-build edits, and concurrent races.

The slice covers:

- Adding `apps/studio/e2e/bin-cache.ts` (Decision 1) that imports the audited env-override, custom-`.cargo/config*`, and Windows GNU/MSVC native-tool helpers exported by `scripts/ci/cargo-cache-input.mjs` (via `scripts/ci/cargo-cache-input.d.ts`) rather than maintaining a second override list:
  - Computes a deterministic SHA-256 key from sorted POSIX relative paths and contents of `Cargo.toml`, `Cargo.lock`, `rust-toolchain*`, and all files under `crates/` (bypassing the cache if any symlink is encountered), combined with the shared toolchain/host/native-tool fingerprint.
  - Fails closed (bypasses the binary cache) whenever any build-affecting env override matches the shared `cargo-cache-input.mjs` override set, whenever `CARGO_TARGET_DIR`, `CARGO_BUILD_TARGET_DIR`, or `CARGO_BUILD_BUILD_DIR` is set (preventing relative-path mismatches or cross-worktree shared-target races), or whenever custom `.cargo/config*` files exist.
- Storing cached entries under `EMOTIONA_E2E_BIN_CACHE_DIR` or the OS user cache directory (`%LOCALAPPDATA%/emotiona/e2e-bin-cache` on Windows, `~/Library/Caches/emotiona/e2e-bin-cache` on macOS, `$XDG_CACHE_HOME` or `~/.cache/emotiona/e2e-bin-cache` on Linux) in `<root>/<key>/` containing `emotiona-api(.exe)`, `inspect(.exe)`, and `meta.json` (key, binary SHA-256 digests, and timestamp).
- Verifying regular-file status and binary SHA-256 digests against `meta.json` before reusing a cache hit (touching `meta.json` mtime for LRU tracking), and pointing `EMOTIONA_E2E_API_BIN` and `EMOTIONA_E2E_PACKAGE_CONSUMER` directly at the cached entry so fresh worktrees do not need to create `target/`.
- Protecting cache publication against mid-build source mutations and concurrent builds:
  - On a cache miss, acquire a lightweight per-worktree lockfile in `<repoRoot>/target/.emotiona-e2e-build.lock` (if contended, run without publishing) and run `cargo build --locked --release --message-format=json-render-diagnostics -p emotiona-api --bin emotiona-api -p emotiona-export --example inspect`, extracting the exact executable paths for `emotiona-api` and `inspect` from Cargo's compiler-artifact JSON messages.
  - Recompute the content key after `cargo build` finishes and before staging; if the key changed during the build (e.g., Rust sources were edited mid-compile), log a warning and skip publishing while still running E2E with the built binaries.
  - Stage binaries and `meta.json` into a unique sibling `.tmp-<key>-<pid>-<random>` directory and atomically `rename` into `<root>/<key>`, safely handling concurrent worktree races (`EEXIST`/`ENOTEMPTY`/`EPERM`/`EACCES` on Windows) and pruning entries beyond the 5 most recently used (plus stale `.tmp-*` dirs older than 1 hour) while ignoring Windows file-lock errors (`EBUSY`/`EPERM`). Any cache I/O or integrity error logs a warning and falls back to the local Cargo build rather than failing E2E.
- Integrating `bin-cache.ts` into `apps/studio/e2e/run.ts`: keep `EMOTIONA_E2E_PREBUILT_API=true` (used by CI) completely unchanged; allow local opt-out via `EMOTIONA_E2E_BIN_CACHE=false` or `--no-bin-cache` (stripped from args forwarded to Playwright); resolve any relative `CARGO_TARGET_DIR` against `repoRoot` (matching Cargo's cwd) on non-cached builds.
- Updating `apps/studio/project.json` to include `{workspaceRoot}/scripts/ci/cargo-cache-input.mjs` and `{workspaceRoot}/scripts/ci/cargo-cache-input.d.ts` in `studioFixtures` so Studio lint, typecheck, and test caches invalidate if the shared helper changes.
- Adding Vitest Node-environment tests in `apps/studio/src/e2e-bin-cache.test.ts` (following `apps/studio/src/e2e-flaky.test.ts` so Playwright's `testDir: "./e2e"` does not discover unit tests) covering key stability, invalidation on Cargo/crate/toolchain changes, fail-closed bypass on shared env overrides (including `HOST_`/`TARGET_` compiler vars, `CARGO_TARGET_DIR`, `CARGO_BUILD_TARGET_DIR`, `CARGO_BUILD_BUILD_DIR`, custom `.cargo/config.toml`, and symlinks), mid-build key-change skip-publish, Cargo JSON artifact-path extraction, corrupt-entry rebuild, concurrent publish collision, LRU pruning, and `--no-bin-cache` stripping.
- Adding a short note in `README.md` documenting automatic local E2E binary reuse, `EMOTIONA_E2E_BIN_CACHE_DIR`, and `EMOTIONA_E2E_BIN_CACHE=false` / `--no-bin-cache`.

**Verify** Run `corepack pnpm exec nx run studio:test` (confirming `src/e2e-bin-cache.test.ts` passes), run `node --test scripts/ci/studio-cache.test.mjs`, run `corepack pnpm exec nx run studio:e2e -- auth.spec.ts` twice (first populating a temporary `EMOTIONA_E2E_BIN_CACHE_DIR` and second hitting the cache without compiling Cargo), verify `--no-bin-cache` forces a local Cargo build, and run `corepack pnpm check`.

### Slice 3: Cache compiled `browser_api` binaries in CI

- **Status:** in progress
- **Merge:** on green

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/323 (96b235b8bb2b0eb7da966a3443c38477ac7e6d4e) on Dec 18, 2026.

**Outcome** The CI `browser_api` job restores precompiled `emotiona-api` and `examples/inspect` binaries in seconds on cache hit and reliably saves them on cache miss before `Swatinem/rust-cache`'s post-job cleanup runs, while keeping `browser_api` strictly separate from production `main` release builds.

The slice covers:

- Pinning `browser_api` in `.github/workflows/ci.yml` to `runs-on: ubuntu-24.04` (matching `release` and `deploy` so glibc ABI stays permanently compatible with both `browser` shards and Slice 5's PR preview handoff, and stabilizing the OS component of the cache key).
- Using separate SHA-pinned `actions/cache/restore` and `actions/cache/save` steps in `browser_api` (Decision 3) so binary saving happens explicitly before `Swatinem/rust-cache`'s post-job `cleanTargetDir` cleanup deletes `target/release/emotiona-api` and `target/release/examples/inspect`:
  - Step 1 (`id: bin-cache`): `actions/cache/restore@<40-char-sha>` for paths `target/release/emotiona-api` and `target/release/examples/inspect` with exact key `browser-api-v1-ubuntu-24.04-${{ runner.arch }}-${{ hashFiles('Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'crates/**') }}` and no `restore-keys` (never restoring a binary built from different Rust inputs).
  - Step 2 & 3 (gated on `steps.bin-cache.outputs.cache-hit != 'true'`): `Swatinem/rust-cache` and `cargo build --locked --release -p emotiona-api --bin emotiona-api -p emotiona-export --example inspect` so exact hits skip both Cargo compilation and `Swatinem/rust-cache` restore/save overhead.
  - Step 4: post-cache/build verification (`chmod +x` and asserting both binaries exist as non-empty regular executable files).
  - Step 5 (gated on `steps.bin-cache.outputs.cache-hit != 'true'`): `actions/cache/save@<40-char-sha>` with the same exact key and paths, running immediately after verification while both binaries are guaranteed present on disk.
  - Step 6: `actions/upload-artifact` uploading `browser-api-${{ github.run_attempt }}` unchanged.

**Verify** Run `bash deploy/ci/test-deploy.sh` and `node --test scripts/ci/check.test.mjs`, push the PR and confirm in CI that `browser_api` builds, verifies, and explicitly saves the binary cache on a cold key (check the `actions/cache/save` step log confirms a saved cache even when `Swatinem/rust-cache` runs cleanup), all four `browser` shards pass using the uploaded artifact, and a follow-up push (or rerun) logs an exact `actions/cache/restore` hit and skips `Swatinem/rust-cache`, `cargo build`, and `actions/cache/save`.

### Slice 4: Scope PR workspace and deploy checks by changed paths

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/323 (96b235b8bb2b0eb7da966a3443c38477ac7e6d4e) on Dec 18, 2026.

**Outcome** Frontend-only pull requests skip Rust toolchain setup, Cargo tests/checks in `workspace`, and `deploy_checks` when deploy/workflow/CI inputs are untouched, saving ~5.5–8.5 runner-minutes per PR, while Rust/fixture/CI PRs and all non-docs `push` to `main` runs continue executing the full workspace and deploy suites.

The slice covers:

- Extending `scripts/ci/changes.sh` to emit fail-closed `rust_changed`, `deploy_changed`, and `release_changed` outputs alongside `base_sha` and `docs_only` from the verified `$base_sha..HEAD` diff (Decision 2):
  - Preserve `is_docs_only_diff` and its `(exclude,glob)` lines verbatim so `deploy/ci/test-deploy.sh`'s glob-parity check remains intact, and keep the live-release `/api/health` guard on `push` to `main` unchanged.
  - On `docs_only=true` (after the live-release check), emit `rust_changed=false`, `deploy_changed=false`, `release_changed=false`.
  - On any non-`pull_request` event (including `push` to `main`) with `docs_only=false`, emit `rust_changed=true`, `deploy_changed=true`, `release_changed=true` (defense-in-depth on `main`).
  - On `pull_request` with `docs_only=false`, inspect every changed path via `git diff --name-only --no-renames -z "$base_sha" HEAD --` (exiting non-zero on `git diff` error and failing closed to all-`true` if empty):
    - Docs-only paths (using the exact same `*.md`, single-segment `docs/plans/mockups/*/*.html`, and `docs/` image rules as `is_docs_only_diff`) and `apps/studio/**` set no flags.
    - `deploy/**` sets `deploy_changed=true`.
    - `scripts/release/**` sets `release_changed=true`.
    - `.github/workflows/**` and `scripts/ci/**` set `rust_changed=true`, `deploy_changed=true`, and `release_changed=true` (ensuring `deploy/ci/test-deploy.sh` validates workflow and `changes.sh` contracts whenever they change).
    - Every other path (including `crates/**`, `Cargo.toml`, `Cargo.lock`, `rust-toolchain*`, `docs/**/*.json`, `LICENSE`, `package.json`, `pnpm-lock.yaml`, `project.json`, `nx.json`, `.nvmrc`, or any new top-level file) sets `rust_changed=true` and `release_changed=true`.
- Updating `scripts/ci/check.mjs` (`checkJobs`) to require explicit `'true'`/`'false'` values for `rust_changed`, `deploy_changed`, and `release_changed` plus `event_name`, enforcing `deploy_checks == 'success'` when `docs_only == 'false' && deploy_changed == 'true'`, `deploy_checks == 'skipped'` when `docs_only == 'true' || deploy_changed == 'false'`, and failing if any non-`pull_request` run with `docs_only == 'false'` has a `'false'` flag.
- Updating `.github/workflows/ci.yml`:
  - Export `rust_changed`, `deploy_changed`, and `release_changed` in `hygiene.outputs`.
  - Gate `deploy_checks` on `needs.hygiene.outputs.docs_only == 'false' && needs.hygiene.outputs.deploy_changed != 'false'` (fail closed on missing output).
  - In `&workspace-steps` (shared by `workspace` and `workspace_trusted`), gate `Select the Rust toolchain`, `Swatinem/rust-cache`, `Test the remote cache with disposable local endpoints` (`remote-cache.test.mjs`, which invokes `rust-workspace:format` and would otherwise trigger a rustup download inside `cargo-cache-input.mjs`'s 5s probe timeout), and `Test local Nx Cargo cache reuse and invalidation` (`cargo-cache.test.mjs`) on `needs.hygiene.outputs.rust_changed != 'false'`. Keep `Test local Nx Studio cache reuse and invalidation` (`studio-cache.test.mjs`) ungated so Studio cache inputs are verified on every non-docs PR.
  - In `Run workspace checks`, run `corepack pnpm check:studio` only when `GITHUB_EVENT_NAME == 'pull_request'` and `RUST_CHANGED == 'false'`, otherwise running full `corepack pnpm check`.
  - Pass `RUST_CHANGED`, `DEPLOY_CHANGED`, `RELEASE_CHANGED`, and `GITHUB_EVENT_NAME` to `scripts/ci/check.mjs jobs` in `check`.
- Expanding `scripts/ci/changes.test.mjs` and `scripts/ci/check.test.mjs` to cover frontend-only PRs, Rust PRs, shared fixture PRs, deploy-only PRs, release-script PRs, CI workflow/script PRs, cross-boundary `git mv` renames, `docs_only` runs, and `push` to `main` defense-in-depth (including live-release flip to `docs_only=false`).

**Verify** Run `node --test scripts/ci/changes.test.mjs scripts/ci/check.test.mjs`, `bash deploy/ci/test-deploy.sh`, and `corepack pnpm check`. Confirm in the slice PR's CI run that editing `.github/workflows/ci.yml` and `scripts/ci/` fails closed to running full Rust workspace checks, `remote-cache.test.mjs`, `cargo-cache.test.mjs`, `studio-cache.test.mjs`, and `deploy_checks`. Before marking the slice PR ready to merge, run a temporary draft probe PR targeting the slice branch whose diff touches only a file under `apps/studio/`, confirm its CI run skips Rust toolchain/cache/`remote-cache.test.mjs`/`cargo-cache.test.mjs`/`deploy_checks`, runs `studio-cache.test.mjs` and `check:studio`, and passes `check`; record the passing probe run URL in the slice PR description and close/delete the probe PR and branch before merge.

### Slice 5: Reuse `browser_api` binary for Studio-only PR release verification

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3 and Slice 4

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/323 (96b235b8bb2b0eb7da966a3443c38477ac7e6d4e) on Dec 18, 2026.

**Outcome** Frontend-only pull requests verify Studio build reproducibility, Tailwind non-runtime isolation, release packaging, history stamping, and `smoke.sh` end-to-end in ~25s via a dedicated `release_studio_preview` job that reuses the current run's `browser_api` binary, while the `release` job on `push` to `main` and Rust/release PRs remains 100% unchanged in dependencies, timing, clean from-source double build, and `deploy` handoff.

The slice covers:

- Adding an explicit `--studio-only` option to `scripts/release/build.sh` (Decision 4) that preserves `SOURCE_DATE_EPOCH=0 TZ=UTC LC_ALL=C` and runs `NX_DAEMON=false corepack pnpm nx run studio:build --skip-nx-cache` without running Cargo, leaving the default invocation (`build.sh <source-dir>`) 100% unchanged and rejecting unknown flags.
- Adding an explicit `--studio-only` option to `scripts/release/reproducibility.sh` (Decision 4) that creates the independent clean checkout at a distinct Git revision, injects all four Tailwind non-runtime probe classes (`docs/plans.md`, `.github/workflows/ci.yml`, `apps/studio/src/studio.test.tsx`, `apps/studio/e2e/studio.spec.ts`), runs `corepack pnpm install --frozen-lockfile` and `build.sh --studio-only "$source"`, verifies `$original/target/release/emotiona-api` is an executable regular file, and compares `stamp.ts digest "$original/target/release/emotiona-api" "$original/apps/studio/dist"` against `stamp.ts digest "$original/target/release/emotiona-api" "$source/apps/studio/dist"` (failing with `diff -qr --exclude=.vite` on any mismatch). Leave default full `reproducibility.sh <dir>` 100% unchanged.
- Updating `.github/workflows/ci.yml` with mutually exclusive `release` and `release_studio_preview` jobs (mirroring `workspace` vs `workspace_trusted`, Decision 4):
  - Keep `release` with `needs: hygiene` (zero dependency on `browser_api`, zero added startup delay on `push` to `main` or Rust/release PRs, and zero change to its steps, artifact upload, or `deploy`'s `needs: [check, release]`), updating only its `if:` guard to skip when a frontend-only PR takes `release_studio_preview`:
    `if: ${{ !cancelled() && needs.hygiene.result == 'success' && needs.hygiene.outputs.docs_only == 'false' && (github.event_name != 'pull_request' || needs.hygiene.outputs.rust_changed != 'false' || needs.hygiene.outputs.release_changed != 'false') }}`
  - Add `release_studio_preview` (`runs-on: ubuntu-24.04`, `timeout-minutes: 15`, `needs: [hygiene, browser_api]`, `env: { BUILD_KIND: preview }`) gated strictly on:
    `if: ${{ !cancelled() && needs.hygiene.result == 'success' && needs.browser_api.result == 'success' && github.event_name == 'pull_request' && needs.hygiene.outputs.docs_only == 'false' && needs.hygiene.outputs.rust_changed == 'false' && needs.hygiene.outputs.release_changed == 'false' }}`
    - Downloads and validates `history.json` from `needs.hygiene.outputs.history-artifact-id` (`preview`), skips `rustc`/`gcc-13` toolchain setup, validates numeric `needs.browser_api.outputs.artifact-id` (`^[1-9][0-9]*$`), downloads `browser_api` to `target/release`, `chmod +x target/release/emotiona-api` and asserts `-f -x`, runs `bash scripts/release/test-smoke.sh`, `bash scripts/release/build.sh --studio-only .`, `bash scripts/release/reproducibility.sh --studio-only .`, `package.sh`, `stamp.ts verify`, and `smoke.sh`.
    - Has no artifact upload step and no outputs consumed by `deploy`.
  - Add `release_studio_preview` to `check.needs` and pass `RELEASE_STUDIO_PREVIEW: ${{ needs.release_studio_preview.result }}` to `scripts/ci/check.mjs jobs`.
- Updating `scripts/ci/check.mjs` (`checkJobs`) to enforce strict mutual exclusivity: when `docs_only == 'true'`, both `release` and `release_studio_preview` must be `'skipped'`; when `event_name == 'pull_request' && docs_only == 'false' && rust_changed == 'false' && release_changed == 'false'`, `release` must be `'skipped'` and `release_studio_preview` must be `'success'`; in every other `docs_only == 'false'` run (including all `push` to `main` runs, Rust PRs, and release-input PRs), `release` must be `'success'` and `release_studio_preview` must be `'skipped'`.
- Adding offline tests in `scripts/release/test-smoke.sh` covering `--studio-only` flag validation and invalid-flag rejection, expanding `scripts/ci/check.test.mjs` with `release`/`release_studio_preview` exclusivity tests and a workflow-contract test verifying `release` never depends on `browser_api` or uses `--studio-only` and `release_studio_preview` never runs on `push` to `main` or uploads artifacts, and updating `scripts/release/README.md` to document PR Studio-only verification vs `main` clean source builds.

**Verify** Run `bash scripts/release/test-smoke.sh`, `node --test scripts/release/history.test.ts scripts/release/stamp.test.ts scripts/ci/check.test.mjs`, and `bash deploy/ci/test-deploy.sh`. Confirm in the slice PR's CI run that editing `scripts/release/` and `.github/workflows/ci.yml` fails closed to running the full `release` job (skipping `release_studio_preview`). Before marking the slice PR ready to merge, run a temporary draft probe PR targeting the slice branch whose diff touches only a file under `apps/studio/`, confirm its CI run skips `release`, runs `release_studio_preview` (`browser_api` download + `--studio-only` reproducibility + `package.sh` + `stamp.ts verify` + `smoke.sh` with no artifact upload), and passes `check`; record the passing probe run URL in the slice PR description and close/delete the probe PR and branch before merge.

## Considered and set aside

- **Leaving `release` unchanged on frontend-only PRs (Option B):** Set aside because Option A retains 100% of Studio reproducibility, Tailwind non-runtime isolation, packaging, history stamping, and `smoke.sh` coverage on PRs while saving ~2.5 runner-minutes per frontend PR and keeping `push` to `main` 100% clean from source.
- **Skipping `release` on frontend-only PRs (Option C):** Set aside because it would defer `smoke.sh`, Tailwind isolation (`reproducibility.sh`), and `package.sh` verification until after merge to `main`.
- **Adding `browser_api` to `release.needs` directly:** Set aside because it would delay full from-source `release` builds on `push` to `main` and Rust PRs by ~70–95s and couple `main` release execution to `browser_api`; a mutually exclusive `release_studio_preview` job keeps `release` 100% unchanged on `main` and Rust/release PRs.
- **Skipping Rust checks or `deploy_checks` on `push` to `main`:** Set aside to preserve defense-in-depth on `main` before production release upload and VPS deployment.
- **Caching `rust-workspace:test` or `studio:build` in Nx:** Kept uncached to preserve `ci-performance/1` and `ci-performance/2` rules (Rust tests exercise host networking, filesystem permissions, and timing; builds emit artifacts and `studio:build` runs in <1s).
- **Reopening `docs/plans/ci-performance.md`:** That plan is `complete` and left untouched per repository plan-format rules.

## Risks

- **Path-classification omissions in `scripts/ci/changes.sh`:** Adding a new top-level directory or fixture path that affects Rust or release builds could silently skip checks if handled by a denylist. Mitigated by using a strict allowlist of known non-Rust paths (`apps/studio/**`, `deploy/**`, `scripts/release/**`, and docs-only globs) so any unrecognized path fails closed to `rust_changed=true` and `release_changed=true`, plus full defense-in-depth runs on `push` to `main`.
- **ABI drift between `browser_api` and `release_studio_preview`:** If `browser_api` stayed on `ubuntu-latest` while `release_studio_preview` stayed pinned to `ubuntu-24.04`, a future `ubuntu-latest` upgrade could produce a glibc mismatch when Option A reuses the binary. Mitigated by pinning `browser_api` to `ubuntu-24.04` in Slice 3 and embedding `ubuntu-24.04` in the cache key.
- **Post-job cleanup ordering in `browser_api`:** `Swatinem/rust-cache`'s post-step cleans `target/release` executables and runs before earlier steps' post-hooks. Mitigated by using explicit `actions/cache/restore` and `actions/cache/save` steps in Slice 3 so binaries are saved immediately after verification before any post-job cleanup runs.
- **Concurrent, mid-build-mutated, or custom-target local E2E cache entries:** Parallel worktrees, mid-build source edits, or custom/relative `CARGO_TARGET_DIR` settings could otherwise publish a mismatched binary or fail on Windows file locks. Mitigated in Slice 2 by reusing `cargo-cache-input.mjs`'s full override check, bypassing the cache when `CARGO_TARGET_DIR`/`CARGO_BUILD_TARGET_DIR`/`CARGO_BUILD_BUILD_DIR` is set, acquiring a per-worktree build lock, reading exact artifact paths from Cargo JSON messages, recomputing the key before publishing, staging via temp dir + atomic rename, verifying SHA-256 checksums before reuse, and treating Windows lock errors (`EBUSY`/`EPERM`/`EACCES`) non-fatally.
- **Interaction with `deploy/ci/test-deploy.sh` glob parity:** `test-deploy.sh` greps `(exclude,glob)` patterns directly out of `scripts/ci/changes.sh`. Mitigated by keeping `is_docs_only_diff` unchanged and classifying non-docs paths via `git diff --name-only --no-renames -z` without adding extra `(exclude,glob)` strings, and by setting `deploy_changed=true` whenever `scripts/ci/**` or `.github/workflows/**` change.
