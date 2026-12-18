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
4. On `pull_request` when Rust and release inputs are unchanged (`rust_changed == 'false'` and `release_changed == 'false'`), run `release` in Studio-only verification mode (Option A): reuse the current run's `browser_api` `emotiona-api` binary to run 2× clean `studio:build` reproducibility checks, `package.sh`, `stamp.ts verify`, and `smoke.sh`. On `push` to `main` and on Rust or release-input PRs, keep `release` 100% unchanged: clean from-source double build of both `emotiona-api` and Studio, full reproducibility check, smoke test, and upload/deploy on `main` (user, Dec 18, 2026).
5. Every slice in this plan uses `- **Merge:** on green` (user, Dec 18, 2026).

## Slices

Slices 1, 2, 3, and 4 are independent and can start in parallel; only Slice 5 waits on Slices 3 and 4. Shared-surface ownership and work in flight:

- `.github/workflows/ci.yml`: Slice 3 owns `browser_api`; Slice 4 owns `hygiene`, `deploy_checks`, `workspace`/`workspace_trusted`, and `check`; Slice 5 owns `release` after Slices 3 and 4 merge. Open PR #316 (`hosting/10`) edits only the `deploy` job (`fetch-depth: 0`), which does not overlap any job in this plan.
- `README.md`: Slice 1 owns workspace-check and local-caching notes under `### Workspace checks`; Slice 2 adds a short local E2E binary cache note (ordinary merge order if both run concurrently).
- `scripts/ci/check.test.mjs`: Slice 4 owns `checkJobs` flag-validation tests; Slice 5 adds the `release` workflow-contract assertion after Slice 4 merges.

### Slice 1: Fix local Nx caching, fixture inputs, and scoped Studio checks

- **Status:** proposed
- **Merge:** on green

**Outcome** Local Nx caching works on Windows GNU and MSVC for Rust checks, includes all Rust and Studio fixture inputs, caches deterministic Studio checks cleanly without breaking the outputless remote-cache protocol, and provides fast local Studio and affected check commands alongside full `corepack pnpm check`.

The slice covers:

