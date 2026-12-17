# Large-scale Lines generation

**Status:** active

Extends [Studio generation and pool fitting](studio-generation.md) and [Studio export and verification](studio-export.md) to support deep seed discovery without overwhelming retention, storage, or live polling. Accepted by the owner on 2026-12-16, with all three slices picked for a build that merges on green.

[Planning index](../plans.md)

**Goal** Search up to 500,000 seeds and retain up to 10,000 outcomes per Lines generation run with deterministic per-bucket retention, fast durable execution, slim live polling, and full export verification.

## Why

Studio 1.x currently caps `lines-generation-v1` at 4,096 searched seeds and 2,048 retained seeds across the UI, API, and SQLite schema, and retains every matching seed globally (including 0× losses) until `max_retained` aborts the job. Rare payouts and diversity minima routinely need 100,000 to 500,000 searched seeds to discover, while weighted pools only need on the order of 10,000 retained outcomes to feel organic.

Release benchmarks of `emotiona-contract` on single-threaded execution show the round evaluator is not the bottleneck:

- Classic 5-line base game (`evaluatorVersion: 1`): 100k seeds in 0.22s, 500k in 1.11s (~449k seeds/s).
- 20-line wild win-rules game (`evaluatorVersion: 4`): 100k seeds in 1.22s, 500k in 6.11s (~82k seeds/s).
- 20-line Free Spins game with retriggers (`evaluatorVersion: 5`): 100k seeds in 2.18s, 500k in 10.83s (~46k seeds/s).

The real bottlenecks are uncapped retention of common payouts, 64-seed batching with a 128-batch/min owner throttle, a 2 MiB per-owner SQLite storage quota, full-outcome payloads on 750ms `/progress` polls, and hardcoded `4096` client validators.

## Decisions

1. Raise `lines-generation-v1` ceilings to `500,000` searched seeds and `10,000` retained outcomes. Offer Studio presets Preview (`512` searched / `512` retained), Standard (`10,000` / `2,048`), Thorough (`100,000` / `10,000`), and Custom up to `500,000` / `10,000`. (2026-12-16)
2. Introduce deterministic per-bucket retention caps derived from the frozen allocation and `max_retained`. Guarantee each positive payout bucket its mandatory diversity minima, allocate remaining capacity sublinearly across buckets (e.g. square-root probability weighting) so common payouts such as 0× do not starve rare tiers, discard additional hits to saturated buckets without aborting the run, and stop early once every bucket is saturated and all exact, remainder, and whole-range minima are met. Preserve legacy uncapped global-limit semantics when deserializing historical v1 inputs and v2–v7 archives that omit the new policy. (2026-12-16)
3. Retain full deterministic `0..searched` omission verification in `emotiona-export` (validated by the 1.1s–10.8s 500k benchmark), while skipping `describe()` and SHA-256 fingerprinting for hits discarded by saturated buckets. (2026-12-16)
4. Decouple `lines-generation-v1` batch size (`4,096` seeds/batch) and lease duration (`30s`) from `seed-stub-v1` and `lines-optimizer-v1` (`64`), rebuild the SQLite `generation_jobs` constraint to allow `seed_count` up to `500,000` and early-saturated completion, raise retention quotas (`OWNER_BYTES = 64 MiB`, `TOTAL_BYTES = 512 MiB`) so 10k-outcome results and uncompressed USTAR exports fit comfortably, and serve slim summary reports on `GET /progress` while preserving full outcomes on immutable `/result`. (2026-12-16)

## Slices

### Slice 1: Per-bucket retention and 500k discovery contract

- **Status:** merged in #229
- **Depends on:** studio-generation/6, studio-export/4
- **Merge:** on green

Merge condition (user, 2026-12-16): "All slices approved for merge on-green after adversarial review".

Added [deterministic per-bucket retention](../../crates/emotiona-contract/src/generation/retention.rs) and decoupled the `lines-generation-v1` ceilings (`MAX_SEED_BUDGET = 500,000`, `MAX_RETAINED_SEEDS = 10,000`) from the feasibility probe limit (`MAX_SEARCH_SEEDS = 10,000`). Updated `emotiona-export` with archive version 8 for per-bucket runs so saturated early-stop ranges verify cleanly while historical v2–v7 archives remain byte-identical.

Rules:

- Bind `RetentionPolicy` into `Settings` and `run_hash`. Historical v1 inputs and v2–v7 archives that omit `retentionPolicy` decode as `GlobalLimit`, omit the field on re-serialization, and keep legacy uncapped global-limit semantics.
- Derive per-bucket retention caps deterministically from the frozen allocation and `max_retained` using exact integer arithmetic: reject per-bucket runs with `Error::RetentionLimit` whenever `max_retained` cannot fund every positive bucket's mandatory exact, remainder and whole-range floor; allocate surplus sublinearly by square-root probability using house-monotone Sainte-Laguë apportionment so common payouts cannot starve rare tiers and increasing `max_retained` never reduces any bucket cap.
- Require per-bucket discovery scans and checkpoints to form a single contiguous prefix starting at ordinal 0 (`Error::InvalidRange` on non-zero starts or gaps). Per-bucket retention caps are hard: each bucket keeps exactly its earliest `cap` matches; unmet diversity minima are reported as shortfalls; per-bucket runs stop once every positive bucket reaches its cap. Skip `describe()` and SHA-256 fingerprinting for hits to full buckets without aborting, expose per-bucket `retentionCap` and `saturated` state on `Bucket` and `is_saturated()` on `Pool`/`Discovery`/`Generation`, and rescan previously scanned ranges on `extend()` when `max_retained` changes caps.
- Reserve archive version 8 for per-bucket runs, composing with optional supplements, maximum-return policies, pattern pins, diversity fits and v7 feature event capabilities. Keep v2–v7 archive labels, bytes and full-budget verification unchanged; accept saturated early-stop prefixes only under v8 once every positive bucket reaches its cap while replaying the full `0..searched` prefix deterministically.

