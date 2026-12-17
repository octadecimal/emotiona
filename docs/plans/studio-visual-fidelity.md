# Studio 1.x visual fidelity

**Status:** active

Proposed on Dec 16, 2026 from the Studio 1.x visual audit against the 15 approved Studio 1.x HTML mockups (`41b4a86:docs/plans/mockups/`). Slice 1 merged in #238; Slices 2–13 remain proposed.

[Planning index](../plans.md) · [Studio navigation](studio-navigation.md) · [Studio shell](studio-shell.md) · [Large-scale Lines generation](generation-scale.md)

**Goal** Bring Studio 1.x into full visual fidelity with the 15 approved HTML mockups across the shell and all six stages—eliminating double sidebars and inline inspector cramping, restoring mockup typography and borderless button hierarchy, rebuilding downgraded charts and diagrams, moving draft controls cleanly into the header top right, and fixing every audited CSS and responsive layout defect without losing any persisted authoring, math, verification, or accessibility capability.

## Why

A side-by-side audit of the 15 approved Studio 1.x HTML mockups (at commit `41b4a86`) against `apps/studio/src/` found that most visual divergence comes from five shared architectural and CSS mismatches rather than isolated styling bugs:

1. **Right-hand `<aside>` rail miswiring across five stages:** [StudioShell](../../apps/studio/src/studio-preview/shell.tsx) keeps a `300px` utility panel open on desktop while Analyze ([view.tsx](../../apps/studio/src/analysis/view.tsx)) and Export ([export.tsx](../../apps/studio/src/export/export.tsx)) render a second `<aside>` inside the main column, squeezing charts and tables. Meanwhile [LinesInspector](../../apps/studio/src/studio-preview/lines-inspector.tsx) lacks branches for Optimize, Features, and Generate, leaving the right rail stuck on the Game inspector while those stages cram their inspectors inline into the main card.
2. **Global button chrome and missing `.soft` hierarchy:** [shell.css](../../apps/studio/src/studio-preview/shell.css) applies `border: 1px solid var(--preview-control)` to all buttons and defines no `.soft` utility, making secondary actions look boxed and heavy compared to the mockups' borderless base buttons, borderless `.soft` (`#203b3d` / `#68e5ca`) secondary emphasis, and opt-in `.outline` (`1px solid #364557`).
3. **Interactive visuals downgraded to forms, `<select>`s, and plain lists:** Features flow diagram, Generate pattern weights, Analyze convergence/breakdowns/experiments, Export package contents, and Export round replay were implemented as raw forms, dropdowns, or text tables instead of the approved SVG diagrams, stacked bars, colored sliders, `{ }` file cards, and SVG symbol grids.
4. **Extra chrome strips and cards pushing primary visuals down:** A full-width `.studio-preview-toolbar` bar below the hero on every stage plus extra cards above primary content in Reels, Targets, Analyze, and Export push core canvases below the fold.
5. **Typography and localized CSS bugs:** [shell.css](../../apps/studio/src/studio-preview/shell.css) overrides `--font-sans` (`Inter Variable`) with `system-ui`, and localized bugs break flush Targets rows (`8px` gap), Optimize candidate tables (`td:nth-child(3)` bold-teal `Hit rate`) and convergence dots (`preserveAspectRatio="none"` oval stretch), Paylines `"All"` overlays (uniform bright stroke tangle), Free Spins node hover (wiping out purple gradient), Generate phone vessels (wrapping 3+3), Analyze Experiments at `1024px–1199px` (grid breakpoint mismatch), and disabled Export download buttons (shrinking width).

