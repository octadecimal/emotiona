# Studio generation and pool fitting

**Status:** proposed

Part of the [Studio 1.x design](../studio-design/README.md). No work selected.

[Planning index](../plans.md) · [Integration and ownership](../studio-design/roadmap.md)

**Goal** Discover valid seeds, weight exact payouts and resume unfinished searches.

## Why

A budget can expire with the target mass covered but the required variety missing. A useful run preserves evidence for both conditions.

## Decisions

1. Generate replayable outcomes from immutable games and separate discovery from weighting. (2026-12-15)
2. Keep animated progress, recorded playback and live job controls distinct. Defer sound preferences. (2026-12-15)
3. Keep pattern weighting inside the exact payout inspector. (2026-12-15)

## Slices

### Slice 1: Bounded discovery and exact weights

- **Status:** in progress
- **Depends on:** studio-targets/3
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** The engine builds a deterministic weighted pool (Decision 1).

Freeze snapshot, plan, stream version, budget and search order. Scan disjoint seed ranges. Replay before retaining, deduplicate seeds and classify complete rounds. Allocate each key evenly by default through exact conditional shares. Keep missing mass unassigned. Use unbiased independent integer sampling. Reject resource overflow without approximation.

**Verify** Compare all outcomes of the tiny fixture against a reference table. Verify 1% times 2% gives 0.02%, a missing key blocks completion and ten seeds can share one ten-millionth without expanding the pool.

### Slice 2: Durable jobs

- **Status:** in progress
- **Depends on:** studio-foundation/2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** A server worker survives disconnects and safely resumes work (Decisions 1, 2).

Use emotiona-api ownership checks, bounded queues, a persisted job state machine, monotone progress cursor, lease fencing and atomic checkpoints of stream position and retained IDs. Persist canonical job input bytes, including the resolved snapshot and frozen settings, atomically with their digests and owner. Revalidate identity and authorization after restart. This also supports unsaved optimizer inputs. Keep named revisions separate. Register immutable artifacts in a shared retention ledger with size, owner, active leases and expiry. Test against a deterministic stub. Limit bytes, CPU and concurrent work by owner and installation. Fail explicitly when capacity is reached.

**Verify** Disconnect two clients, kill and restart a worker across a checkpoint, reject stale writers and cross-account controls, then compare with uninterrupted output.

### Slice 3: Run service and recovery

- **Status:** in progress
- **Depends on:** Slice 1, Slice 2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Studio can generate and extend a real run (Decisions 1, 2).

Bind the search to durable jobs. Validate immutable references before enqueue. Reserve per-owner and global disk capacity for checkpoints, results and traces. Refuse growth past quota, preserve the last valid checkpoint and reclaim only expired, unleased artifacts. Expose pause, cancel with evidence, resume, retry missing buckets and budget extension. Index compatible outcomes by evaluator, stream and math identity. Reclassify against new targets without reusing incompatible traces.

**Verify** Fill the owner quota and verify recovery after expiry. Force exhaustion one seed short. Extend and verify no duplicates or lost progress. Changing the paytable must prevent stale reuse. Reconnecting returns only authorized results.

### Slice 4: Live generation

- **Status:** in progress
- **Depends on:** Slice 3, studio-targets/2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Live generation](mockups/studio-generation/4.html)

**Outcome** The direct path from Targets runs without a fitted candidate (Decisions 1, 2).

**Changes for members** Watch a pool fill, revisit discovery and extend a short search.

Offer preview, standard, thorough and custom budgets with explicit limits on time, seeds, memory and convergence. Show budget controls, filling buckets, rates, provisional return, variety and missing counts. Stream deltas with reconnect recovery and bounded rendering. Give recorded history its own clock, pause, seek, speed and reduced-motion mode. Surface saved results separately from the live job.

**Verify** Run a short search from an unchanged game, seek backwards as work continues, then pause the actual job. Assert no stale update can replace a newer run on phone or desktop.

### Slice 5: Conditional weight inspector

- **Status:** in progress
- **Depends on:** Slice 4
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Conditional weight inspector](mockups/studio-generation/5.html)

**Outcome** Pattern refinements preserve each exact payout probability (Decisions 1, 3).

**Changes for members** Fine-tune patterns inside a payout and return to the same list position.

Replace the bucket list with the selected key’s breakdown. Preserve locked mass, show chance and contribution, support reset to automatic and save changes as a new result requiring verification. Track seed, grid, pattern and experience counts separately.

**Verify** For 197 of 200 seeds at 900× preserve 0.01% probability while marking diversity short. Reject empty positive groups and overweight pins. Restore the selection on Back.

### Slice 6: Diversity fitting

- **Status:** in progress
- **Depends on:** Slice 5, studio-targets/4
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** The fitter can preserve natural characteristics within each payout (Decisions 1, 3).

**Changes for members** Compare pool composition with the natural baseline and inspect residuals.

Use unbiased reference statistics for symbol, stack, multiline, losing-grid and feature frequencies. Optimize within locked allocations, disclose tradeoffs and distinguish hard conditions from preferences. Never condition draws on prior play.

**Verify** Compare equally paying pools with distinct grids and repeated experiences. Reject competing mandatory minima. Recompute exact mass after each change.
