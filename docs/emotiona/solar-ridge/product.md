# Emotiona Studio · Product specification

**Initial design approved · Build pending.** Solar Ridge is the example game. Midnight Valley is the guided sample. Users can name their own game.

[Visual and interaction guide](style-guide.md) · [Solar Ridge plan](../../plans/solar-ridge.md)

## What a viewer should understand

Studio is a standalone, math-only slot authoring demo. A viewer should be able to explain why two pools built with the same starting seed, budget and targets can have different results. They should also be able to inspect any retained seed and reproduce a run from its export.

The central question of the demo is **can we keep 100,000 outcomes from 110,000 draws without changing the payout quotas?** The first attempt falls short. Changing the generator odds supplies more of the missing payouts. A second run shows whether the change worked.

## Entry and ownership

| Welcome action | Destination | What happens on exit |
|---|---|---|
| Create your game | Blank name field, then editable targets and planned payout mix | Keep the game and its runs in the current session. |
| Take the guided tour | Isolated Midnight Valley session with thirteen stops | Restore the exact previous workspace or Welcome. Keep paused activity paused. |
| Explore Solar Ridge | Example clearly labeled in the banner and run picker | Offer New game without warning about deleting untouched example data. |

Keep one active game per workspace. Offer **New game** directly. Warn before losing personal runs or edits and offer an export. Explain session lifetime before the first run and when closing a sample. A tour never overwrites personal work or initiates a download. Finish leaves sample results open for inspection, export or replay. Returning closes the sample.

The camera preview opens directly on Solar Ridge for design review. The approved first visit opens on Welcome. This specification takes precedence over older mockup copy.

## Core workflow

1. **Plan.** Set return to player (RTP), hit rate, volatility profile, retained pool size, candidate budget and starting seed. Show the keep fraction, planned counts, contribution to RTP, limiting bucket and estimated draws. Use fitted quotas by default. Allow explicit bucket quotas that total the pool size.
2. **Generate.** Resolve the run deterministically. Open Playback automatically with Pause, scrub, speed, next event and Skip to end. Playback reconstructs selection in seed order. Skipping changes the cursor only. Tell viewers when a bucket fills and accelerate the remaining discards after the last fill.
3. **Understand.** Overview compares candidates and retained results side by side. Show normalized distribution, counts, contribution to RTP, convergence and checks. The tab order is Overview → Playback → Buckets → Optimize → Compare → Checks.
4. **Inspect.** Open a bucket from its chart or row. Filter retained and discarded seeds, jump to a seed across buckets and replay its draw. A manual swap exchanges two seeds in the same bucket. Record the pair, allow undo and preserve quota counts, payouts and aggregate metrics. Label playback as pre-swap.
5. **Recover.** Offer a tighter budget after the first success. When a run is short, name the missing buckets and show deficits. Offer a larger budget, smaller pool or an odds experiment when feasible. If the budget is smaller than the pool, explain why changing odds cannot work and lead with editing the budget or pool. Preserve the failed run for diagnosis.
6. **Test a variant.** The optional genetic search changes generator odds. Hold quotas, starting seed, pool size, targets and candidate budget fixed. Show the original estimate, progress, selected generation, odds changes and expected draw count. Generate a separate run to test it. Compare against the source run, including actual fill point, deficits or spare supply, seed overlap, candidate metrics and retained metrics.
7. **Check and replay.** Show observed values, targets and tolerances. Offer pool JSON on success and clearly labeled diagnostic JSON on failure. Reopen a bundle by regenerating it and checking the ordered retained seeds. Keep the active session intact on failure. Open other games in isolation and restrict comparison to the same game. A display name or run number alone cannot establish identity.

## Terms and rules

- A candidate is one seeded draw. The generator determines its payout. A quota limits how many seeds of each payout enter the retained pool. Choose the earliest qualifying seeds, then shuffle the retained pool deterministically for sampling. Continue evaluating the full candidate budget.
- One unit is staked per draw. RTP is the mean payout expressed as a percentage. Every positive payout counts as a hit, including a partial return. Volatility is the population standard deviation of payout in stake units. The profile defines the target through the fitted mix.
- Divide candidate counts by candidates drawn and retained counts by seeds retained. Show the fraction kept within a bucket separately. A bucket's RTP contribution in percentage points is `100 × retained count × payout ÷ total retained`. Use an unavailable state for an empty denominator.
- Estimate supply by taking the largest ratio of bucket quota to generator probability and rounding up. A positive quota with zero probability cannot fill. The estimate is a planning aid. The actual fill point is the first draw at which all quotas are met. A short run has no fill point.
- The search illustrates selection and mutation. Direct odds proportional to quotas give the theoretical best estimate for this simplified objective. Expose that reference in the method explanation. A better estimate guarantees neither a full pool nor smaller actual sampling cost.
- Five checks govern pool export. RTP and hit rate must each be within 0.10 percentage points of target. Volatility must be within 0.05× of the fitted profile. Retained count and every bucket quota must match exactly. Check before display rounding. “Targets met” describes this pool only.

## Reference run for acceptance

Recomputed from the approved synthetic model. Start at seed **48,291**, target **96% RTP**, **30% hits**, **Medium** volatility, and retain **100,000**. Use the same seed for all three runs.

