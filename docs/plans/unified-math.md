# Unified game math

**Status:** proposed

The owner picked the whole plan for parallel implementation and merge on green on 2026-12-15. Build records the pick separately.

[Planning index](../plans.md) · [Symbol rules](symbol-model.md) · [Reel strips](reel-strips.md) · [Version history](release-history.md)

**Goal** Define a game once, plan its returns, find seeds that earn them, and verify the exact odds of playing the exported pool.

## Why

Studio asks authors to choose between three models. The fixed payout study can plan wins without a grid. The other two evaluate grids but keep separate drafts. An author who wants a planned mix, custom paytable and ordered reels needs all three capabilities together. A payout selected directly cannot supply evidence of a winning line.

## Decisions

1. Use one game configuration for dimensions, symbols, awards, paylines, evaluation rules and reel settings. Keep the planned payout mix central to seed discovery. Confirmed 2026-12-15.
2. Support optional manual payouts, locked settings and automatic optimization of unlocked inputs. Compare natural, planned and final distributions across Game, Targets, Generate, Analyze and Export. Confirmed 2026-12-15.
3. Keep each payout’s share fixed. Manual seed weights change the relative likelihood of outcomes within that payout and preserve RTP. Confirmed 2026-12-15.
4. Start the implementation series at 1.0.0. Prioritize parallel work with minimal conflicts and merge the plan and all slices on green. Confirmed 2026-12-15.
5. Land the [hands-on 0.x tour](interactive-tour.md#release-order) before 1.0.0. This later instruction limits when Decision 4 applies. Parallel work can continue (December 15, 2026).

## Proposed behavior

Start with a playable, fully specified 5×3 Lines game. A member can go straight to Targets. Every award has a concrete default, and manual edits lock the value. Offer independent symbol draws or contiguous windows from cyclic strips as settings of the same game. Only the active source supplies probabilities. Keep the inactive draft for switching back and flag invalid references. Preserve Lines directions, bet per line, highest qualifying match per line and Any Pays. Express total win as a reduced fraction of total stake. A hit pays more than zero, including a partial return. Leave new mechanics such as wild substitution and bonus rounds for separate rules and replay designs.

Use existing bounded fitting and explicit counts. A pool of N distinct seeds has integer quotas q summing to N. Show requested percentages and the resolved counts before generation. Lock the accepted counts and exact payout keys across search, including changes in stake. A change to targets starts a new fit explicitly. Show achieved RTP, hit rate, volatility and maximum alongside requests. Keep volatility as a fit preference, enforce a hard maximum on retained returns and report any residual or conflicting target. Never silently renormalize missing payouts.

For a full bucket, select the payout with probability q/N and then a seed with probability w/sum(w) within that bucket. Default every weight to 1. Manual weights are positive bounded integers. Equal weights give every retained seed probability 1/N. Offer automatic balancing across distinct winning patterns within the bucket, preserving pinned weights, and an equal-weight reset. Show concentration and each seed’s effective chance. Weighting cannot repair missing seeds, improve aggregate RTP or alter the natural game odds.

Use this common example in independent tests. Of 10 seeds, six pay zero, three pay 2× and one pays 3×. At weights 1, 2 and 3 the three 2× seeds have unconditional probabilities 5%, 10% and 15%. RTP stays 90%, hit rate 40% and maximum 3×. Removing one 2× seed leaves a shortfall even if the others have large weights. A separate tiny executable grid fixture must prove the evaluator and replay paths.

## Slices

**Before the first implementation merge** Check [the tour plan on main](interactive-tour.md#slices). Keep host auto-merge off for slice 1 and hold its merge until all five tour slices have merged and main is still on 0.x (Decision 5). Then apply the existing merge-on-green policy to the current head in the order below. This is a merge constraint only.

Start 1, 2, 3, 4, 5 and 6 together. Each can test against the examples above or existing evaluators using private fixtures. Slice 1 alone owns shared schemas and cross-language vectors. Starters 2–6 test in isolation using private fixtures and temporary adapters. Build must hold their merges and leave host auto-merge off until 1 lands. Each starter then updates from main, replaces its own temporary adapters with v4 types, runs the shared vectors and gets fresh green checks before merge. Reserve core module registration for 1 using empty module roots where needed, service registration for 9, saved-game adapters for 10 and Studio routing for 12. Keep new UI work isolated until wired. Each slice updates only its own plan section.

**Merge order** Land 1 first, even if other implementation checks finish earlier. This is a merge constraint only. Use a major Conventional Commit subject and squash title on 1 alone. Verify the existing history calculator takes the current 0.x line to 1.0.0. Plan and status PRs remain ordinary docs changes. Subsequent slices follow normal 1.x bumps. Keep application versions independent of data format versions. Before each squash, check the proposed subject and body against the history calculator on current main. Remove incidental breaking footers. Hold the merge if the prediction differs from 1.0.0 for 1 or a normal 1.x increment thereafter. Version 1.0.0 marks the contract milestone. Members see the unified workflow at 12. No deployment or tag is requested.

Until 12, keep v4 provisional behind test-only entry points, including service routes, saves and exports. Build assigns one owner at a time for shared amendments. Update validators, fixtures and consumers together. Freeze the public contract at cutover and version incompatible changes thereafter.

### Slice 1: Unified game contract and 1.0.0

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Define the canonical game, target, resolved plan, run and weighted pool exchange in Rust and strict TypeScript (Decisions 1–4).

Own the new v4 boundary, validators, identities and fixtures. Separate presentation, editable drafts, resolved active settings, immutable generation evidence and ordered edits. Include stable symbol IDs, exact keys, stake, locks, provenance, limits, algorithm versions and deterministic tie breaks. Use decimal strings for unsafe integers. Reject malformed, oversized or ambiguous data before allocating. Keep v1–v3 dispatch intact. Use `feat(math)!: define unified game math` for the implementation and squash.

Specify canonical fingerprint bytes with ordered fields, exact integer encoding, stable ID order, preserved strip and edit order, explicit domain separation and cross-language digest vectors. Include search budget, rejection evidence, original and edited membership, weight fingerprints and saved snapshots from the start.

Pin the independent source to the existing v2 cell stream and the strip source to the v3 stop stream, including their distinct domains, ordering and rejection rules. Record source, stream revision and evaluator revision per run. A seed alone does not identify a grid across source changes. Pin actual, forecast and search vectors for each source. Validate against the active engine’s limits on edit, switch, proposal, import and replay. Reject a 6×7 independent grid even when the corresponding strips are legal. Preserve the previous valid game on a failed switch.

**Verify** Round-trip identical grid and weighted vectors across languages. Reject corrupt IDs, inconsistent dimensions, invalid lines, overflow and unknown versions. Test release history with a 0.x predecessor, this squash and an ordinary follow-up. Verify actual main history after merge.

### Slice 2: Grid evaluation and natural odds

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Produce a deterministic grid, award breakdown and natural distribution for either source (Decision 1).

Wrap existing symbols and reels evaluators in a private core module. Preserve strip origin, adjacency, line stake and Any Pays. Use exact marginal RTP and identify sampled forecasts with sample size and sparse evidence. Distinguish proven impossible from unseen.

**Verify** Exhaust tiny strips including a wrap and tiny independent grids. Check seed-to-grid and stop vectors for both sources. Compare totals and detail with existing engines, including opposite directions and multiple simultaneous line wins.

### Slice 3: Payout planning and feasibility

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Resolve requested odds or fitted targets into exact quotas (Decisions 1–2).

Own the core planner. Reuse fit tolerances, integer rounding and bounded repair. Accept explicit keys beyond sampled support for investigation. Diagnose negative counts, excess totals, cap conflicts, impossible awards, sparse evidence and limiting buckets. Permit an unseen target in bounded search. An impossible key blocks generation for that configuration but may be solved by an unlocked change.

**Verify** Check the example, fractional stakes, rounding ties, zero hits, incompatible locked awards, sampled misses and no silent quota drift.

### Slice 4: Conditional seed weights

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Compute exact probabilities for complete pools (Decision 3).

Own the core weighting module. Distinct seeds yielding identical grids count separately toward quota. Report distinct visible grids and the largest combined grid probability per bucket, grouping identical row-major symbol IDs regardless of stop index. Validate one current member per seed and weights from 1 to 1,000,000. Use checked wide sums and exact fractions. Group by canonical awarded rule IDs and counts, with one group for losses. For automatic balance give each unpinned seed the rounded ratio of largest group size to its group size, minimum one. Retain pins and show achieved shares. Use unbiased integer draws at both stages.

**Verify** Prove bucket mass, moments and total probability by summation. Test repeated grids from different seeds, singleton buckets, all pinned, skew, reset, duplicates, invalid weights, deterministic draw boundaries and maximum pool size.

### Slice 5: Game editor

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Compose one isolated Game editor using existing Studio controls and local fixtures (Decisions 1–2).

**Changes for members** Members can edit a single playable game and inspect what each win pays.

Own the new editor directory. Support dimensions, symbols, optional award edits, Lines and Any Pays, paths, frequencies, strip order and preview. Use explicit resize and source changes with a summary of affected paths or references and cancel. Expose per-setting locks and bounds, with structural rules fixed by default.

**Verify** Exercise starter, custom awards, source round trip, invalid referenced symbol, resize cancellation, keyboard and phone widths.

### Slice 6: Targets and distribution views

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Build isolated Targets and Analyze components against the common example (Decisions 2–3).

**Changes for members** Members can see which payouts limit generation and compare odds before and after selection.

Own new distribution components. Show fitted and explicit mixes, quota approval, expected draws, shortfalls, evidence quality and natural, planned and final columns aligned on exact keys. Include zero and run-only keys. Show weighted metrics, distinct grid counts and combined grid concentration. Separate observed partial counts from final probabilities.

**Verify** Test the example, indistinguishable rounded labels, sparse forecasts, infeasible targets, partial pools and accessible narrow tables.

### Slice 7: Locked search and seed collection

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1, Slice 2, Slice 3

Picked for a build by the user on 2026-12-15.

**Outcome** Find real seeds under the accepted plan using the shared contract, evaluator and planner (Decisions 1–2).

Own core search and collection. Start with fixed settings. Allow bounded, seeded proposals for unlocked award tiers, frequencies, strip composition or order and opted-in dimensions within valid bounds. Preserve IDs, locks, valid lines and accepted return keys. Rank by quota feasibility then limiting supply and expected draws, break ties deterministically and reforecast finalists. Revalidate every proposal against its active source. Show changed natural odds against the unchanged accepted mix in the diff for explicit selection. Freeze the selected game before collecting unique seeds in deterministic order. Record budget, cancellation, rejected draws, shortfalls and original fit basis.

**Verify** Prove all-locked equivalence, bounded search, a repaired missing payout, invalid resize rejection, stable results across scheduling and no cross-configuration pooling.

### Slice 8: Weighted export and independent replay

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1, Slice 2, Slice 4

Picked for a build by the user on 2026-12-15.

**Outcome** Verify exported membership and weights without rerunning optimization (Decisions 1–3).

Use the canonical exchange, actual evaluator and exact sampler. Own core pool assembly, edits and replay. Bind each retained seed to its run and earned bucket. Allow only same-payout replacements from verified candidates. Reset replaced weights and require explicit repinning. Replay ordered edits, validate counts, uniqueness and totals, and fingerprint final membership and weights separately. Emit portable two-stage sampling data and deterministic draw vectors. Reject incomplete pools for play.

**Verify** Recompute each seed and metric from a fixture bundle. Reject tampered game, award, seed, duplicate, wrong-bucket swap, weight, stale fingerprint and truncated payload. Confirm edits leave original playback unchanged.

### Slice 9: Generation service and client

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 7, Slice 8

Picked for a build by the user on 2026-12-15.

**Outcome** Expose integrated forecasting, fitting, search, collection, edits, verification and export (Decisions 1–3).

Own API routes and typed client. Wire search output to pool assembly, validate both boundaries, preserve resource limits, cancellation, authorization and reproducible errors. Keep incomplete runs inspectable. Reject stale edits against changed revisions.

**Verify** Drive the real service from starter to verified weighted export and replay. Cover cancellation, exhausted budget, hostile payloads, stale updates and legacy requests.

### Slice 10: Saved games and legacy compatibility

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on 2026-12-15.

**Outcome** Persist unified drafts and immutable run snapshots with the new schema (Decisions 1–3).

**Changes for members** Existing work stays accessible with a clear path to start a unified game.

Own storage, save and restore adapters. Preserve account isolation, sharing, copying, autosave and revision checks. Retain v1–v3 artifacts and their original replay. Copy a selected symbol or strip draft into a new game without mutating its source. Import only targets from direct-payout studies with explicit rules selection and a fresh feasibility check. Never fabricate a historical grid.

**Verify** Reopen mixed histories, test failed conversion rollback, stale saves, private access, public copies and old replay fixtures.

### Slice 11: Generate and inspect weighted seeds

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1, Slice 4

Picked for a build by the user on 2026-12-15.

**Outcome** Build an isolated run workspace using the contract and sampler vectors (Decisions 2–3).

**Changes for members** Members can favor a particular winning pattern and see exactly how often it will appear.

Own Generate and seed detail components. Show lock changes, candidate comparison and acceptance, progress, cancellation, quota fill, grid evidence and immutable playback. Provide weight entry, pin, balance, reset, same-bucket swap and undo with effective probabilities. Disable playable export on invalid or partial results.

**Verify** Test weight edits against the example, stale selection, changed membership, keyboard use, phone layout and unchanged payout shares.

### Slice 12: Studio integration and cutover

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 5, Slice 6, Slice 9, Slice 10, Slice 11

Picked for a build by the user on 2026-12-15.

**Outcome** Connect the editors and run workspace to the live client and persistence (Decisions 1–3).

**Changes for members** The full workflow opens from a single game with no model picker.

Own shell, navigation, state adapters and activation. Replace new-game model selection with Game, Targets, Generate, Analyze and Export. Keep archived studies reachable. Invalidate stale forecasts on math changes, keep past runs immutable and prevent delayed responses from overwriting newer drafts. Wire import, export and replay. Update existing journeys affected by cutover and keep help and tour entry points functional.

**Verify** Run desktop and phone journeys from starter and custom strips through search, manual weights, save, reopen, share, export and replay. Verify old study access and conflict recovery.

### Slice 13: Guided example and help

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 12

Picked for a build by the user on 2026-12-15.

**Outcome** Teach the shipped workflow with a reproducible example (Decisions 1–3).

**Changes for members** Members can follow a win from the paytable through the plan to the weighted export.

Own tour, help and example content. Use the integrated routes and real verified seeds. Explain the distinction between symbol frequency, payout share and conditional seed weight. Demonstrate a shortfall, an unlocked repair and a weight edit with constant RTP. Preserve existing saved tour progress safely.

**Verify** Replay the example end to end on desktop and phone, verify displayed numbers against exported odds and check resume, exit and restart.
