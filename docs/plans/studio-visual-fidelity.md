# Studio 1.x visual fidelity

**Status:** proposed

Proposed on Dec 16, 2026 from the Studio 1.x visual audit against the 15 approved Studio 1.x HTML mockups (`41b4a86:docs/plans/mockups/`). No slices are authorized yet.

[Planning index](../plans.md) · [Studio navigation](studio-navigation.md) · [Studio shell](studio-shell.md) · [Large-scale Lines generation](generation-scale.md)

**Goal** Bring Studio 1.x into full visual fidelity with the 15 approved HTML mockups across the shell and all six stages—eliminating double sidebars and inline inspector cramping, restoring mockup typography and borderless button hierarchy, rebuilding downgraded charts and diagrams, moving draft controls cleanly into the header top right, and fixing every audited CSS and responsive layout defect without losing any persisted authoring, math, verification, or accessibility capability.

## Why

A side-by-side audit of the 15 approved Studio 1.x HTML mockups (at commit `41b4a86`) against `apps/studio/src/` found that most visual divergence comes from five shared architectural and CSS mismatches rather than isolated styling bugs:

1. **Right-hand `<aside>` rail miswiring across five stages:** [StudioShell](../../apps/studio/src/studio-preview/shell.tsx) keeps a `300px` utility panel open on desktop while Analyze ([view.tsx](../../apps/studio/src/analysis/view.tsx)) and Export ([export.tsx](../../apps/studio/src/export/export.tsx)) render a second `<aside>` inside the main column, squeezing charts and tables. Meanwhile [LinesInspector](../../apps/studio/src/studio-preview/lines-inspector.tsx) lacks branches for Optimize, Features, and Generate, leaving the right rail stuck on the Game inspector while those stages cram their inspectors inline into the main card.
2. **Global button chrome and missing `.soft` hierarchy:** [shell.css](../../apps/studio/src/studio-preview/shell.css) applies `border: 1px solid var(--preview-control)` to all buttons and defines no `.soft` utility, making secondary actions look boxed and heavy compared to the mockups' borderless base buttons, borderless `.soft` (`#203b3d` / `#68e5ca`) secondary emphasis, and opt-in `.outline` (`1px solid #364557`).
3. **Interactive visuals downgraded to forms, `<select>`s, and plain lists:** Features flow diagram, Generate pattern weights, Analyze convergence/breakdowns/experiments, Export package contents, and Export round replay were implemented as raw forms, dropdowns, or text tables instead of the approved SVG diagrams, stacked bars, colored sliders, `{ }` file cards, and SVG symbol grids.
4. **Extra chrome strips and cards pushing primary visuals down:** A full-width `.studio-preview-toolbar` bar below the hero on every stage plus extra cards above primary content in Reels, Targets, Analyze, and Export push core canvases below the fold.
5. **Typography and localized CSS bugs:** [shell.css](../../apps/studio/src/studio-preview/shell.css) overrides `--font-sans` (`Inter Variable`) with `system-ui`, and localized bugs break flush Targets rows (`8px` gap), Optimize candidate tables (`td:nth-child(3)` bold-teal `Hit rate`) and convergence dots (`preserveAspectRatio="none"` oval stretch), Paylines `"All"` overlays (uniform bright stroke tangle), Free Spins node hover (wiping out purple gradient), Generate phone vessels (wrapping 3+3), Analyze Experiments at `1024px–1199px` (`64rem` vs `75rem` grid squeeze), and disabled Export download buttons (shrinking width).

