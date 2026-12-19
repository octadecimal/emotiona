# Playtest & /verify cascade drop animations

**Status:** proposed

Proposed on Dec 18, 2026 from design review and approved motion study `cascade-motion@1`. No slices are authorized yet.

[Planning index](../plans.md) · [Studio Interactive Playtest](studio-playtest.md) · [Unified Global Sound & Studio Preferences](studio-preferences.md) · [Buy Bonus & Ante Bet (Alternate Wager Modes)](buy-bonus-ante-bet.md) · [TypeScript consumer SDK and offline drop-to-verify player](consumer-sdk-verify-player.md) · [Custom Symbol Artwork Upload & Visual Theme Kit](custom-symbol-artwork-theme-kit.md) · [Flexible grid dimensions UI](flexible-grid-dimensions.md)

**Goal** Give Emotiona Studio Playtest and the standalone offline `/verify` player real-game cascade drop physics (highlight → burst/clear → staggered gravity drop & top-edge/below-barrier refill), cohesive clipped full-column initial and free-spin drops, bespoke non-cascade grid-effect animations (`mystery`, `expand`, `collect`, `lock`/`carry-lock`/`hold`, `remove`, `refill`, `respin`), and subtle ascending-pitch Web Audio cascade cues—reconstructed 100% deterministically on the frontend from existing playback traces with zero Rust, contract, or `.tar` archive format changes.

## Why

1. **Cascades and initial drops currently feel synthetic rather than physical:**
   - [playtest.css](../../apps/studio/src/playtest/playtest.css) animates initial and free-spin reveals with a 16px nudge (`@keyframes ptReelDrop { 0% { transform: translateY(-16px); } }`) and animates every `grid-transformed` cell with a generic scale pop (`ptPopIn`), while stamping a noisy `DROP` pill tag ([cabinet.tsx](../../apps/studio/src/playtest/cabinet.tsx)) onto every changed cell.
   - Falling tiles have no vertical column clipping, no exact `fromRow -> toRow` gravity travel distance, no clear/burst beat before gravity engages, and no layering distinction between sticky/locked/inactive barriers and tiles refilling below them.
2. **Base-game wins before the first cascade are currently skipped in Studio Playtest:**
   - In [playtest-view.tsx](../../apps/studio/src/playtest/playtest-view.tsx), Phase 1 drops `choreography.baseGrid` with empty `winCells` (290ms) and immediately jumps into `choreography.steps`. When a base spin wins and triggers a cascade, the player never sees which base-grid cells won or cleared before the post-cascade grid appears.
3. **Non-cascade grid effects lack distinct visual grammar and cascade chains lack audio momentum:**
   - `mystery`, `expand`, `collect`, `lock`, `carry-lock`, `hold`, `remove`, `refill`, and `respin` all reuse the same generic changed-cell state instead of communicating what happened on the grid.
   - [sound-engine.ts](../../apps/studio/src/preferences/sound-engine.ts) and [audio.ts](../../apps/studio/src/playtest/audio.ts) play a flat `playFeatureStepChime` on every step instead of clear/landing ticks and ascending-pitch chain chimes that escalate across multi-hit tumbles.
4. **The standalone offline `/verify` player renders static grids only:**
   - [grid-cabinet.tsx](../../apps/studio/src/verifier/grid-cabinet.tsx) renders a flat row-major grid matrix (`.verifier-grid-matrix`) with no column tracks or drop animation, [offline-playtest.tsx](../../apps/studio/src/verifier/offline-playtest.tsx) jumps straight to the settled frame on single spins with no speed control or Space-snap, and [round-replay.tsx](../../apps/studio/src/verifier/round-replay.tsx) steps through frames statically without showing gravity drops or grid-effect motion during forward playback.
5. **Exact drop trajectories are already deterministically implied by existing traces:**
   - Both Evaluator 7 ([grid_effects.rs](../../crates/emotiona-contract/src/grid_effects.rs)) and Evaluator 8 ([engine.rs](../../crates/emotiona-contract/src/composed/engine.rs)) execute the exact same 10-line bottom-up per-column barrier compaction (`drop_symbols`). Reconstructing per-cell `fromRow -> toRow` offsets and refill entry distances on the frontend requires zero Rust, contract, or `.tar` archive schema changes.

## Decisions

