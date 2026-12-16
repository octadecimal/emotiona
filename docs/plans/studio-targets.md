# Studio payout targets

**Status:** proposed

Part of the [Studio 1.x design](../studio-design/README.md). No work selected.

[Planning index](../plans.md) · [Integration and ownership](../studio-design/roadmap.md)

**Goal** Edit a payout mix from broad ranges down to exact returns while conserving probability.

## Why

A count of retained seeds alone cannot express a rare award. A designer also needs to see when requested probabilities and available pays conflict.

## Decisions

1. Keep the planned mix first-class, with broad ranges and exact payout drill-down. (2026-12-15)
2. Apply valid edits immediately with one undo for the whole rebalance. (2026-12-15)
3. Separate probabilities, contributions and diversity from natural reachability. (2026-12-15)
4. Include both broad ranges and individual exact payouts in the first playable milestone. (2026-12-15)

## Slices

### Slice 1: Allocation ledger

- **Status:** merged in #170
- **Depends on:** studio-foundation/2
- **Merge:** on green

Added an [exact Lines allocation ledger](../../apps/studio/src/targets/lines-allocation.ts) for zero, positive payout ranges and exact payouts. The six published ranges reproduce 96% RTP exactly.

Rules:

- Use v1 Lines millionth-of-wager payout keys. Positive ranges include their lower endpoint and exclude the upper endpoint except at the cap. Each exact payout is assigned to its own leaf within its range.
- Reserve locked conditional shares before distributing the remainder in proportion to prior flexible shares. Multiply conditional shares along the path and carry probability with no eligible basis as unresolved.
- Compute contributions from known conditional means. Zero-mass leaves have no conditional mean and contribute zero.
- Keep distinct-seed, grid, pattern and experience minima independent of probability. Development may disclose and relax distinct-seed shortfalls. Grid, pattern and experience shortfalls remain blocking.

### Slice 2: Live mix editor

- **Status:** merged in #179
- **Depends on:** Slice 1, studio-shell/1
- **Merge:** on green

Added the [live Lines mix editor](../../apps/studio/src/targets/live-mix-view.tsx). Quick start and game-first configuration share one validated Lines draft with payout ranges, exact returns, and probability, hit and RTP metrics.

Rules:

- Rebalance with the exact ledger. A locked range keeps its round chance while an editable exact return can move within it. Reserve locked conditional shares first and redistribute the remaining chance proportionally among flexible siblings. The Orchard starter keeps 35% hits and 96% planned RTP through edits. A range at zero chance can be restored in RTP points when its conditional mean is known.
- Apply each valid change immediately. One undo restores a complete gesture, and a canceled slider drag rolls back only that gesture. On touch screens the slider allows vertical page scrolling. Keep invalid input and the last valid allocation when an editor is withdrawn. Explicit discard removes only unapplied input and preserves the validated draft and its history.
- Show changed seed minima in amber and list their before and after counts alongside changes to range chance. Seed minima stay independent of probability. Reachability and seed coverage require their own evidence.

### Slice 3: Feasibility and handoff

- **Status:** in progress
- **Depends on:** Slice 1, studio-game/1
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Generation receives an exact allocation or actionable blockers (Decisions 1, 3).

**Integration** Surface diagnostics through the preview when Slice 2 is available. Test the service independently.

Use enumerated support where tractable, discrete bounds and explicit uncertainty elsewhere. Require explicit exact shares or a recorded feasible allocation of range mass over eligible keys before freezing a plan. Distinguish impossible, unsearched and exhausted. Report unsatisfied constraints without changing them. Bind support to snapshot identity.

**Verify** Reject 30% hits with a 5× minimum and 96% RTP. Accept a rare unobserved key for discovery while keeping export blocked. Invalidate evidence after a pay change.

### Slice 4: Feature and pattern partitions

- **Status:** in progress
- **Depends on:** Slice 3, studio-features/2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Complete-round targets can constrain award composition (Decisions 1, 3).

**Changes for members** Inspect feature shares and pattern constraints within a payout.

Refine leaves by mutually exclusive compositions and patterns. Treat overlapping tags as filters. Allow drill-down to individual seeds within a pattern. Surface a conditional mean only for positive mass. Reconcile visits, extensions, tail odds, dispersion profiles and contribution constraints jointly. Count each award once and report infeasible intersections.

**Verify** At one entry per 150 rounds with a 37.5× mean, attribute 25 points. Test one retrigger, overlapping tags and a round with base and bonus wins.
