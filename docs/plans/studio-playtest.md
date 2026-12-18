# Studio Interactive Playtest

**Status:** proposed

Proposed on Dec 17, 2026 from brainstorming and visual design review (`playtest@1`, approved Dec 17, 2026). All three slices are approved for `Merge: on green` once planned and picked by the build coordinator.

[Planning index](../plans.md) · [Studio 1.x design](../studio-design/README.md) · [Studio workspace and integration](studio-shell.md) · [Studio features and round state](studio-features.md) · [Studio analysis](studio-analysis.md) · [Studio Generation live demo dashboard](generation-demo-dashboard.md)

**Goal** Give Studio 1.x designers an impressive, zero-scroll desktop and phone-ready **Interactive Playtest ("Spin it yourself")** workspace reachable from any stage, where they can sit down with a virtual `1×`-unit bankroll, click **Spin** or **Auto-Spin** against either **Natural** game rules or a complete **Final Weighted Pool**, feel real reel pacing, dry spells, near-misses, Free Spins, and Grid Effects cascades, watch their live session distribution converge onto expected gold markers, and inspect any spin's exact deterministic `seeded-v1` event trace—without ever touching generation evidence or pool weights.

## Why

Studio 1.x already lets designers paint manual test grids, step through single-seed traces in [FeatureTest](../../apps/studio/src/studio-preview/feature-test.tsx) and [RoundPlayer](../../apps/studio/src/round-player/player.tsx), and inspect simulated bankroll curves in [Analyze → Sessions](../../apps/studio/src/analysis/sampling-view.tsx). However, designers cannot sit down and interactively spin their own game before exporting to feel cadence, variance, dry spells, near-miss tension, and bonus frequency—nor compare how their **Natural** rules feel versus a fitted **Final Weighted Pool**.

Meanwhile, Studio's live-demo showcase standard (established by Optimize convergence and the [Generate live demo cockpit](generation-demo-dashboard.md)) demonstrates real Rust math with immediate visual craft, crisp dark/mint/gold/lavender aesthetics, and strict mathematical honesty.

## Decisions

1. **Dedicated header-level Playtest workspace with stage shortcuts (Dec 17, 2026):** Mount Interactive Playtest as a full-canvas workspace view reachable from the Studio header bar from any stage (preserving the canonical 6-stage pipeline `Game → Targets → Optimize → Generate → Analyze → Export` and the 6-tab phone bottom toolbar). Returning via `← Back to <Stage>` preserves the active stage's `<Activity>` state. Add contextual shortcuts from `Game`, `Generate`, `Analyze → Sessions`, and `Export`.
2. **Context-smart `Natural | Final Pool` source model with divergence & coverage guardrails (Dec 17, 2026):**
   - Opening Playtest from `Game`, `Targets`, or `Optimize` defaults to **Natural (Current Draft)**; opening from `Generate`, `Analyze`, or `Export` with a complete retained run defaults to **Final Pool (Selected Run)** (falling back to **Natural** with a clear notice if no run exists or the pool is provisional).
   - When the current draft's `mathHash` matches the selected run, show a clean 2-pill switch (`Natural` | `Final Pool`). Only when the draft diverges from the selected run does a third pill (`Frozen Run · Natural`) appear alongside a divergence notice, enabling apples-to-apples Natural-vs-Final comparison on the frozen run while still letting designers spin their edited draft.
   - Final Pool playtest requires complete probability coverage (`missing_probability == 0`); provisional pools keep **Final Pool** disabled with the exact missing percentage and a shortcut back to `Generate` (never silently renormalizing).
   - Switching source, switching runs, or changing draft math always starts a fresh playtest session (resetting spin index, bankroll, and realized telemetry so mixed distributions never blend on one curve).