1. **Full Playtest + Grid Effects + `/verify` Scope (user, Dec 18, 2026):** Upgrade cascade steps with real gravity drops, upgrade initial and free-spin reveal drops from the 16px nudge to clipped full-column drops, add bespoke animations for non-cascade grid effects (`mystery`, `expand`, `collect`, `lock`/`carry-lock`/`hold`, `remove`, `refill`, `respin`), and bring shared animated playback to `/verify` (`OfflinePlaytest` single spins with `1× / 2× / Instant` + Space snap while keeping `Auto 100 spins` instant; plus forward playback in `RoundReplay`).
2. **Classic 3-Beat Cascade Rhythm with Chain Acceleration (user, Dec 18, 2026):** At `1×`, each cascade plays three sequential beats: (1) highlight winning cells + paylines (~320ms, fixing the Studio Playtest bug where base-grid wins before cascade 1 are skipped), (2) burst/clear winning non-barrier cells (~180ms) while survivors and barriers stay steady, and (3) staggered gravity drop & top-edge/below-barrier refill with subtle landing settle (~280ms base, scaled slightly by drop distance). Chains 3+ tighten ~15–20% per step (`0.84^(chain - 2)`) down to a `0.56×` floor; `2×` halves timings; `Turbo` (Studio Playtest) / `Instant` (`/verify`), Space-snap, `Skip feature`, and reduced motion snap cleanly to settled.
3. **Clean Real-Game Visuals + Ascending Cascade Audio (user, Dec 18, 2026):** Remove the noisy `DROP` pill tag on cascading cells (keep `STICKY`, `HELD`, and coin-value badges, plus a subtle brief landing glint on newly refilled tiles), layer sticky/locked/inactive barriers above falling tiles (`z-index`) so sub-barrier refills emerge cleanly from behind their barrier, and add subtle Web Audio clear/land ticks + ascending-pitch cascade chain chimes and effect cues routed through Studio Preferences ([sound-engine.ts](../../apps/studio/src/preferences/sound-engine.ts) and [audio.ts](../../apps/studio/src/playtest/audio.ts)).
4. **Approved Visual & Motion Study `cascade-motion@1` (user, Dec 18, 2026):** The interactive study (`cascade-motion@1`, verified at 728px and 390px with 0 console errors) is the visual and motion specification for both cabinet surfaces, committed verbatim at [mockups/playtest-cascade-animations/2.html](mockups/playtest-cascade-animations/2.html) (Slice 2) and [mockups/playtest-cascade-animations/3.html](mockups/playtest-cascade-animations/3.html) (Slice 3).

## Architecture and shared contracts

