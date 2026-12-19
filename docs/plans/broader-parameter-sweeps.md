# Broader parameter sweeps

**Status:** proposed

Authorized by the owner on Dec 18, 2026 for best-judgment design (no backwards-compatibility constraints), `claude-opus-5-5` reviews via Antigravity (`thought_level: "high"`, falling back to fresh-context `gemini-4-neon` if quota-limited), and merge on green across the plan and all slices.

[Planning index](../plans.md) · [Studio revisions and experiments](studio-experiments.md) · [Per-mode overrides and composable Free Spins × Grid Effects](composable-modes-and-effects.md) · [Studio analysis](studio-analysis.md)

**Goal** Upgrade Studio 1.x `Analyze → Experiments → Parameter Sweep` from a fixed 3-point, base-paytable-only tool into a full `Evaluator 8` sensitivity workbench supporting five parameter families (Paytable & Win Rule awards, Symbol weights & cyclic per-reel stop counts, Free Spins parameters, Hold & Spin parameters, and Grid Effects parameters), per-mode scoping with isolated child-mode overrides, configurable 3–9 point grids (up to 10 points), multi-metric sensitivity charts and comparison tables (**RTP** exact/sampled Natural & Final assigned, **Hit Rate**, **Volatility SD**, **Feature Entry Rate**, and **Coverage**), and one-click validated adoption with single-step undo.

## Why

