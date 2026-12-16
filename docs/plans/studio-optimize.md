# Studio game optimization

**Status:** proposed

Part of the [Studio 1.x design](../studio-design/README.md). No work selected.

[Planning index](../plans.md) · [Integration and ownership](../studio-design/roadmap.md)

**Goal** Fit unlocked game parameters and explicitly adopt a candidate.

## Why

A payout plan can be reached by weighting while remaining difficult to discover. Designers need to see how changing the natural game affects that gap.

## Decisions

1. Make game fitting optional and keep pool weighting separate. (2026-12-15)
2. Share Basic presets and Advanced priorities. Require explicit application and grouped undo. (2026-12-15)

## Slices

### Slice 1: Bounded candidate search

- **Status:** merged in #190
- **Depends on:** studio-targets/3, studio-generation/2
- **Merge:** on green

Added an opt-in [Lines optimizer job](../../crates/emotiona-api/OPTIMIZATION.md) that compares immutable candidate snapshots for unlocked awards and reel counts.

Rules:

- Bind candidate fitting to the active mathematical source. Rank only admissible snapshots measured using the same natural-odds method and, for sampled searches, the same recorded draws.
- Preserve strip lengths, position and count locks, award increments, ties and order. Store each candidate as a delta with its own math hash against the frozen input. The initial driver accepts cyclic Lines.
- Record convergence and rejection reasons with the budget. A wall-clock stop retains completed evidence, and cancellation fences result publication.

### Slice 2: Comparison and adoption

- **Status:** merged in #193
- **Depends on:** Slice 1, studio-targets/2
- **Merge:** on green

The opt-in [Optimize editor](../../apps/studio/src/studio-preview/fit-view.tsx) runs bounded cyclic Lines comparisons from the stage, a paytable row or the reel-stop Inspector. It displays current, planned and proposed odds, sample limits, convergence, and the selected candidate's award and reel changes. Applying the fit creates one undoable draft revision.

Rules:

- Reconstruct each candidate from the frozen source and verify its canonical math hash before enabling Apply. Recheck live source and target identities immediately before editing.
- Preserve targets, locks and all prior strip positions in history. Keep candidates with equal return independently selectable by snapshot identity.
- Retain measured evidence from a time-limited result and show a missing baseline explicitly. A cancelled or stale comparison cannot update the draft.

### Slice 3: Priority controls

- **Status:** merged in #199
- **Depends on:** Slice 2
- **Merge:** on green

The Optimize editor ranks measured candidates with four Basic presets and
Advanced weights. The selected candidate shows each normalized loss, its
weight, and the weighted mean.

Rules:

- Filter by frozen scope and hard constraints before ranking. Priority changes
  reorder the existing eligible evidence locally. The preview follows the
  leader until the designer selects a candidate. Apply verifies the selected
  candidate against the live draft and records a separate, undoable edit.
- Freeze the scales at search start. Divide absolute RTP and hit-rate gaps by
  5 percentage points without clipping, and divide changed parameters by
  eligible parameters. Diversity loss is the fraction missing from a goal of
  16 distinct round payouts, including zero.
- Compare exact weighted means and resolve ties by snapshot hash. Keep custom
  weights across modes and preset changes. Give at least one available goal
  a nonzero weight to rank or apply a candidate.

### Slice 4: Arrangement and distribution fitting

- **Status:** in progress
- **Depends on:** Slice 3, studio-game/7, studio-features/3
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Search reaches permitted adjacency and feature parameters (Decisions 1, 2).

**Changes for members** Fit a selected reel or distribution without unlocking the rest of the game.

Add bounded strip length, order, clustering and explicitly eligible distribution knobs. Reuse the configuration validator. Separate suggestions that would require enabling a rule from admissible candidates. Label sampled estimates.

**Verify** Fix one very short reel, lock selected stops and constrain a stack. Prove no candidate escapes its scope and an unsupported award gets advice only.