3. **Tactile math-cabinet pacing, automatic feature choreography, and Auto-Spin stop conditions (Dec 17, 2026):**
   - Drive every visual frame strictly from deterministic `seeded-v1` events with staggered left-to-right reel column settle (`1×`, `2×`, `Turbo`), glowing SVG payline traces over Studio's vector symbol glyphs, subtle 2-scatter near-miss anticipation halo, and automatic playback choreography for **Free Spins** (sub-spins, multiplier progression, retriggers, hard-cap notices) and **Grid Effects** (mystery reveals, cascades, respins, held/sticky cell locks) with **Skip** controls.
   - Provide **Spin** (`1×`, Spacebar; clicking mid-spin snaps to settled result) and **Auto-Spin** (`10 / 25 / 50` or `Stop`) with toggleable stop conditions (**Stop on Feature** enabled by default, **Stop ≥ threshold**, and **Stop at 0× balance**).
   - Offer opt-in subtle Web Audio chimes (off by default, unlocked on user click) and instant settle with zero blocking animations under `prefers-reduced-motion: reduce`.
4. **Approved visual specification and live-demo feel (Dec 17, 2026):** Match the approved `playtest@1` study (`docs/plans/mockups/studio-playtest/2.html` and `3.html`) across desktop (`<= 800px` zero-scroll cockpit at `1280×800`), compact (`728px`), and phone (`390px`, `>= 44px` touch targets, full-width `46px` thumb Spin button, 3-column Auto grid). Include `1×`-unit virtual bankroll (`50× / 100× / 250× / 500×`), clickable Cumulative Net SVG trajectory with drawdown and purple/gold feature/big-win dots, 4-KPI Feel Deck (Realized RTP vs Expected, unambiguous Hit `>0×` & Profit `>1×`, Dry Spell `<1×`, Bonus Cadence), live **Observed vs. Expected mix** convergence bars with gold expected markers, clickable Recent Spins heat ribbon, and an in-rail `seeded-v1` Spin Event Inspector (`RoundPlayer` integration).

## Proposed architecture and shared contracts

- **Strict evidence isolation & deterministic seeding (`emotiona-playtest-v1`):**
  - Derive each paid spin's seed via SHA-256 domain separation: `SHA-256("emotiona-playtest-v1\0" || session_seed[32] || spin_index_be_u32)`. This is disjoint from generation discovery seeds and `emotiona-analysis-sampling-v1`.
  - Playtest endpoints are strictly read-only with respect to generation jobs, checkpoints, discovery evidence, and pool weights. Session history or virtual bankroll never influences future spin probabilities.
- **Backend HTTP endpoints (Slice 1):**
  - `POST /api/studio/playtest/natural` (live draft): accepts `{ draft, sessionSeed, startIndex, count, rules }` (`1 <= count <= 25`, `stepLimit <= 4096`), resolves the draft via `resolve_lines`, runs `play_resolved_round_bounded` for `startIndex..startIndex + count` under `state.run_limit` and `MAX_RESPONSE_BYTES`, and returns `{ version: 1, source: "natural-draft", snapshotId, sessionSeed, startIndex, rounds: [{ index, seedTag, round, featureEntries }] }` with `Cache-Control: private, no-store`.
  - `POST /api/generation/jobs/{id}/playtest` (authorized, digest-bound retained run): accepts `{ owner, inputDigest, resultDigest, source: "natural" | "final", sessionSeed, startIndex, count }` (`1 <= count <= 25`), verifies account ownership and `confirm_analysis_artifacts`, and:
    - for `source: "natural"`, executes `play_resolved_round_bounded` against the run's frozen snapshot;
    - for `source: "final"`, builds the verified `Pool`, rejects incomplete coverage (`!pool.missing_probability().is_zero()`) with `SampleUnavailable`, draws each spin via `run.sample(&pool, spin_seed)`, and replays its full `GeneratedRound` via `run.replay_bounded`—returning `{ version: 1, source, inputDigest, resultDigest, sessionSeed, startIndex, rounds: [{ index, seedTag, round, featureEntries, poolOutcome?: { ordinal, payout, bucketProbability } }] }`.
  - Enforce aggregate event/response byte caps per batch (returning clear `422` errors if a round exceeds step, grid-repeat, or ledger limits).
