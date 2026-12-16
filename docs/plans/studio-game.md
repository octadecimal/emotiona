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

- **Status:** in progress
- **Depends on:** studio-shell/1, studio-foundation/2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Symbols and parameter inspector](mockups/studio-game/2.html)

**Outcome** One draft drives resolved values across tabs (Decision 2).

**Changes for members** Select a read-only row and edit the symbol in context.

Separate display metadata from mathematical IDs. Edit symbols, overlapping groups, tiers, rarity, enabled state and fit permissions in the inspector. Provide reference impact and explicit remapping on delete. Keep selected symbol and mode across tabs. Start from a valid Lines example. Register Symbols independently under the [preview contract](studio-shell.md#preview-contract). Hide links to unfinished editors until their registration.

**Verify** Rename without changing odds, reject an orphan and follow Diamond from Symbols to Reels and Paytable. Test the Symbols-only opt-in with a real draft, undo and keyboard selection. Verify the legacy route and original saves remain unchanged.

### Slice 3: Live reel manipulation

- **Status:** in progress
- **Depends on:** Slice 2, Slice 1
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Live reel manipulation](mockups/studio-game/3.html)

**Outcome** Designers can edit cyclic strips and move their viewing window (Decision 1).

**Changes for members** Scroll or adjust a strip while watching its visible window.

Show stops, visible rows, wrap and selection. Move, swap, copy and lock stops. Redraw on input, coalescing to a frame when needed. Keep scrolling out of math identity. Validate editing and invalidate the prior forecast on committed changes.

**Verify** Drag through the seam, observe the live grid before release, then swap two stops and undo. Verify only the edit changes the hash.

### Slice 4: Mixed lengths and constraints

- **Status:** in progress
- **Depends on:** Slice 3
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Mixed lengths and constraints](mockups/studio-game/4.html)

**Outcome** Each strip retains its own legal length and offset (Decision 1).

**Changes for members** Choose one reel or all reels and configure lengths individually.

Support independent minimum, maximum and fixed length along with locked positions and counts. Move linked strips by equal signed deltas modulo each length. Handle very short strips without a universal floor. Reject conflicting resize operations before mutation.

**Verify** Test 6, 72, 100, 48 and 120 stops together and a two-stop strip under three rows. Check a one-of-six frequency, locked end stop and reverse wrap.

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
