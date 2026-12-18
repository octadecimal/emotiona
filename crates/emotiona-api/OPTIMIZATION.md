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

## Explicit arrangement and distribution scopes

The award and count search accepts classic cyclic Lines. Supply a single
`variants` scope instead of award or count axes for the following searches.
The source and all unrelated settings are frozen in either case.

- `kind: "strip"` selects one classic cyclic reel by zero-based `reel`.
  Supply inclusive `min` and `max` lengths and up to 63 `patches`. Each patch
  supplies the resulting `length` and changed `stops` as `[index, symbolId]`
  pairs. Extensions must fill every new stop. Stop and count locks and the
  supplied cyclic separation, stack and visible limits apply to every patch.
  Reordering preserves counts. Resizing changes only the strip's tail.
- `kind: "weights"` selects one `symbolId` with an inclusive `min` and `max`
  weight and an ordered list of trial `values`. Use `feature: false` for
  classic independent base cells or `feature: true` for an existing Free Spins
  cell-weight distribution. The supplied original `weights` must normalize
  to the frozen source. Studio only offers feature weights when the draft
  has an explicit override and applies the symbol's weight policy.

Variant trials use the same bank of paid-round seeds, and measurements
include any feature play and all credited awards. They report sampled
estimates even for short reels. A trial that cannot complete the sample or
observe a required payout is ineligible. Missing sample evidence leaves the
actual support unresolved.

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

Trials start at the baseline. The classic search traverses the parameter grid
breadth-first and each axis alternates below and above the starting value.
Variant trials follow the submitted order. Their iteration identifies the
patch or weight value in the frozen input.
The report ranks admissible candidates by absolute RTP gap, then absolute hit
gap for the goals supplied, then by snapshot hash. Every candidate is an
immutable delta against the stored input, with its own math hash. To reconstruct
one, use the stored canonical snapshot and settings with
`emotiona_contract::optimization::Search::snapshot_at(iteration)` and compare its
hash to the reported candidate hash. The result distinguishes exhausting this
discrete space from stopping on an iteration or wall-clock budget.

## Genetic optimization (`lines-optimizer-v2`)

Select `"driver": "lines-optimizer-v2"` on `POST /api/generation/jobs` to run the
deterministic multi-gene Genetic Algorithm with independent holdout verification
(`emotiona_contract::optimization::GeneticSearch`).

- **Composable gene layers:** Supports `awards` (line paytable), `counts`
  (cyclic base reel counts), `baseWeights` (independent base cell weights),
  `featureWeights` (Free Spins independent cell weights), `stripArrangements`
  (cyclic strip arrangement/length mutations, mutually exclusive with `counts` on
  the same reel), `ruleAwards` (non-line Win Rules / Ways / Clusters / Topology
  `rule.awards`, with optional `ruleAwardTies` and `ruleAwardOrder`),
  `gridRefillWeights` (Grid Effects `refill` weights in `1..=10,000`; strictly
  omitted on `Evaluator 8` modes with `repeat: "none"` and no `mystery`/`refill`
  action), `gridCollectWeights` (opt-in Grid Effects `Collect` coin weights in
  `1..=10,000`), and `freeSpinsRules` (opt-in integer bounds for `initialSpins`
  `1..=4,096` on `v5` or `1..=16,384` on `v8`, `retriggerSpins` `1..=4,096` on
  `v5` or `1..=16,384` on `v8`, `initialMultiplier` `>= 1`, and
  `multiplierIncrement` `>= 0`, validated against `free_spins::Config::validate` /
  `composed::normalize_features` and `WinRules::normalize_with_multiplier` /
  `normalize_for_v8`). `report.support` reports active availability flags
  including `ruleAwards`, `gridRefillWeights`, `gridCollectWeights`,
  `freeSpinsRules`, and per-mode `modes[modeId]` flags (`awards`, `reelCounts`,
  `weights`, `stripArrangement`, `gridRefillWeights`, `gridCoinWeights`,
  `freeSpinsRules`, `holdSpinRules`; omitted when false or empty).
- **Per-mode `Evaluator 8` feature genes (`modeGenes`):** On `Evaluator 8`
  (`emotiona-composed-math`) snapshots, settings accept an optional `modeGenes`
  map keyed by feature `modeId` (`awards` with `ties`/`awardOrder`, cyclic
  `counts` with `stopLocks`/`countLocks`, cyclic `stripArrangements`,
  independent `weights`, `gridRefillWeights` omitted when unused,
  `gridCoinWeights` covering both `Collect` and Hold & Spin `Lock` coin value
  weights, `freeSpinsRules`, and `holdSpinRules` covering `initialSpins`,
  `fullGridBonus`, `initialMultiplier`, and `multiplierIncrement` bounded within
  checked static overflow limits). Per-mode section genes require the section to
  be overridden (`inheritedFromBase[modeId].<section> == false`), so base
  mutations propagate only to inherited sections and never clobber explicit
  overrides, while canonical re-encoding elides any evolved override that
  matches base. Candidate genomes and edits persist per-mode changes under
  `genome.modes[modeId]` and `edits.modes[modeId]`.