- **Frontend Studio integration (Slices 2 & 3):**
  - Add an `apps/studio/src/playtest/` module (`client.ts`, `session.ts`, `cabinet.tsx`, `telemetry.tsx`, `inspector.tsx`, `playtest-view.tsx`, `playtest.css`).
  - Extend [StudioShell](../../apps/studio/src/studio-preview/shell.tsx) and [EditorProps](../../apps/studio/src/studio-preview/registry.ts) with an optional Playtest workspace toggle (`▶ Playtest` in the header bar; `openPlaytest(options)` passed to stage editors) that hides the active stage inside `<Activity mode="hidden">` while Playtest is open so editor state and scroll position survive round-trips cleanly.
  - Decode every returned round through existing `readPlayback` / `readSeededRound` boundary validators in [apps/studio/src/round-player/source.ts](../../apps/studio/src/round-player/source.ts), checking `snapshotId === mathHash` for live drafts and `inputDigest` / `resultDigest` for retained runs.
  - Support small lookahead batching (e.g. fetching 1 round for manual Spin or up to 10 rounds at a time during Auto-Spin) with `AbortController` cancellation on Stop, Reset, Source switch, or Exit so in-flight responses from a superseded session can never commit.

## Slices

All three slices form a clean serial chain (Slice 1 backend contracts → Slice 2 Playtest workspace & Live Math Cabinet → Slice 3 Bankroll telemetry, Live Mix Convergence, Spin Inspector & phone E2E).

### Slice 1: Deterministic Playtest backend endpoints and Studio contracts

- **Status:** in progress
- **Merge:** on green
- **Depends on:** studio-analysis/2, studio-features/4

Picked for a build by the user on Dec 17, 2026.

**Outcome** Rust HTTP endpoints and typed TypeScript decoders serve deterministic, digest-verified `seeded-v1` playtest rounds (single or batched up to 25 spins) from live drafts, frozen run snapshots, and complete weighted Final Pools without touching generation evidence or pool weights.

The slice covers:

- Add `emotiona-playtest-v1` SHA-256 per-spin seed derivation and `POST /api/studio/playtest/natural` (live `LinesDraft` execution via `resolve_lines` + `play_resolved_round_bounded`) in `crates/emotiona-api/src/seeded_round.rs` (or a dedicated `crates/emotiona-api/src/playtest.rs`).
- Add `POST /api/generation/jobs/{id}/playtest` in `crates/emotiona-api/src/jobs/` (reusing `check_owner`, `confirm_analysis_artifacts`, `verified.frozen_run()`, `run.build_pool`, `run.sample`, and `run.replay_bounded`) for `source: "natural" | "final"`, rejecting incomplete Final Pools with `SampleUnavailable`, attaching optional `poolOutcome` provenance (`ordinal`, `payout`, `bucketProbability`), and enforcing batch (`1..=25`), step, repeat, and response-size budgets.
- Add strict TypeScript client + boundary decoder in `apps/studio/src/playtest/client.ts` validating `snapshotId === mathHash` (for live drafts), `inputDigest` / `resultDigest` + owner (for retained runs), and decoding each round through `readPlayback({ protocol: "seeded-v1", ... })`.
- Uphold Decision 2's coverage and isolation invariants (read-only against generation stores; never renormalizing incomplete pools).

**Verify**

- Rust unit & integration tests covering: deterministic reproducibility for identical `(sessionSeed, startIndex, count)` across both endpoints; exact domain separation from `emotiona-analysis-sampling-v1`; Free Spins, retriggers, Grid Effects, and maximum-return policies; incomplete Final Pool rejection (`422`); wrong-owner / stale-digest rejection; batch size bounds; and confirming generation job artifacts/weights are byte-identical before and after playtest requests.
- TypeScript unit tests in `apps/studio/src/playtest/client.test.ts` validating boundary rejection of mismatched `mathHash` / digests / truncated rounds.
- `corepack pnpm check` passes.

### Slice 2: Playtest workspace shell, Live Math Cabinet, and feature choreography

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1, generation-demo-dashboard/4

Picked for a build by the user on Dec 17, 2026.

Mockup: [mockups/studio-playtest/2.html](mockups/studio-playtest/2.html)

**Outcome** Designers can open **Interactive Playtest** from the Studio header bar or contextual stage shortcuts (`Game`, `Generate`, `Analyze → Sessions`, `Export`), switch cleanly between `Natural` and `Final Pool` (plus `Frozen Run · Natural` when a draft diverges), and interactively spin or auto-spin an illuminated 5×3 reel cabinet with full Free Spins and Grid Effects choreography.

