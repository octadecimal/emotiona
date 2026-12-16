# Studio analysis

**Status:** proposed

Part of the [Studio 1.x design](../studio-design/README.md). No work selected.

[Planning index](../plans.md) · [Integration and ownership](../studio-design/roadmap.md)

**Goal** Compare natural, planned and final outcomes through one grouped navigation.

## Why

Targeted discovery biases observations. Designers need the denominator, method and uncertainty behind each displayed number.

## Decisions

1. Keep Overview concise and use one grouped navigation for all nine views. (2026-12-15)
2. Distinguish exact, estimated and simulated results and keep sessions descriptive. (2026-12-15)

## Slices

### Slice 1: Overview and distribution

- **Status:** in progress
- **Depends on:** studio-generation/3, studio-shell/1
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Overview and distribution](mockups/studio-analysis/1.html)

**Outcome** A result has an exact weighted summary and a distribution explorer (Decisions 1, 2).

**Changes for members** Review a short summary and drill into exact returns and contributions.

Compute expectation, hit, profit, break-even, partial returns, tails, quantiles, variance and skew from weighted complete rounds. Use wager units for standard deviation. Mark undefined ratios, provisional mass, the configured cap, observed maximum, cap frequency and any provable uncapped maximum. Keep unknown limits explicit. Label natural enumeration or unbiased simulation and confidence separately. Show Results, Breakdowns and Experiments through one responsive list. Enable only connected views.

**Verify** Check an independent two-point distribution, all-zero case, 96% study and a deliberately biased search. Change width and selection without a duplicate dropdown or lost inspector.

### Slice 2: Sessions and convergence

- **Status:** in progress
- **Depends on:** Slice 1, studio-shell/2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Sessions and convergence](mockups/studio-analysis/2.html)

**Outcome** Recorded job history and independent play answer different questions (Decisions 1, 2).

**Changes for members** Explore Sessions and Convergence from the same grouped list.

Use fresh seeded samples from natural rules or the weighted pool. Display cumulative return, realized RTP, drawdown, streaks, features, percentiles and outliers. Give convergence charts their own sample sizes, estimator and uncertainty. Replay a selected session without resampling.

**Verify** Match a fixed draw sequence and its largest drawdown. Compare two sources, replay an outlier and verify no changes to pool weights or continuing jobs.

### Slice 3: Breakdown reconciliation

- **Status:** in progress
- **Depends on:** Slice 1, studio-generation/6
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Symbols and Lines, Features and Pool Diversity reconcile to the run (Decisions 1, 2).

**Changes for members** Trace contributions and repeated experiences back to individual rounds.

Allocate each credited award once, label overlapping diagnostic tags and distinguish entry probability from visits per round. Show the gap between seeds, grids, patterns and experiences. Link to the recorded event and preserve source filters.

**Verify** Check a shared wild, repeated grid, retrigger and truncated award. All exclusive contributions must sum to credited RTP.
