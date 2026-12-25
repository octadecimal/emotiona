# Symbol engine 2

This page and the [wire contract](README.md) freeze the calculation rules. The [cost study](../calculation-limits.md) supplies the bounds and independent marginal formulae. Its benchmark paytables and proportional test allocation were workloads. Use the starters and fitter below for v2.

## Model and returns

Each cell independently draws one ID with probability `weight / W`, where W is the weight sum. IDs have a stable ascending ASCII order. Display order, names and art never affect a draw. Use integer weights 1–10,000 for 2–16 symbols. Each dimension is 1–8, with 3–40 cells in total. Check products before allocating. A tier is a minimum count and a positive award in hundredths of one stake, up to 100,000,000. Authoring accepts at most two decimal places. Reject extra precision. Counts strictly increase from at least three and awards never decrease. At least one symbol must pay. A symbol with no tiers always pays zero.

**Lines.** Require at least three columns. Store 1–64 distinct paths, each an array of one zero-based in-range row per column, left to right. Paths may cross or overlap. Use the same complete grid for every path. Charge one stake per path, including losers. A tier cannot exceed the column count. From each enabled end, count the uninterrupted run of its first ID. Use the highest threshold reached, discarding an end that reaches none. In Both choose the longer paying **run**, then the larger award, then the left end. A full match pays once. For example, on AAAABBB with only three-match tiers paying A 1× and B 2×, A wins. On AAABBB, B wins. Sum winners over all paths.

**Any Pays.** Charge one stake. There are no paths or directions. Count all occurrences of each ID, take its highest reached tier once and add the awards. Tier counts cannot exceed the cell count. Before sampling, sum each ID's largest losing count (first threshold minus one, or all cells if it never pays). A loss is possible exactly when this sum covers the grid, since all weights are positive. Otherwise report certain payment and reject a request for losses even with sampled odds.

If A is the summed award and T the stake count, group by **A/(100T)** in lowest terms. Include `0/1`, even with zero mass. Two 10× awards across 25 lines give `4/5`. Never compare rounded display values or independent line histograms. Sort by exact amount. A winning breakdown belongs to its seed and cannot split the quota.

## Starter evidence

Use 5 columns × 3 rows, IDs a through f at weight 10 apiece, seed 48,291, budget 500,000, pool 100,000, Low fitted, 30,000,000 hit micros and 96,000,000 RTP micros. Every ID has the same tiers within a starter.

| Starter | Minimum → hundredths | Candidate RTP in percentage points | Low quotas, all others zero | Estimated draws | First full draw |
| --- | --- | --- | --- | ---: | ---: |
| Lines, Both, Classic 25 | 3 → 2,000 · 4 → 4,000 · 5 → 8,000 | 3500/27 | 70,000 losses and 30,000 at 16/5 | 483,170 | 482,778 |
| Any Pays | 5 → 200 · 6 → 400 · 7 → 800 | 1532414473225/9795520512 | 70,000 losses, 12,000 at 2 and 18,000 at 4 | 140,260 | 140,067 |

The Lines forecast observes 41,653 losses and 6,209 at 16/5 in 100,000 grids. Exact Any Pays has 234,657,423,000 losses, 147,151,204,200 returns of 2 and 64,488,223,800 returns of 4 out of 6¹⁵ equally likely grids. Multiply these counts and denominator by 10¹⁵ for the wire masses. Both fits retain 30,000 hits worth exactly 96,000 stakes. On domain 0 the Lines quotas fill at draws 168,515 and 482,778 respectively. The Any Pays quotas fill at 140,067, 38,381 and 131,295 respectively. A different seed can still run short.

The Classic paths below use **one-based** rows for reading. Subtract one per digit on the wire. Essentials takes the first ten and Straight the first three. On other sizes Straight uses each constant row from top to bottom. Store expanded paths, never a mutable template reference.

```text
22222 11111 33333 12321 32123 11233 33211 21112 23332 12221
32223 22122 22322 12121 32323 21212 23232 13131 31313 12333
32111 11123 33321 13231 31213
```

## Admission and arithmetic

