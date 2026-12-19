# Impact-first Studio 1.x Live Tour (~2m)

**Status:** proposed

Proposed on Dec 19, 2026 to resequence Studio 1.x's consolidated hands-free Live Tour (`launchId: "quick"`) so visitors open on live Playtest, walk the causal math and verification pipeline, and finish with trimmed Game authoring highlights in about two minutes. No slices are authorized yet.

[Planning index](../plans.md)

**Goal** Visitors launching Studio 1.x's hands-free Live Tour immediately see a live Playtest cabinet spinning a verified frozen pool, then follow the causal engineering workflow (`Targets`, `Optimize`, `Generate`, visual-first `Analyze`, `Export`), finish with five high-impact `Game` highlights in `~2m` (21 steps), and choose at wrap-up to jump right back into Playtest or explore the sandbox.

## Why

On `origin/main`, the hands-free Live Tour (`launchId: "quick"`) runs 28 steps (`~3m`) and spends the first 11 steps (~67 seconds, 39% of the tour) stepping through `Game` authoring forms with repeated edits (two symbol weight drags, two paytable passes, two paylines passes, and two feature passes) before reaching `Targets`, live Rust genetic optimization, 10,000-seed generation, analytics, or live Playtest. Visitors evaluating Emotiona wait over a minute to see the platform's differentiating math, optimization, verification, and playable-pool capabilities.

Leading with a live Playtest cold open demonstrates the end product in the first 7 seconds, establishes why the math pipeline exists, and trims redundant authoring beats to bring the complete walkthrough to `~2m` while keeping standalone stage/subsection tours (`tourCatalog` and `"full"`) in standard workflow order (`Game` through `Export`).

## Decisions

1. **Playtest cold open for the hands-free Live Tour** (user, Dec 18, 2026): Start `launchId: "quick"` directly on `Export · Playtest` spinning live against a verified frozen pool, then walk through how Emotiona engineers it (`Targets` -> `Optimize` -> `Generate` -> `Analyze` -> `Export` [Readiness and Package] -> `Game`).
2. **Trimmed Game highlights after Export (~2m total) and Playtest/Explore wrap-up** (user, Dec 18, 2026): Trim `Game` from 11 steps (~67s) to 4 to 5 highest-impact highlight beats placed after `Export`, targeting `~2m` total, and offer both direct Playtest launch and sandbox exploration on the Quick Tour wrap-up card.

## Proposed architecture and shared contracts

### Playtest cold open, clean exit across all viewports, and wrap-up launch bridge

`StudioShell` (`apps/studio/src/studio-preview/shell.tsx`) currently owns `playtestState` as local state, which creates three failure modes when `launchId: "quick"` starts on Playtest and re-enters Playtest from wrap-up:

- **External stage changes leave Playtest open:** When `TourController` calls `setStage("targets")` (manual `Next`, `Back`, off-track `Return to step`, or autoplay under `prefers-reduced-motion: reduce`), `StudioShell`'s `stage` prop updates without calling `openStage`, leaving `playtestState.open === true` so the destination stage stays hidden inside `<Activity mode="hidden">`.
  - **Contract:** Track previous `stage` in `StudioShell` and reset `playtestState` (`{ open: false, launch: null, returnStage: undefined }`) and `playtestReturnScrollRef.current = null` whenever `stage` changes while `playtestState.open` is true. Because `PlaytestView` already runs `cancelAllPendingWork()` on unmount (`playtest-view.tsx`), closing Playtest immediately aborts in-flight spin fetches and clears `playtest-auto-50` timers with zero leaks.
- **Playtest header stage pills lack `data-tour` selectors on desktop and hide at `<= 860px`:**
  - **Contract:** Add `data-tour={`stage-${id}`}` to each `.studio-playtest-stage-pill` button in `studio-playtest-shell-header`. That makes `exitClick: { selector: '[data-tour="stage-targets"]' }` click the visible desktop `Targets` pill (`> 860px`) and the visible phone bottom-toolbar `Targets` button (`<= 640px`, where `.studio-preview-bottom-toolbar` already renders `data-tour="stage-targets"` with `data-hidden={!playtestOpen && sticky.toolbarHidden}`). At intermediate widths (`641px` to `860px`) where `.studio-playtest-stage-pills` is `display: none`, `runExitClick` gracefully no-ops and `advanceFromAutoPlay` advances to Step 2, whose `applyStepEntry` sets `stage` to `"targets"` and triggers `StudioShell`'s stage-change Playtest auto-close.
