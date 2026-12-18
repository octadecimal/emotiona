# Real-game optimization extensions

**Status:** active

Extends [Studio Genetic Optimization & Evolution Cockpit](studio-genetic-optimization.md) (`lines-optimizer-v2`) to close the remaining real-game restrictions left blocked or untouched after `studio-genetic-optimization/4`: non-Hard-Stop `MaximumReturnPolicy` modes (`CappedContinuation`, `NaturalLimit`, `PoolExclusion`), non-line Win Rules & Ways/Clusters/Topology (`rule.awards`), Grid Effects refill/coin weights, Free Spins rule parameters, and contextual Paytable/Reels inspector Fit shortcuts. Approved by the owner on 2026-12-17 for sequential build and merge on green while preserving the approved Evolution Cockpit visual specification (`docs/plans/mockups/studio-genetic-optimization/3.html`).

[Planning index](../plans.md) · [Studio Genetic Optimization & Evolution Cockpit](studio-genetic-optimization.md) · [Studio game optimization](studio-optimize.md) · [Mathematics and execution](../studio-design/math.md)

**Goal** Lift every remaining Optimize block in Studio 1.x so `lines-optimizer-v2` optimizes real games under all four Maximum Return policies, evolves non-line Win Rules / Ways / Clusters / Topology awards alongside Grid Effects refill weights and Free Spins rules, exposes honest policy and unclassified-round diagnostics inside the existing zero-scroll Evolution Cockpit, and unlocks contextual Paytable and Reels inspector Fit actions across all supported game drafts.

## Why

[Studio Genetic Optimization & Evolution Cockpit](studio-genetic-optimization.md) introduces `lines-optimizer-v2`, independent holdout verification, and the zero-scroll Evolution Cockpit, while explicitly deferring four real-game areas in its Gene × Evaluator Support Matrix:

1. **`MaximumReturnPolicy` remains blocked.** `CappedContinuation`, `NaturalLimit`, and `PoolExclusion` are rejected in both `crates/emotiona-contract/src/optimization/mod.rs` and `apps/studio/src/studio-preview/fit-settings.ts`, preventing optimization whenever a designer chooses any non-Hard-Stop cap policy.
2. **Non-line Win Rules and Topology (`evaluatorVersion: 4 | 6`) awards stay fixed.** Scatter, count, ways, and cluster pays stored in `win_rules` (`rule.awards`) are untouched by line-paytable `Awards` genes.
3. **Grid Effects and Free Spins rule knobs cannot co-evolve.** `GridEffects` refill weights (`config.refill`) and `Collect` coin weights (`action.values`), as well as `FreeSpins` rule parameters (`initialSpins`, `retriggerSpins`, `initialMultiplier`, `multiplierIncrement`), are fixed during evolution.
4. **Contextual inspector shortcuts stay gated.** `"Fit this paytable row"`, `"Fit this reel"`, and `"Fit arrangement"` in [paytable-inspector.tsx](../../apps/studio/src/studio-preview/paytable-inspector.tsx) and [reel-inspector.tsx](../../apps/studio/src/studio-preview/reel-inspector.tsx) remain disabled whenever `fitBlockReason` flags a non-classic draft.

## Extended Gene × Evaluator Support Matrix

Builds directly on the support matrix in [studio-genetic-optimization.md](studio-genetic-optimization.md):

| Evaluator / Feature | `RuleAwards` (Scatter/Ways/Cluster) | `GridRefillWeights` (`grid_effects`) | `FreeSpinsRules` (`free_spins`) | `MaximumReturnPolicy` (all 4 kinds) |
| --- | --- | --- | --- | --- |
| Classic Lines (Cyclic / Indep.) | N/A | N/A | N/A | Supported |
| Win Rules (`v4`, Wilds/Scatters) | Supported (`rule.awards`) | N/A | N/A | Supported |
| Ways / Clusters / Topology (`v6`) | Supported (`rule.awards`) | N/A | N/A | Supported |
| Free Spins (`v5`) | Supported (if non-line rules) | N/A | Supported (`initialSpins`, `retriggerSpins`, `initialMultiplier`, `multiplierIncrement`) | Supported |
| Grid Effects (`v7`) | Supported (if non-line rules) | Supported (`refill` + opt-in `Collect` coin weights) | N/A | Supported |