- **Evaluator 8 (`emotiona-composed-math`) parity, training-only variance reduction & explicit inheritance:**
  `lines-optimizer-v2` evaluates `v8` snapshots through the zero-allocation
  `composed::fast_outcome` fast path (`MAX_STEPS_V8 = 16,384`) across all four
  `MaximumReturnPolicy` modes and `#308`'s `until-target` 3-stage confirmation
  funnel (rejecting `StepLimit` unclassified attempts as
  `incomplete-natural-evidence`), re-encoding candidate snapshots through the
  strict elide-when-equal-to-base canonicalizer so Rust `snapshot_for(&genome)`
  and Studio `resolveLinesMath` produce byte-identical `mathHash` values.
  During **GA training fitness ranking only**, `v8` composed feature games without
  `requiredPayouts` use a variance-reduced conditional-expectation estimator
  that runs a base-spin micro-batch under the real trigger timing (`initial` /
  `settled` / `accumulated`) to observe empirical trigger probabilities and real
  base trigger states (including carried coin grids and simultaneous sibling
  triggers), evaluates forced-entry feature micro-batches from those real states,
  and falls back cleanly to unbiased natural rounds whenever `StepLimit` or
  low-cap base+feature cap coupling applies under `HardStop`,
  `CappedContinuation`, or `PoolExclusion`. All `16k` screening, holdout, and
  `256k` deep confirmation evaluations run strictly on unbiased natural rounds
  (`composed::fast_outcome`) so reported holdout RTP, hit rate, and 95%
  confidence intervals remain 100% mathematically honest.
  Settings accept an optional `inheritedFromBase` map keyed by `modeId` with
  per-section flags (`source`, `awards`, `lines`, `winRules`, `gridEffects`) so
  base mutations propagate only to inherited feature sections and never clobber
  explicit overrides (even if an override starts equal to base); omitted flags
  fall back once to the initial snapshot's sparse canonical override presence.
  Checkpoints use `CHECKPOINT_VERSION = 3`; incompatible older checkpoints fail
  cleanly in the worker (`invalid_checkpoint`) and return HTTP `409`
  `incompatible_checkpoint` on `/progress` rather than HTTP `500`.
- **Storage limits & reservation:** `prepare_v2` bounds the combined input,
  checkpoint, and terminal report reservation to `7 MiB` (ephemeral) or `12 MiB`
  (durable), rejecting oversized job submissions up front with `storage_bytes`
  (and scaling archive capacity down from `128` to a minimum of `32` for very
  high-dimensional genomes). Any runtime checkpoint/result exceeding the
  reservation fails with `storage_limit`.
- **Maximum Return policies and unclassified attempts:** `lines-optimizer-v2`
  supports all four `MaximumReturnPolicy` modes while preserving full backward
  compatibility for `lines-optimizer-v1` (which remains Hard-Stop only):
  - `HardStop` (default when `maximumReturnPolicy` is omitted): stops immediately
    at `cap`; additive policy telemetry fields are omitted on clean runs.
  - `CappedContinuation`: plays every spin to completion, credits `min(raw, cap)`,
    and records `eligibleRounds`, `clipped`, `overLimit`, and `maxPayout`
    (uncapped raw maximum across all completed rounds).
  - `NaturalLimit`: scores exact uncapped `u128` totals (`totalUnits`), allows
    `constraints.minRtp`, `constraints.maxRtp`, and `constraints.requiredPayouts`
    above `cap` (up to `u64::MAX`), and records `eligibleRounds`, `overLimit`,
    and `maxPayout`.
  - `PoolExclusion`: scores RTP, hit rate, distinct payouts, loss, and holdout
    confidence intervals strictly over pool-eligible rounds (`eligibleRounds`),
    records `excluded`, `overLimit`, and `maxPayout` (raw maximum across all
    completed rounds, including excluded rounds), and rejects any trial with
    `eligibleRounds == 0` as `incomplete-natural-evidence`.
  - Unclassified attempts (`StepLimit` in Free Spins / Grid Effects, and
    `GridRepeatLimit` in Grid Effects) are counted in `unclassified` (with
    `eligibleRounds` emitted whenever `unclassified > 0` or a non-default policy
    is active); any trial (including holdout finalists) with `unclassified > 0`
    is rejected as `incomplete-natural-evidence` so unsafe configurations never
    rank or appear as `generations[].bestMetrics`, while baseline diagnostics
    retain exact `unclassified` / `excluded` counts.
  - Holdout verification & rejections: `report.rejections` accumulates both
    training-generation and holdout-stage rejections (so totals may exceed the
    sum of per-generation `rejections`). When holdout executes and no finalist
    verifies, `holdoutVerified` is `false`, `ranked` is empty (never falling
    back to unverified training candidates), `baselineMetrics` remains on the
    training bank, and `baselineHoldoutMetrics` carries the holdout-bank
    baseline diagnostics. `holdoutConfidence` is omitted whenever fewer than 2
    eligible holdout rounds are observed.
  - Additive serde-default fields on `Metrics` (`eligibleRounds`, `clipped`,
    `overLimit`, `excluded`, `unclassified`, `maxPayout`) and `GeneticReport`
    (`maximumReturnPolicy`, `baselineHoldoutMetrics`) are omitted when unused.
