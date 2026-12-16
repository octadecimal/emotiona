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

- **Status:** in progress
- **Depends on:** studio-targets/3, studio-generation/2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** An immutable search yields comparable candidate snapshots (Decision 1).

Use the durable job lifecycle with deterministic evaluation order and recorded random streams. Start with discrete unlocked pays and symbol counts. Reject structural changes, broken bounds and hard constraints before ranking. Measure natural odds with the same method and comparable samples. Record budgets, convergence and unsatisfied constraints.

**Verify** Reproduce an ordered candidate set under fixed iterations. Compare a hand-enumerated optimum, all-locked no-op and cancelled search. A wall-clock stop preserves partial evidence.

### Slice 2: Comparison and adoption

- **Status:** in progress
- **Depends on:** Slice 1, studio-targets/2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Comparison and adoption](mockups/studio-optimize/2.html)

**Outcome** An explicit acceptance changes only the scoped draft (Decisions 1, 2).

**Changes for members** Preview proposed changes, apply one and undo the entire fit.

Show current, target and proposed natural metrics with uncertainty, convergence, parameter diffs and rebuilt strip warnings. Share the service with local paytable and reel actions. Check draft identity again at Apply. Preserve targets and prior strip bytes in history.

**Verify** Exercise Apply, Undo, stale response and two candidates with equal return. Confirm a cancelled candidate never changes the game.

### Slice 3: Priority controls

- **Status:** in progress
- **Depends on:** Slice 2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Priority controls](mockups/studio-optimize/3.html)

**Outcome** Presets and sliders rank the same eligible set (Decision 2).

**Changes for members** Switch between Basic and Advanced and see why the ranking changed.

Normalize absolute RTP and hit gaps by fixed positive scales stored at search start, edits by eligible count and diversity by a declared coverage goal. Show component losses and weighted mean. Resolve ties by stable candidate identity. Keep the custom vector when switching. Reject all-zero weights. Rerank without a fresh search.

**Verify** Check a hand-scored tie, zeroed goal and an infeasible high scorer. Move sliders without generating a job or mutating accepted results.

### Slice 4: Arrangement and distribution fitting

- **Status:** in progress
- **Depends on:** Slice 3, studio-game/7, studio-features/3
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Search reaches permitted adjacency and feature parameters (Decisions 1, 2).

**Changes for members** Fit a selected reel or distribution without unlocking the rest of the game.

Add bounded strip length, order, clustering and explicitly eligible distribution knobs. Reuse the configuration validator. Separate suggestions that would require enabling a rule from admissible candidates. Label sampled estimates.

**Verify** Fix one very short reel, lock selected stops and constrain a stack. Prove no candidate escapes its scope and an unsupported award gets advice only.