- **Direct Playtest launch from Step 1 and Wrap-up (`host.tsx`, `shell.tsx`, `signals.ts`, `controller.tsx`):**
  - Expose an imperative handle or optional callback ref on `StudioShell` (`{ openPlaytest: (options?: PlaytestLaunchOptions) => void }`), wired through `host.tsx` for the tour sandbox `StudioShell`.
  - In `host.tsx`, initialize `startTour("quick")` with `landingStage(available, tourSource.kind, "export")` so the sandbox never flashes `Game` before opening Playtest, and reset the tour sandbox cleanly when `startTour("quick")` is called while already inside an active tour (`Restart live tour` in `?` Help).
  - Pass `openPlaytest` into `TourStepContext` (with `[data-tour="export-playtest-run"]` click fallback for standalone unit-test harnesses) so Step 1 opens Playtest with `{ fromStage: "export", source: "final" }` both on initial entry and on `Back` from Step 2 (`Targets`) -> Step 1 (`Playtest`).
  - Pass `onPlaytestSandbox` from `host.tsx` to `TourController`: calling it discards any pending draft edit, dismisses `TourController` via `keepTourSandbox()`, and invokes `openPlaytest({ fromStage: tourStage ?? "game", source: "final" })` on the sandbox `StudioShell`. Explicitly requesting `source: "final"` is required because the final guided steps edit the `Game` draft (`diverged === true` in `resolvePlaytestSource`), so omitting `source: "final"` from `stage === "game"` would otherwise default to `"natural-draft"` instead of playing the verified 10,000-seed `Final Pool`.

### Cold-open 512-seed bootstrap run vs. Generate 10,000-seed Standard run handoff

Calling `ensureTourSandboxRun` at Step 1 (`requiresRun: true`) exposes two subtle interactions between `selection.tsx`, `sandbox-run.ts`, `generate.tsx`, and `quick-tour.ts`:

- **Problem A (`Generate` checks `saved.length === 0`):** `generationSelection.select(run, report)` in `selection.tsx` prepends the run into `saved`, so `saved.length` is already `1` after Step 1. In `quick-tour.ts`, both `quick-generate-discovery` / `quick-generate-vessels` (`if ((ctx.generation?.()?.saved.length ?? 0) === 0)`) and `waitForSavedGeneration` (`saved.length > 0`) would falsely believe the 10,000-seed search already finished, skipping the launch under manual `Next` / `reducedMotion: "reduce"` and firing `generate:replay` immediately.
  - **Contract:** In `quick-tour.ts`, track per-sandbox-draft generation state in a `WeakMap<StudioDraft<unknown>, QuickGenerateState>` recording `preGenerateIds` (the set of `saved` run IDs present when entering `quick-generate-start`, before the 10,000-seed search starts) and `searchStarted` (set when `quick-generate-start` starts a search or when `generate:started` fires). A completed Standard run exists only when `saved.some((run) => !preGenerateIds.has(run.id))` or when `generate:completed` fires for a `runId` not in `preGenerateIds`. In `quick-generate-discovery` and `quick-generate-vessels`, if no new run exists and no search is already in flight, call `openRunConsole(ctx, '[data-tour="generate-start"]', signal)` and click `[data-tour="generate-start"]`, then wait for the new run to complete. Stepping `Back` between `quick-generate-vessels`, `quick-generate-discovery`, and `Analyze` sees the completed run outside `preGenerateIds` and does not submit a duplicate search.
- **Problem B (`ensureTourSandboxRun` pins `Analyze`/`Export` to the 512-seed cold-open run):** When the 10,000-seed search completes in `generate.tsx`, `LiveJob` calls `selection?.remember(ref)` (prepending the 10,000-seed run to `saved[0]`) without changing `selection.current` (still the cold-open 512-seed run). In `sandbox-run.ts`, Step 1 of `ensureTourSandboxRun` currently checks `activeRun` before `latestSaved`, which would leave `Analyze`, `Export`, and wrap-up Playtest pinned to the 512-seed bootstrap run forever.
  - **Contract:** Track `autoSelectedRunId` in `sandbox-run.ts` whenever `ensureTourSandboxRun` itself selects a run (fresh 512/512 bootstrap or cached reuse), cleared in `clearTourSandboxRunCache()`. When `ensureTourSandboxRun` runs and `latestSaved = generationSelection.saved?.[0]` exists with `latestSaved.id !== activeRun?.id` and `activeRun` is null or matches `autoSelectedRunId`, verify `latestSaved` via `tryVerifyLive` first and promote it with `generationSelection.select(latestSaved, verified)` (updating `cachedRun` and `verifiedActiveRun`). If `latestSaved` is expired (`404`/`410`), fall back cleanly to the existing live-check and fresh 512/512 bootstrap path so standalone `Analyze`/`Export` tours, cache reuse, and 404 expiry recovery remain unchanged.

