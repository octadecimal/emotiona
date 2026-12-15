# Emotiona Studio visual configuration

**Status:** proposed

Follow-up to the Solar Ridge configuration study and its usability review. All slices are proposals.

[Planning index](../plans.md) · [Studio plan](solar-ridge.md) · [Visual guide](../solar-ridge/style-guide.md) · [Service contract](../solar-ridge/service/README.md)

**Goal** Configure the current generator visually, see the math respond while dragging, and generate a reproducible run using the reviewed settings. Define the decisions needed to extend authoring to symbols and custom payout values.

## Why

Targets already accepts fitted or explicit retained counts. Draw odds currently come from the supplied run spec, and the service receives them as cumulative thresholds. The service maps each draw directly to one of nine fixed payout values. Symbols and match awards in the study illustrate a possible authoring surface. Making them executable would require a probability and payout model that v1 does not carry.

The proposed entry point is **Configure payouts** in Targets. It opens a wide editor over the same game draft. The Targets and Playback integration remains owned by `solar-ridge/3`. The draft and editor can be built against the merged Targets contract and fixture responses while that integration proceeds. The guided exercise follows the existing tour. Decisions about authoring new mechanics can proceed alongside the fixed-bucket work.

## Decisions

1. Use **Payouts first** as the default direction, with a symbols-first layout explored in the study. The user delegated the choice on 2026-12-14.
2. Update the numeric field and relevant math during a mouse or touch drag. A short debounce is acceptable when updates continue during a sustained gesture. Flush the final value on release. Confirmed 2026-12-14.
3. Carry the slider interaction into the React Joyride tutorial. Confirmed 2026-12-14.
4. Adopt quieter desktop slider controls, keep the touch affordance discoverable, reduce tab stops, place the desktop popover beside the field where space allows, and clarify the scope of undo. Confirmed 2026-12-14.

## Slices

### Slice 1: Editable odds and retained quota draft

- **Status:** proposed
- **Depends on:** solar-ridge/15

**Outcome** Extend the existing typed Targets draft and validation to represent editable bucket odds, using the v1 service contract. This slice is independently verifiable through draft transitions and service request fixtures.

The slice covers:

- Keep the nine v1 payout values in their existing order. Display odds as percentages and build nondecreasing cumulative thresholds ending at exactly 1. Preserve the exact submitted thresholds when odds were untouched. Use the actual study thresholds when opening Solar Ridge.
- Keep fitted quotas when odds change. When an operator edits a quota, use the current validated fitted counts to start an explicit draft. Preserve starting seed, budget, pool size, RTP target, hit rate and volatility profile through both edits.
- In auto-balance mode, offset changes to odds or explicit quotas in the 0× bucket. With manual balance, report the signed difference at the relevant precision. Reject invalid totals and zero odds for a bucket with a positive planned quota. Validate at the service boundary as well as in the editor.
- Preserve precise input and persisted run specs through display formatting. Derive provisional candidate RTP and bucket supply from odds, and provisional planned retained metrics from applicable counts. Label any result whose quota plan is provisional or awaiting service confirmation.

**Verify** Round-trip all saved study inputs. Check unchanged thresholds, separate odds and quota edits, fitted-to-explicit transition, positive quota with zero supply, and a +0.001 percentage-point imbalance. Check boundary and rounding cases, including very small odds. Compare provisional results against the fixture and the v1 planning rules. Keep invalid drafts from becoming run requests.

### Slice 2: Visual payout editor

- **Status:** proposed
- **Depends on:** Slice 1

**Outcome** A responsive, fixture-backed component preview of the payout editor demonstrates the agreed slider interaction before it joins the live workspace. It displays fixed payout values and edits odds and quotas.

The slice covers:

- Let operators type precise values or open a slider. Show slider controls on row hover or focus for pointer layouts, and always on touch layouts. Keep one ordinary tab stop per editable field. Document **Alt + ↓** and provide an accessible equivalent to open the slider. Restore focus to the originating control on Escape.
- Anchor the popover beside the field where space allows. Keep it usable at narrow widths and visual viewport zoom. Preserve its position and focus during drag or an inline validation change. **Undo slider changes** restores the value captured when the slider was opened. Draft discard restores the last accepted settings.
- Follow decision 2 for the field and live readouts. Show expected candidate RTP, the limiting bucket and estimated draws for odds changes, and planned retained metrics for quota changes. Explain the limiting bucket when the estimate levels off. Keep invalid totals understandable without interrupting the gesture. Announce status changes at a useful cadence while preserving the slider's accessible value.