- **Configuration & steps:** Supply `config` (`preset`: `quick`, `standard`,
  `deep`, `until-target`, or `custom`; `generations` `1–64` for fixed budgets
  or `1–25,000` soft safety cap when `targetStop` is set, `populationSize` `4–64`,
  `trainingRounds` `32–4,096`, `holdoutRounds` `256–32,768`, `holdoutTopK`
  `1–16`) and `priority` (`rtp`, `hit`, `edits`, `diversity` weights matching
  Studio ranking). Small pure-classic cyclic drafts use exact enumeration and skip
  holdout (`holdoutSteps = 0`); sampled runs perform `1` final holdout step over
  Baseline + top `K` unique archive finalists. `seedCount = totalGenerations + 1 + holdoutSteps`,
  and worker claims advance up to `OPTIMIZER_V2_BATCH = 2` steps per lease (or
  up to `12` time-sliced steps for `until-target`).
- **Indefinite `until-target` mode (`targetStop`):** Set `config.targetStop`
  (`rtpTolerancePpm` in `100–50,000` ppm, default `2,000` ppm = `±0.20pp`;
  `hitTolerancePpm` in `500–50,000` ppm, default `5,000` ppm = `±0.50pp`,
  at least one present; optional `confirmRounds` in `32,000–512,000`, default
  `256,000`; soft `maxSeconds` up to `3,600`, default `900`). Exact drafts stop immediately
  with `stopReason: "target-reached"` once metrics satisfy the tolerance. Sampled
  drafts evolve with cyclical 24-generation annealing waves and 16-generation
  stagnation restarts, screen promising archive leaders on fresh `holdoutRounds`
  seeds (rotating training seeds on training overfits and bumping training rounds
  up to `4×` when close), and promote passing finalists to chunked `32,000`-round
  deep confirmation with per-chunk 95% CI futility pruning. Checkpoints compact
  `generations` (`<= 64`, retaining Gen 0, breakthroughs, and recent tail) and
  `eval_cache` (`<= 2,048`) to remain within storage reservations.
- **Graceful stop & client heartbeat:** `POST /api/generation/jobs/{id}/stop`
  (owner-authenticated `{ owner }`) flags an active `lines-optimizer-v2` job to
  finalize through holdout verification and succeed with `stopReason: "user-stopped"`
  rather than discarding progress like `/cancel`. Active `until-target` runs also
  track client `/progress` heartbeats and gracefully finalize after 60 seconds
  without a client poll; reaching the soft generation or `maxSeconds` safety cap
  finalizes through holdout with `stopReason: "safety-limit"` and `state: "succeeded"`.
- **Permit-free streaming `/progress?since=<gen>`:** `GET /api/generation/jobs/{id}/progress?since=<gen>`
  verifies owner authorization and input/checkpoint digests directly against
  `generation_jobs` without joining `generation_runs` and without consuming a
  `run_limit` worker permit. It returns phase (`queued`, `evolving`, `holdout`,
  `complete`, `time-limit`, `failed`, `cancelled`), `evalsPerSecond`, cumulative
  rejection counts, and `GenerationSnapshot` telemetry for all generations
  `>= since`.
- **Verification & reconstruction:** Every ranked candidate persists its compact
  full genome (`genome`) and `GeneticEdits` (`edits`), deduplicated by
  `snapshotHash` keeping fewest edits. Reconstruct and verify any candidate with
  `GeneticSearch::snapshot_for(&candidate.genome)` and compare its `math_hash()`
  against `candidate.snapshotHash` before applying.