Apply [study admission](../calculation-limits.md#admission-before-simulation), including its storage reservations and compact byte preflight, **before** simulation. The following quantities use inclusive limits. X is columns, C cells, S symbols, L path count (zero for Any Pays), g the GCD of all positive awards. Reject over-limit inputs with a field and repair suggestion. A shorter budget, cropped path, different method or truncated key table would describe a different request.

| Test | Lines | Any Pays |
| --- | --- | --- |
| Key bound K ≤ 1,024 | 1 + L × max(award)/g | 1 + C × max over tiers of ceil(award/(g × count)) |
| States D | S^C | choose(C + S − 1, S − 1) |
| Exact work | D × (C + 2LX) | D × S |
| Marginal terms ≤ 4,096 | S + S²X(X − 1)/2 | S(C + 1) |
| Evaluation cost E | 2LX | C + S |

Charge both edges for all Lines directions. Include zero, explicit entries and newly observed keys in **one** key space. For P planned keys there can be at most K − P additional run keys. The conservative bound can refuse a sparse table. For example, changing a single 100 to 101 in the study's 25-line table reduces g from 25 to 1 and raises K to 22,501. Suggest a common award increment or fewer paths.

1. Set Δ to the largest min(ceil(weight/10), 10,000 − weight). Reject if `C × bits(W + Δ) + bits((K − 1)g) > 768`, using unsigned bit lengths.
2. Set G = budget + 400,000 + (1 + 2S) × 25,000. Require `G × [C × (8 + floor(log₂ S) + 1) + E] + 8K² ≤ 2,000,000,000`. For a forecast alone use zero draw budget. Charge the full reservation regardless of clock speed. Reserve exact and marginal work separately per call. Stream trials one at a time. Apply admission again to submitted variants.
3. Use exact enumeration iff D ≤ 250,000 **and** exact work ≤ 20,000,000. Oversized powers may saturate above the decision threshold. Traverse depth first using at most C + 1 grid frames or S count frames, S(C + 1) powers, K running totals per table and C cells of scratch. Never allocate D grids.
4. Pin Rust `num-bigint = "=0.4.6"` (`BigUint` and signed `BigInt` for differences). Use checked fixed-width values where proven sufficient and integer numerator/positive denominator pairs otherwise. Clients use `BigInt` for exact operations. Bound each mass and first-moment integer to 768 bits, each downstream integer including rational intermediates to 2,048 magnitude bits. Bound decimal inputs before conversion and check products, sums and differences. Fail on overflow. Even 60,000¹⁵ takes 239 bits. Use the [common-denominator construction](../calculation-limits.md#arithmetic-budget) to avoid accumulating pairwise denominators.

## Stream and forecast revision 1

SHA-256 input is exactly 32 bytes. All counters and digest lanes are unsigned big-endian.

| Offset | Bytes | Value |
| ---: | ---: | --- |
| 0 | 15 | ASCII `emotiona-grid-v` |
| 15 | 1 | 0x01 |
| 16 | 1 | 0 actual, 1 ordinary forecast, 2 search trial, 3 and 4 reserved for independent checks |
| 17 | 8 | Seed, zero-extended |
| 25 | 4 | floor(c/4) for zero-based row-major cell c |
| 29 | 3 | Attempt 0 through 7 |

Read lane c mod 4 as u64. Form the full 128-bit product with W. If its low word is less than 2⁶⁴ mod W, retry that lane only with the next attempt. On eight failures return an error. Otherwise the high word is the zero-based ticket. Select the first cumulative weight strictly above it. Competing weights reuse the words. Actual draw d uses seed + d − 1 for d starting at 1. Samples start at seed 0 in their own domain. The forecast's first digest is `dfa59695e3c2e70cc31e28161267b3da12d3aa5451c7f5a77f75c7b8e6daf73a`.

Exact mass has common denominator W^C. Multiply the weights of all cells for Lines. For Any Pays multiply each weight power by successive binomial choices of positions from those remaining. Check unit mass and the award-weighted mean. Independently compute exact expected candidate RTP as E[A]/T percentage points in **both** methods. Use the [joint edge gap formula](../calculation-limits.md#how-to-check-the-math) on one path, resolving the winner before averaging. Use only the selected edge for one-way evaluation. For Any Pays sum the binomial expectations per ID.

Above the exact cutoff, count complete grids on domain 1 for 100,000 samples. Divide by the sample size without smoothing. Positive counts 1–29 are sparse. Zero or absent sampled evidence is unseen unless separately disproved. In an exact table absence proves zero. Distinguish these cases in fit, quotas and recovery. An unsupported sampled target can be revised or refitted. This revision has no larger approved sample. Preserve estimated provenance through fit, supply, projected metrics and search. Observed candidate and retained metrics always describe actual draws.

## Fitter revision 1

Let N be pool size, h and r the integer targets in millionths of a percentage point. Use exact fractions and positive-mass support throughout. Retain the original targets even when the fit misses.

1. H = floor((N × h + 50,000,000)/100,000,000). Reserve N − H losses and require evidence for them. If H = 0 require r = 0 and finish with all losses. Otherwise require at least one supported positive key. In raw award units the desired total is R = N × r × T / 1,000,000. For a mean R/H outside the supported positive range, clamp to the nearest endpoint **only for interpolation**, and only if H such hits meet the RTP tolerance. Otherwise report the achievable interval at H, distinguishing an exact range failure from missing sampled support.
2. **Low** uses the nearest positive amounts a ≤ mean ≤ b. Put fraction (mean − a)/(b − a) at b and the rest at a, or everything at a if equal. **High** partitions strictly below and strictly above the mean. Ignore exact matches for this split. Keep the within-side proportions of forecast mass. Interpolate as for Low using the two weighted side means. With either side empty use Low. **Medium** averages the Low and High shares equally before rounding.
3. Combine by key, multiply shares by H, floor and distribute remaining hits by descending fractional remainder, then lower payout. Preserve H.
4. Repair against R for up to **eight** passes per profile. For each ordered pair of distinct supported positive keys with a funded source, consider transfers toward the target of floor and ceiling of absolute residual divided by absolute award difference, capped by source count. Ignore zero moves. Among strict improvements minimize absolute residual, then hits moved, source payout and destination payout. Apply one transfer per pass. An equivalent search must choose the same move. Stop when exact, at a local minimum or at the bound. Report remaining error and exhaustion separately. Neither a local minimum nor exhaustion proves infeasibility.
5. In Low, Medium, High order compare each repaired allocation to the last accepted one that met RTP, if any. Reuse that earlier allocation if the new one misses RTP or has lower variance. Mark coincident allocations. Compute target variance from the chosen **fitted** counts. A projected tolerance miss still permits a diagnostic run.
6. Explicit quotas replace the selection counts only. Require every current key exactly once, counts summing to N and positive support for every positive count. Never repair these counts. Reconcile additions and removals by exact amount on edit. A frozen search basis is the exception described below.

For N = 10, 40% hits and 80% RTP with keys 0, 1, 2 and 3, the Low, Medium and High counts are [6,0,4,0], [6,1,2,1] and [6,2,0,2]. With positive quotas q and probability p, compare q/p before rounding. The limiting key maximizes this ratio, lower key first on ties. Take a single ceiling of the maximum for the draw estimate. It may exceed the budget and u64.

## Run, checks and edits

Generate the entire budget on domain 0. Keep the earliest IDs per key up to quota and record the one-based draw of first fulfillment. A zero or missing fill is null. Overall fill is null on any shortage, otherwise the greatest fill. The run's sorted union can introduce unsampled amounts. Keep those draws at their real amounts, with zero quota and no retention. Remap the whole trace to the final union while preserving the plan.

Concatenate retained IDs in ascending key order, then draw order within a key. For j from length − 1 down through 1, use the Studio shuffle below. Shifts are logical, xor is bitwise and the two constant multiplies wrap modulo 2³². The final multiply uses the full 64 bits.

```text
x = j xor seed xor 0xaaa45
x = (x xor (x >> 16)) * 0x7feb352d
x = (x xor (x >> 15)) * 0x846ca68b
x = x xor (x >> 16)
swap(j, (x * (j + 1)) >> 32)
```

Compute metrics separately on planned, all-drawn and actually retained populations. With n entries, summed raw awards U, sum of raw squares V and h positive entries, RTP = 100U/(100Tn), hit rate = 100h/n and population variance = (nV − U²)/(100Tn)². Rates are in percentage points, variance in stakes squared. All three are null when n = 0. Display σ as the square root of variance. Do not round before checking.

Test retained RTP and hits within 100,000 micros each, σ within 1/20 stake of target, exact size and every per-key quota independently. Missing metrics fail their checks. For variances a,b and t = 1/20, the inclusive σ check passes iff a + b − t² ≤ 0 or (a + b − t²)² ≤ 4ab. Only five passes permit a pool file.

For each ordered swap require current membership of the outgoing ID, a currently discarded incoming ID from the same budget and the same exact return. Replace in the same shuffled position. Reject an entire invalid sequence at its first bad pair. Undo by omitting the last pair. The draw history, metrics and original playback stay unchanged.

## Weight search revision 1

Require budget ≥ N and an unedited input. Keep geometry, paths, awards, seed, budget, targets, pool, resolved quotas and original fitted target variance fixed. Carry the original fitting weights and allocation through further searches, export and replay. Recompute that basis to validate it. A normal math edit exits this mode and reconciles the draft.

Start at the current weights. In ascending ID order try subtracting then adding ceil(weight/10) to just that ID, skipping out-of-range proposals. At most 1 + 2S trials include the source. Use domain 2 with 25,000 complete grids for estimated trials and exact evaluation below the cutoff. Compare by the unrounded maximum q/p, with the same limiting-key tie rule as fitting. Reject proposals missing positive support. Rank equal scores in trial order.

Recheck the best three supported alternatives (or fewer if unavailable) with the ordinary exact or domain 1 forecast. Only ordinary-verified steps can be selected. Keep the ordinary source unless strictly improved. For equal improvements prefer earlier trial order. Show the unchanged source if none improves. Join by amount, giving new keys zero quota and preserving missing zero-count source keys in the basis. A missing **positive** source quota blocks selection, generation and replay. For example [6,4,0] on [0,1,2] allows [0,1,3] and refuses [0,2,3]. Generation is a separate operation. Replay does not rerun search.
