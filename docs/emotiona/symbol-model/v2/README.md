# Emotiona symbol service v2

This is a consumer contract for the future Rust service and Studio client. The routes below are reserved. Existing games, files, study results and [v1 requests](../../solar-ridge/service/README.md) keep their original reader, thresholds, mixer and fingerprints. Never infer a model from the shape of an array or upgrade an import implicitly.

Start with the [calculation rules and starters](math.md), [closed schema](schema.json), [HTTP exchanges](examples.json) and [arithmetic vectors](vectors.json). Implementations must enforce the relationships and bounds on these pages in addition to validating structure.

## Transport and dispatch

Use same-origin authenticated POST under `/api/v2/` with UTF-8 `application/json`. Follow the [existing session and origin checks](../../solar-ridge/service/README.md#sign-in), including authentication before body validation. Keep game and request identity in the browser except for the game association in comparison and files. Ignore stale completions. Neither titles nor session IDs identify a calculation. Costly work, including forecasts, uses the bounded run slots and drain policy. A busy response includes `Retry-After` in seconds.

The only supported tuple is `{"api":2,"engine":2,"estimator":1,"fitter":1}`. API 2 identifies the route and shapes. Engine 2 binds the model, stream, evaluator, selection, shuffle, search and fingerprint. Estimator 1 binds admission, exact versus sampled choice, domains and sample sizes. Fitter 1 binds target interpretation, rounding, repair and profiles. Files additionally require `bundleVersion: 2`. Check every nested version, including fit provenance and replay inputs. Never guess defaults for missing or unknown versions.

Read exactly one JSON value. Reject malformed UTF-8, unpaired surrogates, duplicate decoded object names at any level, unknown properties and wrong types before constructing application objects. Detect duplicates before a parser can collapse them. Do not coerce strings to numbers. Use integer tokens for v2 JSON numbers. Only embedded v1 inputs retain their own binary64 rules.

| Quantity | Wire convention |
| --- | --- |
| Seed and draw range | Unsigned 32-bit. If budget > 0, seed + budget − 1 ≤ 4,294,967,295. |
| Pool and budget | JSON integers 1–500,000 and 0–500,000 respectively. Search requires budget ≥ pool. |
| Targets | `rtpMicros` 0–15,000,000,000 and `hitMicros` 0–100,000,000. One million units is one percentage point. |
| Exact fractions | String `n/d`, decimal integers, d positive, gcd = 1. Zero is `0/1`. Use a minus only on the numerator for negative differences. Compare by value. |
| Masses and estimates | Canonical unsigned decimal strings, no signs, whitespace, exponents or leading zeroes except `"0"`. Common mass denominator stays unreduced. Estimates may exceed the safe JSON integer range. |
| Counts and indices | Bounded JSON integers. Draw positions are one-based. Path, cell, row, column and key indices are zero-based. |
| Compact arrays | Standard padded base64 without whitespace or URL substitutions. Reject nonzero pad bits, wrong decoded byte lengths, invalid indices and invalid or duplicate IDs. Empty bytes encode as `""`. |

### Byte and storage limits

Check raw input before decoding and serialized output before compression, including framing, escapes and metadata. Ordinary requests allow **65,536 bytes** and ordinary responses **8,388,608 bytes**. Export requests are ordinary. The exported file and raw replay input each allow **16,777,216 bytes**. The regenerated replay result must fit the ordinary response limit. Enforce actual UTF-8 bytes even when entry counts fit. A limit failure returns an error, never a prefix.

Apply the [study preflight](../calculation-limits.md#wire-budget) before reserving buffers. Its compact sizing estimates are a first screen. Count the actual schema fields as well. With B(n) = 4 ceil(n/3), the largest trace occupies B(1,000,000) = 1,333,336 bytes. The largest ordered ID array occupies B(2,000,000) = 2,666,668 bytes. That leaves **4,388,604** bytes for everything else in an ordinary result. Keep at most two copies of retained IDs for ordering. Size the plan, key tables and metadata before reserving the full trace. Bound output while encoding.

Budget one combined set of up to 1,024 keys per run. A payout numerator has at most ten decimal digits and its denominator at most four. A 768-bit mass takes at most 232 digits. Even 2,048 bytes of combined per-key fields across the forecast, plan, fills and both populations uses 2,097,152 bytes, leaving 2,291,452 for shared fields and framing. Comparison can align two independent tables without duplicating either trace. Resolve breakdowns one requested seed at a time. A single detail carries at most 64 path winners or 16 symbol winners. Never append a grid per draw. A bundle carries the ordered IDs and inputs needed for verification, without needing a second copy of the full history.

## Operations

The schema uses Draft 2020-12. Its root validates `RunSpec`. Resolve the following names under `$defs` and register the [v1 schema](../../solar-ridge/service/schema.json) by its existing `$id` for mixed comparison.

| POST suffix | Request definition | HTTP 200 definition |
| --- | --- | --- |
| `forecast` | ForecastRequest | Forecast |
| `plan` | RunSpec | Plan |
| `runs` | RunSpec | Run |
| `detail` | DetailRequest | Detail |
| `swaps` | SwapRequest | SwapResult |
| `search` | RunSpec | Search |
| `compare` | CompareRequest | Compare |
| `export` | ExportRequest | Bundle |
| `replay` | Bundle as the entire request body | ReplayResult |

### Forecast and plan

Validate the active `model` only. A symbol carries a stable unique ID, trimmed nonempty name distinct within this model, built-in art reference, weight and tiers. Compare names case-sensitively, allowing at most 64 Unicode scalar values and no surrounding whitespace. IDs and art keys are 1–32 ASCII letters, digits, underscores or hyphens, starting with a letter or digit. Resolve art locally, never as a URL or file path. Do not reuse a removed ID for a new symbol. The only rules are Lines with `left`, `right` or `both` and expanded paths, or `any` alone. Translate the editor's direction and mode labels at this boundary. Reject dormant fields, thresholds and caller-supplied probabilities. A valid model can forecast while the rest of a draft is invalid.

For each strictly ascending `entries` key the probability is `mass / denominator`. Except for the zero key, include only positive mass. Require the sum to equal the denominator. Exact results have `method: "exact"`, null sample size, W^C denominator and no sparse flags. Estimated results use `"estimated"` and ordinary sample size 100,000. Each mass is the observed count. `expectedRtp` is always the exact marginal in percentage points. `hitRate` uses the table, so it can be estimated. `everyGridPays` records proof. A sample missing zero alone cannot establish it.

The generation spec adds seed, budget, pool size, both targets, volatility and quotas. Use `{"mode":"fitted"}` or `{"mode":"explicit","counts":[{"key":"0/1","count":6},…]}` with a complete ascending list. All count vectors align with the table of their own object. A plan returns the ordinary forecast, resolved keyed quotas, fitted `targetVariance`, and `projected` metrics and checks for the **resolved** counts. `fitResidual` and `projectedResidual` are signed total stakes minus the requested total, for the fitted and resolved allocations respectively. `fitExhausted` reports the selected fit hitting the repair bound with error remaining. `coincident` reports the same fitted counts as another profile. `keepPercent` is 100 × pool size / budget, null at zero budget and possibly above 100. `estimatedDraws` is the ceiling for `limitingKey`. Display estimated provenance with all results that use sampled masses.

### Run, detail and swaps

The run's `plan` must equal a separate plan for this spec. Its `keys` are the ascending union of planned and actually drawn amounts. Decode `drawKeys` as exactly budget unsigned 16-bit big-endian indices into **that union**. Decode `shuffledSeeds` as retained count unsigned 32-bit big-endian IDs. Verify each ID is in range. Reconstruct first qualifying membership and the [shuffle](math.md#run-checks-and-edits). Reject extra unused run-only keys, omitted planned keys, inconsistent metrics, fills, checks or order. Never insert a new key into the submitted quotas.

`keyFillAt` and both observed count vectors align with the union. A deficit is quota minus retained count, using implicit zero for run-only keys. `payout` is the exact total in stakes. For zero budget return HTTP 200, empty packed arrays, zero totals, null rates and variance, null fills and five failed checks. Preserve all later discards even after a complete fill.

Detail returns ID cells in row-major order, stake count and the exact key. Every component gives its ID, actual count, paid threshold, raw award and zero-based [row, column] pairs. Lines report path index and winning edge in path order, listing cells from that edge. Any Pays reports winning IDs in ascending order, cells in row-major order. Losses have no winners. Check the sum divided by 100 times stakes against the trace key. A swap uses `retainedSeed` and `replacementSeed`. Send the entire ordered history, including an empty list for full undo.

### Search and comparison

An ordinary search starts from the submitted spec. A variant carries `fitBasis.weights` in ID order and the original resolved `fitBasis.quotas`, also sent as explicit counts. Reconstruct the original model by replacing just the weights and use its ordinary forecast under the pinned versions. Validate those counts against the original table and compute target variance from the original fit. Join the current forecast by amount. Preserve this first basis through later searches. Never accept a search with swaps or client-supplied scores.

Trial index 0 is the source. Estimated trial scores use 25,000 samples in the search domain. A null estimate indicates insufficient support. Score is pool size divided by the largest unrounded quota/probability ratio. The [search rules](math.md#weight-search-revision-1) rank on that ratio. The separate `source` estimate and `finalists` use the ordinary forecast. Only those records with support are selectable. The selected record carries the spec to generate separately, including on an unchanged result.

Compare only matching game IDs. Dispatch each side by `apiVersion` and regenerate from that side's spec, applying its own swaps. Convert v1 half-stakes to reduced fractions. Align the union of both run tables, at most 2,047 keys because both include zero. A null quota means the key was absent from that plan. A non-null zero is an explicit zero allocation. A sampled absence denotes unseen evidence and an exact absence denotes zero probability. Observed counts are integers, including zero. Use each side's own supply and deficits. Subtract baseline from active before display rounding. Count overlap by edited seed ID, regardless of payout, and divide by active retained count for the percentage. Missing denominators or operands give null.

### Files and math identity

Use lowercase UUID v4 game IDs, nonblank titles of at most 512 UTF-16 code units and at most 1,000 swaps. These field ceilings do not waive the encoded byte cap.

Regenerate from the spec alone, validate swaps sequentially and classify from all five checks. A `pool` passes all five, otherwise use `diagnostic`. The file retains the submitted spec with presentation, plan, ordered swaps, edited IDs, checks, kind and fingerprint. Validate game ID and title separately. An import cannot replace an unrelated game with the same title. Regenerate without consulting mutable templates, session state or an optimization service. Verify every derived field before changing browser state. Replay returns pre-swap playback. Apply the verified edit sequence to recover the file's order.

Fingerprint bytes are the ASCII string `emotiona-symbol-v2`, one zero byte and the compact UTF-8 JSON of **{spec, quotas, swaps}**, where quotas is the resolved plan array. Canonicalize typed values after validation.

1. Copy the complete generation spec, including versions, active rules, targets, quota mode and any original fit basis. Sort symbols by ID and keep only `id`, `weight` and `tiers` for each. Game, title, name, art, UI and session identity stay outside the hash. The version tuple fixes all stream, method and sample parameters.
2. Recursively sort object property names by ASCII byte order, preserve array order, use shortest decimal integers with zero as `0`, and omit whitespace and BOM. Expanded paths, tiers, keyed counts and swaps keep their validated order. All remaining strings use the schema's restricted ASCII alphabets.
3. SHA-256 the concatenated bytes and write 64 lowercase hex digits. An art change or JSON member reordering leaves identity intact. Changing an active path, weight, target, award or ordered edit changes the hashed input.

## Field errors

All failures return `ErrorResponse`. Branch on `error.code` and supply a recovery hint in `message`. Use a JSON Pointer relative to the submitted document in `path`, the empty string for a body-wide problem or null if unavailable. Prefix nested spec paths with their enclosing field. Report one actionable problem at a time. An unsupported route version is distinct from a mismatched algorithm tuple in a recognized request.

| HTTP | Code | Condition and repair |
| --- | --- | --- |
| 400 | `malformed_json` | Invalid encoding, syntax or duplicate member. Send one UTF-8 value with unique names. |
| 401, 403 | `unauthenticated`, `forbidden_origin` respectively | Sign in and submit from Studio's own origin. |
| 404 | `unsupported_api_version` | Use a supported version of the operation. |
| 413, 415 | `request_too_large`, `unsupported_media_type` respectively | Reduce serialized input or use JSON. |
| 422 | `unsupported_api_version` | Fix the submitted version tuple or comparison discriminator at the indicated path. |
| 422 | `invalid_run_spec`, `invalid_model` | Correct shape, symbol, tier or path at the indicated field. |
| 422 | `model_limit` | Report the failed preflight bound. Simplify the grid, paths or award spacing. |
| 422 | `empty_pool`, `seed_range_overflow`, `budget_below_pool` | Request at least one seed, keep the final seed within u32 and give search at least the pool budget. |
| 422 | `invalid_quotas`, `invalid_quota_total`, `invalid_fit_basis` | Restore sorted unique keys, count total or original fitting inputs. |
| 422 | `infeasible_targets`, `insufficient_sample_support` | Explain the supported range or missing losses. Only the former proves failure. Revise the target or table and forecast again. |
| 422 | `unsupplied_quota` | Return the first unsupported positive quota's `key` and `support` of `impossible` or `unseen`. Remove that count or refit. |
| 422 | `estimate_overflow` | The estimate exceeds the arithmetic cap. Revise the allocation. |
| 500 | `retry_exhausted` | All eight stream attempts failed. Never accept a rejected word. |
| 422 | `seed_out_of_range`, `invalid_swap` | Choose an in-budget seed or correct the first invalid pair at `/swaps/{index}`. |
| 422 | `different_games` | Compare runs from the same game. |
| 422 | `unsupported_bundle_version`, `bundle_mismatch` | Use a compatible file with its original verified inputs and results. |
| 500 | `response_too_large`, `internal_error` | Reduce the requested output or retry and report a persistent failure. |
| 503 | `service_busy` | Retry the same input after the indicated delay. |

## How to use the fixtures

[examples.json](examples.json) is an array indexed by unique `name`. POST each request's `body` as JSON or send `rawBody` verbatim. The optional `contentType` overrides JSON. Check the response status and full success body. On errors compare the code, pointer and any support fields, allowing the recovery text to vary.

- Start with `fair-line-forecast`. On eight equally likely three-cell grids only AAA and BBB pay, at 3× and 1×. The ascending masses are 6, 1 and 1 over 8, giving 25% hits and 50% expected RTP. The plan targets a different retained mix. In `complete-with-later-discards` the fourth retained ID arrives on draw 30, with six more draws recorded.
- In `sampled-run-with-unseen-key`, the ordinary forecast saw 99,935 losses and 65 half-stake returns. Seed 513,576 in the run pays 1× across two overlapping paths. Its key appears only in the run. Check `detail-shared-winning-lines` for the two winning cell lists. Contrast `quota-sampled-unseen` with `quota-exact-impossible`.
- Compare `frequency-search` with `variant-run-with-frozen-basis`. The original weights remain in the basis. In `export-edited` and `replay-edited`, the edit exchanges ID 1 for 8. Check the verified fingerprint and recover the edited order from the original run.
- In `sampled-search-recheck`, trial 1 estimates 317 draws on the search stream. The ordinary forecast estimates 259 draws for those same weights. Use the latter for the selected step.
- [vectors.json](vectors.json) separates full SHA-256 digests, injected u64 words for forced rejection, row-major grids and the two full starter plans. A digest counter exercises the full u64 range independently of the u32 generation seed limit. Read wide counters and words as decimal strings.

Run these checks from the repository root using Python 3.11 or later in a virtual environment with the [pinned dependency](requirements.txt). Use normal assertion mode.

```sh
python -m pip install -r docs/emotiona/symbol-model/v2/requirements.txt
python -B docs/emotiona/symbol-model/v2/test_contract.py
python -B docs/emotiona/symbol-model/v2/validate.py
```

The [validator](validate.py) reads committed expectations and recomputes the exchanges with [independent arithmetic](oracle.py). It imports neither the benchmark nor the application. Its v1 comparison calculation covers the fixed, binary-exact comparison example only. The [v1 validator](../../solar-ridge/service/validate.mjs) remains authoritative for the three v1 studies. These focused checks are separate from the Nx workspace gate.