### Resequenced 21-step (~2m) Live Tour sequence

Standalone tours (`tourCatalog` and `compileTour("full")`) remain unchanged in standard workflow order (`Game` -> `Targets` -> `Optimize` -> `Generate` -> `Analyze` -> `Export`). Only `quickTourEntries` (`launchId: "quick"`) is resequenced to 21 guided steps (`~120s`, plus 1 wrap-up modal = 22 compiled entries), with zero em dashes in any title, body, breadcrumb, or `preparingMessage`:

| # | Step ID | Stage label | Target | Key choreography and exit transition | `autoPlayMs` | `remainingSeconds` |
| --- | --- | --- | --- | --- | ---: | ---: |
| 1 | `quick-export-playtest` | `Export · Playtest` | `[data-tour="playtest-cabinet"]` | Cold open (`requiresRun: true`, `pinToolbar: true`), open Final Pool Playtest, click `[data-tour="playtest-auto-50"]`, exit via `[data-tour="stage-targets"]` | 6500 | 120 |
| 2 | `quick-targets-mix` | `Targets · Payout mix` | `[data-tour="targets-mix"]` | Select row 3, toggle lock, switch quantity, sweep range slider left and right, exit via `[data-tour="targets-feature-tab"]` (`closeSheetFirst: true`) | 7800 | 114 |
| 3 | `quick-targets-features` | `Targets · Features` | `[data-tour="targets-features-card"]` | Select Free Spins row, type frequency `10` and mean `4`, click Apply, exit via `[data-tour="stage-optimize"]` (`closeSheetFirst: true`, `pinToolbar: true`) | 6500 | 106 |
| 4 | `quick-optimize-evolve` | `Optimize · Genetic` | `[data-tour="optimize-card"]` | Detuned baseline + `quick` genetic preset (`stage-tours.test.tsx` invariant), click `[data-tour="optimize-run"]`, wait for `waitForGeneticReport` | 7500 | 100 |
| 5 | `quick-optimize-champions` | `Optimize · Champions` | `[data-tour="optimize-candidates"]` | Click rank 2 then rank 1 holdout-verified champions | 5200 | 92 |
| 6 | `quick-optimize-apply` | `Optimize · Apply` | `[data-tour="optimize-genome"]` | Click `[data-tour="optimize-apply"]`, exit via `[data-tour="stage-generate"]` (`closeSheetFirst: true`, `pinToolbar: true`) | 4800 | 87 |
| 7 | `quick-generate-start` | `Generate · Search` | `[data-tour="generate-start"]` | `resetCanonicalDraft: true`, snapshot `preGenerateIds`, open Run console, click `[data-tour="generate-start"]` (10,000-seed Standard) | 3300 | 82 |
| 8 | `quick-generate-discovery` | `Generate · Discovery` | `[data-tour="generate-discovery"]` | Ensure new 10,000-seed run started and wait for completion, emit `generate:replay` | 11500 | 79 |
| 9 | `quick-generate-vessels` | `Generate · Vessels` | `[data-tour="generate-vessels"]` | Click vessel 2 and vessel 4, exit via `[data-tour="stage-analyze"]` (`closeSheetFirst: true`, `pinToolbar: true`) | 4800 | 67 |
| 10 | `quick-analyze-sessions` | `Analyze · Sessions` | `[data-tour="analyze-sessions-stage"]` | `requiresRun: true` (promotes 10,000-seed run), run 100 simulated sessions, scrub session slider, exit via `[data-tour="analyze-nav-distribution"]` | 5200 | 63 |
| 11 | `quick-analyze-distribution` | `Analyze · Distribution` | `.analysis-explorer` | Switch Chance, Variance, and RTP metrics, exit via `[data-tour="analyze-nav-symbols-lines"]` | 5500 | 57 |
| 12 | `quick-analyze-breakdowns` | `Analyze · Breakdowns` | `[data-tour="analyze-breakdown-symbols"]` | Click symbol attribution row, switch to Paylines 5x3 heatmap, exit via `[data-tour="analyze-nav-overview"]` (`closeSheetFirst: true`) | 5800 | 52 |
| 13 | `quick-analyze-overview` | `Analyze · Overview` | `[data-tour="analyze-overview-panels"]` | Click bar columns 3 and 4 for exact rational KPIs, exit via `[data-tour="analyze-nav-convergence"]` (`closeSheetFirst: true`) | 5200 | 46 |
| 14 | `quick-analyze-convergence` | `Analyze · Convergence` | `[data-tour="analyze-convergence-panels"]` | Run convergence sample and show 95% confidence band, exit via `[data-tour="stage-export"]` (`closeSheetFirst: true`, `pinToolbar: true`) | 4500 | 41 |
| 15 | `quick-export-readiness` | `Export · Readiness` | `[data-tour="export-checks"]` | Expand first two verification checks, exit via `[data-tour="export-tab-package"]` | 5200 | 36 |
| 16 | `quick-export-package` | `Export · Package` | `[data-tour="export-package-files"]` | Preview second serialized JSON file, exit via `[data-tour="stage-game"]` (`closeSheetFirst: true`, `pinToolbar: true`) | 4000 | 31 |
| 17 | `quick-game-symbols` | `Game · Symbols` | `[data-tour="symbols-card"]` | Click Star row, drag weight slider to watch live mix rebalance, exit via `[data-tour="game-tab-reels"]` (`closeSheetFirst: true`) | 4800 | 27 |
| 18 | `quick-game-reels` | `Game · Reels` | `[data-tour="reels-workspace"]` | Step cyclic reel scrubber 3 times across amber stop-1 seam, exit via `[data-tour="game-tab-paylines"]` | 4400 | 22 |
| 19 | `quick-game-paylines-draw` | `Game · Paylines` | `[data-tour="paylines-editor"]` | Click Add line and sketch a 5-reel path across the board, exit via `[data-tour="game-tab-win-rules"]` | 6400 | 18 |
| 20 | `quick-game-win-rules` | `Game · Win Rules` | `[data-tour="win-rules-workspace"]` | Select Seven brush and paint across row 1 to verify live awards, exit via `[data-tour="game-tab-features"]` | 6600 | 12 |
| 21 | `quick-game-features-flow` | `Game · Features` | `[data-tour="features-workspace"]` | Click Entry, Credit, and Retrigger nodes in the Free Spins flow graph, then advance to wrap-up | 5000 | 5 |

