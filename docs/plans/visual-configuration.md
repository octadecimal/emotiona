# Emotiona Studio visual configuration

**Status:** proposed

Follow-up to the Solar Ridge configuration study and its usability review. All slices are proposals.

[Planning index](../plans.md) · [Studio plan](solar-ridge.md) · [Visual guide](../solar-ridge/style-guide.md) · [Service contract](../solar-ridge/service/README.md)

**Goal** Configure the current generator visually, see the math respond while dragging, and generate a reproducible run using the reviewed settings. Define the decisions needed to extend authoring to symbols and custom payout values.

## Why

Targets already accepts fitted or explicit retained counts. Draw odds currently come from the supplied run spec, and the service receives them as cumulative thresholds. The service maps each draw directly to one of nine fixed payout values. Symbols and match awards in the study illustrate a possible authoring surface. Making them executable would require a probability and payout model that v1 does not carry.

The proposed entry point is **Configure payouts** in Targets. It opens a wide editor over the same game draft. The Targets and Playback integration merged in `solar-ridge/3`. The first two slices use its validated Targets contract and fixture responses so the editor can be tested in isolation before workspace integration. Coordinate overlapping Workspace and Targets changes with the odds experiments, comparison and Overview slices during integration. The guided exercise follows the tour in `solar-ridge/9`. Decisions about authoring new mechanics can proceed alongside the fixed-bucket work.

## Decisions

1. Use **Payouts first** as the default direction, with a symbols-first layout explored in the study. The user delegated the choice on 2026-12-14.
2. Update the numeric field and relevant math during a mouse or touch drag. A short debounce is acceptable when updates continue during a sustained gesture. Flush the final value on release. Confirmed 2026-12-14.
3. Carry the slider interaction into the React Joyride tutorial. Confirmed 2026-12-14.
4. Adopt quieter desktop slider controls, keep the touch affordance discoverable, reduce tab stops, place the desktop popover beside the field where space allows, and clarify the scope of undo. Confirmed 2026-12-14.

## Slices

### Slice 1: Editable odds and retained quota draft

- **Status:** in progress
- **Depends on:** solar-ridge/15
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Extend the existing typed Targets draft and validation to represent editable bucket odds, using the v1 service contract. This slice is independently verifiable through draft transitions and service request fixtures.

The slice covers:

- Keep the nine v1 payout values in their existing order. Keep the original binary64 threshold array for a draft with no net odds change, including after undo or restore. Display percentages separately. Accept deliberate manual edits with up to six decimal places in percentage points. Preserve off-grid odds from the source spec in fields the operator leaves alone. Auto-balance may also change 0×, and draft review identifies that adjustment.
- Build edited cutpoints with exact decimal arithmetic over the source cutpoints' round-trip representations and the entered odds. Convert each prefix to binary64 once, reuse source cutpoints where the exact decimal prefix is unchanged, and set the final cutpoint to exactly `1`. Validate the resulting numeric cutpoints as finite and nondecreasing in `[0, 1]`. If conversion collapses an intended positive probability to zero, show that bucket's validation issue. Avoid snapping all buckets to an input or display grid. Use the versioned study thresholds when opening Solar Ridge.
- Keep fitted quotas when odds change. Start an explicit quota edit only from the validated plan for the current fitted spec. While that plan is loading or unavailable, keep the quota controls unavailable and explain how to retry a failure. Preserve starting seed, budget, pool size, RTP target, hit rate and volatility profile through both edits.
- In auto-balance mode, offset changes to odds or explicit quotas in the 0× bucket. With manual balance, report the signed difference at the relevant precision. Reject invalid totals and zero odds for a bucket with a positive planned quota. Reuse `parseRunSpec` and the v1 planning endpoint for validation.
- Provide testable draft transitions and math shared by the component preview and live editor. Derive provisional candidate RTP and bucket supply from odds and provisional planned retained metrics from applicable counts. Label these values and any pending fitted counts. Surface projected misses against the RTP, hit rate and volatility tolerances when their targets are known. Valid exploratory specs can still generate, and the existing post-run checks govern export.

**Verify** Round-trip every saved study input, including full-precision `variant-g32`. Change one bucket in that variant and preserve the other entered odds values except any disclosed balancing adjustment. Undo and compare the serialized spec with the opening snapshot. Set 100×+ odds and its quota to zero and verify that the preceding cutpoint and final cutpoint can both equal `1`; repeat with a positive quota and verify rejection. Exercise pending and failed fitted-to-explicit transitions, a +0.001 percentage-point imbalance, and very small odds. Moving one quota entry from 0× to 150× in the original fixed mix gives 96.1505% planned retained RTP, outside the 0.10 percentage-point tolerance. Verify the projected warning and that a valid exploratory draft can still generate.

### Slice 2: Visual payout editor

- **Status:** in progress
- **Depends on:** Slice 1
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** A responsive, fixture-backed component preview of the payout editor demonstrates the agreed slider interaction before it joins the live workspace. It displays fixed payout values and edits odds and quotas.

The slice covers:

- Let operators type precise values or open a slider. Show slider controls on row hover or focus for pointer layouts, and always on touch layouts. Keep one ordinary tab stop per editable field. Document **Alt + ↓** and provide an accessible equivalent to open the slider. Use a local range appropriate for the bucket, with 0.001 percentage-point steps around the original 100×+ odds. Escape closes the popover, keeps the draft value and restores focus to the originating control.
- Anchor the popover beside the field where space allows. Keep it usable at narrow widths and visual viewport zoom. Preserve its position and focus during drag or an inline validation change. **Undo slider changes** restores the opening odds or quota state and the associated 0× value, using the captured thresholds for an odds edit.
- Follow decision 2 for the field and live readouts. Show expected candidate RTP, the limiting bucket and estimated draws for odds changes, and planned retained metrics for quota changes. Explain the limiting bucket when the estimate levels off. Keep invalid totals understandable without interrupting the gesture. Keep the slider's accessible value current and announce changed validity or limiting-bucket status when the value settles.

