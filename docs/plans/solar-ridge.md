# Emotiona Studio

**Status:** active

The user approved the initial design on 2026-12-14. The first build delivered the Rust baseline, Welcome, odds search and run comparison. Each remaining slice needs a separate build selection.

[Planning index](../plans.md) · [Design packet](../solar-ridge/README.md) · [Product specification](../solar-ridge/product.md) · [Visual and interaction guide](../solar-ridge/style-guide.md) · [Reference runs](../solar-ridge/reference/runs.json)

**Goal** A viewer can create a game, explain why a draw budget falls short, test a change in generator odds, and reproduce the resulting pool from a file.

## Why

The Solar Ridge study retains 94,558 of the requested 100,000 seeds at a 110,000-draw budget. It fills the same quotas at that budget after changing the generator odds. The plan starts with exact Rust results, then gives viewers a way to see, inspect, replay, and explain the difference.

## Decisions

1. The first visit opens on Welcome, with a blank personal game path, the labeled Solar Ridge example, and the isolated Midnight Valley guided tour. The product specification governs conflicting preview copy. Confirmed 2026-12-14.
2. The initial demo uses synthetic slot math and original Emotiona replay files. It excludes wagering, reel gameplay, certification claims, and Bloom compatibility. Confirmed 2026-12-14.
3. Nx and the existing Cargo workspace organize the repository, with pnpm through Corepack and explicit Cargo targets. Rust owns the backend. The frontend uses React 19, Tailwind CSS, shadcn/ui, Radix, Hookstate, TanStack Router, and React Joyride. Confirmed 2026-12-14.
4. Frontend code and tests use strict TypeScript, type-aware linting, and validation at trust boundaries. Feature worktrees start isolated demos with separate ports and synthetic data. Confirmed 2026-12-14.
5. Plan independent work in parallel while preserving the running Rust baseline. Confirmed 2026-12-14.
6. Studio uses Vite, Vitest and Playwright. Sessions live in memory and reset on reload. Defer the chart rendering choice to Playback. Confirmed 2026-12-14.
7. Run a stateless Rust service with Axum and Tokio. Keep game sessions in the browser and use the same origin for Studio and its API. Confirmed 2026-12-14.
8. Use JSON over `POST /api/v1/plan` and `POST /api/v1/runs`. Accept targets, quota mode and counts when fixed, seed, pool size, draw budget and cumulative thresholds. Return planning values and, for runs, exact counts and half-stake totals, metrics, checks, ordered retained IDs, one bucket index per draw and fill positions. Preserve full floating-point precision and encode draw estimates as decimal strings. Reject unsupported versions. Limit pool size and budget to 500,000 each, request bodies to 64 KiB and responses to 8 MiB. A shortage is a valid result, including when the budget is smaller than the pool. Confirmed 2026-12-14.
9. Use accessible HTML controls and SVG Playback charts. Bound the number of plotted points while preserving every draw for exact seeking on desktop and phone. Canvas may be explored later for dense traces. Confirmed 2026-12-14.

The [original design proposal](../solar-ridge/implementation-plan.md) records possible module and interface shapes. The slice gates below identify the choices that still need confirmation.

## Parallel work

Slice numbers are stable references. Start work when the listed prerequisites have merged, the user has resolved any gate in a reviewed plan change, and the slice has been picked. The order a viewer uses the product does not determine build order.

| Work that can overlap | What lets it start | Where it comes together |
| --- | --- | --- |
| Rust baseline (1), Welcome (10), service examples (11) | Independent roots. Only 11 needs a contract decision. | Service (2) uses 1 and 11. Welcome needs neither. |
| Search (12), comparison (13), service (2) | The core from 1. Only 2 also needs 11 and a framework choice. | Optimize (7) consumes 12 and Compare (8) consumes 13. |
| Overview (4), Playback (14), targets and client (15) | Welcome provides the shell. Only 15 needs 11. Resolve chart rendering in 14 before selecting a shared chart library. | Live generation (3) joins 2, 14 and 15. Recovery (16) connects 3 and 4. |
| Inspection (5), recovery (16), odds experiment (7) | Each uses live runs from 3 plus its own listed inputs and decisions. | Replay (6) uses swaps. Compare (8) uses variants. Edited-run search (17) joins 5 and 7. Tour (9) exercises the integrated paths. |

