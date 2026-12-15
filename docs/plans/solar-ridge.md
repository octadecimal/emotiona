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
10. Keep one run picker entry and a stable session run ID through edits. Preserve the original result and send an ordered list of retained and replacement seed ID pairs. Rust validates each pair against the current selection in sequence. The discarded seed must belong to the same bucket and replaces the retained seed in its exact shuffled position. Show **Edited** while swaps remain and label Playback as pre-swap. The result fingerprint includes the ordered swaps. Undo removes the last pair and restores the prior ordering and fingerprint. Confirmed 2026-12-14.
11. Export pools and diagnostics as versioned Emotiona JSON. Require exact supported schema and engine versions. Use SHA-256 over canonical generation inputs and ordered swaps. Rust regenerates the result and verifies the fingerprint, ordered IDs and checks before accepting it. Reject mismatches without changing the active game. Confirmed 2026-12-14.
12. Open a valid file from another game read-only in isolation. Returning restores the unchanged active game. Match game IDs independently of titles and keep foreign runs out of active comparisons. Confirmed 2026-12-14.
13. When a viewer chooses Optimize on an edited run, offer **Use original run for search**. Wait for explicit selection, search from the original inputs and generate a separate variant without swaps. Keep the edited run intact. Confirmed 2026-12-14.

The [original design proposal](../solar-ridge/implementation-plan.md) records possible module and interface shapes. The confirmed decisions above govern implementation.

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

- **Status:** merged in #22
- **Depends on:** Slice 1, Slice 11
- **Merge:** on green

`emotiona-api` serves the [v1 contract](../solar-ridge/service/README.md) at `POST /api/v1/plan` and `POST /api/v1/runs`. The stateless service binds to `EMOTIONA_ADDR`, defaults to `127.0.0.1:8080` and rejects invalid addresses.

Rules:

- Keep calculations in `emotiona-core`. Collect `drawBuckets` in the evaluation loop, including discards after the final fill. Use `shuffledSeeds` for sampling.
- Validate inputs and encode results at the service boundary. Run simulations off the async runtime workers and return JSON errors for unknown API routes.
- Treat a shortage as a successful response. Compute deficits from planned and retained counts. When the budget is smaller than the pool, offer to raise the budget or reduce the pool.

### Slice 3: Welcome through Playback

- **Status:** merged in #26
- **Depends on:** Slice 2, Slice 14, Slice 15
- **Merge:** on green

Personal games and the Solar Ridge example open editable Targets. Generate sends the submitted settings to the live service and opens Playback. The run picker keeps earlier runs available until the game is replaced or the page reloads.

Rules:

- Keep each submitted spec and validated result together under a unique run ID. Use the saved study thresholds for the original generator.
- Pass the selected run ID and zero-based bucket index to `openBucket`, and the source run ID to `startExperiment`. Hide unregistered actions and omit experiments when the budget is below the pool size.
- Reopen Targets with the submitted settings and the short run’s missing count and bucket deficits. Preserve the run when generating another.
- On HTTP 503 `service_busy`, keep the inputs and offer a manual retry. Never resubmit automatically.

### Slice 4: Explain results and shortfalls

- **Status:** merged in #19
- **Depends on:** Slice 10
- **Merge:** on green

The isolated [Overview preview](../../apps/studio/overview.html) compares candidates and retained outcomes, explains RTP contribution and convergence, and lists missing seeds by payout range. The tight run shows 5,442 missing across seven buckets.

Rules:

- Divide each share by its own population. Show the fraction kept within each bucket separately and mark empty denominators unavailable.
- Plot candidates in draw order and retained seeds in shuffled sampling order. Supply the run’s history and unrounded check verdicts from the host.
- Chart and row selections carry the same run and bucket IDs. When the budget is below the pool size, explain the limit of one seed per draw and offer budget and pool edits.

### Slice 5: Inspect, swap, and undo

