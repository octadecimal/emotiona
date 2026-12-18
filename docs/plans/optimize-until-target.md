# Optimizer indefinite GA until target threshold

**Status:** active

Extends [Studio Genetic Optimization & Evolution Cockpit](studio-genetic-optimization.md) and [Real-game optimization extensions](optimize-real-games.md) (`lines-optimizer-v2`) to support an **Until target** mode that evolves continuously until a candidate is verified within editable RTP and hit-rate target thresholds (or until the user requests **Stop & verify** or a soft safety ceiling is reached).

[Planning index](../plans.md) · [Studio Genetic Optimization & Evolution Cockpit](studio-genetic-optimization.md) · [Real-game optimization extensions](optimize-real-games.md) · [Studio game optimization](studio-optimize.md)

**Goal** Allow `lines-optimizer-v2` to run in an indefinite **Until target** mode with editable per-metric tolerances (default `±0.20pp` RTP and `±0.50pp` hit rate, smartly gated by scope and priority), a sequential 3-stage verification funnel (training evolution, `16,384`-round quick screen with training seed rotation on overfits and adaptive fine-tune training bump, and chunked deep confirmation up to `256,000` rounds with futility pruning), bounded checkpoint storage, graceful **Stop & verify** + soft safety cap (`15 min` / `5,000` generations, editable up to `60 min` / `25,000` generations) + ~60s client-polling heartbeat protection, and Evolution Cockpit UI integration preserving zero desktop vertical scroll.

## Why

1. **Fixed generation budgets stop either too early or too late:** `Quick` (16 gens), `Standard` (24 gens), and `Deep` (40 gens) force designers to guess a generation budget up front, stopping short of target on hard multi-gene drafts or burning extra time on easy ones.
2. **Tight RTP tolerances (`±0.10pp`) cannot be trusted on small samples:** On sampled games like `Orchard Free Spins` (payout SD `~2.58×`), `512` training rounds carry `±11pp` SE and `16,384` holdout rounds carry `±2.0pp` SE. Stopping on raw training metrics overfits the training seed bank, while stopping on a single 16k holdout draw admits lucky false positives.
3. **Long runs need anti-stagnation, bounded state, and graceful termination:** Linear annealing over a fixed generation count stalls if extended indefinitely, unbounded `eval_cache` / `generations` checkpoints breach the `12 MiB` reservation cap, `Cancel` discards all progress, and abandoned browser tabs must not hold VPS worker slots indefinitely.

## Decisions

1. **Scope- and priority-aware editable tolerances (`±0.20pp` RTP / `±0.50pp` Hit default):** Add optional additive `targetStop` (`rtpTolerancePpm`, `hitTolerancePpm`, `confirmRounds`) to `GeneticConfig` and `GeneticPreset::UntilTarget`. Default RTP tolerance to `2,000 ppm` (`±0.20pp`, editable `0.01–5.00pp`) when `targetRtp` is present and `priority.rtp > 0`, and hit tolerance to `5,000 ppm` (`±0.50pp`, editable `0.05–5.00pp`) when `priority.hit > 0` and the active scope can actually affect hit rate (auto-disabling hit gating on award-only scopes). Preserve byte-identical serialization and behavior for all fixed-budget presets when `targetStop` is `None`. (2026-12-17)
2. **Sequential 3-stage confirmation funnel with training seed rotation & adaptive fine-tuning:** On `Method::Exact` drafts, stop immediately when exact metrics satisfy the tolerance. On `Method::Sampled` drafts, evolve on training seeds with cyclical 24-generation annealing waves and 16-generation stagnation restarts; screen promising unscreened archive leaders on fresh `holdoutRounds` (`16,384`) seeds salted by check count; reject training overfits whose 95% CI excludes the target band and rotate training seeds (`training_epoch`) to break overfitting; bump training rounds (up to `4×`, max `4,096`) when screening lands close (`±1.5pp` RTP / `±2.0pp` Hit); and promote passing finalists to chunked (`32,000`-round) deep confirmation up to `confirmRounds` (`256,000` default) with per-chunk 95% CI futility pruning. Stop with `StopReason::TargetReached` only once deep confirmation satisfies the tolerance. (2026-12-17)
3. **Bounded checkpoints, graceful `Stop & verify`, soft safety caps, and client heartbeat:** Cap `GeneticCheckpoint` `eval_cache` (`2,048`), `checked_hashes` (`512`), `screened_archive` (`32`), and compacted `generations` (`64`, preserving Gen 0, breakthroughs, and recent tail) so long runs stay well within the `7 MiB` ephemeral / `12 MiB` durable reservations. Add `POST /api/generation/jobs/{id}/stop` (`stop_requested` flag), `StopReason::UserStopped`, `StopReason::SafetyLimit`, soft safety caps (`5,000` gens / `900s` default, editable up to `25,000` gens / `3,600s`) that always finalize through holdout verification with `state = "succeeded"`, and a 60-second client-polling heartbeat in `Checkpoints` so closed browser tabs gracefully finish and release VPS worker slots. (2026-12-17)
4. **Zero-scroll Cockpit integration:** Present `Until target` as a 4th preset card in the Tuning right-rail with compact inline RTP/Hit tolerance controls, add a translucent target tolerance zone around the 2D Swarm crosshair, replace fixed-budget progress with live generation / ΔRTP / ΔHit / confirmation-stage status, and expose `Stop & verify` beside `Cancel` in the Command Strip without increasing desktop height (`<= 800px` at `1280×800`, `<= 900px` at `1440×900`). (2026-12-17)