### Wrap-up card and Welcome / Help alignment

- **Quick Tour wrap-up (`catalog.ts` and `controller.tsx`):**
  - Keep confetti (`<TourConfettiBurst />`), `id: "tour-quick-complete-wrapup"`, and `breadcrumb: "Quick tour · Complete"`.
  - Update wrap-up body copy (no em dashes) to recap the Playtest-first journey through targets, Rust optimization, 10,000-seed generation, analytics, export readiness, and reel authoring.
  - Render Quick Tour wrap-up actions in order:
    1. `Playtest this pool` (primary button, calls `onPlaytestSandbox` to keep the sandbox alive and open Final Pool Playtest against the 10,000-seed run).
    2. `Explore sandbox` (secondary button, calls `onKeepSandbox` to dismiss the tour card and remain in the sandbox on `Game`).
    3. `Return to my game` (conditional secondary button when `hasPersonalGame` is true, calls `onEnd`).
    4. `Back to welcome` (quiet when `hasPersonalGame`, secondary otherwise, calls `onReturnToWelcome`).
- **Welcome and `?` Help alignment (`host.tsx` and `workflow-help.tsx`):**
  - Note: `docs/plans/welcome-live-tour.md` Slice 1 is marked `in progress` on `origin/main` and is left untouched, while its `.studio-welcome-tour-card` and consolidated `WorkflowHelp` UI are already present on `origin/main` (`c01b8df`).
  - Update `.studio-welcome-tour-meta` in `host.tsx` from `Live in Studio · ~3m` to `Live in Studio · ~2m`, update `.studio-welcome-tour-desc` to match the Playtest-first flow (same two-line height budget, zero em dashes), and update the desktop `.studio-welcome-tour-stages` trail to `Playtest › Targets › Optimize › Generate › Analyze › Export › Game` (remaining hidden at phone widths so `Start live tour` and `Quick start` stay 100% inside `320x640` and Welcome stays no-scroll at `1920x955`).
  - Update both `Hands-free · ~3m` pills in `workflow-help.tsx` (active and inactive states) to `Hands-free · ~2m` and align the brief subnote while staying within the existing `<= 462px` popover height check.