Slice 10 initializes frontend manifests, the lockfile, routing, theme and session boundary. Slice 2 initializes service registration. Keep feature modules and tests separate. Slice 14 owns any approved Playback dependency and lockfile update. Slice 15 uses the existing tooling. Slice 4 ships its own accessible HTML and SVG renderer for Slice 16 to reuse.

When ready branches overlap in a manifest, lockfile, Rust module list, service registry or route table, merge those PRs in this priority order, skipping absent or blocked branches: 1, 10, 11, 2, 12, 13, 4, 14, 15, 3, 5, 7, 16, 6, 8, 17, 9. This breaks ties between eligible PRs without holding up unrelated work. After each overlapping merge, verify the combined registrations and rerun affected checks. Each PR edits only its own slice section.

Use [reference runs](../solar-ridge/reference/runs.json) for summary values. They contain shuffled prefixes, not complete histories. Use small, explicit test histories with known order for chart and cursor behavior. Keep fixtures out of production paths. Never synthesize missing draws from totals. Live acceptance uses Rust results. Apply decisions 3, 4 and 6 throughout.

## Slices

### Slice 1: Deterministic Rust baseline

- **Status:** merged in #8
- **Merge:** after testing

`emotiona-core` now plans quotas, estimates supply and evaluates seeded draws. Its tests reproduce all three [reference runs](../solar-ridge/reference/runs.json), including the 5,442-seed shortfall and the changed generator’s fill at draw 101,960.

Rules:

- Use the fitted profile for the volatility target even when quotas are fixed.
- Keep the earliest qualifying seeds, shuffle them deterministically and count every draw in the budget. A short run has no last fill.
- Compute candidate and retained metrics with their own counts. Leave rates unavailable for empty denominators and evaluate all five checks before display rounding.

### Slice 2: Serve plans and runs

- **Status:** in progress
- **Depends on:** Slice 1, Slice 11
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Under decisions 7 and 8, the Rust service validates planning and generation requests and exposes complete results and compact pre-swap playback data. The core owns math. Protocol conversion stays at the service boundary. A draw budget below the requested pool size yields a valid shortage result with actionable recovery guidance.

**Verify** Run the Slice 11 contract examples against the real handler. Exercise the reference requests, malformed thresholds, unsupported versions, range overflow, recoverable failures, and a 90,000-draw budget for a 100,000-seed pool. Measure the size and latency of the 500,000-draw response and verify early and final playback events against the core output. Run the API tests and workspace checks.

### Slice 3: Welcome through Playback

- **Status:** in progress
- **Depends on:** Slice 2, Slice 14, Slice 15
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Connect the validated client, workspace and Playback to the live service. Provide optional workspace actions for opening a bucket by run and bucket ID and starting an experiment by source run ID. Test absent and registered actions. Keep unavailable controls hidden. A viewer can create a blank personal game or open labeled Solar Ridge. The targets sheet explains session lifetime before the first run and previews the keep fraction, planned counts, RTP contribution, limiting bucket, and estimated draws. Viewers can use fitted quotas or enter explicit quotas that total the pool size. Generate opens Playback with pause, seek, speed, next event, and Skip to end. New game gives a confirmation before discarding personal work. Slice 6 adds the export action to that confirmation, and Slice 9 adds the guided tour entry.

**Verify** Exercise first visit, blank name, example labels, fitted and explicit quotas, impossible-input messages, and stale or failed responses. In Playback, check the early coincidence and separation captions, milestone labels and bucket-fill streaks, and accelerated discards after final fill. Verify reverse seeks against Rust results and confirm Skip changes only the cursor. A short run stops at the full budget, reports the missing count, and offers to revisit targets. Slice 16 adds the specific budget and pool recovery actions. Run the integrated workflow through Nx and exercise the desktop and phone previews with keyboard input and reduced motion. Milestones stay visible and actionable without animation.