## Slices

### Slice 1: Indefinite GA engine, 3-stage confirmation funnel, and bounded checkpoints

- **Status:** in progress
- **Merge:** on green
- **Depends on:** optimize-real-games/3

Extend `crates/emotiona-contract/src/optimization/` (`mod.rs`, `genetic.rs`) with additive `TargetStopConfig`, `GeneticPreset::UntilTarget`, `StopReason::{TargetReached, UserStopped, SafetyLimit}`, cyclical annealing + stagnation restarts, 3-stage verification funnel (training → `16k` screen with training seed rotation & adaptive fine-tune bump → chunked `32k` deep confirmation with 95% CI futility pruning), `screened_archive` preservation across seed rotations, bounded checkpoint compaction (`eval_cache`, `checked_hashes`, `generations`), and deterministic `step` / `finalize_holdout` / `report` semantics with comprehensive Rust tests.

Rules:

- Preserve byte-identical serialization, determinism, and behavior for all fixed-budget `lines-optimizer-v2` and `lines-optimizer-v1` jobs when `targetStop` is `None`.
- Keep all GA decisions, seed rotations, screen salts, chunked deep confirmations, and checkpoint compactions 100% deterministic (independent of wall-clock timing or batch boundaries).
- Bound `GeneticCheckpoint` size so runs up to `25,000` generations stay safely under the `7 MiB` / `12 MiB` reservation caps.

### Slice 2: API graceful `/stop`, client heartbeat, SQLite migration, and Studio client contract

- **Status:** authorized on Dec 17, 2026
- **Merge:** on green
- **Depends on:** Slice 1

Extend `crates/emotiona-api/src/jobs/` (`retention.rs`, `store.rs`, `worker.rs`, `optimizer.rs`, `mod.rs`, `OPTIMIZATION.md`) with `generation_jobs` schema migration (`stop_requested` column and `lines-optimizer-v2` early-success `CHECK`), `POST /api/generation/jobs/{id}/stop`, 60-second client-polling heartbeat tracking via `auth.now_secs()`, soft safety-cap graceful finalization into holdout verification, confirmation telemetry on `/progress`, and Studio client updates (`fit-settings.ts`, `fit-service.ts`, `fit-session.ts`) supporting `until-target`, scope-aware default thresholds, `stopFit`, deep-confirmed `holdoutMetrics.rounds` decoding, and progress-driven client watchdogs.

Rules:

- Never discard progress on soft safety cap, `/stop`, or heartbeat expiry in `until-target` mode: always run final holdout verification and publish a valid `GeneticReport` with `state = "succeeded"`.
- Keep `/progress` permit-free and owner/digest-verified, refreshing the client heartbeat without acquiring `run_limit`.

### Slice 3: Evolution Cockpit `Until target` UI, Swarm target zone, and verification

- **Status:** authorized on Dec 17, 2026
- **Merge:** on green
- **Depends on:** Slice 2

Update `apps/studio/src/studio-preview/` (`fit-view.tsx`, `fit.css`, `evolution-timeline.ts`) and test suites (`fit-genetic.test.ts`, `fit-session.test.ts`, `fit-view.test.tsx`, `apps/studio/e2e/studio-genetic-optimization.spec.ts`) with the `Until target` preset card, editable scope/priority-aware RTP & Hit tolerance controls, Custom safety-cap & deep-confirm knobs, Command Strip `Stop & verify` button, live ΔRTP / ΔHit / confirmation status, translucent Swarm target tolerance box, and distinct `Target reached` / `Stopped` / `Safety cap` banners.

Rules:

- Preserve zero desktop vertical scroll (`<= 800px` at `1280×800`, `<= 900px` at `1440×900`) and `>= 44px` phone touch targets.
- Auto-disable Hit Rate target gating on award-only scopes where hit rate cannot change, with clear UI disclosure.