**Changes for members** A new **Playtest** action in the Studio header (and shortcuts in `Game`, `Generate`, `Analyze → Sessions`, and `Export`) opens an interactive spin cabinet where you can test your game's Natural rules or complete Final Pool with manual Spin, Auto-Spin, Free Spins/Grid Effects playback, speed controls, and opt-in chimes.

The slice covers:

- Implement Decisions 1, 2, 3, and 4's shell, command strip, and cabinet surfaces matching [mockups/studio-playtest/2.html](mockups/studio-playtest/2.html) (copying its CSS layout, spacing, tokens, typography, and interaction states at desktop `1280×800`, `728px`, and `390px` phone widths).
- Extend [StudioShell](../../apps/studio/src/studio-preview/shell.tsx) and [registry.ts](../../apps/studio/src/studio-preview/registry.ts) with the header `▶ Playtest` trigger (preserving the 6-stage nav and 6-tab phone bottom toolbar) and `openPlaytest(options)` in `EditorProps`, mounting Playtest alongside hidden `<Activity>` stages so returning via `← Back to <Stage>` preserves editor state.
- Build the Playtest Command Strip (live status beacon, context-smart `Natural | Final Pool` switch + conditional `Frozen Run · Natural` pill when `mathHash` diverges, run chip, deterministic session seed chip + `New seed`, `1× / 2× / Turbo` speed pills, opt-in Web Audio chime toggle off by default, and divergence/incomplete-pool notice banners with `Generate` shortcut).
- Build the Live Math Cabinet (`apps/studio/src/playtest/cabinet.tsx`): 5×3 illuminated reel grid using [SymbolGlyph](../../apps/studio/src/studio-preview/symbol-glyph.tsx), staggered column drop settle, animated glowing SVG payline overlays, 2-scatter near-miss anticipation halo, automatic **Free Spins** (sub-spin counter, multiplier badge, retrigger callout, hard-cap notice) and **Grid Effects** (mystery, cascade, respin, `HELD` / `DROP` badges) choreography with **Skip feature**, Outcome & Rule Breakdown chips, primary **Spin · 1×** (Spacebar; click mid-spin snaps to settled frame), and **Auto-Spin** (`10 / 25 / 50`, `Stop`, lookahead batching with `AbortController`, and stop conditions for Feature entry, big-win threshold, and 0× balance).
- Respect `prefers-reduced-motion: reduce` (instant settle, no drop/pulse/trace animations) and reserve the right-rail slot cleanly for Slice 3's telemetry/inspector deck.
- Capture side-by-side implementation vs. [mockups/studio-playtest/2.html](mockups/studio-playtest/2.html) screenshots at desktop (`1280×800`) and phone (`390px`) widths in the PR description (explicitly noting the right-rail telemetry placeholder until Slice 3 lands).

**Verify**

- Component & hook tests (`apps/studio/src/playtest/cabinet.test.tsx`, `shell.test.tsx`) covering stage-preserved round-trip, default source selection by launch stage, divergence third-pill appearance, incomplete-pool Final disablement, Auto-Spin stop-on-feature & abort on source/seed change, Free Spins & Grid Effects step playback, and reduced-motion immediate settlement.
- `corepack pnpm check` and targeted Playwright Studio flow checks pass.

### Slice 3: Virtual bankroll, Session Feel telemetry, live mix convergence, Spin Inspector, and phone E2E

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2

Picked for a build by the user on Dec 17, 2026.

Mockup: [mockups/studio-playtest/3.html](mockups/studio-playtest/3.html)

**Outcome** The Playtest right rail delivers live virtual bankroll tracking, clickable Cumulative Net trajectory, Feel & Cadence KPIs, Observed-vs-Expected payout mix convergence bars, Recent Spins heat ribbon, and an in-rail `seeded-v1` Spin Event Inspector, completing exact visual parity with the approved mockup across desktop (`<= 800px` zero-scroll at `1280×800`) and phone (`390px`) viewports.