### Slice 4: Explain results and shortfalls

- **Status:** in progress
- **Depends on:** Slice 10
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** In an isolated component preview, Overview shows the four summary cards, distribution, contribution, and convergence using the approved layout. Candidate shares and retained shares each use their own denominator. Show per-bucket deficits and emit chart and row selections and budget and pool edit requests to the host. Use the same accessible HTML and SVG renderer in preview and production without adding a chart dependency. Slice 16 connects the actions and verifies live convergence.

**Verify** Use summary fixtures and a small shuffled history for convergence. Check the 100×+ values of 140 out of 500,000 candidates and 59 out of 100,000 retained seeds. Cover zero buckets, accessible data rows, count and share modes, both scales, and 5,442 missing seeds across seven buckets. Verify keyboard access to chart data and controls, static charts with reduced motion, and the budget and pool edits offered when the candidate budget is below the pool size.

### Slice 5: Inspect, swap, and undo

- **Status:** proposed
- **Depends on:** Slice 3
- **Gates:** Confirm how the run contract carries ordered swap pairs and how swaps affect run identity and reproducibility.

**Outcome** A viewer can open a payout bucket from the Buckets tab, filter candidates, look up a seed across buckets, and replay its draw. Rust validates same-bucket swaps. The UI records and can undo each swap and labels Playback as pre-swap. Register the bucket action from Slice 3. Keep edited runs out of search until Slice 17 connects them.

**Verify** Check the Slice 3 bucket action registered by this slice opens the requested bucket and rejects stale run IDs. Find seed 50,430 paying 150× in the baseline. Confirm that valid swaps update the ordered IDs while preserving quotas and aggregate metrics, and that undo restores the exact order. Cover invalid pairs and make sure inspection and swap state track the current run.

### Slice 6: Check, export, and replay

- **Status:** proposed
- **Depends on:** Slice 5
- **Gates:** Confirm the bundle format, schema and engine compatibility policy, canonical serialization and fingerprint rules, and whether isolated foreign imports are read-only.

**Outcome** Checks shows observed values, targets, tolerances, and all five verdicts. Viewers can explicitly export a successful pool or a labeled diagnostic and reopen a validated run. Replay regenerates the run and checks its version, fingerprint, swaps, and ordered IDs before accepting it. An import for another game opens in isolation.

**Verify** Check both export types and the 90,000-draw diagnostic round trip. Reject altered odds, reordered or duplicate IDs, unsupported versions, truncated files, and oversized input. Confirm cancellation and failed imports preserve the active game and that title collisions do not grant access to the active game's runs.

### Slice 7: Test changed odds

- **Status:** proposed
- **Depends on:** Slice 3, Slice 12

**Outcome** Connect the Slice 12 search to the service and Studio for unedited runs. Register the Slice 3 experiment action only for eligible sources. Build search inputs from unchanged generation parameters and quotas only. Viewers can run the optional odds experiment, see its progress and estimated draw count, pause, select a generation, and explicitly generate a separate run. Quotas, seed, budget, pool size, and targets stay fixed. Reject edited sources until Slice 17 supplies the approved entry path.

**Verify** Run the reference search independently and check that the selected generation is 32, the estimate is 100,348, and each threshold is within 1e-12 of the saved value. Use the saved thresholds for the reference run and verify actual fill at 101,960 over the full 110,000-draw budget. Check that a budget below pool size disables search and that only the allowed generation inputs reach the search service.

### Slice 8: Compare actual runs

- **Status:** proposed
- **Depends on:** Slice 7, Slice 13

**Outcome** Enforce game identity at the service boundary before invoking Slice 13. Compare defaults to the variant's same-game source, shows estimated and observed fill separately, and makes deficits or spare supply, changed inputs, both sets of metrics, and seed overlap readable.

