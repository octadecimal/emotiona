# Flexible grid dimensions UI

**Status:** proposed

Authorized by the owner on Dec 18, 2026 for best-judgment design (no backwards-compatibility constraints), Claude Opus (`claude-opus-5-5` via `antigravity`, `thought_level: "high"`) reviews when quota is available with fresh-context Gemini 4 Neon (`gemini-4-neon`) fallback if Antigravity Claude quota is exhausted, and merge on green across the plan and all slices.

[Planning index](../plans.md) · [Per-mode overrides and composable Free Spins × Grid Effects](composable-modes-and-effects.md) · [Studio game configuration](studio-game.md) · [Studio Interactive Playtest](studio-playtest.md)

**Goal** Enable authoring, optimizing, generating, playtesting, replaying, and analyzing slot games with arbitrary `Evaluator 8` grid dimensions (`1..=8` reels × `1..=8` rows, up to `64` cells, including presets like `3×3`, `5×3`, `5×4`, `6×4`, `6×5`, `7×7`, and custom sizes up to `8×8`) and per-reel row heights / active-cell masks across Studio 1.x—with zero regression on existing `5×3` classic workflows and tests.

## Why

1. **The backend engine is already `Evaluator 8` dimension-ready, while Studio stays locked to `5×3`:** [composed.rs](../../crates/emotiona-contract/src/composed.rs) and the Studio `round-contract` layer already support `GridDimensions { reels: 1..=8, rows: 1..=8 }` (`<= 64` cells), `u64` masks, game-wide `Layout` heights/inactive cells, and collapsed Ways aggregation, and the HTTP API and export crates already execute variable dimensions on `v8`. However, Studio's `LinesDraft` ([lines-draft.ts](../../apps/studio/src/studio-preview/lines-draft.ts)) fixes `5` reels and `3` rows, so designers cannot author `3×3` classics, `5×4` / `6×4` / `6×5` Ways games, `7×7` Cluster grids, or staggered `[3, 4, 5, 4, 3]` layouts.
2. **Hardcoded `5×3` assumptions span every authoring and playback view:** Payline generation eagerly enumerates `3 ** 5 = 243` paths (which would freeze the browser if scaled naively to `8 ** 8 = 16,777,216`), `PathBoard` and Playtest cabinet layouts hardcode 5 columns and fixed pixel heights that clip 6–8 rows, `feature-editor.tsx` caps scatter/feature thresholds at `15`, `reel-weighting.ts` and `genome.rs` validate `maxVisible` against a fixed or global row count rather than per-reel height, and `breakdown-view.tsx` filters out any payline whose length is not `5`.
3. **Resizing an authored game must be deterministic, valid, and undoable:** Changing grid dimensions or per-reel heights touches strips, locked stops, reel constraints, paylines, paytables, win rules, patterns, grid-effect position selectors, feature thresholds, and per-mode overrides (`Free Spins`, `Hold & Spin`). Performing the resize as a single pure, undoable transaction keeps every mode valid immediately and lets authors switch sizes safely with one-click Undo/Redo.

## Decisions

1. **Game-wide `dimensions` + `Evaluator 8` cutover without spurious topology flags (Dec 18, 2026):**
   - Store optional `dimensions?: GridDimensions` on `LinesDraft` (defaulting to `{ reels: 5, rows: 3 }` when omitted) as a **game-wide** property alongside game-wide `winRules.layout`, matching `Evaluator 8`'s contract so `carryTriggerHolds`, paylines, and active-cell geometry never conflict across base and feature modes.
   - Cut `linesAuthoringJson` over to `Evaluator 8` (`emotiona-composed-math`) whenever `dimensions.reels !== 5 || dimensions.rows !== 3`, whenever `freeSpins` / `holdSpin` / `gridEffects` is active, or whenever a base-only `5×3` draft uses topology rule kinds (`ways` / `pattern` / `cluster`) with `layout` omitted (emitting `dimensions` explicitly and serializing `classicWinRules` when `winRules` is unset so `resolveComposedMode` passes cleanly). Untouched `5×3` classic single-spin drafts—and existing `5×3` base-only `v6` fixtures with an explicit `winRules.layout`—stay on their existing fast-enumeration evaluators (`v1`–`v6`).
   - Because Rust's `Resolved::has_topology()` returns `true` whenever `composed.layout.is_some()`—even when `layout == Layout::full(dimensions)`—Studio MUST omit `layout` when serializing `Evaluator 8` (`splitWinRulesLayout(winRules, dimensions)`) and when committing full-rectangular layouts in `WinRulesEditor` (`heights.every(h => h === rows) && inactive.length === 0`), preventing spurious `TopologyWinRules` capability flags in export and downstream stages while routing full-rectangular `5×3` Ways/Cluster/Pattern games cleanly to `Evaluator 8` instead of invalid `v4`.
