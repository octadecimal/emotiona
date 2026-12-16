# Studio 1.x foundation

**Status:** proposed

Part of the [Studio 1.x design](../studio-design/README.md). No work selected.

[Planning index](../plans.md) · [Integration and ownership](../studio-design/roadmap.md)

**Goal** Resolve one versioned game and reproduce its paid rounds across tools.

## Why

The existing Rust symbols and reels modules have separate inputs. New authoring paths must agree on one executable meaning without rewriting earlier runs.

## Decisions

1. Start 1.0.0 with the first implementation change independently of the paused 0.x tour. Deliver the rest incrementally across 1.x. (2026-12-15)
2. Use one definition, exact total-wager units and replayable whole rounds. (2026-12-15)
3. Preserve legacy originals and migrate compatible data into new copies. (2026-12-15)

## Slices

### Slice 1: First versioned fixture

- **Status:** merged in #165
- **Merge:** on green

Added a pure Rust contract and a strict TypeScript reader for the same [5×3 cyclic Lines vectors](../../crates/emotiona-contract/tests/fixtures/README.md). The two rounds pin a 2.75× return and a loss. Version 1.0.0 lays the groundwork for Studio while keeping the existing workspace available.

Rules:

- Reuse the v1 vectors and their identifiers across resolution, Studio and export. Reject unsupported definition, snapshot, evaluator and round versions.
- Encode v1 amounts as unsigned decimal integer strings in millionths of the original total wager. Credit each winning line once and check every running total.
- Use the major version marker only on this slice’s squash for the 1.0.0 transition.

### Slice 2: Exact resolution and identity

- **Status:** in progress
- **Depends on:** Slice 1
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Author inputs resolve to a canonical immutable snapshot (Decision 2).

Use reduced ratios with checked arithmetic, exact decimal input and explicit quantization at authoring boundaries. Resolve references and inherited overrides, detect cycles, bound dimensions and expression complexity before allocation. Hash canonical resolved math plus evaluator and stream versions. Keep labels, layout and target hash separate. Specify canonical bytes across languages.

**Verify** Compare equivalent fractions, reordered keys, presentation edits and a one-stop mutation. Reject overflow, zero denominators, duplicate IDs and cyclic inheritance.

### Slice 3: Seeded round protocol

- **Status:** in progress
- **Depends on:** Slice 2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** A pinned stream reproduces draws and a complete event ledger (Decision 2).

Publish fixed seed-to-draw vectors, algorithm, seed width, stream derivation, rejection sampling and unbiased bounded draws. Provide a round driver with a pluggable evaluator, typed effects, scoped variables, award ledger and default hard stop. Reject unfinished rounds, overflow and exhausted step budgets. Keep authoring scenarios out of the generated outcome type.

**Verify** Match fixed stream and event vectors across restarts. Test a non-power-of-two strip and 4,800× plus 700× at a 5,000× cap. Credit 200× once and terminate.

### Slice 4: Legacy conversion boundary

- **Status:** in progress
- **Depends on:** Slice 2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** A format-aware adapter produces a conversion report and a separate draft (Decision 3).

Read versioned fixtures from Fixed Payouts, Symbols and Reel Strips with original readers. Preserve stop order, weights, origin and convertible awards. Require explicit known stake semantics. Treat direct studies as targets needing rules. Keep unconvertible inputs and historical events readable under their original version.

**Verify** Round-trip known units, short reels and an unsupported rule. Compare original bytes before and after a conversion failure. Reject any attempt to attach historical evidence to a new evaluator.