**Verify** Compare the variant against the tight run. Check the 34.71 percentage point increase in candidate RTP and the variant's 108.72% candidate RTP and 96.00% retained RTP at display precision. Verify the tight run's missing fill and shared IDs of 92,217 out of the active variant's 100,000 retained seeds (92.217%). Reject comparisons across game IDs even when names match.

### Slice 9: Finish the isolated guided tour

- **Status:** proposed
- **Depends on:** Slice 6, Slice 8, Slice 16, Slice 17

**Outcome** The thirteen Joyride stops use the real controls in the isolated Midnight Valley sample. The sample uses the reference inputs for the demonstrated runs under its own game ID. Finish leaves the sample open with **Return to studio** and a reminder to export before leaving. Explain the in-memory session lifetime when closing the sample. Returning restores the prior workspace, focus, scroll, and paused state.

**Verify** Check the guided run values, shortfall, and seed inspection against the reference fixture and product specification. Exercise Back, Skip, Escape, Finish, deliberate export and replay, and return to active work. Check the export reminder, session explanation, chart and row navigation to the same bucket and the tight-run recovery link to search. Confirm no automatic download or sample state entering personal comparisons. Check the approved tour-only pans, immediate manual navigation, one mounted destination, tooltip clearance, keyboard operation, reduced motion, and desktop and narrow-phone layouts.

### Slice 10: Welcome and session foundation

- **Status:** merged in #12
- **Merge:** on green

Studio opens on Welcome and offers a named personal game or the labeled Solar Ridge example. The Nx project includes the workspace frame, strict frontend checks, isolated component tests and desktop and phone browser journeys.

Rules:

- Use the session game ID for identity and the game kind for example labels. Names can repeat.
- Keep one active game in memory. Explain the reload reset on Welcome and confirm before discarding personal work. Canceling a replacement keeps the current game.
- Return focus to the invoking control on cancel and to the new heading on navigation. Show actions only when their destination is available.

### Slice 11: Define service examples and validation rules

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** A versioned service specification and machine-readable examples under `docs/solar-ridge/service/` implement decision 8 so client and server can work independently. Cover planning, generation, compact pre-swap playback, incomplete supply and recoverable errors. Map exact integer totals and cumulative thresholds to the study. Keep game identity separate from math inputs. Leave swap, bundle and search extensions to their own decisions.

**Verify** Validate examples against the agreed schema, including a small complete trace, a short run, an invalid request and an unsupported version. Cross-check summary fields against the reference data. The service and client must each consume these examples in their own tests.

### Slice 12: Search generator odds in Rust

- **Status:** merged in #11
- **Depends on:** Slice 1
- **Merge:** on green

`emotiona-core` now reports the best generator odds at each generation from 0 through 32, alongside the theoretical optimum for odds proportional to quotas. For Solar Ridge, generation 32 estimates 100,348 draws and a separate run fills the pool at draw 101,960.

Rules:

- Keep the source quotas, targets, pool size, seed and budget fixed. Reject budgets smaller than the pool.
- Derive the starting odds from adjacent thresholds. Rank by unrounded score and preserve insertion order on ties.
- Replay the selected thresholds in a separate run to measure actual fill. An estimate alone cannot establish that the pool fills.

### Slice 13: Compare completed calculations in Rust

- **Status:** merged in #10
- **Depends on:** Slice 1
- **Merge:** on green

`emotiona_core::comparison::compare` compares two evaluated runs, including incomplete pools. The saved variant and tight run share 92,217 retained seeds, and the variant’s candidate RTP is 34.71 percentage points higher.

Rules:

- Check game identity in the caller. Pass the active run first and subtract the baseline before rounding.
- Measure each bucket’s surplus or deficit against its own run’s quota. Keep the estimate separate from the observed fill, which is absent for a short run.
- Divide shared retained IDs by the active run’s retained count. Leave the percentage unavailable when that count is zero.

### Slice 14: Playback controls and draw history