**Work in flight:** [studio-navigation/4](studio-navigation.md#slice-4-compact-studio-1x-header-and-phone-stage-toolbar) merged in `#230` (delivering the `>= 1100px` single-row condensed desktop header, `<= 640px` phone top bar, retracting bottom stage toolbar, and modal Panels sheet). [generation-scale/3](generation-scale.md#slice-3-studio-500k10k-budgets-validators-and-bucket-saturation-ui) (`in progress`) owns the 500k/10k budgets, validators, and bucket saturation UI in `apps/studio/src/generation/`. Open PR #231 (`dh/make-v1-default-landing`) touches `host.tsx`, `entry.ts`, and `shell.css` to make Studio 1.x the default landing; Slice 1 reconciles cleanly with its landed base.

## Decisions

1. **Single right-hand `<aside>` rail for all inspectors:** Render every stage's contextual inspector inside the shell's single right-hand `<aside>` on desktop (and its modal Panels sheet on phones), never inline inside the main card and never doubled alongside the shell utility panel. Move Optimize, Features, and Generate inspectors into that rail and route Analyze and Export inspectors through it (Dec 16, 2026).
2. **Mockup CSS and typography by default:** Restore `var(--font-sans, system-ui)` (`Inter Variable`) inside `.studio-preview`, make base buttons borderless with borderless `.soft` secondary emphasis and opt-in `.outline` in [shell.css](../../apps/studio/src/studio-preview/shell.css), and copy approved mockup CSS values closely (Dec 16, 2026).
3. **Full visual rebuilds plus every audited quick win:** Rebuild downgraded stage visuals (Game Overview 5×3 grid, Symbols slider inspector, Win Rules interactive cards, Features SVG flow + option pills + numbered Rules + immediate Test replay, Generate separated Discovery history + Pattern Weights stacked bar and colored sliders, Analyze Convergence confidence polygon + Breakdown/Experiment charts + `.call` insights, Export `{ }` file cards + SVG Round Replay) and fix all audited CSS/layout bugs (Dec 16, 2026).
4. **Compact Draft controls in the header top right:** Remove the full-width `.studio-preview-toolbar` strip below the hero and move Undo, Redo, History, Save, and Named Revisions into compact controls in the header top right without losing any existing functionality (Dec 16, 2026).
5. **Coordinate with `studio-navigation/4` (PR #230):** Layer Slice 1's header top-right draft controls and single right-rail contract cleanly on top of `studio-navigation/4`'s `>= 1100px` condensed header and `<= 640px` phone top bar/modal sheet with an explicit dependency on `studio-navigation/4`, while keeping non-overlapping stage slices parallelizable after Slice 1 (Dec 16, 2026).
6. **Approve Slice 1 mockup Revision 1 for header top-right Draft controls:** Use Revision 1 ([1.html](mockups/studio-visual-fidelity/1.html)) as the approved visual specification for Slice 1's header top-right Undo/Redo/Draft controls across 1280px rest (with anchored Draft popover), 1100px condensed (32px icon controls alongside 5 panels and 6 inline stages), and 390px/320px phone top bar (single Draft icon with dirty dot opening the modal Draft bottom sheet), reconciling Decision 4 with `studio-navigation/4` Decision 7 (approved Dec 16, 2026).
7. **Per-stage persistent `<StageInspector>` portal hosts (Slice 1, #238):** Mount per-stage persistent `<StageInspector>` portal hosts inside `StudioShell`'s single right-hand `<aside>` and phone `PhonePanelsSheet` body whenever `panel === "inspector"`, keeping inactive stages hidden and inert so uncommitted `draft.pending` inspector input survives stage switches and capability rollbacks while only the active stage controls rail title, width (`300px` at `>= 900px`, `218px` at `641px–899px`, `235px` at `>= 1040px` when `width="narrow"`), and fallback visibility; enforce one mounted `<StageInspector>` per stage and scope `LinesInspector` strictly to `game` and `targets` (Dec 16, 2026).
8. **Single persistent `savedHistory` host inside `DraftMenu` (Slice 1, #238):** Keep `savedHistory` mounted in a single persistent DOM container moved into the open `DraftMenu` popover/sheet (and back to a hidden inert host when closed) so background autosave, conflict reporting, and `PersonalLibrary` disclosure state survive open/close and desktop/phone transitions without unmounting, while surfacing revision conflicts in the workspace banner when the menu is closed (Dec 16, 2026).
9. **Optional `StudioRegistry.footerSummary` and deterministic Game `Overview` grid (Slice 1, #238):** Read live footer metrics through `StudioRegistry.footerSummary` (omitted cleanly when absent) and keep Game `Overview` grid draws deterministic from live `strips` (or weighted enabled `symbols` for `independent` draw source) with `Shuffle grid` updating ephemeral view state only (Dec 16, 2026).

## Proposed architecture and shared contracts

Merging this plan adopts the following shared contracts so stage slices can develop in parallel with disjoint file ownership after Slice 1 lands:

- **Single right-rail `<StageInspector>` slot:** Slice 1 adds a scoped context and `<StageInspector>` portal component ([inspector-slot.tsx](../../apps/studio/src/studio-preview/inspector-slot.tsx)) hosted inside `StudioShell`'s single `<aside id="studio-utility-panel">` (desktop `> 640px`) and `PhonePanelsSheet` body (phone `<= 640px`) whenever `panel === "inspector"`.
  - *Per-stage persistent portal hosts and pending-edit survival:* `StudioShell` renders one `<div data-inspector-stage={id} hidden={id !== stage} />` container per visited stage inside the rail body and wraps each stage editor in a scoped provider carrying `stageId={id}`, `active={id === stage}`, and `openInspector()`. Each stage's `<StageInspector>` portals into its own per-stage container so uncommitted `draft.pending` inspector input stays mounted (hidden while another stage is active) across stage switches (`Return to {stage} to finish the unapplied edit`) and capability rollbacks (`Discard unapplied … input`). Only the currently active stage's metadata (`title`, `width`, `hasCustom`) controls the rail header, rail width, and whether the fallback `LinesInspector` is hidden; hidden `<Activity mode="hidden">` stages never hijack the visible rail.
  - *No Game-inspector bleed and single owner per stage:* Slice 1 extracts `ReelInspector` / `PaytableInspector` dispatch out of [symbol-inspector.tsx](../../apps/studio/src/studio-preview/symbol-inspector.tsx) into [lines-inspector.tsx](../../apps/studio/src/studio-preview/lines-inspector.tsx) and scopes `LinesInspector` strictly to `stage === "game"` and `stage === "targets"` (returning `null` for `optimize`, `generate`, `analyze`, and `export`). Every non-Game/non-Targets stage always mounts exactly one `<StageInspector>` (showing its stage-appropriate empty/default state when nothing is selected) and switches its contents by sub-view inside the owning stage component. Mounting two concurrent `<StageInspector>` instances for the same stage is forbidden (guarded by a dev/test assertion) so double-portaling cannot occur.
  - *Rail widths:* Default desktop rail width is `300px` at `>= 900px` and `218px` at `641px–899px`. `<StageInspector width="narrow">` applies `--studio-inspector-width: 235px` at `@media (min-width: 1040px)` (matching `12.html`'s grouped Analyze navigation breakpoint) while keeping `300px` at `900px–1039px` and `218px` at `641px–899px`. Switching the header utility panel to `Preview` (or another registered utility panel) replaces the rail content cleanly without doubling.
  - *Desktop vs phone `openInspector()` policy:* On desktop (`> 640px`), explicit inspection taps (symbol, stop, award, target bucket, flow node, candidate, vessel, Analyze range, or replay event card) call `openInspector()` so a closed rail opens to `Inspector`, whereas playback stepping (`Next →`/`Prev`, Sessions scrubber, Features Test playbar) updates the open rail in place without stealing focus or reopening a closed rail. On phones (`<= 640px`), explicit inspection taps call `openInspector()` to open `PhonePanelsSheet` directly to `"inspector"` (making `<main>` inert per `studio-navigation/4`), while playback stepping controls (`Next →`/`Prev`, scrubbers) update stage state **without** calling `openInspector()` so members can step through rounds unobstructed and open the `Panels` sheet only when inspecting details or JSON.
  - *State durability invariant:* Any state that affects the main canvas (selected bucket/range/payout/candidate/node, Export `kind`/`options`, Optimize weights/scope) stays owned by the stage component above `<StageInspector>`, never inside inspector-only child state, so closing the desktop aside, switching utility panels, or dismissing the phone modal sheet never resets stage state.
  - *Pending-edit guard:* Because per-stage portals mount inside `desktopPanelRef` / `phoneSheetBodyRef`, `StudioShell`'s existing pending-edit focus detection and dismissal lock apply automatically to portaled inspectors.
- **Header top-right draft controls contract:** Slice 1 removes `.studio-preview-toolbar` and moves draft/save controls into the header top right following approved Revision 1 ([1.html](mockups/studio-visual-fidelity/1.html), Decision 6):
  - At desktop rest (`>= 641px`): compact `Undo` and `Redo` icon buttons (preserving exact accessible names `"Undo"` and `"Redo"` with tooltips) plus a compact `Draft` / save-status menu trigger (showing dirty/conflict state) opening a Radix Dialog/Popover that houses `#studio-draft-history`, `Save draft` / `Draft name` / conflict recovery, `Saved history` (Named revisions, Fork, Share, Compare/Adopt, Run history), `Open another Lines draft`, and `PersonalLibrary`.
  - At condensed desktop (`>= 1100px`): `Undo`, `Redo`, and `Draft` condense to compact `36px` icon buttons beside utility panels and icon-only Help/Return so the ~44 px single-row header fits at `1100px` with a 40-character game name and five utility panels without horizontal overflow.
  - At phone (`<= 640px`): a single `44px` `Draft` icon trigger (with dirty/conflict dot) joins `Panels`, `Help`, and `Return` in `studio-navigation/4`'s single-row phone top bar, opening a modal sheet/popover containing `Undo`, `Redo`, `History`, `Save draft`, `Saved history`, and `PersonalLibrary` so the top bar stays single-row at `320px`.
- **Preserving richer persisted capabilities without visual bloat:** Several current views expose persisted controls that go beyond the illustrative mockups (e.g., symbol rename/tier/enable/delete/bounded fit permissions, draw source toggle, paytable default increment, generation budget form and `generation-scale/3` per-bucket saturation, full Analysis provenance metadata). Each slice places those controls in compact secondary disclosures or header triggers so the default visual matches its approved mockup closely while keeping every persisted workflow and keyboard/screen-reader flow intact.
- **Cumulative mockup mapping and precedence:** Of the 15 approved mockups at `41b4a86`, `studio-game/4.html` is a direct cumulative superset of `studio-game/3.html` and `studio-optimize/3.html` is a direct cumulative superset of `studio-optimize/2.html`. The 13 slices below map 1-to-1 to the 13 canonical approved mockups committed under `docs/plans/mockups/studio-visual-fidelity/<slice-id>.html`. Because these studies are cumulative, each slice's linked mockup is authoritative **only for the surface that slice owns** and never reverts surfaces owned by other slices (specifically: `9.html` governs Slice 9's Discovery vessels, controls, Bucket inspector, and `"Discovery history"` card; `10.html` governs Slice 10's `Discovery`/`Shortfall` sub-tabs, status banner, Pattern Weight Inspector, and updating that card heading to `"Original discovery run"`; and each Game tab slice `2.html`–`6.html` is authoritative for its own tab). In Slice 1, [studio-navigation/4](studio-navigation.md#slice-4-compact-studio-1x-header-and-phone-stage-toolbar) governs the condensed desktop header, phone top bar, retracting bottom stage toolbar, and modal Panels sheet, and Decision 4 governs header top-right draft controls.
- **Parallel integration:** After Slice 1 lands (including splitting inspector routing out of `symbol-inspector.tsx` into `lines-inspector.tsx`), Slices 2, 3, 4, 5, 6, 7, 8, 9 (also waiting on `generation-scale/3`), 11, and 13 touch disjoint component and CSS files and can run in parallel. Slice 10 follows Slice 9, and Slice 12 follows Slice 11.

## Slices

### Slice 1: Shell foundation, right-rail inspector slot, header draft controls, and Game Overview

- **Status:** merged in #238
- **Merge:** after testing
- **Depends on:** studio-navigation/4

Studio 1.x uses `Inter Variable` typography, a borderless base button hierarchy with `.studio-preview-soft` / `.studio-preview-outline` emphasis, a single right-rail `<StageInspector>` portal slot, compact header top-right Draft controls (Undo, Redo, Draft popover on desktop and modal Draft bottom sheet on phones), live Target RTP and Hit rate footer metrics, a 3-column phone Game sub-tab grid, and the interactive 5×3 Game `Overview` tab with ephemeral `Shuffle grid`.

Rules:

- Mount per-stage persistent `<StageInspector>` portal hosts inside `StudioShell`'s single right-hand `<aside>` and phone `PhonePanelsSheet` body whenever `panel === "inspector"`, keeping inactive stages hidden and inert so uncommitted `draft.pending` inspector input survives stage switches and capability rollbacks while only the active stage controls rail title, width (`300px` at `>= 900px`, `218px` at `641px–899px`, `235px` at `>= 1040px` when `width="narrow"`), and fallback visibility. Enforce one mounted `<StageInspector>` per stage and scope `LinesInspector` strictly to `game` and `targets` (with `SymbolDetails` isolated in `symbol-inspector.tsx`).
- Keep `savedHistory` mounted in a single persistent DOM container moved into the open `DraftMenu` popover/sheet (and back to a hidden inert host when closed) so background autosave, conflict reporting, and `PersonalLibrary` disclosure state survive menu open/close and desktop/phone transitions without unmounting, while surfacing revision conflicts in the workspace banner when the menu is closed.
- Read live footer metrics through the optional `StudioRegistry.footerSummary` hook (wired in `production.ts` from `buildAllocationLedger` and `mixHitRate`, omitted when absent) and keep Game `Overview` grid draws deterministic from live `strips` (or weighted enabled `symbols` for `independent` draw source) with `Shuffle grid` updating ephemeral view state only.

### Slice 2: Symbols library and slider-driven inspector

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 16, 2026.

Mockup: [Symbols library and slider-driven inspector](mockups/studio-visual-fidelity/2.html)

**Outcome** The Symbols view and its right-rail inspector match `2.html`'s compact visual hierarchy—replacing the multi-field inspector form with live `Weight` and `Clustering` range sliders, lock pills, and rounded selected rows while keeping advanced symbol properties reachable (Decisions 2, 3).

**Changes for members** Selecting a symbol opens a compact inspector with a `38px` symbol glyph header, direct `Weight` and `Clustering` range sliders with green readouts and `Auto`/`◆ Locked` pills, a `Five matches` summary, and full-width `Find on reels →` and `Edit awards` actions; symbol rows gain rounded selection highlights and balanced column widths.

The slice covers:

- **Symbol library list** in [symbols-library.tsx](../../apps/studio/src/studio-preview/symbols-library.tsx) and [symbols.css](../../apps/studio/src/studio-preview/symbols.css): convert the symbol rows from `<table>` cells to semantic `1.3fr 1fr 1fr .68fr` grid row buttons matching `2.html`, applying `border-radius: 5px` and `#192e36` / `inset 2px 0 #68e5ca` to the selected row, `4px` meters, and the `15px` top weight distribution bar (Decisions 2, 3).
- **Slider-driven Symbol Inspector** in [symbol-inspector.tsx](../../apps/studio/src/studio-preview/symbol-inspector.tsx) and [symbols.css](../../apps/studio/src/studio-preview/symbols.css): rebuild `SymbolDetails` with the `.key` header (`38px` `SymbolGlyph` + tier/status subtitle), live `Weight` and `Clustering` `<input type="range">` sliders with green readouts, share/description sub-labels, and `Auto` (`.soft`) / `◆ Locked` (`.tick`) toggle pills (committing cleanly as one undoable gesture via `draft.beginEdit`), `Five matches` award row, and full-width primary `Find on reels →` and outline `Edit awards` buttons. Keep symbol rename, tier, enabled toggle, Bounded min/max fit bounds, and delete/remap references inside a collapsible secondary `"Symbol settings"` disclosure below the primary actions so default visual parity is exact and all existing authoring flows remain intact (Decisions 2, 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-symbols-preview.spec.ts studio-lines-journey.spec.ts`, testing slider drag + single undo/redo step, lock pill toggling, `Find on reels →` / `Edit awards` navigation, and advanced settings disclosure (rename, bounded fit bounds, delete/remap). Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/2.html` at `1280px` and `390px` in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 3: Reels mixed-length bank and right-rail strip inspector

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 16, 2026.

Mockup: [Reels mixed-length bank and inspector](mockups/studio-visual-fidelity/3.html)

**Outcome** The Reels tab matches `3.html` (`studio-game/4.html`, superseding `studio-game/3.html`) with clean header controls, active-column and matching-symbol visual cues, full-width center-stop scrubbing, and strip-length / rebuild controls portaled into the right `<aside>` without editing `symbol-inspector.tsx` or `lines-inspector.tsx` (Decisions 1, 2, 3).

**Changes for members** The Reels card opens directly with `Reel strips` and the `One reel` / `Move together` toggle in the header, shows a full-width stop scrubber beneath `↑` / `↓`, highlights the active reel column, matching symbols, and strip start seam (`━ Start of strip`), and moves strip length and `Rebuild this reel` out of a buried `<details>` block into the right-hand Inspector.

The slice covers:

- **Reels card header and bank** in [reels-editor.tsx](../../apps/studio/src/studio-preview/reels-editor.tsx) and [reels.css](../../apps/studio/src/studio-preview/reels.css): remove the extra `Draw source` dropdown above the card heading (relocating draw-source switching to a compact secondary disclosure in the Reels inspector so the card opens cleanly with `<h2>Reel strips</h2>` and right-aligned `.tiny` `One reel` / `Move together` buttons); move the full-width center-stop `<input type="range">` below the `↑` / `R# · Center stop X / N` / `↓` row; add active-column `#1a373d` (`.current`) tint, cyan `#53badd` inset ring (`.found`) on stops matching the selected symbol, `#ffbe72` top seam border (`.seam`), and the `━ Start of strip` legend note (Decisions 2, 3).
- **Right-rail Reels Inspector** via `<StageInspector>` in [reels-editor.tsx](../../apps/studio/src/studio-preview/reels-editor.tsx), [reel-inspector.tsx](../../apps/studio/src/studio-preview/reel-inspector.tsx), [reel-length-controls.tsx](../../apps/studio/src/studio-preview/reel-length-controls.tsx), and [reel-frequency-controls.tsx](../../apps/studio/src/studio-preview/reel-frequency-controls.tsx): render `Reel N`, `Strip length` input, and primary `Rebuild this reel` CTA at the top of the right `<aside>` (replacing the buried `<details>` container and showing the reel inspector even when a reel header is selected without a specific stop), format `Stops`, `Actual share`, and `Weight target` as clean key-value rows (replacing cramped `14 / 100` table cells), and restyle inspector actions into the mockup's stacked `.soft` / `.outline` / `.primary` buttons instead of up to 8 flat bordered buttons (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [reels.test.tsx](../../apps/studio/src/studio-preview/reels.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-reels-preview.spec.ts studio-lines-journey.spec.ts`, verifying independent and linked scrolling, seam indicator, mixed-length resize/rebuild, stop swap + undo/redo, and draw-source switching. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/3.html` at `1280px` and `390px` in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 4: Paytable matrix, pending banner, progression curve, and inspector

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 16, 2026.

Mockup: [Paytable matrix, curve, and inspector](mockups/studio-visual-fidelity/4.html)

**Outcome** The Paytable tab and its portaled inspector match `4.html`'s typography, header alignment, `#162b31` pending-change banner, matrix cell geometry, full-width progression curve, and `16px` inspector controls without touching `symbol-inspector.tsx` or `lines-inspector.tsx` (Decisions 1, 2, 3).

**Changes for members** The Paytable card shows an `18px` heading with right-aligned `× base wager`, cleaner cell spacing without dashed proposed-cell boxes, a styled `#162b31` banner around Apply/Cancel for pending proposals, a full-width progression curve with subtle gridlines, and larger `16px` inspector multiplier inputs with full-width stacked buttons.

The slice covers:

- **Paytable card header, matrix, pending banner, and curve** in [paytable.tsx](../../apps/studio/src/studio-preview/paytable.tsx) and [paytable.css](../../apps/studio/src/studio-preview/paytable.css): raise card `h2` to `18px` with right-aligned `× base wager`; remove the multi-line intro paragraph, standalone `Fit this paytable row` header button, and bottom `Default increment ×` form from the primary matrix surface (keeping row fitting and increment preference cleanly reachable in the inspector/disclosure); wrap Apply/Cancel pending actions in the `#162b31` `.pending` banner; increase cell vertical padding to `10px`; style proposed cells by text color only (removing dashed cell borders); and widen the progression curve SVG to full card width (removing the `30rem` cap) with `#354253` dashed gridlines (Decisions 2, 3).
- **Paytable Inspector** portaled via `<StageInspector>` in [paytable.tsx](../../apps/studio/src/studio-preview/paytable.tsx), [paytable-inspector.tsx](../../apps/studio/src/studio-preview/paytable-inspector.tsx), and [paytable.css](../../apps/studio/src/studio-preview/paytable.css): increase numeric multiplier input size to `16px`, arrange primary `Apply & lock` / outline lock toggle / `Find on reels →` as full-width stacked buttons, and style preferred award chips as compact `.tiny` buttons (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [paytable.test.tsx](../../apps/studio/src/studio-preview/paytable.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-symbols-preview.spec.ts studio-lines-journey.spec.ts`, verifying direct cell editing, pending proposal Apply/Cancel banner (including survival across stage switches), lock toggling, row fit, and undo/redo. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/4.html` at `1280px` and `390px` (default and pending-proposal states) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 5: Paylines overlay, thumbnails, and interactive Win Rules

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 16, 2026.

Mockup: [Paylines overlay and interactive Win Rules](mockups/studio-visual-fidelity/5.html)

**Outcome** Paylines and Win Rules match `5.html`, fixing the unreadable `"All"` paylines stroke tangle, restoring Payline header/inspector/thumbnail details, and replacing the static Win Rules trace list and readout with interactive `.ruleset` rule cards and an interactive `ScenarioInspector` portaled via `<StageInspector>` (Decisions 1, 2, 3).

**Changes for members** Overlaying all paylines dims inactive lines so the active payline stands out with a draw-in trace; payline headers show an inline `● Enabled` badge; thumbnails use zero-padded `01`–`20` numbers without an artificial scroll box; duplicate lines highlight in amber; and Win Rules puts the `"Test grid"` above clickable rule cards backed by interactive rule controls in the right-hand Inspector.

The slice covers:

- **Paylines board, `"All"` overlay, thumbnails, and inspector** in [paylines.tsx](../../apps/studio/src/studio-preview/paylines.tsx), [path-board.tsx](../../apps/studio/src/studio-preview/path-board.tsx), and [paths.css](../../apps/studio/src/studio-preview/paths.css): fix `"All"` overlay styling so inactive `<polyline>` paths render muted `#86b1c177` without drop-shadow while the active payline uses bright `#78f3d6` with a `.trace` draw-in animation (disabled under `prefers-reduced-motion`); add the inline `● Enabled` mint/gold status badge in the payline header; format thumbnail numbers as zero-padded `01`–`20`, remove the `17rem` scroll cap, highlight duplicate paylines in amber `#fcba71`, increase coverage heatmap counts to `18px`, and remove borders on the `36×36` paint buttons; portal `PathInspector` via `<StageInspector>` and add `Used by` / `Line wins ↗` navigation and bottom `Remove line` action (Decisions 1, 2, 3).
- **Win Rules interactive `.ruleset` cards and `ScenarioInspector`** in [lines-scenario.tsx](../../apps/studio/src/studio-preview/lines-scenario.tsx), [win-rules-editor.tsx](../../apps/studio/src/studio-preview/win-rules-editor.tsx), and [paths.css](../../apps/studio/src/studio-preview/paths.css): reorder Win Rules so `"Test grid"` (with `.eyebrow` label instead of `<small>`) and the interactive 5×3 test grid sit above clickable `.ruleset` rule cards rather than stacking `<WinRulesEditor>` forms above the grid; portal interactive rule controls inside `ScenarioInspector` via `<StageInspector>` instead of a static two-paragraph readout (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-paths-preview.spec.ts studio-lines-journey.spec.ts`, checking `"All"` overlay contrast, duplicate detection, paint/reshape/remove line + undo/redo, and interactive Win Rules rule editing + scenario grid evaluation. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/5.html` at `1280px` and `390px` (Paylines single, Paylines `"All"`, and Win Rules states) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 6: Features SVG flow diagram, option pills, numbered Rules, and Test replay

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 16, 2026.

Mockup: [Features flow diagram, Rules, and Test replay](mockups/studio-visual-fidelity/6.html)

**Outcome** The Features sub-view matches `6.html`, moving Properties into the shell's single right `<aside>` via `<StageInspector>`, rebuilding the Flow tab as an SVG-connected diagram, rebuilding Rules as numbered clickable cards, and rebuilding Test as an immediate interactive 5×3 replay (Decisions 1, 2, 3).

**Changes for members** Opening Features shows a clean SVG-connected flow diagram with curved return loops, symbol badges, and side tokens; Properties appear in the right-hand Inspector with instant option pills and a `Test round →` button; Rules display as clickable `01`–`05` cards; and the Test tab opens directly into a playable 5×3 round replay with a 3-KPI statebar and playback controls.

The slice covers:

- **Right-rail Properties inspector with option pills** in [feature-editor.tsx](../../apps/studio/src/studio-preview/feature-editor.tsx) and [features.css](../../apps/studio/src/studio-preview/features.css): move Properties out of the nested inline `3fr 2fr` card split into the shell's single right `<aside>` using `<StageInspector>`; replace raw number inputs + `Apply rule` with instant option pills (preserving custom value input when a draft holds a non-preset valid value), commit edits cleanly with undo/redo, and add the primary `Test round →` CTA (Decisions 1, 2, 3).
- **SVG Flow diagram and hover fix** in [feature-editor.tsx](../../apps/studio/src/studio-preview/feature-editor.tsx) and [features.css](../../apps/studio/src/studio-preview/features.css): replace the 8-row vertical Unicode `↓` grid with the mockup's SVG connector layer featuring curved return loops, arrowheads, animated dashes (honoring `prefers-reduced-motion`), `32×32` symbol badges, amber/lavender side tokens, and the compact `Round ends` pill; fix the hover rule in [features.css](../../apps/studio/src/studio-preview/features.css) that currently wipes out the Free Spins node's purple gradient with flat `#1e2e42` (Decisions 2, 3).
- **Numbered Rules cards and immediate Test replay** in [feature-editor.tsx](../../apps/studio/src/studio-preview/feature-editor.tsx), [feature-test.tsx](../../apps/studio/src/studio-preview/feature-test.tsx), [grid-effects-editor.tsx](../../apps/studio/src/studio-preview/grid-effects-editor.tsx), and [features.css](../../apps/studio/src/studio-preview/features.css): replace inline rule forms with clickable `01`–`05` numbered cards synchronized with the right-rail inspector; update the Test tab to open immediately with a playable 5×3 symbol replay grid, 3-KPI statebar, and playbar (stepping updates state without opening the phone modal sheet; custom seed entry stays cleanly accessible without blocking initial replay); and keep Grid Effects controls consistent with the updated card and button tokens (Decision 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-features-preview.spec.ts studio-grid-effects.spec.ts studio-feature-export.spec.ts`, verifying flow node selection, hover gradient preservation, option-pill edits + undo/redo, numbered Rules selection, immediate Test replay on desktop and phone, and Grid Effects compatibility. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/6.html` at `1280px` and `390px` (Flow, Rules, and Test tabs) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 7: Targets flush payout mix, sub-tabs, KPI strip, and dimmed-lock inspector

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 16, 2026.

Mockup: [Targets payout mix and inspector](mockups/studio-visual-fidelity/7.html)

**Outcome** The Targets stage matches `7.html`, removing the `8px` gap breaking flush payout rows, restoring sub-tabs and KPI hierarchy, fixing the locked Target Inspector layout jump, and aligning all Targets tokens and styling (Decisions 2, 3).

**Changes for members** Payout range rows sit flush with `1px` dividers; `Payout mix` and `Feature contributions` tabs appear above the KPI strip; the card header includes right-aligned `Whole round` and `Undo` controls with a mint/amber feedback banner at the bottom; and locking a bucket dims its inspector controls in place instead of collapsing them.

The slice covers:

- **Flush payout rows, sub-tabs, KPI strip, and feedback banner** in [live-mix-view.tsx](../../apps/studio/src/targets/live-mix-view.tsx), [live-mix.css](../../apps/studio/src/targets/live-mix.css), and [maximum-return-control.tsx](../../apps/studio/src/targets/maximum-return-control.tsx): remove the `8px` vertical grid gap separating bucket rows inside `.studio-preview-card` so rows sit flush with `1px` dividers; add `Payout mix` / `Feature contributions` sub-tabs; move `MaximumReturnControl` out from above the KPI strip (placing it cleanly below the primary mix card or inside a compact win-cap control so KPIs sit at the top as in `7.html`); add right-aligned `Whole round` / `Undo` controls on the card header (giving the card-header undo button `aria-label="Undo target edit"` so it displays `"Undo"` visually, satisfies WCAG Label in Name, and never collides with strict-mode queries for the header's exact `"Undo"` button); add the bottom `.feedback` mint/amber banner; align card padding (`13px`), hover background (`#283747`), and Chance-only column highlight on edits (Decisions 2, 3).
- **Stable dimmed-lock Target Inspector and round-partition tokens** in [live-mix-inspector.tsx](../../apps/studio/src/targets/live-mix-inspector.tsx), [live-mix.css](../../apps/studio/src/targets/live-mix.css), [round-partition-view.tsx](../../apps/studio/src/targets/round-partition-view.tsx), and [round-partition-view.css](../../apps/studio/src/targets/round-partition-view.css): keep the `Chance | RTP share` segmented toggle and `16px` numeric input mounted and dimmed (`opacity: 0.5`) when locked instead of unmounting them; remove the extra 3–4 row `<dl>` summary above controls; render change readouts in mint `#a6e4d7` with a `.line` divider and inline undo; style Lock with the `◆` glyph instead of a filled teal pill; and migrate [round-partition-view.css](../../apps/studio/src/targets/round-partition-view.css) from legacy `--color-line`/`rem` tokens to Studio 1.x preview tokens (Decisions 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [live-mix-preview.test.tsx](../../apps/studio/src/targets/live-mix-preview.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-targets-preview.spec.ts studio-round-targets.spec.ts studio-round-targets-active.spec.ts`, verifying exact target edits, locked dimming without layout shift, `Payout mix` / `Feature contributions` switching, maximum-return policy editing, and both header `"Undo"` and card `"Undo target edit"` without strict-mode collisions. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/7.html` at `1280px` and `390px` (unlocked, locked, and expanded exact payouts states) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 8: Optimize convergence chart, ranked candidates, and right-rail priorities inspector

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 16, 2026.

Mockup: [Optimize convergence, candidates, and priorities](mockups/studio-visual-fidelity/8.html)

**Outcome** The Optimize stage matches `8.html` (`studio-optimize/3.html`, superseding `studio-optimize/2.html`), moving `Priorities`, `Allowed changes`, `◆ Protected values`, and `Candidate changes` into the shell's right `<aside>`, fixing the convergence chart and `td:nth-child(3)` CSS bugs, and making full candidate rows selectable (Decisions 1, 2, 3).

**Changes for members** Optimize puts priority tuning and candidate diffs in the right-hand Inspector, draws multi-candidate convergence curves with circular markers and a `4px` progress meter, stops unintentionally highlighting every `Hit rate` cell in bold teal, makes entire candidate rows clickable with rounded selection highlights, and color-codes the four priority sliders and score bars.

The slice covers:

- **Right-rail Optimize Inspector** via `<StageInspector>` in [fit-view.tsx](../../apps/studio/src/studio-preview/fit-view.tsx) and [fit.css](../../apps/studio/src/studio-preview/fit.css): move `Priorities` (full-width 50/50 `Basic | Advanced` segmented switch and four per-objective colored range sliders: `#68e5ca` RTP, `#77c5fa` Hit rate, `#c1a3ff` Fewer edits, `#ffc17b` Diversity), `Allowed changes`, `◆ Protected values`, and `Candidate changes` (`white → teal` diffs instead of tinting both old and new values teal) out of the main column into the shell's single right `<aside>` (always mounted with tuning controls as default when no candidate is inspected) (Decisions 1, 2, 3).
- **Convergence chart rebuild and SVG dot fix** in [fit-view.tsx](../../apps/studio/src/studio-preview/fit-view.tsx) and [fit.css](../../apps/studio/src/studio-preview/fit.css): plot multi-candidate comparison traces alongside the target reference line, add the `4px` `.meter` progress bar and `Start X%` row, and eliminate `preserveAspectRatio="none"` vertical oval distortion on `<circle>` markers (using aspect-preserving coordinates or non-stretched marker rendering) (Decision 3).
- **Ranked candidates table and CSS bug fixes** in [fit-view.tsx](../../apps/studio/src/studio-preview/fit-view.tsx) and [fit.css](../../apps/studio/src/studio-preview/fit.css): remove the unintended `td:nth-child(3)` bold-teal highlight on `Hit rate`, make full candidate rows clickable with the rounded `#193337` active box (calling `openInspector()` on explicit row selection), restore `Compare candidates` section order matching `8.html`, and align priority score bars and legends (Decisions 2, 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-optimize-preview.spec.ts studio-full-workflow.spec.ts`, testing Basic/Advanced priority weight changes, candidate selection, convergence chart marker geometry, `◆ Protected values`, candidate apply + `Undo fit`, and phone modal Panels sheet inspector access. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/8.html` at `1280px` and `390px` (tuning and candidate inspection states) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 9: Generate vessels, separated Discovery history, and right-rail Bucket inspector

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1, generation-scale/3

Picked for a build by the user on Dec 16, 2026.

Mockup: [Generate vessels, Discovery history, and Bucket inspector](mockups/studio-visual-fidelity/9.html)

**Outcome** The Generate discovery workspace matches `9.html`, separating `Discovery history` into its own card, routing `Bucket inspector` into the shell's single right `<aside>`, fixing phone vessel wrapping for dynamic group counts and droplet pause behavior, and cleanly integrating `generation-scale/3`'s per-bucket retention cap and saturation indicators (Decisions 1, 2, 3).

**Changes for members** Up to six payout vessels stay on one row even on phones (scaling cleanly for fewer or paged larger group sets), show `✓ 100%` when full, pause droplets in place instead of vanishing, use compact `[↺] [1×] [Pause/Play]` header controls, separate `Discovery history` into a dedicated card below `#runbox`, and move the `Bucket inspector` (with `.mini` exact-payout progress bars) into the right-hand Inspector rail.

The slice covers:

- **Separated `#runbox` and `Discovery history` cards plus compact controls** in [generate.tsx](../../apps/studio/src/generation/generate.tsx), [discovery.tsx](../../apps/studio/src/generation/discovery.tsx), and [generation.css](../../apps/studio/src/generation/generation.css): move `Discovery history` into its own `.card.chart` below `#runbox` (keeping `PoolSummary`, `Shortfalls`, and budget/extension controls cleanly structured without cramming everything inside the glowing `#runbox`); replace the 4 verbose header buttons with compact `[↺] [1×] [Pause/Play]` controls; show `✓ 100%` on full vessels; set `.plot` columns dynamically via `--vessel-cols: Math.min(visibleGroups.length, 6)` with `repeat(var(--vessel-cols), minmax(0, 1fr))` so 6 vessels stay on one row on phones without wrapping 3+3, 2–5 groups fill evenly with no empty columns, and 7–12 paged groups wrap cleanly in rows of 6; pause droplets with `animation-play-state: paused` instead of `display: none` (still hidden under `prefers-reduced-motion`); use a single `1px` active vessel outline instead of a doubled `2px` border + box-shadow; and display `generation-scale/3`'s per-bucket retention cap and saturation state cleanly within the vessel/inspector copy (Decisions 2, 3).
- **Right-rail `Bucket inspector`** via `<StageInspector title="Bucket inspector">` in [generate.tsx](../../apps/studio/src/generation/generate.tsx) / [discovery.tsx](../../apps/studio/src/generation/discovery.tsx): always mount one `<StageInspector>` for Generate showing the selected bucket summary (or prompt state before a run exists) and `ExactOutcomes` list with `.mini` progress bars for each exact payout and the `View target →` outline button, calling `openInspector()` when a vessel is tapped (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [discovery.test.tsx](../../apps/studio/src/generation/discovery.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-live-generation.spec.ts studio-generation-service.spec.ts`, verifying phone vessel layouts with 4, 6, 9, and 12 payout groups at `390px` and `320px`, pause droplet freeze, `✓ 100%` state, bucket saturation display from `generation-scale/3`, separated Discovery history card, and right-rail Bucket inspector on desktop and phone. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/9.html` at `1280px` and `390px` in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 10: Generate Pattern Weight Inspector and Discovery/Shortfall tabs

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 9

Picked for a build by the user on Dec 16, 2026.

Mockup: [Generate Pattern Weight Inspector](mockups/studio-visual-fidelity/10.html)

**Outcome** The Generate stage completes visual parity with `10.html`, adding `Discovery` / `Shortfall` sub-tabs, the top status banner, updating the history card heading to `"Original discovery run"`, and rebuilding `WeightInspector` around stacked `.wband` color bars, colored-dot `.wslider` range sliders, clickable `.wpayout` cards, and a primary `Save as new result` CTA (Decisions 1, 2, 3).

**Changes for members** Generate separates `Discovery` and `Shortfall` into clean sub-tabs with a top status banner, and the Pattern Weight Inspector replaces checkboxes and raw number inputs with a stacked color share bar, colored-dot range sliders, clickable payout cards with `4px` bars and `Weighted`/`Unsaved mix` tags, `‹ All payouts` + inline payout selector, and a primary `Save as new result` button.

The slice covers:

- **Sub-tabs, status banner, and single Generate `<StageInspector>` coordination** in [generate.tsx](../../apps/studio/src/generation/generate.tsx), [discovery.tsx](../../apps/studio/src/generation/discovery.tsx), and [generation.css](../../apps/studio/src/generation/generation.css): add `Discovery` / `Shortfall` (and Pattern Weights / Pool impact) sub-tabs plus the `.statusG` / `.fullG` status banner matching `10.html`, update the history card heading to `"Original discovery run"` per `10.html`, and switch Generate's single `<StageInspector>` cleanly between `Bucket inspector` (Discovery/Shortfall) and `Pool impact` (Pattern Weights) so two `<StageInspector>` instances are never mounted simultaneously (Decisions 1, 2, 3).
- **Pattern Weight Inspector visual rebuild** in [weight-inspector.tsx](../../apps/studio/src/generation/weight-inspector.tsx), [diversity-panel.tsx](../../apps/studio/src/generation/diversity-panel.tsx), and [generation.css](../../apps/studio/src/generation/generation.css): render clickable `.wpayout` cards with `4px` share bars and `Weighted` / `Unsaved mix` tags; on payout detail, render `‹ All payouts` back button + inline payout `<select>`, the `.wband` stacked color bar, colored-dot `.wslider` range sliders synced to exact rational pattern pins (preserving exact verification and diversity-fit controls), right-rail `Pool impact` content inside Generate's single `<StageInspector>`, and primary `.studio-preview-primary` styling on `Save as new result` (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [weight-inspector.test.tsx](../../apps/studio/src/generation/weight-inspector.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-diversity-fitting.spec.ts studio-generation-service.spec.ts`, verifying pattern slider adjustments, pin/unpin, exact mix verification, `Save as new result`, Discovery/Shortfall sub-tabs, and single-inspector switching without double-portaling. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/10.html` at `1280px` and `390px` (All payouts, Pattern detail, and Shortfall views) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 11: Analyze single right-rail inspector, Overview, Distribution, and Sessions

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 16, 2026.

Mockup: [Analyze Overview, Distribution, and Sessions](mockups/studio-visual-fidelity/11.html)

**Outcome** The Analyze stage eliminates its double right-hand sidebar, replaces the tall provenance block with a compact header, and aligns Overview, Distribution, Range Inspector, and Sessions with `11.html` using the standard `300px` desktop right rail (Decisions 1, 2, 3).

**Changes for members** Analyze renders one contextual right-hand Inspector rail (`Range inspector` / `Session replay`) instead of two sidebars, opens KPIs directly beneath a compact header row, adds mint `.call` insight boxes, the `Natural to final` table, clickable Range Inspector payout cards with `.mini` bars and `All payouts →`, consistent bar-chart colors at `133px` height, and a borderless Sessions chart with a gold `r=5` replay dot.

The slice covers:

- **Single right-rail inspector and compact header** in [view.tsx](../../apps/studio/src/analysis/view.tsx), [analyze.tsx](../../apps/studio/src/analysis/analyze.tsx), and [analysis.css](../../apps/studio/src/analysis/analysis.css): remove the internal duplicate `<aside>` from `AnalysisReport` and always mount Analyze's single `<StageInspector>` (using the standard `300px` desktop rail matching `11.html`, displaying an empty/prompt state before a run loads, `Range inspector` on Overview/Distribution, and `Session replay` on Sessions); replace the tall multi-paragraph `.analysis-evidence` provenance card above KPIs with the compact single-row header (placing extended run digest / provenance metadata in a clean expandable disclosure so nothing is lost while KPIs rise to the top) (Decisions 1, 2, 3).
- **Overview, Distribution, and Range Inspector fidelity** in [view.tsx](../../apps/studio/src/analysis/view.tsx) and [analysis.css](../../apps/studio/src/analysis/analysis.css): add the mint `.call` insight callout boxes, the `Natural to final` summary card, and clickable `.exact` payout cards with `.mini` bars and `All payouts →` in the Range Inspector; unify series hex colors between distribution bars and tables; restore `133px` bar pair height; and call `openInspector()` when a payout range bar or row is tapped (Decisions 2, 3).
- **Sessions visual alignment** in [sampling-view.tsx](../../apps/studio/src/analysis/sampling-view.tsx) and [analysis.css](../../apps/studio/src/analysis/analysis.css): remove the outer chart border box on the Sessions trace, style the active replay cursor dot as gold `#ffc172` with `r=5` and `#0a161c` stroke, add the path draw animation (honoring `prefers-reduced-motion`), and render Session replay details inside Analyze's `<StageInspector title="Session replay">` (scrubbing the session slider updates state without opening the phone modal sheet) (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [evidence.test.tsx](../../apps/studio/src/analysis/evidence.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-analysis.spec.ts studio-lines-journey.spec.ts`, verifying zero duplicate sidebars at `1280px`, `900px`, `768px`, and `390px`, Range Inspector click-through, and Sessions scrubbing/resampling on desktop and phone. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/11.html` at `1280px`, `768px`, and `390px` (Overview, Distribution, and Sessions views) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 12: Analyze grouped navigation, Convergence, Breakdowns, and Experiments visuals

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 11

Picked for a build by the user on Dec 16, 2026.

Mockup: [Analyze grouped navigation, Convergence, Breakdowns, and Experiments](mockups/studio-visual-fidelity/12.html)

**Outcome** Analyze adopts `12.html`'s grouped 9-view navigation (`180px` left rail + `235px` narrow right rail at `>= 1040px`, 3-column horizontal nav grid below `1040px`, phone nav adjustments at `<= 600px`) and rebuilds `Convergence`, `Symbols & lines`, `Features`, `Pool diversity`, `Compare runs`, and `Parameter sweep` with their approved SVG charts, stacked bars, payline heatmap, and fixed Experiments breakpoint (Decisions 1, 2, 3).

**Changes for members** Wide desktops (`>= 1040px`) display Analyze's 9 views in a `180px` grouped left rail paired with a `235px` contextual Inspector rail, collapsing cleanly to a 3-column horizontal nav grid on tablets; Convergence draws a shaded lavender confidence polygon with labeled axes and checkpoint dots; Breakdowns replace plain bullet lists with stacked bars, symbol glyphs, a 5×3 payline heatmap, a 4-KPI Features grid, and a Pool diversity `.formula` box; Compare runs and Parameter sweep show paired delta bars and an interactive sweep line chart; and Experiments span full content width cleanly across `1024px–1199px`.

The slice covers:

- **Grouped navigation layout and `1040px` / `600px` responsive breakpoints** in [view.tsx](../../apps/studio/src/analysis/view.tsx), [analysis.css](../../apps/studio/src/analysis/analysis.css), and [experiments.css](../../apps/studio/src/analysis/experiments.css): switch Analyze's `<StageInspector>` to `width="narrow"` (`235px` at `@media (min-width: 1040px)`) paired with the `180px` grouped left rail (`.anav.grouped`), copying `12.html`'s exact `@media (min-width: 1040px)` desktop breakpoint, 3-column horizontal `.anav` grid below `1040px`, and `@media (max-width: 600px)` phone nav rules; align `experiments.css` to the same `1040px` breakpoint (eliminating the `64rem` vs `75rem` mismatch that squeezed Experiments between `1024px` and `1199px`) (Decisions 1, 2, 3).
- **Convergence chart rebuild** in [sampling-view.tsx](../../apps/studio/src/analysis/sampling-view.tsx) and [analysis.css](../../apps/studio/src/analysis/analysis.css): replace vertical error bars with the shaded `#ab97f82c` confidence polygon, Y/X axis labels, target line, and checkpoint dots synced to the sample-size slider and right-rail inspector (Decision 3).
- **Breakdowns visual rebuild** in [breakdown-view.tsx](../../apps/studio/src/analysis/breakdown-view.tsx) and [analysis.css](../../apps/studio/src/analysis/analysis.css): replace plain `<ul>` lists with `Symbols & lines` stacked bars, `SymbolGlyph` icons, and a 5×3 payline contribution heatmap; fix `Features` to render its 4 KPIs in a balanced grid (not 4 items in 3 columns) with visual contribution bars and right-rail feature breakdown; and add visual bars plus the `.formula` box to `Pool diversity` (Decisions 1, 2, 3).
- **Experiments visual rebuild** in [compare-runs.tsx](../../apps/studio/src/analysis/compare-runs.tsx), [parameter-sweep.tsx](../../apps/studio/src/analysis/parameter-sweep.tsx), and [experiments.css](../../apps/studio/src/analysis/experiments.css): add `Where return changed` paired comparison bars and signed delta coloring to `Compare runs` and add the interactive sweep line chart and parameter slider to `Parameter sweep` (Decisions 2, 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-analysis.spec.ts studio-sweep.spec.ts`, adding explicit viewport assertions at `1030px` (horizontal 3-column nav), `1040px` and `1100px` (`180px` left rail + `235px` right rail, Experiments spanning full content track without squeeze), and `390px`/`600px`, plus checks for Convergence confidence polygon, Breakdowns reconciliation totals, Compare runs, and Parameter sweep. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/12.html` at `1280px`, `1040px`, `1030px`, and `390px` (Convergence, Breakdowns, Compare runs, Parameter sweep) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 13: Export single right-rail settings, Readiness split, `{ }` Package cards, and SVG Round Replay

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 16, 2026.

Mockup: [Export Readiness, Package cards, and Round Replay](mockups/studio-visual-fidelity/13.html)

**Outcome** The Export stage matches `13.html`, eliminating its double right-hand sidebar, removing the two stacked toolbar cards, splitting Readiness from Verification, replacing `<select>` dropdowns with clickable `{ }` file cards and numbered replay events, rendering an SVG 5×3 Round Replay grid, and fixing the disabled download button width bug (Decisions 1, 2, 3).

**Changes for members** Export uses one right-hand rail for `Export settings` and Round Replay's `Event inspector` (including the JSON payload), starts with a lightweight borderless run/tab top row, displays status headings (`Verified` / `Incomplete` / `Invalid`) in a dedicated Readiness card separate from Verification, lists package files as clickable purple `{ }` cards, replays rounds on an SVG symbol 5×3 grid with numbered `01`/`02` event buttons and a primary `Next →` button, and keeps the download button full-width even when disabled.

The slice covers:

- **Single right-rail Export settings & Event inspector plus lightweight top row** in [export.tsx](../../apps/studio/src/export/export.tsx) and [export.css](../../apps/studio/src/export/export.css): remove the internal duplicate `<aside>` and always mount Export's single `<StageInspector>` (showing a select-run prompt when no run is selected, `Export settings` on Readiness/Package, and `Event inspector` + JSON payload on Round replay); keep `kind`, `options`, and selected file/event state in `Export` above `<StageInspector>` so closing the rail or phone sheet preserves selections; replace the two heavy stacked toolbar cards with the lightweight borderless `.top` row for run selector, view tabs, and compact digests; hide native radio circles inside `.studio-export-choice` cards (retaining full keyboard and screen-reader radio semantics), add `.line` dividers and `.note`/`.warn` callouts, and fix [export.css](../../apps/studio/src/export/export.css) so `width: 100%` applies to the download button whether enabled or disabled (Decisions 1, 2, 3).
- **Split Readiness and Verification cards** in [export.tsx](../../apps/studio/src/export/export.tsx) and [export.css](../../apps/studio/src/export/export.css): replace the hardcoded `<h2>Readiness</h2>` merged card with a dedicated status card displaying `Verified`, `Incomplete`, or `Invalid` plus the bottom `Inspect package →` / `Review missing seeds →` action, followed by a separate `Verification` card for expandable evidence checks (Decisions 2, 3).
- **Clickable `{ }` Package file cards and SVG Round Replay** in [export.tsx](../../apps/studio/src/export/export.tsx), [round.tsx](../../apps/studio/src/export/round.tsx), and [export.css](../../apps/studio/src/export/export.css): replace the Package `<select>` with clickable file cards featuring purple `{ }` JSON badges; rebuild Round Replay with a 5×3 SVG `SymbolGlyph` grid highlighting winning cells (instead of raw strings + `"Win"` text), numbered `01`/`02` event stream buttons (instead of a `<select>`), primary `.studio-preview-primary` `Next →` button (updating the active event without opening the phone modal sheet so phone users can step smoothly, while tapping an explicit `"Inspect event"` / event button opens the phone sheet to inspect JSON), and right-rail JSON payload inspection (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-lines-journey.spec.ts studio-feature-export.spec.ts`, verifying single right-rail settings/event inspector on desktop and phone, disabled download button width stability, Readiness/Verification split, Package `{ }` file inspection, Round Replay `Next →` stepping on phones without modal lockup, SVG symbol rendering, and verified archive download/reopen checks. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/13.html` at `1280px` and `390px` (Readiness, Package, and Round Replay views) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

## Considered and set aside

- **Splitting into 15 slices (one per historical study HTML):** `studio-game/3.html` and `studio-optimize/2.html` were intermediate design studies fully superseded by `studio-game/4.html` and `studio-optimize/3.html`. Building the intermediate visuals only to rewrite them in the next PR would add churn with no member benefit.
- **Combining all Game sub-views or all Analyze views into single monolithic slices:** Game spans four distinct editors (`Symbols`, `Reels`, `Paytable`, `Paylines & Win Rules`) and Analyze spans nine views across five source files. Keeping them as focused slices with disjoint file ownership keeps each PR reviewable, unlocks parallel builds after Slice 1, and preserves crisp 1-to-1 mockup verification.
- **Lifting all stage UI state (Analyze reports, Export readiness, Fit sessions, Live generation) into `StudioDraft`:** Putting ephemeral server responses and view selections into `StudioDraft` would bloat draft state and couple unrelated stages. Per-stage persistent `<StageInspector>` portals inside `StudioShell` achieve a single right `<aside>` across desktop and phone while keeping stage state local and preserving pending edits across stage switches.

## Risks

- **Header crowding at `1100px` condensed and `320px` phone widths:** Adding compact draft controls alongside `studio-navigation/4`'s inline stage tabs and utility panels risks wrapping or horizontal overflow. Slice 1 follows approved R1 ([1.html](mockups/studio-visual-fidelity/1.html), Decision 6), collapsing Undo/Redo/Draft to 32px icon controls at `>= 1100px` condensed and using a single `Draft` sheet trigger on `<= 640px` phones, verified with explicit `1100px` (40-char name + 5 panels) and `320px` zero-overflow assertions.
- **E2E selector churn when moving `Overview` first and relocating `Save draft` / `History`:** Seventeen Studio 1.x Playwright specs invoke `Undo`, `Redo`, `Save draft`, `Saved history`, or assume `Symbols` is the initial Game tab, including `narrow-phone` journeys where controls move into the phone Draft sheet. Slice 1 keeps exact accessible button names, adds shared Playwright helpers, and updates all affected specs in the same PR so CI stays green.
- **Overlap with in-flight work (`studio-navigation/4`, `generation-scale/3`, PR #231):** Slice 1 explicitly depends on `studio-navigation/4` and Slice 9 explicitly depends on `generation-scale/3` so neither collides with running builds; Slice 1 will also rebase onto PR #231 if it merges first.
- **Loss of persisted controls that mockups omit:** Mockups are illustrative and omit advanced settings like bounded fit min/max, symbol delete/remap, draw-source selection, paytable increment, and full provenance digests. Every slice explicitly keeps those controls reachable via compact secondary disclosures rather than deleting them.