- **Zero-Studio-Dependency Shared Motion Core (`apps/studio/src/grid-motion/`):**
  - **Strict `/verify` isolation boundary:** `apps/studio/src/grid-motion/` MUST import ZERO private Studio modules (`playtest/`, `preferences/`, `studio-preview/`, `round-contract/`, etc.) and ZERO Studio-only runtime packages (`@tanstack/react-router`, `@hookstate/core`, `react-joyride`, `ajv`), and emit zero dynamic imports. This guarantees both `apps/studio/src/playtest/*` and public `apps/studio/src/verifier/*` share one engine while passing `apps/studio/eslint.config.mjs` `no-restricted-imports` and [verify-build.test.ts](../../apps/studio/src/verifier/verify-build.test.ts) `.vite/manifest.json` closure checks.
  - **Core types (`apps/studio/src/grid-motion/types.ts`):**
    - `MotionGrid = readonly (readonly (string | null)[])[]`, `CellKey = string` (`"${col},${row}"`), `MotionSpeed = 1 | 2 | 0`.
    - `CellMotionKind = "stay" | "barrier" | "fall" | "refill" | "clear" | "mystery" | "expand" | "collect" | "lock"`.
    - `CellMotion`: `{ readonly kind: CellMotionKind; readonly dropRows: number; readonly startOpacity: number; readonly durationMs: number; readonly delayMs: number; readonly glint?: boolean }`.
    - `GridMotionPlan`: `{ readonly operation: string; readonly cells: ReadonlyMap<CellKey, CellMotion>; readonly clearedKeys: ReadonlySet<CellKey>; readonly fellColumnCount: number; readonly exactMatch: boolean }` (`exactMatch: false` signals that the safe fallback path was taken).
    - `CascadeTiming`: `{ readonly chainIndex: number; readonly factor: number; readonly highlightMs: number; readonly clearMs: number; readonly dropBaseMs: number; readonly dropWaitMs: number; readonly staggerMs: number }`.
  - **Exact Rust `drop_symbols` Reconstruction & Safe Fallback (`apps/studio/src/grid-motion/reconstruct.ts`):**
    - `reconstructCascadeMotion({ before, after, clearedKeys, barrierKeys, inactiveKeys, dense, speed, chainIndex })`:
      1. Computes combined column barriers `barriers = barrierKeys ∪ inactiveKeys` (where `barrierKeys` comes from `heldCells` / `held` and `inactiveKeys` comes from staggered/masked `layout` active cells).
      2. Mirrors Rust `drop_symbols` ([engine.rs:304-316](../../crates/emotiona-contract/src/composed/engine.rs#L304-L316) and [grid_effects.rs:617-630](../../crates/emotiona-contract/src/grid_effects.rs#L617-L630)) per column: removes `clearedKeys \ barriers` from `before` (preserving any pre-existing `null` cells from prior `remove`/`collect` steps), compacts surviving non-null entries `{ sym, origRow }` bottom-up resetting `bottom = row` at every barrier, and verifies that every surviving slot matches `after[col][row]` and every barrier slot satisfies `before[col][row] === after[col][row]`.
      3. For each unblocked segment `[segStart, segEnd)` between barriers:
         - Survivors get `kind: dropRows > 0 ? "fall" : "stay"` with `dropRows = row - origRow`, `startOpacity: 1`.
         - Refilled slots above compacted survivors get `kind: "refill"`, `glint: true`: top segment (`segStart === 0`) uses `dropRows = emptyCount` and `startOpacity = 1` (coherent stack entering from above the clipped track edge); sub-barrier segments (`barrierAbove = segStart - 1`) use `dropRows = Math.max(1, row - barrierAbove)` and `startOpacity = 0.25` (emerging cleanly from behind the barrier cell).
      4. **Safe verification fallback:** If `clearedKeys` is empty or survivor symbols fail exact verification against `after` (for example on non-standard traces or unusual edits), attempt bottom-up per-segment subsequence matching between unblocked `before` and `after` to recover exact survivor shifts; if any cell still fails verification, emit `exactMatch: false` with changed cells as `refill` (`dropRows: 1`, `glint: true`) and unchanged cells as `stay` (`dropRows: 0`)—never throwing or corrupting the grid.
    - `reconstructInitialDropMotion({ reels, rows, barrierKeys, inactiveKeys, dense, speed })`: assigns unblocked cells `kind: "fall"`, `dropRows: rows`, `startOpacity: 1`, column-staggered by `staggerMs`, while carried feature barriers (`barrierKeys`) stay locked in place (`kind: "barrier"`, `dropRows: 0`)—critical for Hold & Spin / Free Spins sticky wilds that persist across sub-spins!
    - `reconstructGridEffectMotion({ operation, before, after, changedKeys, barrierKeys, inactiveKeys, lockedDiffKeys, dense, speed })`: covers every Rust `GridTransformed.operation`:
      - `"mystery"`: column-staggered `kind: "mystery"` (3D Y-axis flip, ~320ms) on `changedKeys`.
      - `"expand"`: row-staggered `kind: "expand"` (vertical sweep, ~280ms, `row * 55ms` delay scaled by speed) on `changedKeys`.
      - `"collect"`: coin-pulse `kind: "collect"` (~300ms, column-staggered) on collected cells (`changedKeys` where `before` held a symbol and `after` cleared to `null`, or non-empty `changedKeys`), allowing players to run a pulse beat on `before` before settling to `after`.
      - `"lock"` / `"carry-lock"` / `"hold"`: crisp lock-in `kind: "lock"` (~240ms) on `lockedDiffKeys` (or `changedKeys` / newly added `barrierKeys`, since atomic `lock` keeps `before === after` and empty `positions`).
      - `"remove"`: burst-clear `kind: "clear"` (~180ms) on removed cells (`changedKeys` where `before !== null && after === null`) so removed symbols pop out before settling to `after`.
      - `"refill"`: gravity refill `kind: "refill"` (`glint: true`) on newly filled cells (`before === null && after !== null`, or `changedKeys`), computing exact `dropRows` from the top edge (`row + 1`) or nearest barrier above (`row - barrierAbove`).
      - `"respin"`: column drop `kind: "refill"` (`glint: false`) on unblocked cells (with `dropRows` from segment top or barrier above) while held/locked barriers remain `kind: "barrier"` on top.
      - Unknown / `"forced-grid"`: safe subtle `kind: "refill"` (`dropRows: 1`, `glint: false`) on `changedKeys` only.
  - **Timing & Chain Acceleration (`apps/studio/src/grid-motion/timing.ts`):**
    - `cascadeChainFactor(chainIndex: number): number`: returns `1.0` for `chainIndex <= 2`, else `Math.max(0.56, Math.pow(0.84, chainIndex - 2))` (Decision 2).
    - `computeCascadeTiming(chainIndex, reels, dense, speed)`: at `speed === 0`, returns all zeros; at `1×`, `highlightMs = round(320 * factor)`, `clearMs = round(185 * factor)`, `dropBaseMs = round(230 * factor)`, `staggerMs = round((dense ? 22 : 32) * factor)`, `dropWaitMs = round((330 + reels * 18) * factor)`; at `2×`, divides durations and staggers by `2`.
    - `cellDropDurationMs(dropRows, chainIndex, speed)`: `scaledMs(230 + Math.min(Math.max(1, dropRows), 5) * 24, chainIndex, speed)` matching `cascade-motion@1`.
    - `initialDropDurationMs(rows, speed)` and `initialDropWaitMs(reels, rows, dense, speed)`: `scaledMs(240 + rows * 18, 1, speed)` per cell and `scaledMs(290 + reels * 24, 1, speed)` stage wait.
  - **Shared Keyframes & Cell-Container CSS (`apps/studio/src/grid-motion/grid-motion.css`):**
    - Defines shared keyframes (`gmCascadeClear`, `gmBurstRing`, `gmGravityDrop`, `gmLandGlint`, `gmMysteryFlip`, `gmExpandSweep`, `gmCoinPulse`, `gmLockSnap`) and utility classes (`.gm-anim-clear`, `.gm-anim-drop`, `.gm-anim-refill-glint`, `.gm-anim-mystery`, `.gm-anim-expand`, `.gm-anim-collect`, `.gm-anim-lock`) driven purely by CSS custom properties (`--gm-gap`, `--gm-drop-rows`, `--gm-drop-start-opacity`, `--gm-anim-dur`, `--gm-anim-delay`, `--gm-glint-color`, `--gm-burst-color`, `--gm-expand-color`, `--gm-collect-color`, `--gm-lock-color`).
    - Exact zero-measurement travel distance: `transform: translateY(calc(-1 * var(--gm-drop-rows, 1) * (100% + var(--gm-gap, 6px))))` with subtle `3.5px` settle bounce at `82%` (matching `cascade-motion@1`).
    - **Artwork-agnostic animation targeting:** Every animation class targets the cell container (`.pt-cell` / `.verifier-grid-cell`) and never assumes `<svg>` children inside `SymbolGlyph`, ensuring 100% compatibility with uploaded PNG/WebP/SVG `<img>` artwork in [Custom Symbol Artwork Upload & Visual Theme Kit](custom-symbol-artwork-theme-kit.md).
    - **Barrier z-index layering:** Unblocked tiles sit at `z-index: 1`, winning tiles at `z-index: 2`, clearing/coin tiles at `z-index: 3`, and sticky/feature-held/spin-held/inactive barriers at `z-index: 4` so falling tiles drop visually behind locked barriers.
    - **Reduced motion guard:** Both `@media (prefers-reduced-motion: reduce)` and `:root[data-reduced-motion="true"]` suppress `.gm-anim-*` animations cleanly.
- **Studio Preferences Web Audio Extension (Slice 2 — `apps/studio/src/preferences/sound-engine.ts` + `apps/studio/src/playtest/audio.ts`):**
  - Add optional `readonly endFrequency?: number | undefined` on `SoundCueNote` in `sound-engine.ts` (when finite and `> 0`, schedules `oscillator.frequency.exponentialRampToValueAtTime(endFrequency, start + duration)`), keeping all existing cues 100% unchanged.
  - Add Playtest motion cue helpers under the `"playtest"` category (honoring Master Sound, Master Volume `volume ** 1.6`, Playtest category switch, and zero-oscillator short-circuiting):
    - `playPlaytestCascadeWinCue(chainIndex)`: ascending whole-tone ladder (`440 * 2^(min(chainIndex, 7) * 2 / 12)` triangle dyad).
    - `playPlaytestCascadeClearCue(chainIndex)`: ascending sine chirp (`520 + min(chainIndex, 6) * 55` sweeping `× 1.45`).
    - `playPlaytestLandTicksCue(columnCount, staggerMs)`: subtle column-staggered triangle landing ticks (`145 + col * 14` → `82` Hz, capped at 6 ticks).
    - `playPlaytestGridEffectCue(kind)`: distinct subtle cues for `mystery`, `expand`, `collect`, `lock`/`carry-lock`/`hold`, `remove`, `refill`, and `respin`.
  - Keep `/verify` silent (visual motion only, zero imports from `apps/studio/src/preferences/`) so public `/verify` stays strictly isolated from Studio `localStorage` preferences.
- **Outer Column vs. Inner Track DOM Contract (Slices 2 & 3):**
  - **Studio Playtest (`cabinet.tsx` / `playtest.css`):** Because `.pt-reel-col.is-near-miss::after` paints an outer anticipation halo at `inset: -3px`, `.pt-reel-col` stays unclipped (`position: relative; min-width: 0`) and wraps a new `.pt-reel-track` inner grid (`display: grid; grid-template-rows: repeat(var(--pt-rows, 3), minmax(0, 1fr)); gap: var(--pt-gap); overflow: hidden; border-radius: 8px`) with `--pt-gap: 6px` (normal), `4px` (`data-dense="true"`), and `2px` (`data-dense="true"` on `<= 520px` phones), synced cleanly to `--gm-gap: var(--pt-gap)`.
  - **Offline `/verify` (`grid-cabinet.tsx` / `verifier.css`):** Refactor `.verifier-grid-matrix` from flat row-major cells to column wrappers (`.verifier-grid-col` → `.verifier-grid-track` with `overflow: hidden` and `--gm-gap: 6px` / `4px` compact) while preserving every existing `data-pos="${reel},${row}"`, `data-active`, `title`, badge, and responsive style so all existing selectors remain valid.

## Slices

Slice 1 delivers the standalone, zero-overlap shared motion engine and CSS keyframes (`apps/studio/src/grid-motion/`) and can start immediately with no prerequisites. Once Slice 1 and their respective in-flight prerequisites merge, Slice 2 (Studio Playtest + Preferences audio cues) and Slice 3 (`/verify` `GridCabinet`, `OfflinePlaytest`, and `RoundReplay`) branch and execute in parallel across completely disjoint files.

### Slice 1: Shared Grid Motion Engine, Gravity Reconstruction & Keyframe Stylesheet

- **Status:** proposed

**Outcome** A pure, zero-Studio-dependency `apps/studio/src/grid-motion/` module implements exact Rust-parity `drop_symbols` cascade reconstruction (with safe fallback), non-cascade grid-effect motion planners, chain-accelerating 3-beat timing math, and shared CSS keyframes, fully verified by Vitest node unit tests.

The slice covers:

- Create `apps/studio/src/grid-motion/types.ts` defining `MotionGrid`, `CellKey`, `MotionSpeed`, `CellMotionKind`, `CellMotion`, `GridMotionPlan`, `CascadeTiming`, and helper `cellStyleVars(motion)` producing typed CSS custom-property maps (`--gm-drop-rows`, `--gm-drop-start-opacity`, `--gm-anim-dur`, `--gm-anim-delay`) and class lists (`cellMotionClasses(motion)`).
- Create `apps/studio/src/grid-motion/timing.ts` implementing `cascadeChainFactor`, `scaledMotionMs`, `computeCascadeTiming`, `cellDropDurationMs`, `initialDropDurationMs`, `initialDropWaitMs`, and `effectStepWaitMs` (Decision 2).
- Create `apps/studio/src/grid-motion/reconstruct.ts` implementing:
  - `reconstructCascadeMotion` matching Rust `drop_symbols` bottom-up barrier compaction (`held` / `heldCells` + inactive `layout` cells) across `1..=8 × 1..=8` rectangular and staggered layouts, computing exact survivor `fromRow -> toRow` travel, top-segment coherent-stack refill offsets (`dropRows = emptyCount`, `startOpacity = 1`), sub-barrier refill offsets (`dropRows = row - barrierAbove`, `startOpacity = 0.25`), pre-existing `null` cells from prior `remove`/`collect` steps, exact survivor verification against `after`, and bottom-up subsequence + safe changed-cell fallback (`exactMatch: false`).
  - `reconstructInitialDropMotion` assigning full-column drops (`dropRows = rows`) to unblocked cells while pinning carried sticky/locked barriers (`kind: "barrier"`).
  - `reconstructGridEffectMotion` covering `mystery`, `expand`, `collect`, `lock`, `carry-lock`, `hold`, `remove`, `refill`, `respin`, and safe fallback for `forced-grid`/unknown operations (Decision 1).
- Create `apps/studio/src/grid-motion/grid-motion.css` containing the shared `@keyframes` (`gmCascadeClear`, `gmBurstRing`, `gmGravityDrop`, `gmLandGlint`, `gmMysteryFlip`, `gmExpandSweep`, `gmCoinPulse`, `gmLockSnap`), `.gm-anim-*` cell classes targeting cell containers only (artwork-agnostic), barrier `z-index` layering hooks, and `@media (prefers-reduced-motion: reduce)` + `:root[data-reduced-motion="true"]` suppression (Decisions 3, 4).
- Create `apps/studio/src/grid-motion/index.ts` exporting the public API (importing zero private Studio directories or Studio-only packages).
- Add comprehensive pure-node Vitest suites (`apps/studio/src/grid-motion/reconstruct.test.ts` and `apps/studio/src/grid-motion/timing.test.ts` — pure TS with zero DOM/Web Audio globals, running directly in the `node` Vitest project with zero edits to `apps/studio/vitest.config.ts`) testing:
  - Standard 5×3, dense 6×5/7×7/8×8, and staggered/masked inactive-cell grids.
  - Sticky/locked barriers at top, middle, bottom, and consecutive rows (including sub-barrier refill `dropRows = row - barrierAbove` & `startOpacity = 0.25` vs. top-segment `emptyCount` & `startOpacity = 1`).
  - Multi-hit cascades with pre-existing `null` slots from prior `remove`/`collect`.
  - Mismatched or missing `clearedKeys` exercising subsequence recovery and the guaranteed-safe fallback (`exactMatch: false`).
  - Every non-cascade operation (`mystery`, `expand`, `collect`, `lock`, `carry-lock`, `hold`, `remove`, `refill`, `respin`, `forced-grid`) and `reconstructInitialDropMotion` with carried barriers.
  - Chain acceleration factor (`1.0` for chains 1–2, decaying by `0.84` to `0.56` floor), `2×` halving, and `0` (instant) zeroing.

**Verify** `corepack pnpm exec nx run studio:test -- src/grid-motion`, `corepack pnpm exec nx run studio:lint`, `corepack pnpm exec nx run studio:typecheck`, and `corepack pnpm check` pass.

### Slice 2: Studio Playtest 3-Beat Cascades, Column Drops, Grid Effects & Ascending Cascade Audio

- **Status:** proposed
- **Depends on:** Slice 1, studio-preferences/3, studio-preferences/4, buy-bonus-ante-bet/6

Mockup: [Cascade & Grid Effects Motion Study (cascade-motion@1)](mockups/playtest-cascade-animations/2.html)

**Outcome** Studio Interactive Playtest plays full-column clipped initial and free-spin drops, 3-beat accelerating cascades with exact barrier-aware gravity physics (including the previously skipped base-grid win highlight before cascade 1), bespoke non-cascade grid-effect animations, clean visual cells without `DROP` tags, and ascending Web Audio cues routed through Studio Preferences—preserving `1× / 2× / Turbo` speed controls, `useDisplayFormatters()`, Buy Bonus / Ante Bet flows, and responsive desktop/phone fidelity.

**Changes for members** Playtest cascades now clearly highlight winning cells, burst them away, and drop surviving and newly refilled tiles down their columns (accelerating across long chains), with newly refilled tiles showing a brief glint instead of `DROP` pills and subtle ascending sound cues synced to Studio Preferences. Base-game wins before cascade 1 are no longer skipped, initial and free-spin drops fall cleanly down clipped reel tracks, and Mystery, Expand, Collect, Lock, Remove, Refill, and Respin grid effects each play a distinct animation.

The slice covers:

- **Preferences Web Audio cues (`apps/studio/src/preferences/sound-engine.ts`, `apps/studio/src/preferences/sound-engine.test.ts`, `apps/studio/src/playtest/audio.ts`):**
  - Add optional `endFrequency` pitch-sweep support to `SoundCueNote` in `sound-engine.ts` and export `playPlaytestCascadeWinCue`, `playPlaytestCascadeClearCue`, `playPlaytestLandTicksCue`, and `playPlaytestGridEffectCue` (routed through the `"playtest"` category with perceptual volume scaling and zero-oscillator mute short-circuiting), re-exported cleanly via `apps/studio/src/playtest/audio.ts` (Decision 3).
- **Choreography metadata (`apps/studio/src/playtest/choreography.ts`):**
  - Enrich `ChoreographyStep` (preserving `buy-bonus-ante-bet/6` direct-entry / zero-reveal `carry-lock` support and `studio-preferences/4` raw-micros display formatting) with optional motion metadata for `grid-transformed` steps: `operation`, `beforeGrid`, `clearedCells` (derived from the preceding reveal or step's accepted `win-rules-evaluated` positions minus barriers), `preCascadeWinCells` / `preCascadeWinLines` / `preCascadeAwardMicros` (for base-grid and inter-cascade Beat 1 highlight), `chainIndex` (1-based cascade counter per spin), and `newlyLockedCells` (for `lock`/`carry-lock`/`hold`).
  - Expose `baseHasPreCascadeWins` (or pre-cascade win fields on step 1) so Phase 1 → Cascade 1 highlights and clears base-grid winners before dropping the post-cascade grid (Decision 2).
- **Cabinet tracks, cell motion & clean tags (`apps/studio/src/playtest/cabinet.tsx`, `apps/studio/src/playtest/playtest.css`):**
  - Import `../grid-motion/grid-motion.css` and wrap cells inside `.pt-reel-col` → `.pt-reel-track` (`overflow: hidden`) so vertical column drops clip cleanly while `.pt-reel-col.is-near-miss::after` remains unclipped; define `--pt-gap` (`6px` default, `4px` dense, `2px` dense `<= 520px`) and bind `--gm-gap: var(--pt-gap)` (Decision 4).
  - Replace the binary `dropping: boolean` / `is-changed` pop with `cellMotions?: ReadonlyMap<string, CellMotion>` and `motionBeat?: "idle" | "initial" | "highlight" | "clear" | "drop" | "effect"` on `CabinetFrameState` (retaining `data-dropping` for backwards-compatible inspection and adding `data-motion-beat` and per-cell `data-motion-kind`).
  - Remove the `<span className="pt-cell-tag new">DROP</span>` pill tag and `.pt-cell-tag.new` styling while retaining `STICKY`, `HELD`, and locked coin-value badges, subtle landing glint (`gm-anim-refill-glint`), and barrier `z-index` layering above falling tiles (Decisions 3, 4).
  - Scale `.pt-cell.is-win .studio-symbol-glyph` rather than `.studio-symbol-glyph svg` so both built-in SVG glyphs and uploaded `<img>` artwork animate identically.
- **3-Beat Cascade & Grid Effect Sequencer (`apps/studio/src/playtest/playtest-view.tsx`):**
  - Keep existing `1× / 2× / Turbo` (`1 | 2 | 0`) speed labels untouched so existing Playtest E2E selectors remain green.
  - Phase 1 (initial spin reveal) uses `reconstructInitialDropMotion` + `playPlaytestLandTicksCue` with `initialDropWaitMs` (respecting `useReducedMotion()`, `Turbo`, and Space-snap).
  - For each `cascade` step:
    - **Beat 1 (Highlight):** Display `beforeGrid` with pre-cascade `winCells`, `winLines`, and payout increment + `playPlaytestCascadeWinCue(chainIndex)` for `timing.highlightMs`.
    - **Beat 2 (Clear):** Burst/clear non-barrier winning cells (`gm-anim-clear`) on `beforeGrid` while survivors/barriers stay steady + `playPlaytestCascadeClearCue(chainIndex)` for `timing.clearMs`.
    - **Beat 3 (Drop & Refill):** Render `step.grid` (`after`) with `reconstructCascadeMotion` per-cell drop distances, column stagger, and refill glint + `playPlaytestLandTicksCue` for `timing.dropWaitMs`.
  - For non-cascade grid effects:
    - `collect` and `remove` run a brief beat on `beforeGrid` (`gm-anim-collect` / `gm-anim-clear`) before settling to `step.grid` so coins/removed symbols animate visibly before disappearing; `mystery`, `expand`, `lock`/`carry-lock`/`hold`, `refill`, and `respin` animate directly on `step.grid` using `reconstructGridEffectMotion` + `playPlaytestGridEffectCue`.
  - Feature sub-spin reveals use `reconstructInitialDropMotion` with carried `featureHeldCells` / `lockedValues` pinned as stationary barriers so sticky wilds and locked coins never falsely drop; when base-game cascades precede a `timing: "settled"` feature entry, display `featureEntryBanner` over the post-cascade trigger grid rather than reverting to `baseGrid`.
  - Pressing `Space`, clicking `SNAP`, clicking `Skip feature`, switching speed to `Turbo`, or enabling reduced motion cancels pending beat timers cleanly and snaps immediately to the settled frame without stale updates.
- **Tests & Mockup Verification:**
  - Update `apps/studio/src/playtest/cabinet.test.tsx` (replacing the obsolete `DROP` badge assertion on line 1071 with `data-changed="true"` / `gm-anim-refill-glint` / absent `DROP` tag checks, verifying Beat 1 base-win highlight → Beat 2 clear → Beat 3 gravity drop with sticky barriers, chain acceleration timings at `1×` and `2×`, non-cascade effect classes, Space-snap, `Skip feature`, `Turbo`, and `useReducedMotion()`).
  - Add Playwright coverage in `apps/studio/e2e/studio-playtest.spec.ts` verifying animated cascade playback (at normal motion and reduced motion), absence of `DROP` pills, zero horizontal overflow, and `>= 44px` phone touch targets at `1280×800` and `390×844`.
  - Before opening the PR, capture implementation vs. `mockups/playtest-cascade-animations/2.html` at desktop (`728px` / `1280px`) and phone (`390px`) widths across idle, highlight, clear, drop, and effect states and fix or document any visual deviation.

**Verify** Vitest suites (`apps/studio/src/preferences/sound-engine.test.ts`, `apps/studio/src/playtest/cabinet.test.tsx`), `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-playtest.spec.ts`, and `corepack pnpm check` pass.

### Slice 3: Offline /verify Cabinet Column Tracks, Animated Single Spins & Replay Playback

- **Status:** proposed
- **Depends on:** Slice 1, consumer-sdk-verify-player/4

Mockup: [Cascade & Grid Effects Motion Study (cascade-motion@1)](mockups/playtest-cascade-animations/3.html)

**Outcome** The standalone public `/verify` player uses column-tracked clipped drop physics in `GridCabinet`, animates single spins in `OfflinePlaytest` with `1× / 2× / Instant` speed controls and Space-snap (keeping `Auto 100 spins` instant), and plays smooth gravity drops and grid-effect animations during forward playback and `Step Forward` in `RoundReplay`—all 100% offline with zero Studio private-module leakage.

**Changes for members** On `/verify`, Offline Playtest single spins now animate column drops, 3-beat cascades, and bespoke grid effects with a new `1× / 2× / Instant` speed selector and Space-to-snap shortcut while `Auto 100 spins` remains instant; Round Replay animates column drops and grid transformations smoothly when playing or stepping forward and stays instant when scrubbing or stepping backward.

The slice covers:

- **Column-tracked `GridCabinet` (`apps/studio/src/verifier/grid-cabinet.tsx`, `apps/studio/src/verifier/verifier.css`):**
  - Import `../grid-motion/grid-motion.css` (zero private Studio imports).
  - Refactor `.verifier-grid-matrix` into column containers (`.verifier-grid-col` → `.verifier-grid-track` with `overflow: hidden` and `--gm-gap: 6px`, `4px` when compact) while preserving `data-pos="${reel},${row}"`, `data-active`, `data-reels`, `data-rows`, `title`, and all existing symbol/coin/hold markup and styles.
  - Accept optional `cellMotions?: ReadonlyMap<string, CellMotion>` and `motionKey?: number` props on `GridCabinet`, applying `cellMotionClasses` / `cellStyleVars` and barrier `z-index` layering (`is-feature-held`, `is-spin-held`, `is-inactive` above falling cells) while keeping animations strictly cell-container scoped (compatible with future `v9` custom `<img>` artwork).
- **Animated `OfflinePlaytest` (`apps/studio/src/verifier/offline-playtest.tsx`):**
  - Add a `1× / 2× / Instant` (`1 | 2 | 0`) segmented speed control (`aria-label="Playback speed"`, `>= 44px` touch targets on phone) and a subtle live beat status badge (matching `cascade-motion@1` `/verify` mode) alongside existing Spin, Auto 100 spins, Reset session, and Deterministic seed controls (Decision 1).
  - Build a lightweight round-playback runner over `projectRoundTimeline(archive, poolIndex)` that replays single spins at `1×` / `2×` (unless `Instant` or `prefers-reduced-motion: reduce`):
    - Initial & feature sub-spin reveals play clipped full-column drops (`reconstructInitialDropMotion`, pinning carried `featureHeld` barriers).
    - `grid-transformed` cascade steps play the 3-beat rhythm (Beat 1 highlight using the preceding frame's `winningCellKeys`, Beat 2 clear non-barrier winners, Beat 3 `reconstructCascadeMotion` gravity drop + refill glint with chain acceleration).
    - Non-cascade `grid-transformed` operations play their bespoke `reconstructGridEffectMotion` animation (`collect`/`remove` pulse/clear on `before` then settle to `after`; `mystery`/`expand`/`lock`/`carry-lock`/`hold`/`refill`/`respin` on `after`).
  - Support Spacebar and mid-spin button click (`Spin (1.00×)` → `Snap (Space)`) to snap immediately to the settled frame and commit spin metrics cleanly (gating the Spacebar listener so it fires only when the Offline Playtest tab is visible, never while hidden behind `Overview & Pool`, `Round Replay`, or `Archive Files`, and snapping/cancelling active timers if the user navigates away); keep `Auto 100 spins` completely instant (snapping any active single-spin animation first before running the 100 draws). Cancel timers cleanly on Reset, archive swap, or unmount.
- **Forward-animated `RoundReplay` (`apps/studio/src/verifier/round-replay.tsx`):**
  - Track previous `playerState.index` and trigger motion ONLY when advancing forward by exactly 1 frame (`nextIndex === prevIndex + 1`) and `prefers-reduced-motion` is false; keep `Step Back`, `Restart`, and arbitrary scrubber jumps completely static.
  - On forward `grid-revealed` / `cells-revealed`, apply `reconstructInitialDropMotion` (with `featureHeld` barriers) scaled by `RoundReplay`'s active speed (`0.5× / 1× / 2× / 4×`).
  - On forward `grid-transformed`, derive preceding accepted winning cells from the latest prior `win-rules-evaluated` frame in the current spin, run `reconstructCascadeMotion` (for `cascade`) or `reconstructGridEffectMotion` (for non-cascade effects), animate the `After` cabinet (plus clear/collect animation on `Before` when appropriate), and clamp durations cleanly so animations fit within `RoundPlayerController`'s step cadence at `0.5× / 1× / 2× / 4×`.
- **Isolation, Tests & Mockup Verification:**
  - Verify `apps/studio/src/verifier/verify-build.test.ts` passes with zero Studio private chunks, zero dynamic imports, and zero network requests during offline verification/playtest/replay.
  - Update `apps/studio/src/verifier/verifier.test.tsx`: keep deterministic 3-spin and huge-`BigInt` synchronous tests crisp using `Instant` mode, and add fake-timer tests verifying `1×` / `2×` single-spin animation beats, Space-snap / button-snap, `Auto 100 spins` instant execution, reduced-motion instant bypass, `GridCabinet` column track structure + `data-pos` preservation, and `RoundReplay` forward-step animation vs. static backward/scrubbing behavior.
  - Extend `apps/studio/e2e/consumer-verifier.spec.ts` (landed by `consumer-sdk-verify-player/4`) at desktop (`1440×800`) and phone (`390×844`) viewports to exercise `/verify` `1× / 2× / Instant` single-spin playback, Space-snap, `RoundReplay` forward play, zero network requests, zero horizontal overflow, and `>= 44px` phone touch targets.
  - Before opening the PR, capture implementation vs. `mockups/playtest-cascade-animations/3.html` at desktop and phone (`390px`) widths and fix or document any visual deviation.

**Verify** Vitest suites (`apps/studio/src/verifier/verifier.test.tsx`, `apps/studio/src/verifier/verify-build.test.ts`), `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/consumer-verifier.spec.ts`, and `corepack pnpm check` pass.

## Considered and set aside

- **Adding explicit per-cell drop-offset telemetry to `GridTransformed` in Rust (`crates/emotiona-contract`) and `.tar` archives:** Set aside because both Evaluator 7 and Evaluator 8 execute the exact same deterministic bottom-up `drop_symbols` barrier compaction. Reconstructing trajectories on the frontend requires zero contract or archive version changes, works retroactively on all existing retained runs and exported `v2`–`v8` archives, and carries a verified safe fallback.
- **Upgrading cascades only while keeping the 16px initial spin nudge:** Set aside per Decision 1 because mixing a 16px initial reveal with full-column cascade drops feels visually disjointed across base spins, free spins, grid effects, and `/verify`.
- **Overlapped 2-beat cascades or constant-cadence 3-beat cascades:** Set aside per Decision 2 because 3-beat cascades preserve cluster/payline readability on dense 6×5–8×8 grids while `0.84^(chain - 2)` acceleration (floored at `0.56×`) keeps long 5–8-hit chains crisp and exciting.
- **Keeping diagnostic `DROP` cell badges or shipping visuals without cascade audio:** Set aside per Decision 3 in favor of real-game visual polish (subtle refill landing glint + barrier layering) and subtle ascending Web Audio cascade cues governed by Studio Preferences.
- **Wiring Studio Preferences audio into public `/verify`:** Set aside because `/verify` is a strictly isolated public page (`apps/studio/eslint.config.mjs` and `verify-build.test.ts`) with zero dependency on Studio's authenticated modules or persisted `localStorage` preferences.

## Risks

- **Hidden divergence between frontend reconstruction and Rust `drop_symbols` on edge-case grids (staggered layouts, multi-barrier columns, pre-existing `null` cells from prior `remove`/`collect`):** Mitigated in Slice 1 by mirroring Rust's exact bottom-up barrier compaction line-for-line, verifying every compacted survivor symbol against `after[col][row]`, falling back to per-segment subsequence matching and then a guaranteed-safe `refill`/`stay` plan (`exactMatch: false`), and pinning comprehensive unit tests across `5×3`, `6×5`, `8×8`, staggered, multi-barrier, and pre-null grids.
- **Accidental leakage of private Studio modules into public `/verify`:** Mitigated by keeping `apps/studio/src/grid-motion/` 100% pure TypeScript + standalone CSS with zero imports from any `STUDIO_PRIVATE_DIRS`, `preferences/`, or Studio-only packages, and verifying ESLint `no-restricted-imports` plus `verify-build.test.ts` `.vite/manifest.json` import-closure checks in Slice 3.
- **Merge conflicts with active work in flight (`studio-preferences/3`, `studio-preferences/4`, `buy-bonus-ante-bet/6`, `consumer-sdk-verify-player/4`, `custom-symbol-artwork-theme-kit/*`):** Mitigated by isolating Slice 1 in new `apps/studio/src/grid-motion/` (zero `Depends on`, immediately startable), declaring exact `Depends on` edges for Slice 2 (`Slice 1, studio-preferences/3, studio-preferences/4, buy-bonus-ante-bet/6`) and Slice 3 (`Slice 1, consumer-sdk-verify-player/4`), and targeting cell containers rather than `<svg>` descendants so `custom-symbol-artwork-theme-kit` `<img>` artwork works without conflict.
- **Timer races, stale frames, or leaked Web Audio nodes on rapid Space-snap, `Skip feature`, `Auto-Spin`, or tab switches:** Mitigated by monotonic epoch/token cancellation in both `playtest-view.tsx` and `offline-playtest.tsx`, deterministic timer cleanup on unmount/reset/tab-switch, clamping all Web Audio `exponentialRampToValueAtTime` targets strictly `> 0`, and testing rapid snap/skip/auto/reduced-motion paths under fake timers in Vitest.
- **Breaking existing Playtest or `/verify` E2E selectors (`Turbo` button, `data-pos`, `data-dropping`, synchronous `OfflinePlaytest` multi-spin tests):** Mitigated by preserving Studio Playtest's `1× / 2× / Turbo` button labels, preserving `data-dropping` on `LiveMathCabinet` and `data-pos`/`data-active` on `GridCabinet`, updating `cabinet.test.tsx` (removing the obsolete `DROP` badge assertion) and `verifier.test.tsx` (`Instant` mode for synchronous multi-click assertions + dedicated `1×`/`2×` fake-timer animation tests), and running both `studio-playtest.spec.ts` and `consumer-verifier.spec.ts`.