2. **Single atomic, deterministic, undoable `resizeDraftDimensions` migration (Dec 18, 2026):**
   - Implement a pure `resizeDraftDimensions(draft, nextDimensions, nextLayout?)` transaction that updates the base draft and every overridden entry in `modeOverrides` in one history step (undoable/redoable cleanly) and validates the resulting draft via `decodeLinesDraft` + `resolveLinesMath(linesAuthoringJson(next))`:
     - **Strips, locks, constraints, and reel weights:** Trim or clone cyclic reel strips (cloning the last existing reel when expanding reel count) across base and every overridden cyclic mode; drop `lockedStops`, `reelConstraints`, and `reelWeights` for removed reels; clamp per-reel `maxVisible` to `nextReelHeight` (`layout.heights[reel] ?? nextDimensions.rows`) and preserve valid constraints.
     - **Game-wide `layout`:** Clamp `layout.heights` to `1..=nextDimensions.rows` (padding added reels with `nextDimensions.rows`), drop `inactive` cells outside `0..nextDimensions.reels` or `>= heights[reel]`, enforce at least one active cell per reel, and omit `layout` whenever the result is full rectangular.
     - **Paylines:** Remap each payline's `rows` to `nextDimensions.reels` (truncating or extending with the last row clamped to active rows on added reels, snapping inactive cells to the nearest active row on that reel) and deduplicate; if an active `line` rule would be left with zero valid enabled lines, seed clean starter paylines scaled to `nextDimensions` + `nextLayout`.
     - **Paytable, win rules, patterns, grid effects, and features:** Prune line awards and `paytable` rules with `count > nextDimensions.reels` (keeping up to `1024` awards); clamp every rule's `minimum` to `1..=limit` (`nextDimensions.reels` for `line`/`ways`, `activeCells` for `scatter`/`count`/`pattern`/`cluster`), prune out-of-range rule awards, and seed a fallback award at `clampedMinimum` (preserving the lowest prior award amount or `"5"`) if pruning leaves a non-line rule with zero awards; drop out-of-bounds/inactive pattern cells (pruning mismatched patterns and seeding a valid active pattern of size `clampedMinimum` if a `pattern` rule would be left empty); clamp/snap out-of-bounds `Selection::Position` grid-effect selectors (snapping to the first active cell rather than emitting an empty selector) and omit `gridEffects.refill` whenever `repeat === "none"` and no remaining `mystery`/`refill` consumer exists; clamp `freeSpins` / `holdSpin` trigger thresholds to `1..=activeCells`.
3. **Bounded layout-aware payline generation and per-reel `maxVisible` semantics (Dec 18, 2026):**
   - Never eagerly enumerate `rows ** reels` paths in Studio (`8 ** 8 = 16.7M` paths freezes the browser). Replace `allPaths` in [path-set.ts](../../apps/studio/src/studio-preview/path-set.ts) with on-demand, layout-aware preset builders (horizontals, V/inverted-V, zig-zags, diagonals scaled to `reels × rows` and snapped to active cells), lazy `unusedPath`, dynamic `pathCoverage` (`reels × rows`), and `Mirror ↕` (`rows - 1 - row` snapped to active cells), capped at `maxComposedLines = 1024`.
   - Validate, detect (`hasArrangementLimits(row, reelHeight)`), and mutate cyclic `maxVisible` arrangement limits against **per-reel visible height** (`layout.heights[reel] ?? dimensions.rows`) across Rust ([genome.rs](../../crates/emotiona-contract/src/optimization/genome.rs)) and every TypeScript caller ([reel-weighting.ts](../../apps/studio/src/studio-preview/reel-weighting.ts), [fit-settings.ts](../../apps/studio/src/studio-preview/fit-settings.ts), [fit-variants.ts](../../apps/studio/src/studio-preview/fit-variants.ts), [fit-view.tsx](../../apps/studio/src/studio-preview/fit-view.tsx), and [reel-frequency-controls.tsx](../../apps/studio/src/studio-preview/reel-frequency-controls.tsx)) so tall reels (`rows >= 4`) never drop active `maxVisible >= 3` limits and staggered grids like `[3, 4, 5, 4, 3]` check reel `0` over `3` visible stops rather than global `5`.
   - Block the legacy v1 lattice optimizer in [fit-settings.ts](../../apps/studio/src/studio-preview/fit-settings.ts) whenever `dimensions` is not `5×3`, directing authors to Genetic v2 (`lines-optimizer-v2`, which already supports up to 8 reels and 64 cells).