## Slices

### Slice 1: Playtest-first ~2m Live Tour, run handoff, wrap-up CTAs, and Welcome/Help alignment

- **Status:** proposed

**Outcome** Studio 1.x's hands-free Live Tour (`launchId: "quick"`) opens directly on live `Export · Playtest`, walks `Targets -> Optimize -> Generate -> Analyze -> Export -> Game` in 21 steps (`~2m`), hands off seamlessly from the cold-open 512-seed run to the 10,000-seed Standard run, offers both `Playtest this pool` and `Explore sandbox` on wrap-up, and shows accurate `~2m` labels and stage trail on Welcome and `?` Help.

**Changes for members** Clicking **Start live tour** on Welcome or in the `?` Help menu now opens straight into a live spinning Playtest cabinet (`~2m`, 21 steps instead of `~3m`, 28 steps), walks through payout targets, Rust genetic optimization, 10,000-seed generation, visual-first analytics, export verification, and five compact `Game` authoring highlights, and ends with one-click buttons to jump back into Playtest or keep exploring the sandbox.

The slice covers:

- Updating `StudioShell` (`apps/studio/src/studio-preview/shell.tsx`) to close Playtest automatically when `stage` changes externally, add `data-tour="stage-${id}"` to desktop Playtest stage pills, and expose an imperative `openPlaytest` handle for the tour sandbox (Decision 1, Decision 2).
- Updating `StudioPreviewHost` (`apps/studio/src/studio-preview/host.tsx`) to land `"quick"` on `"export"`, reset cleanly on `"quick"` restart, wire `openPlaytest` into `TourController` (`onPlaytestSandbox`) so wrap-up `Playtest this pool` launches `source: "final"` against the 10,000-seed run, and update the Welcome tour card badge (`Live in Studio · ~2m`), description, and desktop stage trail (`Playtest › Targets › Optimize › Generate › Analyze › Export › Game`) without breaking `320x640` or `1920x955` fit (Decision 1, Decision 2).
- Updating `WorkflowHelp` (`apps/studio/src/studio-preview/workflow-help.tsx`) pills to `Hands-free · ~2m` and concise Playtest-first subnote (Decision 2).
- Updating `sandbox-run.ts` to track auto-selected bootstrap runs so `ensureTourSandboxRun` promotes a newer `Generate`-remembered 10,000-seed run ahead of the cold-open 512-seed run while preserving cache reuse and 404 expiry fallback (Decision 1).
- Resequencing `quick-tour.ts` to the 21-step (`~120s`) Playtest-first flow with per-draft pre-Generate run tracking, visual-first `Analyze` order (`Sessions`, `Distribution`, `Breakdowns`, `Overview`, `Convergence`), preserved `Optimize` detuned baseline / `quick` genetic preset invariants, and five trimmed `Game` highlight beats, leaving `tourCatalog` and `"full"` untouched (Decision 1, Decision 2).
- Updating Quick Tour wrap-up copy and buttons in `catalog.ts`, `signals.ts`, and `controller.tsx` to provide `Playtest this pool`, `Explore sandbox`, conditional `Return to my game`, and `Back to welcome` with zero em dashes (Decision 2).
- Updating unit and E2E tests:
  - `apps/studio/src/tour-v1/catalog.test.ts` (22 compiled entries, resequenced 21 step IDs, `~120s` to `~5s` breadcrumbs, `requiresRun` on Step 1 and Analyze/Export steps, zero em dashes).
  - `apps/studio/src/tour-v1/analyze-export-tours.test.tsx` (new test proving `ensureTourSandboxRun` promotes a newer `saved[0]` 10,000-seed run over an auto-selected cold-open run while keeping cache reuse and 404 fallback green).
  - `apps/studio/src/tour-v1/controller.test.tsx` (mock `ensureTourSandboxRun` and Playtest spin fetch for jsdom `"quick"` tests; verify Step 1 Playtest cold open, autoplay advance from Playtest to `Targets`, `Back` from `Targets` to Playtest, and wrap-up `Playtest this pool` / `Explore sandbox` callbacks).
  - `apps/studio/src/studio-preview/workflow-help.test.tsx` (`Hands-free · ~2m` assertions).
  - `apps/studio/e2e/studio-tour.spec.ts` (full 21-step Live Tour walk on desktop `1280x840` and phone `320x640`, verifying Step 1 Playtest cold open, transition to `Targets` under both `reducedMotion: "reduce"` manual `Next` and desktop `no-preference` autoplay, 10,000-seed `Generate` completion and promotion into `Analyze`/`Export`, trimmed `Game` highlights, wrap-up `Playtest this pool` launching Final Pool Playtest, and zero storage/history leaks) plus `apps/studio/e2e/studio-welcome.spec.ts` verification.

