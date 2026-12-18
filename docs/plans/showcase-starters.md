# Showcase starters for Ways, Clusters, Cascades & Hold & Spin

**Status:** active

Authorized by the owner on Dec 18, 2026 for best-judgment design (no backwards-compatibility constraints), Gemini 4 Neon reviews (selected after Antigravity's third-party Claude quota limit), and merge on green across the plan and all slices.

[Planning index](../plans.md) · [Per-mode overrides and composable Free Spins × Grid Effects](composable-modes-and-effects.md) · [Feature showcase on Welcome and Sign-in](feature-showcase.md) · [Studio 1.x visual fidelity](studio-visual-fidelity.md)

**Goal** Ship four mathematically verified, fast-generating built-in Studio 1.x Showcase Starters covering **243 Ways + Wilds/Multipliers + Sticky Wild Free Spins**, **Cascade Free Spins with progressive cascade multiplier & richer Free Spins strips/paytable**, **Cluster Pays & Grid Effects (Mystery + Collect + Refill + Cascades)**, and **Hold & Spin (carried trigger coins, 3-spin reset, locked coins & full-grid bonus)**—showcasing the full `Evaluator 8` multi-mode and composable feature foundation end-to-end across Game, Targets, Optimize, Generate, Playtest, Analyze, and Export while keeping the Welcome screen desktop zero-scroll and phone-ready.

## Why

1. **Built-in starters lag behind `Evaluator 8`:** Today [production.ts](../../apps/studio/src/studio-preview/production.ts) exposes five starters (`orchard-quick` as the hero Quick Start plus four template cards: `orchard-lines`, `orchard-free-spins`, `pocket-lines`, `pocket-free-spins`), all 5×3 Lines or Lines + Free Spins. Visitors and designers opening Studio cannot immediately explore 243 Ways, Cluster Pays, Cascade Free Spins with progressive multipliers and per-mode overrides, Grid Effects (Mystery, Collect, Sticky Holds), or Hold & Spin without authoring a game from scratch.
2. **Real-game discoverability and fast iteration matter:** A showcase starter is only useful if its targets sum to an exact 96.00% RTP with reachable exact buckets (`remainder: 0`) that freeze cleanly under `NaturalSupport::Seeded`, fill and fit reliably under the `Preview` generation preset (`512` searched seeds / `retainedOutcomesFloor <= 512`), optimize cleanly in `lines-optimizer-v2`, play crisply in Interactive Playtest with bespoke vector symbol glyphs, and produce Verified export archives.
3. **Welcome zero-scroll and existing tests must stay intact:** [studio-welcome.spec.ts](../../apps/studio/e2e/studio-welcome.spec.ts) enforces `scrollHeight <= 955` on a `1920×955` desktop viewport with the footer 100% in view, `>= 44px` touch targets and zero horizontal overflow on `320×640` phones, and 20+ E2E specs directly click the existing starter buttons on `/` by exact accessible name.

## Decisions

1. **Four flagship `Evaluator 8` showcase archetypes (Dec 18, 2026):** Ship four distinct, mathematically tuned 5×3 Showcase Starters, all resolving through `Evaluator 8` (`emotiona-composed-math`) with explicit exact targets (`remainder: 0`), exact `96.00%` planned RTP (`24/25`), zero unresolved target probability, and `retainedOutcomesFloor <= 512`:
   - **`solar-ways` ("Solar 243 Ways", button `"Start 243 Ways"`, badge `"243 Ways"`):** 5×3 collapsed 243-Ways (`kind: "ways"`, `overlap: true`, `within: "sum"`) with tiered symbol rules, Wild substitution (`sun`, `ownPay: false`, excluding the dedicated Free Spins scatter symbol), 2× substitution multiplier (`scope: "substitution"`), and Sticky-Wild Free Spins (`modeOverrides["free-spins"]` with richer cyclic strips and `gridEffects` using `repeat: "none"`, `limit: 0`, omitted `refill`, and `ActionKind::Hold` `scope: "feature"` on `sun`).
   - **`cascade-temple` ("Cascade Temple", button `"Start Cascade Free Spins"`, badge `"Cascades + FS"`):** 5×3 Lines with base-game tumble cascades (`repeat: "cascade"`, `limit: 4`, weighted `refill`), Free Spins triggered on `timing: "accumulated"` with a progressive cascade multiplier (`initial: 1`, `increment: 1`, `stepOn: "cascade"`, `resetPerSpin: false`), and per-mode `free-spins` overrides for both richer cyclic strips and a boosted paytable.
   - **`prism-clusters` ("Prism Clusters", button `"Start Cluster & Effects"`, badge `"Clusters"`):** 5×3 orthogonal Cluster Pays (`kind: "cluster"`, `adjacency: "orthogonal"`, `minimum: 4`) composed with `repeat: "cascade"` (`limit: 3`), ordered actions `Mystery` → `Collect` → `Refill` (Mystery Prism transforms into paying symbols, Coin Collect awards weighted coin values, Refill repopulates cleared cells cleanly for cluster synergy, with `mystery` excluded from `refill` weights).
   - **`vault-hold-spin` ("Vault Hold & Spin", button `"Start Hold & Spin"`, badge `"Hold & Spin"`):** 5×3 Lines base game with `holdSpin` (`FeatureBehavior::Reset`, `initialSpins: 3`, `carryTriggerHolds: true`, `fullGridBonus`) and per-mode `hold-spin` overrides for: (a) `paytable: { awards: [] }` (preventing stray line wins and dead multiplier genes during Hold & Spin), (b) independent coin/filler `reels` with explicit `[symbolId, 0]` entries for base-only symbols (all base symbols using `policy: "Auto"`, never `Bounded`; any dedicated `blank` filler symbol count-locked to `0` on base reels via `reelConstraints`, and `coin` free of base line awards), and (c) atomic `ActionKind::Lock` targeting the trigger Coin symbol (`repeat: "none"`, `limit: 0`, omitted `refill`, `scope: "feature"`).
2. **Welcome layout and non-breaking registration (Dec 18, 2026):** Keep all five existing `studioPreviewRegistry.sources` entries (`orchard-quick` as the hero Quick Start at `sources[0]`, plus the four existing template cards in `sources.slice(1)`) with their exact IDs and button labels so every existing E2E spec remains valid. Extend `StudioSource` with optional `badge` and `category` (`"classic" | "showcase"`) fields and render all eight template cards (`sources.slice(1)`) in a compact 4×2 desktop grid (2×4 tablet, 1×8 phone) with `aria-hidden="true"` mechanic pill badges and preserved `aria-label={source.label}`—tuning Welcome vertical spacing and hero height alongside template card sizing so both empty and populated Saved Games states keep `scrollHeight <= 955` at `1920×955` with the footer 100% in viewport and `>= 44px` phone touch targets.
3. **Parallel-work boundary with PAR Sheet Export (#7) (Dec 18, 2026):** Do not modify any files under `crates/emotiona-export/` or `apps/studio/src/export/`. Keep all changes strictly scoped to starter definitions, custom symbol vectors, starter registration/Welcome chooser UI, Feature Showcase copy, Rust contract fixture tests (`crates/emotiona-contract/tests/`), and Studio unit/E2E tests.
4. **Clean design, Gemini 4 Neon reviews, and merge on green (Dec 18, 2026):** No legacy compatibility shims; review the plan and every slice PR with Gemini 4 Neon (`gemini-4-neon` via `antigravity`, `thought_level: "high"`, confirmed by the owner after Antigravity's third-party Claude quota was exhausted); merge the plan and all slices on green.

## Slices

The slices form a three-step chain: Slice 1 builds and mathematically proves the four `Evaluator 8` starter fixtures and custom SVG symbol glyphs; Slice 2 wires them into Studio's registry, compact 4×2 Welcome grid, and Feature Showcase copy; Slice 3 verifies all four starters end-to-end in real browser workflows across every Studio stage.

### Slice 1: Flagship `Evaluator 8` showcase starter fixtures and contract/math verification

- **Status:** in progress
- **Merge:** on green

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/353 (ddbd81ab15cc52e2422a589b4d62f00811e67e57) on Dec 18, 2026.

**Outcome** Four mathematically tuned, `Evaluator 8`-validated Showcase Starters (`solar-ways`, `cascade-temple`, `prism-clusters`, `vault-hold-spin`) and custom SVG symbol glyphs exist in Studio with Rust ↔ TypeScript canonical `mathHash` parity, verified `NaturalSupport::Seeded` feasibility freezing, verified 512-seed Preview `Generation::scan`/`fit`, and verified `lines-optimizer-v2` TS↔Rust round-trip compatibility.

The slice covers:

- Add bespoke starter definitions under `apps/studio/src/studio-preview/starters/` (exported via `apps/studio/src/studio-preview/showcase-starters.ts`) for `solarWays`, `cascadeTemple`, `prismClusters`, and `vaultHoldSpin` satisfying Decision 1:
  - Every starter uses crisp themed symbols, explicit exact target plans (`remainder: 0`), exact `96.00%` planned RTP (`24/25`), zero unresolved target probability, `retainedOutcomesFloor <= 512`, and calibrated natural hit/feature rates so every positive and zero target bucket fills reliably within a `512`-seed Preview generation run.
  - Every starter passes `decodeLinesDraft` round-trip, emits `Evaluator 8` (`emotiona-composed-math`) via `linesAuthoringJson` / `resolveLinesMath`, exposes expected modes in `enabledModes` / `resolveModeDraft`, and produces valid `geneticGeneSupport` and `fitGeneticSettings` payloads for `lines-optimizer-v2`.
- Add matching custom SVG vectors in `apps/studio/src/showcase/symbol-vectors.tsx` for any newly introduced starter symbol icons (preserving all six existing Orchard vectors untouched and never adding `"🦊"`, which `symbol-glyph.test.tsx` asserts as the missing-vector fallback) so Game, Reels, Paytable, Playtest, and RoundPlayer render crisp vector artwork.
- Add golden authoring JSON fixtures under `crates/emotiona-contract/tests/fixtures/` (`solar-ways.json`, `cascade-temple.json`, `prism-clusters.json`, `vault-hold-spin.json`) and a dedicated Rust integration test `crates/emotiona-contract/tests/showcase_starters.rs` asserting:
  - `resolve_lines` + `read_canonical_lines` succeed and match TypeScript canonical `mathHash` parity.
  - `composed::fast_outcome_with_draws` matches `play_resolved_round` bit-for-bit across deterministic seeds on all four starters.
  - Full `feasibility::inspect_support` → `feasibility::assess` → `Generation::new` → `scan(0..512)` → `fit()` passes end-to-end on all four starters under the `512`-seed Preview budget, triggering every starter's signature mechanic (Ways wild multiplier + sticky-wild Free Spins, accumulated Cascade Free Spins with escalating multiplier, orthogonal Clusters + Mystery + Collect + Refill + Cascades, and Hold & Spin carry-lock + reset + locked-coin settlement).
  - `lines-optimizer-v2` (`GeneticSearch`) deserializes and runs cleanly against the exact `fitGeneticSettings` wire shape (including `inheritedFromBase`, `ruleAwards`, `gridRefillWeights`, `gridCollectWeights`, `freeSpinsRules`, and `modeGenes` / `holdSpinRules`), producing valid mutated candidates whose canonical `mathHash` matches TypeScript.
- Add TypeScript Vitest coverage in `apps/studio/src/studio-preview/showcase-starters.test.ts` validating golden fixture parity, `decodeLinesDraft`, `resolveLinesMath`, exact 96% RTP targets (`remainder: 0`), `retainedOutcomesFloor <= 512`, `enabledModes`, and `fitGeneticSettings`.
- Keep changes strictly outside `crates/emotiona-export/` and `apps/studio/src/export/` (Decision 3).

**Verify** `cargo test -p emotiona-contract --test showcase_starters`, `corepack pnpm exec nx run studio:test -- showcase-starters`, and `corepack pnpm check` pass.

### Slice 2: Welcome starter chooser UI, registry registration, and Feature Showcase refresh

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/353 (ddbd81ab15cc52e2422a589b4d62f00811e67e57) on Dec 18, 2026.

**Outcome** All four Showcase Starters are registered in `studioPreviewRegistry.sources` and launchable in one click from the Welcome screen's compact 4×2 template grid with mechanic pill badges, while preserving desktop zero-scroll (`<= 955px` at `1920×955` for both empty and populated Saved Games), phone usability (`>= 44px` touch targets, zero horizontal overflow), and all five existing starters.

**Changes for members** The Welcome screen's **Start from a template** grid now presents eight ready-to-play templates across two compact rows on wide desktop (four classic templates plus **Start 243 Ways**, **Start Cascade Free Spins**, **Start Cluster & Effects**, and **Start Hold & Spin**), each tagged with a mechanic pill badge, and the first Feature Showcase slide highlights lines, ways, clusters, cascades, Free Spins, and Hold & Spin.

The slice covers:

- Extend `StudioSource` in `apps/studio/src/studio-preview/registry.ts` with optional `badge?: string` and `category?: "classic" | "showcase"` fields (Decision 2).
- Register `solar-ways`, `cascade-temple`, `prism-clusters`, and `vault-hold-spin` in `apps/studio/src/studio-preview/production.ts` alongside the five existing starters (`orchard-quick` at `sources[0]` plus the four existing templates, keeping existing IDs and labels unchanged) and assign concise mechanic badges to all eight template sources.
- Update the Welcome Templates section in `apps/studio/src/studio-preview/host.tsx`, `apps/studio/src/studio-preview/shell.css`, and (as needed for Welcome-only vertical budget) `apps/studio/src/showcase/feature-showcase.css`:
  - Render each template card's mechanic badge (`aria-hidden="true"`) cleanly alongside its title (with subtle accent styling for `category === "showcase"`) while preserving exact `aria-label={source.label}` on every `<button>` so existing exact-label selectors remain intact.
  - Tune Welcome vertical spacing, `[data-surface="welcome"]` hero row sizing, template card spacing/clamping, and grid gaps so eight templates render in 2 compact rows × 4 columns on desktop (`>= 1040px`), 4×2 on tablet (`761–1039px`), and 8×1 on phones (`<= 760px`), keeping `document.documentElement.scrollHeight <= 955` on `1920×955` with the footer 100% in viewport (`ratio: 1`) in both empty and populated Saved Games states, and every button `>= 44px` tall with zero horizontal overflow at `320×640`.
- Update `SHOWCASE_SLIDES[0].description` in `apps/studio/src/showcase/feature-showcase.tsx` to concisely highlight lines, ways, clusters, cascades, Free Spins, and Hold & Spin—preserving `title: "Reels, paylines & features"`, zero em dashes (`feature-showcase.test.tsx`), and card zero-overflow (`scrollHeight <= clientHeight`).
- Update `apps/studio/src/studio-preview/production.test.tsx` and `apps/studio/e2e/studio-welcome.spec.ts` to verify all eight template cards, mechanic badges, desktop 2-row zero-scroll compliance (`1920×955` with empty and populated Saved Games), tablet/phone layouts (`320×640`, `390×844`), and Feature Showcase zero-clipping.

**Verify** `corepack pnpm exec nx run studio:test -- production`, `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-welcome.spec.ts`, and `corepack pnpm check` pass.

### Slice 3: End-to-end full-workflow verification across all four Showcase Starters

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/353 (ddbd81ab15cc52e2422a589b4d62f00811e67e57) on Dec 18, 2026.

**Outcome** Playwright browser E2E tests prove every Showcase Starter operates smoothly across **Game** (including `ModeSelector` switching and per-mode overrides), **Targets**, **Optimize** (`lines-optimizer-v2`), **Generate** (real 512-seed Preview run), **Playtest** (live spins and mechanic overlays), **Analyze** (run breakdown and replay), and **Export** (Verified archive readiness and verification), on both desktop and phone viewports.

The slice covers:

- Add `apps/studio/e2e/studio-showcase-starters.spec.ts` exercising all four Showcase Starters against the live Studio + Rust API server:
  - **Game & Mode Selector:** Launch each showcase starter from Welcome; verify symbols, Win Rules (`ways` / `cluster` / `line`), Grid Effects (`cascade` / `mystery` / `collect` / `hold` / `lock`), and `ModeSelector` switching between `Base game` and `Free Spins` / `Hold & Spin` with expected overridden/inherited sections and undo/redo safety.
  - **Targets & Optimize:** Verify exact 96.00% Target RTP in Targets and verify `lines-optimizer-v2` loads with active gene toggles (including per-mode feature genes / Hold & Spin rules / rule awards / grid weights) and completes a quick evolution run cleanly.
  - **Generate → Playtest → Analyze → Export:** Run real `Preview` (`512` seeds) generation for all four showcase starters, confirm bucket discovery and pool fitting complete cleanly with zero impossible-bucket failures, spin inside Interactive Playtest verifying live cabinet feedback (including feature banners / locked coins / cascade multipliers where applicable), inspect results in Analyze, and verify Export Readiness reports eligible/verified export without modifying `crates/emotiona-export/` or `apps/studio/src/export/` (Decision 3).
  - **Phone responsiveness:** Verify launching and navigating a multi-mode showcase starter at phone width (`390×844`) with zero horizontal overflow and `>= 44px` touch targets.
- Fix any genuine runtime or UI bug uncovered by the end-to-end browser verification strictly within Studio's non-export UI/preview scope (never touching `crates/emotiona-export/` or `apps/studio/src/export/`).

**Verify** `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-showcase-starters.spec.ts apps/studio/e2e/studio-welcome.spec.ts` and `corepack pnpm check` pass.

## Considered and set aside

- **Hidden category tabs on Welcome (`Classic` vs `Showcase`) by default:** Set aside because hiding the four new Showcase Starters behind a tab reduces discoverability, whereas defaulting away from Classics would break 20+ existing E2E specs. A compact 4×2 desktop grid keeps all eight templates one click away within the `955px` zero-scroll viewport.
- **Non-5×3 grid dimensions (e.g., 6×4 or 7×7) in Showcase Starters:** Set aside because Studio's `LinesDraft` authoring editor currently fixes `defaultDimensions = { reels: 5, rows: 3 }` (`decodeStrips` validates 5 reels). Adding variable-dimension Studio UI authoring is a separate future plan; all four showcase starters use 5×3 so every Game editor tab (Reels, Paylines, Win Rules, Features, Playtest) works natively with full editing and undo/redo.
- **Editing `crates/emotiona-export/` or `apps/studio/src/export/`:** Explicitly excluded to keep merges 100% conflict-free with the parallel Human-Readable PAR Sheet Export (#7) effort.

## Risks

- **Welcome vertical overflow at `1920×955` when signed in with Saved Games visible:** Mitigated in Slice 2 by tightening Welcome container spacing, hero height, and template card padding/typography (`clamp()` heights), keeping descriptions concise (1–2 lines), and asserting `scrollHeight <= 955` and footer visibility for both empty and populated Saved Games in `studio-welcome.spec.ts`.
- **Unreachable target buckets or `NaturalSupport::Seeded` freeze blocks under 512-seed Preview generation on high-variance multi-spin mechanics:** Mitigated in Slice 1 by authoring explicit exact targets (`remainder: 0`) calibrated against real Rust `Evaluator 8` runs and asserting full `feasibility::inspect_support` → `assess` → `Generation::scan(0..512)` → `fit()` in `crates/emotiona-contract/tests/showcase_starters.rs`.
- **Optimizer gene-space, Hold & Spin filler leakage, or overflow rejections on complex `v8` drafts:** Mitigated in Slice 1 by overriding `hold-spin` paytable to `{ awards: [] }`, locking any base-unused filler to count `0` via `reelConstraints`, using `policy: "Auto"` on base symbols, and asserting `fitGeneticSettings` → `GeneticSearch` round-trip parity across all four starters before Slice 2 exposes them in the UI.