4. **Adaptive dense-grid UI and Win Rules buffer semantics for `1..=8 × 1..=8` on desktop and phone (Dec 18, 2026):**
   - Place the **Grid Dimensions** controls (one-click presets `3×3`, `5×3`, `5×4`, `6×4`, `6×5`, `7×7`, custom `Reels (1..8)` and `Rows (1..8)` steppers, live `{activeCells} / 64 cells` badge, per-reel row height pickers `1..=rows`, and interactive `PathBoard` active-cell mask) in **Game → Win Rules** ([win-rules-editor.tsx](../../apps/studio/src/studio-preview/win-rules-editor.tsx) + [topology-editor.tsx](../../apps/studio/src/studio-preview/topology-editor.tsx)), with a quick link from **Game → Overview** and a clear game-wide read-only notice when editing a child feature mode.
   - Keep **Grid Dimensions** presets/steppers as immediate single-step undoable commits via `resizeDraftDimensions` (surfacing any candidate-budget or `u64` overflow rejection inline without mutating the draft), and disable them with a clear inline prompt (`"Apply or cancel pending win rule changes before resizing."`) whenever `winRulesBuffer` holds uncommitted edits so a stale pre-resize buffer can never sit over a resized draft. Keep per-reel `LayoutFields` edits buffered inside `winRulesBuffer` and route `"Apply win rules"` through the same dimension/layout migration helper so layout changes atomically update paylines, patterns, `maxVisible`, `Position` selectors, and feature thresholds; reset `winRulesBuffer` on revision changes (Undo/Redo).
   - Drive every multi-column grid view (Overview preview, Reels window, Paytable columns, `PathBoard`, Feature grid, Playtest Cabinet, Round Player, Analyze `PaylineHeatmap`, and Analyze `EventInspector` `.analysis-event-grid`) via CSS custom properties (`--grid-reels`, `--grid-rows`, `--pt-reels`, `--pt-rows`) and compact dense-grid modes (`reels >= 6 || rows >= 5`) without fixed pixel heights that clip tall grids, preserving crisp rendering, zero horizontal page overflow, and `>= 44px` touch targets at `375px`–`430px` phone widths.
   - Read the Playtest shell header dimension tag (`{source.name} · {reels}×{rows}` plus staggered/active-cell hint when restricted) directly via a scoped `useStudioSelector` child inside [shell.tsx](../../apps/studio/src/studio-preview/shell.tsx), avoiding unnecessary re-renders and avoiding any edits to `production.ts` or `registry.ts`.