**Changes for members** Interactive Playtest now tracks your `1×`-unit virtual bankroll, live net curve, dry spells, bonus cadence, and live Observed-vs-Expected payout mix convergence as you spin, and lets you click any past spin dot or pill to step through its full deterministic `seeded-v1` event trace.

The slice covers:

- Implement the Session Feel & Spin Inspector rail matching [mockups/studio-playtest/3.html](mockups/studio-playtest/3.html) (Decision 4), keeping both views inside one rail switcher (`Session | Inspect Spin`).
- **Virtual Bankroll (`1×` wager units):** Configurable starting bankroll (`50×`, `100×`, `250×`, `500×`), live Balance, Net return, Paid spins, Max drawdown (exact `bigint` micro-unit math—no floating-point drift), `Reset` action, and continuous net tracking by default (respecting the `Stop at 0× balance` checkbox).
- **Live Cumulative Net SVG Trajectory:** Animated curve with `0×` dashed reference line, positive/negative area tint, peak-drawdown tracking, and clickable lavender (Feature) / gold (big-win) markers that jump straight to `Inspect Spin` for that round.
- **Feel & Cadence KPI Deck:** Realized RTP (with Expected Final or Natural reference), unambiguous `Hit (>0×) · Profit (>1×)`, `Dry spell (<1×)` (current + max + best profit run), and `Bonus cadence` (entries + `1 in N` rate + best round).
- **Observed vs. Expected Mix Convergence Bars:** 5 compact range columns matching the active game's payout bands with mint observed fill racing toward gold Expected markers (switching between Final Pool expected probabilities and Natural enumerated/estimated markers when available, or clearly labeling unavailable Natural markers without inventing estimates).
- **Recent Spins Heat Ribbon & `seeded-v1` Spin Inspector:** Last 24 color-coded spin pills (`0`, hit, big win, `★` feature) plus full event-by-event trace inspection reusing [RoundPlayer](../../apps/studio/src/round-player/player.tsx) semantics (seed tag, source/pool bucket provenance, event deltas, variable scopes, and maximum-return policy) without leaving Playtest.
- **Desktop zero-scroll & phone ergonomics:** Verify `<= 800px` desktop height at `1280×800`, `>= 44px` touch targets and full-width `46px` Spin button at `390px` phone width, and capture full side-by-side implementation vs. [mockups/studio-playtest/3.html](mockups/studio-playtest/3.html) pairs in the PR.

**Verify**

- Unit tests (`apps/studio/src/playtest/session.test.ts`) verifying exact `bigint` bankroll/net/drawdown arithmetic, unambiguous Hit (`>0×`) / Profit (`>1×`) / Break-even (`=1×`) / Partial (`0–1×`) / Dry (`<1×`) classification, session reset isolation across source/draft changes, and convergence bucket counts.
- End-to-end Playwright spec (`apps/studio/e2e/studio-playtest.spec.ts`) covering: launching Playtest from `Game` (Natural live draft) and from `Analyze` after a completed run (Final Pool), running manual Spin + Auto-Spin with Stop-on-Feature on Orchard Free Spins, verifying Observed-vs-Expected bars and bankroll updates, clicking a spin pill to inspect its `seeded-v1` trace, verifying incomplete-pool Final disablement, and checking `390px` phone layout + `prefers-reduced-motion`.
- `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-playtest.spec.ts` pass.

## Risks

- **Server worker-slot contention during rapid Auto-Spin:** Auto-Spin fetches small deterministic batches (up to 10 spins per request, server cap 25) instead of hammering `/api` per frame, and cancels in-flight fetches immediately via `AbortController` on Stop, Reset, or source change.
- **Oversized Free Spins or cascade traces:** Bounded by existing `stepLimit: 4096`, grid-repeat limits, and `MAX_RESPONSE_BYTES`; batch endpoints return clear `422` errors without corrupting prior settled spins in the session.
- **Stale draft / run mismatch:** Every live-draft response verifies `snapshotId === mathHash` and every run-bound response verifies `inputDigest`, `resultDigest`, and account owner; editing the draft automatically invalidates any stale live-draft session before the next spin.