**Work in flight:** [studio-navigation/4](studio-navigation.md#slice-4-compact-studio-1x-header-and-phone-stage-toolbar) (PR #230, `in progress`) owns the Studio 1.x `>= 1100px` single-row condensed desktop header, `<= 640px` phone top bar, retracting bottom stage toolbar, and modal Panels sheet. [generation-scale/3](generation-scale.md#slice-3-studio-500k10k-budgets-validators-and-bucket-saturation-ui) (`in progress`) owns the 500k/10k budgets, validators, and bucket saturation UI in `apps/studio/src/generation/`. Open PR #231 (`dh/make-v1-default-landing`) touches `host.tsx`, `entry.ts`, and `shell.css` to make Studio 1.x the default landing; Slice 1 reconciles cleanly with its landed base.

## Decisions

1. **Single right-hand `<aside>` rail for all inspectors:** Render every stage's contextual inspector inside the shell's single right-hand `<aside>` on desktop (and its modal Panels sheet on phones), never inline inside the main card and never doubled alongside the shell utility panel. Move Optimize, Features, and Generate inspectors into that rail and route Analyze and Export inspectors through it (Dec 16, 2026).
2. **Mockup CSS and typography by default:** Restore `var(--font-sans, system-ui)` (`Inter Variable`) inside `.studio-preview`, make base buttons borderless with borderless `.soft` secondary emphasis and opt-in `.outline` in [shell.css](../../apps/studio/src/studio-preview/shell.css), and copy approved mockup CSS values closely (Dec 16, 2026).
3. **Full visual rebuilds plus every audited quick win:** Rebuild downgraded stage visuals (Game Overview 5×3 grid, Symbols slider inspector, Win Rules interactive cards, Features SVG flow + option pills + numbered Rules + immediate Test replay, Generate separated Discovery history + Pattern Weights stacked bar and colored sliders, Analyze Convergence confidence polygon + Breakdown/Experiment charts + `.call` insights, Export `{ }` file cards + SVG Round Replay) and fix all audited CSS/layout bugs (Dec 16, 2026).
4. **Compact Draft controls in the header top right:** Remove the full-width `.studio-preview-toolbar` strip below the hero and move Undo, Redo, History, Save, and Named Revisions into compact controls in the header top right without losing any existing functionality (Dec 16, 2026).
5. **Coordinate with `studio-navigation/4` (PR #230):** Layer Slice 1's header top-right draft controls and single right-rail contract cleanly on top of `studio-navigation/4`'s `>= 1100px` condensed header and `<= 640px` phone top bar/modal sheet with an explicit dependency on `studio-navigation/4`, while keeping non-overlapping stage slices parallelizable after Slice 1 (Dec 16, 2026).

## Proposed architecture and shared contracts

Merging this plan adopts the following shared contracts so stage slices can develop in parallel with non-overlapping file ownership after Slice 1 lands:

- **Single right-rail `<StageInspector>` slot:** Slice 1 adds a scoped context and `<StageInspector>` portal component ([inspector-slot.tsx](../../apps/studio/src/studio-preview/inspector-slot.tsx)) hosted inside `StudioShell`'s single `<aside id="studio-utility-panel">` (desktop `> 640px`) and `PhonePanelsSheet` body (phone `<= 640px`) whenever `panel === "inspector"`.
  - *Active-stage ownership:* `StudioShell` wraps each stage editor in a scoped provider carrying `active={id === stage}` and `openInspector()` so hidden `<Activity mode="hidden">` stages never hijack the rail.
  - *Metadata and fallback:* `<StageInspector title={...} width={"default" | "narrow"}>` sets the rail eyebrow heading (e.g., `"Bucket inspector"`, `"Range inspector"`, `"Export settings"`, `"Event inspector"`, `"Candidate A"`) and optional desktop rail width (`--studio-inspector-width`: `300px` default, `235px` for Analyze's `"narrow"` 3-column layout, `218px` at `641px–899px`). While the active stage mounts `<StageInspector>`, `StudioShell` hides the fallback `LinesInspector`. Switching to `Preview` (or another registered utility panel) replaces the rail content cleanly without doubling.
  - *State durability invariant:* Any state that affects the main canvas (selected bucket/range/payout/candidate/node, Export `kind`/`options`, Optimize weights/scope) stays owned by the stage component above `<StageInspector>`, never inside inspector-only child state, so closing the desktop aside, switching utility panels, or dismissing the phone modal sheet never loses stage state.
  - *Pending-edit guard:* Because the portal mounts inside `desktopPanelRef` / `phoneSheetBodyRef`, `StudioShell`'s existing pending-edit focus detection and dismissal lock apply automatically to portaled inspectors.
- **Header top-right draft controls contract:** Slice 1 replaces `.studio-preview-toolbar` with compact header controls:
  - At desktop rest (`>= 641px`): compact `Undo` and `Redo` icon buttons (preserving exact accessible names `"Undo"` and `"Redo"` with tooltips) plus a compact `Draft` / save-status menu trigger (showing dirty/conflict state) opening a Radix Dialog/Popover that houses the `History` revision list (`#studio-draft-history`), `Save draft` / `Draft name` / conflict recovery, `Saved history` (Named revisions, Fork, Share, Compare/Adopt, Run history), `Open another Lines draft`, and `PersonalLibrary`.
  - At condensed desktop (`>= 1100px`): `Undo`, `Redo`, and `Draft` sit as compact `36px` icon controls beside the utility panel buttons and icon-only Help/Return so the entire single-row ~44 px header fits at `1100px` with a 40-character game name and five utility panels without horizontal overflow.
  - At phone (`<= 640px`): a single `44px` `Draft` icon trigger (with dirty/conflict dot) joins `Panels`, `Help`, and `Return` in PR #230's single-row phone top bar, opening a modal bottom sheet/popover with `Undo`, `Redo`, `History`, `Save draft`, `Saved history`, and `PersonalLibrary` so the top bar never wraps or clips at `320px`.
- **Preserving richer persisted capabilities without visual bloat:** Several current views expose persisted controls that go beyond the illustrative mockups (e.g., symbol rename/tier/enable/delete/bounded fit permissions, draw source toggle, paytable default increment, generation budget form and `generation-scale/3` per-bucket saturation, full Analysis provenance metadata). Each slice places those controls in compact secondary disclosures or header triggers so the default visual matches its approved mockup closely while keeping every persisted workflow and keyboard/screen-reader flow intact.
- **Cumulative mockup mapping:** Of the 15 approved mockups at `41b4a86`, `studio-game/4.html` is a direct cumulative superset of `studio-game/3.html` and `studio-optimize/3.html` is a direct cumulative superset of `studio-optimize/2.html`. The 13 slices below map 1-to-1 to the 13 canonical approved mockups committed under `docs/plans/mockups/studio-visual-fidelity/<slice-id>.html`. In Slice 1, [studio-navigation/4](studio-navigation.md#slice-4-compact-studio-1x-header-and-phone-stage-toolbar) governs the condensed desktop header, phone top bar, retracting bottom stage toolbar, and modal Panels sheet, and Decision 4 governs header top-right draft controls; every other layout, typography, color, and spacing rule follows `1.html`.
- **Parallel integration:** After Slice 1 lands, Slices 2, 3, 4, 5, 6, 7, 8, 9 (also waiting on `generation-scale/3`), 11, and 13 touch disjoint component and CSS files and can run in parallel. Slice 10 follows Slice 9, and Slice 12 follows Slice 11.

## Slices

### Slice 1: Shell foundation, right-rail inspector slot, header draft controls, and Game Overview

- **Status:** proposed
- **Depends on:** studio-navigation/4

Mockup: [Shell foundation and Game Overview](mockups/studio-visual-fidelity/1.html)

**Outcome** Studio 1.x adopts the mockup typography, borderless button hierarchy, single right-rail `<StageInspector>` portal contract, compact top-right draft controls, enriched status footer, phone Game sub-tab grid, and the Game `Overview` 5×3 interactive symbol grid on top of `studio-navigation/4` (Decisions 1, 2, 3, 4, 5).

**Changes for members** The full-width draft toolbar strip below the hero disappears, restoring clean vertical breathing room; Undo, Redo, History, Save, and Named Revisions move into compact controls in the top-right header; `Inter Variable` typography and borderless/soft button hierarchy apply across the workspace; the status footer shows Target RTP and Hit rate; phone Game sub-tabs align in a neat 3-column grid; and the Game stage opens with an interactive 5×3 `Overview` symbol grid and `Shuffle grid` button.

The slice covers:

- **Typography and button baseline** in [shell.css](../../apps/studio/src/studio-preview/shell.css): restore `font-family: var(--font-sans, system-ui)` inside `.studio-preview`; make base `:where(.studio-preview) button` borderless (`border: 0`), add `.studio-preview-soft` (`background: var(--preview-accent-soft); color: var(--preview-accent); border: 0`) and opt-in `.studio-preview-outline` (`border: 1px solid var(--preview-control)`), and align workspace layout geometry (`218px` inspector rail `< 900px`, `300px` rail with `padding: 22px; gap: 20px` at `>= 900px`, plus `--studio-inspector-width` override for narrow rails) (Decision 2).
- **Single right-rail `<StageInspector>` slot** in new [inspector-slot.tsx](../../apps/studio/src/studio-preview/inspector-slot.tsx) and [shell.tsx](../../apps/studio/src/studio-preview/shell.tsx): mount one scoped portal host inside desktop `<aside id="studio-utility-panel">` and phone `PhonePanelsSheet` body when `panel === "inspector"`, enforce active-stage-only portaling across `<Activity>` views, support custom eyebrow `title` and `width="narrow"` (`235px` desktop), hide fallback `LinesInspector` when a stage portals its own inspector, expose `openInspector()`, and preserve pending-edit dismissal locks (Decision 1).
- **Compact top-right draft controls** in [shell.tsx](../../apps/studio/src/studio-preview/shell.tsx), [shell.css](../../apps/studio/src/studio-preview/shell.css), [icons.tsx](../../apps/studio/src/studio-preview/icons.tsx), [host.tsx](../../apps/studio/src/studio-preview/host.tsx), [saved-history.tsx](../../apps/studio/src/studio-preview/saved-history.tsx), and [saved-history.css](../../apps/studio/src/studio-preview/saved-history.css): remove `.studio-preview-toolbar` below `.studio-preview-hero`; move Undo, Redo, History, Save, conflict recovery, Named Revisions, Fork/Share/Adopt, Open another draft, and PersonalLibrary into compact top-right header controls that condense cleanly at `>= 1100px` without overflow (even with a 40-char game name and 5 utility panels) and stay single-row on `<= 640px` phones down to `320px` (Decisions 4, 5).
- **Status footer metrics** in [registry.ts](../../apps/studio/src/studio-preview/registry.ts), [production.ts](../../apps/studio/src/studio-preview/production.ts), and [shell.tsx](../../apps/studio/src/studio-preview/shell.tsx): add an optional `footerSummary?: (draft: StudioDraft<Draft>) => { targetRtp?: string; hitRate?: string }` hook on `StudioRegistry` so `DraftStatus` displays live `Target RTP` and `Hit rate` alongside save/stale badges (Decision 3).
- **Game `Overview` sub-tab and phone sub-tab grid** in [lines-game-view.ts](../../apps/studio/src/studio-preview/lines-game-view.ts), [symbols-library.tsx](../../apps/studio/src/studio-preview/symbols-library.tsx), and [symbols.css](../../apps/studio/src/studio-preview/symbols.css): add `"Overview"` as the first Game sub-tab rendering the 5×3 `.grid` (`90px` tiles `>= 900px`, `aspect-ratio: 1.23` below, gradient `#223247 → #17212e`, `#304056` border, `#1b393d` / `#68e5ca` selected tile) with `SymbolGlyph`, `"5 × 3 · N lines"` header readout, `"Select a symbol to inspect it"`, and soft `"Shuffle grid"` button; switch phone Game sub-tabs (`<= 640px`) from ragged `flex-wrap` to a clean `repeat(3, minmax(0, 1fr))` grid (Decisions 2, 3).

**Verify** Add unit tests in [shell.test.tsx](../../apps/studio/src/studio-preview/shell.test.tsx) covering `<StageInspector>` active-stage isolation, `width="narrow"`, panel switching without doubling, phone modal sheet portaling, pending-edit lock on portaled controls, `footerSummary` hook, and header draft controls across desktop rest, condensed `1100px`, and phone `320px`. Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-shell.spec.ts studio-saved-history.spec.ts studio-library.spec.ts studio-symbols-preview.spec.ts studio-lines-journey.spec.ts`, updating selectors where `Overview` is the default Game sub-tab or where Save/History opens from the header control. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/1.html` (and `studio-navigation/4.html` for header/phone states) at `1280px`, `1100px` condensed, `768px`, `390px`, and `320px` in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 2: Symbols library and slider-driven inspector

- **Status:** proposed
- **Depends on:** Slice 1

Mockup: [Symbols library and slider-driven inspector](mockups/studio-visual-fidelity/2.html)

**Outcome** The Symbols view and its right-rail inspector match `2.html`'s compact visual hierarchy—replacing the multi-field inspector form with live `Weight` and `Clustering` range sliders, lock pills, and rounded selected rows while keeping advanced symbol properties reachable (Decisions 2, 3).

**Changes for members** Selecting a symbol opens a compact inspector with a `38px` symbol glyph header, direct `Weight` and `Clustering` range sliders with green readouts and `Auto`/`◆ Locked` pills, a `Five matches` summary, and full-width `Find on reels →` and `Edit awards` actions; symbol rows gain rounded selection highlights and balanced column widths.

The slice covers:

- **Symbol library list** in [symbols-library.tsx](../../apps/studio/src/studio-preview/symbols-library.tsx) and [symbols.css](../../apps/studio/src/studio-preview/symbols.css): convert the symbol rows from `<table>` cells to semantic `1.3fr 1fr 1fr .68fr` grid row buttons matching `2.html`, applying `border-radius: 5px` and `#192e36` / `inset 2px 0 #68e5ca` to the selected row, `4px` meters, and the `15px` top weight distribution bar (Decisions 2, 3).
- **Slider-driven Symbol Inspector** in [symbol-inspector.tsx](../../apps/studio/src/studio-preview/symbol-inspector.tsx) and [symbols.css](../../apps/studio/src/studio-preview/symbols.css): rebuild the primary inspector view with the `.key` header (`38px` `SymbolGlyph` + tier/status subtitle), live `Weight` and `Clustering` `<input type="range">` sliders with green readouts, share/description sub-labels, and `Auto` (`.soft`) / `◆ Locked` (`.tick`) toggle pills (committing cleanly as one undoable gesture via `draft.beginEdit`), `Five matches` award row, and full-width primary `Find on reels →` and outline `Edit awards` buttons. Keep symbol rename, tier, enabled toggle, Bounded min/max fit bounds, and delete/remap references inside a collapsible secondary `"Symbol settings"` disclosure below the primary actions so default visual parity is exact and all existing authoring flows remain intact (Decisions 2, 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-symbols-preview.spec.ts studio-lines-journey.spec.ts`, testing slider drag + single undo/redo step, lock pill toggling, `Find on reels →` / `Edit awards` navigation, and advanced settings disclosure (rename, bounded fit bounds, delete/remap). Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/2.html` at `1280px` and `390px` in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 3: Reels mixed-length bank and right-rail strip inspector

- **Status:** proposed
- **Depends on:** Slice 1

Mockup: [Reels mixed-length bank and inspector](mockups/studio-visual-fidelity/3.html)

**Outcome** The Reels tab matches `3.html` (`studio-game/4.html`, superseding `studio-game/3.html`) with clean header controls, active-column and matching-symbol visual cues, full-width center-stop scrubbing, and strip-length / rebuild controls in the right `<aside>` (Decisions 1, 2, 3).

**Changes for members** The Reels card opens directly with `Reel strips` and the `One reel` / `Move together` toggle in the header, shows a full-width stop scrubber beneath `↑` / `↓`, highlights the active reel column, matching symbols, and strip start seam (`━ Start of strip`), and moves strip length and `Rebuild this reel` out of a buried `<details>` block into the right-hand Inspector.

The slice covers:

- **Reels card header and bank** in [reels-editor.tsx](../../apps/studio/src/studio-preview/reels-editor.tsx) and [reels.css](../../apps/studio/src/studio-preview/reels.css): remove the extra `Draw source` dropdown above the card heading (relocating draw-source switching to a compact secondary disclosure in the Reels inspector so the card opens cleanly with `<h2>Reel strips</h2>` and right-aligned `.tiny` `One reel` / `Move together` buttons); move the full-width center-stop `<input type="range">` below the `↑` / `R# · Center stop X / N` / `↓` row; add active-column `#1a373d` (`.current`) tint, cyan `#53badd` inset ring (`.found`) on stops matching the selected symbol, `#ffbe72` top seam border (`.seam`), and the `━ Start of strip` legend note (Decisions 2, 3).
- **Right-rail Reels Inspector** via `<StageInspector>` in [reels-editor.tsx](../../apps/studio/src/studio-preview/reels-editor.tsx), [reel-inspector.tsx](../../apps/studio/src/studio-preview/reel-inspector.tsx), [reel-length-controls.tsx](../../apps/studio/src/studio-preview/reel-length-controls.tsx), and [reel-frequency-controls.tsx](../../apps/studio/src/studio-preview/reel-frequency-controls.tsx): render `Reel N`, `Strip length` input, and primary `Rebuild this reel` CTA at the top of the right `<aside>` (replacing the buried `<details>` container and showing the reel inspector even when a reel header is selected without a specific stop), format `Stops`, `Actual share`, and `Weight target` as clean key-value rows (replacing cramped `14 / 100` table cells), and restyle inspector actions into the mockup's stacked `.soft` / `.outline` / `.primary` buttons instead of up to 8 flat bordered buttons (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [reels.test.tsx](../../apps/studio/src/studio-preview/reels.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-reels-preview.spec.ts studio-lines-journey.spec.ts`, verifying independent and linked scrolling, seam indicator, mixed-length resize/rebuild, stop swap + undo/redo, and draw-source switching. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/3.html` at `1280px` and `390px` in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 4: Paytable matrix, pending banner, progression curve, and inspector

- **Status:** proposed
- **Depends on:** Slice 1

Mockup: [Paytable matrix, curve, and inspector](mockups/studio-visual-fidelity/4.html)

**Outcome** The Paytable tab and inspector match `4.html`'s typography, header alignment, `#162b31` pending-change banner, matrix cell geometry, full-width progression curve, and `16px` inspector controls (Decisions 1, 2, 3).

**Changes for members** The Paytable card shows an `18px` heading with right-aligned `× base wager`, cleaner cell spacing without dashed proposed-cell boxes, a styled `#162b31` banner around Apply/Cancel for pending proposals, a full-width progression curve with subtle gridlines, and larger `16px` inspector multiplier inputs with full-width stacked buttons.

The slice covers:

- **Paytable card header, matrix, pending banner, and curve** in [paytable.tsx](../../apps/studio/src/studio-preview/paytable.tsx) and [paytable.css](../../apps/studio/src/studio-preview/paytable.css): raise card `h2` to `18px` with right-aligned `× base wager`; remove the multi-line intro paragraph, standalone `Fit this paytable row` header button, and bottom `Default increment ×` form from the primary matrix surface (keeping row fitting and increment preference cleanly reachable in the inspector/disclosure); wrap Apply/Cancel pending actions in the `#162b31` `.pending` banner; increase cell vertical padding to `10px`; style proposed cells by text color only (removing dashed cell borders); and widen the progression curve SVG to full card width (removing the `30rem` cap) with `#354253` dashed gridlines (Decisions 2, 3).
- **Paytable Inspector** in [paytable-inspector.tsx](../../apps/studio/src/studio-preview/paytable-inspector.tsx) and [paytable.css](../../apps/studio/src/studio-preview/paytable.css) (portaled via `<StageInspector>` when Paytable is active): increase numeric multiplier input size to `16px`, arrange primary `Apply & lock` / outline lock toggle / `Find on reels →` as full-width stacked buttons, and style preferred award chips as compact `.tiny` buttons (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [paytable.test.tsx](../../apps/studio/src/studio-preview/paytable.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-symbols-preview.spec.ts studio-lines-journey.spec.ts`, verifying direct cell editing, pending proposal Apply/Cancel banner, lock toggling, row fit, and undo/redo. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/4.html` at `1280px` and `390px` (default and pending-proposal states) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 5: Paylines overlay, thumbnails, and interactive Win Rules

- **Status:** proposed
- **Depends on:** Slice 1

Mockup: [Paylines overlay and interactive Win Rules](mockups/studio-visual-fidelity/5.html)

**Outcome** Paylines and Win Rules match `5.html`, fixing the unreadable `"All"` paylines stroke tangle, restoring Payline header/inspector/thumbnail details, and replacing the static Win Rules trace list and readout with interactive `.ruleset` rule cards and an interactive `ScenarioInspector` (Decisions 1, 2, 3).

**Changes for members** Overlaying all paylines dims inactive lines so the active payline stands out with a draw-in trace; payline headers show an inline `● Enabled` badge; thumbnails use zero-padded `01`–`20` numbers without an artificial scroll box; duplicate lines highlight in amber; and Win Rules puts the `"Test grid"` above clickable rule cards backed by interactive rule controls in the right-hand Inspector.

The slice covers:

- **Paylines board, `"All"` overlay, thumbnails, and inspector** in [paylines.tsx](../../apps/studio/src/studio-preview/paylines.tsx), [path-board.tsx](../../apps/studio/src/studio-preview/path-board.tsx), and [paths.css](../../apps/studio/src/studio-preview/paths.css): fix `"All"` overlay styling so inactive `<polyline>` paths render muted `#86b1c177` without drop-shadow while the active payline uses bright `#78f3d6` with a `.trace` draw-in animation (disabled under `prefers-reduced-motion`); add the inline `● Enabled` mint/gold status badge in the payline header; format thumbnail numbers as zero-padded `01`–`20`, remove the `17rem` scroll cap, highlight duplicate paylines in amber `#fcba71`, increase coverage heatmap counts to `18px`, and remove borders on the `36×36` paint buttons; add `Used by` / `Line wins ↗` navigation and bottom `Remove line` action to `PathInspector` (Decisions 1, 2, 3).
- **Win Rules interactive `.ruleset` cards and `ScenarioInspector`** in [lines-scenario.tsx](../../apps/studio/src/studio-preview/lines-scenario.tsx), [win-rules-editor.tsx](../../apps/studio/src/studio-preview/win-rules-editor.tsx), and [paths.css](../../apps/studio/src/studio-preview/paths.css): reorder Win Rules so `"Test grid"` (with `.eyebrow` label instead of `<small>`) and the interactive 5×3 test grid sit above clickable `.ruleset` rule cards rather than stacking `<WinRulesEditor>` forms above the grid; wire selecting a rule card to interactive controls inside `ScenarioInspector` in the right `<aside>` instead of a static two-paragraph readout (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-paths-preview.spec.ts studio-lines-journey.spec.ts`, checking `"All"` overlay contrast, duplicate detection, paint/reshape/remove line + undo/redo, and interactive Win Rules rule editing + scenario grid evaluation. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/5.html` at `1280px` and `390px` (Paylines single, Paylines `"All"`, and Win Rules states) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 6: Features SVG flow diagram, option pills, numbered Rules, and Test replay

- **Status:** proposed
- **Depends on:** Slice 1

Mockup: [Features flow diagram, Rules, and Test replay](mockups/studio-visual-fidelity/6.html)

**Outcome** The Features sub-view matches `6.html`, moving Properties into the shell's single right `<aside>` via `<StageInspector>`, rebuilding the Flow tab as an SVG-connected diagram, rebuilding Rules as numbered clickable cards, and rebuilding Test as an immediate interactive 5×3 replay (Decisions 1, 2, 3).

**Changes for members** Opening Features shows a clean SVG-connected flow diagram with curved return loops, symbol badges, and side tokens; Properties appear in the right-hand Inspector with instant option pills and a `Test round →` button; Rules display as clickable `01`–`05` cards; and the Test tab opens directly into a playable 5×3 round replay with a 3-KPI statebar and playback controls.

The slice covers:

- **Right-rail Properties inspector with option pills** in [feature-editor.tsx](../../apps/studio/src/studio-preview/feature-editor.tsx) and [features.css](../../apps/studio/src/studio-preview/features.css): move Properties out of the nested inline `3fr 2fr` card split into the shell's single right `<aside>` using `<StageInspector>`; replace raw number inputs + `Apply rule` with instant option pills (preserving custom value input when a draft holds a non-preset valid value), commit edits cleanly with undo/redo, and add the primary `Test round →` CTA (Decisions 1, 2, 3).
- **SVG Flow diagram and hover fix** in [feature-editor.tsx](../../apps/studio/src/studio-preview/feature-editor.tsx) and [features.css](../../apps/studio/src/studio-preview/features.css): replace the 8-row vertical Unicode `↓` grid with the mockup's SVG connector layer featuring curved return loops, arrowheads, animated dashes (honoring `prefers-reduced-motion`), `32×32` symbol badges, amber/lavender side tokens, and the compact `Round ends` pill; fix the hover rule in [features.css](../../apps/studio/src/studio-preview/features.css) that currently wipes out the Free Spins node's purple gradient with flat `#1e2e42` (Decisions 2, 3).
- **Numbered Rules cards and immediate Test replay** in [feature-editor.tsx](../../apps/studio/src/studio-preview/feature-editor.tsx), [feature-test.tsx](../../apps/studio/src/studio-preview/feature-test.tsx), [grid-effects-editor.tsx](../../apps/studio/src/studio-preview/grid-effects-editor.tsx), and [features.css](../../apps/studio/src/studio-preview/features.css): replace inline rule forms with clickable `01`–`05` numbered cards synchronized with the right-rail inspector; update the Test tab to open immediately with a playable 5×3 symbol replay grid, 3-KPI statebar, and playbar (keeping custom seed entry cleanly accessible without blocking initial replay); and keep Grid Effects controls consistent with the updated card and button tokens (Decision 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-features-preview.spec.ts studio-grid-effects.spec.ts studio-feature-export.spec.ts`, verifying flow node selection, hover gradient preservation, option-pill edits + undo/redo, numbered Rules selection, immediate Test replay, and Grid Effects compatibility. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/6.html` at `1280px` and `390px` (Flow, Rules, and Test tabs) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 7: Targets flush payout mix, sub-tabs, KPI strip, and dimmed-lock inspector

- **Status:** proposed
- **Depends on:** Slice 1

Mockup: [Targets payout mix and inspector](mockups/studio-visual-fidelity/7.html)

**Outcome** The Targets stage matches `7.html`, removing the `8px` gap breaking flush payout rows, restoring sub-tabs and KPI hierarchy, fixing the locked Target Inspector layout jump, and aligning all Targets tokens and styling (Decisions 2, 3).

**Changes for members** Payout range rows sit flush with `1px` dividers; `Payout mix` and `Feature contributions` tabs appear above the KPI strip; the card header includes right-aligned `Whole round` and `Undo` controls with a mint/amber feedback banner at the bottom; and locking a bucket dims its inspector controls in place instead of collapsing them.

The slice covers:

- **Flush payout rows, sub-tabs, KPI strip, and feedback banner** in [live-mix-view.tsx](../../apps/studio/src/targets/live-mix-view.tsx), [live-mix.css](../../apps/studio/src/targets/live-mix.css), and [maximum-return-control.tsx](../../apps/studio/src/targets/maximum-return-control.tsx): remove the `8px` vertical grid gap separating bucket rows inside `.studio-preview-card` so rows sit flush with `1px` dividers; add `Payout mix` / `Feature contributions` sub-tabs; move `MaximumReturnControl` out from above the KPI strip (placing it cleanly below the primary mix card or inside a compact win-cap control so KPIs sit at the top as in `7.html`); add right-aligned `Whole round` / `Undo` controls on the card header; add the bottom `.feedback` mint/amber banner; align card padding (`13px`), hover background (`#283747`), and Chance-only column highlight on edits (Decisions 2, 3).
- **Stable dimmed-lock Target Inspector and round-partition tokens** in [live-mix-inspector.tsx](../../apps/studio/src/targets/live-mix-inspector.tsx), [live-mix.css](../../apps/studio/src/targets/live-mix.css), [round-partition-view.tsx](../../apps/studio/src/targets/round-partition-view.tsx), and [round-partition-view.css](../../apps/studio/src/targets/round-partition-view.css): keep the `Chance | RTP share` segmented toggle and `16px` numeric input mounted and dimmed (`opacity: 0.5`) when locked instead of unmounting them; remove the extra 3–4 row `<dl>` summary above controls; render change readouts in mint `#a6e4d7` with a `.line` divider and inline undo; style Lock with the `◆` glyph instead of a filled teal pill; and migrate [round-partition-view.css](../../apps/studio/src/targets/round-partition-view.css) from legacy `--color-line`/`rem` tokens to Studio 1.x preview tokens (Decisions 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [live-mix-preview.test.tsx](../../apps/studio/src/targets/live-mix-preview.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-targets-preview.spec.ts studio-round-targets.spec.ts studio-round-targets-active.spec.ts`, verifying exact target edits, locked dimming without layout shift, `Payout mix` / `Feature contributions` switching, maximum-return policy editing, and undo/redo. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/7.html` at `1280px` and `390px` (unlocked, locked, and expanded exact payouts states) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 8: Optimize convergence chart, ranked candidates, and right-rail priorities inspector

- **Status:** proposed
- **Depends on:** Slice 1

Mockup: [Optimize convergence, candidates, and priorities](mockups/studio-visual-fidelity/8.html)

**Outcome** The Optimize stage matches `8.html` (`studio-optimize/3.html`, superseding `studio-optimize/2.html`), moving `Priorities`, `Allowed changes`, `◆ Protected values`, and `Candidate changes` into the shell's right `<aside>`, fixing the convergence chart and `td:nth-child(3)` CSS bugs, and making full candidate rows selectable (Decisions 1, 2, 3).

**Changes for members** Optimize puts priority tuning and candidate diffs in the right-hand Inspector, draws multi-candidate convergence curves with circular markers and a `4px` progress meter, stops unintentionally highlighting every `Hit rate` cell in bold teal, makes entire candidate rows clickable with rounded selection highlights, and color-codes the four priority sliders and score bars.

The slice covers:

- **Right-rail Optimize Inspector** via `<StageInspector>` in [fit-view.tsx](../../apps/studio/src/studio-preview/fit-view.tsx) and [fit.css](../../apps/studio/src/studio-preview/fit.css): move `Priorities` (full-width 50/50 `Basic | Advanced` segmented switch and four per-objective colored range sliders: `#68e5ca` RTP, `#77c5fa` Hit rate, `#c1a3ff` Fewer edits, `#ffc17b` Diversity), `Allowed changes`, `◆ Protected values`, and `Candidate changes` (`white → teal` diffs instead of tinting both old and new values teal) out of the main column into the shell's single right `<aside>` (Decisions 1, 2, 3).
- **Convergence chart rebuild and SVG dot fix** in [fit-view.tsx](../../apps/studio/src/studio-preview/fit-view.tsx) and [fit.css](../../apps/studio/src/studio-preview/fit.css): plot multi-candidate comparison traces alongside the target reference line, add the `4px` `.meter` progress bar and `Start X%` row, and eliminate `preserveAspectRatio="none"` vertical oval distortion on `<circle>` markers (using aspect-preserving coordinates or non-stretched marker rendering) (Decision 3).
- **Ranked candidates table and CSS bug fixes** in [fit-view.tsx](../../apps/studio/src/studio-preview/fit-view.tsx) and [fit.css](../../apps/studio/src/studio-preview/fit.css): remove the unintended `td:nth-child(3)` bold-teal highlight on `Hit rate`, make full candidate rows clickable with the rounded `#193337` active box, restore `Compare candidates` section order matching `8.html`, and align priority score bars and legends (Decisions 2, 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-optimize-preview.spec.ts studio-full-workflow.spec.ts`, testing Basic/Advanced priority weight changes, candidate selection, convergence chart marker geometry, `◆ Protected values`, candidate apply + `Undo fit`, and phone modal Panels sheet inspector access. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/8.html` at `1280px` and `390px` (tuning and candidate inspection states) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 9: Generate vessels, separated Discovery history, and right-rail Bucket inspector

- **Status:** proposed
- **Depends on:** Slice 1, generation-scale/3

Mockup: [Generate vessels, Discovery history, and Bucket inspector](mockups/studio-visual-fidelity/9.html)

**Outcome** The Generate discovery workspace matches `9.html`, separating `Discovery history` into its own card, routing `Bucket inspector` into the shell's single right `<aside>`, fixing phone vessel wrapping and droplet pause behavior, and cleanly integrating `generation-scale/3`'s per-bucket retention cap and saturation indicators (Decisions 1, 2, 3).

**Changes for members** All six payout vessels stay on one row even on phones, show `✓ 100%` when full, pause droplets in place instead of vanishing, use compact `[↺] [1×] [Pause/Play]` header controls, separate `Discovery history` into a dedicated card below `#runbox`, and move the `Bucket inspector` (with `.mini` exact-payout progress bars) into the right-hand Inspector rail.

The slice covers:

- **Separated `#runbox` and `Discovery history` cards plus compact controls** in [generate.tsx](../../apps/studio/src/generation/generate.tsx), [discovery.tsx](../../apps/studio/src/generation/discovery.tsx), and [generation.css](../../apps/studio/src/generation/generation.css): move `Discovery history` into its own `.card.chart` below `#runbox` (keeping `PoolSummary`, `Shortfalls`, and budget/extension controls cleanly structured without cramming everything inside the glowing `#runbox`); replace the 4 verbose header buttons with compact `[↺] [1×] [Pause/Play]` controls; show `✓ 100%` on full vessels; fix `.plot` to `repeat(6, minmax(0, 1fr))` on phones so all 6 vessels remain on one row; pause droplets with `animation-play-state: paused` instead of `display: none` (still hidden under `prefers-reduced-motion`); use a single `1px` active vessel outline instead of a doubled `2px` border + box-shadow; and display `generation-scale/3`'s per-bucket retention cap and saturation state cleanly within the vessel/inspector copy (Decisions 2, 3).
- **Right-rail `Bucket inspector`** via `<StageInspector title="Bucket inspector">` in [discovery.tsx](../../apps/studio/src/generation/discovery.tsx): move the selected bucket summary and `ExactOutcomes` list into the shell's single right `<aside>`, adding `.mini` progress bars for each exact payout and the `View target →` outline button (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [discovery.test.tsx](../../apps/studio/src/generation/discovery.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-live-generation.spec.ts studio-generation-service.spec.ts`, verifying 6-vessel single-row phone layout (`390px` and `320px`), pause droplet freeze, `✓ 100%` state, bucket saturation display from `generation-scale/3`, separated Discovery history card, and right-rail Bucket inspector on desktop and phone. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/9.html` at `1280px` and `390px` in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 10: Generate Pattern Weight Inspector and Discovery/Shortfall tabs

- **Status:** proposed
- **Depends on:** Slice 9

Mockup: [Generate Pattern Weight Inspector](mockups/studio-visual-fidelity/10.html)

**Outcome** The Generate stage completes visual parity with `10.html`, adding `Discovery` / `Shortfall` sub-tabs, the top status banner, and rebuilding `WeightInspector` around stacked `.wband` color bars, colored-dot `.wslider` range sliders, clickable `.wpayout` cards, and a primary `Save as new result` CTA (Decisions 1, 2, 3).

**Changes for members** Generate separates `Discovery` and `Shortfall` into clean sub-tabs with a top status banner, and the Pattern Weight Inspector replaces checkboxes and raw number inputs with a stacked color share bar, colored-dot range sliders, clickable payout cards with `4px` bars and `Weighted`/`Unsaved mix` tags, `‹ All payouts` + inline payout selector, and a primary `Save as new result` button.

The slice covers:

- **Sub-tabs and status banner** in [generate.tsx](../../apps/studio/src/generation/generate.tsx) and [generation.css](../../apps/studio/src/generation/generation.css): add `Discovery` / `Shortfall` (and Pattern Weights / Pool impact) sub-tabs plus the `.statusG` / `.fullG` status banner matching `10.html` (Decisions 2, 3).
- **Pattern Weight Inspector visual rebuild** in [weight-inspector.tsx](../../apps/studio/src/generation/weight-inspector.tsx), [diversity-panel.tsx](../../apps/studio/src/generation/diversity-panel.tsx), and [generation.css](../../apps/studio/src/generation/generation.css): render clickable `.wpayout` cards with `4px` share bars and `Weighted` / `Unsaved mix` tags; on payout detail, render `‹ All payouts` back button + inline payout `<select>`, the `.wband` stacked color bar, colored-dot `.wslider` range sliders synced to exact rational pattern pins (preserving exact verification and diversity-fit controls), right-rail Pool impact inspector via `<StageInspector>`, and primary `.studio-preview-primary` styling on `Save as new result` (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [weight-inspector.test.tsx](../../apps/studio/src/generation/weight-inspector.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-diversity-fitting.spec.ts studio-generation-service.spec.ts`, verifying pattern slider adjustments, pin/unpin, exact mix verification, `Save as new result`, and Discovery/Shortfall sub-tabs. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/10.html` at `1280px` and `390px` (All payouts, Pattern detail, and Shortfall views) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 11: Analyze single right-rail inspector, Overview, Distribution, and Sessions

- **Status:** proposed
- **Depends on:** Slice 1

Mockup: [Analyze Overview, Distribution, and Sessions](mockups/studio-visual-fidelity/11.html)

**Outcome** The Analyze stage eliminates its double right-hand sidebar, replaces the tall provenance block with a compact header, aligns Overview, Distribution, Range Inspector, and Sessions with `11.html`, and fixes tablet navigation collapse (Decisions 1, 2, 3).

**Changes for members** Analyze renders one `235px` contextual right-hand Inspector rail (`Range inspector` / `Session replay`) instead of two sidebars, opens KPIs directly beneath a compact header row, adds mint `.call` insight boxes, the `Natural to final` table, clickable Range Inspector payout cards with `.mini` bars and `All payouts →`, consistent bar-chart colors at `133px` height, a borderless Sessions chart with a gold `r=5` replay dot, and a 3-column horizontal nav grid on tablets (`641px–1023px`).

The slice covers:

- **Single `235px` right-rail inspector and compact header** in [view.tsx](../../apps/studio/src/analysis/view.tsx), [analyze.tsx](../../apps/studio/src/analysis/analyze.tsx), and [analysis.css](../../apps/studio/src/analysis/analysis.css): remove the internal duplicate `<aside>` from `AnalysisReport` and portal `Range inspector` / `Session replay` through `<StageInspector width="narrow">` (`235px` desktop); replace the tall multi-paragraph `.analysis-evidence` provenance card above KPIs with the compact single-row header (placing extended run digest / provenance metadata in a clean expandable disclosure so nothing is lost while KPIs rise to the top) (Decisions 1, 2, 3).
- **Overview, Distribution, and Range Inspector fidelity** in [view.tsx](../../apps/studio/src/analysis/view.tsx) and [analysis.css](../../apps/studio/src/analysis/analysis.css): add the mint `.call` insight callout boxes, the `Natural to final` summary card, and clickable `.exact` payout cards with `.mini` bars and `All payouts →` in the Range Inspector; unify series hex colors between distribution bars and tables; restore `133px` bar pair height; and render the left navigation as a 3-column horizontal grid at `641px–1023px` instead of a vertical stack (Decisions 2, 3).
- **Sessions visual alignment** in [sampling-view.tsx](../../apps/studio/src/analysis/sampling-view.tsx) and [analysis.css](../../apps/studio/src/analysis/analysis.css): remove the outer chart border box on the Sessions trace, style the active replay cursor dot as gold `#ffc172` with `r=5` and `#0a161c` stroke, add the path draw animation (honoring `prefers-reduced-motion`), and portal Session replay details into `<StageInspector width="narrow" title="Session replay">` (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check`, unit tests in [evidence.test.tsx](../../apps/studio/src/analysis/evidence.test.tsx), and `corepack pnpm exec nx run studio:e2e -- studio-analysis.spec.ts studio-lines-journey.spec.ts`, verifying zero duplicate sidebars at `1280px`, `1024px`, `768px`, and `390px`, Range Inspector click-through, Sessions scrubbing/resampling, and tablet 3-column nav. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/11.html` at `1280px`, `768px`, and `390px` (Overview, Distribution, and Sessions views) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 12: Analyze Convergence, Breakdowns, and Experiments visuals

- **Status:** proposed
- **Depends on:** Slice 11

Mockup: [Analyze Convergence, Breakdowns, and Experiments](mockups/studio-visual-fidelity/12.html)

**Outcome** The remaining Analyze views (`Convergence`, `Symbols & lines`, `Features`, `Pool diversity`, `Compare runs`, and `Parameter sweep`) match `12.html`'s rich SVG charts, stacked bars, payline heatmap, and responsive grid without the `1024px–1199px` Experiments squeeze bug (Decisions 1, 2, 3).

**Changes for members** Convergence draws a shaded lavender confidence polygon with labeled axes and checkpoint dots; Breakdowns replace plain bullet lists with stacked bars, symbol glyphs, a 5×3 payline heatmap, a 4-KPI Features grid, and a Pool diversity `.formula` box; Compare runs and Parameter sweep show paired delta bars and an interactive sweep line chart; and Experiments span full content width cleanly across `1024px–1199px`.

The slice covers:

- **Convergence chart rebuild** in [sampling-view.tsx](../../apps/studio/src/analysis/sampling-view.tsx) and [analysis.css](../../apps/studio/src/analysis/analysis.css): replace vertical error bars with the shaded `#ab97f82c` confidence polygon, Y/X axis labels, target line, and checkpoint dots synced to the sample-size slider and right-rail inspector (Decision 3).
- **Breakdowns visual rebuild** in [breakdown-view.tsx](../../apps/studio/src/analysis/breakdown-view.tsx) and [analysis.css](../../apps/studio/src/analysis/analysis.css): replace plain `<ul>` lists with `Symbols & lines` stacked bars, `SymbolGlyph` icons, and a 5×3 payline contribution heatmap; fix `Features` to render its 4 KPIs in a balanced grid (not 4 items in 3 columns) with visual contribution bars and right-rail feature breakdown; and add visual bars plus the `.formula` box to `Pool diversity` (Decisions 1, 2, 3).
- **Experiments visual rebuild and `1024px–1199px` grid fix** in [compare-runs.tsx](../../apps/studio/src/analysis/compare-runs.tsx), [parameter-sweep.tsx](../../apps/studio/src/analysis/parameter-sweep.tsx), and [experiments.css](../../apps/studio/src/analysis/experiments.css): add `Where return changed` paired comparison bars and signed delta coloring to `Compare runs`; add the interactive sweep line chart and parameter slider to `Parameter sweep`; and align the `experiments.css` column-span breakpoint with `analysis.css` (`64rem` / `1024px` instead of `75rem` / `1200px`) so Experiments never squeeze into the middle column between `1024px` and `1199px` (Decisions 2, 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-analysis.spec.ts studio-sweep.spec.ts`, adding explicit viewport assertions at `1100px` (`1024px–1199px` range) verifying Experiments span the full content track without horizontal squeeze, plus checks for Convergence confidence polygon, Breakdowns reconciliation totals, Compare runs, and Parameter sweep. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/12.html` at `1280px`, `1100px`, and `390px` (Convergence, Breakdowns, Compare runs, Parameter sweep) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

### Slice 13: Export single right-rail settings, Readiness split, `{ }` Package cards, and SVG Round Replay

- **Status:** proposed
- **Depends on:** Slice 1

Mockup: [Export Readiness, Package cards, and Round Replay](mockups/studio-visual-fidelity/13.html)

**Outcome** The Export stage matches `13.html`, eliminating its double right-hand sidebar, removing the two stacked toolbar cards, splitting Readiness from Verification, replacing `<select>` dropdowns with clickable `{ }` file cards and numbered replay events, rendering an SVG 5×3 Round Replay grid, and fixing the disabled download button width bug (Decisions 1, 2, 3).

**Changes for members** Export uses one right-hand rail for `Export settings` and Round Replay's `Event inspector` (including the JSON payload), starts with a lightweight borderless run/tab top row, displays status headings (`Verified` / `Incomplete` / `Invalid`) in a dedicated Readiness card separate from Verification, lists package files as clickable purple `{ }` cards, replays rounds on an SVG symbol 5×3 grid with numbered `01`/`02` event buttons and a primary `Next →` button, and keeps the download button full-width even when disabled.

The slice covers:

- **Single right-rail Export settings & Event inspector plus lightweight top row** in [export.tsx](../../apps/studio/src/export/export.tsx) and [export.css](../../apps/studio/src/export/export.css): remove the internal duplicate `<aside>` and portal `Export settings` (on Readiness/Package) or `Event inspector` + JSON payload (on Round replay) through `<StageInspector>`; replace the two heavy stacked toolbar cards with the lightweight borderless `.top` row for run selector, view tabs, and compact digests; hide native radio circles inside `.studio-export-choice` cards (retaining full keyboard and screen-reader radio semantics), add `.line` dividers and `.note`/`.warn` callouts, and fix [export.css](../../apps/studio/src/export/export.css) so `width: 100%` applies to the download button whether enabled or disabled (Decisions 1, 2, 3).
- **Split Readiness and Verification cards** in [export.tsx](../../apps/studio/src/export/export.tsx) and [export.css](../../apps/studio/src/export/export.css): replace the hardcoded `<h2>Readiness</h2>` merged card with a dedicated status card displaying `Verified`, `Incomplete`, or `Invalid` plus the bottom `Inspect package →` / `Review missing seeds →` action, followed by a separate `Verification` card for expandable evidence checks (Decisions 2, 3).
- **Clickable `{ }` Package file cards and SVG Round Replay** in [export.tsx](../../apps/studio/src/export/export.tsx), [round.tsx](../../apps/studio/src/export/round.tsx), and [export.css](../../apps/studio/src/export/export.css): replace the Package `<select>` with clickable file cards featuring purple `{ }` JSON badges; rebuild Round Replay with a 5×3 SVG `SymbolGlyph` grid highlighting winning cells (instead of raw strings + `"Win"` text), numbered `01`/`02` event stream buttons (instead of a `<select>`), primary `.studio-preview-primary` `Next →` button, and right-rail JSON payload inspection (Decisions 1, 2, 3).

**Verify** Run `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- studio-lines-journey.spec.ts studio-feature-export.spec.ts`, verifying single right-rail settings/event inspector on desktop and phone, disabled download button width stability, Readiness/Verification split, Package `{ }` file inspection, Round Replay stepping with SVG symbols, and verified archive download/reopen checks. Include side-by-side captures of Studio vs `mockups/studio-visual-fidelity/13.html` at `1280px` and `390px` (Readiness, Package, and Round Replay views) in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).

## Considered and set aside

- **Splitting into 15 slices (one per historical study HTML):** `studio-game/3.html` and `studio-optimize/2.html` were intermediate design studies fully superseded by `studio-game/4.html` and `studio-optimize/3.html`. Building the intermediate visuals only to rewrite them in the next PR would add churn with no member benefit.
- **Combining all Game sub-views or all Analyze views into single monolithic slices:** Game spans four distinct editors (`Symbols`, `Reels`, `Paytable`, `Paylines & Win Rules`) and Analyze spans nine views across five source files. Keeping them as focused slices with disjoint file ownership keeps each PR reviewable, unlocks parallel builds after Slice 1, and preserves crisp 1-to-1 mockup verification.
- **Lifting all stage UI state (Analyze reports, Export readiness, Fit sessions, Live generation) into `StudioDraft`:** Putting ephemeral server responses and view selections into `StudioDraft` would bloat draft state and couple unrelated stages. A scoped `<StageInspector>` portal inside `StudioShell` achieves a single right `<aside>` across desktop and phone while keeping stage state local.

## Risks

- **Header crowding at `1100px` condensed and `320px` phone widths:** Adding compact draft controls alongside PR #230's inline stage tabs and utility panels risks wrapping or horizontal overflow. Slice 1 mitigates this by collapsing Undo/Redo/Draft to compact icon controls at `>= 1100px` condensed and using a single `Draft` sheet/popover trigger on `<= 640px` phones, verified with explicit `1100px` (40-char name + 5 panels) and `320px` overflow assertions.
- **E2E selector churn when moving `Overview` first and relocating `Save draft` / `History`:** Existing Studio 1.x Playwright specs assume `Symbols` is the initial Game tab and click `Save draft` / `Saved history` inline below the hero. Slice 1 keeps exact accessible button names (`Undo`, `Redo`, `Save draft`, `Saved history`) and updates affected specs in the same PR so CI stays green.
- **Overlap with in-flight work (`studio-navigation/4`, `generation-scale/3`, PR #231):** Slice 1 explicitly depends on `studio-navigation/4` and Slice 9 explicitly depends on `generation-scale/3` so neither collides with running builds; Slice 1 will also rebase onto PR #231 if it merges first.
- **Loss of persisted controls that mockups omit:** Mockups are illustrative and omit advanced settings like bounded fit min/max, symbol delete/remap, draw-source selection, paytable increment, and full provenance digests. Every slice explicitly keeps those controls reachable via compact secondary disclosures rather than deleting them.