5. **Strict parallel-work boundaries (Dec 18, 2026):**
   - Do **not** touch starter catalog entries in `apps/studio/src/studio-preview/production.ts` (Showcase Starters #9, PR #355).
   - Do **not** touch `apps/studio/src/targets/` (Targets Volatility Presets #4).
   - Do **not** touch `apps/studio/src/analysis/sweep*` (Broader Parameter Sweeps #5); keep all exported helper signatures in `apps/studio/src/studio-preview/paytable-model.ts` backward-compatible (optional `reels = 5` default) for `analysis/sweep.ts` callers.
   - Do **not** touch `apps/studio/src/export/` or `crates/emotiona-export/` (Human-Readable PAR Sheet Export #7, PR #354; `crates/emotiona-export` already handles arbitrary `GridDimensions` and `export.css` already uses `--export-grid-cols`).
   - Do **not** touch Vitest, Vite, or Playwright config files (`vitest.config.*`, `vite.config.*`, `playwright.config.*`) (CI Reliability #1).
6. **Clean design, review routing, and merge on green (Dec 18, 2026):**
   - No unnecessary legacy compatibility shims while preserving zero regression on existing `5×3` classic workflows and tests.
   - Run slices in isolated worktree subagents under one coordinator thread; prefer Claude Opus (`claude-opus-5-5` via `antigravity`, `thought_level: "high"`) for reviews when quota is available, falling back to fresh-context Gemini 4 Neon (`gemini-4-neon`) if Antigravity Claude quota is exhausted, recording cross-provider review status per Upshot 3.4+; merge the plan and every slice on green.

## Slices

Slice 1 establishes the backend per-reel height fix, non-`5×3` API integration tests, and Studio's `LinesDraft` dimension model and atomic resize migration. Slices 2 and 3 branch in parallel from Slice 1 with **zero shared files** (Slice 2 covers Game authoring UI; Slice 3 covers Features, Grid Effects, Playtest, Round Player, Shell Header, and Analyze). Slice 4 joins both branches for full-stack Playwright E2E verification across variable grids, staggered layouts, and desktop/phone viewports.

### Slice 1: Backend per-reel optimizer fix, non-5×3 API tests, and Studio dimension model & resize migration

- **Status:** in progress
- **Merge:** on green

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/363 (d33032a2585425b5dd536a6fd5be80f989d8f51d) on Dec 18, 2026.

**Outcome** Rust `lines-optimizer-v2` validates and mutates cyclic `maxVisible` limits against per-reel visible heights, `emotiona-api` proves non-`5×3` and staggered-layout endpoints with dimension-agnostic diagnostics, and Studio's `LinesDraft` model layer cleanly represents, decodes, serializes (`Evaluator 8`), imports, and atomically resizes arbitrary `1..=8 × 1..=8` grids and staggered layouts across base and per-mode overrides without touching any parallel-work-restricted files.

The slice covers:

- **Rust optimizer per-reel height fix (`crates/emotiona-contract/src/optimization/genome.rs`):**
  - Derive per-reel visible heights `reel_heights: Vec<usize>` from the snapshot (`layout.heights` on `v8` composed or `v6` topology snapshots, falling back to `vec![dimensions.rows; dimensions.reels]`).
  - Pass `reel_heights` into `build_cyclic_strip_spaces`, `try_mutate_arrangement`, `validate_arrangement`, and `mutate_one_mode_gene` so `limit.max_visible <= reel_height` and `respects_limits_with_rows` evaluate each reel's actual sliding window length instead of global `dimensions.rows`.
  - Add unit tests covering staggered layouts (e.g., `[3, 4, 5, 4, 3]`) verifying reel 0 enforces `max_visible <= 3` and 3-stop sliding windows while reel 2 enforces `max_visible <= 5` and 5-stop windows.
- **Rust API diagnostics and non-`5×3` integration tests (`crates/emotiona-api/src/lines_scenario.rs` and API integration tests):**
  - Replace the hardcoded `"Send a Lines draft and five columns of three symbols."` deserialization error in `crates/emotiona-api/src/lines_scenario.rs` with a dimension-agnostic message.
  - Add Rust API integration tests covering `3×3`, `6×4`, `7×7`, and staggered `[3, 4, 5, 4, 3]` layouts across `/api/studio/lines-scenario` (including rectangular `reels × rows` columns with `null` in inactive cells), `/api/studio/seeded-round`, `/api/studio/playtest/natural`, and `/api/studio/lines-feasibility`.
- **Studio layout helpers (`apps/studio/src/round-contract/topology.ts`):**
  - Add `fullLayoutFor(dimensions)` and `isFullLayout(layout, dimensions)` helpers (preserving `fullLayout` for `5×3` callers).
- **Studio `LinesDraft` dimension model, `v8` cutover, and atomic resize (`apps/studio/src/studio-preview/lines-draft.ts`, `mode-overrides.ts`, optional `grid-dimensions.ts`):**
  - Add `dimensions?: GridDimensions` (default `{ reels: 5, rows: 3 }`) and helpers (`draftDimensions`, `draftLayout`, `reelHeightFor`, `maxComposedLines = 1024`) to `LinesDraft`.
  - Cut `linesAuthoringJson` over to `Evaluator 8` whenever `dimensions.reels !== 5 || dimensions.rows !== 3`, whenever `freeSpins` / `holdSpin` / `gridEffects` is active, or whenever `winRules` uses topology rule kinds (`ways`/`pattern`/`cluster`) with `layout` omitted—emitting `dimensions`, serializing `classicWinRules` when `winRules` is unset, and omitting `layout` in `v8` serialization whenever `isFullLayout(layout, dimensions)` holds (Decision 1).
  - Parameterize `decodeStrips` (`1..=8`), `decodeLinesList` (`rows.length === reels`, `row in 0..rows`, `rows.join(",")` uniqueness key, up to `1024`), `decodeAwardsList` (`1..=reels`, up to `1024`), `decodeLockedStops` (`reels * 4096`), `decodeDraftFreeSpins` / `decodeDraftHoldSpin` (`1..=activeCells <= 64`, `16384` steps, never clamping v8 thresholds to legacy `15`), and `readLayout` / `readWinRulesV8` / `readGridEffectsV8` calls by `dimensions`.
  - Implement pure, deterministic `resizeDraftDimensions(draft, nextDimensions, nextLayout?)` migrating base and every `modeOverrides` entry per Decision 2 (including clamping `rule.minimum`, seeding fallback non-line awards/patterns when shrinking prunes all entries, normalizing/omitting `gridEffects.refill` when no refill consumer remains, and validating via `decodeLinesDraft` + `resolveLinesMath`), and ensure `mode-overrides.ts` keeps game-wide `dimensions` and `layout` synchronized across section edits, detach, and revert.
- **Supporting Studio model modules (respecting Decision 5 boundaries):**
  - `apps/studio/src/studio-preview/paytable-model.ts`: allow up to `1024` awards/rules and `count <= reels` (up to `8`), preserving optional default `reels = 5` on exported functions so `apps/studio/src/analysis/sweep.ts` stays untouched and compiles cleanly.
  - `apps/studio/src/studio-preview/reel-weighting.ts`, `fit-variants.ts`, `fit-view.tsx`: derive per-reel `reelHeight = reelHeightFor(draft, reel)` replacing hardcoded `3` in `unrestrictedArrangement`, `hasArrangementLimits(row, reelHeight)`, `readRows`, `fitsAt`, and `Math.floor((length * maxVisible) / reelHeight)`, updating all callers in `fit-settings.ts` (`fitCountScope`), `fit-variants.ts` (`stripArrangementSpec`, `stripVariants`), and `fit-view.tsx` (active constraints summary) so tall reels (`rows >= 4`) preserve `maxVisible >= 3` limits and short staggered reels (`height <= 2`) are not falsely flagged.
  - `apps/studio/src/studio-preview/reel-viewing.ts`: detect reel-count changes (`nextLengths.length !== lengths.length`) and clamp `activeReel < strips.length`.
  - `apps/studio/src/studio-preview/lines-scenario-client.ts`: parameterize position/count/prefix bounds and `readWinCandidates(wire.candidates, dimensions)` by `dimensions` (defaulting to `defaultDimensions`).
  - `apps/studio/src/studio-preview/fit-settings.ts`: block the legacy v1 lattice optimizer when `dimensions` is not `5×3`, directing authors to Genetic v2 (`lines-optimizer-v2`).
  - `apps/studio/src/library/imports.ts` and `apps/studio/src/studio-preview/saved-history.tsx`: add `"dimensions"` to `knownKeys` in `previewDefinition` (so editor JSON with explicit default `{ reels: 5, rows: 3 }` imports cleanly); extend `readAuthoringDefinition` to accept single-mode cyclic base-only `evaluatorVersion === 8` authoring definitions preserving `dimensions` and `layout`; parameterize `previewTable` by `draftDimensions(draft).reels`; allow single-mode `evaluatorVersion === 8` sources without features/gridEffects in `adoptLibraryParts`, and enforce clear cross-dimension compatibility in `adoptLibraryParts` and `adoptRevisionParts` (allowing dimension-independent `presentation` and `targets` across any grid size while rejecting mismatched `dimensions`/incompatible `layout` for `strips`/`lines`/`pays`/`payouts`/`features` with an actionable message directing the user to resize or fork the full template/revision).
- Add comprehensive Vitest unit tests covering `lines-draft` (including `5×3` base-only Ways/Cluster/Pattern `v8` routing vs. legacy `v6`), `resizeDraftDimensions` (shrinking with `minimum`/award/pattern seeding and `gridEffects.refill` omission, expanding, candidate/overflow error rejection, staggered heights, multi-mode overrides, undo/redo round-trips, and full-rectangular `layout` omission), `paytable-model`, `reel-weighting` + `fit-variants` + `fit-view` per-reel `hasArrangementLimits`, `reel-viewing`, `lines-scenario-client`, `fit-settings`, and `library/imports` + `saved-history` adoption.

**Verify** `cargo test -p emotiona-contract optimization::genome`, `cargo test -p emotiona-api`, `corepack pnpm exec nx run studio:test -- lines-draft paytable-model reel-weighting fit-settings fit-variants imports`, and `corepack pnpm check` pass.

### Slice 2: Game authoring UI for Grid Dimensions, Per-Reel Layout, Overview, Reels, Paytable, Paylines & Painted Scenarios

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/363 (d33032a2585425b5dd536a6fd5be80f989d8f51d) on Dec 18, 2026.

**Outcome** Authors can pick preset (`3×3`, `5×3`, `5×4`, `6×4`, `6×5`, `7×7`) or custom (`1..8 × 1..8`) grid dimensions and per-reel heights / active-cell masks directly in Game → Win Rules, and every Game authoring tab (Overview, Reels, Paytable, Paylines, Win Rules, and Painted Scenarios) adapts smoothly with undo/redo, non-blocking layout-aware payline generation, and responsive phone layout—with zero file overlap with Slice 3.

**Changes for members** **Game → Win Rules** adds a **Grid Dimensions** panel with quick presets (`3×3`, `5×3`, `5×4`, `6×4`, `6×5`, `7×7`), custom Reels (`1–8`) and Rows (`1–8`) steppers, live active-cell count (`N / 64 cells`), per-reel row heights, and an interactive active-cell mask; **Overview**, **Reels**, **Paytable**, **Paylines**, and **Painted Scenarios** now render and edit any configured grid size and staggered shape cleanly on desktop and phone.

The slice covers:

- **Grid Dimensions & Per-Reel Layout UI (`apps/studio/src/studio-preview/win-rules-editor.tsx`, `topology-editor.tsx`):**
  - Add a **Grid Dimensions** section in Win Rules with preset chips (`3×3`, `5×3`, `5×4`, `6×4`, `6×5`, `7×7`), custom `Reels (1..8)` and `Rows (1..8)` steppers invoking `resizeDraftDimensions` as a single undoable edit (wrapped in `try/catch` to surface candidate-budget or `u64` overflow errors inline without mutating the draft), live `{activeCells} / 64 cells` badge, per-reel height pickers (`1..=rows`), and clickable active-cell mask board via `PathBoard`.
  - Enforce clean buffer synchronization with `winRulesBuffer` (Decision 4): disable Grid Dimensions presets/steppers with an inline prompt (`"Apply or cancel pending win rule changes before resizing."`) while `winRulesBuffer` has uncommitted edits, keep `LayoutFields` buffered inside `winRulesBuffer` and route `"Apply win rules"` through the shared layout migration helper so shrinking heights or masking cells atomically migrates paylines, patterns, `maxVisible`, `Position` selectors, and feature thresholds, and reset `winRulesBuffer` on revision changes (Undo/Redo).
  - Display a concise game-wide read-only notice on Grid Dimensions and Active Layout when viewing a child mode (`Free Spins` / `Hold & Spin`).
  - Allow `ways`, `pattern`, and `cluster` rules on non-`5×3` grids even without a custom `layout`, pass `dimensions` and collapsed-ways awareness into `CandidateBudget` (`topologyWork`), omit `layout` on commit when full rectangular (Decision 1), and hide/disable `"Restore classic line wins"` when `dimensions` is not `5×3`.
- **Overview & Symbol Inspector (`apps/studio/src/studio-preview/symbols-library.tsx`, `symbol-inspector.tsx`, `symbols.css`):**
  - Replace hardcoded `5×3`, `[0, 1, 2]`, `× 3`, and `"5 hits"` / `"Five matches"` with dynamic `{reels}×{rows}` badge (with quick link to Win Rules Grid Dimensions), active-cell-aware grid preview, dynamic max-match count (`dimensions.reels`), and CSS `--grid-reels` with dense row height scaling for `rows >= 5`.
- **Reels Editor (`apps/studio/src/studio-preview/reels-editor.tsx`, `reel-frequency-controls.tsx`, `reels.css`):**
  - Render dynamic visible windows matching `dimensions.rows` with clear inactive-cell markers for staggered `layout.heights[col]` / `inactive` cells, dynamic active-cell copy (never hardcoded `"15 cells"`), per-reel `"Maximum in N visible rows"` (`max={reelHeight}`), and CSS `--grid-reels` with responsive horizontal scroll / compact density on phone for `reels >= 6`.
- **Paytable (`apps/studio/src/studio-preview/paytable.tsx`, `paytable-inspector.tsx`, `paytable.css`):**
  - Render dynamic `1..dimensions.reels` match columns (`paySelection` regex `/^[1-8]$/u`, default active count `dimensions.reels`), compact `Curve` SVG labels (`{count}×`) so 6–8 columns never overlap, and clean horizontal scrolling on narrow viewports.
- **Paylines, `PathBoard`, and Painted Scenarios (`apps/studio/src/studio-preview/path-board.tsx`, `path-set.ts`, `paylines.tsx`, `lines-scenario.tsx`, `paths.css`):**
  - Parameterize `PathBoard` and `PathOverlay` with `dimensions` (`--grid-reels`, `--grid-rows`), unique cell keys (`reel * rows + row`), and responsive dynamic height + dense glyph scaling (removing fixed `184px`/`150px` board heights that clip 6–8 rows).
  - Replace eager `allPaths` (`rows ** reels`) in `path-set.ts` with lazy/greedy layout-aware path generation, scaled presets (horizontal, V/inverted-V, zig-zag, diagonals snapped to active cells), `unusedPath`, `pathCoverage` (`reels × rows`), and active-cell-aware `Mirror ↕` (`rows - 1 - row`), capped at `1024` lines (Decision 3).
  - Update `lines-scenario.tsx` to build a dynamic `sample` matrix matching `dimensions` + `layout` (`null` on inactive cells), auto-resize/reset the `painted` grid whenever `dimensions` or `layout` changes, derive `minLineOptions` (`1..=reels`), and send rectangular `reels × rows` columns with `null` inactive cells to `evaluateScenario(..., dimensions)`.
- Add Vitest component and unit tests for Grid Dimensions presets/steppers/per-reel heights, non-blocking `path-set` on `7×7` and `8×8`, dynamic Reels/Paytable/Paylines/Painted Scenarios rendering, and undo/redo integrity.

**Verify** `corepack pnpm exec nx run studio:test -- win-rules topology symbols reels paytable path-set paylines lines-scenario` and `corepack pnpm check` pass.

### Slice 3: Features, Grid Effects, Playtest Cabinet, Round Player, Shell Header, and Analyze Heatmap for variable grids

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/363 (d33032a2585425b5dd536a6fd5be80f989d8f51d) on Dec 18, 2026.

**Outcome** Features, Grid Effects, Interactive Playtest, Round Player, the Studio Playtest shell header, and Analyze's Payline Heatmap all adapt seamlessly to any `1..=8 × 1..=8` grid and staggered layout on both desktop and phone—executed in parallel with Slice 2 with zero shared files.

**Changes for members** **Features**, **Grid Effects**, **Interactive Playtest**, **Round Player**, the Playtest header badge, and **Analyze → Symbols & Lines** payline heatmaps now accurately reflect and animate custom grid dimensions (`3×3` through `8×8`) and staggered per-reel layouts, with compact dense-grid styling on phones.

The slice covers:

- **Features & Grid Effects editors (`apps/studio/src/studio-preview/feature-editor.tsx`, `feature-test.tsx`, `grid-effects-editor.tsx`, `features.css`):**
  - Remove hardcoded `15` scatter/feature threshold caps and hardcoded `5` reel / `3` row coordinate bounds, using `activeCells` (up to `64`), `dimensions.reels`, and `dimensions.rows`.
  - Update `enableGridEffects` and sample grid evaluation (`sampleGrid` / `evaluateSampleGrid`) to construct and evaluate dynamic `dimensions` + `layout` grids (using `fullLayoutFor(dimensions)` and center active cell instead of hardcoded `[2, 1]`), update `aria-label` text for variable coordinates, and scale `.studio-feature-grid` via `--grid-reels` with compact tile heights on dense grids.
- **Playtest shell header (`apps/studio/src/studio-preview/shell.tsx`):**
  - Replace the hardcoded `{source.name} · 5×3` header text with a scoped `useStudioSelector` child displaying `{source.name} · {reels}×{rows}` (plus a concise staggered/active-cell indicator when `layout` restricts cells), keeping `production.ts` and `registry.ts` untouched (Decisions 4 & 5).
- **Interactive Playtest cabinet (`apps/studio/src/playtest/playtest-view.tsx`, `playtest/cabinet.tsx`, `playtest/choreography.ts`, `playtest/playtest.css`):**
  - Thread game-wide `layout` (`draftValue.winRules?.layout`) from `playtest/playtest-view.tsx` into `<LiveMathCabinet>` so `cabinet.tsx` distinguishes inactive layout cells (`!isActive(layout, [reel, row])`) from active empty/removed cascade or Hold & Spin cells (which both serialize as `null` in event columns).
  - Parameterize cabinet columns/rows, SVG overlay `viewBox="0 0 ${reels * 100} ${rows * 100}"`, near-miss reel iteration loops, and accessible labels by `dimensions`.
  - Visually distinguish inactive layout cells (blank/masked slot) from active empty/removed cells, and drive layout via CSS `--pt-reels` / `--pt-rows` with dense mode (`data-dense` when `reels >= 6 || rows >= 5`) so `7×7` and `8×8` cabinets render cleanly without glyph/label/badge clipping on desktop and `375px`–`430px` phones.
- **Round Player (`apps/studio/src/round-player/source.ts`, `round-player/player.tsx`, `round-player/player.css`):**
  - Extend `RoundPlayback` in `round-player/source.ts` with optional `layout?: Layout` (populated by `feature-test.tsx` from the draft's game-wide `layout` when creating `RoundPlayback`), so `round-player/player.tsx` renders inactive layout cells as masked slots distinct from active removed/empty cells (`—`).
  - Polish dense `6..8`-column round replay grids on phone widths (compact cell sizing or contained horizontal scroll with zero page overflow).
- **Analyze Payline Heatmap & Recorded Grid (`apps/studio/src/analysis/breakdown-view.tsx`, `analysis/analysis.css`):**
  - Remove the `fromDraft.length !== 5` filter in `matchLineRows` (matching `fromDraft.length === dimensions.reels` and scaling fallback line rows only when applicable), parameterize `PaylineHeatmap` by `dimensions` (`reels × rows`, dynamic SVG `viewBox`, dynamic cell index/aria-label/caption), and drive styling via CSS `--grid-reels` / `--grid-rows` with dynamic height.
  - Update `EventInspector`'s `.analysis-event-grid` recorded-grid table to visually distinguish inactive layout slots (using `draft?.winRules?.layout`) and add contained horizontal scroll / compact cell styling in `analysis/analysis.css` so 6–8 column grids stay overflow-free on phones.
- Add Vitest component and unit tests covering `feature-editor` (`>15` threshold on `7×7`), `grid-effects-editor` (dynamic coordinates and sample grid), `shell` header grid tag, `playtest/cabinet` (`3×3`, `6×4`, `7×7`, staggered layout inactive vs. empty cell distinction), `round-player` (layout mask threading via `RoundPlayback`), and `analysis/breakdown-view` (heatmap + `.analysis-event-grid` rendering).

**Verify** `corepack pnpm exec nx run studio:test -- feature-editor grid-effects shell cabinet player breakdown-view` and `corepack pnpm check` pass.

### Slice 4: End-to-end Playwright verification across variable grids, staggered layouts, and viewports

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2, Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/363 (d33032a2585425b5dd536a6fd5be80f989d8f51d) on Dec 18, 2026.

**Outcome** Real browser Playwright tests against the live Studio + Rust API stack verify end-to-end authoring, undo/redo, save/reopen, Features → Test `RoundPlayer`, optimization (`lines-optimizer-v2`), Preview generation, Interactive Playtest (desktop and `390×844` phone), Analyze heatmaps + `EventInspector` recorded grids, and Export readiness across `3×3`, `6×4`, `7×7`, and staggered `[3, 4, 5, 4, 3]` grids.

The slice covers:

- Add `apps/studio/e2e/studio-grid-dimensions.spec.ts` exercising live Studio + Rust API workflows:
  - **Game authoring & resizing:** Change grid dimensions via presets (`3×3`, `6×4`, `7×7`) and custom steppers, configure a staggered `[3, 4, 5, 4, 3]` layout with an inactive cell mask, verify **Overview**, **Reels** (per-reel visible heights and `maxVisible` limits), **Paytable** (`1..reels` columns), **Paylines** (layout-aware generation without browser stalls), **Painted Scenarios** (real `/api/studio/lines-scenario` evaluation with `null` inactive cells), **Features** (thresholds `> 15` on `7×7`), and **Features → Test** (`RoundPlayer` stepping through a forced test round with distinct inactive vs. active cells), plus single-step **Undo/Redo** and **Save & Reopen** round-trip persistence.
  - **Optimize & Generate:** Verify legacy v1 lattice fitting is cleanly blocked on non-`5×3` while Genetic v2 (`lines-optimizer-v2`) loads and runs cleanly, and execute a real `Preview` generation run on non-`5×3` and staggered grids.
  - **Playtest, Analyze & Export readiness:** Spin in Interactive Playtest on desktop and `390×844` phone viewports asserting zero horizontal page overflow, `>= 44px` touch targets, dynamic shell header tag, and crisp rendering on `7×7` and staggered grids; inspect the dynamic `PaylineHeatmap` and `EventInspector` (`.analysis-event-grid`) in **Analyze** on desktop and `390×844` phone; confirm **Export** readiness reports eligible verification (without modifying `apps/studio/src/export/` or `crates/emotiona-export/`).
- Fix any genuine runtime or UI defect uncovered during end-to-end browser verification strictly within the allowed non-restricted files (Decision 5).

**Verify** `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-grid-dimensions.spec.ts` and `corepack pnpm check` pass.

## Considered and set aside

- **Per-mode grid dimensions or per-mode `Layout`:** Set aside because `Evaluator 8` explicitly keeps `dimensions` and `Layout` game-wide so `carryTriggerHolds`, payline coordinates, and active-cell masks never diverge between Base, Free Spins, and Hold & Spin. Showing a read-only game-wide indicator in child modes keeps the mental model clear.
- **Adding new non-`5×3` built-in starters to `production.ts` in this plan:** Set aside to maintain a clean parallel-work boundary with Showcase Starters (#9, PR #355) and avoid Welcome screen zero-scroll regressions. Authors can launch any existing starter and resize to `3×3`, `5×4`, `6×4`, `6×5`, `7×7`, or `8×8` in one click from Win Rules.
- **Supporting legacy v1 lattice optimization on non-`5×3` grids:** Set aside because the v1 lattice fitter is `5×3`-classic-only while Genetic v2 (`lines-optimizer-v2`) already supports up to 8 reels, 64 cells, Ways/Clusters/Topology, and per-mode overrides.
- **Eagerly precomputing all `rows ** reels` paylines:** Set aside because `6 ** 6 = 46,656` and `8 ** 8 = 16,777,216` would hang the browser tab; on-demand layout-aware generation capped at `1024` lines is instantaneous at every grid size.

## Risks

- **`docs/plans.md` merge conflict with open PR #354:** Both this plan and open PR #354 (Human-Readable PAR Sheet Export #7) append a row to [docs/plans.md](../plans.md). Mitigated by keeping the change to a single bottom-of-table row so any rebase conflict is a trivial one-line resolution.
- **Spurious `TopologyWinRules` capability flags on rectangular non-`5×3` games:** Because Rust's `Resolved::has_topology()` treats any `Some(layout)` as topology-enabled, serializing a full-rectangular `layout` would misclassify ordinary `6×4` or `7×7` grids. Mitigated in Slice 1 & Slice 2 by omitting `layout` whenever `isFullLayout(layout, dimensions)` is true and asserting this in unit tests.
- **Browser freezes or clipped layouts on dense `7×7` / `8×8` grids:** Mitigated in Slice 2 by replacing `allPaths` enumeration with O(lines × reels) on-demand generation and replacing fixed `PathBoard` heights with CSS grid variables, in Slice 3 by adding `data-dense` Playtest/RoundPlayer/Heatmap scaling, and in Slice 4 by asserting responsiveness, zero horizontal overflow, and `>= 44px` controls at `390×844` phone width in Playwright.
- **Silent breakage of `analysis/sweep.ts` or legacy `5×3` classic flows:** Mitigated in Slice 1 by keeping optional default `reels = 5` on `paytable-model.ts` exports, preserving `v1`–`v7` authoring emission for untouched `5×3` classics, and running the full `corepack pnpm check` suite on every slice.
