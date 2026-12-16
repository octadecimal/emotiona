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

- **Status:** merged in #178
- **Depends on:** studio-foundation/3
- **Merge:** on green

Added [bounded mode programs](../../crates/emotiona-contract/MODES.md) to the seeded round driver. Synthetic rounds pin nested returns, reset, stable trigger order and fresh paid-round state.

Rules:

- Compile typed expressions and reject invalid references, inheritance cycles, push cycles and excess resources. Inherit rules by stable ID. Revert removes a local override and detach preserves the effective rules.
- Evaluate simultaneous guards on the same pre-action state. Execute matching rules by descending priority and ascending stable ID, and abort before applying actions if multiple controls match.
- Return restores the caller's feature frame. Reset unwinds to the base and dispatches return there once. Clear spin scope on spin start and feature transitions. Preserve round state only until the paid round completes.
- Include the resolved mode program in replay identity. Propagate errors and budget exhaustion without producing a classified round.

### Slice 2: Free Spins

- **Status:** merged in #197
- **Depends on:** Slice 1, studio-game/8
- **Merge:** on green

Evaluator 5 runs [seeded Free Spins](../../crates/emotiona-contract/FREE-SPINS.md) with an inherited feature mode and configurable scatter thresholds. The replay fixture checks a two-spin award plus a three-spin retrigger, a 17× complete round, exact hard-cap settlement and an interrupted trace.

Rules:

- Credit base wins before entering the feature. Consume one spin, reveal and evaluate its grid, then credit accepted wins using the current multiplier. Advance the next multiplier and add any retrigger spins before testing for exit.
- Clip the final credit to the hard cap and settle immediately. A round that exhausts its step budget produces no classified outcome.
- Bind the feature configuration and both resolved mode definitions to replay identity. Classify discovery by the complete settled return and reproduce the full event sequence from its seed.

### Slice 3: Structured feature editor

- **Status:** merged in #203
- **Depends on:** Slice 2, studio-shell/2
- **Merge:** on green

Added opt-in Free Spins to Lines. Flow arranges selectable nodes by stable
ID, Rules edits ordered conditions and actions, and Test steps through typed
state and awards from the same executable definition. The desktop and phone
journeys verify shared thresholds, the final-spin retrigger, undo, draft reopen
and hash restoration.

Rules:

- Resolve the feature mode with inherited Base game math and an optional independent cell-weight override. Bind effective math to the evaluator 5 hash and keep presentation outside it.
- Disabling Free Spins or adopting its removal clears unchanged Win Rules installed by opt-in.
- Adopting payouts alone makes their Win Rules explicit. Adopting payouts and Free Spins together preserves whether the source revision's Win Rules were installed automatically.
- Credit each spin before advancing its multiplier and checking for a retrigger. Check for exit after adding retrigger spins.
- Forced test traces have no seeded replay identity and are ineligible for generation or reusable evidence. The Lines optimizer excludes active Free Spins.

### Slice 4: Grid effects and respins

- **Status:** in progress
- **Depends on:** Slice 3, studio-game/9
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Composable actions transform grids within explicit limits (Decisions 1, 2).

**Changes for members** Build a bounded respin or cascade and trace changed cells.

Introduce deterministic position selection, mystery replacement, expansion, sticky symbols, collection and removal or refill. Emit before and after grids, draw identity and responsible action. Compose a bounded cascade and respin example using existing rules. Keep unsupported actions unavailable for export until studio-export/4 proves parity.

**Verify** Reproduce a refill, sticky hold, weighted coin and exhausted loop. Check that forced scenarios never reach the reusable library.

### Slice 5: Configurable maximum return

- **Status:** in progress
- **Depends on:** Slice 2, studio-generation/3, studio-analysis/1, studio-export/2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** One versioned limit policy governs settlement, discovery, reporting and read-back (Decision 2).

**Changes for members** Choose how a game handles a maximum win and inspect its effect on the retained distribution.

Keep immediate hard stop as the default. For capped continuation, record subsequent events with zero additional credit after the cap. Natural limits leave awards intact and require evidence before claiming a bound. Under pool exclusion, retain the uncapped natural observation but exclude the entire over-limit round from eligible seeds. Invalidate evidence on policy change. Never turn an excluded outcome into a loss or silently transfer its probability. Include the policy and credited versus raw award in the manifest and replay checks.

**Verify** Start at 4,800×, award 700× and schedule another spin under each policy. Assert the precise credited amount, event count, eligibility and cap statistics. Reject export if exclusion leaves an allocation uncovered or a package changes policy.