- **Status:** in progress
- **Depends on:** Slice 3
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** A viewer can open a payout bucket from the Buckets tab, filter candidates, look up a seed across buckets, and replay its draw. Apply decision 10 for swap validation, run identity, labeling and Undo. Register the bucket action from Slice 3. Keep edited runs out of search until Slice 17 connects them.

**Verify** Check the Slice 3 bucket action registered by this slice opens the requested bucket and rejects stale run IDs. Find seed 50,430 paying 150× in the baseline. Apply two swaps, then undo each. Check one stable picker entry, the Edited label until the last undo, exact order and fingerprint at each step, unchanged quotas and metrics, and original Playback. Reject invalid pairs without partial edits. Switch runs and verify inspection and swaps stay with their run.

### Slice 6: Check, export, and replay

- **Status:** in progress
- **Depends on:** Slice 5
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Checks shows observed values, targets, tolerances, and all five verdicts. Viewers can explicitly export a successful pool or a labeled diagnostic and reopen a validated run. Follow decisions 10–12. Reuse the same Rust canonicalization and swap validation as Slice 5. Keep game metadata and the session run ID outside the math fingerprint.

**Verify** Check both export types and the 90,000-draw diagnostic round trip. Reject altered odds, swaps, checks, reordered or duplicate IDs, unsupported versions, truncated files, and oversized input. Verify identical fingerprints across JSON key order and whitespace variations. Confirm cancellation and failed imports preserve the active game. Open a same-title, different-ID file, verify read-only inspection and blocked cross-game comparison, then return to the exact active state.

### Slice 7: Test changed odds

- **Status:** in progress
- **Depends on:** Slice 3, Slice 12
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Connect the Slice 12 search to the service and Studio for unedited runs. Register the Slice 3 experiment action only for eligible sources. Build search inputs from unchanged generation parameters and quotas only. Viewers can run the optional odds experiment, see its progress and estimated draw count, pause, select a generation, and explicitly generate a separate run. Quotas, seed, budget, pool size, and targets stay fixed. Reject edited sources until Slice 17 supplies the approved entry path.

**Verify** Run the reference search independently and check that the selected generation is 32, the estimate is 100,348, and each threshold is within 1e-12 of the saved value. Use the saved thresholds for the reference run and verify actual fill at 101,960 over the full 110,000-draw budget. Check that a budget below pool size disables search and that only the allowed generation inputs reach the search service.

### Slice 8: Compare actual runs

- **Status:** in progress
- **Depends on:** Slice 7, Slice 13
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Enforce game identity at the service boundary before invoking Slice 13. Compare defaults to the variant's same-game source, shows estimated and observed fill separately, and makes deficits or spare supply, changed inputs, both sets of metrics, and seed overlap readable.

**Verify** Compare the variant against the tight run. Check the 34.71 percentage point increase in candidate RTP and the variant's 108.72% candidate RTP and 96.00% retained RTP at display precision. Verify the tight run's missing fill and shared IDs of 92,217 out of the active variant's 100,000 retained seeds (92.217%). Reject comparisons across game IDs even when names match.

### Slice 9: Finish the isolated guided tour

- **Status:** in progress
- **Depends on:** Slice 6, Slice 8, Slice 16, Slice 17
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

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

- **Status:** merged in #20
- **Merge:** on green

The [v1 service contract](../solar-ridge/service/README.md) defines the planning and generation requests, responses and recoverable errors. Its validator checks the [HTTP examples](../solar-ridge/service/examples.json) and [study summaries](../solar-ridge/service/study.json) against the schema and reference vectors.

Rules:

- Use the shared examples in both handler and client tests. Keep game identity in the browser.
- Preserve the saved cumulative thresholds, exact half-stake totals and decimal-string draw estimates.
- Record a zero-based bucket for every draw. Fill positions start at one. Zero and unfilled quotas have no fill event. A shortage returns HTTP 200 with `lastFillAt` set to `null`.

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

- **Status:** merged in #21
- **Depends on:** Slice 10
- **Merge:** on green

The isolated Playback view reconstructs selection in draw order. Viewers can pause, change speed, seek to an exact draw, step through quota milestones or skip to the budget. The chart and data tables show what was known at the selected draw.