**Verify** In desktop and phone browser tests, sample multiple numeric and metric changes before release using mouse and touch. Check that release leaves the last value reflected, and that undo and Escape behave as labeled. Test 320 px layout, 200% zoom, regular tab order, invalid manual totals, reduced motion and accessible labels. Exercise the 100×+ increase from 0.030% to 0.031% and the limiting-bucket change at 0.040%.

### Slice 3: Integrate payout configuration with Targets

- **Status:** proposed
- **Depends on:** Slice 2, solar-ridge/3

**Outcome** Open the editor from the live Targets flow, return a reviewed configuration to the game draft, and generate a new run using the validated spec. This slice needs the live session, generation and Playback entry points from `solar-ridge/3`.

**Changes for members** From Targets, members can tune the payout mix, review the odds and quota changes, and generate a separate result. The current run remains available for inspection.

The slice covers:

- Work from the current game or selected run's submitted spec. Apply changes to the pending settings. Keep each submitted spec and result together under its existing run identity. Keep the draft scoped to the current game and preserve existing session lifetime and replacement semantics.
- Reuse the validated service client. Coalesce authoritative plan requests and associate responses with the exact current draft and game. Ignore stale completions and surface a failed request with a retry path. Generate only when a validated plan matches the current spec. Flush the last edit after a gesture and keep provisional feedback available during it.
- Show the explicit changes and derived 0× adjustments in draft review. Keep local undo distinct from discarding the draft. Preserve Targets, Generate, and Playback as the normal entry and exit paths.

**Verify** Exercise Welcome, personal games, the Solar Ridge example and reopening a prior run. Test a rapid succession of slider values and out-of-order and failed responses. Reproduce the unchanged reference run and generate a separate run from edited odds. Confirm a game switch or abandoned edit cannot change a saved run or leak settings into another game.

### Slice 4: Add the planned-mix slider exercise to Joyride

- **Status:** proposed
- **Depends on:** Slice 3, solar-ridge/9

**Outcome** Extend the existing planned-mix stop in the thirteen-stop Midnight Valley tour. The exercise depends on both the live editor and the tour lifecycle.

**Changes for members** During the tour, members can adjust rare-payout odds and see how the draw estimate responds before continuing to the reference run.

The slice covers:

- Spotlight the rare-bucket odds control and its live readout. Let the tour manage popover opening, layering, focus and dismissal so its own navigation controls can be used. Allow a keyboard or touch nudge; advancing remains possible without changing a value.
- Start from 0.030% and demonstrate 0.031%, an estimated draw count of 190,323 instead of 196,667, and planned retained RTP of 96.00%. Restore the tour's captured original spec before advancing, going back, skipping, exiting or generating. Keep the exercise within the existing planned-mix stop.

**Verify** Complete the tour on desktop and phone. Use pointer and keyboard to open, adjust and restore. Cover Back, Skip, Escape and Finish, including reopening the popover after edits. Confirm the subsequent reference runs and the personal workspace reproduce their original state.

### Slice 5: Author a standalone symbol design and paytable

- **Status:** proposed
- **Depends on:** Slice 3
- **Gates:** Confirm whether an unlinked symbol and paytable artifact has a standalone review or sharing use. Approve that use and the artifact's lifecycle before starting.

**Outcome** If a standalone artifact is selected, add the symbols-first workspace for reviewing a game's symbol names, artwork and match awards. Reuse the editor entry point from Slice 3. Track the artifact separately from the executable payout draft so it can be reviewed or discarded independently.

**Changes for members** Members can assemble and review a symbolic paytable sketch associated with their game. The editor clearly identifies the sketch as unlinked to generation.

**Verify** Exercise editing symbols and awards, the selected review or sharing flow, and game isolation. Changing or invalidating a symbolic award leaves generator odds, prior runs and valid payout draft submission independent of that sketch.

## Decisions needed for executable authoring

Custom payout amounts and symbol-driven generation require separate contract work. Decide whether the next executable model should support editable payout values within the existing abstract buckets, or derive payouts from an explicitly defined symbol outcome model. The first option requires agreement on precision and range plus compatibility with fitting, planning, search, checks and replay. The second also requires probability and match rules. Define the applicable versioning and compatibility contract before planning implementation slices for either. Neither decision blocks Slices 1–4.