### Slice 2: Durable queue scaling, SQLite migration, and slim progress

- **Status:** merged in #232
- **Depends on:** Slice 1
- **Merge:** on green

Merge condition (user, 2026-12-16): "All slices approved for merge on-green after adversarial review".

Scaled the durable generation queue, SQLite store, background worker, progress endpoint, and export staging in [`crates/emotiona-api/src/jobs`](../../crates/emotiona-api/src/jobs/generation.rs) to execute 500,000-seed / 10,000-retained per-bucket runs cleanly while keeping legacy `GlobalLimit` runs compatible with Studio until Slice 3 lands.

Rules:

- `lines-generation-v1` behavior is keyed on retention policy: `PerBucket` jobs get the 500k/10k limits, 4,096-seed batches and slim `/progress`; `GlobalLimit` jobs keep `main`'s legacy 4,096-seed limit (`0 < max_retained <= seed_budget`), 64-seed batches and full `/progress` outcomes.
- Rebuild `generation_jobs` in [`retention.rs`](../../crates/emotiona-api/src/jobs/retention.rs) with `PRAGMA foreign_keys = OFF` outside the migration transaction (verified by `PRAGMA foreign_key_check` before commit and unconditionally restoring `PRAGMA foreign_keys = ON`) to lift `CHECK (seed_count BETWEEN 1 AND 500000)` and allow `state = 'succeeded'` on early-saturated `lines-generation-v1` runs (`cursor > 0`), while keeping `cursor = seed_count` for `seed-stub-v1` and `lines-optimizer-v1` and preserving existing rows, indexes, views, triggers, and foreign keys idempotently across restarts.
- Decouple `GENERATION_BATCH = 4096` (for `PerBucket` `lines-generation-v1`) from `BATCH = 64` (kept for `seed-stub-v1`, `lines-optimizer-v1`, and legacy `GlobalLimit`), raise `LEASE_SECONDS` to `30` and `WARM_CHECKPOINTS` to `8`, recalibrate work rate budgets (`OWNER_BATCHES_PER_MINUTE = 256`, `TOTAL_BATCHES_PER_MINUTE = 1024`), and raise storage quotas (`OWNER_BYTES = 64 MiB`, `TOTAL_BYTES = 512 MiB`).
- Keep HTTP follow requests bounded to at most one `GENERATION_BATCH`: per-bucket rescans for `reclassify` and cap-changing `extend` (and cold checkpoints beyond one batch) queue from ordinal 0 and run in `GENERATION_BATCH` units through the durable worker under normal per-owner work-rate budgets; `GlobalLimit` keeps its in-request behavior.
- End saturated per-bucket runs with unmet diversity minima as `failed` / `retained_outcomes` (keeping `seed_budget` only for runs that exhausted their seed budget without saturating), and admit both `seed_budget` and `retained_outcomes` terminal runs for Development v8 export staging.
- Serve slim summary reports on `GET /api/generation/jobs/{id}/progress` for `PerBucket` runs (same `Report` envelope without `weightPins` or `diversityFits`, `pool` with `saturated`, `shortfalls`, `maximumReturn`, and `buckets` with `payout`, `probability`, `conditionalShare`, `missingStatus`, `diversity`, `retentionCap`, and `saturated`, omitting `outcomes`, `patternSharePerSeed`, and `seedShares`) while preserving full outcomes and weight maps on immutable `/result` and verifying full replay in export staging for both full-budget and early-saturated v8 archives (`0 < cursor <= seed_count`).

### Slice 3: Studio 500k/10k budgets, validators, and bucket saturation UI

- **Status:** in progress
- **Depends on:** Slice 2
- **Merge:** on green

Picked for a build by the user on 2026-12-16.

**Outcome** Designers can configure, monitor, extend, inspect, analyze, and export Lines generation runs up to 500,000 searched seeds and 10,000 retained outcomes across desktop and mobile Studio (Decisions 1, 2, 4).

**Changes for members** Search budget presets and custom inputs allow up to 500,000 seeds and 10,000 retained outcomes, live discovery clearly shows when common buckets saturate while the search continues for rare payouts, and downstream Weight Inspector, Analysis, and Export flows accept the larger ordinals and pools.

- Update presets, form bounds, and extension defaults in `apps/studio/src/generation/generate.tsx` to `500,000` searched / `10,000` retained and submit the per-bucket retention policy.
- Lift hardcoded `4096` / `4095` / `2048` / `10_000` validation ceilings across Generation (`client.ts`, `report.ts`, `weights.ts`, `diversity.ts`), Analysis (`evidence.ts`, `comparison.ts`), and Export (`export/client.ts`), and decode slim `/progress` summaries without requiring `bucket.outcomes`.
- Display per-bucket retention cap and saturation state in `apps/studio/src/generation/discovery.tsx` so it is clear why retained count plateaus while searched seeds continue climbing.

**Verify** Run Studio unit tests and Playwright E2E specs on desktop and narrow phone widths covering >4,096-seed submission, live progress with bucket saturation, search extension, weight inspection, analysis comparison, and export readiness.