Rules:

- Key `Playback` by run ID. Pass a stable, validated `PlaybackRun` with the pre-swap `drawBuckets` as `bucketIndices`, quotas, payouts, starting seed and target RTP in percent.
- Sample only the SVG trace. Keep every draw available for seeking, including discards after the final fill. Moving the cursor leaves the run unchanged.
- Reveal a shortage at the budget. Supply `onRecover` to open targets with the missing count and per-bucket deficits.

### Slice 15: Targets and validated service client

- **Status:** merged in #23
- **Depends on:** Slice 10, Slice 11
- **Merge:** on green

The Targets sheet previews the planned payout mix, keep fraction, limiting bucket and estimated draws for fitted or explicit quotas. The typed client validates [v1 service](../solar-ridge/service/README.md) responses and passes the submitted inputs and validated run to the host.

Rules:

- Supply the session game, initial inputs and a transport that posts the serialized JSON with the supplied abort signal. Keep recorded examples in tests and the isolated preview.
- Invalidate pending plans and runs on edits or game changes. Accept a generated run only when its plan matches the displayed plan.
- Require explicit counts to total the pool size. Allow a smaller draw budget and explain why each draw can supply at most one seed.

### Slice 16: Live Overview and recovery

- **Status:** in progress
- **Depends on:** Slice 3, Slice 4
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Open Overview from a finished run, show live metrics and convergence in labeled sampling order, tighten the budget, and apply recovery actions through Targets. Preserve the failed run when generating another. This slice alone connects chart and row selection to the workspace bucket action and offers the workspace odds experiment from a feasible shortfall. Use the actions from Slice 3 when registered. For budgets below pool size explain that each draw supplies at most one seed, hide the odds experiment and lead with editing the budget or pool.

**Verify** Generate the initial run, tighten to 110,000 draws and check 5,442 missing across seven buckets. Verify the live 100×+ values from Slice 4, both denominators and observed fill. At 110,000 draws verify the experiment receives the short run ID. At 90,000 verify the explanation, no Optimize offer, both edits and retained history. Exercise both actions with test handlers and absent handlers. Whichever of 5 and 16 lands second checks live chart and row navigation. Whichever of 7 and 16 lands second checks live recovery into search.

### Slice 17: Connect edited runs to search

- **Status:** in progress
- **Depends on:** Slice 5, Slice 7
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Apply decision 13 in the workspace experiment action. Send only the original generation inputs to search. Reject swaps at the search service boundary and keep the new variant separate from its edited source.

**Verify** Swap 48,293 ↔ 138,402 on the tight run and exercise the approved entry and cancellation. Confirm the edited IDs remain intact, the variant has no swaps, and Rust rejects that pair under the variant odds. Check the same rejection on replay once Slice 6 and this slice have both landed, with the later PR owning that check.

### Slice 18: Align the original probability table with the study

- **Status:** proposed

**Outcome** Correct the three original probabilities in the [product specification](../solar-ridge/product.md#reference-run-for-acceptance) identified during [the search implementation](https://github.com/octadecimal/emotiona/pull/11). For 10–20×, 20–50× and 50–100× the table shows 0.85%, 0.34% and 0.18%. The original cumulative thresholds imply 0.90%, 0.36% and 0.11%. Copying the table into a generator changes the reference results. Preserve the saved thresholds, payouts, quotas and engine behavior.

**Verify** Subtract adjacent cumulative thresholds in both initial and tight [reference runs](../solar-ridge/reference/runs.json), starting at zero. Compare all nine percentages to the corrected table and confirm they sum to 100%. Run `cargo test --locked -p emotiona-core --test reference` to confirm unchanged results.

## Delivery

Build each authorized slice from the protected default branch and run the relevant tests for that slice. For UI changes, exercise the affected browser journeys and verify the feature-worktree preview with synthetic data before handoff. Use the product specification and the three screenshots for observable acceptance, with the product specification governing older labels. Hosting, authentication, deployment, Hybrid, and optional zoom are outside this implementation plan.
