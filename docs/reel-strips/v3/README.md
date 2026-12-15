# Reel service v3

The [Rust service](../../../crates/emotiona-api/src/v3/mod.rs) accepts authenticated reel requests for all operations below except `search`, which is reserved for arrangement optimization. Each request supplies its own inputs. These routes do not read or update saved games.

The [schema](schema.json) fixes the shapes, [engine rules](math.md) fix the calculations and [calculation study](../calculation-limits.md) supplies the admission bounds. Validate the relationships below as well as the schema. Keep the [fixed-payout](../../solar-ridge/service/README.md) and [independent-symbol](../../symbol-model/v2/README.md) readers, streams, files and fingerprints unchanged.

Start with the [5×3 starter](#starter-proof) and [fixture walkthrough](#fixture-walkthrough). The [exchanges](examples.json) give full request and response bodies. The [vectors](vectors.json) isolate the byte encodings, grids, distributions and search decisions.

## Transport and dispatch

Use authenticated same-origin POST with UTF-8 `application/json` under `/api/v3/`. Apply the [session and origin checks](../../solar-ridge/service/README.md#sign-in) before decoding requests. Use bounded calculation slots and the existing drain policy. Enforce ownership or the authorized temporary request scope before accessing a stored run. A fingerprint identifies math, never access rights.

The only `versions` tuple is `{"api":3,"engine":3,"estimator":1,"fitter":1}`. Engine 3 fixes grid evaluation, stream revision 1, arrangement search revision 1, selection, shuffle and identity. Estimator 1 fixes admission and all sample schedules for this engine. Fitter 1 fixes allocation and repair. Files additionally require `bundleVersion: 3`. Dispatch each comparison side independently. Reject missing, mixed or unknown versions, including nested forecasts and plans. Never infer a model from its fields.

Register the Draft 2020-12 schemas for [v1](../../solar-ridge/service/schema.json), [v2](../../symbol-model/v2/schema.json) and [v3](schema.json) by their declared `$id` offline. The v3 schema root is `RunSpec`. Resolve these names under its `$defs`.

| POST suffix | Body | HTTP 200 body |
| --- | --- | --- |
| `forecast` | ForecastRequest | Forecast |
| `plan` | RunSpec | Plan |
| `runs` | RunSpec | Run |
| `detail` | DetailRequest | Detail |
| `swaps` | SwapRequest | SwapResult |
| `search` | SearchRequest | Search |
| `compare` | CompareRequest | Compare |
| `export` | ExportRequest | Bundle |
| `replay` | Bundle, as the entire body | ReplayResult |

Read one JSON value. Reject invalid UTF-8, isolated surrogates and duplicate decoded property names at every depth before a parser can collapse them. Reject unknown properties, strings in place of numbers, non-finite values and fractional or exponent tokens for integers. Embedded v1 specs keep their binary64 rules. Schema defaults never supply omitted fields.

| Value | Required representation |
| --- | --- |
| Seed | Unsigned 32-bit integer. For a positive budget, seed + budget − 1 ≤ 4,294,967,295. |
| Counts | JSON integers. Pool size 1–500,000, draw budget 0–500,000, at most 1,000 ordered edits. Draw numbers start at 1. Indices start at 0. |
| Targets | `rtpMicros` 0–15,000,000,000 and `hitMicros` 0–100,000,000. One million units per percentage point. |
| Returns and exact metrics | Reduced decimal `n/d` strings with positive denominator. Zero is `0/1`. Only signed differences admit a negative numerator. Compare numerically. |
| Masses, common denominators and draw estimates | Unsigned decimal strings. Masses are at most the denominator, which is positive and at most 18,446,744,073,709,551,616. Keep the denominator unreduced. Estimates use the wider arithmetic bound. |
| Packed arrays | Standard padded base64. Require canonical pad bits, no whitespace and the exact decoded byte length. Empty bytes encode as `""`. |

Use ASCII digits without leading zeroes except for zero itself. No plus signs, decimal points or exponents in decimal strings. Check bounded lengths before conversion and [arithmetic limits](math.md#forecast-revision-1) before using values.

## Model and forecast

1. Require 1–8 columns and rows, 3–40 cells and 2–16 symbols in strictly ascending ASCII ID order. Each ID and local art key is 1–32 ASCII letters, digits, underscores or hyphens, starting with a letter or digit. Names are distinct case-sensitive, nonempty strings of at most 64 Unicode scalars with no surrounding whitespace. Resolve art locally. Keep stable IDs across presentation changes.
2. `strips` has exactly one ordered array per column, each with R–256 entries where R is the row count. An entry is the **zero-based index into the sorted symbol table**. Reject every out-of-range index. When constructing a request from IDs, sort the table first, then map IDs to that table. Never sort stops or rotate to a common origin. Unequal lengths, duplicate stops and a symbol absent from a reel are valid. There is no weight or alternate compact strip format.
3. Require at least one tier in the model. Thresholds strictly increase from a minimum of three up to the column count for Lines or cell count for Any Pays. Awards are nondecreasing integers from 1 to 100,000,000 hundredths of a stake. Empty tier lists are valid. Preserve structurally valid unreachable tiers.
4. Lines requires at least three columns, direction `left`, `right` or `both` and 1–64 unique expanded paths in submitted order. Each path gives one valid zero-based row per column from left to right. Any Pays has only `{"mode":"any"}`. Omit dormant rules, preview windows, mutable template references and editor state.

Forecast accepts the active model and versions alone. Return ascending unique `entries` including `0/1` and every positive-mass key. Sum masses to the denominator. Use `method: "exact"` with `algorithm` of `grouped` or `counts` and null sample size, or `method: "estimated"` with `algorithm: "sampled"` and sample size 65,536. Only estimated entries with 1–29 observations are sparse.

`expectedRtp` is always the exact marginal. `hitRate` and `multiLineHitRate` follow the joint method. All three use percentage points. The last is null for Any Pays. `everyGridPays` is a proof flag. List proven `unreachableTiers` in symbol ID then threshold order. Keep an unobserved sampled total distinct from an impossible one, even when one component tier is unreachable.

Bind each completion to the editor instance, request sequence and [forecast identity](#canonical-bytes). Ignore obsolete replies even after A → B → A. Pin the baseline to its own math and method, and mark estimates on either side. Window moves and presentation edits need no forecast.

## Plans and runs

A run adds the start seed, budget, pool, targets, volatility and `quotas` to the forecast input. Use `{"mode":"fitted"}` or `{"mode":"explicit","counts":[{"key":"0/1","count":6},…]}`. Counts sum to pool size. See [planning and verification](math.md#planning-selection-and-verification) for the exact allocation, support and draw rules.

- A plan contains the ordinary forecast, resolved keyed allocation and projected metrics and checks. `targetVariance`, `coincident`, `fitExhausted` and `fitResidual` describe the fitted profile, even with explicit quotas. Residuals are total stakes minus requested total stakes, for fitted and resolved counts respectively. `keepPercent` is 100 × pool size / budget, null for zero budget. Preserve estimated provenance on supply.
- A run carries the same plan as a separate call. Decode `drawKeys` as exactly budget big-endian u16 indices into the run's sorted `keys`. Decode `shuffledSeeds` as one big-endian u32 per retained ID. Check uniqueness, range, earliest membership, order and fills. Align both population count arrays and `keyFillAt` to the union. Reject extra unused run-only keys. Preserve later discards and shortages.
- Detail takes an in-budget seed. Return the actual top `stops` in column order, row-major ID `cells`, stakes, return and awards. Include all matching [row, column] pairs, actual count, paid threshold and raw award. List line winners in path order with path index and edge, cells from that edge. List Any Pays winners in ID order with row-major cells. Losses have no awards. Recompute the exact trace key from the components.
- Send the entire ordered `swaps` list, including an empty list for full undo. Each pair has `retainedSeed` and `replacementSeed`. Return the edited order and fingerprint. When present on detail, swaps, export or a v3 comparison side, `runFingerprint` must match the regenerated **unedited** run, with an empty edit list. Reject a stale binding before applying changes.

## Frozen variants

Search accepts `{spec,swaps}` with an empty edit list. Reject edited sources and budgets below pool size. Use [arrangement revision 1](math.md#arrangement-search-revision-1). The source has index 0 and null swap. Each later trial records its original index and a zero-based `{reel,from,to}` with from < to. A swap always describes the change from the current source.

Every estimate gives method, sample size, denominator and one ascending `supply` row per **positive** quota. Record the measured mass and `exact`, `observed`, `sparse`, `unseen` or `impossible` support. Use `estimated` with 4,096 samples for trials even on small models. On missing support set limiting key, limiting ratio and estimated draws to null. Still report estimated fill, giving missing keys zero contribution. Otherwise preserve the unrounded ratio and its ceiling separately. `source` and zero or one `finalists` contain ordinary forecasts and estimates keyed by trial index. `selected` gives the chosen index and complete spec for a separate run. Clients cannot supply scores.

An unchanged result returns the submitted spec. On the **first accepted change**, store `fitBasis` with the first source's ordered `strips`, original `quotaMode` and resolved `quotas` including zeros. Supply the same original counts in the variant's explicit quotas. On later changes copy that basis unchanged. Never nest bases. Validate every variant on planning, generation, saving and replay as follows.

1. Demand equal per-reel lengths and symbol multiplicities between current and original strips. Use the same ID table, tiers, paths, settings, targets, versions, seed, pool and budget for both. A search may change only stop order. A normal math edit exits this mode and requires refitting or reconciliation.
2. Reconstruct the first spec with the basis strips, no basis and its original quota mode. For explicit mode use the basis counts. Recompute its ordinary forecast, fit and allocation. Require the complete original table, the exact resolved allocation, valid support and equality with the submitted explicit counts. For fitted mode a merely feasible allocation is insufficient.
3. Derive the target variance and fit diagnostics from that first fit. Forecast the current strips independently. Join the original allocation by exact return onto the current table, assigning zero to new keys. Missing zero-count keys remain in the basis. Reject any missing **positive** support. Use current probabilities for supply and current resolved counts for projection. No client-provided variance or search history is needed.

## Canonical bytes

Validate first. In a math model retain each symbol's `id` and `tiers` only. Preserve geometry, all active rules, paths, strip boundaries, order and origin. Copy all other spec fields, including the complete versions, quota mode and any frozen basis. Keep name, art, title, game ID, window selection and session state out of the math hash.

Sort object property names recursively by ASCII byte order. Preserve array order. Use compact UTF-8 JSON with no BOM, spaces or trailing newline, shortest decimal integers and zero written as `0`. Remaining strings use restricted ASCII and need no escapes. Prefix the JSON bytes with the indicated ASCII domain and **one zero byte**. Output SHA-256 as 64 lowercase hex digits.

| Identity | Domain | Object before sorting |
| --- | --- | --- |
| Forecast | `emotiona-reel-forecast-v3` | `{versions,model}` with the math model |
| Run or edited file | `emotiona-reel-v3` | `{spec,quotas,swaps}` with the math spec, resolved plan quotas and ordered edits |

Reordering JSON members or relabeling symbols preserves both identities. Rotating an active reel can preserve the forecast distribution while changing both hashes and the grid for a given seed.

## Files and comparison

Use lowercase UUID v4 game IDs and nonblank titles of at most 512 UTF-16 code units. Export the full submitted spec including presentation, plan, checks, kind, ordered edits, **edited** retained IDs and fingerprint. Replay from the bundle alone. Regenerate the original run, apply edits in sequence, compare every derived field and verify the edited order and hash. Only then commit state. The replay result preserves the original pre-edit run alongside verified edits. Preserve game association separately from the hash.

Compare only matching game IDs. Dispatch `apiVersion` 1, 2 or 3 using that version's spec and regeneration rules. Apply each side's ordered edits. Convert fixed half-stake payouts to reduced keys. Align the ascending union of both run key sets, at most 2,047 entries because both include zero. A null quota means absent from the plan, while zero means explicitly unfunded. Align observed counts with zero for absence. Deficits use each side's own plan. Include the ordinary forecast on reel sides, null on other sides. Subtract baseline from active before rounding. Count shared edited IDs regardless of return, dividing by active retained count for the percentage. Missing operands and zero divisors give null.

## Byte limits

Check actual uncompressed UTF-8, including delimiters, escapes, repeated specs, quotas, frozen strips, edit history and metadata. Check input before decoding and bound output while encoding. The study's provisional layout estimates cannot decide whether a v3 document fits. Reject an oversized document in full.

| Body | Inclusive bytes |
| --- | ---: |
| Ordinary request including export, search and comparison | 65,536 |
| Ordinary result including regenerated replay | 8,388,608 |
| Exported file and raw replay request | 16,777,216 |

Eight strips of 256 two-digit indices occupy 6,161 compact bytes. Budget the array again in a frozen basis and count both quota tables. At 500,000 draws and retained IDs the two base64 fields take 1,333,336 and 2,666,668 bytes before quotes, leaving 4,388,604 bytes for all remaining data and framing. Keep only the packed trace and ordered IDs. Retrieve details one seed at a time.

## Errors

Return one `ErrorResponse` with a stable `error.code`, actionable `message` and JSON Pointer `path` relative to the submitted document. Use the empty string for a body-wide problem and null if no pointer is available. Prefix nested failures with their containing path. Only `unsupplied_quota` includes an exact `key` and `support` of `unseen` or `impossible`.

| HTTP | Codes and recovery |
| --- | --- |
| 400 | `malformed_json` for decoding, syntax or duplicate names. Resend one valid value. |
| 401, 403 | `unauthenticated`, `forbidden_origin`. Sign in and use Studio's own origin. |
| 404, 409 | `unsupported_api_version` for an unavailable route. For `stale_run` reload the original submission. |
| 413, 415 | `request_too_large`, `unsupported_media_type`. Reduce the encoded body or send JSON. |
| 422 | `unsupported_api_version`, `unsupported_bundle_version`, `invalid_model`, `invalid_run_spec`. Correct the indicated tuple, field or reference. |
| 422 | `model_limit`, `estimate_overflow`. Identify the failed bound and reduce work, key space or arithmetic size. |
| 422 | `empty_pool`, `seed_range_overflow`, `seed_out_of_range`, `budget_below_pool`, `edited_source`. Correct the range or choose original unedited inputs. |
| 422 | `invalid_quotas`, `invalid_quota_total`, `invalid_fit_basis`. Restore the original fit or reconcile ordered counts and total. |
| 422 | `infeasible_targets`, `insufficient_sample_support`, `unsupplied_quota`. Distinguish a proven failure from an unsupported estimate. Revise the target, remove the unsupported count or refit. |
| 422 | `invalid_swap`, `different_games`, `bundle_mismatch`. Point to the first invalid pair, mismatched game or failed verification. Keep existing state. |
| 500, 503 | `retry_exhausted`, `response_too_large`, `internal_error` fail the calculation. For `service_busy` retry after the supplied `Retry-After` seconds. |

## Starter proof

Use the exact 5×3 `starter-plan` request in [examples.json](examples.json). Each of the five reels reads `AABBAB` from stop zero. The three straight paths evaluate both ends. For counts 3, 4 and 5, A pays 300, 600 and 1,200 hundredths. B pays 150, 300 and 600. Choose Medium fitted, four places, eight draws, 100% retained RTP and 50% hits.

Of 6⁵ = 7,776 tuples, 1,734 lose and 1,032 return exactly two stakes. The raw population returns 13,122 stakes in total, so its mean RTP is 168.75%. Two losses and two 2× returns give the target four stakes on four places, two hits and variance 1. Both quotas have support. The 2× quota limits supply at 2 × 7,776 / 1,032 draws before rounding. The estimate is 16 draws. An individual eight-draw run can still fill.

| Example | What to verify |
| --- | --- |
| `starter-shortfall` | Start at seed 0. Keep [3, 0, 4] after shuffling. Only one of two 2× returns arrives. Overall fill is null and the file is diagnostic. |
| `starter-recovery` | Change just the start seed to 17. Fill at draw 4, retain [17, 19, 18, 20] and pass all five checks. All eight draws remain in the trace. |
| `starter-winning-detail` | Seed 18 selects [2, 5, 0, 3, 5]. The rows are BBABB, BAAAA and AABBA. Path 1 pays 600 from the right for four As. Across three stakes the key is `2/1`. |
| `starter-verified-swap` | Replace 18 with discarded 21. Its three awards total the same 600. The edited order is [17, 19, 21, 20]. Playback keeps 18. |
| `replay-starter-recovery` | Verify the unedited pool from its bundle alone. The fingerprint is `ae94cd2eba3b86d903f222e367c2fabcea2c48660e6ae571ae44976b1f739cc5`. |

## Fixture walkthrough

Look up exchanges by unique `name`. Encode `request.body` as compact UTF-8 JSON or send `rawBody` verbatim with the given content type. Compare the complete successful response. For errors compare the status, code, pointer and any support fields, allowing the wording of the recovery hint to vary.

1. Compare `lines-aabb` and `lines-abab`. Of 64 tuples, losses, single wins and double wins change from 49/14/1 to 48/16/0. RTP stays at 100%. In `any-aabb` and `any-abab`, wins change from 42 to 44. See the [hand calculation](../calculation-limits.md#check-the-effect-of-order-by-hand).
2. Contrast `quota-exact-impossible` with `quota-sampled-unseen`. The latter sees no wins in 65,536 samples yet has exact expected RTP of 25/4,194,304 percentage points. In `sampled-run-new-key` seed 4,294,967,295 pays 1× and enters the trace with no allocation. In `wide-exact-2-to-64` one grouped tuple carries the entire 65-bit mass.
3. In `sampled-any-exact-marginal` only the first three reels contain A. Each has one A among 16 stops and three visible rows. A win requires A on all three, giving 100 × (3/16)³ = 675/1,024 percentage points of exact RTP. The sampled hit rate comes from 458 wins.
4. Follow `arrangement-first` and `arrangement-chain`. Trials 6 then 2 improve the ordinary limiting ratio from 128/21 to 64/11 to 16/3. Both latter ceilings are six. Compare the identical first basis through `replay-chained-variant`. In `arrangement-no-improvement` an ordinary tie keeps the source.
5. In `frozen-variance-original-fit` the original fit retains [0, 0, 4, 8] with variance 11. Explicit counts project [0, 0, 4, 4] with variance 4. The reordered reels can no longer pay 8, which had a zero quota. Recomputing the original target on the new strips would fail.
6. In `ordered-swaps` the longer run replaces 17 with 23, then 23 with 33. Reversing the edits fails. Validate the original order and edited fingerprint in `replay-ordered-edits`. Check the canonical JSON bytes in `vectors.json` before adding each domain and zero byte. Rotation changes the hash. Relabeling preserves it.

Run from the repository root with Python 3.11 or later, assertions enabled and the existing [pinned dependency](../../symbol-model/v2/requirements.txt) installed in a virtual environment.

```sh
python -B docs/reel-strips/v3/test_contract.py
python -B docs/reel-strips/v3/validate.py
python -B docs/symbol-model/v2/test_contract.py
python -B docs/symbol-model/v2/validate.py
node docs/solar-ridge/service/validate.mjs
```

The [validator](validate.py) recomputes the checked-in expectations using the [reel oracle](reel_oracle.py) and [run oracle](run_oracle.py). They import no Rust or Studio code. They reuse the v2 reference's shared award, fitter, metric and edit rules. The v1 side of the comparison oracle covers the binary-exact fixed-quota fixture. Use the v1 validator for the complete fixed studies. These focused checks run separately from the workspace gate.