**Verify** In desktop and phone browser tests, sample multiple numeric and metric changes before release using mouse and touch. Check that release leaves the last value reflected, and that undo and Escape behave as labeled. Test 320 px layout, 200% zoom, regular tab order, invalid manual totals, reduced motion and accessible labels. Increase 100×+ odds from 0.030% to 0.031% with the step control or keyboard, and drag within that local range. Check 151,283 estimated draws at 0.039% and 147,543 at 0.040%, with the limiting bucket changing from 100×+ to <1×.

### Slice 3: Integrate payout configuration with Targets

- **Status:** in progress
- **Depends on:** Slice 2, solar-ridge/3
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Open the editor from the live Targets flow, return a reviewed configuration to the game draft, and generate a new run using the validated spec. Integrate with the live session, generation and Playback entry points delivered by `solar-ridge/3`.

**Changes for members** From Targets, members can tune the payout mix, review the odds and quota changes, and generate a separate result. The current run remains available for inspection.

The slice covers:

- Work from the current game or selected run's submitted spec. Keep the draft scoped to the current game and preserve existing session lifetime and replacement semantics. Apply changes to pending settings. Generate creates an ordinary new run from an immutable submitted spec and result. Existing search, comparison and swap eligibility rules apply to that run. A configuration edit does not create a swap record or change comparison defaults.
- Reuse the validated service client. Key authoritative plans to game identity, service client and the exact serialized `RunSpec`, and guard completions by request identity. UI-only toggles do not change the spec key. Coalesce pending requests, abort superseded work and ignore late completions even if the transport returns after cancellation. Surface a failed request with a retry path.
- Keep provisional feedback available during a drag, and flush the last edit on release. While a flush or validation is pending, make Generate unavailable with an explicit status. Submit only when a validated plan matches the final spec. On restore, discard, game switch or unmount, cancel scheduled work and abort in-flight requests before accepting the new state.
- Show explicit changes and derived 0× adjustments in draft review. Editor Apply updates the pending Targets draft. Editor Cancel restores the editor's opening draft. Discard in Targets restores the submitted run spec, or the game's initial spec when no run has been submitted.

**Verify** Exercise Welcome, personal games, the Solar Ridge example and reopening a prior run. Delay responses across rapid changes, including A → B → A, release and an immediate Generate attempt. Force a failed request and retry. Switch games, discard and unmount before a scheduled edit or response finishes; have a test transport complete after abort. Only the final spec may generate. Reproduce the unchanged reference run and generate a separate run from edited odds without changing earlier runs.

### Slice 4: Add the planned-mix slider exercise to Joyride

- **Status:** in progress
- **Depends on:** Slice 3, solar-ridge/9
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Extend the planned-mix stop delivered by `solar-ridge/9` in the thirteen-stop Midnight Valley tour. The exercise depends on both the live editor and the tour lifecycle.

**Changes for members** During the tour, members can adjust rare-payout odds and see how the draw estimate responds before continuing to the reference run.

The slice covers:

- Spotlight the rare-bucket odds control and its live readout. Let the tour manage popover opening, layering, focus and dismissal so its own navigation controls can be used. Escape closes an open slider first. When the slider is closed, Escape follows the existing tour exit behavior. Advancing remains possible without changing a value.
- Start with auto-balance on and 100×+ odds at 0.030%. Demonstrate 0.031%, an estimated draw count of 190,323 instead of 196,667, and expected candidate RTP rising from 72.92% to 73.07%. Planned retained RTP remains 96.00%. Cancel pending slider work and abort stale requests before restoring the captured original spec. Restore before advancing, going back, skipping, exiting or generating. Keep the exercise within the planned-mix stop.

**Verify** Complete the tour on desktop and phone. Use pointer and keyboard to open, adjust and restore. Cover Back, Skip, both Escape states and Finish, including leaving the step inside the coalescing window and completing an aborted plan response. Compare the restored serialized spec to the captured reference before Generate. Confirm the subsequent reference runs and the personal workspace reproduce their original state.

### Slice 5: Author a standalone symbol design and paytable

- **Status:** proposed
- **Depends on:** Slice 3
- **Gates:** Confirm whether an unlinked symbol and paytable artifact has a standalone review or sharing use. Approve that use and the artifact's lifecycle before starting.

**Outcome** If a standalone artifact is selected, add the symbols-first workspace for reviewing a game's symbol names, artwork and match awards. Reuse the editor entry point from Slice 3. Track the artifact separately from the executable payout draft so it can be reviewed or discarded independently.

**Changes for members** Members can assemble and review a symbolic paytable sketch associated with their game. The editor clearly identifies the sketch as unlinked to generation.

**Verify** Exercise editing symbols and awards, the selected review or sharing flow, and game isolation. Changing or invalidating a symbolic award leaves generator odds, prior runs and valid payout draft submission independent of that sketch.

## Decisions needed for executable authoring

Custom payout amounts and symbol-driven generation require separate contract work. Decide whether the next executable model should support editable payout values within the existing abstract buckets, or derive payouts from an explicitly defined symbol outcome model. The first option requires agreement on precision and range plus compatibility with fitting, planning, search, checks and replay. The second also requires probability and match rules. Define the applicable versioning and compatibility contract before planning implementation slices for either. Neither decision blocks Slices 1–4.
