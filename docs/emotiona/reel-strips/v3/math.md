# Reel engine 3

The [service contract](README.md) defines the wire format. The [calculation study](../calculation-limits.md#admission-decision) defines the cost formulae. This revision fixes the choices left open by the study, including the sample schedule, shuffle and search evidence. Never choose a method by elapsed time.

## Grid and awards

Read each column from its own circular strip. For reel i of length nᵢ, choose one independent uniform top stop tᵢ. Row r contains the symbol at index (tᵢ + r) mod nᵢ. Stop zero and the direction of traversal are significant. Use this **one grid** for the entire evaluation, including overlapping paths. A manual window in the editor has no effect on the draw.

For **Lines**, read each path from each enabled end. Take the maximal uninterrupted run of the first symbol and the highest threshold it reaches. Ignore ends without an award. For `both`, prefer the longer paying run, then the larger award, then the left edge. Pay at most once per path, even on a full match. For example, on AAAABBB with only three-match awards of 100 for A and 200 for B, A wins with four cells. On AAABBB, B wins. Charge one stake for every path including losers.

For **Any Pays**, count each ID over the whole grid. Pay its highest reached tier once. Add awards across symbols and charge one stake.

Write A for total hundredths and T for stakes. The return key is **A/(100T)** reduced to lowest terms. Two 800 awards on two paths give `8/1`. A single such win gives `4/1`. Group by the exact key even when different combinations of awards produced it.

## Stream revision 1

Each attempt hashes exactly 32 bytes with SHA-256. All integer fields are unsigned big-endian. For a bound n, take the first eight digest bytes as u. Multiply u × n at full width. Reject if the low 64 bits are less than 2⁶⁴ mod n. Otherwise the high 64 bits are the index. Retry only this lane. After eight rejections fail with `retry_exhausted`. Never wrap the attempt or substitute a remainder.

| Offset | Bytes | Value |
| ---: | ---: | --- |
| 0 | 15 | ASCII `emotiona-reel-v` |
| 15 | 1 | Revision byte 0x01 |
| 16 | 1 | Domain below |
| 17 | 8 | Counter |
| 25 | 4 | Lane |
| 29 | 3 | Attempt, 0 through 7 |

| Domain | Counter | Lane and bound |
| --- | --- | --- |
| 0 · generation | Start seed + zero-based draw index | Reel i, nᵢ |
| 1 · ordinary | 20,261,215 + sample index | Reel i, nᵢ |
| 2 · arrangement trial | 20,261,215 + trial grid index | Reel i, nᵢ |
| 3 · proposal | 20,261,215 + proposal index | Lane 0 selects a reel in X columns. Lanes 1 and 2 each select a position on that reel. |
| 4 · shuffle | Run start seed | Lane j, bound j + 1 |

All indices here start at zero. The generation counter is a zero-extended u32. Wide counter test cases exercise the primitive alone. Reopening a seed uses domain 0 directly. For lengths 8, 10, 12, 14 and 16, the first ordinary vector is [7, 4, 2, 6, 12] and the first trial vector is [1, 3, 5, 12, 11]. Neither stream depends on the strip contents or the run seed.

## Forecast revision 1

Apply [admission](../calculation-limits.md#admission-decision) before large allocations. Let X be columns, R rows, L lines, S symbols and C = XR. Let g be the GCD of all awards. Bound A by M = L × largest award for Lines or the sum of each symbol's highest award for Any Pays. Reject **K = 1 + M/g > 1,024** even if some awards are unreachable. K reserves space for zero, planned keys and additional observed returns together.

Group the ordered windows of each reel by identical contents and keep their multiplicities. The first pass visits at most 2,048 stops. If reel i has wᵢ distinct windows, grouped enumeration has ∏ wᵢ leaves. Multiply multiplicities at each leaf and score once. A leaf costs E + X units. E is C + XL for one edge, C + 2XL for both or 2C + 16 for Any Pays.

Any Pays also permits convolution of complete visible symbol-count vectors. For admission use **ordered** wᵢ before merging equal count vectors. Begin with U₀ = 1. With sᵢ distinct symbols in the first i strips, bound layer i by the smaller of Uᵢ₋₁wᵢ and choose(iR + sᵢ − 1, sᵢ − 1). Charge 16 per possible transition Uᵢ₋₁wᵢ and 16 per final vector. Reserve 128 bytes per entry in the largest adjacent pair of layers. During evaluation add count vectors and multiply masses, combining identical sums. The combinatorial bound gives no probability information.

1. An exact method must fit 250,000 states, 20,000,000 work units and 72 MiB including shared storage. Use the cheaper eligible exact method, preferring count convolution on ties. Its common denominator D = ∏ nᵢ includes all stop tuples even when windows repeat.
2. Otherwise score exactly 65,536 complete grids on domain 1 with unit mass each. The denominator is 65,536. Reuse the same stops for equal-length paired forecasts. Mark a difference as estimated if either operand uses sampling.
3. Apply the [whole-job charges](../calculation-limits.md#price-the-whole-job) including the marginal, draws, up to one comparison pair, trials and ordinary rechecks. A sampled grid or draw costs E + 8X. Reject above 250,000,000 units or 72 MiB. Keep the method and sample size fixed on failure.

Charge the source ordinary method and marginal once. Each additional forecast reserves H + max(20,000,000, 65,536 × (E + 8X)), with H the study's marginal charge for that model. Count an extra forecast for each fit basis with different strips. Search reserves 16 × 4,096 trial evaluations and two additional forecasts even if fewer proposals survive. Preflight each changed model too. For two reel runs, take the active side as source, reserve one additional forecast per side at its own dimensions and charge both draw budgets. Process the legs sequentially. Mixed comparison applies each version's own admission to its leg.

Preserve **exact candidate RTP** in percentage points in all three methods. Use the [marginal formulae](../calculation-limits.md#exact-means-and-joint-outcomes) with denominator D even when the joint table is estimated.

- A fixed row offset permutes a reel's stops. One path therefore sees independent per-reel frequencies. For Both, partition the path into full matches and maximal left and right runs with the gap factors in the study. Choose the winner before adding its moment. Sum path moments and divide by DT. Same-count reorderings preserve this mean.
- For Any Pays convolve each symbol's one-dimensional window-count histogram across reels, weight by its highest reached tier and sum the moments over symbols. Divide by D. A reordering can change these histograms and the mean.
- A tier is unreachable when it never wins on positive marginal mass. For Lines include the edge contest. For Any Pays distinguish an exact winning tier from a threshold always superseded by a higher one. Keep these tiers in the model. Another combination may pay the same total.

For hits and multiple paying lines use the joint table of grids. Derive hit percentage from nonzero mass. Count grids with at least two winning paths once each before grouping by payout. Report null for this second rate in Any Pays. Only a joint proof establishes certain payment. This revision uses an exhaustive table with zero loss mass. A sample with no losses leaves loss support unseen.

Use checked integers. D can equal 2⁶⁴, requiring **65 bits**. A ≤ 6,400,000,000. The raw first moment fits 97 bits and 100TD fits 77. Use checked u128 for these values, wider integers for cross-products, and at most 2,048 magnitude bits for downstream arithmetic including intermediate values. Cancel common factors before multiplying. Clients use arbitrary-precision integers for exact operations. Enforce digit and bit bounds before accepting external values.

## Planning, selection and verification

Apply [fitter revision 1](../../symbol-model/v2/math.md#fitter-revision-1) unchanged to the **reel forecast**. This includes nearest hit count, endpoint tolerance, profile interpolation, remainder ordering, eight repair passes and variance ordering. Use only positive mass as support. Resolve explicit counts once per forecast key in ascending amount order, including zero counts. Preserve both the requested targets and the fitted target variance when counts are explicit. A normal edit changing the key set requires a new fit or explicit reconciliation.

Exact absence proves impossibility. Sampled absence is unseen. Keep a zero entry even if its mass is zero. Flag 1–29 sampled observations as sparse. Reject unsupported positive quotas with the first affected key in ascending order and its evidence. A model that always loses admits all losses with zero hit and RTP targets. A positive target that requires unavailable wins fails. Leave the draft intact.

For every positive quota q with mass m over d, form qd/m. The largest ratio limits supply, preferring the smaller return on ties. Round up **once** for estimated draws. Projected fill at budget B is the sum of min(q, floor(Bm/d)) over the funded keys. An estimate can be larger than the budget or u64.

Draw the entire budget in seed order. Keep the earliest IDs up to each quota. Mark its one-based first fulfillment or null for unfunded and unfilled keys. Overall fill is the greatest fulfillment when every funded key filled, otherwise null. A newly drawn key missing from an estimate keeps its true return and has implicit quota zero. Preserve the plan and remap all draw indices to the ascending union of forecast and drawn keys.

Concatenate retained IDs by ascending return, then draw order. For j from length − 1 down through 1, exchange positions j and the index from domain 4. This is the original Playback order. For an ordered edit replace a currently retained ID in place with a currently discarded ID from the same draw range and exact return. Validate against the order after each preceding edit. Reject the entire list on the first bad pair. Undo by removing the last edit. Keep the original order and trace.

Use the [population metrics and five checks](../../symbol-model/v2/math.md#run-checks-and-edits) for projected counts and retained results. For n entries with stake returns k, payout is Σk, RTP is 100Σk/n, hit rate is 100 × positive count/n and variance is Σk²/n − (Σk/n)². Empty populations have zero payout and null rates and variance. Missing metrics fail checks. Test RTP and hit within 0.1 percentage points each, standard deviation within 1/20 stake using the exact squared test, exact pool size and every quota. Only five passes produce a pool. A zero budget returns an empty diagnostic with null fills and five failed checks.

## Arrangement search revision 1

Start from an unedited submitted spec with budget at least pool size. To search from an edited run, explicitly choose its original inputs and send an empty edit list. Preserve the edited run. Fix all inputs except the order of stops within each reel. Retain the [original fit](README.md#frozen-variants) through every step.

1. Reserve trial 0 for the source. Try proposal indices 0 through 127, stopping once 15 different swaps survive. Sort the two positions of each proposal, discard equal symbols and duplicate triples, then sort the survivors lexicographically by (reel, from, to). Number them from 1. Each swaps two positions on one reel of the **same current source**.
2. Evaluate every trial, including the source, on the same 4,096 full stop vectors from domain 2. Missing support for any positive quota makes a trial ineligible. Otherwise compare unrounded limiting ratios, smallest first. Break ties by lower trial index. Keep the source as fallback even if trial 0 is ineligible.
3. Recheck the source and at most one contender with their ordinary methods. Take the best eligible alternative only when it beats trial 0 or trial 0 lacked support. Recompute eligibility and supply using ordinary masses. An ordinary source must support its quotas. Select the contender only with support and a strictly smaller ordinary ratio. Otherwise return the unchanged source. A tie after rounding alone cannot decide the outcome.
4. Expose trial evidence separately from the ordinary evidence. Fill is diagnostic and does not rank trials. A selected spec must pass ordinary admission, fit-basis checks and wire limits before use. Cancellation discards partial work. Generation is a separate request, and replay never runs search.
