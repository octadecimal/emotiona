# CI and test reliability

**Status:** proposed

Proposed on Dec 18, 2026 to make Studio Vitest and Playwright E2E suites faster, more deterministic, and less coupled to high-churn UI copy without introducing a branch-update rebase cascade on `main`.

[Planning index](../plans.md) · [CI performance](ci-performance.md) · [Frontend and Rust build isolation](frontend-rust-isolation.md) · [Saved-game lifecycle management](saved-game-lifecycle.md)

**Goal** Studio unit tests and Playwright browser journeys run faster and deterministically on CI runners and local machines—without unnecessary `jsdom` startups, 5-second timeout flakes, lingering React `act(...)` leaks, Vite dev-server mid-test dependency reloads, autoplay timer races, duplicated CTA copy selectors, or repeat E2E generation/workflow flakes.

## Why

1. **Vitest spends ~45% of tracked time booting `jsdom` unnecessarily and flakes on 5s timeouts under load:**
   - In `apps/studio`, **63** test files are `.test.ts` and **57** are `.test.tsx`, yet `apps/studio/vitest.config.ts` sets `environment: "jsdom"` globally for all 120 files. An audit confirmed **55 of 63** `.test.ts` files (640 tests) pass in `node` without `jsdom` or DOM setup (only 8 `.test.ts` files touch `window`, `document`, `localStorage`, `sessionStorage`, or `AudioContext`). During a full `corepack pnpm check` run, Vitest reported `jsdom was created 120 times · 387.45s total, 45% of tracked time`.
   - With Vitest's default `5000ms` timeout, long multi-step `userEvent` integration tests under `reactStrictMode: true` spike past 5s and fail intermittently (e.g., `apps/studio/src/tour/Guide.test.tsx:88`, which runs ~25 sequential clicks/queries in a single `it`, timed out at `5021ms` during `corepack pnpm check` despite normally completing in `~2.3s`).
   - Five component suites (`release-update.test.tsx`, `paytable.test.tsx`, `live-mix-preview.test.tsx`, `production.test.tsx`, and `shell.test.tsx`) emit **118** `not wrapped in act(...)` / suspended-in-`act` warning lines when run with `--reporter=default --silent=false` (103 in `release-update.test.tsx`), indicating unawaited async updates or timers outliving tests.