1. **Current sweep coverage stops at base line paytables:** [sweep.ts](../../apps/studio/src/analysis/sweep.ts) only enumerates unlocked base-mode `draft.awards` entries, and [generation.rs](../../crates/emotiona-api/src/jobs/generation.rs#L78-L120) hardcodes `symbol_id`, `match_count`, `point <= 2`, `point == 1`, and a base paytable award lookup. Designers working on `Evaluator 8` games (Ways, Clusters, Cascades, Grid Effects, Free Spins, Hold & Spin, independent weights, or per-mode overrides) cannot sweep symbol frequencies, non-line win rules, feature triggers/multipliers, or cascade limits.
2. **Three fixed points and strict interior bounds block real tuning:** Requiring `lower < current < upper` with exactly 3 points prevents probing boundary values (`multiplierIncrement = 0`, `gridEffects.limit = 1` or `8`, or an unset `fullGridBonus`) and hides non-linear curvature (such as threshold sensitivity or diminishing returns across 5–9 points).
3. **Final pool RTP alone masks natural math shifts on `Evaluator 8`:** Because `Evaluator 8` multi-spin games do not support exact enumeration (`analysis.natural.method === "unsupported"`) and the weighted pool pins Final RTP to the fixed target plan, showing only `Natural RTP` (blank on `Evaluator 8`), `Assigned RTP`, and `Coverage` hides how a parameter change actually moves natural RTP, hit frequency, volatility (SD), and feature entry rate. Existing `/breakdown` and `/sample` endpoints already supply these metrics without adding new server routes.

## Decisions

1. **Five `Evaluator 8` parameter families and mode scoping (Dec 18, 2026):** Support sweeping:
   - **Paytable & Win Rule awards** (active mode): unlocked paytable awards (`readPayCell`, `policy !== "Locked"`) and non-line Win Rule awards (`ways`, `cluster`, `scatter`, `count`, `pattern`) in the resolved active mode.
   - **Symbol weights & reel stop counts** (active mode): independent cell weights (`0..=60`, at least one positive weight) when `source === "independent"`, and unlocked cyclic per-reel symbol stop counts when `source === "cyclic"`—regenerating non-center strips deterministically through [reel-weighting.ts](../../apps/studio/src/studio-preview/reel-weighting.ts) (`regenerateReel` / `reelWeightRows`) so `lockedStops`, `reelConstraints`, and cyclic arrangement limits (`minSeparation`, `maxStack`, `maxVisible`) are always respected.
   - **Free Spins parameters** (game-level when `draft.freeSpins` is enabled): `entryThreshold`, `retriggerThreshold`, `initialSpins`, `retriggerSpins`, and `multiplierIncrement`.
   - **Hold & Spin parameters** (game-level when `draft.holdSpin` is enabled): `initialSpins` (initial respins), `entryThreshold` (trigger threshold), and `fullGridBonus` (`0` representing unset, or positive decimal `× wager`).
   - **Grid Effects parameters** (active mode when resolved `gridEffects` is present): repeat `limit` (`1..=8` when `repeat !== "none"`) and `refill` symbol weights (`1..=10_000` when `refill` is present).
2. **Clean wire-contract replacement with server-verified center hash (Dec 18, 2026):** No backwards-compatibility shims. Replace `struct Sweep` in [generation.rs](../../crates/emotiona-api/src/jobs/generation.rs), [client.ts](../../apps/studio/src/generation/client.ts), [sweep-jobs.ts](../../apps/studio/src/analysis/sweep-jobs.ts), and [run-history.tsx](../../apps/studio/src/studio-preview/run-history.tsx) in lockstep with a generalized provenance contract (`studyId`, `sourceMathHash`, `parameterKind`, `parameterKey`, `parameterLabel`, `modeId`, `point`, `pointCount` in `2..=10`, `centerPoint < pointCount`, `valueLabel`, optional `payoutOnly`). Retain the existing SQLite `generation_sweep_points.details` JSON column (no SQL migration), enforce strict field/length validation, and preserve the invariant `point == center_point => source_math_hash == snapshot.math_hash()`.
3. **Boundary-safe point grids, CRN metrics via existing endpoints, and atomic undo adoption (Dec 18, 2026):**
   - Support configurable point counts (`3, 5, 7, 9` presets; up to `10` points max) with `lower <= current <= upper` and `lower < upper`, anchoring `current` at `centerIndex` using the exact untouched `source.value` (guaranteeing byte-for-byte `sourceMathHash` reproduction) and deduplicating small integer ranges cleanly down to `>= 2` distinct points.
   - Compute sensitivity metrics exclusively via existing backend endpoints: `decodeAnalysis` (`analysis.final` and exact `analysis.natural.summary`), `loadBreakdown` (`POST /api/generation/jobs/{id}/breakdown` for weighted feature entry probabilities), and `readSample` (`POST /api/generation/jobs/{id}/sample` with `source: "natural"` and a fixed deterministic 64-hex Common Random Numbers seed shared across all points in the study whenever `analysis.natural.method !== "enumerated"`), clearly distinguishing `exact` vs `sampled` natural metrics from `final` pool metrics and degrading gracefully if `/sample` or `/breakdown` fails.
   - Adopt any completed non-center point into the unchanged source revision through full `decodeLinesDraft` validation inside a single atomic `draft.edit(...)` undo step. When sweeping an inherited section of a child mode (`free-spins` or `hold-spin`), isolated non-center sweep copies override only that child mode's section (leaving Base untouched), and adoption performs `overrideSection` + `editModeSection` inside that single `draft.edit(...)` so one Undo restores the draft cleanly.
4. **No separate HTML mockup gate and established Studio visual language (Dec 18, 2026):** Extend Studio 1.x's existing `Analyze → Experiments` styling (`experiments.css`, `analysis.css`, `CheckpointLinePlot`, right-rail `ParameterSweepInspector`), keeping desktop clean, preserving `[data-tour="analyze-parameter-sweep"]`, and enforcing zero horizontal overflow with `>= 44px` touch targets at phone widths (`320px` and `390px`).
5. **Parallel-work boundaries, reviews, and merge policy (Dec 18, 2026):** Keep edits strictly scoped to `apps/studio/src/analysis/`, sweep-specific API/client/history files (`crates/emotiona-api/src/jobs/generation.rs`, `crates/emotiona-api/src/jobs/tests.rs`, `apps/studio/src/generation/client.ts`, `apps/studio/src/studio-preview/run-history.tsx`, `apps/studio/src/studio-preview/run-history.test.tsx`, `apps/studio/src/studio-preview/saved-history.test.tsx`), and sweep E2E specs (`apps/studio/e2e/studio-sweep.spec.ts`, `apps/studio/e2e/studio-full-workflow.spec.ts`). Do not modify `crates/emotiona-export/`, `apps/studio/src/export/`, `apps/studio/src/studio-preview/production.ts` or starter fixtures, Game editor components under `apps/studio/src/studio-preview/`, `apps/studio/src/targets/`, or shared test/build configs. Review with `claude-opus-5-5` via Antigravity (`thought_level: "high"`, falling back to fresh-context `gemini-4-neon` if quota-limited); merge the plan and all slices on green.

## Slices

The work ships in three continuously deployable slices that keep Rust and TypeScript wire contracts in lockstep on every merge: Slice 1 generalizes the sweep provenance contract and builds the multi-family, mode-aware, multi-point sweep engine; Slice 2 adds the CRN/breakdown sensitivity metrics pipeline and full multi-parameter workbench UI, charts, comparison table, and inspector; Slice 3 verifies the complete `Evaluator 8` sweep workbench end-to-end across real browser workflows and phone viewports.

### Slice 1: Generalized sweep provenance contract and multi-family sweep engine

- **Status:** proposed
- **Merge:** on green

**Outcome** The Rust API, Studio generation client, Run History, and core sweep engine (`sweep.ts`) cleanly support all five `Evaluator 8` parameter families, per-mode override isolation, boundary-safe `2..=10` point grids, and single-undo atomic adoption with zero wire skew between Rust and TypeScript.

The slice covers:

- Replace `struct Sweep` and `Sweep::validate` in `crates/emotiona-api/src/jobs/generation.rs` with the generalized contract from Decision 2 (`studyId`, `sourceMathHash`, `parameterKind` enum covering `paytable-award | win-rule-award | cell-weight | reel-stop-count | free-spins | hold-spin | grid-effects`, `parameterKey`, `parameterLabel`, `modeId`, `point`, `pointCount` in `2..=10`, `centerPoint < pointCount`, `valueLabel`, `payoutOnly`), enforcing strict character/length limits and `point == center_point => source_math_hash == snapshot.math_hash()`.
- Update `crates/emotiona-api/src/jobs/tests.rs` to test valid/invalid provenance across parameter kinds, point counts up to 10, center-point hash verification, idempotent retries, and archive/expiration persistence in `generation_sweep_points`.
- Update `SweepProvenance` in `apps/studio/src/generation/client.ts`, submission in `apps/studio/src/analysis/sweep-jobs.ts`, and `readRun` / sweep provenance rendering in `apps/studio/src/studio-preview/run-history.tsx` (plus `run-history.test.tsx` and the provenance assertion in `apps/studio/e2e/studio-sweep.spec.ts`) so Run History validates and displays parameter label, mode, `point + 1 / pointCount`, `valueLabel`, and verified-center status cleanly (Decision 2).
- Redesign `apps/studio/src/analysis/sweep.ts` to expose:
  - `sweepPointCounts = [3, 5, 7, 9] as const` and `maxSweepPoints = 10`.
  - Mode-aware `sweepParameters(draft, modeId)` returning typed descriptors across all five families from Decision 1 (Paytable awards, non-line Win Rule awards, Independent cell weights, unlocked Cyclic per-reel stop counts, Free Spins parameters, Hold & Spin parameters, and Grid Effects `limit` & `refill` weights) with domain bounds, formatting helpers, smart default lower/upper bounds, and inheritance metadata (`willOverrideSection`).
  - `prepareSweep(source, parameter, lower, upper, pointCount, seedBudget, approvedRevision?)` supporting `lower <= current <= upper` (`lower < upper`), integer/decimal interpolation anchored at untouched `source.value` at `centerIndex`, deduplication to `2..=10` distinct points, deterministic cyclic strip regeneration via temporary per-reel count-lock + `regenerateReel` (preserving `lockedStops`, existing `reelConstraints`, and cyclic arrangement limits without editing `reel-weighting.ts`), isolated child-mode `overrideSection` + `editModeSection` mutations (leaving Base untouched), and full `decodeLinesDraft` validation on every generated point copy (Decision 3).
  - `adoptSweepPoint(draft, sweep, pointIndex)` refusing center points, non-succeeded points, and stale/pending revisions, and applying `overrideSection` (when needed) + parameter mutation + `decodeLinesDraft` inside one atomic `draft.edit(modeEditLabel(...), ...)` undo step (Decision 3).
- Wire `apps/studio/src/analysis/parameter-sweep.tsx` minimally to the updated `prepareSweep` / `runSweepPoint` / `adoptSweepPoint` signatures so existing UI flows and `saved-history.test.tsx` / `studio-sweep.spec.ts` / `studio-full-workflow.spec.ts` remain green on merge.
- Expand `apps/studio/src/analysis/sweep.test.ts` with thorough unit coverage across all five parameter families, boundary sweeps (`lower === current`, `upper === current`), integer deduplication, cyclic stop-count constraint enforcement (`lockedStops`, `reelConstraints`, `minSeparation`/`maxStack`/`maxVisible`), child-mode inherited-section isolation + single-step undo/redo adoption, and overflow/validation rejection.

**Verify** `cargo test -p emotiona-api`, `corepack pnpm exec nx run studio:test -- sweep run-history saved-history`, `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-sweep.spec.ts`, and `corepack pnpm check` pass.

### Slice 2: Sensitivity metrics pipeline, multi-parameter workbench UI, charts, tables and inspector

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 1

**Outcome** `Analyze → Experiments → Parameter Sweep` delivers the full `Evaluator 8` sensitivity workbench: mode and multi-family parameter selection, `3/5/7/9` point grid & cost preview, exact + CRN-sampled sensitivity metrics, interactive chart + comparison table + point cards + right-rail `ParameterSweepInspector`, and phone-ready layout.

**Changes for members** In **Analyze → Experiments → Parameter Sweep**, members can choose a game mode (when feature modes exist), pick any supported parameter across Paytable & Win Rules, Weights & Reels, Free Spins, Hold & Spin, and Grid Effects, choose 3, 5, 7, or 9 sweep points with upfront seed-cost and distinct-value preview, compare Natural RTP (exact or CRN-sampled), Final assigned RTP, Hit Rate, Volatility (SD), Feature Entry Rate, and Coverage in an interactive chart, comparison table, and right-rail inspector, and adopt any completed non-center point in one undoable click.

The slice covers:

- Extend `apps/studio/src/analysis/sweep-jobs.ts` (`PointResult` and `runSweepPoint`) to collect full sensitivity metrics per completed point using existing endpoints only (Decision 3):
  - Extract `assignedRtp`, `coverage`, `finalHitRate`, and `finalVolatility` (SD in `× wager` when complete) from `decodeAnalysis` (`analysis.final`), plus exact `naturalRtp`, `naturalHitRate`, and `naturalVolatility` (`naturalSource: "exact"`) when `analysis.natural.method === "enumerated"`.
  - Call `loadBreakdown` (`POST /api/generation/jobs/{id}/breakdown`, `payout: ""`) when result evidence is present to extract exact weighted pool `finalFeatureEntryRate` (and per-feature entry breakdown), degrading gracefully if unavailable.
  - When `analysis.natural.method !== "enumerated"` (such as `Evaluator 8` multi-spin games or large reel spaces), call `readSample` (`POST /api/generation/jobs/{id}/sample`, `source: "natural"`, default `1_000` rounds) with a fixed deterministic 64-hex CRN seed derived once per `studyId` and shared across all points in the study, computing `naturalSource: "sampled"`, `naturalRtp`, `naturalRtpHalfWidth` (95% CI in pp), `naturalHitRate`, `naturalVolatility` (SD in `× wager`), and `naturalFeatureEntryRate` (fraction of rounds with `featureEntries > 0`). Catch `/sample` budget/network failures gracefully (`naturalSampleIssue`) without failing the point or discarding exact Final metrics.
- Upgrade `apps/studio/src/analysis/parameter-sweep.tsx`, `apps/studio/src/analysis/experiments.css`, and `apps/studio/src/analysis/view.tsx` (Decision 4):
  - Keep `[data-tour="analyze-parameter-sweep"]` on the configuration card so guided tours stay intact.
  - Add a **Mode** selector (shown when `enabledModes(revision.value).length > 1`, synced with `effectiveModeId(revision.value, draft.mode.get())`) with a clear inline badge when sweeping an inherited child-mode section (`"Sweeps Free Spins override only; Base stays unchanged"`).
  - Replace the award-only dropdown with a grouped **Parameter** selector (`<optgroup>` by family: Paytable & Win Rules, Weights & Reels, Free Spins, Hold & Spin, Grid Effects) plus smart auto-filled default **Lower** / **Upper** bounds, unit hints, and a **Points** selector (`3`, `5`, `7`, `9`).
  - Show exact distinct point values, deduplication notice (when integer bounds yield fewer points than requested), total seed cost (`N points × seedBudget search seeds across N jobs`), CRN natural-sampling note when applicable, and the 2-minute per-point cancellation notice before starting; keep mid-sweep **Cancel sweep** and **Reproduce center** working at arbitrary `centerIndex`.
  - Upgrade **Sweep results** with:
    - Metric switcher for **Natural RTP** (badged `exact` or `sampled`), **Final RTP**, **Hit Rate**, **Volatility (SD)**, **Feature Entry** (enabled when feature data is present), and **Coverage**, plus a Natural / Final source toggle where both exist.
    - Interactive `CheckpointLinePlot` (showing 95% CI band for sampled Natural RTP, dashed Center reference line, clickable points, and dynamic Y/X axis unit labels) synchronized with the **Inspect sweep point** slider and delta-vs-Center callout (`pp` for percentages, `×` for SD).
    - Compact **Sensitivity comparison table** summarizing all sweep points (Point, Value, Natural RTP, Final RTP, Hit Rate, Volatility SD, Feature Entry, Coverage, Status) alongside expandable point detail cards (`Point provenance`, `Inspect`, and one-click `Adopt <valueLabel>`).
    - Updated right-rail `ParameterSweepInspector` showing parameter category, mode/override scope, symbol glyph when applicable, selected point vs. Center deltas across every metric, exact/sampled source labels, and provenance/status.
  - Style controls, comparison table wrapper, metric pills, and point cards in `experiments.css` for desktop clarity and phone responsiveness (`320px`/`390px`: zero horizontal overflow, `>= 44px` interactive touch targets).
- Update unit/component tests (`apps/studio/src/analysis/sweep-jobs.test.ts` or `parameter-sweep.test.tsx`, `apps/studio/src/studio-preview/saved-history.test.tsx`) and keep existing E2E selectors aligned in `apps/studio/e2e/studio-sweep.spec.ts` and `apps/studio/e2e/studio-full-workflow.spec.ts`.

**Verify** `corepack pnpm exec nx run studio:test -- sweep parameter-sweep saved-history`, `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-sweep.spec.ts apps/studio/e2e/studio-full-workflow.spec.ts`, and `corepack pnpm check` pass.

### Slice 3: End-to-end verification across Evaluator 8 families, modes, multi-point sweeps and phone viewports

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 2

**Outcome** Real Playwright browser tests verify the complete `Evaluator 8` Parameter Sweep workbench against the live Rust API across multi-point grids, non-award parameter families, child-mode override adoption with single-step undo, CRN natural + breakdown sensitivity metrics, cancellation/Run History provenance, and phone viewports.

The slice covers:

- Expand `apps/studio/e2e/studio-sweep.spec.ts` (and verify `apps/studio/e2e/studio-full-workflow.spec.ts`) against the live Rust API to cover:
  - **Multi-point paytable & boundary sweeps:** Run a 5-point sweep, inspect points via chart/slider/table/right-rail inspector, verify signed deltas vs. Center, verify byte-for-byte **Reproduce center**, adopt a non-center point, and verify Undo restores the exact source draft.
  - **Evaluator 8 multi-family & CRN sensitivity metrics:** Exercise real sweeps on an `Evaluator 8` game with features/grid effects/win rules (e.g., sweeping a Free Spins parameter such as `multiplierIncrement` from boundary `0`, a cyclic per-reel stop count or independent cell weight, a Grid Effects `limit` or `refill` weight, and/or a Hold & Spin / Win Rule parameter), asserting:
    - Natural (sampled) RTP, Hit Rate, Volatility (SD), Feature Entry Rate, and Final assigned RTP / Coverage populate and switch cleanly in the chart, comparison table, and `ParameterSweepInspector`.
    - Child-mode sweep of an inherited section leaves Base untouched during sweep, adopts into a child-mode override in one atomic undoable edit, and restores cleanly to inherited state on a single Undo.
  - **Cancellation & Run History provenance:** Verify mid-sweep cancellation stops before remaining points submit and that `/api/generation/history` and Run History UI display generalized sweep provenance (`parameterKind`, `parameterLabel`, `modeId`, `point + 1 / pointCount`, `valueLabel`, verified center hash).
  - **Phone responsiveness (`320px`/`390px`):** Assert zero horizontal overflow (`document.documentElement.scrollWidth <= viewport.width`) and `>= 44px` touch targets across the Sweep form, metric switcher, comparison table, and point actions on phone viewports.
- Fix any genuine runtime, accessibility, or responsive layout defects surfaced by end-to-end testing strictly within the allowed sweep scope (Decision 5).

**Verify** `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-sweep.spec.ts apps/studio/e2e/studio-full-workflow.spec.ts` and `corepack pnpm check` pass.

## Considered and set aside

- **Dual legacy + v2 `Sweep` wire format in Rust and RunHistory:** Set aside per Decision 2 because the owner confirmed no backwards-compatibility constraints; a single clean generalized `Sweep` struct avoids dead deserialization branches and keeps server validation crisp.
- **New backend sweep-orchestration or batch-metrics HTTP endpoints:** Set aside because submitting independent bounded generation jobs per point already integrates cleanly with owner quotas, cancellation, persistence, and Run History, while existing `/breakdown` and `/sample` endpoints provide exact feature attribution and CRN natural metrics on `Evaluator 8` without expanding the HTTP attack surface.
- **2D parameter grid sweeps (sweeping two parameters simultaneously as a heatmap):** Set aside for this plan to keep seed budgets bounded (`<= 10` jobs per study) and keep charts, sliders, and adoption workflows simple and predictable; 1D multi-point sensitivity across all five `Evaluator 8` families directly answers the core tuning need.
- **Directly editing `reel-weighting.ts` or Game editor components:** Set aside to respect parallel-work boundaries (Decision 5); invoking existing `regenerateReel` with a temporary `reelConstraints` count lock achieves exact cyclic stop-count sweeps with full constraint compliance inside `sweep.ts`.

## Risks

- **Natural `/sample` latency or event-budget limits on high-multiplier / cascade `Evaluator 8` points:** Mitigated in Slice 2 by using a bounded CRN sample size (`1_000` rounds, skipped automatically when exact enumeration succeeds), passing the sweep's `AbortSignal`, and catching `/sample` errors per point so Final pool metrics and adoption remain usable even if an extreme point hits the sampling budget.
- **Cyclic stop-count infeasibility under tight `lockedStops` or `minSeparation`/`maxStack`/`maxVisible` limits:** Mitigated in Slice 1 by computing conservative UI bounds from existing locks/constraints and running `regenerateReel` + `decodeLinesDraft` synchronously during `prepareSweep`, surfacing exact domain errors before any generation job is queued, while keeping the center point on the untouched `source.value`.
- **Canonical GCD normalization on `gridEffects.refill` or `cellWeights` causing two distinct integer weights to resolve to identical probabilities:** Mitigated in Slice 1 by validating through `decodeLinesDraft` / `linesAuthoringJson` and clearly displaying each point's parameter value and resolved snapshot hash, while always anchoring the center point to `source.value` for exact `sourceMathHash` match.
- **Horizontal overflow at `320px`/`390px` phone widths with 7–9 point comparison tables and metric switches:** Mitigated in Slice 2 and verified in Slice 3 by placing the comparison table inside an `overflow-x: auto` container with `min-width: 0` grid parents, wrapping metric pills cleanly, and asserting `documentElement.scrollWidth <= viewport.width` and `>= 44px` touch targets in Playwright phone projects.