## Decisions

1. **Additive extension on `lines-optimizer-v2` without conflicting cockpit layouts:** Extend `lines-optimizer-v2` (`genome.rs`, `genetic.rs`, `fit-settings.ts`, `fit-view.tsx`) using additive serde fields (`#[serde(default)]` / `skip_serializing_if`) so existing v1 and v2 jobs stay backward-compatible, and render all new gene checkboxes and policy badges strictly inside the existing zero-scroll Evolution Cockpit (`docs/plans/mockups/studio-genetic-optimization/3.html`) without breaking its `<= 800px` (`1280×800`) and `<= 900px` (`1440×900`) desktop height budgets. (2026-12-17)
2. **Exact `MaximumReturnPolicy` and unclassified-round semantics in training and holdout:** Unwrap and re-bind `emotiona-maximum-return-math` inside the canonical patcher and score all 4 policies deterministically in both GA training and `HoldoutEvaluator`:
   - `HardStop` (default): stops immediately at `cap`; every settled round is eligible.
   - `CappedContinuation`: plays to completion, credits `min(raw, cap)`, and records `clipped` count.
   - `NaturalLimit`: scores uncapped `u128` totals (`totalUnits`, `sumSqUnits`) and records `overLimit` and `maxPayout`.
   - `PoolExclusion`: computes candidate RTP and hit rate over **pool-eligible rounds** (`eligibleRounds`, matching what Generate will retain), records `excluded` count, and rejects trials with `eligibleRounds == 0`.
   - Track `StepLimit` / `GridRepeatLimit` unclassified attempts explicitly (`unclassified`) and reject any trial with `unclassified > 0` as `IncompleteNaturalEvidence` so unsafe configurations never rank or become eligible for Apply. (2026-12-17)
3. **Constraint-preserving canonical patching for non-line awards, Grid Effects weights, and Free Spins rules:** Respect all paytable bounds/increments/ties/monotonicity on `win_rules` `rule.awards`, symbol weight locks/bounds and `grid_effects::Config::normalize` on `GridEffects` refill weights, and `free_spins::Config::validate` + `WinRules::normalize_with_multiplier` overflow checks on Free Spins rule edits. Verify byte-identical `math_hash` parity between Rust `snapshot_for(&genome)` and Studio `linesAuthoringJson`. (2026-12-17)
4. **Contextual inspector shortcuts target matching composable v2 scopes:** Enable `"Fit this paytable row"`, `"Fit this reel"`, and `"Fit arrangement"` in [paytable-inspector.tsx](../../apps/studio/src/studio-preview/paytable-inspector.tsx) and [reel-inspector.tsx](../../apps/studio/src/studio-preview/reel-inspector.tsx) whenever the draft supports that gene family (regardless of Free Spins, Win Rules, Ways/Clusters, Grid Effects, or Maximum Return policy), opening Optimize with the matching composable scope pre-selected. (2026-12-17)

## Slices

### Slice 1: `MaximumReturnPolicy` support and unclassified-attempt accounting in `lines-optimizer-v2`

- **Status:** in progress
- **Merge:** on green
- **Depends on:** studio-genetic-optimization/4

Picked for a build by the user on Dec 17, 2026.

Merge condition (user, 2026-12-17): "Slices are approved for merge on green; make sure mockups are followed."

**Outcome** Unblock `CappedContinuation`, `NaturalLimit`, and `PoolExclusion` in `crates/emotiona-contract/src/optimization/` (`genome.rs`, `genetic.rs`, `mod.rs`) and `crates/emotiona-api/OPTIMIZATION.md` so both GA training and `HoldoutEvaluator` unwrap/re-bind `emotiona-maximum-return-math`, compute policy-accurate RTP/hit/variance metrics, and explicitly track `clipped`, `overLimit`, `excluded`, `unclassified`, and `maxPayout`.