- Updating `scripts/ci/cargo-cache-input.mjs` to inspect the active `host:` triple from `rustc -vV` on `win32` (Decision 1): use `vswhere.exe` (guarding missing `ProgramFiles(x86)`) only for `-msvc` hosts, probe `gcc --version`, `ar --version`, and `ld --version` for `-gnu` hosts, and fail closed (throw so `fingerprint()` falls back to `randomUUID()`) for unknown `win32` triples or missing tools. Keep the existing `cc`/`ar`/`ld` probe on Linux and macOS.
- Adding `"{projectRoot}/docs/reel-strips/v3/*.json"` to `namedInputs.cargoCompile` in `project.json` so `rust-workspace:lint` and `rust-workspace:typecheck` invalidate when v3 reel-strip fixtures change (Decision 1). Keep `rust-workspace:test` and `rust-workspace:build` uncached (`ci-performance/1`).
- Extending `scripts/ci/cargo-cache.test.mjs` to verify `docs/reel-strips/v3/*.json` invalidation and add focused unit tests covering Windows `-gnu`, `-msvc`, and unknown-triple fail-closed native-tool resolution.
- Updating `apps/studio/project.json` to add `implicitDependencies: ["rust-workspace"]` (so `nx affected` preserves the asymmetric dependency graph: Studio changes affect only `studio`, while Rust or fixture changes affect both `rust-workspace` and `studio`), complete `namedInputs` (`studioSources` excluding `dist`, `playwright-report`, `test-results`, `e2e/.auth`; workspace lockfile, `package.json`, `pnpm-workspace.yaml`, `.nvmrc`, and `{ "runtime": "node -v" }`; plus `studioFixtures` covering `crates/emotiona-contract/tests/fixtures/**/*`, `docs/solar-ridge/reference/*.json`, `docs/solar-ridge/service/*.json`, `docs/symbol-model/v2/*.json`, and `docs/reel-strips/v3/*.json`), and `cache: true` with `outputs: []` on `format`, `lint`, `typecheck`, and `test` (keeping `build`, `dev`, and `e2e` as `cache: false` to stay consistent with `ci-performance/1` and `ci-performance/2`'s outputless-only remote cache).
- Adding `scripts/ci/studio-cache.test.mjs` to test Studio Nx cache hits, `--skip-nx-cache`, invalidation on Studio source and external fixture edits (`crates/emotiona-contract/tests/fixtures/` and `docs/`), asymmetric `nx show projects --affected` resolution, and uncached `studio:build`.
- Adding `check:studio` (`node scripts/ci/remote-cache-client.mjs run-many --projects=studio --targets=format,lint,typecheck,test,build --parallel=1 --nxBail`) and `check:affected` (`nx affected --targets=format,lint,typecheck,test,build --parallel=1 --nxBail` with `defaultBase: "main"` in `nx.json`) to `package.json` while keeping `check` full-workspace by default (Decision 1).
- Updating `README.md` under `### Workspace checks` to document Windows GNU/MSVC caching, `corepack pnpm check:studio`, and `corepack pnpm check:affected`.

**Verify** Run `node --test scripts/ci/cargo-cache.test.mjs scripts/ci/studio-cache.test.mjs`, verify back-to-back `corepack pnpm exec nx run rust-workspace:format` and `corepack pnpm exec nx run studio:typecheck` hit the local Nx cache, verify `corepack pnpm exec nx show projects --affected --files=apps/studio/src/main.tsx` returns only `studio` while `--files=docs/reel-strips/v3/examples.json` and `--files=crates/emotiona-contract/tests/fixtures/lines-v1.json` return both `rust-workspace` and `studio`, and run `corepack pnpm check`.

### Slice 2: Add content-addressed local E2E binary cache

- **Status:** proposed
- **Merge:** on green

**Outcome** Local `studio:e2e` runs across worktrees automatically reuse content-addressed `emotiona-api` and `examples/inspect` release binaries whenever Rust inputs and toolchain match, avoiding ~2-minute cold builds and multi-gigabyte per-worktree `target/` directories while remaining fail-closed and opt-out.

The slice covers:

- Adding `apps/studio/e2e/bin-cache.ts` (Decision 1) to compute a deterministic SHA-256 key from:
  - Content and sorted POSIX relative paths of `Cargo.toml`, `Cargo.lock`, `rust-toolchain*`, and all files under `crates/` (failing closed / bypassing the cache if symlinks are encountered).
  - Active toolchain and host fingerprint (`process.platform`, `process.arch`, `cargo -Vv`, `rustc -vV`, `rustc --print sysroot`, and native compiler versions matching the host triple: `gcc`/`ar`/`ld` on Linux, macOS, and Windows `-gnu`, or `vswhere.exe` on Windows `-msvc`), bypassing the cache whenever build-affecting env overrides (`CARGO_*` outside `CARGO_HOME`/`CARGO_TARGET_DIR`/`CARGO_BUILD_TARGET_DIR`/`CARGO_BUILD_BUILD_DIR`/`CARGO_TERM_COLOR`, `RUST*` outside `RUSTUP_HOME`/`RUSTUP_TOOLCHAIN`, `CC`/`CXX`/`AR`/`CFLAGS`/`CXXFLAGS`/`LDFLAGS`, `LIBSQLITE3_*`/`SQLITE*`, `VCPKG*`, `PKG_CONFIG*`, `CL`/`LINK`) or custom `.cargo/config*` files exist.
- Storing cached entries under `EMOTIONA_E2E_BIN_CACHE_DIR` or the OS user cache directory (`%LOCALAPPDATA%/emotiona/e2e-bin-cache` on Windows, `~/Library/Caches/emotiona/e2e-bin-cache` on macOS, `$XDG_CACHE_HOME` or `~/.cache/emotiona/e2e-bin-cache` on Linux) in `<root>/<key>/` containing `emotiona-api(.exe)`, `inspect(.exe)`, and `meta.json` (key, binary SHA-256 digests, and timestamp).
- Verifying regular-file status and binary SHA-256 digests against `meta.json` before reusing a cache hit (touching `meta.json` mtime for LRU tracking), and pointing `EMOTIONA_E2E_API_BIN` and `EMOTIONA_E2E_PACKAGE_CONSUMER` directly at the cached entry so fresh worktrees do not need to create `target/`.
- Publishing cache misses atomically via a unique sibling `.tmp-<key>-<pid>-<random>` directory and `rename`, safely handling concurrent worktree races (`EEXIST`/`ENOTEMPTY`/`EPERM`/`EACCES` on Windows) and pruning entries beyond the 5 most recently used (plus stale `.tmp-*` dirs older than 1 hour) while ignoring Windows file-lock errors (`EBUSY`/`EPERM`). Any cache I/O or integrity error logs a warning and falls back to the local Cargo build rather than failing E2E.
- Integrating `bin-cache.ts` into `apps/studio/e2e/run.ts`: keep `EMOTIONA_E2E_PREBUILT_API=true` (used by CI) completely unchanged; allow local opt-out via `EMOTIONA_E2E_BIN_CACHE=false` or `--no-bin-cache` (stripped from args forwarded to Playwright).
- Adding Vitest Node-environment tests in `apps/studio/src/e2e-bin-cache.test.ts` (following `apps/studio/src/e2e-flaky.test.ts` so Playwright's `testDir: "./e2e"` does not discover unit tests) covering key stability, invalidation on Cargo/crate/toolchain changes, fail-closed bypass on env overrides/custom `.cargo/config.toml`/symlinks, corrupt-entry rebuild, concurrent publish collision, LRU pruning, and `--no-bin-cache` stripping.
- Adding a short note in `README.md` documenting automatic local E2E binary reuse, `EMOTIONA_E2E_BIN_CACHE_DIR`, and `EMOTIONA_E2E_BIN_CACHE=false` / `--no-bin-cache`.

**Verify** Run `corepack pnpm exec nx run studio:test` (confirming `src/e2e-bin-cache.test.ts` passes), run `corepack pnpm exec nx run studio:e2e -- auth.spec.ts` twice (first populating a temporary `EMOTIONA_E2E_BIN_CACHE_DIR` and second hitting the cache without compiling Cargo), verify `--no-bin-cache` forces a local Cargo build, and run `corepack pnpm check`.

### Slice 3: Cache compiled `browser_api` binaries in CI

- **Status:** proposed
- **Merge:** on green

**Outcome** The CI `browser_api` job restores precompiled `emotiona-api` and `examples/inspect` binaries in seconds on cache hit instead of spending 69–95s rebuilding Rust on every frontend PR, while keeping `browser_api` strictly separate from production `main` release builds.

The slice covers:

- Pinning `browser_api` in `.github/workflows/ci.yml` to `runs-on: ubuntu-24.04` (matching `release` and `deploy` so glibc ABI stays permanently compatible with both `browser` shards and Slice 5's PR preview `release` handoff, and stabilizing the OS component of the cache key).
- Adding a SHA-pinned `actions/cache` step in `browser_api` (Decision 3) for paths `target/release/emotiona-api` and `target/release/examples/inspect` with exact key `browser-api-v1-ubuntu-24.04-${{ runner.arch }}-${{ hashFiles('Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'crates/**') }}` and no `restore-keys` (never restoring a binary built from different Rust inputs).
- Gating `Swatinem/rust-cache` and `cargo build --locked --release -p emotiona-api --bin emotiona-api -p emotiona-export --example inspect` on `steps.bin-cache.outputs.cache-hit != 'true'` so exact hits skip both Cargo compilation and `Swatinem/rust-cache` restore/save overhead.
- Adding a post-cache/build verification step in `browser_api` (`chmod +x` and checking both binaries exist as non-empty regular executable files) before `actions/upload-artifact` uploads `browser-api-${{ github.run_attempt }}`.

**Verify** Run `bash deploy/ci/test-deploy.sh` and `node --test scripts/ci/check.test.mjs`, push the PR and confirm in CI that `browser_api` builds and saves the cache on first run, all four `browser` shards pass using the uploaded artifact, and a follow-up push (or rerun after `main` warms the cache) logs an exact `actions/cache` hit and skips `cargo build`.

### Slice 4: Scope PR workspace and deploy checks by changed paths

- **Status:** proposed
- **Merge:** on green

**Outcome** Frontend-only pull requests skip Rust checks in `workspace` and skip `deploy_checks` when deploy/workflow/CI inputs are untouched, saving ~5.5–8.5 runner-minutes per PR, while Rust/fixture/CI PRs and all non-docs `push` to `main` runs continue executing the full workspace and deploy suites.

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
  - In `&workspace-steps` (shared by `workspace` and `workspace_trusted`), gate `Select the Rust toolchain` and `Swatinem/rust-cache` on `needs.hygiene.outputs.rust_changed != 'false'`, and in `Run workspace checks` run `node scripts/ci/remote-cache-client.mjs run-many --projects=studio --targets=format,lint,typecheck,test,build --parallel=1 --nxBail` only when `GITHUB_EVENT_NAME == 'pull_request'` and `RUST_CHANGED == 'false'`, otherwise running full `corepack pnpm check`.
  - Pass `RUST_CHANGED`, `DEPLOY_CHANGED`, `RELEASE_CHANGED`, and `GITHUB_EVENT_NAME` to `scripts/ci/check.mjs jobs` in `check`.
- Expanding `scripts/ci/changes.test.mjs` and `scripts/ci/check.test.mjs` to cover frontend-only PRs, Rust PRs, shared fixture PRs, deploy-only PRs, release-script PRs, CI workflow/script PRs, cross-boundary `git mv` renames, `docs_only` runs, and `push` to `main` defense-in-depth (including live-release flip to `docs_only=false`).

**Verify** Run `node --test scripts/ci/changes.test.mjs scripts/ci/check.test.mjs`, run `bash deploy/ci/test-deploy.sh` (verifying `changes.sh` glob-parity and workflow checks still pass), run `corepack pnpm check`, and confirm in the PR's CI run that this PR (which edits `.github/workflows/ci.yml` and `scripts/ci/`) fails closed to running both Rust workspace checks and `deploy_checks`, while a frontend-only PR skips both and passes `check`.

### Slice 5: Reuse `browser_api` binary for Studio-only PR release verification

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 3 and Slice 4

**Outcome** Frontend-only pull requests verify Studio build reproducibility, Tailwind non-runtime isolation, release packaging, history stamping, and `smoke.sh` end-to-end in ~25s instead of ~185s by reusing the current run's `browser_api` binary, while `push` to `main` and Rust/release PRs remain 100% clean from-source double builds.

The slice covers:

- Adding an explicit `--studio-only` option to `scripts/release/build.sh` (Decision 4) that preserves `SOURCE_DATE_EPOCH=0 TZ=UTC LC_ALL=C` and runs `NX_DAEMON=false corepack pnpm nx run studio:build --skip-nx-cache` without running Cargo, leaving the default invocation (`build.sh <source-dir>`) 100% unchanged and rejecting unknown flags.
- Adding an explicit `--studio-only` option to `scripts/release/reproducibility.sh` (Decision 4) that creates the independent clean checkout at a distinct Git revision, injects all four Tailwind non-runtime probe classes (`docs/plans.md`, `.github/workflows/ci.yml`, `apps/studio/src/studio.test.tsx`, `apps/studio/e2e/studio.spec.ts`), runs `corepack pnpm install --frozen-lockfile` and `build.sh --studio-only "$source"`, verifies `$original/target/release/emotiona-api` is an executable regular file, and compares `stamp.ts digest "$original/target/release/emotiona-api" "$original/apps/studio/dist"` against `stamp.ts digest "$original/target/release/emotiona-api" "$source/apps/studio/dist"` (failing with `diff -qr --exclude=.vite` on any mismatch). Leave default full `reproducibility.sh <dir>` 100% unchanged.
- Updating the `release` job in `.github/workflows/ci.yml` (Decision 4):
  - Set `needs: [hygiene, browser_api]` and `if: ${{ !cancelled() && needs.hygiene.result == 'success' && needs.browser_api.result == 'success' && needs.hygiene.outputs.docs_only == 'false' }}`.
  - Gate Studio-only PR mode strictly on `github.event_name == 'pull_request' && needs.hygiene.outputs.rust_changed == 'false' && needs.hygiene.outputs.release_changed == 'false'`.
  - In Studio-only PR mode: skip `Record pinned toolchains` (avoiding rustup downloads), require numeric `needs.browser_api.outputs.artifact-id` (`^[1-9][0-9]*$`), download the `browser_api` artifact to `target/release`, `chmod +x target/release/emotiona-api` and assert `-f -x`, then run `bash scripts/release/build.sh --studio-only .` and `bash scripts/release/reproducibility.sh --studio-only .`.
  - In every other case (all `push` to `main` runs, Rust PRs, release-script PRs, or missing/unexpected flags): run `Record pinned toolchains`, `bash scripts/release/build.sh .`, and `bash scripts/release/reproducibility.sh .` completely from source with zero binary reuse or caching.
  - Run `package.sh`, `stamp.ts verify`, and `smoke.sh` identically in both modes; keep `Upload the release artifact` strictly gated on `github.event_name == 'push' && github.ref == 'refs/heads/main'`.
- Adding offline tests in `scripts/release/test-smoke.sh` covering `--studio-only` flag validation and invalid-flag rejection, adding a workflow-contract test in `scripts/ci/check.test.mjs` verifying `ci.yml`'s `release` job never enables `--studio-only` or downloads `browser_api` on `push` to `main`, and updating `scripts/release/README.md` to document PR Studio-only verification vs `main` clean source builds.

**Verify** Run `bash scripts/release/test-smoke.sh`, `node --test scripts/release/history.test.ts scripts/release/stamp.test.ts scripts/ci/check.test.mjs`, and `bash deploy/ci/test-deploy.sh`; verify in CI that this PR (which touches `scripts/release/` and `.github/workflows/ci.yml`) fails closed to the full from-source double build, and confirm on the next frontend-only PR (or test commit) that `release` downloads `browser_api`, runs `--studio-only` reproducibility + `package.sh` + `stamp.ts verify` + `smoke.sh` in ~25–40s, and never uploads a release artifact.

## Considered and set aside

- **Leaving `release` unchanged on frontend-only PRs (Option B):** Set aside because Option A retains 100% of Studio reproducibility, Tailwind non-runtime isolation, packaging, history stamping, and `smoke.sh` coverage on PRs while saving ~2.5 runner-minutes per frontend PR and keeping `push` to `main` 100% clean from source.
- **Skipping `release` on frontend-only PRs (Option C):** Set aside because it would defer `smoke.sh`, Tailwind isolation (`reproducibility.sh`), and `package.sh` verification until after merge to `main`.
- **Skipping Rust checks or `deploy_checks` on `push` to `main`:** Set aside to preserve defense-in-depth on `main` before production release upload and VPS deployment.
- **Caching `rust-workspace:test` or `studio:build` in Nx:** Kept uncached to preserve `ci-performance/1` and `ci-performance/2` rules (Rust tests exercise host networking, filesystem permissions, and timing; builds emit artifacts and `studio:build` runs in <1s).
- **Reopening `docs/plans/ci-performance.md`:** That plan is `complete` and left untouched per repository plan-format rules.

## Risks

- **Path-classification omissions in `scripts/ci/changes.sh`:** Adding a new top-level directory or fixture path that affects Rust or release builds could silently skip checks if handled by a denylist. Mitigated by using a strict allowlist of known non-Rust paths (`apps/studio/**`, `deploy/**`, `scripts/release/**`, and docs-only globs) so any unrecognized path fails closed to `rust_changed=true` and `release_changed=true`, plus full defense-in-depth runs on `push` to `main`.
- **ABI drift between `browser_api` and `release`:** If `browser_api` stayed on `ubuntu-latest` while `release` stayed pinned to `ubuntu-24.04`, a future `ubuntu-latest` upgrade could produce a glibc mismatch when Option A reuses the binary. Mitigated by pinning `browser_api` to `ubuntu-24.04` in Slice 3 and embedding `ubuntu-24.04` in the `actions/cache` key.
- **Concurrent or locked local cache entries on Windows:** Parallel worktrees running `studio:e2e` on a cold Rust key can race on cache directory creation or hold open handles to an older `emotiona-api.exe` during pruning. Mitigated by writing to a unique temp directory, atomically renaming into place, treating rename collisions and locked-file prune errors (`EBUSY`/`EPERM`/`EACCES`) non-fatally, verifying SHA-256 checksums before reuse, and falling back to local Cargo builds on any cache error.
- **Interaction with `deploy/ci/test-deploy.sh` glob parity:** `test-deploy.sh` greps `(exclude,glob)` patterns directly out of `scripts/ci/changes.sh`. Mitigated by keeping `is_docs_only_diff` unchanged and classifying non-docs paths via `git diff --name-only --no-renames -z` without adding extra `(exclude,glob)` strings, and by setting `deploy_changed=true` whenever `scripts/ci/**` or `.github/workflows/**` change.