**Verify**
- `corepack pnpm check` passes (format, lint, typecheck, Vitest unit/component tests, production build).
- `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-tour.spec.ts` passes on both desktop (`1280x840`) and phone (`320x640`).
- `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-welcome.spec.ts` passes on desktop (`1920x955`, `1280x800`) and phone (`320x640`, `390x844`).
- Manual live Studio preview walkthrough (desktop and `320px` mobile via Tailscale preview) confirms Step 1 Playtest spins smoothly, exits cleanly into `Targets`, runs the 10,000-seed `Generate` search and promotes it into `Analyze` and `Export`, completes the 5 `Game` highlights in `~2m`, and opens Final Pool Playtest from `Playtest this pool` on wrap-up.

## Considered and set aside

- **Opening on `Game · Overview` instead of `Export · Playtest`:** Eliminates the brief Step 1 ephemeral bootstrap call, but weakens the first-5-second hook; user explicitly chose the Playtest cold open (Decision 1).
- **Keeping all 11 existing `Game` steps after `Export` (`~3m`):** Retains redundant double-pass authoring steps across Symbols, Paytable, Paylines, and Features; user chose trimming to 4 to 5 highest-impact highlights at `~2m` (Decision 2).
- **Repeating `Export · Playtest` as a final autoplay step after `Game`:** Redundant with the cold open; replaced with a primary `Playtest this pool` wrap-up CTA so interested visitors jump straight back in on demand (Decision 2).
- **Splitting Welcome/Help `~2m` copy or shell plumbing into a separate second slice:** `host.tsx` is already modified for the `openPlaytest` wrap-up handoff and `"quick"` landing stage, and separating the `~2m` label update would leave Welcome/Help displaying `~3m` and an outdated stage order between PRs. Delivering as one cohesive slice avoids duplicate churn and lets the owner test the entire experience in one preview pass.

## Risks

- **Step 1 cold-open API latency before Playtest appears:** Bootstrapping the deterministic 512/512 ephemeral run on a cold browser session takes ~1 to 2 seconds before Playtest renders. `TourStatusCard` already handles this gracefully with a delayed preparing indicator (`Preparing verified tour run...` -> `Opening live Playtest cabinet...`), and subsequent launches within the session reuse `cachedRun` instantaneously.
- **Cold-open 512-seed run masking the 10,000-seed Generate run:** Mitigated explicitly by per-draft `preGenerateIds` tracking in `quick-tour.ts` and `autoSelectedRunId` promotion in `sandbox-run.ts`, covered by both unit tests (`analyze-export-tours.test.tsx`) and live-API E2E verification (`studio-tour.spec.ts`).
- **Playtest remaining stuck open on stage change or `641px` to `860px` tablet viewports:** Mitigated by `StudioShell` closing `playtestState` on any external `stage` prop change, adding `data-tour="stage-${id}"` to desktop Playtest pills, and verifying `Next`, `Back`, and autoplay transitions across desktop and `320px` mobile.
- **Wrap-up `Playtest this pool` opening Natural Draft instead of Final Pool after `Game` edits:** Mitigated by passing `{ fromStage: tourStage ?? "game", source: "final" }` explicitly to `openPlaytest` after discarding any pending inspector edit, which `resolvePlaytestSource` honors whenever the verified 10,000-seed run has complete pool coverage.
- **Overlap with `docs/plans/welcome-live-tour.md`:** That plan's Slice 1 is still marked `in progress` on `origin/main` even though its Welcome/Help code has already landed. This plan does not edit `docs/plans/welcome-live-tour.md` and keeps all Welcome/Help selectors (`data-tour="welcome-live-tour"`, `button.studio-help-quick-btn`, `320x640` and `1920x955` fit invariants) intact.
