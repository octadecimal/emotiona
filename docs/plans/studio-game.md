# Studio game configuration

**Status:** proposed

Part of the [Studio 1.x design](../studio-design/README.md). No work selected.

[Planning index](../plans.md) · [Integration and ownership](../studio-design/roadmap.md)

**Goal** Edit one game’s symbols, source, strips, paytable, geometry and winning rules.

## Why

The existing source-specific workflows force a choice between authored rules and desired odds. The [editor design](../studio-design/game.md) keeps them together.

## Decisions

1. Make reel strips central, with per-reel lengths, locks and live independent or linked scrolling. (2026-12-15)
2. Keep symbol and paytable cells read-only. Edit through the inspector with automatic, locked, bounded and preferred values. (2026-12-15)
3. Separate payline geometry from rules. Pay in multiples of the original total wager. (2026-12-15)
4. Start with editable 5×3 Lines, highest qualifying award per enabled path summed across paths. Add scatter and Free Spins later in 1.x. (2026-12-15)

## Slices

### Slice 1: Cyclic Lines evaluator

- **Status:** merged in #176
- **Depends on:** studio-foundation/3
- **Merge:** on green

The [v1 Lines evaluator](../../crates/emotiona-contract/ROUND.md#cyclic-lines-evaluator-v1) reveals and pays one seeded 5×3 round, explains qualifying matches, and counts exact payouts for bounded stop products. An independent reference verifies both the seeded credits and exact distribution across all 72 fixture tuples.

Rules:

- Draw each reel independently over its own cyclic strip length. Count distinct stop tuples separately even when their visible symbols repeat.
- Select the highest qualifying left-to-right award per enabled geometry. Break ties by choosing the longest qualifying match. Credit distinct lines in ascending ID order in original-total-wager units until the round finishes or reaches its hard cap.
- Keep pre-cap match traces separate from credited amounts and reject exact enumeration above the reported work limit.

### Slice 2: Symbols and parameter inspector

- **Status:** merged in #175
- **Depends on:** studio-shell/1, studio-foundation/2
- **Merge:** on green

Added the opt-in [Symbols editor](../../apps/studio/src/studio-preview/symbols-library.tsx) and a validated 5×3 Orchard Lines starter. Members select a read-only row to edit its symbol in the Inspector and follow its reel and paytable references.

Rules:

- Share one validated Lines draft across game editors. Keep presentation, grouping and fit settings outside executable math identity. The active strips determine current odds.
- Keep selection and mode independent of revision history. Structural changes require explicit reference handling and publish as one undoable revision. A replacement keeps its existing awards where match counts overlap.
- Register finished editors under the [preview contract](studio-shell.md#preview-contract). Hold the draft and unapplied input across capability rollback. Require confirmation before discarding session-only work.

### Slice 3: Live reel manipulation

- **Status:** merged in #180
- **Depends on:** Slice 2, Slice 1
- **Merge:** on green

Added the [Reels editor](../../apps/studio/src/studio-preview/reels-editor.tsx) to the opt-in Lines preview. Members can drag across the wrap seam, scroll one reel or link the bank, inspect a selected stop, and swap, move, copy or lock positions.

Rules:

- Keep each reel's viewing offset and selection outside draft history and executable math identity. Update the three visible rows during input.
- Validate each strip edit as one undoable draft revision and make the previous forecast stale. Stop locks constrain strip changes and symbol remaps without changing the executable hash.
- Keep the preview session-only and warn before discarding edits. Preserve Symbols and Paytable references in the shared Game navigation.

### Slice 4: Mixed lengths and constraints

- **Status:** merged in #183
- **Depends on:** Slice 3
- **Merge:** on green

The [Reels editor](../../apps/studio/src/studio-preview/reels-editor.tsx) lets members configure one reel or an entire bank in the opt-in Lines preview. Each reel has independent length bounds, an optional fixed length, and position and count locks. The Inspector shows the actual share of the selected symbol and can find its next occurrence on another reel.

Rules:

- Keep reel bounds and locks in authoring state. Executable math uses the actual ordered strips.
- Apply strip changes only when every affected reel satisfies its length, position and count constraints. Resizing trims the tail or appends the selected symbol and publishes one undoable revision.
- Wrap each view modulo its own strip length, including strips shorter than the visible window. Linking applies the same signed delta to every reel.

### Slice 5: Paytable authoring

- **Status:** in progress
- **Depends on:** Slice 2, Slice 1
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Paytable authoring](mockups/studio-game/5.html)

**Outcome** A pay can be fixed or suggested with all constraints intact (Decisions 2, 3).

**Changes for members** Preview a progression or set one exact pay in the inspector.

Inspect symbol and count, set increments, disable matches and adjust preferred progression or ratio. Direct edits lock the award. Propose unlocked values from neighboring anchors and tier constraints, preview changes and surface infeasible rows. Keep optimization optional.

**Verify** Preserve tied awards and bounds through suggestion, application and undo. Refuse a nonrepresentable increment. Compare the same award with different line counts.

### Slice 6: Paths and scenario testing

- **Status:** in progress
- **Depends on:** Slice 5
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Paths and scenario testing](mockups/studio-game/6.html)

**Outcome** A designer can change active lines and explain a paid grid (Decision 3).

**Changes for members** Inspect path coverage and test a rule without running generation.

Edit active cells, presets, mirror, duplicate disabled, distinct generation and heatmaps. Reject invalid paths and duplicate activation. Test painted scenarios through the evaluator with a trace of actual paying positions. Keep them separate from seed evidence.

**Verify** Count 243 possible rectangular paths. Disable a line and compare totals on the same grid. Verify a manual grid cannot satisfy a quota.

### Slice 7: Weights, counts and clustering

- **Status:** in progress
- **Depends on:** Slice 4
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Reels and independent cell draws share authoring controls (Decisions 1, 2).

**Changes for members** Adjust frequencies, regenerate unlocked portions and see rounding or conflicts.

Give the active source sole authority over natural probabilities. Convert relative weights into constrained integer counts with stable remainder ties and show requested versus achieved frequencies. Arrange unlocked positions subject to cyclic separation, stacks and visible limits. Preserve the inactive source for undo.

**Verify** Compare equal counts with different adjacency. Test boundary stacks, impossible separation and a source switch. Independent cell draws must use the selected weights alone.

### Slice 8: Wilds, scatter and award resolution

- **Status:** in progress
- **Depends on:** Slice 6
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** The rule engine explains competing awards (Decision 3).

**Changes for members** Choose how simultaneous matches pay and inspect rejected candidates.

Compose wild exclusions, own pay, scatter and count rules with direction, minimum, priority, exclusivity and overlap policy. Specify within-rule and between-rule resolution. Scope multipliers to qualifying use with highest, additive bonus or product semantics. Extend discovery and playback vectors.

**Verify** Check two 2× bonuses on 10× yield 20×, 30× and 40× respectively. Test all-wild ties and one scatter overlapping a line.

### Slice 9: Ways and topology

- **Status:** in progress
- **Depends on:** Slice 8
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Rules can evaluate paths beyond rectangular lines (Decision 3).

**Changes for members** Test a layout with ways, adjacency or custom patterns.

Bound variable heights and inactive cells. Define consecutive-reel ways, custom patterns and connected clusters with explicit adjacency and deduplication. Validate source and rule compatibility before evaluation. Keep cost guards visible.

**Verify** Hand-count a ways grid, a diagonal-only pair and two overlapping patterns. Reject oversized products without silently dropping wins.