**Changes for members** Backend contract capability preparing `lines-optimizer-v2` for all four Maximum Return policies while preserving 100% backward compatibility with Hard Stop v1 and v2 inputs/reports.

The slice covers:

- **Canonical `emotiona-maximum-return-math` patching** in `crates/emotiona-contract/src/optimization/genome.rs`: unwrap outer `MaximumReturnPolicy` before patching inner layers (`lines`, `independent`, `win-rules`, `free-spins`, `topology`, `grid-effects`) and re-bind canonically, verified by `snapshot_for(&genome)` and `math_hash` parity tests.
- **Policy-aware training & holdout metrics** in `crates/emotiona-contract/src/optimization/genetic.rs` and `mod.rs`: add additive serde-default telemetry fields (`eligibleRounds`, `clipped`, `overLimit`, `excluded`, `unclassified`, `maxPayout`) to candidate/holdout metrics; score `PoolExclusion` over `eligibleRounds` (rejecting `eligibleRounds == 0`), `NaturalLimit` over uncapped `u128` totals, and `CappedContinuation` over credited totals; reject trials with `unclassified > 0` (`StepLimit` / `GridRepeatLimit`) as `IncompleteNaturalEvidence`; keep `lines-optimizer-v1` untouched for legacy compatibility.
- **API contract docs** in [OPTIMIZATION.md](../../crates/emotiona-api/OPTIMIZATION.md): document policy metrics and unclassified-attempt handling for `lines-optimizer-v2`.

**Verify** Run `cargo test -p emotiona-contract`, `cargo test -p emotiona-api`, and `corepack pnpm check`, including deterministic replay and holdout tests for `CappedContinuation`, `NaturalLimit`, `PoolExclusion` (including all-excluded rejection), and `GridRepeatLimit`/`StepLimit` unclassified rejection.

### Slice 2: Non-line Win Rules (`Ways`/`Clusters`/`Topology`), Grid Effects refill weights, and Free Spins rule genes

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 17, 2026.

Merge condition (user, 2026-12-17): "Slices are approved for merge on green; make sure mockups are followed."

**Outcome** Extend `lines-optimizer-v2`'s composable `GeneSpace`, `CompactGenome`, mutation/crossover/repair operators, and canonical math patcher to co-evolve non-line Win Rules / Ways / Clusters / Topology `rule.awards`, Grid Effects `refill` (and opt-in `Collect` coin) weights, and opt-in Free Spins rules (`initialSpins`, `retriggerSpins`, `initialMultiplier`, `multiplierIncrement`).

**Changes for members** Every major Studio 1.x mechanic—Ways, Clusters, custom Topology layouts, Scatters, Grid Effects cascades/respins, and Free Spins spin/multiplier rules—becomes first-class optimizable DNA inside `lines-optimizer-v2` with exact constraint preservation and `snapshot_for(&genome)` verification.

The slice covers:

- **Non-line `rule.awards` genes** in `crates/emotiona-contract/src/optimization/genome.rs` and `genetic.rs`: support bounded, increment-aligned, order-preserving mutations on scatter, count, ways, and cluster awards inside `WinRules` (`evaluatorVersion: 4 | 6`), re-normalizing `WinRules` canonically.
- **Grid Effects & Free Spins rule genes** in `crates/emotiona-contract/src/optimization/genome.rs` and `genetic.rs`: support `GridEffects` `refill` weights (honoring symbol weight locks/bounds and `grid_effects::Config::normalize`), opt-in `Collect` coin weights, and opt-in `FreeSpins` integer bounds (`initialSpins`, `retriggerSpins`, `initialMultiplier`, `multiplierIncrement`, validated through `free_spins::Config::validate` and `WinRules::normalize_with_multiplier`).
- **Worker & checkpoint compatibility** in `crates/emotiona-api/src/jobs/optimizer.rs`: ensure `prepare`, checkpoint reservation sizing, and `/progress?since=<gen>` handle the expanded `CompactGenome` cleanly within ephemeral and durable byte limits.

