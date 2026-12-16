# Studio features and round state

**Status:** proposed

Part of the [Studio 1.x design](../studio-design/README.md). No work selected.

[Planning index](../plans.md) · [Integration and ownership](../studio-design/roadmap.md)

**Goal** Build and test multi-step paid rounds with structured rules.

## Why

A feature can retrigger on its last spin. Evaluating a static winning grid misses the counter, multiplier and termination order.

## Decisions

1. Share one definition across Flow, Rules and Test. Defer visual programming to its own design. (2026-12-15)
2. Use replayable state and complete-round returns. Keep manual scenarios separate. (2026-12-15)

## Slices

### Slice 1: Modes and transition safety

- **Status:** proposed
- **Depends on:** studio-foundation/3

**Outcome** Typed modes execute within a bounded round (Decision 2).

Resolve shared defaults, local overrides, revert and detach. Restrict expressions to validated typed operations. Order triggers by declared priority and stable ID. Define push, return, reset and spin, feature and round scope. Reject unbounded recursion, conflicting transitions and resource excess. A safety abort cannot become a valid loss.

**Verify** Trace nested returns, cyclic references, invalid variables and simultaneous triggers. Prove the next paid round starts clean.

### Slice 2: Free Spins

- **Status:** proposed
- **Depends on:** Slice 1, studio-game/8

**Outcome** A scatter can enter and retrigger Free Spins (Decision 2).

Credit the base win, enter, consume a spin, reveal and evaluate, apply current multiplier, update the next multiplier, check retriggers then exit. Parameterize thresholds. Stop immediately at a hard cap. Integrate complete-round classification into discovery and replay.

**Verify** Two initial spins plus three awarded on the last give five. Check the multiplier timeline, a cap on entry and an interrupted trace. Compare seed replay and generated events.

### Slice 3: Structured feature editor

- **Status:** proposed
- **Depends on:** Slice 2, studio-shell/2

Mockup: [Structured feature editor](mockups/studio-features/3.html)

**Outcome** Flow, Rules and Test inspect a single executable feature (Decisions 1, 2).

**Changes for members** Inspect the flow, edit a rule and step through its effects.

Auto-arrange nodes by stable IDs, select properties and edit ordered conditions and actions. Expose typed distributions, mode inheritance, scoped state and stepping. Mark forced entries ineligible for generation. Keep layout independent of mathematical identity.

**Verify** Change one threshold and follow it in all views. Force a final-spin trigger, undo, restore inheritance and verify the original hash.

### Slice 4: Grid effects and respins

- **Status:** proposed
- **Depends on:** Slice 3, studio-game/9

**Outcome** Composable actions transform grids within explicit limits (Decisions 1, 2).

**Changes for members** Build a bounded respin or cascade and trace changed cells.

Introduce deterministic position selection, mystery replacement, expansion, sticky symbols, collection and removal or refill. Emit before and after grids, draw identity and responsible action. Compose a bounded cascade and respin example using existing rules. Keep unsupported actions unavailable for export until studio-export/4 proves parity.

**Verify** Reproduce a refill, sticky hold, weighted coin and exhausted loop. Check that forced scenarios never reach the reusable library.
