# Bounded Lines optimization

Use the authenticated [durable jobs routes](src/jobs/mod.rs). POST a v1
submission to `/api/generation/jobs` and select `"driver": "lines-optimizer-v1"`.
Production runs this driver alongside `lines-generation-v1`. The loopback-only
`EMOTIONA_GENERATION_DRIVER=seed-stub-v1` option enables synthetic jobs for tests.
The submission still takes the job ID, owner, and a Lines authoring draft. The
optimizer freezes canonical math, the optional authoring target hash and all
search settings. It writes candidate evidence only. The caller retains the
authoring draft and its Targets allocation.

## Settings

- `iterations` is the budget for trial points, including the baseline (1–128).
  `maxSeconds` optionally limits elapsed time from enqueue (1–300 seconds).
- `cap` is the hard round cap. Use decimal strings in millionths of the total
  wager for it, `targetRtp` and award amounts. Give at least one of `targetRtp`
  or `targetHitPpm`. Hit rate uses integer parts per million (0–1,000,000).
- Supply `samples` (1–128) and `sampleSeed` (32 bytes). Small, fixed stop spaces
  are enumerated exactly. Larger spaces share one independent uniform stop
  sample, drawn in reel order from the recorded stream. Per-point path checks
  are bounded. Exact and sampled results report their method and round count.
- Optionally include `awards` entries with `symbolId`, match `count`, `min`,
  `max` and `increment`, and `counts` entries with zero-based `reel`,
  `symbolId`, `min` and `max`. At most 32 entries can be adjustable. Every
  other award and reel count stays fixed. Bounds must include the original value
  and an adjustable award starts on its increment grid.
- Declare `ties` as disjoint groups of existing award keys (`symbolId`,
  match `count`) with equal starting amounts. A tied group uses the common
  increment, and a tied fixed award fixes the group. `awardOrder` lists
  additional pairs of keys in ascending order, such as authoring tier order.
  Awards at consecutive match counts are checked for nondecreasing progression.
- Declare `stopLocks` as zero-based `{reel, stop}` pairs and `countLocks` as
  `{reel, symbolId, count}` entries. Strip lengths are fixed. On each adjustable
  reel, the last adjustable symbol in ID order balances the other counts. The
  rebuild replaces surplus symbols at the rightmost unlocked positions, assigns
  incoming symbols in ID order and preserves all other positions.
- `constraints` can specify `minRtp`, `maxRtp`, `minHitPpm`, `maxHitPpm` and
  `requiredPayouts`. Exact bounds require enumeration. A sampled run can
  witness a required payout, and a missing sample gives unobserved evidence.

The optimizer accepts the v1 cyclic Lines source. The request is invalid for
independent cell weights. Game 7 integration needs a joint source switch check
before extending eligibility.

## Evidence

GET `/api/generation/jobs/{id}/input` for the immutable input and
`/api/generation/jobs/{id}/result` for the report. For this driver the job
status's `seedCount` is the number of trial points in budget and `cursor` counts
completed trials. A time stop terminalizes the job with `failure: "time_limit"`
and retains the report for completed trials. Cancellation fences the active
lease and publishes no result.

The report includes baseline metrics, ranked candidates, the counts of rejected
trials by reason and every change to the leading candidate. Total payout is
reported as an exact integer string. Divide it by the round count and by
1,000,000 for mean return. Divide hits by rounds for hit rate.

Trials start at the baseline and traverse the grid breadth-first. Each axis
orders its values by alternating below and above the starting value.
The report ranks admissible candidates by absolute RTP gap, then absolute hit
gap for the goals supplied, then by snapshot hash. Every candidate is an
immutable delta against the stored input, with its own math hash. To reconstruct
one, use the stored canonical snapshot and settings with
`emotiona_contract::optimization::Search::snapshot_at(iteration)` and compare its
hash to the reported candidate hash. The result distinguishes exhausting this
discrete space from stopping on an iteration or wall-clock budget.