| Observable | Initial run | Tighter budget | Changed generator |
|---|---:|---:|---:|
| Candidate count | 500,000 | 110,000 | 110,000 |
| Candidate RTP | 73.02% | 74.01% | 108.72% |
| Retained count | 100,000 | 94,558 | 100,000 |
| Retained RTP | 96.00% | 85.82% | 96.00% |
| Estimated draws to fill | 196,667 | 196,667 | 100,348 |
| Actual draw at last fill | 208,421 | Never filled | 101,960 |
| Missing seeds | 0 | 5,442 across 7 buckets | 0 |
| Export | Pool | Diagnostic | Pool |

The variant produces more high payouts. Its candidate RTP reaches 108.72%, while the quotas bring retained RTP to 96.00% at display precision. The variant still evaluates all 110,000 draws. Compare it to the **tighter budget** run, a 34.71 percentage point increase in candidate RTP.

| Payout bucket | Fixed payout | Original probability | Target count |
|---|---:|---:|---:|
| 0× | 0× | 77.60% | 70,000 |
| Positive below 1× | 0.5× | 9.40% | 13,869 |
| 1–2× | 1.5× | 6.10% | 7,990 |
| 2–5× | 3× | 3.80% | 4,200 |
| 5–10× | 7× | 1.70% | 2,101 |
| 10–20× | 14× | 0.90% | 1,131 |
| 20–50× | 32× | 0.36% | 520 |
| 50–100× | 65× | 0.11% | 130 |
| 100×+ | 150× | 0.03% | 59 |

Upper endpoints are excluded. In the initial run, seed **50,430** pays **150×**. The 100×+ bucket contains 140 candidates and retains 59. That is 0.028% of candidates and 0.059% of the retained pool.

### Reproducing the study

[Reference vectors](reference/runs.json) contain the exact cumulative thresholds for each run, including the selected generation 32 variant. The file is a test fixture. The eventual interchange format is a separate decision. Counts and integer half-stake totals (`twicePayout`) are exact. Compute displayed percentages from those totals.

1. For draw number `d` starting at 1, take `x = seed + d − 1`. Mix it with unsigned 32-bit wrapping arithmetic. XOR it with itself shifted right 16 bits, multiply by `0x7feb352d`, XOR the result with itself shifted right 15 bits, multiply by `0x846ca68b`, then XOR the result with itself shifted right 16 bits. All shifts are logical. Divide the final unsigned value by 2³² to obtain a fraction.
2. Choose the first threshold strictly greater than that fraction. Take up to the quota in each bucket in ascending draw order. Record the first draw that fills all quotas and continue counting. Concatenate the retained lists in payout order.
3. Shuffle the concatenation in place. For every zero-based index `j` from the last down through 1, mix `j XOR seed XOR 0xaaa45` as above and swap element `j` with element `floor(fraction × (j + 1))`. Check the first five seeds against each vector.

To reproduce the fitted quotas, round the hit count to the nearest integer and assign the rest to 0×. For the eight positive payouts use base weights `[13859, 8000, 4200, 2101, 1131, 520, 130, 59]`. Multiply each weight by `exp(m × ln(payout) + s × band)`. Low, Medium and High use `s = −0.64, 0, 0.48` respectively. The band is +1 at 32× and above, −1 from 3× through 14×, and 0 elsewhere.

Bisect `m` over [−6, 6] for 48 iterations to match target total payout divided by hits. Normalize the last weights to the hit count, round each and put the hit-count residual in 0.5×. Round the remaining target payout minus actual payout in stake units. Move that many hits from 0.5× to 1.5×, reversing direction for negative values and capping by available hits. Round ties toward positive infinity. Reject infeasible inputs or negative counts before generation. Always evaluate the final checks independently.

### Reproducing the search

The study uses 32 generations. Start generation zero with the original probabilities obtained by subtracting adjacent cumulative thresholds, using zero before the first. Normalize by their sum. Score as pool size divided by the maximum quota-to-probability ratio before rounding. Seed a counter with `seed XOR 0x52ff`. Each random draw increments the counter first and applies the same mixer and division as above.

Carry the best candidate forward. To reach 36 candidates per generation, repeatedly choose two parents independently and uniformly from the previous top six, or everyone if fewer. For each bucket in order, draw once to pick the first parent’s probability with 55% chance, otherwise the second’s. Draw again to mutate with 32% chance. Only for a mutation, draw a fresh fraction `u` and multiply by `exp((u − 0.5) × (0.94 × (1 − generation / 34) + 0.03))`. Normalize each child. Sort by descending score, preserving insertion order on ties. Accumulate the selected probabilities into thresholds and force the last threshold to 1.

The saved thresholds allow replay without repeating search or relying on identical transcendental functions across runtimes. Verify the new run against the integer results in the fixture.

## Boundaries

The demo covers synthetic math, curation and replay. Exclude reel gameplay, wagering, real-money activity, certification claims and Bloom replay compatibility. Keep Hybrid as a possible future view. Optional zoom and camera movement outside tours belong in future settings. Neither is a prerequisite for the initial demo.
