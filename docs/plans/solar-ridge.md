# Emotiona Studio

**Status:** proposed

The user approved the initial design and requested a planning PR on 2026-12-14. Each slice below is proposed. The build records authorization when the user selects a slice.

[Planning index](../plans.md) · [Design packet](../solar-ridge/README.md) · [Product specification](../solar-ridge/product.md) · [Visual and interaction guide](../solar-ridge/style-guide.md) · [Reference runs](../solar-ridge/reference/runs.json)

**Goal** A viewer can create a game, explain why a draw budget falls short, test a change in generator odds, and reproduce the resulting pool from a file.

## Why

The Solar Ridge study retains 94,558 of the requested 100,000 seeds at a 110,000-draw budget. It fills the same quotas at that budget after changing the generator odds. The plan starts with exact Rust results, then gives viewers a way to see, inspect, replay, and explain the difference.

## Decisions

1. The first visit opens on Welcome, with a blank personal game path, the labeled Solar Ridge example, and the isolated Midnight Valley guided tour. The product specification governs conflicting preview copy. Confirmed 2026-12-14.
2. The initial demo uses synthetic slot math and original Emotiona replay files. It excludes wagering, reel gameplay, certification claims, and Bloom compatibility. Confirmed 2026-12-14.
3. Nx and the existing Cargo workspace organize the repository, with pnpm through Corepack and explicit Cargo targets. Rust owns the backend. The frontend uses React 19, Tailwind CSS, shadcn/ui, Radix, Hookstate, TanStack Router, and React Joyride. Confirmed 2026-12-14.
4. Frontend code and tests use strict TypeScript, type-aware linting, and validation at trust boundaries. Feature worktrees start isolated demos with separate ports and synthetic data. Confirmed 2026-12-14.

The [original design proposal](../solar-ridge/implementation-plan.md) records possible module and interface shapes. The slice gates below identify the choices that still need confirmation.

## Slices

### Slice 1: Deterministic Rust baseline

- **Status:** proposed

**Outcome** The existing `emotiona-core` crate fits or validates quotas, forecasts supply, and evaluates a full draw budget. It selects the earliest qualifying seeds, shuffles the retained pool deterministically, and computes candidate and retained metrics and all five export checks. Fixed quotas use the fitted profile for the volatility target.

**Verify** Use all three [reference runs](../solar-ridge/reference/runs.json) with their supplied thresholds. Check exact quotas, counts, half-stake totals, last fill, estimates, and shuffled prefixes, plus repeatability of the full order and consistency of intermediate fills. Cover invalid totals, positive quotas with zero probability, seed range overflow, empty denominators, rounding boundaries, and tolerances before display rounding. Run `cargo test --locked -p emotiona-core` and `corepack pnpm check`.

### Slice 2: Serve plans and runs

- **Status:** proposed
- **Depends on:** Slice 1
- **Gates:** Confirm the Rust service framework, request and response contract, numeric precision, versioning, and input and payload limits.

**Outcome** A Rust service validates planning and generation requests and exposes complete results and compact pre-swap playback data. The core owns math. Protocol conversion stays at the service boundary. A draw budget below the requested pool size yields a valid shortage result with actionable recovery guidance.

**Verify** Exercise the reference requests, malformed thresholds, unsupported versions, range overflow, recoverable failures, and a 90,000-draw budget for a 100,000-seed pool. Measure the size and latency of the 500,000-draw response and verify early and final playback events against the core output. Run the API tests and workspace checks.

### Slice 3: Welcome through Playback

- **Status:** proposed
- **Depends on:** Slice 2
- **Gates:** Confirm session lifetime and persistence, frontend build tooling, chart rendering for Playback, and browser-test tooling.

**Outcome** A viewer can create a blank personal game or open labeled Solar Ridge, edit targets, and generate directly into Playback. Playback supports pause, seek, speed, next event, and Skip to end without changing the run. New game gives a confirmation before discarding personal work. Slice 6 adds the export action to that confirmation, and Slice 9 adds the guided tour entry.

**Verify** Exercise first visit, blank name, example labels, stale or failed responses, successful and short runs, and reverse seeks against Rust results. Confirm Skip preserves the run and moves only the cursor. Wire the frontend checks into the Nx baseline and check the isolated preview at desktop and phone widths.