2. **Playwright E2E has preventable dev-server reload risk, live autoplay timer races, and duplicated CTA copy selectors:**
   - `apps/studio/vite.config.ts` currently prebundles only `ajv/dist/2020` in `optimizeDeps.include`. Because 8 E2E specs (`studio-shell`, `landscape`, `payout-editor`, `paylines`, `reel-editor`, `symbol-editor`, `legacy-conversion`, `studio-migration`) load dev-only `/e2e/...` harnesses, `/src/.../index.html` fixtures, or dynamic `import("/src/....ts")` modules, Playwright must continue running against Vite's dev server; pre-declaring Studio's runtime dependencies in `optimizeDeps.include` prevents lazy mid-test dependency optimization reloads without breaking those 8 specs or shipping test fixtures in production builds.
   - `apps/studio/e2e/studio-tour.spec.ts:1041-1046` launches the hands-free Quick Tour and guards pausing with `if (await pauseAutoplay.isVisible()) { await pauseAutoplay.click(); }`. On `narrow-phone` (`reducedMotion: "reduce"` in `playwright.config.ts`), `controller.tsx:737-743` intentionally starts paused (`Resume tour autoplay`), while on `desktop` (`no-preference`) it starts active and races Step 1's live autoplay timer.
   - Copy/CTA label updates on high-churn surfaces (like PR #311 renaming Welcome's tour launcher to `Start live tour` minutes after PR #312 merged a new test querying `/Quick Tour\s+Guided · ~50s/u`) break unrelated behavior tests when every test duplicates the exact marketing string instead of calling a shared test helper.
3. **Observed Playwright CI flakes need targeted root-cause fixes:**
   - Recent CI runs surfaced two concrete browser failures:
     - Run `50268839530` (`browser (1/4)`): `apps/studio/e2e/studio-live-generation.spec.ts:744` (`[desktop] › runs >4,096 seeds with slim progress, per-bucket saturation, and downstream inspection`) waited on `.generation-m-tick` with no resolved element (rendered only when `milestoneTicks` is non-empty in `apps/studio/src/generation/discovery.tsx`).
     - Run `50264056792` (`browser (3/4)`): `apps/studio/e2e/studio-full-workflow.spec.ts:101` (`[narrow-phone] › fits, forks, resumes, sweeps and exports the original feature run`) failed after `15000ms` because the `Result <id>` button rendered by `RailSavedResults` (`apps/studio/src/generation/generate.tsx`) detached from the DOM during click and never resolved again.

## Decisions

1. **Keep `strict: false` on `main` and skip custom merge-queue workflow automation (Option B):** `octadecimal/emotiona` is owned by a personal GitHub user account, so GitHub's native Merge Queue is unavailable without an organization transfer; enabling `strict: true` would trigger cascading manual rebases across parallel open PRs; and a custom Actions merge-queue workflow adds token/re-trigger and runner-minute complexity. Focus this plan on test speed, determinism, selector decoupling, and flake burn-down (user, Dec 18, 2026).
2. **Do not touch `package.json`'s `scripts.upshot` pin:** A separate `upshot-release` thread manages bumping Upshot from `3.2.0` to `3.4.0+` (user, Dec 18, 2026).
3. **Use independent cross-provider review and `- **Merge:** on green` for the plan and every slice** (user, Dec 18, 2026).

## Proposed design

### Parallel-work boundary

This plan coordinates cleanly with active `frontend-rust-isolation` and `saved-game-lifecycle` builds:

- **Zero edits** to `.github/workflows/ci.yml`, `scripts/ci/*`, `scripts/release/*`, `package.json`, `apps/studio/project.json`, `crates/`, `apps/studio/src/games/`, or `apps/studio/src/studio-preview/saved-history.*`.
- **Slice 1 and Slice 2 touch strictly disjoint files** and can start immediately in parallel:
  - Slice 1 owns `apps/studio/vitest.config.ts`, `apps/studio/src/test-setup.ts`, `apps/studio/src/tour/Guide.test.tsx`, and the 5 `act(...)` test files (`release-update.test.tsx`, `paytable.test.tsx`, `live-mix-preview.test.tsx`, `production.test.tsx`, `shell.test.tsx`).
  - Slice 2 owns `apps/studio/vite.config.ts` (`optimizeDeps.include` only), `apps/studio/src/tour-v1/test-helpers.ts`, `apps/studio/src/tour-v1/controller.test.tsx`, `apps/studio/e2e/tour-steps.ts`, `apps/studio/e2e/studio-tour.spec.ts`, and `apps/studio/e2e/studio-welcome.spec.ts`.
- **Slice 3 depends on `Slice 2`, `saved-game-lifecycle/2`, and `frontend-rust-isolation/2`:**
  - Waiting on `saved-game-lifecycle/2` eliminates any concurrent edit conflict if root-causing the `Result <id>` detachment flake (`Run 50264056792`) requires a fix in `apps/studio/src/generation/generate.tsx` alongside `apps/studio/src/generation/discovery.tsx`.
  - Waiting on `frontend-rust-isolation/2` allows Slice 3 to wire a pure `flakyLogLine(...)` helper from `apps/studio/e2e/flaky.ts` into `apps/studio/e2e/run.ts` cleanly without adding side effects to `flaky.ts` or colliding on `run.ts`.

## Slices

### Slice 1: Vitest environment split, timeout resilience, and async leak cleanup

- **Status:** in progress
- **Merge:** on green

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/331 (d04d501ac5a82e9e4707e2eaae32576bc9765682) on Dec 18, 2026.

**Outcome** All 55 DOM-free `.test.ts` Studio unit tests run in Node without spawning `jsdom`, long integration tests no longer hit spurious 5-second CPU timeouts, and `studio:test` runs with zero `not wrapped in act(...)` or suspended-in-`act` warnings even when full console output is enabled.

The slice covers:

- Updating `apps/studio/vitest.config.ts` to split test execution into two Vitest 5 `projects`:
  - `node` project: runs `src/**/*.test.ts` in `environment: "node"` without loading DOM-only `@testing-library/jest-dom` / `window.scrollTo` setup, excluding the 8 DOM-dependent `.test.ts` files (`install-manifest.test.ts`, `generation/live-state.test.ts`, `playback/success-chime.test.ts`, `reels/draft/draft-contract.test.ts`, `release-history/snapshot.test.ts`, `showcase/handoff.test.ts`, `studio-preview/reel-weighting.test.ts`, `tour-v1/catalog.test.ts`). Also guard `window.scrollTo` in `apps/studio/src/test-setup.ts` (`if (typeof window !== "undefined")`) so future Node-targeted tests cannot trip on setup imports.
  - `jsdom` project: runs `src/**/*.test.tsx` plus the 8 DOM-dependent `.test.ts` files with `environment: "jsdom"` and `setupFiles: ["./src/test-setup.ts"]`.
  - Setting `testTimeout: 15_000` to eliminate false-positive 5s spikes without masking hangs. Measure `studio:test` elapsed time before changing worker counts (GitHub runners provide 4 vCPUs; do not cap `maxWorkers` unless benchmarks show contention improvement).
- Splitting the 200-line mega-test in `apps/studio/src/tour/Guide.test.tsx` (`keeps independent section outcomes when trying again and ignores stale completions`, ~25 sequential `userEvent` interactions under `reactStrictMode: true`) into focused, independent test cases covering the exact same behaviors (abandoned-attempt abort/stale completion, independent section history across Back/Next, and Try again reset without leaking prior outcomes) so each case completes well under 2 seconds.
- Auditing and eliminating all 118 `not wrapped in act(...)` / suspended-in-`act` warning lines across:
  - `apps/studio/src/release-history/release-update.test.tsx`
  - `apps/studio/src/studio-preview/paytable.test.tsx`
  - `apps/studio/src/targets/live-mix-preview.test.tsx`
  - `apps/studio/src/studio-preview/production.test.tsx`
  - `apps/studio/src/studio-preview/shell.test.tsx`
  Ensure every test awaits pending React state/suspense flushes and cleans up timers/abort controllers on unmount without weakening any behavioral assertions.

**Verify** Run `corepack pnpm --filter studio exec vitest run --reporter=default --silent=false` (explicitly disabling Vitest 5's agent-shell console suppression) and full `corepack pnpm check`, confirming:
- Zero matches for `not wrapped in act` or `suspended inside an` across the full `--reporter=default --silent=false` output.
- Vitest's environment summary shows `jsdom` created only for the `jsdom` project (~65 files instead of 120+) with a measurable reduction in total `jsdom` setup time.
- Every test in `src/tour/Guide.test.tsx` passes in `< 2s` locally and preserves 100% of the prior assertions.

### Slice 2: Deterministic Vite dev prebundling, race-free tour E2E, and shared CTA helpers

- **Status:** in progress
- **Merge:** on green

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/331 (d04d501ac5a82e9e4707e2eaae32576bc9765682) on Dec 18, 2026.

**Outcome** Vite's E2E dev server prebundles Studio's runtime dependencies up front (preventing mid-test optimization reloads while keeping all 8 dev-fixture E2E specs green), Quick Tour E2E separates deterministic step-by-step navigation from live autoplay verification across both `desktop` and `narrow-phone`, and high-churn Welcome/Tour launch controls are centralized in shared test helpers while retaining exact copy unit and E2E coverage.

The slice covers:

- Updating `apps/studio/vite.config.ts` `optimizeDeps.include` to prebundle Studio's runtime dependencies (`ajv/dist/2020`, `react`, `react-dom`, `react-dom/client`, `@hookstate/core`, `@radix-ui/react-alert-dialog`, `@radix-ui/react-dialog`, `@radix-ui/react-popover`, `@tanstack/react-router`, `react-joyride`, and `@fontsource-variable/inter`) so Vite dev server does not trigger lazy mid-test optimization reloads during Playwright shards, while keeping `build` output and all 8 dev-fixture E2E specs completely unchanged.
- Centralizing Studio 1.x Welcome and Help tour-launch selectors into shared helpers without overlapping Slice 1's files:
  - Unit tests: add `apps/studio/src/tour-v1/test-helpers.ts` (clicking Welcome's live tour launcher via `[data-tour="welcome-live-tour"]` and stage tour launcher) and adopt it in behavior tests inside `apps/studio/src/tour-v1/controller.test.tsx`, while keeping **one** dedicated Welcome CTA copy assertion test inside `apps/studio/src/tour-v1/controller.test.tsx` verifying the exact accessible labels (`Start live tour` and `Start tour here`) so Welcome copy retains unit coverage without touching `production.test.tsx` (owned by Slice 1).
  - E2E tests: extend `apps/studio/e2e/tour-steps.ts` with shared Studio 1.x Welcome live-tour and stage-tour launch helpers, and adopt them in `apps/studio/e2e/studio-tour.spec.ts` while keeping exact Welcome CTA copy verification in `apps/studio/e2e/studio-welcome.spec.ts`.
- Eliminating the real-time autoplay timer race and `reducedMotion` ambiguity in `apps/studio/e2e/studio-tour.spec.ts:1019-1048`:
  - In the 28-step walkthrough test (also updating its stale `(~50s) ... to Full Tour handoff` title to match the current 28-step `~3m` Live Tour to Playtest handoff), explicitly emulate `reducedMotion: "reduce"` (`await page.emulateMedia({ reducedMotion: "reduce" })`) before launching the tour so **both** `desktop` and `narrow-phone` deterministically start paused, and unconditionally assert `Resume tour autoplay` (`aria-pressed="false"`) with zero timer race and no conditional `if (await pauseAutoplay.isVisible())`.
  - Add a focused, short `desktop`-only (`!isMobile`) autoplay test with `reducedMotion: "no-preference"` that launches the Live Tour, asserts `Pause tour autoplay` (`aria-pressed="true"`) is visible, verifies Step 1 advances or pauses cleanly to `Resume tour autoplay`, and exits without touching storage.

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- auth.spec.ts studio-welcome.spec.ts studio-tour.spec.ts studio-shell.spec.ts legacy-conversion.spec.ts` across both `desktop` and `narrow-phone`, confirming zero Vite dependency-reload log messages, exact Welcome CTA copy coverage in unit + E2E tests, and deterministic pass across both `desktop` and `narrow-phone`.

### Slice 3: Burn down repeat CI browser flakes and sharpen flake reporting

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2, saved-game-lifecycle/2, and frontend-rust-isolation/2

Picked for a build by the user on Dec 18, 2026.

**Outcome** The observed repeat Playwright failures in `studio-live-generation.spec.ts` and `studio-full-workflow.spec.ts` (plus any additional repeat flakes surfaced by auditing recent CI runs) are root-caused and fixed cleanly—in application source or E2E spec as the evidence dictates—and CI logs emit a concise single-line flaky-retry warning alongside the step summary table.

The slice covers:

- Investigating and fixing the observed CI flake in `apps/studio/e2e/studio-live-generation.spec.ts:744` (Run `50268839530`, `[desktop] › runs >4,096 seeds with slim progress, per-bucket saturation, and downstream inspection`): trace why `.generation-m-tick` never resolved (check `milestoneTicks` computation and rendering in `apps/studio/src/generation/discovery.tsx` and the spec's completion/state assumptions) and fix the actual root cause in source and/or spec without weakening assertions.
- Investigating and fixing the observed CI flake in `apps/studio/e2e/studio-full-workflow.spec.ts:101` (Run `50264056792`, `[narrow-phone] › fits, forks, resumes, sweeps and exports the original feature run`): trace why the `Result <id>` button in `RailSavedResults` (`apps/studio/src/generation/generate.tsx`) detached from the DOM during click on `narrow-phone` and never resolved again, and fix the root cause in `generate.tsx` and/or `studio-full-workflow.spec.ts`.
- Auditing the last 20 completed CI runs' `browser` job annotations and flaky summaries at build start to catch any additional repeat flaky spec (addressing up to 2 additional clearly root-caused flakes within `apps/studio/` if found, or recording in the PR summary that none appeared).
- Enhancing `apps/studio/e2e/flaky.ts` (keeping all exports pure, with unit tests in `apps/studio/src/e2e-flaky.test.ts`) to include the total count in `flakySummary` (`### Flaky browser tests (N)`) and export a pure `flakyLogLine(tests)` formatter (`FLAKY_TESTS=<N>: ...`), and wiring `apps/studio/e2e/run.ts` (safe after `frontend-rust-isolation/2`) to log `console.warn(flakyLogLine(flaky))` when `flaky.length > 0`.

**Verify** Run `corepack pnpm check`, run **three separate fresh-data invocations** of `corepack pnpm exec nx run studio:e2e -- studio-live-generation.spec.ts studio-full-workflow.spec.ts --workers=2` (each invocation gets a fresh `EMOTIONA_DATA_DIR` and account quota, avoiding shared-account 64 MiB export-cap failures from `--repeat-each`), confirming zero failures and zero retries across both `desktop` and `narrow-phone`, and confirm full 4-shard CI passes with zero flaky browser tests in the PR run.

## Considered and set aside

- **Enabling `required_status_checks.strict: true` on `main`:** Rejected (Decision 1) because every merge to `main` forces every other open PR to rebase and re-run full CI, creating a cascading slowdown when multiple slices are in flight.
- **GitHub native Merge Queue:** Unavailable on `octadecimal/emotiona` because GitHub restricts Merge Queue to organization-owned repositories, and transferring the repository to an organization would require updating OIDC trust policies, Tailscale cache claims, and external links (Decision 1).
- **Custom GitHub Actions merge-queue workflow:** Set aside for now (Decision 1) because `GITHUB_TOKEN` pushes do not trigger downstream `pull_request` workflows without a PAT/App, queued waits burn runner minutes, and a custom bot can contend with T3's `merge on green` flow.
- **Switching Playwright `webServer[1]` from `vite` dev server to `vite preview --outDir <staticDir>`:** Set aside after empirical verification showed 8 existing E2E specs (`studio-shell`, `landscape`, `payout-editor`, `paylines`, `reel-editor`, `symbol-editor`, `legacy-conversion`, `studio-migration`) load dev-only `/e2e/...` harnesses, `/src/.../index.html` fixtures, or dynamic `import("/src/....ts")` modules absent from production `staticDir` (42 of 60 tests failed on `vite preview`, 0 on `vite` dev server). Shipping those test fixtures in `vite.config.ts` build inputs would bloat/pollute production bundles, and running both `vite preview` and `vite` dev simultaneously would increase CI memory usage. Pre-declaring `optimizeDeps.include` in `vite.config.ts` eliminates mid-test dependency optimization reloads while keeping one server and all 8 fixture specs intact.
- **Switching Vitest from `jsdom` to `happy-dom`:** Set aside to avoid subtle DOM/Radix/Joyride compatibility regressions; moving the 55 DOM-free `.test.ts` files to `environment: "node"` captures nearly half the environment-creation savings with zero DOM-API risk.

## Risks

- **Missed DOM dependency when moving `.test.ts` files to `node` environment:** Mitigated in Slice 1 by verifying all 55 Node-environment `.test.ts` files (640 tests) pass without `jsdom` or `test-setup.ts`, keeping the 8 DOM-touching `.test.ts` files in the `jsdom` project, guarding `window` in `test-setup.ts`, and running `vitest run --reporter=default --silent=false`.
- **Silent suppression of `act(...)` warnings in agent shells:** Mitigated in Slice 1 by requiring `--reporter=default --silent=false` in Verify so Vitest 5's AI-agent reporter cannot hide `stderr` console warnings from passing tests.
- **Overlap with in-flight `frontend-rust-isolation` or `saved-game-lifecycle` slices:** Mitigated by keeping Slices 1 and 2 strictly disjoint from both plans and gating Slice 3 on `saved-game-lifecycle/2` (`src/generation/generate.tsx`) and `frontend-rust-isolation/2` (`apps/studio/e2e/run.ts`).
- **Playwright `vite.config.ts` `optimizeDeps.include` affecting production bundle determinism:** `optimizeDeps` applies strictly to Vite's dev server and is ignored by `vite build`, leaving `reproducibility.sh` and `sign-in.html` manifest closure untouched; verified by full CI `release` / `release_studio_preview` checks.
