# Symbol-driven generation

**Status:** proposed

This plan answers the [executable authoring question](visual-configuration.md#decisions-needed-for-executable-authoring). All slices are proposals. Merging this document leaves build selection with the Studio coordinator.

[Planning index](../plans.md) · [Studio plan](solar-ridge.md) · [Product rules](../solar-ridge/product.md) · [Service v1](../solar-ridge/service/README.md) · [Visual guide](../solar-ridge/style-guide.md)

**Goal** A member can change a symbol's frequency or award, explain the resulting payout odds, generate a pool, and follow any seed back to the symbols that earned its payout. Reopening the file reproduces that explanation.

## Why

Today the Rust engine picks one of nine fixed payouts directly. The Targets client expects nine positions and the metrics count half-stakes. Neither the symbol sequence nor its matching rule exists in a saved draw. Adding pictures to these results would invent evidence. The new model needs its own inputs, exact payout keys and replay version.

## Decisions

1. Configure symbols, frequencies and matching rules. The engine derives the resulting payout distribution. Dylan chose the full mathematical model on 2026-12-14.
2. Support Lines with left-to-right, right-to-left or Both evaluation. Let authors draw paths visually and start from templates, with 25 lines by default. The [5×3 editor study](https://github.com/octadecimal/emotiona/blob/520458e829c814ac066192eae3cb2d33aefd9bcd/docs/plans/mockups/symbol-model/5.html) shows the selected direction. Confirmed 2026-12-14.
3. Any Pays counts each symbol across the entire grid, up to 15 occurrences on 5×3, without paylines. Confirmed 2026-12-14.
4. Bet per line. Each line independently pays for its highest qualifying match count. Confirmed 2026-12-14.
5. Use one weight per symbol for independent cell draws. Authors set columns and rows for the game, defaulting to five columns and three rows. Confirmed 2026-12-14.
6. Allow larger grids and clearly labeled estimated distributions where exact calculations cost too much. Confirmed 2026-12-14.

## Compatibility and scope

Keep fixed payouts as the default for existing games, Solar Ridge and the isolated Midnight Valley tour. Preserve v1 routes, schemas, thresholds, mixer, fitted weights, search, checks, fingerprints and supported files. Never infer a symbol model from a threshold array or silently upgrade an import. Keep the [three study vectors](../solar-ridge/reference/runs.json) authoritative, including the full-precision generation 32 thresholds. The table correction in `solar-ridge/18` is independent.

Offer symbol generation as an explicit choice in a personal game's Targets. Keep separate drafts per game and model in the existing in-memory session. Switching models restores that draft or opens a labeled starter on first use. Show any reset before applying it. Reopening a run restores its submitted model and settings. A new generation adds a run. It leaves earlier drafts of other models, submitted runs and their edits intact.

The configuration study's names, built-in artwork, match preview and award table are useful references. Its unlinked behavior belongs to the separately gated `visual-configuration/5`. This plan neither depends on that sketch nor authorizes it. Keep the synthetic math scope of the Studio plan. Exclude wagering, playable reels, certification claims, persistent accounts for drafts and standalone design files.

## Proposed model

### One grid per seed

Start with six editable symbols. Propose 2–16 symbols with stable IDs, distinct trimmed names, built-in art references and integer weights from 1 through 10,000 each. The chance of symbol i in every cell is its weight divided by the sum of weights. Show normalized frequencies. Reordering the symbol list, renaming symbols or changing art leaves the draw unchanged. Column-specific weights, adjacent reel stops, wild substitution, bonus rounds and cascades are outside this version.

Set integer dimensions on the game draft and snapshot them on every run (decisions 1 and 5). Allow custom dimensions beyond the templates. Validate positive sizes, minimum three columns for Lines and at least three cells for Any Pays. Use checked products and documented work and memory limits for untrusted requests. Slice 1 measures and pins these limits, including support for a 6×5 game and more than 25 lines. Never crop a request to fit.

**Lines** uses one row index in every column, in left-to-right storage order. Paths can cross or share cells. Reject empty sets, duplicate paths, gaps and out-of-grid cells. Use one direction for the entire Lines model. Store it and all expanded coordinates in each spec. The default 25 and the 10- and 3-line presets in the study are editable starting points for 5×3. Offer compatible presets only, including straight rows on other sizes. Editing a path never changes the source template.

For each path count identical consecutive symbols from the enabled edge, stopping at the first different symbol. Use the highest enabled tier at or below that count. Both evaluates the same path from both ends. Discard ends that reach no paying tier. Choose one winner per line by actual matching run length, then larger award, then left edge. Compare lengths before looking at the award, even when tiers are sparse. A full match pays once. Different winning lines add even when they share cells (decisions 2 and 4). With one unit staked on each of 25 lines, two 10× wins return 20 units on 25 staked, or 0.8×. A line that loses still contributes to the stake.

**Any Pays** uses one stake for the whole grid (decision 3). For each symbol use its total occurrence count, pay the highest enabled tier reached once, and add the winning symbols' awards. Ignore paths and direction entirely. For example, if A pays 2× at three and 5× at five, and B pays 1× at three, five As and three Bs pay 6×. Other symbols in this example earn nothing.

For the six-symbol 5×3 Any Pays starter, use equal weights and enable the first award at five occurrences for each symbol. Slice 2 pins the remaining tiers and verifies that the starter can fit 30% hits and 96% RTP. Never copy the Lines starter's three-match minimum blindly. For each symbol its largest losing count is one below its first tier, or the whole grid size if it has no tier. A loss is possible exactly when these capacities sum to at least the number of cells, since every symbol has positive weight. If every grid pays, show that fact before sampling and explain why a plan requesting losses cannot fill.

For both modes, propose editable minimum counts from three through the column count or cell count respectively. Missing lower tiers pay zero. Reject duplicate thresholds, decreasing awards and unreachable thresholds. Require at least one paying tier. Author positive awards through 1,000,000× to two decimal places in stake units, transmit integer hundredths and reject extra precision. Sum in hundredths before dividing by 100 times the number of stakes. Use the reduced rational return as the cross-run key. Never round 1/3× into 0.33× for selection.

### Exact and estimated distributions

Rust owns the grid evaluator. For a small grid, a grid's probability is the product of its cell probabilities. Sum that mass by total return. For Any Pays, use count vectors with multinomial multiplicities as a small-case oracle. Allow equivalent exact methods such as grouping partial results by cells used and total award. Bound the intermediate states too. For Lines, evaluate paths on the **same** grid. Independent draws of line totals would erase correlations. Use exact integer masses over a common denominator. Validate total mass and cross-check expected return against a separate calculation.

Compute exact expected candidate RTP in both modes, even when estimating the full distribution. Sum expected component awards, divide by stake count and multiply by 100. For Lines, use the marginal distribution of a single path, resolving Both jointly with the same winner rule. For Any Pays use each symbol's binomial count probabilities. Linearity of expectation holds even for overlapping paths. Label this figure separately from sampled odds and observed RTP. Bound the exact marginal work for every accepted size.

For decision 6, choose the method by versioned input-size rules before work begins. Never switch on elapsed time, CPU speed or available memory. Above the exact limit, use a fixed-size, deterministic sample of complete grids, separate from generation and search trials. Use observed sample count divided by sample size for each estimated probability. Report method, sample size, algorithm revision and counts. Label downstream fit, supply, projected metrics and search scores wherever they depend on estimates. Flag sparse evidence and explain that rare payouts can be missed. Display exact or estimated odds separately from observed run counts.

Zero observations mean **unseen**. Fit only to supported keys in the current forecast. Block an explicit positive quota with no evidence, distinguishing proven zero from insufficient sampling. Offer a larger pinned sample when within the work limit or a return to fitted quotas. A target outside sampled support gets a sampling warning and retry path, never a proof of impossibility. A real draw can still produce an unseen payout. Count and display it at its true amount with zero quota, discard it and preserve its evidence for inspection. Keep submitted plan keys stable and use a separate run key table for the union.

### Repeatability

Define one versioned byte encoding and test vectors for domain, seed, cell and retry counters. For example, derive unsigned words from SHA-256 over a fixed domain tag and fixed-width big-endian counters. For a uniform unsigned 64-bit word u and weight sum W, form the full 128-bit product u × W. Retry with the next counter if its low 64 bits are less than 2⁶⁴ mod W. Otherwise take its high 64 bits as the zero-based ticket and select by cumulative weights in stable ID order. For nearby weight proposals reuse the same underlying words within each domain. Do not key the stream by weights or the full spec. This preserves nearby quantiles while avoiding modulo bias. Use independent domains for actual grids, planning samples and search. Use row-major cell indices. Actual draw d, starting at one, uses seed + d − 1 with the v1 unsigned range check. Changing budget, targets, allocations or presentation cannot change a particular seed's grid. Re-evaluate that grid for inspection and replay. Never sample a return first and invent a compatible grid.

## From odds to a retained pool

Use three distinct populations throughout Studio. **Expected candidates** come from the symbol model alone. **Planned retained** metrics come from the quotas. **Observed** metrics come from the full draw history and the seeds actually retained, each with its own denominator. An edit to a quota never changes what a seed draws.

### Payout identity and fitting

Group all routes to the same exact award into one payout key. Sort keys by amount and keep a breakdown by winning rule. Include zero for losses. A display range can summarize several keys, but it cannot own a quota or authorize a swap. A key's position is local to a single result.

Use the following deterministic v2 fit. Quotas remain keyed to whole-grid returns even when many grids pay the same amount.

1. For pool size N, round the requested hit count H to nearest, ties up. Reserve N − H losses. Require a reachable zero for any losses. With H = 0 require zero target return and finish with all losses. Otherwise divide the target total payout by H to get the desired mean per hit. For a mean outside the positive range, clamp to the nearest supported endpoint for step 2 only if it meets the RTP tolerance at H hits. Stop if that fails or if H is positive with no supported hits. Distinguish missing sampled support, no supported hits and an exact target outside the range for that rounded hit count. Show the interval and a way to revise the targets or paytable.
2. For Low, bracket the mean with the nearest positive payouts. For a ≤ mean ≤ b, put fraction (mean − a) / (b − a) at b and the rest at a. A coincident pair puts everything there. For High, split the supported positive returns strictly below and above the mean. Within each side keep probabilities proportional to forecast mass. Use the two side means as a and b in the same formula to mix the sides. If either side is empty use Low. Medium averages Low and High equally. These are relative profiles for this paytable. They can coincide.
3. Multiply positive shares by H, combine duplicate keys before rounding, take floors, then distribute leftover hits by largest fractional remainder, breaking ties by lower payout. Use exact arithmetic.
4. Correct payout error before computing σ. Keep H fixed. For each pair of positive keys, consider moving the best feasible whole number of hits from one to the other. Choose the transfer that most reduces absolute error against the original target total, breaking ties by fewest hits moved, then lower source and destination payouts. Repeat until exact, no strict improvement or the versioned work bound. Slice 2 pins the bound and equivalent efficient searches. Never adjust explicit counts. Report any residual against tolerance and distinguish exhausted work from proof of infeasibility.
5. Process Low, Medium and High in order. Compare each with the last accepted profile that passed the projected RTP check, if any. Reuse that earlier fit if the new one fails RTP or has lower σ. Flag coincident profiles. Show projected misses and actual planned σ before Generate. Compute target σ from the final fitted counts in both quota modes. A bounded fit does not guarantee the globally closest allocation.
6. In an ordinary draft, explicit quotas replace the fitted counts only for selection and planning. Require each current key exactly once, nonnegative integer counts totaling N and positive probability for every requested seed. Keep the same target feasibility rules. On a changed key set, show additions and removals, keep surviving entries by exact amount and require reconciliation or an explicit return to fitted mode. Never transfer a removed count to the next row.

For example, with ten seeds, 40% hits, 80% RTP and reachable awards of 0×, 1×, 2× and 3×, four hits must total 8×. Low takes four 2× hits. High takes two each of 1× and 3×. Medium takes one, two and one respectively. All three keep six losses. In this example each side has only one payout, so changing its probability changes the supply forecast while leaving this fit unchanged. With more keys, refitting can change counts. Search freezes the source fit.

### Supply, selection and checks

The limiting key maximizes quota divided by forecast probability over positive quotas, lowest payout on ties. Compare before rounding, then take one ceiling for estimated draws. Keep the estimate as a decimal integer string. Highlight rare but possible outcomes and forecasts above the budget. A forecast is neither a promised fill nor an observed result.

Keep the earliest seeds up to each quota, record one-based first fill for each positive quota and continue to the end of the budget. Concatenate retained IDs by ascending payout and draw order, then apply the pinned Studio shuffle. A zero quota or an unfilled key has no fill position. Any deficit leaves overall fill absent. A short run is a valid diagnostic, including a zero budget. Lead with budget or pool edits when budget < N.

Compute RTP as 100 times mean payout, hit rate as the percentage paying above zero, and σ as population standard deviation in stakes. Use exact totals and second moments, with unavailable metrics for empty populations. Apply the five Studio checks independently before display rounding. Require absolute errors ≤ 0.10 percentage points each for RTP and hits and ≤ 0.05× for σ, exact retained size and exact counts at every key. Missing metrics fail. Only five passes allow pool export. A valid plan that projects a miss can still generate for diagnosis.

## Integration and ownership

Use a separate symbol spec and `/api/v2` routes alongside [v1](../solar-ridge/service/README.md). The browser owns session identity, interaction and immutable run snapshots. Rust owns all authoritative calculations. Preserve Studio's same-origin access controls and service limits. This is a version boundary for symbol inputs, with no rewrite of the running v1 work.

| Work that can overlap | Ownership and join |
| --- | --- |
| 1 and 5 | 1 owns the bounded math study. 5 owns the isolated visual path editor and templates. Neither changes the live service or workspace. |
| 3 and 4 after 2 | 2 owns the shared v2 specification, schema and golden exchanges. 3 owns Rust model evaluation. 4 owns the strict TypeScript client and draft. Both consume the same examples. |
| 6 and 7 | 6 adds fitting and runs in Rust. 7 joins 4 and 5 in a fixture-backed editor. 8 exposes the Rust results. 9 joins the two sides in Studio. |
| 10, 12 and 13 after 9 | Inspection, search and comparison own separate core modules, handlers, views and journeys. 11 follows 10 for replay. 14 checks the combined experience. |

Keep new work under `crates/emotiona-core/src/symbols`, `crates/emotiona-api/src/v2`, `apps/studio/src/symbols` and `docs/symbol-model`. Slice 3 registers the core module, 8 the router and 9 the workspace model dispatch and shared session actions. Feature slices register only their own entries. Give the active Studio and visual configuration owners priority on their existing files. Serialize overlapping manifest, lockfile, module list, router, workspace and shared fixture edits in ascending eligible slice order. Refresh from main and recheck combined registrations after each overlap. Each PR owns only its own plan section.

## Slices

### Slice 1: Bound exact and estimated calculations

- **Status:** in progress
- **Depends on:** solar-ridge/1
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Establish reproducible cost limits for decisions 5–6 before clients depend on a forecast. Publish the benchmark inputs, measurements, selected algorithm revisions, work formula, sample sizes, rare-count warning threshold and rejection rules. Include the exact marginal calculation, integer repair, and bit-length and state limits for intermediate values. Keep exploratory work isolated from production.

**Verify** Compare exhaustive enumeration and grouped counts on small unequal-weight models. Check the six-symbol 5×3 default with 25 shared lines in Both, a 6×5 game with over 25 lines and a large Any Pays table. Measure cold and repeated planning, search, a 500,000-draw run, memory and encoded sizes. Compare repeated sample estimates with known exact cases across independent sample domains. Require bounded time and memory, a usable default and predictable refusal before expensive allocation. If a required case cannot fit, report the measured constraint for a plan revision before Slice 2.

### Slice 2: Publish the v2 contract and independent examples

- **Status:** in progress
- **Depends on:** Slice 1, solar-ridge/11
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Define closed schemas, field errors, limits, canonical encodings and independent golden exchanges for model, forecast, plan, run, seed detail, swaps, search, comparison and bundles. Specify domain tags, retry rules, byte order, default tables, tie breaks and exact versus estimated provenance. Distinguish API, engine, estimator, fitter and bundle versions. Include rational payout keys, integer percentage targets in millionths of a percentage point, count and mass encodings and nullable metrics. Use decimal strings for integers beyond the safe wire range. Specify bounded arbitrary-precision integer and rational arithmetic in Rust and BigInt for exact client operations. Pin the Rust dependency and bit limits before freezing the fixtures. Even 60,000¹⁵ requires 239 bits before reduction.

Use the v1 seed, pool and budget limits. Bound requests at 64 KiB and responses at 8 MiB for ordinary operations. Define separate bounded bundle/import limits for full ordered IDs. Budget for dynamic key tables and the full trace using compact indices and paged breakdowns where needed. Pin deterministic limits for distinct planned keys, explicit counts and run-only keys from Slice 1. Never truncate silently. Validate model complexity before starting a run.

**Verify** Include a two-symbol equal-weight three-cell line where only AAA pays 3× and BBB pays 1×. The masses at 0×, 1× and 3× are 6/8, 1/8 and 1/8, with 25% hits and 50% expected RTP. Include complete, short, sampled, overflow and malformed examples. Check byte limits, duplicate keys, unknown versions, round trips and consistency of plans with traces. Leave v1 fixtures unchanged.

### Slice 3: Derive awards and probabilities in Rust

- **Status:** in progress
- **Depends on:** Slice 2
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Implement one validated model, grid sampler, award evaluator and forecast in the core for decisions 1–6. Return the grid and winning evidence on demand. Keep the hot draw loop free of per-draw explanation storage.

**Verify** Reproduce Slice 2 vectors, including forced rejection and retry. Exhaust small grids. With fair A/B cells and two three-cell lines sharing exactly one cell, the probability both read AAA is 1/32, even though each alone is 1/8. On AAAABBB with only three-match tiers paying A 1× and B 2×, Both selects the four As and awards 1×. On AAABBB it selects the three Bs. Check multiple winning symbols, tier gaps, equal-award Both ties, all-identical rows, direction reversal, equivalent weight ratios in the exact distribution and per-grid award sums. Check reproducible sampled counts, unit mass and the exact-to-estimated boundary. For six weights of ten with the first raised to eleven, verify boundary tickets, forced retries and roughly 96% unchanged cells over a pinned large stream. For 15 cells and six equal symbols, first tiers at three give zero losses, while tiers at five give 234,657,423,000 losing grids out of 470,184,984,576. Match exact marginal RTP in both forecast modes against small exhaustive cases.

### Slice 4: Validate the symbol draft and service client

- **Status:** in progress
- **Depends on:** Slice 2, solar-ridge/15
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Introduce a discriminated symbol client and draft alongside the nine-entry v1 types. Preserve invalid intermediate edits locally. Validate external JSON at runtime, including versions, numeric bounds, key uniqueness and ordering, method provenance, counts, trace indices, IDs, fills and consistency with the submitted plan. Reject caller-supplied thresholds or derived probabilities. Keep pending inputs separate from submitted snapshots.

**Verify** Consume the shared examples in strict TypeScript. Corrupt one field at a time, including an unseen run-only key, a fabricated count, a duplicate ID and a mismatched spec. Round-trip exact decimals and rational keys. Reject cross-version payloads. Exercise superseded responses and edits with no network.

### Slice 5: Draw paylines and resize the game grid

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

Mockup: [Payline editor, default 5×3](mockups/symbol-model/5.html)

**Outcome** Deliver an isolated editor for decisions 2 and 5. The study establishes the visual arrangement of line thumbnails, row choices and direction. Its immediate template replacement and partial Undo are prototype limitations. Extend it with dimensions and reversible resize. Accept supported bounds from the host. The study's fixed geometry and example button limits do not define the engine contract.

Start with 25 unique paths. Preview and confirm template replacement. Apply a copy, show its origin and mark it edited after a change. Support adding, selecting, editing and removing lines. Identify duplicates and their line numbers. Use one focusable group per column with keyboard row selection, touch targets, text coordinates and visible direction. Keep a single selected path readable without relying on color. Anchor resize at top left. Add or remove columns on the right and rows at the bottom, irrespective of direction. Preserve valid coordinates, mark missing or invalid positions and require repair or template replacement before using affected lines. Show affected tiers to the enclosing editor. Each direction change, path edit, resize or template replacement is one undoable change. Restore the previous draft, including direction, paths, tiers, dimensions and template state. Keep focus reachable after Undo and Remove.

**Verify** Recreate line 4 as rows 1, 2, 3, 2, 1. Change its first cell and choose Both. Undo once to restore direction while keeping the cell edit, then again to restore the path. Test direction alone, cancel a template replacement and remove one of 25 lines. The 24 remaining lines must show as edited. Exercise 26 or more paths, a single-row grid, duplicate and last-line handling, shrinking and expanding both dimensions, keyboard navigation, 320 px, touch, reduced motion and 200% zoom.

### Slice 6: Fit, generate and check symbol pools

- **Status:** in progress
- **Depends on:** Slice 3
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Implement the proposed fitter, explicit allocation, supply estimates, deterministic selection, shuffle, metrics and five checks in the core. Preserve the original plan alongside the run key table, full draw indices, per-key fills, observed totals and ordered retained IDs. Use checked wide arithmetic for products, squares and comparisons. Specify reproducible square-root comparisons at tolerance boundaries.

**Verify** Include these rounding cases in addition to the ten-seed example.

- For N = 100,000, 30% hits, 96% RTP and positive returns of 1×, 2× and 5,000× with forecast masses [0.2, 0.05, 0.00001], Medium initially rounds to 11,995, 17,995 and 10 hits respectively. Move 1,985 hits from 2× to 1×. Confirm 96% instead of 97.985% with identical hit count.
- For N = 100, 30% hits, 60% RTP and payouts [0, 1, 2, 150], High initially rounds to 30 hits at 1×. Recover 30 at 2× and disclose coincident profiles. At N = 1,000 with 300 hits, 96% RTP and positive keys of 1×, 2× and 1,000×, no integer fit reaches tolerance. Report a miss and allow diagnostic generation.
- At N = 1,000 with only 1× wins, 30.01% hits and 30.01% RTP, accept 300 hits and 700 losses when both keys have support. Each error is 0.01 percentage points.

Also cover infeasible and sample-limited targets, zero hits, all hits, a single positive key, equal remainders, zero quota, unknown mass, unexpected real awards, tiny probabilities, missing fills and empty denominators. Confirm exact and just-outside checks, first qualifying selection, full history after fill, seed overflow and identical results across repeated runs.

### Slice 7: Author symbols, awards and quotas together

- **Status:** in progress
- **Depends on:** Slice 4, Slice 5, visual-configuration/2
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Deliver a fixture-backed editor for both modes. Reuse the payout editor's accessible input, live feedback and review patterns. Show weights and normalized chances beside each symbol, per-line or whole-grid units beside awards, and the effective total stake. Preview a grid and explain each winning path or symbol. Only active rules block Apply or enter the request. Preserve dormant paths and tiers in the draft, flag incompatibilities and require repair on reactivation. Bind tiers to stable symbol IDs in both modes. Review effects before deleting a symbol. A replacement gets a fresh ID even with the same name. Undo restores the original mappings.

Use editable lists of minimum count and award pairs. Remove a tier explicitly. Preserve raw invalid input through blur and review, with inline correction before applying. Accept ungrouped decimal input with a period or a single unambiguous locale decimal separator. Reject ambiguous grouping, zero awards and more than two fractional digits. Never silently strip commas or round. Keep the study's unlinked validation separate from the live symbol spec.

Show expected payout odds as read-only. Update provisional values while editing, coalesce expensive forecasts and flush on release. Surface calculation method and uncertainty beside results. Support fitted and explicit counts, unresolved keys, field-level repair, review, Apply and Cancel. Show how any count or weight adjustment changes the plan.

**Verify** Exercise missing names, duplicate IDs, invalid weights, sub-cent input, descending awards, an invalidated tier after resize, switching modes and restoring the exact draft. Show a weight edit changing expected odds, a quota edit leaving odds unchanged and a sampled miss distinct from a known impossibility. Test keyboard and phone flows. Verify that `1,5` becomes 1.5 in a decimal-comma locale or receives an error, never 15. Keep `1.234` visible with an error. Switch from 25 lines to Any Pays and resize to 2×3. Allow valid Any Pays rules, flag Lines on return and verify Undo. Delete and recreate a name across modes without inheriting its awards. Exercise the every-grid-pays warning.

### Slice 8: Serve bounded symbol plans and runs

- **Status:** in progress
- **Depends on:** Slice 6, solar-ridge/2
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Register stateless v2 forecast, plan and run handlers under the existing API boundary. Forecast a valid model even while targets or quotas need repair. Reject unknown fields, unsupported versions, excessive work and invalid specs with recoverable codes and paths. Keep CPU work off async workers and under the service's concurrency and drain controls, including expensive forecasts. Preserve busy retry guidance.

**Verify** Run shared exchanges through real HTTP. Compare plan and embedded plan, enforce request, response and work bounds, and cover cancellation, saturation, maximum cases and authenticated routing when enabled. Verify the v1 studies and unknown-version errors still work.

### Slice 9: Generate and understand a symbol run in Studio

- **Status:** in progress
- **Depends on:** Slice 7, Slice 8, visual-configuration/3, solar-ridge/16
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Wire the editor into Targets and connect the live run to Playback, Overview and recovery. Use version-aware adapters for dynamic exact returns, display groups and run-local key indices. Keep sampling order separate from draw order. Preserve the tour and hide actions until their version supports them.

**Changes for members** Choose a model, review a forecast and generate a separate result. Scrub draws, inspect shortfalls and adjust the budget, pool or draft without losing the failed run.

**Verify** Key each request to game, client, spec and request identity. Ignore stale completions after A → B → A, discard, game change or unmount. Disable Generate through pending edits, require an exact plan match and retry failures manually. Exercise both modes, an estimated plan, a successful pool, a shortage and a zero budget. Compare chart totals and first divergence against exact amounts. Reopen v1 and v2 snapshots after switching drafts on desktop and phone.

### Slice 10: Explain a seed and edit the retained order

- **Status:** in progress
- **Depends on:** Slice 9, solar-ridge/5
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Extend inspection and ordered swaps to the new model. Recompute one requested seed from the immutable spec in Rust. Return cell IDs, matched coordinates, winning counts, direction, component awards, stake and exact result. Validate every pair sequentially against current membership and equal exact total return. Replace in place, atomically, maintaining the ordered edit history and fingerprint.

**Changes for members** See why a seed won, lost or was discarded. Swap a retained seed for another paying the same amount and undo without changing the original Playback.

**Verify** Trace overlapping lines, a losing grid, an unseen amount and two Any Pays winners. Swap different winning patterns with identical returns. Reject amounts that only match after rounding, wrong-game responses, out-of-budget seeds and an invalid second pair. Check order, stable run ID, Edited label, pre-swap history, unchanged metrics and full Undo.

### Slice 11: Export and verify versioned symbol runs

- **Status:** in progress
- **Depends on:** Slice 10, solar-ridge/6
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Extend Checks and replay under explicit version dispatch. Canonicalize typed generation inputs, expanded paths, ID-to-weight and award mapping, resolved quotas, fit basis, sample method and parameters, algorithm revisions and ordered edits. Hash with a distinct SHA-256 domain. Keep presentation, title, game ID and session ID outside math identity. Validate and carry symbol labels and art separately. Order equivalent fields canonically, preserving order where it affects evaluation.

Regenerate in Rust from the bundle alone without rerunning search or consulting mutable templates. Verify fingerprint, plan, checks, classification, ordered IDs and any supplied derived evidence before changing session state. Reject unsupported version combinations and oversized or malformed input. Preserve foreign game isolation and exact restoration.

**Changes for members** Review observed values against targets, export a pool or diagnostic and reopen it with the original rules and results. Earlier v1 files still open through their existing reader.

**Verify** Round-trip exact, sampled, edited, optimized when available, empty and short runs. Tamper with a path, weight, estimator version, award, swap, ID order and verdict independently. Test whitespace and key rearrangement, same-title foreign imports and cancellation. Verify unchanged v1 fingerprints and results.

### Slice 12: Search symbol frequencies without moving the goal

- **Status:** in progress
- **Depends on:** Slice 9, solar-ridge/7, solar-ridge/17
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Search only valid integer symbol weights. Freeze geometry, mode, paths, awards, seed, budget, pool, targets, resolved quotas and source target σ. Carry the original fitting weights and forecast settings in a variant's fit basis so Rust can recompute and validate the frozen reference even after re-export or another search. A normal math edit explicitly exits that comparison and refits. Reject submitted swaps. Offer the original unedited inputs only by explicit choice for an edited run.

For a variant, validate the original allocation against the frozen source key table. Join the new forecast by exact amount. Give newly seen keys zero quota and preserve missing zero-count source keys in provenance. Require every positive quota to have support in the ordinary variant forecast before a step can be selected. Apply this same rule to generation, further searches and replay. Ordinary explicit draft reconciliation resumes only on leaving the frozen basis.

Start with the source. Use a versioned, bounded deterministic sequence of single-weight increases and decreases, fixed sample streams shared across competing proposals and stable tie order. Minimize the largest unrounded positive quota-to-probability ratio. Reject a proposal missing required support. Recheck finalists against the ordinary planning method and include the source as fallback. Report an unchanged best honestly. Do not promise the free-bucket optimum is achievable.

**Changes for members** See which weights changed, the limiting payout and the estimated effect, pause or select a step, then explicitly generate a separate unswapped variant to measure actual fill.

**Verify** Reject budgets below pool size. Check repeatability, ties, missing support, no improvement, stale selections and search limits. For source keys [0, 1, 2] with counts [6, 4, 0], allow forecast keys [0, 1, 3] and refuse [0, 2, 3]. Verify frozen counts and target σ through selection, generation, a second search and replay even when fresh fitting would differ. Preserve the edited source. Whichever of 10 and 12 lands second tests the edited entry. Whichever of 11 and 12 lands second verifies variant replay.

### Slice 13: Compare actual returns across models

- **Status:** in progress
- **Depends on:** Slice 9, solar-ridge/8
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Validate same-game identity at the service boundary before comparison. Extend the service and view to align by union of exact normalized returns, including conversion of v1 half-stakes. Distinguish an absent key, an unseen forecast and an observed zero. Compute supply against each run's own quotas. Subtract baseline from active before rounding. Use edited memberships for overlap and the active retained count as denominator.

**Changes for members** Compare a variant with its source or two eligible runs. See model, rule, stake, weight and award differences, forecast method, estimated versus actual fill, candidate and retained metrics, deficits and shared IDs. A shared seed ID need not produce the same grid or payout.

**Verify** Check different key orders, unequal line counts, equivalent rational returns, mixed v1/v2 runs, both directions of comparison, empty populations, edits and same-title foreign games. Whichever of 10 and 13 lands second verifies that swapping one seed in otherwise identical symbol pools reduces overlap by one while preserving metrics. Whichever of 12 and 13 lands second verifies the variant defaults to its source. Preserve the reference 92,217 shared IDs and 34.71 percentage point candidate RTP change.

### Slice 14: Verify the combined Studio workflow

- **Status:** in progress
- **Depends on:** Slice 11, Slice 12, Slice 13, solar-ridge/9, visual-configuration/4
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Add cross-feature regression journeys, reproducible study inputs and member guidance. Keep the existing thirteen-stop tour on its v1 inputs. No new tour or standalone artifact is required.

**Verify** On desktop and phone, configure a custom game, change a line and award, resize, review, generate, diagnose a shortfall, inspect, swap, search from the original, generate, compare and replay. Cover exact and estimated forecasts across both modes. Restore a paused personal workspace after a tour and foreign import. Verify the unchanged 0.030% → 0.031% slider exercise and restoration, seed 50,430 at 150×, initial fill 208,421, 5,442 missing at 110,000 draws and the saved variant's 101,960 fill.

## Considered and set aside

- Editable amounts in the nine-bucket engine would still leave the match rules unable to explain a seed.
- Directly adjusting derived payout odds could create a distribution no permitted symbol weights can produce.
- Exhaustive evaluation of every grid scales poorly. Six symbols on 5×3 already give 470,184,984,576 grids. Independent per-line sampling loses joint wins. The bounded estimator samples whole grids instead.

## Delivery and risks

Use focused failing cases for each behavior, then the applicable Cargo, Vitest and Playwright checks and `corepack pnpm check`. Follow the [contributor instructions](../../AGENTS.md) for isolated previews, branch policy and current-head CI. Test the changed journeys locally and leave the full browser suite to CI. Keep the existing builds independent. A plan merge authorizes no implementation or deployment.

A small change in sampled support can shift fitted counts. Show those changes before Apply and preserve the forecast version for replay. Many keys can make exact quotas unwieldy. Use searchable or paged detail and show nonzero quotas first while keeping every key accessible. Benchmark before setting limits, reject unsupported work explicitly and preserve drafts on failure.