### Slice 4: Explain results and shortfalls

- **Status:** proposed
- **Depends on:** Slice 3

**Outcome** Overview shows the four summary cards, distribution, contribution, and convergence using the approved layout. Candidate shares and retained shares each use their own denominator. Viewers can tighten the budget, see per-bucket deficits, and recover by raising the budget or reducing the pool.

**Verify** Check the 100×+ values of 140 out of 500,000 candidates and 59 out of 100,000 retained seeds. Cover zero buckets, accessible data rows, count and share modes, both scales, and 5,442 missing seeds across seven buckets. Verify that the below-pool-budget case directs viewers to budget and pool edits.

### Slice 5: Inspect, swap, and undo

- **Status:** proposed
- **Depends on:** Slice 4

**Outcome** A viewer can open a payout bucket, filter candidates, look up a seed across buckets, and replay its draw. Rust validates same-bucket swaps. The UI records and can undo each swap and labels Playback as pre-swap.

**Verify** Find seed 50,430 paying 150× in the baseline. Confirm that valid swaps update the ordered IDs while preserving quotas and aggregate metrics, and that undo restores the exact order. Cover invalid pairs and make sure inspection and swap state track the current run.

### Slice 6: Check, export, and replay

- **Status:** proposed
- **Depends on:** Slice 5
- **Gates:** Confirm the bundle format, schema and engine compatibility policy, canonical serialization and fingerprint rules, and whether isolated foreign imports are read-only.

**Outcome** Checks shows observed values, targets, tolerances, and all five verdicts. Viewers can explicitly export a successful pool or a labeled diagnostic and reopen a validated run. Replay regenerates the run and checks its version, fingerprint, swaps, and ordered IDs before accepting it. An import for another game opens in isolation.

**Verify** Check both export types and the 90,000-draw diagnostic round trip. Reject altered odds, reordered or duplicate IDs, unsupported versions, truncated files, and oversized input. Confirm cancellation and failed imports preserve the active game and that title collisions do not grant access to the active game's runs.

### Slice 7: Test changed odds

- **Status:** proposed
- **Depends on:** Slice 6
- **Gates:** Confirm how an edited run enters search. The design proposal keeps the edits and offers the original run as the source.

**Outcome** Viewers can run the optional odds experiment, see its progress and estimated draw count, pause, select a generation, and explicitly generate a separate run. Quotas, seed, budget, pool size, and targets stay fixed. Swaps do not transfer to changed odds.

**Verify** Test deterministic search independently of the saved thresholds. Compare the selected variant's estimate of 100,348 with actual fill at 101,960, and verify the full 110,000-draw budget is evaluated. Cover a budget below pool size and an edited run whose swap pair becomes invalid under variant odds.

### Slice 8: Compare actual runs

- **Status:** proposed
- **Depends on:** Slice 7

**Outcome** Compare defaults to the variant's same-game source, shows estimated and observed fill separately, and makes deficits or spare supply, changed inputs, both sets of metrics, and seed overlap readable.

**Verify** Compare the variant against the tight run. Check the 34.71 percentage point increase in candidate RTP and the variant's 108.72% candidate RTP and 96.00% retained RTP at display precision. Verify missing fill and the shared-ID ratio against the active retained count. Reject comparisons across game IDs even when names match.

### Slice 9: Finish the isolated guided tour

- **Status:** proposed
- **Depends on:** Slice 8

**Outcome** The thirteen Joyride stops use the real controls in the isolated Midnight Valley sample. Finish leaves the sample open; returning restores the prior workspace, focus, scroll, and paused state.

**Verify** Exercise Back, Skip, Escape, Finish, deliberate export and replay, and return to active work. Confirm no automatic download or sample state entering personal comparisons. Check the approved tour-only pans, immediate manual navigation, one mounted destination, tooltip clearance, keyboard operation, reduced motion, and desktop and narrow-phone layouts.

## Delivery

Build each authorized slice from the protected default branch and run the relevant tests for that slice. For UI changes, exercise the affected browser journeys and verify the feature-worktree preview with synthetic data before handoff. Use the product specification and the three screenshots for observable acceptance, with the product specification governing older labels. Hosting, authentication, deployment, Hybrid, and optional zoom are outside this implementation plan.