**Verify** Run `cargo test -p emotiona-contract`, `cargo test -p emotiona-api`, and `corepack pnpm check`, including Rust-to-Studio `math_hash` parity tests across Ways, Clusters, Scatter Win Rules, Grid Effects cascades/collects, and Free Spins rule mutations combined with all four Maximum Return policies.

### Slice 3: Studio policy diagnostics, extended gene toggles, and Inspector Fit shortcuts

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2

Picked for a build by the user on Dec 17, 2026.

Merge condition (user, 2026-12-17): "Slices are approved for merge on green; make sure mockups are followed."

**Outcome** Wire the new `MaximumReturnPolicy` support and extended gene families into Studio's Optimize client and Evolution Cockpit—preserving `studio-genetic-optimization`'s approved zero-scroll layout (`docs/plans/mockups/studio-genetic-optimization/3.html`)—and unblock contextual Paytable and Reels inspector Fit buttons for all real-game drafts.

**Changes for members** Designers can optimize any Studio 1.x game (regardless of Maximum Return policy, Ways/Clusters/Topology, Grid Effects, or Free Spins) directly from Optimize or from Paytable/Reels inspector shortcuts, toggle `Win rule awards`, `Grid refill weights`, and `Free Spins rules` in `Tuning`, inspect exact diffs and `Clipped` / `Excluded` / `Unclassified` diagnostics in `Candidate`, and apply verified results in one undoable revision.

The slice covers:

- **Unblocked Studio client & verification** in [fit-settings.ts](../../apps/studio/src/studio-preview/fit-settings.ts), [fit-candidate.ts](../../apps/studio/src/studio-preview/fit-candidate.ts), [fit-service.ts](../../apps/studio/src/studio-preview/fit-service.ts), and [fit-session.ts](../../apps/studio/src/studio-preview/fit-session.ts): remove the `maximumReturnPolicy` block in `fitBlockReason` for `lines-optimizer-v2`; build and validate `ruleAwards`, `gridRefillWeights`, and `freeSpinsRules` gene scopes; decode additive policy telemetry (`eligibleRounds`, `clipped`, `overLimit`, `excluded`, `unclassified`, `maxPayout`); and reconstruct + verify candidate `mathHash` before enabling Apply.
- **Additive Evolution Cockpit UI** in [fit-view.tsx](../../apps/studio/src/studio-preview/fit-view.tsx) and [fit.css](../../apps/studio/src/studio-preview/fit.css): expose conditional gene checkboxes (`Win rule awards`, `Grid refill weights`, `Free Spins rules`) inside the existing `Tuning` rail when the draft supports them; display the active Maximum Return policy badge and nonzero `Clipped` / `Excluded` / `Unclassified` counts in `Candidate` and Holdout readouts; display before → after diffs for non-line awards, refill weights, and Free Spins rules; preserve zero desktop vertical scroll (`<= 800px` at `1280×800`, `<= 900px` at `1440×900`) and `>= 44px` phone touch targets matching `docs/plans/mockups/studio-genetic-optimization/3.html`.
- **Contextual Inspector shortcuts** in [paytable-inspector.tsx](../../apps/studio/src/studio-preview/paytable-inspector.tsx) and [reel-inspector.tsx](../../apps/studio/src/studio-preview/reel-inspector.tsx): enable `"Fit this paytable row"`, `"Fit this reel"`, and `"Fit arrangement"` for all supported real-game drafts, pre-selecting the matching composable scope when opening Optimize.

**Verify** Run `corepack pnpm check`, unit tests in `fit-session.test.ts`, `fit-view.test.tsx`, `paytable.test.tsx`, and `reels.test.tsx`, and Playwright E2E checks across `PoolExclusion`, Ways/Clusters, Grid Effects, Free Spins rules, inspector shortcuts, and zero-scroll desktop (`1280×800`, `1440×900`) + `390px` phone regressions against the approved Evolution Cockpit mockup.
