# Emotiona Studio API v1

Studio calls a stateless Rust service on the same origin. Every v1 request needs a signed-in session (see [Sign-in](#sign-in)). The browser owns game identity, session state and when to discard stale responses.

| Method and path | Request | HTTP 200 response |
| --- | --- | --- |
| `POST /api/v1/plan` | `RunSpec` | `Plan` |
| `POST /api/v1/runs` | `RunSpec` | `Run` |
| `POST /api/v1/search` | `RunSpec` | `Search` |
| `POST /api/v1/swaps` | `SwapRequest` | `SwapResult` |
| `POST /api/v1/compare` | `CompareRequest` | `Comparison` |
| `POST /api/v1/export` | `ExportRequest` | `Bundle` |
| `POST /api/v1/replay` | `Bundle` as the raw file body | `ReplayResult` |

The URL carries the API version. An unsupported version returns a JSON error. Send `Content-Type: application/json` with a UTF-8 body. The service returns UTF-8 `application/json` for success and errors. Replay accepts files up to 8,388,608 bytes (8 MiB). All other request bodies, including export, have a 65,536-byte (64 KiB) limit. Every serialized response is capped at 8 MiB before HTTP compression. Limits are inclusive. The service checks request bytes before decoding and response bytes before sending a success. Runs, search, swaps, comparison, export and replay share the concurrent run limit.

[Schema](schema.json) uses JSON Schema Draft 2020-12. Its root validates `RunSpec`. The table names the definitions under `$defs` for each operation. Use `#/$defs/ErrorResponse` for errors. Objects reject unknown properties. Request JSON must have a single top-level value and unique property names within each object. Use the semantic rules below alongside the schema.

## Sign-in

The service stores accounts and sessions, but a v1 exchange stays stateless: the request body and the response never depend on the session. A client signs in with `POST /api/auth/login` and then sends the `__Host-emotiona_session` cookie it received with every v1 request. A request without a valid session gets 401 `unauthenticated`, before any validation of the body. Because the cookie is `Secure`, a client that is not a browser must send it explicitly.

Every POST must also carry exactly one `Origin` header, `http://` or `https://` plus the same authority as its `Host` header, and no `Sec-Fetch-Site` other than `same-origin`. Otherwise the service answers 403 `forbidden_origin`. The [service README](../../../../apps/emotiona/api/README.md#sign-in) has the full rules. The examples below show the exchange after sign-in.

## Request

All fields are required.

| Field | Value |
| --- | --- |
| `seed` | Unsigned 32-bit integer. For a positive budget, `seed + budget - 1` must fit in the same range. |
| `poolSize` | Integer from 1 through 500,000. |
| `budget` | Integer from 0 through 500,000. Search requires at least `poolSize`. |
| `rtpPercent` | Binary64 number from 0 through 15,000, in percent units. |
| `hitPercent` | Binary64 number from 0 through 100, in percent units. |
| `volatility` | `"low"`, `"medium"` or `"high"`. |
| `quotas` | `{"mode":"fitted"}` or `{"mode":"fixed","counts":[...]}`. Fixed counts are nine nonnegative integers that must sum to `poolSize`. |
| `thresholds` | Nine finite binary64 cumulative probabilities in [0, 1], nondecreasing and ending at exactly 1. Equal adjacent thresholds are allowed for a bucket with zero planned quota. |

Use JSON number serialization and parsing that round-trip finite binary64 values for targets, thresholds and reported metrics. Keep full precision through transport and validation. Apply decimal rounding only for display. Either sign of zero represents zero. Keep `estimatedDraws` as a string on the wire and use an exact integer type when doing arithmetic on it.

Arrays indexed by bucket use the same ascending payout order throughout. Bucket indices are integers from 0 through 8. Their payouts in stake units are `[0, 0.5, 1.5, 3, 7, 14, 32, 65, 150]`. A draw goes into the first bucket whose threshold is strictly greater than the draw fraction. Each bucket's probability is its threshold minus the preceding threshold, using zero before bucket 0.

The core fits the target profile for both quota modes. Feasibility depends on the requested pool size and the integer hit count obtained by rounding the target hit count, with ties up. The target payout must be achievable with that hit count. The fit can also reject targets if the fitted counts cannot be allocated. The fixed mode uses explicit quotas for the supply calculation and keeps the fitted volatility target.

## Plan response

| Field | Meaning |
| --- | --- |
| `quotas` | The nine fitted or explicit counts, totaling `poolSize`. |
| `targetSigma` | Population standard deviation of the fitted pool in stake units, in both quota modes. |
| `keepPercent` | `100 × poolSize / budget`. It may exceed 100 and is `null` at zero budget. |
| `estimatedDraws` | Ceiling of the largest quota divided by its bucket probability, considering positive quotas. A canonical positive decimal string with no leading zeros and a maximum value of `18446744073709551615`. A positive quota needs positive probability and the estimate must fit in the core's unsigned 64-bit range. |
| `limitingBucket` | Zero-based bucket attaining the largest ratio before rounding. Use the lowest index in a tie. |
| `rtpContributionPoints` | Nine values in RTP percentage points, each computed as `100 × (quota × payout) / poolSize`. |

The estimate describes expected supply. A run evaluates only its requested budget.

## Run response

| Field | Meaning |
| --- | --- |
| `plan` | The same plan the planning endpoint would return for the request. |
| `candidates`, `retained` | Metrics for every drawn seed and for the selected seeds, respectively. |
| `checks` | Five independent booleans for the retained pool. |
| `drawBuckets` | One zero-based bucket index per draw, in draw order. Array index `i` corresponds to seed `seed + i` and draw number `i + 1`. Length equals `budget`, including discards after final fill. |
| `shuffledSeeds` | All retained seed IDs in deterministic sampling order, with no duplicates. |
| `bucketFillAt` | Nine positions. Each is the one-based draw that first fulfilled its positive quota, or `null` for zero or unfilled quotas. |
| `lastFillAt` | The greatest bucket fill position when every quota is met. It is `null` for a shortage. |

For pre-swap playback, scan `drawBuckets` in order and keep a seed only while its bucket has remaining quota. The order in `shuffledSeeds` is for sampling. A shortage still returns HTTP 200 with the full trace. Compute per-bucket deficits as `plan.quotas[i] - retained.counts[i]`. If `budget < poolSize`, lead with raising the budget or reducing the pool because a draw can add at most one retained seed.

Each metrics object has `counts` (nine exact bucket counts), `count` (their sum), and `twicePayout` (the exact total in half-stake units, a JSON integer of at most 150,000,000). It also has `rtpPercent` (100 times mean payout), `hitPercent` (100 times the share of positive payouts), and `sigma` (population standard deviation in stake units). Use the object's own count as the denominator. All three rates/statistics are `null` when its count is zero.

`checks.rtp` and `checks.hitRate` compare the retained percentages to the request targets within 0.10 percentage points each. `checks.volatility` compares retained sigma to `plan.targetSigma` within 0.05 stake units. These intervals are inclusive and a null metric fails its check. `checks.poolSize` compares the retained count to the requested pool size. `checks.quotas` compares every retained count to its corresponding quota. Evaluate all five with full precision.

## Search response

Search keeps the planned quotas fixed and returns the best odds for each of 32 generations, starting with the original odds at generation zero. Studio sends the source run's inputs and uses `quotas.mode: "fixed"` with the source plan's counts. The strict `RunSpec` boundary rejects extra fields, including source IDs, results, and swaps. Search and generation share the same service concurrency limit.

| Field | Meaning |
| --- | --- |
| `generations` | 33 ordered records, each with the zero-based `generation` and its best `candidate`. Generation zero uses the supplied thresholds. |
| `selected` | The same generation record as the last entry, generation 32. |
| `proportional` | A candidate with thresholds proportional to the quotas, score `1`, and the pool size as the theoretical draw estimate. |

Each candidate has `score` (pool size divided by the unrounded largest quota-to-probability ratio), `estimatedDraws` (its ceiling as an unsigned 64-bit decimal string), `limitingBucket` (the lowest bucket index attaining that ratio), and `thresholds` (nine cumulative probabilities). The search computes scores before accumulating the thresholds, so recovering probabilities from the returned thresholds can introduce binary64 rounding differences. The best score is nondecreasing through the history.

To measure the actual fill, submit a separate run with that generation's thresholds and the same seed, budget, pool size, targets and fixed quotas. For the approved Solar Ridge study, use the saved generation 32 thresholds for exact replay. The estimated fill can differ from the actual fill, and a variant can still run short.

## Swaps

Send the original `RunSpec` in `spec` and the complete ordered list of edits in `swaps`. Each entry has two unsigned 32-bit integers, `retainedSeed` and `replacementSeed`. For example, the first 150× seed in the initial study can be exchanged using `{"retainedSeed":50430,"replacementSeed":256902}`.

Rust regenerates the pool and applies each edit to the selection left by the preceding edits. The retained seed must still be selected. Its replacement must be a discarded candidate in the same payout bucket. It takes the same position in the shuffled pool, preserving quotas, payouts and checks. A failed request returns no partial selection.

The response contains the updated `shuffledSeeds` and a lowercase hexadecimal `fingerprint`. The [core encoding](../../../../libs/emotiona/core/src/swaps.rs) hashes the typed generation inputs and ordered edits with SHA-256, independent of JSON field order, whitespace and session identity. To undo, omit the last pair and resubmit. An empty list gives the original order and fingerprint.

## Compare

Send each completed run under `active` or `baseline` with its original `spec`, its own `gameId`, and the complete ordered `swaps` list. Each comparison swap is a two-element array `[retainedSeed, replacementSeed]` of unsigned 32-bit seed IDs. For example, `[[50430,256902]]` records one edit, and `[]` represents an unedited run. The compact encoding allows two histories of 1,000 edits each within the 64 KiB request limit. Both game IDs must be lowercase UUIDv4 strings and match exactly before the service evaluates either run. Generate and search share their computation limit with comparison.

| Field | Meaning |
| --- | --- |
| `active`, `baseline` | Supply summary for each run. `estimatedDraws` is the decimal-string estimate. `lastFillAt` is the observed one-based fill draw or `null`. `shortage` is the number of missing retained seeds. `candidateSupply` subtracts each run's own quotas from its candidate bucket counts. Positive values indicate spare supply and negative values indicate deficits. |
| `candidates`, `retained` | Signed active-minus-baseline changes in per-bucket `counts`, total `count`, `twicePayout`, `rtpPp`, `hitPp`, and `sigma`. Rate differences are in percentage points and volatility differences are in stake units. Each rate or statistic change is `null` when either corresponding metric is `null`. |
| `sharedSeedCount`, `sharedSeedPercent` | The number of retained IDs present in both final selections after applying each run's edits, and the percentage they represent out of the active run's retained count. The percentage is `null` when the active retained count is zero. |

Use the original run responses for each run's absolute metrics. Edits preserve bucket counts and payouts. Error paths for comparison inputs are prefixed by `/active` or `/baseline` where applicable. A malformed swap pair reports its index, such as `/baseline/swaps/0`. An invalid retained or replacement seed adds `/0` or `/1` to the pair's path.

## Export and replay

Export takes `gameId`, `title`, the original `spec` and ordered `swaps`. Use a lowercase UUID v4 for `gameId` and a nonblank title of at most 512 UTF-16 code units. Bundles and Studio edits support up to 1,000 swaps so even the longest allowed title and maximum seed IDs fit in an export request. Game ID and title are outside the math fingerprint. Session run IDs never appear in files.

A bundle adds numeric `schemaVersion` and `engineVersion` (both exactly 1), `kind` (`"pool"` if all five checks pass, otherwise `"diagnostic"`), `fingerprint`, the ordered `shuffledSeeds` with edits applied, and `checks`. The service computes them from the original inputs and validates edits in order. Store the compact response as UTF-8 JSON.

Replay takes the file directly as the request body. It checks structure and array limits, requires supported versions, regenerates the original trace, revalidates every swap and compares the fingerprint, kind, checks and edited seed order. The response contains `gameId`, `title`, `spec`, `swaps`, `fingerprint` and the regenerated original `run`. Apply the verified swaps in order to derive the edited sampling order from the original seed list. The original trace serves pre-swap playback. Studio appends runs only to their matching game ID and opens other files read-only.

## Errors

Read `error.code` for branching and use `error.message` for human-readable recovery guidance. The message text may vary. `error.path` is a JSON Pointer to the affected request field, an empty string for the whole body, or `null` when a field location is unavailable. `unsupplied_quota` also carries `error.bucket`, the first affected bucket index in payout order. If a request has several problems, the client can fix the one reported and resubmit.

| HTTP | Code | Condition and recovery |
| --- | --- | --- |
| 400 | `malformed_json` | Invalid UTF-8 or JSON syntax, or a duplicate property name. Send one valid JSON value with unique properties. |
| 401 | `unauthenticated` | No valid session. Sign in at `POST /api/auth/login` and send the session cookie. |
| 403 | `forbidden_origin` | A POST without a single same-origin `Origin` header, or with a cross-site `Sec-Fetch-Site`. Send the request from Studio's own origin, or set `Origin` to match `Host`. |
| 404 | `unsupported_api_version` | A known operation used an unsupported version. Use the corresponding `/api/v1/` route. |
| 413 | `request_too_large` | A replay file exceeds 8 MiB, or another request exceeds 64 KiB. Open a smaller file or send the permitted run inputs for the route. |
| 415 | `unsupported_media_type` | Missing or unsupported request media type. Send `application/json`. |
| 422 | `invalid_run_spec` | Wrong shape, unknown fields, or a value outside the schema, except for the field cases below. Correct the reported field. |
| 422 | `invalid_swap` | The pair at `/swaps/{index}` cannot be applied. Choose a retained seed and a discarded seed from the same bucket in the current selection. |
| 422 | `mismatched_game_ids` | The comparison's two game IDs differ. Choose a baseline run from the same game as the active run. |
| 422 | `unsupported_bundle_version` | The file uses a different schema or engine version. Open a compatible Emotiona file. |
| 422 | `bundle_mismatch` | The fingerprint, kind, checks or seed order differs from regeneration. Open the original export. |
| 422 | `empty_pool` | `poolSize` is zero. Request at least one retained seed. |
| 422 | `invalid_thresholds` | A nine-number threshold array has an entry outside [0, 1], decreases, or ends below 1. Correct the cumulative probabilities. A wrong length or nonnumeric element is an invalid run spec. |
| 422 | `seed_range_overflow` | The final draw seed would exceed 4,294,967,295. Lower the starting seed or budget. |
| 422 | `invalid_quota_total` | Structurally valid fixed counts do not sum to the pool size. Edit the counts or use fitted quotas. |
| 422 | `infeasible_targets` | The core cannot fit the requested RTP and hit targets for the pool size. Revise the targets or pool size. |
| 422 | `unsupplied_quota` | A bucket with positive quota has zero probability. Give it positive probability or remove the quota. |
| 422 | `estimate_overflow` | The estimate exceeds the core's unsigned 64-bit capacity. Increase probability for the limiting bucket or reduce its quota. |
| 422 | `budget_below_pool` | Search requires a budget of at least the pool size. Increase the draw budget or reduce the pool size. The path is `/budget`. |
| 500 | `response_too_large` | Serialized output would exceed 8 MiB. Retry with a smaller budget or pool size. |
| 500 | `internal_error` | The service could not complete the request. Retry or report the failure if it persists. |
| 503 | `service_busy` | Every run slot is in use. Wait for the `Retry-After` seconds and resend the same request. |

## Consumer fixtures and verification

[HTTP examples](examples.json) are complete exchanges. Each request uses POST and defaults to `application/json`. Send the `body` value as JSON or send `rawBody` verbatim when provided. `contentType` overrides the default. Use the expected status, error code and machine-readable error fields for assertions. The two short traces include a complete pool with later discards and a shortage with a budget below the pool size.

[Study fixtures](study.json) pair each of the three study requests with selected response fields. Use the cumulative thresholds from the [reference vectors](../reference/runs.json). For the original generator, buckets 5, 6 and 7 have probabilities of 0.90%, 0.36% and 0.11%. The product table differs in those three rows. Rebuilding the thresholds from that table changes the results.

Slice 2 can run each exchange and study request through the real handler. For the study, compare only the fields in `expectedSummary`, taking `firstFiveShuffledSeeds` from `shuffledSeeds.slice(0, 5)`. The vectors contain no full playback history. Slice 15 can use the complete response bodies in `examples.json` for transport and decoding tests.

Run the validator from the repository root.

```sh
node docs/emotiona/solar-ridge/service/validate.mjs
```

The check uses npm to install pinned Ajv into a temporary directory, then removes that directory. It validates request and response shapes, checks representative transport and semantic errors, reconstructs retention from the draw indices, verifies fill positions and totals, checks exact numeric round trips, and compares study projections to the reference vectors. The real-handler tests in Slice 2 cover HTTP byte limits, maximum response size and latency, and exact agreement with the core and its retained seed order.