- **Status:** in progress
- **Depends on:** Slice 10
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Render the approved Playback layout in isolation against ordered draw events supplied by the host using decision 9. Own the cursor, controls, timing and accessible data equivalent. Slice 3 adapts the live response to these inputs.

**Verify** Use small explicit histories for early coincidence, first fill, divergence, completion with trailing discards and a shortage. Pause, reverse seek, step to the next milestone and skip without mutating results. Check keyboard, phone and reduced-motion behavior.

### Slice 15: Targets and validated service client

- **Status:** in progress
- **Depends on:** Slice 10, Slice 11
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Build the targets sheet and a typed client using the agreed service examples and a test transport. Show keep fraction, planned counts, RTP contributions, limiting bucket and estimated draws, fitted and explicit quota modes, and actionable validation. Keep calculations in Rust. This slice owns client decoding and request lifecycle. Slice 3 supplies live transport and navigation.

**Verify** Exercise example responses, malformed payloads, infeasible inputs, invalid quota totals, network failures and stale responses after a game switch. Verify seed and threshold round trips at the agreed precision.

### Slice 16: Live Overview and recovery

- **Status:** proposed
- **Depends on:** Slice 3, Slice 4

**Outcome** Open Overview from a finished run, show live metrics and convergence in labeled sampling order, tighten the budget, and apply recovery actions through Targets. Preserve the failed run when generating another. This slice alone connects chart and row selection to the workspace bucket action and offers the workspace odds experiment from a feasible shortfall. Use the actions from Slice 3 when registered. For budgets below pool size explain that each draw supplies at most one seed, hide the odds experiment and lead with editing the budget or pool.

**Verify** Generate the initial run, tighten to 110,000 draws and check 5,442 missing across seven buckets. Verify the live 100×+ values from Slice 4, both denominators and observed fill. At 110,000 draws verify the experiment receives the short run ID. At 90,000 verify the explanation, no Optimize offer, both edits and retained history. Exercise both actions with test handlers and absent handlers. Whichever of 5 and 16 lands second checks live chart and row navigation. Whichever of 7 and 16 lands second checks live recovery into search.

### Slice 17: Connect edited runs to search

- **Status:** proposed
- **Depends on:** Slice 5, Slice 7
- **Gates:** Confirm how an edited run enters search. The design proposal keeps the edits and offers the original run as the source.

**Outcome** Implement the confirmed edited-run entry in the workspace experiment action and enforce it at the service boundary. Preserve the edited run and never copy swaps into changed odds. Under the proposed original-source option, offer **Use original run for search** and require explicit selection before starting.

**Verify** Swap 48,293 ↔ 138,402 on the tight run and exercise the approved entry and cancellation. Confirm the edited IDs remain intact, the variant has no swaps, and Rust rejects that pair under the variant odds. Check the same rejection on replay once Slice 6 and this slice have both landed, with the later PR owning that check.

### Slice 18: Align the original probability table with the study

- **Status:** proposed

**Outcome** Correct the three original probabilities in the [product specification](../solar-ridge/product.md#reference-run-for-acceptance) identified during [the search implementation](https://github.com/octadecimal/emotiona/pull/11). For 10–20×, 20–50× and 50–100× the table shows 0.85%, 0.34% and 0.18%. The original cumulative thresholds imply 0.90%, 0.36% and 0.11%. Copying the table into a generator changes the reference results. Preserve the saved thresholds, payouts, quotas and engine behavior.

**Verify** Subtract adjacent cumulative thresholds in both initial and tight [reference runs](../solar-ridge/reference/runs.json), starting at zero. Compare all nine percentages to the corrected table and confirm they sum to 100%. Run `cargo test --locked -p emotiona-core --test reference` to confirm unchanged results.

## Delivery

Build each authorized slice from the protected default branch and run the relevant tests for that slice. For UI changes, exercise the affected browser journeys and verify the feature-worktree preview with synthetic data before handoff. Use the product specification and the three screenshots for observable acceptance, with the product specification governing older labels. Hosting, authentication, deployment, Hybrid, and optional zoom are outside this implementation plan.
