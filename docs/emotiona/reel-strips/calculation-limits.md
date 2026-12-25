# Reel-strip forecast costs and limits

This [isolated Rust study](bench/src/main.rs) supplies the admission rules for [the reel contract](../../plans/reel-strips.md#slice-2-freeze-the-reel-contract-and-independent-vectors). It uses synthetic strips. Studio, the service and the existing independent-symbol model have no dependency on it.

## Findings for the contract

Keep **256 stops per reel** and the existing geometry limits. Use exact joint masses where the state and work bounds permit them. Otherwise sample whole grids and calculate the **exact marginal RTP** separately. The 5×3 study starter fits both exact modes. The 6×5 cases need sampling even though their means remain inexpensive. The contract slice still needs to pin the integrated starter's targets, recovery seeds and replay.

The [fixtures](bench/src/fixtures.rs) use unequal lengths in both sizes. For 5×3, repeat each motif twice to get lengths 8, 10, 12, 14 and 16. Use four Both paths or a two-symbol Any Pays table with a third nonpaying symbol. For 6×5, use ten symbols on 47, 53, 59, 61, 67 and 71 stops, with ten Both paths or three paying symbols. The generator in the fixture file only constructs the strips. Every calculation uses the same submitted order.

| Case | Ordinary method | Exact RTP | Hits / denominator | Two or more paying lines | Sparse keys |
| --- | --- | ---: | ---: | ---: | ---: |
| 5×3 Both | Grouped | 23.571429% | 117,856 / 215,040 | 29,824 / 215,040 | 0 |
| 5×3 Any Pays | Count vectors | 107.648810% | 190,688 / 215,040 | — | 0 |
| 6×5 Both | Sampled | 7.178208% | 28,706 / 65,536 | 8,789 / 65,536 | 5 |
| 6×5 Any Pays | Sampled | 107.266339% | 52,211 / 65,536 | — | 2 |

The 5×3 strips reduce 215,040 stop tuples to 6,720 distinct window tuples. Both exhaustive methods agree on every payout mass and the first moment. Any Pays also agrees with count convolution, whose successive layers contain 3, 9, 21, 38 and 61 vectors. On 6×5, grouping reduces 42,647,023,513 tuples to **41,739,640,034**. The Any Pays bound still reaches 211,915,132 vectors. Reject both exact routes before building those tables.

Count convolution can also **extend exact coverage**. Map each 6×5 symbol index to its remainder modulo two and keep the first two Any Pays tier lists. Grouping still needs 241,920,000 tuples. The count bound falls to 31 states, 35,472 units and 7,296 bytes for adjacent layers. The actual layers contain 4, 8, 11, 16, 21 and 25 states. The joint distribution and the separate marginal calculation both give 23,556,540,059,800 raw hundredths over 42,647,023,513 tuples.

| Case | Key bound | Reserved work | Request bytes | Response bytes | Replay bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5×3 Both | 17 | 86,882,480 | 9,726 | 57,200 | 66,926 |
| 5×3 Any Pays | 4 | 85,904,412 | 9,062 | 30,576 | 39,638 |
| 6×5 Both | 101 | 107,562,560 | 19,946 | 229,232 | 249,178 |
| 6×5 Any Pays | 14 | 96,964,680 | 16,354 | 51,056 | 67,410 |

These reservations include the comparison and search below. The byte columns are conservative study allowances. The measured strip fields alone occupy 131 and 729 bytes as decimal arrays, or 72 and 372 raw compact bytes for the small and large cases respectively.

### Timings and peak working set

Measured 2026-12-15 on Windows 11 Pro 10.0.26300, Core Ultra 9 275HX, 24 logical processors, 31.38 GiB visible RAM, Rust 1.97.1 x86_64-pc-windows-msvc, single-threaded release build. Times are **median milliseconds across three fresh processes** for each case. The last column gives the largest observed Windows process peak in bytes.

| Case | Raw | Grouped | Count vectors | Marginal | Forecast | Pair | Search | Peak bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5×3 Both | 12.275 | 0.282 | — | 0.011 | 0.288 | 0.718 | 6.410 | 4,620,288 |
| 5×3 Any Pays | 13.100 | 0.172 | 0.028 | 0.005 | 0.024 | 0.032 | 4.260 | 4,648,960 |
| 6×5 Both | skipped | skipped | — | 0.041 | 21.354 | 42.395 | 51.845 | 4,644,864 |
| 6×5 Any Pays | skipped | skipped | skipped | 0.011 | 18.242 | 36.288 | 42.403 | 4,632,576 |

“Skipped” means the method exceeded its admission limits. A dash means the method does not apply. The first four timings isolate calculations using precomputed window tables where applicable. Forecast repeats admission and the marginal, pair times both ordinary calls together, and search includes the ordinary recheck. Phases run sequentially, so later phases can benefit from warm caches. Timers exclude compilation and startup. The working set includes the executable, allocator and all timed phases. Polling can miss a final peak between the last observation and exit.

All three runs per case agreed byte for byte after removing timing lines, including admission, stop vectors, masses and decisions. These measurements support a 65,536-grid estimate and bounded rechecks on this laptop. They exclude service concurrency, quota fitting, trace generation and replay. Validate those separately during integration.

### Search and paired forecasts

Each search evaluates 16 candidates on 4,096 shared trial grids, with 100 places and a 2,048-draw budget. The two positive quotas are 20 and 80. Their raw award keys are 0 and 100 for Lines, 100 and 200 for Any Pays. Each candidate had trial support. In these workloads the higher key always limits supply and all four sources already project 100 filled places.

| Case | Best trial swap (reel, stops) | Ordinary limiting mass, source → contender | Decision |
| --- | --- | --- | --- |
| 5×3 Both | (4, 0, 5) | 66,688 → 67,056 of 215,040 | Take swap |
| 5×3 Any Pays | (0, 0, 3) | 40,544 → 46,512 of 215,040 | Take swap |
| 6×5 Both | (1, 1, 6) | 17,415 → 17,713 of 65,536 | Take swap |
| 6×5 Any Pays | (1, 1, 6) | 15,919 → 15,822 of 65,536 | Keep source |

Indices start at zero. The last trial improved from 924 to 949 observations, but its ordinary estimate got worse. This is why the ordinary recheck matters. The comparison pair is separate from the search. On 5×3 Both, swapping stops 0 and 2 on reel 2 decreases hits by 1,408 and increases multiple-line wins by 1,104 over the same 215,040 tuples. The exact RTP stays fixed.

The 6×5 pairs reuse all 65,536 ordinary stop vectors for swap (1, 1, 6). The estimated hit counts rise by 237 for Lines and 146 for Any Pays. The exact Lines mean is unchanged. The Any Pays mean falls despite the higher sampled hit rate.

## Check the effect of order by hand

Start each of three reels at any of its four positions. The selected stop is the top row and the next stop, wrapping at the seam, is the bottom row. Changing only the middle strip from `AABB` to `ABAB` preserves the count of each symbol. There are 64 equally likely stop tuples in each case.

| Middle strip | Lines losses / single / double | Lines hit rate | Lines RTP | Any Pays losses / wins | Any Pays RTP |
| --- | --- | --- | --- | --- | --- |
| `AABB` | 49 / 14 / 1 | 15/64 | 100% | 22 / 42 | 65.625% |
| `ABAB` | 48 / 16 / 0 | 16/64 | 100% | 20 / 44 | 68.75% |

**Lines.** Each straight path pays 8 stakes for AAA. Each wins on 2³ = 8 tuples. With three `AABB` reels there is one way for both paths to win, the AA window on every reel. Subtract that tuple from each path to get 14 single wins. An alternating middle reel has no AA window. The 16 path wins still pay 128 stakes against 64 × 2 staked, but they now occur on 16 different grids.

**Any Pays.** Pay one stake for at least three As. For `AABB`, the four windows have 0, 1, 1 and 2 As, including the wrap. The coefficient of zᵏ in (1 + 2z + z²)³ counts tuples with k As. The losing coefficients sum to 1 + 6 + 15 = 22. The alternating middle reel contributes exactly one A, giving 4z(1 + z)⁴ and 4 + 16 = 20 losses. Hit rate equals RTP for this single 1× award.

## Exact means and joint outcomes

Let X be the number of reels, R the rows, C = XR, S the number of symbols and L the number of paths. For reel i write nᵢ for its length and fᵢ(s) for the number of stops bearing symbol s. The common denominator D = ∏ nᵢ counts stop tuples. Each grid pays A integer hundredths on T stakes, where T is L for Lines and one for Any Pays. The normalized return key is A/(100T). For exact masses m the candidate RTP in percentage points is Σ A·m / (D·T).

For a fixed path, adding the selected row offset permutes the stops on each reel. That path therefore sees independent draws with probabilities fᵢ(s)/nᵢ. Every path has the same mean. Sum the path expectations before dividing by L, even for overlapping paths. An individual grid still needs one shared stop vector for every path to measure hits, double wins and the distribution of totals.

For **Both**, partition one path into full matches and maximal left and right runs. A full match of s has mass ∏ fᵢ(s) and pays once. For any other path, multiply the frequencies of the prescribed run symbols on their respective reels. The remaining gap contributes these factors.

| Gap between the two runs | Factor |
| --- | --- |
| Empty | One for different symbols, zero for equal symbols |
| One reel | Its length minus the frequencies of the distinct end symbols |
| Two or more reels | Exclude the left symbol on the first gap reel and the right symbol on the last. Multiply those two remaining counts by the lengths of all interior reels. |

Apply the highest reached tier on each enabled edge. Ignore unpaid ends. Choose the longer paying run, then the larger award, then the left edge. The longer run can win with a smaller award. This partition also works with only one edge enabled.

For **Any Pays**, count the visible occurrences of one symbol at each possible stop of a reel. Convolve these one-symbol histograms across reels, multiply each final count's mass by its highest award and sum over symbols. This gives the exact mean even if the total payout distribution needs sampling. A joint distribution needs the **complete** count vector, since the symbol counts in one window are dependent. Independent-cell multinomial probabilities and the independent-cell test for a guaranteed win do not apply.

## Rare awards and support

Keep the exact mean separate from the sampled distribution. Report the method, revision and sample count with every estimate. For two estimates on the same reel lengths and stream revision, reuse the same ordinary stop vectors. Mark the difference as estimated if either side is estimated.

| Evidence for a total payout | What a positive quota means |
| --- | --- |
| Exact positive mass or a positive sample count | Eligible for planning. Flag 1–29 sampled observations as sparse and retain the measured count. |
| No sampled observations | Unsupported and unseen. Refit or remove the quota. A later run may still encounter the key and must keep its true value with a zero quota. |
| Exhaustive zero mass or a separate proof of impossibility | Reject the quota as impossible. |

Treat zero just like other returns. A sample with no losses cannot establish that every grid pays. Conversely an all-losing exact model supports a zero-hit, zero-RTP plan. An unreachable tier can stay in the model. Proving that a tier never triggers does not exclude the same total from other combinations of awards.

The `oracle` command forces a diagnostic sample alongside an exact calculation on three identical reels with only one A each. Only the top AAA line wins. At length 16, one of 4,096 tuples wins and the ordinary stream sees 20 wins in 65,536 grids. At length 256, one of 16,777,216 tuples wins and the same sample sees **zero**. Both models qualify for grouped exact evaluation. The forced sample demonstrates what would be lost by using sampled support alone.

## Admission decision

Use [the preflight](bench/src/admit.rs) before allocating a trace, trial samples or a convolution table. Limits are inclusive. A workload that exceeds an exact-method limit can use the ordinary estimator. Reject a workload that exceeds a hard limit. Never reduce a requested budget, drop keys or choose a method using a timer.

1. Validate 1–8 rows and columns, 3–40 cells, 2–16 symbols and R–256 stops per reel. Each stopped symbol must exist in the table. Reels can differ in length and can omit symbols. Lines requires at least three columns and 1–64 unique paths with one valid row per reel. At least one tier must pay. Thresholds rise strictly from three through X for Lines or C for Any Pays. Awards are nondecreasing integers from 1 to 100,000,000 hundredths.
2. Compute g, the greatest common divisor of all awards. Bound a grid's total by M = L × largest award for Lines, or the sum of each symbol's largest award for Any Pays. Require K = 1 + M/g ≤ 1,024. This reserves zero and every possible total across plans, forecasts and draws. A rare key first seen during generation shares this space. The conservative bound can reject a sparse table. Increasing the shared award increment or removing paths can reduce it.
3. Check arithmetic, wire allowances, storage and fixed work. Group identical ordered visible windows separately on each reel, recording each multiplicity. This first pass examines at most 2,048 windows. A rotation can preserve every mass while changing which grid a seed selects. Keep the submitted order and stop zero.
4. Test each exact method against **250,000 states**, **20,000,000 work units** and **72 MiB** of total budgeted storage. For Lines use grouped windows if eligible. For Any Pays choose the cheaper eligible method by work units, preferring count convolution on ties. Otherwise estimate. Check the resulting total against **250,000,000 work units** for the job.

### Why the exact methods differ

The [oracle](bench/src/exact.rs) walks the Cartesian product of raw stops. It reads the strips directly and resolves tiers independently of the optimized scorer. Use it only on admitted small inputs. Grouped enumeration instead visits ∏ wᵢ leaves, where wᵢ counts distinct ordered windows on reel i. At a leaf multiply the window multiplicities and score the shared grid once. This traversal needs a depth-X stack and a histogram.

For Any Pays, merge windows with identical **count vectors** before convolution. Add vectors and multiply their masses as each reel enters. Different prefixes that yield the same counts can share a state. To bound the table without building it, start with U₀ = 1. For the i-th reel, let sᵢ count the symbols present anywhere in the first i strips. The next layer has at most

> Uᵢ = min(Uᵢ₋₁ × wᵢ, choose(iR + sᵢ − 1, sᵢ − 1)).

The first term counts possible transitions. The second counts every way to distribute iR cells across the active symbols. It bounds the table size only and assigns no probabilities. Charge 16 units per transition plus 16 per final vector. Reserve 128 bytes per entry in the largest **adjacent pair** of layers and retain only those two layers. Even a small final histogram can require an oversized intermediate table.

### Price the whole job

Use one ordinary forecast of 65,536 whole grids when exact work does not fit. The study permits sample-size probes from 1 through 131,072. Freeze one ordinary count per method revision in the contract. Do not adapt it after observing the histogram. Allow at most one additional comparison pair, 16 search candidates including the source, 4,096 trial grids per candidate, 500,000 draws, 500,000 pool places and 1,000 ordered edits. A forecast alone reserves zero draws and places. A search requires a budget at least as large as its pool.

The following units are deterministic admission scores. They are independent of elapsed time and need no calibration at runtime.

- Evaluation E costs C + XL for one edge, C + 2XL for Both, or 2C + 16 for Any Pays. Grouped enumeration costs (E + X) per distinct window tuple. Charge E + 8X per sampled grid or draw to allow every retry.
- Reserve H = 16X × (S + S²(X − 1)²) for the Both marginal, 16X × SX for one direction and SX × (256R + 41(R + 1)) for Any Pays. These bounds include impossible edge combinations or unused count bins.
- Charge the selected source method plus H, every draw and every candidate's trial grids. Add two full calls for a pair and two for a search recheck. Each additional call costs H + max(20,000,000, sample count × (E + 8X)). Even a single swap can change the selected method. Preflight changed models too. For a comparison of different shapes, price each leg with its own dimensions.
- Reserve 128 × 256X bytes for window entries, 512K for return tables, 64 per shared trial vector, two per draw and eight per possible retained seed. Add the method's temporary table before checking storage. These allowances budget data structures. The separate process measurements include code and allocator overhead.

### Deterministic stop selection and search

The [study stream](bench/src/sample.rs) hashes a 32-byte message with SHA-256. Concatenate ASCII `emotiona-reel-v`, byte 1, a domain byte, an eight-byte seed, a four-byte zero-based reel and a three-byte attempt. Integers are unsigned big-endian. Domains 0–4 separate generation, ordinary forecasts, trials, swap proposals and shuffling respectively. Read the first eight digest bytes as u. Form the full product u·nᵢ and retry just that reel if its low 64 bits are below 2⁶⁴ mod nᵢ. Otherwise the high word selects the stop. Exhausting attempts 0–7 is an error.

For seed 20,261,215, reel zero and ordinary attempt zero, the digest is `fbec1b62f481b51bc89e1b0f1718da1c064e58e768155b9b9fa5bd92a9de4b48`. With lengths 8, 10, 12, 14 and 16, the first ordinary vector is [7, 4, 2, 6, 12] and the first trial vector is [1, 3, 5, 12, 11]. Both streams count up from that seed. The contract slice owns the final versioned bytes.

Try at most eight proposal seeds per reserved candidate. Each proposes a reel and two positions. Skip equal symbols and duplicate swaps, sort the positions, then evaluate unique swaps in lexicographic order. Include the unchanged source first. Use the same trial stops and positive quotas throughout. Missing support for any required key disqualifies a trial. Minimize the largest unrounded quota divided by probability, choosing the lower limiting key and earlier candidate on ties. Recheck the source and best improving trial with their ordinary methods. Keep the original unless the recheck supports a strict improvement. The fill diagnostic sums min(quota, floor(budget × probability)) across keys. A generated run is still needed to measure actual retention.

## Arithmetic and storage

Use checked integers throughout. With at most eight reels of 256 stops each, D ≤ 256⁸ = 2⁶⁴. The upper endpoint needs **65 bits**. At most 64 paths can pay 100,000,000 hundredths apiece, so A ≤ 6,400,000,000. Any Pays has at most 16 components. The unreduced award moment D·max(A) fits in 97 bits, and D·100T fits in 77. A checked unsigned 128-bit integer suffices for those calculations. Keep the common denominator until reduction.

Do not extend that conclusion to arbitrary products of fractions. An exact and an estimated candidate can have different denominators even after a same-count swap, because the number of distinct windows can change. Compare quota-to-probability ratios without rounding. For equal denominators, cancel the denominator first. Across different methods, q₁·D₁·m₂ versus q₂·D₂·m₁ needs at most 500,000 × 2⁶⁴ × 131,072 when one side is sampled. For unrelated exact inputs the corresponding bound is 500,000 × 2¹²⁸. Use wider checked integers for that case and preserve the [downstream fit arithmetic budget](../symbol-model/calculation-limits.md#arithmetic-budget) of 2,048 magnitude bits. Fail on overflow.

For a run, keep one 16-bit key index per draw and 32-bit retained IDs. With 500,000 draws and 500,000 retained seeds, this is 1,000,000 and 2,000,000 raw bytes respectively. A second ID buffer for ordering adds at most 2,000,000 bytes in memory. Separate padded base64 fields take 1,333,336 and 2,666,668 bytes on the wire, leaving 4,388,604 bytes in the ordinary response for all other fields. Reconstruct detailed grids and awards by seed. Do not put one grid per draw in the trace.

Enforce the [service ceilings](../symbol-model/v2/README.md) on actual, uncompressed UTF-8 including delimiters, escapes and metadata. An ordinary request allows 65,536 bytes, a response 8,388,608 bytes and a replay file 16,777,216 bytes. Count complete models, quota tables and frozen inputs wherever they occur. Check the raw body before decoding and bound the encoder as well. Compact study estimates cannot replace this check in the final schema.

For compact sizing let B(n) = 4 ceil(n/3). Allow two bytes for revision and reel count, two bytes for each reel length and one byte per stop into the canonical symbol table. Length 256 therefore fits without a sentinel. At full size, 2 + 2×8 + 8×256 = 2,066 bytes become 2,756 base64 bytes plus two JSON quotes. An array of eight arrays of 256 two-digit indices takes 6,161 UTF-8 bytes including brackets and commas. A one-stop extension can add four encoded bytes at a base64 boundary.

The harness reserves the larger of the actual decimal array and the quoted compact field, denoted by F. It prices a request at 4,096 + 768S + 64 per tier + 4LX + F + 40K bytes, with 2,048 + F extra for a search basis. It budgets 16,384 + 2,048K plus the two encoded arrays for a response. Add the request and 64 bytes per ordered edit for replay. These are allowances for the study layout. If the final representation duplicates quotas or adds a second full specification, count the extra fields and revalidate near-limit examples before freezing it.

### Boundary checks

The [tests](bench/src/tests.rs) exercise acceptance at the limits and refusal beyond them, including these combinations.

- Eight 256-stop constant strips have one grouped tuple with mass 2⁶⁴. The Any Pays model admits the full trace and pool with K = 1,024, then rejects K = 1,025 even though the extra symbol is absent.
- A single five-stop strip needs nine compact bytes and 14 quoted base64 bytes. With 65,521 other bytes the request fits with one byte to spare. A sixth stop increases the quoted field to 18 bytes, so the request fails at 65,539 even though the decimal array would fit exactly. The tests also check one byte over the response and replay limits.
- A one-position shortfall in the search draw budget, an extra comparison pair, an oversized trial batch or exhaustion of all eight ticket attempts fails explicitly. A 257th stop fails even if its window would duplicate an existing one.

## Reproduce on Windows

From the repository root, use the pinned Rust toolchain and the study's own lockfile. The root Nx targets do not enter this independent Cargo workspace.

```powershell
$manifest = 'docs/emotiona/reel-strips/bench/Cargo.toml'
$target = 'target/reel-study'
cargo fmt --manifest-path $manifest --check
if ($LASTEXITCODE) { exit $LASTEXITCODE }
cargo clippy --manifest-path $manifest --locked --target-dir $target --all-targets -- -D warnings
if ($LASTEXITCODE) { exit $LASTEXITCODE }
cargo test --manifest-path $manifest --locked --target-dir $target
if ($LASTEXITCODE) { exit $LASTEXITCODE }
cargo build --manifest-path $manifest --locked --target-dir $target --release
if ($LASTEXITCODE) { exit $LASTEXITCODE }
& "$target/release/reel-strips-bench.exe" oracle
```

Run each workload in three fresh processes. These commands keep logs under the ignored root target directory.

```powershell
$exe = (Resolve-Path "$target/release/reel-strips-bench.exe").Path
foreach ($case in 'lines-5x3', 'any-5x3', 'lines-6x5', 'any-6x5') {
    foreach ($pass in 1..3) {
        $log = "$target/$case-$pass.txt"
        $p = Start-Process -FilePath $exe -ArgumentList $case -WindowStyle Hidden -RedirectStandardOutput $log -PassThru
        $peak = 0L
        do {
            $p.Refresh()
            if (-not $p.HasExited) { $peak = [Math]::Max($peak, $p.PeakWorkingSet64) }
        } until ($p.WaitForExit(2))
        if ($p.ExitCode -ne 0) { throw "$case failed" }
        Get-Content $log
        "$case pass $pass peak working set = $peak bytes"
    }
}
```
