# Cost limits for symbol forecasts

This study informs the [v2 contract](../../plans/symbol-model.md#slice-2-publish-the-v2-contract-and-independent-examples). The [Rust benchmark](bench/src/main.rs) is a separate Cargo workspace. It uses synthetic inputs and has no path into the application, service or v1 studies.

## Results

**All three required workloads fit.** On 2026-12-14, the six-symbol default took 29.7 ms to plan cold and completed its full candidate run in 149.5 ms. Across these cases the longest planning pass took 53.5 ms, the longest search 454.2 ms and the largest observed working set 6.62 MiB. This supports a 100,000-grid preview with coalesced edits on the test machine. A smaller search sample limits the cost of evaluating up to 33 candidates. The trial ranking still needs the ordinary forecast recheck.

Windows 11 Pro 10.0.26300, Intel Core Ultra 9 275HX (24 logical processors), 31.38 GiB visible RAM, Rust/Cargo 1.97.1, x86_64-pc-windows-msvc, optimized release build, one thread. Shared laptop, ordinary background load. Times in milliseconds are **cold / repeat 1 / repeat 2 / repeat 3**. These are observations for a single calculation. No service latency or concurrency guarantee follows from them.

| Model | Plan | Search | 500,000 draws | Encode and hash | Peak bytes |
| --- | --- | --- | --- | --- | ---: |
| 5×3 Both | 29.661 / 29.705 / 29.076 / 30.304 | 185.254 / 185.015 / 186.227 / 186.642 | 149.526 / 149.101 / 150.253 / 153.535 | 1.092 / 1.034 / 1.017 / 1.026 | 6,615,040 |
| 6×5 Both | 51.282 / 53.483 / 52.780 / 51.774 | 341.834 / 334.325 / 323.119 / 324.214 | 285.844 / 261.869 / 264.032 / 259.867 | 1.115 / 1.181 / 0.852 / 0.923 | 6,426,624 |
| 6×5 Any Pays | 37.985 / 38.368 / 41.493 / 38.118 | 432.534 / 426.545 / 440.913 / 454.194 | 194.614 / 199.954 / 199.674 / 199.289 | 0.971 / 0.935 / 1.032 / 0.906 | 6,938,624 |

| Model | Exact candidate RTP | Forecast keys (sparse) | Extra keys in run | First full draw | Spec / plan bytes | Compact response bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 5×3 Both | 11.786265432% | 172 (97) | 46 | 129,704 | 263 / 3,267 | 1,877,816 |
| 6×5 Both | 15.679649407% | 144 (60) | 39 | 161,353 | 360 / 2,897 | 1,876,424 |
| 6×5 Any Pays | 4,177.359848155% | 120 (32) | 11 | 163,069 | 2,338 / 2,469 | 1,876,968 |

Each case filled 100,000 places and recorded every draw, including the extra keys with zero quota. Each trace took 1,000,000 bytes and the ordered IDs took 400,000 bytes, or 800,001 bytes as a decimal JSON array. Each repair found a one-hit move with zero residual. All 13, 13 and 33 trials respectively had support. Each search rechecked three variants and kept the source. Repeats matched the selected weights and SHA-256 digests of the spec, plan and run. In table order the digest prefixes are `4c855eb135400927`, `9fb6206fb5c5ac7f` and `626481e05e0759db`. Use the CLI for full hashes, integer RTP fractions, leading shuffled IDs and unseen amounts with their counts.

## Reproduce on Windows

From the repository root, use the pinned Rust toolchain with the benchmark's own lockfile. Run these checks explicitly. The root workspace checks do not enter the benchmark.

```powershell
$manifest = 'docs/emotiona/symbol-model/bench/Cargo.toml'
$target = 'target/symbol-model-bench'
cargo fmt --manifest-path $manifest --check
cargo clippy --manifest-path $manifest --locked --target-dir $target --all-targets -- -D warnings
cargo test --manifest-path $manifest --locked --target-dir $target
cargo build --manifest-path $manifest --locked --target-dir $target --release
$exe = Resolve-Path "$target/release/symbol-model-bench.exe"
& $exe oracle
foreach ($case in 'lines-5x3', 'lines-6x5', 'any-6x5') {
    $log = "$target/$case.txt"
    $process = Start-Process -FilePath $exe -ArgumentList $case,3 -WindowStyle Hidden `
        -RedirectStandardOutput $log -PassThru
    $peak = 0L
    while (-not $process.HasExited) {
        $process.Refresh()
        $peak = [Math]::Max($peak, $process.PeakWorkingSet64)
        $process.WaitForExit(10) | Out-Null
    }
    if ($process.ExitCode -ne 0) { throw "$case failed" }
    Get-Content $log
    "$case peak working set observed = $peak bytes"
}
```

Each model runs in a fresh process. Cold means the first pass through each phase, with no prior warm-up. Repeats use identical inputs and seeds in the same process. Compilation and process startup are outside the phase timers. Peak working set is the highest Windows process high-water mark read while the process was alive, including code, allocator and temporary buffers. The final polling interval can miss a late peak.

## What each timed phase does

The [fixtures and workloads](bench/src/study.rs) use zero-based symbol i, a 100,000-seed pool, starting seed 1,000,000 and 500,000 candidate draws. The paytables exercise cost and support. The contract slice owns the final starter tables and target fits.

| Fixture | Weights and geometry | Awards in hundredths |
| --- | --- | --- |
| `lines-5x3` | Six weights of 9,000, 25 Classic paths, Both | Base b = 100 + 25i. Counts 3–5 pay b, 3b, 4b. |
| `lines-6x5` | Six weights from 4,000 to 9,000 in steps of 1,000, 32 shared paths, Both | Counts 3–6 pay b, 2b, 3b, 3b. |
| `any-6x5` | 16 weights of 1,200 + 200i, 448 tiers | Each count j from 3 to 30 pays 25 × (12 + 3(i mod 7)) × (j − 2). |

**Planning and repair revision 1.** Compute the exact marginal and sample 100,000 grids. To create a repeatable repair case, allocate the pool proportionally across keys with at least 30 observations by largest remainder, lower award first on ties. Raise the target total by the cost of moving 13 hits from the most funded positive key to the next well-observed one. This exercises allocation and repair without implementing the three volatility profiles. Sparse keys remain in the table.

For up to eight passes scan ordered positive pairs with a funded source and a move toward the target. Try both nearest integers around absolute residual divided by award difference, capped at the source count. Take the strict improvement minimizing absolute residual, then hits moved, source and destination amounts. Stop at zero, no improvement or the pass limit. Keep hit count fixed. Report residual and distinguish exhausted work from infeasibility. Never repair explicit quotas.

**Search revision 1.** Freeze quotas. Evaluate the source and one-symbol changes by minus then plus ceil(weight/10), in symbol order within bounds, at 25,000 grids each. Reject missing positive support. Minimize the largest quota/count by integer cross-products, using the lower award on limiting-key ties. Recheck up to three best variants on the ordinary 100,000-grid forecast. Keep the source unless strictly improved. Stable order resolves other ties. These sample counts are for estimated fixtures. Exact finalists require their ordinary exact forecast.

**Run revision 1.** Time generation from the original model, retaining earliest seeds and tracking each positive quota's first fill, all later discards, candidate and retained totals, the run-key union, full trace and Studio shuffle. The study excludes HTTP, UI, profile fitting, replay and service concurrency.

## Admission before simulation

Use the following study revision for a deterministic decision. C is cells, X columns, S symbols, L lines and K the preflight upper bound on distinct return keys. Multiply dimensions with checked arithmetic before using them to size an array. All ceilings are inclusive.

1. Allow 1–8 per dimension, 3–40 cells and 2–16 symbols. Use weights 1–10,000. For Lines require X ≥ 3 and 1–64 unique in-grid paths containing exactly one cell per column. Ignore paths for Any Pays. Require at least one tier. Counts increase from a minimum of three through X or C, as applicable. Awards are positive, nondecreasing integer hundredths through 100,000,000. Check the v1 seed range, pool 1–500,000 and budget 0–500,000.
2. Let g be the GCD of positive awards in hundredths. For Lines use K = 1 + L × max(award)/g. For Any Pays use K = 1 + C × max ceil(award / (g × tier count)). The first bound charges every line its largest award. The second charges every cell the highest rate of any tier, since each cell contributes to only one symbol. The extra slot covers zero. Reduction by the fixed stake divisor preserves distinctness. Require K ≤ 1,024. This also bounds explicit entries and the union of planned and run-only keys together. An unseen outcome occupies space in the union and gets no quota. The bound can reject sparse tables with far fewer actual returns. Return a limit error before drawing, with a suggestion to simplify awards or paths.
3. For Lines, count S^C complete grids and charge C + 2LX per grid. For Any Pays, count choose(C + S − 1, S − 1) final count vectors and charge S per vector. Use exact only for workloads of at most 250,000 states **and** 20,000,000 work units. Saturate oversized powers at a value above the limit. Enumerate depth-first, retaining at most K totals, never a list of grids. A six-symbol 5×3 has 470,184,984,576 grids but just 15,504 count vectors. The 16-symbol 6×5 has 344,867,425,584 vectors. The six-symbol Any Pays case qualifies for grouped exact evaluation. Its test verifies the exact losing mass.
4. Always charge exact marginal work, even with sampled odds. Require S(C + 1) ≤ 4,096 for Any Pays or S + S²X(X − 1)/2 ≤ 4,096 for Both. For example, 16 symbols and eight columns in Both need 7,184 terms and fail. Do not reduce the symbol set or sample the expected return.
5. Reject if C × bits(W + Δ) + bits((K − 1)g) exceeds 768. Δ is the largest single proposed increase, capped at the remaining weight allowance. This upper bound also covers the exact moment. Refuse overflow, invalid input, a cap violation or retry exhaustion explicitly. Never truncate the model, silently reduce a budget or switch algorithms on a clock.
6. Charge the combined sampled workload before reserving the trace. Let G = budget + 4 × 100,000 + (1 + 2S) × 25,000. This allows the source, three finalist rechecks and every trial. Let E = 2LX for Both or C + S for Any Pays. Require **G × [C × (8 + floor(log₂ S) + 1) + E] + 8K² ≤ 2,000,000,000**. Units price ticket attempts, lookup depth, evaluation and ordered repair pairs. This score estimates work independently of CPU speed. Exact enumeration and marginal limits apply independently. Reserve those costs per exact call when rechecking exact models.
7. Bound storage separately. A traversal needs at most C + 1 grid frames or S count frames, at most S(C + 1) weight powers, K running totals per table, a C-cell scratch grid and at most 1 + 2S trial scores with S weights each. Stream trial histograms one by one. Keep the full trace and up to two copies of retained IDs while assembling the shuffled result. Apply the byte estimates below before large allocations and enforce actual body limits at the wire.

| Model | K | Marginal terms | Bit bound | Work score | Request / response / bundle allowances in bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5×3 Both | 901 | 366 | 255 | 514,869,408 | 37,228 / 2,099,028 / 3,199,028 |
| 6×5 Both | 865 | 546 | 495 | 880,635,800 | 36,200 / 2,090,224 / 3,190,224 |
| 6×5 Any Pays | 301 | 496 | 495 | 752,824,808 | 23,048 / 1,955,248 / 3,055,248 |

The default's 25-hundredth award spacing matters. Changing just the first award from 100 to 101 makes g = 1 and K = 22,501. The preflight test refuses this before allocating a trace, even though the actual support could be smaller. Show the bound and a repair path when this happens.

### Arithmetic budget

With at most 16 weights of 10,000, total weight W is at most 160,000. Even 60,000¹⁵ needs 239 bits. At 40 cells W⁴⁰ needs up to 692 bits. An award is at most 100,000,000 hundredths per component. A grid returns at most 6,400,000,000 hundredths before division by the stake count, so a weighted award sum needs at most 725 bits. Keep the common denominator. Compute multinomial masses by multiplying successive binomial choices and weight powers, avoiding a large factorial times an unreduced mass. Sum mass first and normalize once.

For downstream use, budget 2,048 bits per integer for fit and supply arithmetic. This is an analytical allowance, separate from the timed repair. Here is one way to stay within it.

- Express the desired award per hit as P/Q in raw hundredths. Before clamping, P = pool × target in millionths of a percentage point × stakes and Q = hits × 1,000,000. Handle zero hits separately. With the v1 ceilings, P fits in 59 bits and Q in 39. A clamped endpoint is an integer.
- Use integer masses with a common denominator. For Low the interpolation denominator fits in 72 bits. For High let A and B be the two side masses and U and V their weighted award sums. The common denominator is Q × (VA − UB), at most 1,456 bits. The numerator for mass m is m × (VQ − PB) below the mean or m × (PA − UQ) above it. Empty sides fall back to Low.
- Use twice the product of the two denominators for Medium, then multiply numerators by at most 500,000 hits. This needs at most 1,548 bits. Compare remainders within a profile on that common denominator. Cross-multiplying two quota-to-probability ratios takes at most 1,403 bits. Avoid a chain of independent rational additions. Check operands and intermediates before exceeding the cap.

### Wire budget

A 500,000-entry trace of 16-bit indices occupies 1,000,000 bytes. Up to 500,000 unsigned 32-bit retained IDs take 2,000,000 more. Encoding these two arrays separately as padded base64 would take 1,333,336 and 2,666,668 bytes, leaving 4,388,604 bytes of an 8 MiB response for keys, plan, metrics and JSON framing. This is a sizing option for the contract. The measured fixture sizes above use the probe's encoding. Keep per-seed explanations out of the trace and page large breakdowns.

Enforce 65,536 bytes per ordinary request and 8,388,608 per ordinary response before compression, independently of entry counts. Count encoded bytes including metadata and escaped strings. A table that meets the key limit can still exceed the request limit. Reject it explicitly. Budget 16 MiB separately for replay bundles and imports. The exact schema and per-field costs still need validation in the contract slice.

For preflight let M = 256 + 24 × tier count + 4LX. Reserve M + 40K for an explicit request. Reserve 512 + M + 256K + B(2 × budget) + B(4 × pool) for a response, where B(n) = 4 × ceil(n/3). Add 11 × pool for the bundle with decimal IDs. These allowances apply to the compact study representation. JSON field sizes depend on the schema. The harness serializes model and plan bytes and hashes the fixed-width run fields in order. It derives the encoded response size from the three padded payload lengths plus 32 framing bytes.

## How to check the math

**Mass and marginal revision 1.** Let a grid pay A hundredths in total on L stakes (one for Any Pays). Its return key is A/(100L) reduced to lowest terms. Candidate RTP in percentage points is E[A]/L. For an exact forecast, accumulate integer grid masses on denominator W^C. Verify that their sum is W^C and that their award-weighted sum agrees with a separate marginal calculation. For a sampled forecast, keep the same exact marginal RTP, separate from both the histogram and the actual run.

For Any Pays group by the vector of symbol counts. Choose positions from the remaining cells for each symbol and multiply by its weight to that count. The independent marginal sums each symbol's tier award at count j times choose(C,j) × w^j × (W − w)^(C − j).

For Both, sum one path's expectation over the lines. The shared grid matters for the joint distribution, but linearity still gives the exact mean. Count each full match once. Otherwise enumerate left and right symbols i and j and their maximal positive edge lengths a and b, with h = X − a − b ≥ 0. Multiply wᵢ^a × wⱼ^b by the gap mass below.

| Gap | Gap mass | Reason |
| --- | --- | --- |
| 0 | 1 if i differs from j, else 0 | Adjacent edge runs must differ. |
| 1 | W minus the weights of the distinct edge symbols | One cell must break both runs. |
| ≥2 | (W − wᵢ)(W − wⱼ)W^(h − 2) | Two boundary cells break the runs and the interior is free. |

Ignore nonpaying ends. Rank by actual run length, then award, then left edge. Normalize the path by W^X. Multiplying by L and W^(C − X) puts its total award numerator over the grid denominator. One-direction evaluation needs only the selected edge of the same partition.

**Stream revision 1.** SHA-256 hashes 32 bytes. Concatenate ASCII `emotiona-grid-v`, byte 1, a one-byte domain, a u64 seed, a u32 block index and a u24 attempt, all integers big-endian. For zero-based row-major cell c, block = floor(c/4) and lane = c mod 4. Read that eight-byte lane of the digest as unsigned big-endian u. Multiply u by W in 128 bits. Reject when the low 64 bits are below 2⁶⁴ mod W and retry the same lane with the next attempt. Fail after attempts 0–7. Use the upper 64 bits as the zero-based ticket into cumulative weights in stable symbol order.

Use domains 0 for generation, 1 for the forecast, 2 for search and 3 and 4 for independent accuracy checks. Samples start at seed zero. Weights never enter the hash. Competing proposals reuse the same quantiles. Evaluate every path on the same complete grid, including when two paths share cells.

For an independent check, forecast seed 0, block 0, attempt 0 hashes to `dfa59695e3c2e70cc31e28161267b3da12d3aa5451c7f5a77f75c7b8e6daf73a`.

### Interpreting a sample

Report observed count divided by sample size. Flag positive counts below 30 as sparse. At 30 the approximate relative sampling error for a rare key is still 1/√30, about 18%. Zero observations mean unseen. Even an event with probability 1/100,000 has about a 36.8% chance of being absent in 100,000 independent grids, from (1 − p)^n. An absent key in an exhaustive table is a different result. Block a positive quota without support and distinguish the two reasons. Never classify a target as impossible solely from sampled support.

### Accuracy against exhaustive grids

Both tests use six cells, weights 9 and 1, and exact denominator 1,000,000. Both uses paths [0,1,2] and [0,4,5] in row-major order with three-match awards of 100 and 250 hundredths. Any Pays pays A 100 at three and 300 at five, B 250 at three and 900 at six. Exhaustive grid masses agree with the marginal means and with grouped counts for Any Pays. The tests also check unequal 2:1 weights, competing edge runs across seven cells and the equal six-symbol 5×3 Any Pays starter's 234,657,423,000 losing grids out of 470,184,984,576.

The two domains use independent counter inputs. Within a domain 1,024 grids are a prefix of 100,000. TV is half the sum of absolute probability errors over the union of keys. Errors are sampled minus exact in percentage points. Missed mass is per million.

| Model (exact RTP) | Grids | Domain | TV | RTP error | Hit error | Missed mass |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| Both (73.15%) | 1,024 | A | 0.013019 | +0.092188 | +0.745313 | 10 |
| Both | 1,024 | B | 0.025097 | −1.714453 | −0.914844 | 10 |
| Both | 100,000 | A | 0.000610 | +0.047500 | +0.037000 | 0 |
| Both | 100,000 | B | 0.001550 | −0.143750 | −0.155000 | 0 |
| Any Pays (280.98315%) | 1,024 | A | 0.005169 | −0.221431 | 0 | 1,270 |
| Any Pays | 1,024 | B | 0.013666 | −0.660884 | 0 | 1 |
| Any Pays | 100,000 | A | 0.000555 | +0.062850 | 0 | 1 |
| Any Pays | 100,000 | B | 0.001335 | −0.110650 | 0 | 1 |

Both 100,000-grid domains saw the 500-hundredth Both award once and missed the 900-hundredth Any Pays award entirely. Neither pair of runs establishes a worst-case error guarantee. Keep expected RTP exact and offer quota revision when sampling misses support.
