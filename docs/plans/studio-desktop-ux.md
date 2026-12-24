# Studio desktop UX

**Status:** proposed

Proposed Dec 20, 2026 from the [desktop critique](evidence/studio-desktop-ux/desktop-ux-critique.md). The owner approved Draft 1 for slices 1, 2, 3, 3a and 4 as written on Dec 20, 2026. Slices 27–32 were proposed Dec 23, 2026 from a [hand-off walk](#hand-off-walk) through generating, saving, reopening and sharing a game. Slice status records implementation authorization separately.

[Planning index](../plans.md) · [Decisions](#decisions) · [Choices and scope](#choices-and-scope) · [Delivery order](#delivery-order) · [Checks](#checks) · [Slices](#slices)

**Goal** A designer can tell what is clickable, what changed and what to do next, from choosing a starter through reopening a finished result and handing it to someone else. A result made before the first save stays with the game, and no control contradicts its status. Keep useful figures close together, common edits in view and evidence within reach.

## Why

The critique followed Orchard Free Spins on `e71ebbd2`, saved, optimized with Quick, generated with Standard, analyzed and exported. It found an unexpected game behind New game, apparent failures on untouched starters and completed searches, and a hidden result on reopen. Uneven controls, repeated figures and stretched layouts compound those problems.

Each slice cites finding IDs and filenames from the [screenshots](evidence/studio-desktop-ux/shots/) without the `.png` suffix. These are observations at 1440×900, with extra 1280×720 and 1920×1080 captures for selected views. Preserve Readiness’s verdict and action, Analyze’s chart/table agreement, the paired payout bars, nested rail and Preferences selection treatment.

### Hand-off walk

A walk on Dec 22 and 23, 2026 followed Quick start, search, Analyze, Export, the first save, a reopen in a clean browser and a shared link. It used test accounts at 1440×900 on `2ac3b7a3`, and the live tour on `7f58271a`. No captures are committed. Slices 27–32 state what was observed and mark what was only read in the code.

The walk lost results made before the first save, met controls that contradict their status, got stuck on one unapplied award, and ended sharing in a link that says little to its recipient. The tour’s card promises reels first, but Game comes last. Keep what worked: a run made after saving reopens correctly, and the tour’s sandbox, Pause, Back, focus handling and docked phone card.

## Decisions

The linked Draft 1 files preserve the exact review copies, including their original pending labels. These desktop decisions record the owner’s approval.

1. **Actions and status** (Dec 20, 2026). Give standalone actions a border. Keep icon-led toolbar actions and Run again beside Skip to Generate quiet, along with running Stop and End tour. Require both verified scope and verified eligibility for the positive Verified Run chip.
2. **Single choices** (Dec 20, 2026). Raise the selected option within one well and give it a 2px mint bottom edge, including multiline options. Use radios for values and tabs for switching panels.
3. **Inspector sub-tabs** (Dec 20, 2026). Use flat, equal-width tabs on a continuous hairline with a 2px mint edge under the active label. Keep shell utility tabs raised and hidden panels mounted and inert.
4. **Preview and dismissal** (Dec 20, 2026). Reset Preview to Inspector on a stage change unless a jump or tour explicitly targets a panel. Require Apply or Discard before dismissing Inspector with pending Win rules edits, removing the shell’s recovery exception for dismissal only.
5. **Saved-game history** (Dec 20, 2026). Only the stored game link can establish association. Conflicting revision evidence invalidates that association. Keep revision-only runs available for manual review under existing checks.
6. **First save keeps its runs** (Dec 23, 2026). The first save links the runs made from that draft to the new game. The stored link stays the only proof of association, so Decision 5 stands. This amends slice 5’s rule, under which a first save left earlier runs unassigned. Requiring a save before the first search was rejected because every Quick start experiment would become a saved game.
7. **Paytable keeps Apply** (Dec 23, 2026). Show Apply and Discard in the pending-edit notice and the header, as Win rules already does in its heading. Immediate edits were rejected because moving the award slider also locks the award.
8. **Links share the design only** (Dec 23, 2026). Share links never carry results. Export explains how to send the archive with the `/verify` link.
9. **Live tour naming** (Dec 23, 2026). This plan fixes the live tour’s names and wording. The tour keeps its order, with the Game steps last, as [Decision 2 of the live tour plan](live-tour-resequence.md#decisions) says, so Home’s promise changes to match it. This amends the redesign’s rule that tour wording stays. Moving the Game steps ahead of Targets was rejected.
10. **Wording needs no mockup** (Dec 23, 2026). Wording-only fixes skip the mockup gate. Layout changes keep it, including the Export verdict and sharing.
11. **Pre-save runs follow their game** (Dec 23, 2026). Deleting a game also deletes the runs its first save linked. This replaces the delete dialog’s promise that they stay.
12. **Leaving before the first save** (Dec 23, 2026). Leaving for Home before the first save ends the draft’s claim to its runs. They stay selectable as account runs until they expire.

## Choices and scope

Choices in gated slices remain open for review. Decision references without the desktop qualifier refer to the [Studio redesign](studio-redesign.md#decisions). Keep the [style guide](../studio-design/style-guide.md), [game editing model](../studio-design/game.md), [math and export rules](../studio-design/math.md) and [revision guarantees](../studio-design/revisions.md) unless the owner explicitly resolves a conflict. Amend affected guidance with the approved change.

- Prefer shared controls with adoption at the named sites. A global restyle would also change sign-in and the verifier. Screen-by-screen variants would perpetuate the current inconsistencies. Keep tokens and public classes in `styles.css`, shared Studio controls in `stage-kit`, data in the owning model or client and assembly in `studio`. Respect [module layers](../../apps/studio/module-layers.mjs), including CSS-only reuse below the shared controls.
- Slices 1–26 cover desktop Studio. Phone, keyboard-only use, live tour playback, Accounts, the offline verifier and the four showcase starters were outside the critique. Check affected paths for regressions. No general redesign of these surfaces, new gameplay, symbol creation, flow canvas redesign, payout changes, search algorithm changes or archive changes. Any required expansion returns for a separate decision.
- Slices 27–32 add saving, sharing and the live tour, and cover their 390px states too. They stay in this plan because they change rules that slices 4, 5, 8 and 22 own. They add no save-first step, no results in links and no tour steps.
- Text marked **Proposed** in slices 27–32 is a choice the owner has not made separately. In an ungated slice, merging this plan approves it. In a gated slice, the mockup review settles it.
- A gate means the owner reviews the named choice and, for visual work, an interactive mockup of that slice’s states and widths before building. Record confirmed choices with dates and resolve conflicts in a reviewed plan change. Commit each approved mockup at `docs/plans/mockups/studio-desktop-ux/<slice-id>.html`, link it from its slice and remove only satisfied gates. Record implementation authorization separately. The slice PR retires its mockup with its summary.

## Delivery order

| Work | Start and integration |
| --- | --- |
| Shared language | Start 1–3 and 3a together with the history contract in 4 once their respective gates clear. Integrate controls before polishing their consumers. |
| P1 journeys | Start 6–9 alongside the shared work. Start 5 after 4 supplies reliable saved-game identity. Join 5 and 6 in Generate and exercise reopening after a fresh search. |
| Stage work | Prefer 10 next, then 12–21 by surface. These and 22–25 can use existing fixtures independently. Start 11 after 4 for the shared metadata reader. Join history labels, recovery, rail and links in one saved-game walkthrough. |
| Layout | Test 26 against current panels independently. Integrate after their content changes and repeat the width checks. |
| Hand-off | Start 27, 28, 30 and 32 in parallel. 27 is the first milestone: a run made before the first save belongs to the game. Integrate 28 after 27 in Generate, then 28a. Review the 29 and 31 mockups together because both change Export. |

Only `Depends on` expresses a required prior merge. Each slice owns its named behavior, tests and affected tour targets. Coordinate edits to shared files including `studio/production.ts`, `studio/host.tsx`, styles and tour fixtures in integration.

**One owner per change** A mockup specifies only its slice’s work. Show shared elements as context using the current or already approved design and identify which slice owns them. Integrate shared controls first where both are ready. Before developing or integrating an overlapping view, reconcile it with the latest approved revisions. Bring any conflict or change to an approved state back to the owner for a revised mockup and reviewed plan update.

| Shared surface | Ownership |
| --- | --- |
| Actions and status | 1 owns the shared treatment and its listed call sites. 8 owns Refresh, 12 owns the Open cue, 16 owns Features actions and 17 owns feasibility status. |
| Choice controls | 2 owns the common selection treatment and its listed sites. 6 owns Generate budget cards, 10 owns Optimize tuning choices and 20 owns the mode picker. Use the guide’s existing classes until the common control is available. 3 owns sub-tabs, 3a the shell reset. |
| History | 4 owns the response, reader, shared types and data adapter. 8 owns the history surface, 5 selection and Generate rows, 11 display names. Recheck all against the same contract fixtures. 27 owns linking and which game each run is said to belong to. 28 owns the match status and actions in Generate but not the rail’s tick, and 28a expiry and Keep on its rows. 8 moves the results of 27 unchanged. |
| Rail | 13 owns the Targets percentage in `stageMetas` and figure placement. 23 owns completion evidence and marks in `stage-state.ts`. 24 owns navigation history. |
| Export | 29 owns the Readiness verdict, the save row, the download action and where a mismatch appears. 31 owns the instructions for sending an archive. 22 owns the PAR sheet, replay and remaining notes. |
| Pending edits | 30 owns the notice, header and phone actions for every pending edit. 14 and 15 own the fields inside each inspector. |
| Sharing | 31 owns the share action, link and recipient view. 8 owns where the rest of saved history goes and leaves sharing where 31 puts it. |
| Tour and Home | 32 owns tour names and wording. 24a owns the launcher and 12 the Home layout. Both use 32’s names. |

[PR #545](https://github.com/octadecimal/emotiona/pull/545) merged at `83bb5df1`. Slice 1 preserves its Apply warnings and shortfall recovery. Reconcile the mockups for 5, 6, 10, 17, 18 and 24a against the merged feasibility, shortfall, Optimize, Targets synthesis and tour changes before approval. Preserve the fixes and `targets-volatility-synthesis` coverage without duplicating them.

## Checks

Each **Verify** adds to these checks. Browser names below abbreviate [Studio specs](../../apps/studio/e2e/) as `studio-<name>.spec.ts` unless written in full.

- Reproduce behavior in focused tests before changing it. Run `corepack pnpm check` and affected `corepack pnpm exec nx run studio:e2e -- <spec>` journeys, including `tour` for moved targets. Check undo, redo, save and reopen for edits. Keep draft, pending, permission, error, tour sandbox and reduced-motion behavior intact.
- Compare approved frames at matching widths and states. Check 1280×720, 1440×900 and 1920×1080 for clipping and alignment, both rail widths, and 390px for regressions. Check focus, keyboard operation, labels, contrast and non-colour cues. Use Rules 1–7, shared controls, spacing and type roles. Document new patterns in the guide.
- Follow [repository verification and preview instructions](../../AGENTS.md#verification). Include paired captures and account for every difference before PR review. Keep isolated local and tailnet previews available through CI. Require current-head checks, owner testing and explicit merge approval, including any visible deviation.

## Slices

Jump to a journey or surface.

| Area | Proposals |
| --- | --- |
| Shared controls | [Actions and status](#slice-1-recognizable-actions-and-honest-status) · [Choices](#slice-2-one-treatment-for-single-choices) · [Inspector tabs](#slice-3-inspector-tabs-that-follow-the-task) · [Preview reset](#slice-3a-return-to-inspector-on-stage-change) |
| Start or return | [New game](#slice-7-choose-and-name-a-new-game) · [Home](#slice-12-home-for-new-and-returning-designers) · [History](#slice-8-saved-history-outside-the-menu) · [Run names](#slice-11-recognizable-run-names) |
| Game | [Starters](#slice-9-clean-starter-paytables) · [Overview and Symbols](#slice-13-game-overview-summaries-and-symbols) · [Reels and Paytable](#slice-14-reels-and-paytable-inspectors) · [Paylines and Win rules](#slice-15-paylines-and-win-rules) · [Features](#slice-16-features-and-wager-controls) · [Theme](#slice-19-theme-controls-and-preview) · [Mode](#slice-20-labelled-game-mode) |
| Targets to Generate | [Feasibility](#slice-17-feasibility-beside-continue) · [Mix](#slice-18-read-and-lock-the-payout-mix) · [Optimize](#slice-10-optimize-before-and-after-a-run) · [Search](#slice-6-separate-search-completion-from-replay) · [Run identity](#slice-4-identify-saved-game-runs-reliably) · [Reopen](#slice-5-reopen-on-a-usable-result) · [Match status](#slice-28-generate-says-whether-its-result-is-current) · [Expiry](#slice-28a-see-and-stop-a-result-expiring) |
| Save and hand off | [First save](#slice-27-the-first-save-keeps-its-runs) · [Pending edits](#slice-30-a-way-out-of-every-pending-edit) · [Export verdict](#slice-29-an-export-verdict-that-agrees-with-its-button) · [Sharing](#slice-31-share-a-game-and-send-its-evidence) |
| Results | [Analyze](#slice-21-analyze-evidence-and-next-steps) · [Export](#slice-22-export-details-and-first-visible-replay) · [Playtest](#slice-25-playtest-space-shortcut) |
| Shell | [Stage marks](#slice-23-stage-marks-backed-by-evidence) · [Links](#slice-24-section-links-and-browser-history) · [Tours](#slice-24a-tour-entry-without-a-second-rail) · [Live tour](#slice-32-one-name-and-an-honest-promise-for-the-live-tour) · [Wide layouts](#slice-26-use-wide-desktops-without-stretching-rows) |

### Slice 1: Recognizable actions and honest status

- **Status:** merged in #549
- **Merge:** on green

Gave standalone Studio actions a border, added the repeat icon beside Skip to Generate, and made the Generate hit and target figures neutral. The PAR sheet and its Inspector distinguish verified, draft, development and ineligible evidence.

Rules:

- Use the shared bordered secondary treatment for standalone actions. Keep icon-led toolbar controls, Run again beside Skip to Generate, running Stop and End tour quiet. Keep the existing shell action slots. Tour Next and Playtest Spin own mint fill on their respective surfaces.
- Require both verified scope and verified eligibility before showing the positive Verified Run chip. Use neutral styling for ordinary hit and target figures.
- Keep the Planned payouts at risk advisory in Optimize and Match game to targets. Cancel leaves the draft unchanged and Apply anyway confirms. Keep the Generate coverage counts, failure context and recovery order.

### Slice 2: One treatment for single choices

- **Status:** merged in #551
- **Merge:** on green

Preferences, linked reel movement, Paylines views, Features presets and timing,
Theme frame, badge and fit, and the Targets quantity picker share the raised
selection treatment. Features Flow, Rules and Test use linked panel tabs.

Rules:

- Use radios with `aria-checked` for a single value and tabs with `aria-selected` and linked panels for panel switches. Arrows wrap and skip disabled choices.
- Give the selected segment a raised surface and a 2px mint bottom edge, including multiline choices.
- Keep view and preference changes outside draft undo history. Draft choices keep their existing edit, undo, redo and persistence behavior.

### Slice 3: Inspector tabs that follow the task

- **Status:** merged in #553
- **Merge:** on green

Generate, Optimize, Analyze, Export and Win rules share linked flat Inspector sub-tabs. Recoverable Win rules edits and the selected view survive switching between the phone sheet and desktop column.

Rules:

- Use equal-width Inspector sub-tabs with a continuous hairline and a 2px mint active edge. Keep 44px touch targets in the phone sheet. Keep raised shell utility tabs and segmented choices as distinct controls.
- Left and Right wrap across enabled tabs. Home and End move to the first or last enabled tab. Selecting a tab moves focus to it and hides its inactive panels with inert content.
- Keep the pending Win rules editor mounted through tab switches and rotation. Keep opened Generate weight editors mounted within the selected run and preserve pending saves on tab switches. Done returns focus to the opener.

### Slice 3a: Return to Inspector on stage change

- **Status:** merged in #553
- **Merge:** on green

Changing stage returns an open Preview to Inspector. Pending Win rules edits keep the Inspector open until Apply or Discard. The resolution actions appear below the desktop heading and inside the phone sheet.

Rules:

- Reset Preview on an actual stage transition, including Back and Forward. Preserve same-stage utility choices and closed inspectors. Ordinary navigation focuses the stage heading and leaves the phone sheet closed. Explicit panel entry keeps its own focus.
- Keep the pending Win rules editor mounted when switching utility tabs or rotating. Block Close, Done, Escape and backdrop dismissal until the edit is resolved. Block Back and Forward while the phone sheet holds the edit.
- Put recovery below the heading on desktop and after Priority inside the phone sheet when the field is visible. Keep recovery reachable inside the sheet while other tabs hide the field, or in the phone dock when the edit starts outside the sheet.

### Slice 4: Identify saved-game runs reliably

- **Status:** merged in #550
- **Merge:** on green

Authenticated generation history returns the stored nullable game ID on live and expired runs. Studio uses one validated reader for load, refresh and the pre-selection reread.

Rules:

- Trust only the stored game link for association. A missing, null or conflicting link yields no associated game.
- Keep revision provenance for the existing history filter, account-run label and manual selection. The server still uses its existing revision fallback for continuation, PAR titles, visual kits and purge.
- Keep history account-wide and owner-only. Preserve ordering, expiry, availability, digest suppression, quotas and retention.

### Slice 5: Reopen on a usable result

- **Status:** merged in #557
- **Merge:** on green

Reopening a saved game automatically recovers its newest verified, linked matching result while keeping active selection scoped to the open draft. Saved results render as rows in Generate's main column with status badges and expandable details.

Rules:

- Clear prior draft selections immediately on switching drafts; start unsaved drafts without an inherited selection and preserve explicit picks across first save.
- Require owner verification, matching input/result digests, stored game association, and matching frozen math and payout plan for automatic recovery; let deliberate selections take precedence and fail closed with Retry on errors.
- Show Analyze result primary and Search again secondary when a usable result is selected.

### Slice 6: Separate search completion from replay

- **Status:** merged in #557
- **Merge:** on green

Generate separates live/final search completion from discovery replay, filling the completion bar on verified success with the actual searched count and early-completion reason while preserving shortfall and recovery paths.

Rules:

- Keep search progress independent of playback scrubbing; only claim all buckets filled when evidence proves it.
- Label replaying vessels, place Skip beside playback, use named SVG line icons for transport and chimes, use 12px KPI labels, apply raised mint-edged two-line budget cards with exact values accessible, and display Seeds, Grids, Patterns, and Experiences as separate rows.

### Slice 7: Choose and name a new game

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 23, 2026. The user asked for the open choices to be decided on their behalf that day. These choices and the [chooser mockup](mockups/studio-desktop-ux/7.html) are the result:

- Blank means a new Minimal game: 5×3 Lines, all six symbols, one payline and no features. It must pass feasibility and generate; otherwise return to the owner.
- Template cards and Quick start stay one click and do not ask for a name.
- The chooser opens with 5×3 Lines selected and its name highlighted. The name follows the choice until it is typed over.
- Only a blank name is invalid, with an 80-character limit. Duplicates are allowed. Rename keeps its own limit.
- Reopen draft keeps the chosen name for the session.

**Outcome** J4 ([01-home-full](evidence/studio-desktop-ux/shots/01-home-full.png), [02-new-game](evidence/studio-desktop-ux/shots/02-new-game.png)). New game makes the initial choice explicit.

**Changes for members** Replace the first-template shortcut in `studio/host.tsx` with a chooser sourced from the registered templates and a name field. Propose a clearly described minimal playable starting point using existing defaults. A literally empty definition conflicts with the [playable start](../studio-design/README.md#product-direction) and needs separate scope if required. Prefer retaining one-click template and Quick start paths. Carry the chosen name into the draft and first save without creating a record on cancel.

**Verify** In `welcome`, `showcase-starters` and `saved-history`, try each source, invalid names, cancellation, repeated submit and save/reopen. Verify correct landing, name and unchanged existing drafts.

### Slice 8: Saved history outside the menu

- **Status:** proposed
- **Gates:** Owner chooses dialog or inspector and approves the history and storage mockup.

**Outcome** J6, X1 Refresh, X8 storage ([13-game-menu](evidence/studio-desktop-ux/shots/13-game-menu.png), [72-saved-history](evidence/studio-desktop-ux/shots/72-saved-history.png), [75-library](evidence/studio-desktop-ux/shots/75-library.png)). The menu stays short and history is usable on a short desktop.

**Changes for members** Prefer a focused dialog with scrollable Draft steps, Named revisions and Runs row lists. Separate Personal library and game management from history, preserve sharing and remove the gap below Delete permanently. Explain name and save prerequisites beside Name revision. Put measured, reserved, per-account and installation figures in Storage details with human units and exact values available. Make Refresh run history a secondary action. Keep retention, expiry, bookmark and verification visible where relevant. Use the existing history inputs for layout tests and keep parsing in 4’s adapter when it lands.

**Verify** Exercise `saved-history`, `library` and `saved-game-lifecycle.spec.ts` at 720px height with empty and long lists, save conflict, revision comparison/fork/share, account-only results, retry, deletion confirmation, Escape and focus return. No action bypasses ownership checks.

### Slice 9: Clean starter paytables

- **Status:** merged in #563
- **Merge:** on green

Unmodified templates and Quick starts open without paytable progression warnings. Orchard Free Spins' Star and Cascade Temple's Relic Orb use the Medium tier, with awards and math identity unchanged.

Rules:

- Fix starter conflicts in starter metadata; keep validation so a genuinely impossible row still warns until corrected.
- Keep the stored tier in saved games without migration.

### Slice 10: Optimize before and after a run

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 23, 2026. The user delegated the open choices that day. The [Optimize mockup](mockups/studio-desktop-ux/10.html) is the result; its figures are sample data.

- Before a run, one "Before you run" panel replaces the empty views. The header action stays the only primary button.
- The heading carries Ready, Evolving, Verified or Scope blocked. Priority and verification sit in panel footers, playback in the Fitness footer.
- The candidate hero leads the inspector and the canonical hash moves into Details.
- Terms: Evolve (genetic), Step search, Run optimization, Adjusted values, Search budget, Custom tuning, Kept leaders, Selection pool, Verification rounds, Base weights and Free Spins weights, with precise terms on hover and focus.

**Outcome** J9, X2 tuning, X7, X8, X11 Optimize. Before a run the designer sees what may change, cost and Run. Afterward they can inspect a candidate and its verification.

**Changes for members** In `optimize/fit-view`, hide empty stats, charts, table, disabled playback and genome until a run starts. Keep scope, settings and warnings available. Put readiness in the heading, priority and verification conditions with their panels, and playback beside the Fitness scrubber. Keep Champion A and its verification legible with the hash in Details.

Apply the shared segmented treatment to strategy and priority, and the same selected edge to budget options. Use consistent eyebrows and plain names for Genetic/GA, Lattice/BFS, genes, population × generations, round counts, FS Wt, mutually exclusive count options, custom tuning and holdout requirements. Retain precise terms on hover and focus. Separate presentation from logic that currently compares labels such as `FS Wt`.

**Verify** Compare [30-optimize](evidence/studio-desktop-ux/shots/30-optimize.png), [32-optimize-running](evidence/studio-desktop-ux/shots/32-optimize-running.png), [33-optimize-done](evidence/studio-desktop-ux/shots/33-optimize-done.png), [34-optimize-candidate](evidence/studio-desktop-ux/shots/34-optimize-candidate.png). Run `optimize-preview` and `genetic-optimization` through both strategies, Until target, stop and verify, failed verification, Apply, Undo and Skip. Preserve Decisions 10–11 and ranking.

### Slice 11: Recognizable run names

- **Status:** merged in #557
- **Merge:** on green

Generate, Analyze, Compare, Export, Run history, and Targets share `runs/run-label` to display recognizable run names from local creation time, proven seed budget, and actual retained rounds.

Rules:

- Never infer a preset name from seed count alone or substitute a retention cap for actual retained rounds.
- Disambiguate colliding labels with the short run ID, fall back cleanly when metadata is partial, and keep full IDs as keys and in expandable details.

### Slice 12: Home for new and returning designers

- **Status:** proposed
- **Gates:** Owner approves the empty and populated Home mockup and the exception to saved-games-first ordering.

**Outcome** J5, X1 Home ([01-home-full](evidence/studio-desktop-ux/shots/01-home-full.png), [74-home-saved](evidence/studio-desktop-ux/shots/74-home-saved.png), [74-home-actions](evidence/studio-desktop-ux/shots/74-home-actions.png), [75-library](evidence/studio-desktop-ux/shots/75-library.png)). Templates lead when the library is empty. Returning designers have room to find and manage games.

**Changes for members** Amend redesign Decision 3 only for confirmed empty libraries. Keep the still tour card out of the table’s way and retain columns and draft/generated states under Decisions 23 and 26. Show small static grid previews, clear hover/focus and passive kind labels. Move offline verification to the footer, explain the Development build label, and style Personal library as a disclosure.

In `studio/saved-history/saved-chooser.tsx`, preserve the existing stretched name button over the editable row, add clear row hover and focus and keep Actions independently clickable. Remove only the redundant `aria-hidden` Open cue and retain the button’s accessible name. Use menu items and danger styling for permanent deletion.

**Verify** In `welcome`, `release-history.spec.ts` and `saved-game-lifecycle.spec.ts`, distinguish empty, loading, failure, filtered, archived and populated states. Check long names, pagination, unavailable saves and keyboard row actions. Actions never open the game. Keep tour, library, verifier and changelog reachable.

### Slice 13: Game overview, summaries and symbols

- **Status:** proposed
- **Gates:** Owner chooses summary or removal for Overview and approves the summary, figure placement and symbol guidance mockup.

**Outcome** J10, J11, X4, X11 Custom artwork and Symbols polish. A designer can find issues, the next action and what can change about a symbol.

**Changes for members** Prefer keeping the Overview landing and themed preview from redesign slice 10. Replace the duplicate section list with key figures, actionable issues and a pointer to the existing next step. Removing Overview instead requires revising landing, tours and links. Use one compact unselected Game summary in Overview and Symbols. Keep the rail footer as persistent RTP/hit reference. Drop the rail’s Targets percentage, repeated subtitles and inspector cards. Keep distinct planned, actual and editable figures in context, including the Targets metrics from redesign slice 11 and a fallback when the rail is collapsed.

In `editor/symbols-library.tsx`, label reel shares with a legend and hover/focus values. Explain that general Add is unavailable. Point to existing Enable, Disable and confirmed Delete in Symbol settings, with restrictions. Keep the table read-only and use sentence case for Custom artwork.

**Verify** Compare [10-overview](evidence/studio-desktop-ux/shots/10-overview.png), [11-symbols](evidence/studio-desktop-ux/shots/11-symbols.png), [12-symbols-selected](evidence/studio-desktop-ux/shots/12-symbols-selected.png), [20-targets](evidence/studio-desktop-ux/shots/20-targets.png) and [71-collapsed](evidence/studio-desktop-ux/shots/71-collapsed.png). In `symbols-preview` and `shell`, check independent weights, unequal strips, disabled symbols, blocked deletion, cancel and usage links. Confirm target edits update displayed figures.

### Slice 14: Reels and Paytable inspectors

- **Status:** proposed
- **Gates:** Owner approves the common and expanded inspector mockup.

**Outcome** X6 Paytable, X7 Game footers, Reels and Paytable polish ([11-reels](evidence/studio-desktop-ux/shots/11-reels.png), [11-paytable](evidence/studio-desktop-ux/shots/11-paytable.png), [12-features-scrolled](evidence/studio-desktop-ux/shots/12-features-scrolled.png)). Common edits fit at 1440×900.

**Changes for members** Separate Strip length from Rebuild and add a heading between reel and selected symbol. Drop the repeated Composition column, preserving meaningful missing-symbol exceptions. Remove the shared duplicate footer under Reels, Paytable and Features. Use one label alignment for Paytable fields, group optimizer control and “Cell increment (×)” under Advanced, initially closed, and explain why Apply to row needs a viable preview. Expose pending changes and errors even when collapsed.

**Verify** In `reels-preview` and `lines-journey`, check rebuild, mixed lengths, next occurrence, inherited cells, locked or unchanged suggestions, invalid increment, preview, apply and cancel. Keep bounds and locks visible and common controls reachable without inspector scrolling at the reference height.

### Slice 15: Paylines and Win rules

- **Status:** proposed
- **Gates:** Owner approves the inspector mockup and inline Status toggle as an exception to inspector-only editing.

**Outcome** X6 Win rules, X11 Paylines and both screens’ polish ([11-paylines](evidence/studio-desktop-ux/shots/11-paylines.png), [11-win-rules](evidence/studio-desktop-ux/shots/11-win-rules.png)). Line state and test-grid results are easy to change and compare.

**Changes for members** Use the shared Generate a set eyebrow, separate Duplicate/Mirror/Remove from Line coverage, style Remove as destructive and use Rule 6 row selection. Propose a separately focusable Status switch wired to the existing edit, avoiding nested buttons. Redesign slice 10 keeps edits in the inspector, so retain that path.

Separate Rule settings/Matches from the rule header. Align On the test grid, Active lines and Awards with surrounding fields on the spacing scale. Keep the checkbox beside its label. Default the existing secondary settings disclosure to closed as Advanced for match type and priority, revealing errors and pending state.

**Verify** In `paths-preview`, toggle without selecting or double-editing, paint the same test grid, check award changes and undo. Exercise inherited and no-line games, keyboard removal and Decision 42’s immediate versus Apply/Discard behavior. Common fields fit at 1440×900.

### Slice 16: Features and wager controls

- **Status:** proposed
- **Gates:** Owner approves the Features controls and disclosure mockup within Decision 18’s canvas boundary.

**Outcome** X1 and X3 Features actions, X8, X11 Features and Features polish ([11-features](evidence/studio-desktop-ux/shots/11-features.png), [12-features-scrolled](evidence/studio-desktop-ux/shots/12-features-scrolled.png), [12-features-scrolled2](evidence/studio-desktop-ux/shots/12-features-scrolled2.png)). Enabling a feature is discoverable without emphasizing its removal.

**Changes for members** Make Enable Grid effects and Enable Hold & Spin secondary buttons, and Test round compact and secondary. Use labelled white-track switches for Ante Bet and Buy Bonus instead of checkbox-plus-Off combinations. Separate Disable Free Spins from the positive Hold & Spin action and use clear destructive styling without a primary fill. Use sentence case for Wager modes and Grid effects. Explain Scoped state in plain language and gather technical identifiers including the math hash under Details inside the relevant panel. Keep the flow canvas and rules intact.

**Verify** In `features-preview`, `wager-modes` and `grid-effects`, exercise enable, disable, incompatible combinations, inherited settings, test round and undo. Confirm labels, switches and saved definitions agree.

### Slice 17: Feasibility beside Continue

- **Status:** proposed
- **Gates:** Owner reviews server cost and concurrency evidence, chooses automatic or prominent manual checks, and approves the feasibility mockup and failure states.

**Outcome** J8 feasibility, X3 status integration ([20-targets](evidence/studio-desktop-ux/shots/20-targets.png), [21-targets-feasible](evidence/studio-desktop-ux/shots/21-targets-feasible.png), [21-targets-tools](evidence/studio-desktop-ux/shots/21-targets-tools.png)). Designers see what the current plan supports before leaving Targets.

**Changes for members** Show a non-interactive status chip beside Continue and neutral status rows with icons and expandable evidence. Keep the manual action, retry and Tools access. In `targets/feasibility-check.tsx` invalidate old evidence immediately and discard late responses. Preserve eligibility.

[Feasibility](../../crates/emotiona-api/src/lines_feasibility.rs) consumes the [shared run limit](../../crates/emotiona-api/src/lib.rs). Disconnecting leaves the permit occupied until computation finishes. Keep prominent manual checking unless measurements and server admission limits demonstrate that background work leaves capacity for foreground requests, including #545’s Apply advisory. Any new server scheduling policy needs separate review.

For automatic checking, debounce settled valid inputs only while visible, allow one in flight per editor, coalesce to the latest pending input and avoid duplicate manual calls. Never free capacity by assuming a client abort stopped computation. On HTTP 503 `service_busy`, respect Retry-After. On overload, disconnect or timeout stop automatic checks, show unavailable and offer a manual retry. No polling.

Distinguish unchecked, checking, passed, estimated support, coverage warnings, blocking errors and unavailable checks. Preserve the separate Round check and export gates. A feasible payout plan cannot promise discovery or verification.

**Verify** In `targets-preview` and `round-targets`, count calls through a drag, invalid edit, Undo, mode change and hidden stage. Race responses and test timeout, throttling, retry, blockers and coverage-only warnings. The chip and detail must agree. Exercise expensive inputs from multiple accounts against single-slot and multi-slot API fixtures. Measure occupied permits and foreground latency through disconnects and simultaneous Apply. Confirm the manual fallback when automatic work could starve foreground checks.

### Slice 18: Read and lock the payout mix

- **Status:** proposed
- **Gates:** Owner approves the payout and contribution mockup including zero and positive shares.

**Outcome** J8 remaining items and Feature contributions polish ([20-targets](evidence/studio-desktop-ux/shots/20-targets.png), [21-targets-row](evidence/studio-desktop-ux/shots/21-targets-row.png), [22-feature-contrib](evidence/studio-desktop-ux/shots/22-feature-contrib.png)). The designer can distinguish target values, editing controls and navigation.

**Changes for members** Label preset percentages as hit rate even in compact layouts. Name the lock column and make Lock chance a switch. Present Whole round as scope text separate from View feature contributions. It is currently the sole view under Decision 68. Preserve the paired bars and aligned totals.

The grey Share of RTP bar shows a 0% feature target. [Contribution rows](../../apps/studio/src/targets/feature-contributions.tsx) already use the same colours as the bar. Explain zero or unset shares and distinguish an unapplied preview. Keep grey base and indigo combined features in proportion to committed values under Decisions 48 and 51.

**Verify** In `targets-preview` and `targets-volatility-synthesis`, test zero, positive, combined, orphaned and cleared targets, preset changes, locking and rebalance. Reconcile the synthesized-game Apply dialog and warning helper with #545. Cover cancellation without mutation, confirmation and single-step undo. Applying the illustrated 25 points at 96 total shows 71 base and 25 feature. Undo restores grey.

### Slice 19: Theme controls and preview

- **Status:** proposed
- **Gates:** Owner approves the Theme mockup and a scoped swatch-size exception to Rule 4.

**Outcome** Theme polish ([11-theme](evidence/studio-desktop-ux/shots/11-theme.png)). Dark colour samples look distinct from checkboxes.

**Changes for members** Give editable Theme samples a lighter outline and try 14px instead of the standard 10px desktop data swatch. Fill the available preview strip without distortion and group each option with its label. Keep the game palette confined to previews.

**Verify** In `visual-kit`, inspect near-black and light samples, every fit option, reset, upload and undo at narrow and wide desktop sizes. Check preview aspect ratios and unchanged bucket colours.

### Slice 20: Labelled Game mode

- **Status:** proposed
- **Gates:** Owner approves the single, short and long mode-list mockup and narrow-header fallback.

**Outcome** X9 ([02-new-game](evidence/studio-desktop-ux/shots/02-new-game.png), [11-symbols](evidence/studio-desktop-ux/shots/11-symbols.png), [11-reels](evidence/studio-desktop-ux/shots/11-reels.png)). The header makes clear which mode is being edited.

**Changes for members** Hide the single disabled desktop choice. Label the multi-mode control Mode, use segments for two or three short options and retain a labelled select for longer lists or insufficient space. Preserve the phone picker under Decision 46, inherited/overridden cues and pending-edit guards.

**Verify** In `shell`, `reels-preview` and `features-preview`, switch modes across sections, remove an enabled mode and test a blocked switch. Use long-label fixtures alongside Reels movement and Continue at 1280px. Never clip the primary action.

### Slice 21: Analyze evidence and next steps

- **Status:** proposed
- **Gates:** Owner approves conditional Natural display, disabled Compare treatment and the Analyze mockup.

**Outcome** J12 Natural, Seed and Compare, X7 and X11 Analyze and inspector polish. Evidence remains aligned and unavailable actions explain what is missing.

**Changes for members** In `analysis`, propose hiding a wholly unavailable Natural series across affected charts, legends, columns, inspector and announcements together. Rule 4a and redesign slice 15 show unavailable values explicitly. Retain a visible method/reason, including enumeration limits versus unsupported rounds. Keep real zeros, partial figures and legitimate sampling results. Preserve breakdown footnotes in panel footers, replace dotted underlines with accessible info affordances retaining exact fractions and IDs, and reserve the replay column even for Heaviest rounds without a play action.

Cap Sessions and Convergence Seed at 160px while allowing full editing and copying. Disabled Compare follows the guide’s muted primary style. Explain the missing second eligible result beside setup and point to Generate. Keep Decision 28’s action transition unless the owner changes it.

**Verify** Compare [51-an-overview](evidence/studio-desktop-ux/shots/51-an-overview.png), [51-an-distribution](evidence/studio-desktop-ux/shots/51-an-distribution.png), [51-an-symbols-lines](evidence/studio-desktop-ux/shots/51-an-symbols-lines.png), [51-an-features](evidence/studio-desktop-ux/shots/51-an-features.png), [51-an-sessions](evidence/studio-desktop-ux/shots/51-an-sessions.png), [51-an-convergence](evidence/studio-desktop-ux/shots/51-an-convergence.png) and [51-an-compare-runs](evidence/studio-desktop-ux/shots/51-an-compare-runs.png). In `analysis` test exact, unavailable and mixed evidence, replay alignment, long seeds and zero, one or two usable runs through Compare and Review for export.

### Slice 22: Export details and first visible replay

- **Status:** proposed
- **Gates:** Owner approves the Export mockup, initial event selection and placement of Copy Markdown.

**Outcome** J12 replay and PAR sheet, X7 Export ([60-export](evidence/studio-desktop-ux/shots/60-export.png), [62-ex-package](evidence/studio-desktop-ux/shots/62-ex-package.png), [62-ex-par-sheet](evidence/studio-desktop-ux/shots/62-ex-par-sheet.png), [62-ex-round-replay](evidence/studio-desktop-ux/shots/62-ex-round-replay.png)). The first visible frame contains evidence and downloads are grouped.

**Changes for members** Move run-match and PAR verification, method and ledger notes into relevant panel headers or footers. Keep mismatches conspicuous. In the PAR inspector group Markdown, CSV and HTML under Download and distinguish Copy Markdown. Preserve appendices, package settings, Print / Save PDF and draft Go to Generate under Decision 52.

For a newly opened round select its first recorded grid or cell reveal, falling back to the first event with an explanation if none exists. Preserve explicit event choices, reset to event one, earlier steps, seed filters and synchronized scrubbing. Never synthesize a grid.

**Verify** In `par-sheet`, `feature-export` and `full-workflow`, test draft, retained, stale and development-only states, downloads, copy and print. Step backward and forward across a reveal and switch rounds. Reopen generated packages and apply the [download checks](../studio-design/math.md#required-checks-before-download).

### Slice 23: Stage marks backed by evidence

- **Status:** proposed
- **Gates:** Owner approves the blocker definitions, default and skipped marks, selection scope from 5 and the rail mockup.

**Outcome** X10 ([70-playtest](evidence/studio-desktop-ux/shots/70-playtest.png), [80-1920-targets](evidence/studio-desktop-ux/shots/80-1920-targets.png)). Visits alone cannot claim work is complete.

**Changes for members** [Stage state](../../apps/studio/src/studio/shell/stage-state.ts) uses the furthest visit and an optional issue count for Game and Targets, and active Apply history for Optimize. [Production](../../apps/studio/src/studio/production.ts) registers no `issueCount`, so the fallback zero proves nothing. Propose amending the [redesign rule](studio-redesign.md#stage-state) with a new per-stage evidence selector in the production registry. Derive it from the current revision, active wager and pending editor. Show no tick for absent, stale or unknown evidence. Propose counting valid untouched defaults.

| Stage | Proposed evidence outside the current stage |
| --- | --- |
| Game | Require a committed definition passing existing [draft and mode validation](../../apps/studio/src/model/lines-draft/decode.ts) with no pending Game edit. Invalid symbols, reel or rule references and unresolved math block. J3’s row-suggestion warning alone stays advisory while the game is playable. |
| Targets | Reuse the [active mix](../../apps/studio/src/targets/live-mix-view.tsx) balance test. Pending target edits, invalid partition, unresolved shares, unknown contribution or invalid feature allocation block. This tick means configured, independent of discovery, export or an optional feasibility check. |
| Optimize | Tick only with evidence of Apply. Show optional before passing it and a labelled dash afterward without Apply. A reopened game lacking history has unknown provenance. Never assert that optimization was applied or deliberately skipped without evidence. |
| Generate | Require a settled, verified frozen draft match. With 5, also require the saved-game association on reopen. A manual unrelated pick can expose evidence without earning a tick. |
| Analyze and Export | Preserve result-based section locks, open exceptions and delayed resolution. No inferred completion or durable verification. |

Keep the current number, collapsed cues, phone equivalents and visit tracking needed to retain mounted stages. Do not persist new milestones without a separate decision.

**Verify** In `shell` and `full-workflow`, test valid defaults, missing evidence, J3 warnings, invalid rules, unallocated targets, pending edits, wager changes, Skip, unapplied completion, Apply, Undo/Redo, stale results and reload with and without selection. Use injected selections independently of 5, then verify automatic reopen.

### Slice 24: Section links and browser history

- **Status:** proposed
- **Gates:** Owner approves the navigation mockup, browser history behavior and explicit Export link precedence.

**Outcome** X12 ([13-jump](evidence/studio-desktop-ux/shots/13-jump.png), [11-symbols](evidence/studio-desktop-ux/shots/11-symbols.png)). Back returns to a section and saved game links restore the intended view.

**Changes for members** [Host routing](../../apps/studio/src/studio/host.tsx) pushes explicit stage changes and replaces the entry during stage synchronization. [Section selection](../../apps/studio/src/studio/shell/stage-state.ts) uses the registry’s per-draft signal outside `writeRoute`. Add a validated section query keyed to registry IDs alongside `studio-preview` and `studio-draft`. Preserve draft identity in history state and unrelated query values.

Observe the active section and make one history entry per explicit navigation, including a combined stage and section jump. Replace automatic corrections. Avoid duplicating a stage push or overwriting an incoming section during restoration. Back and Forward select the corresponding section even within one stage, without pushing again. Wait for the target draft’s settled selection under 5 before resolving result links. Keep normal Export entry on Readiness. Propose honoring explicit section links after restoration and eligibility checks. Fall back safely on unknown, unauthorized or locked destinations with the existing lock notice. Preserve dirty/pending guards and tour isolation. URLs cannot reconstruct unsaved work.

**Verify** In `shell` and `jump`, cover rail, palette, in-editor links, saved reload, old URLs, Back/Forward, locked links during delayed selection, blocked edits and tour exit. Verify both the address and active content after each transition, including consecutive same-stage choices and a cross-stage jump that takes one Back to undo.

### Slice 24a: Tour entry without a second rail

- **Status:** proposed
- **Gates:** Owner chooses Tour or contextual Help and approves the launcher mockup.

**Outcome** J7 ([13-help](evidence/studio-desktop-ux/shots/13-help.png)). Tour entry is distinct from workflow navigation.

**Changes for members** [Help](../../apps/studio/src/studio/workflow-help.tsx) lists actual tour launchers. Prefer a labelled Tour entry, live and current-section starts and an expandable tour chooser, keeping all launch IDs available without duplicating the rail at first glance. This would revise Decision 22. Alternatively keep Help and show contextual guidance. Keep Continue unobscured and launchers secondary.

**Verify** In `shell` and `tour`, cover live and specific launches, pending edits, dismissal, focus return and tour exit. Check every tour remains reachable without polluting history.

### Slice 25: Playtest Space shortcut

- **Status:** proposed
- **Gates:** Owner reviews the reproduced focus behavior, resolves Space on focused controls and verifier parity, and approves the shortcut hint mockup.

**Outcome** J12 Space ([70-playtest](evidence/studio-desktop-ux/shots/70-playtest.png), [70-playtest-spun](evidence/studio-desktop-ux/shots/70-playtest-spun.png)). Keyboard users can predict when Space spins.

**Changes for members** The reported no-op is unconfirmed. [Playtest](../../apps/studio/src/playtest/playtest-view.tsx) yields to focused buttons. Native activation of the [rail](../../apps/studio/src/studio/shell/rail.tsx) can close Playtest or change stages through the [shell](../../apps/studio/src/studio/shell.tsx). Prefer keeping native activation and making the cabinet focus target and shortcut hint clear. Consider focusing the cabinet on explicit entry if focus remains on a toggle. Preserve Rules 5a and 7 and Decision 66.

Decision 41 aligns Spin and Skip with the [offline verifier’s separate handler](../../apps/studio/src/verifier/offline-playtest.tsx). Check parity without importing private Studio code there. Return any proposed divergence or verifier change for explicit review.

**Verify** In `playtest`, record actual focus and enabled state on entry by rail, header, P and Jump to where available. Press Space and distinguish activation, closure, navigation and a disabled no-op. Extend `cabinet.test.tsx` for one spin or mid-spin skip with cabinet focus and no duplicate native action. Exercise disabled Spin, text entry, composition, sliders, menus, dialogs, tours and repeats. Check verifier Spin and Skip in `consumer-verifier.spec.ts`.

### Slice 26: Use wide desktops without stretching rows

- **Status:** proposed
- **Gates:** Owner resolves the Full width conflict and approves both preference mockups, panel widths and transitions.

**Outcome** X5 ([80-1920-targets](evidence/studio-desktop-ux/shots/80-1920-targets.png), [80-1280-targets](evidence/studio-desktop-ux/shots/80-1280-targets.png), [11-symbols](evidence/studio-desktop-ux/shots/11-symbols.png), [11-paytable](evidence/studio-desktop-ux/shots/11-paytable.png), [51-an-overview](evidence/studio-desktop-ux/shots/51-an-overview.png)). Labels and values stay near each other as the workspace grows.

**Changes for members** Try a roughly 1100px reading width for wide tables and forms in Targets, Symbols, Paytable and Analyze. Starting around 1600px viewport width, use available workspace width after rail, inspector and gutters to place presets and feasibility beside the mix, or share bar and notes beside Symbols. Stack when either panel would crowd its content. [Preferences Decision 2](studio-preferences.md#decisions) preserves Full width as the default. A fixed panel cap could make that choice indistinguishable from Centered. Compare a cap on individual panels inside a full-width workspace with limiting only the span between columns. Preserve the saved preference and default, local scrolling in wide matrices and chart/table alignment. Avoid a global shell cap.

**Verify** Check the transition on either side of 1600px as well as the common widths, both rail states and both preferences. Run `preferences`, `targets-preview`, `symbols-preview` and `analysis` with long labels, expanded checks and high precision. Confirm logical reading order, no page overflow or inaccessible actions and no duplicated controls.

### Slice 27: The first save keeps its runs

- **Status:** in progress
- **Merge:** after testing

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/565 (f25f7f4a70acb887b472a1fe0e5cbb35959ce196) on Dec 23, 2026.

**Outcome** A run made before the first save belongs to the saved game, in every browser (Decision 6). Observed: Quick start, search, Analyze, Export, then Save stores the run with no game. A clean browser then locks Analyze and Export, and Generate says no saved result matches while listing the matching row as “Account run”.

**Changes for members** After the first save, Home shows the game as Generated, a clean browser opens on its result, and Export can include the visual kit. Deleting the game now also deletes those runs, their bookmarks and their packages (Decision 11).

**Proposed: which runs qualify**

- Studio keeps a list of run IDs for the open draft, held above the stages so that leaving a panel or a pending sweep cannot lose it. An ID joins when the draft submits a search or sweep point without a game, including between a failed first save and its retry. A run derived from a listed run joins too: more seeds, reclassified buckets, refined weights or diversity.
- Leave out tour runs, runs only picked from Saved results, and a live search resumed from another draft. Never infer a link from matching math.
- The server accepts only the caller’s own Lines generation runs that live [run history](../../crates/emotiona-api/src/jobs/history.sql) would list: driver `lines-generation-v1`, a `generation_runs` row, not a tour run, not purged and not expired. Each must have no saved revision and no link to another game. Optimize jobs share the table, so test that they are refused. No run ever moves between games.

**Proposed: how the link is made**

- Saving is unchanged. After the first draft write succeeds, Studio calls a new owner-only action that links listed runs to one active game. It is the only way an existing run gains a link. It handles up to 64 IDs, the most jobs an account retains, and reports each as linked, refused or not found.
- Repeating it is safe: a run already linked to that game counts as linked. Each attempt sends every outstanding ID under a new operation ID. Drop linked and refused IDs. Keep one that is not found only while its submission is unsettled, and send again when it settles.
- On failure, retry with increasing delays while the game is open. Keep the outstanding IDs in this browser with the game, so opening it here again resumes. Stop when the list is empty or the game is archived or deleted. After three failures, Studio’s existing alert says “Saved, but some results are not attached to this game yet. Studio will keep trying.”
- A resent search repeats its original request, including whether it named a game. In `enqueue_run_for_game` in the [job store](../../crates/emotiona-api/src/jobs/store.rs), a request that names no game must return its existing run even if it has since been linked. Today that is a conflict. Naming a different game stays one.
- The API serves Studio’s files, so both ship and roll back together. Only an open tab can differ. An older tab saves as before without linking. A newer tab after a rollback still saves, and treats the unknown action as a failed attempt. No schema change is needed.

**Limits to keep and state**

- Linking changes no quota, reservation, expiry or bookmark. Runs stay owner-only, including when the game is public. Runs derived later from a linked run inherit its game, as now.
- The list ends if the draft closes before its first save (Decision 12). Reopen draft starts a fresh draft that keeps its chosen name (slice 7) but not the list. Those runs stay account runs until they expire. Do not backfill older runs.
- Duplicates, forks, copies of a shared revision and “save as new game” start with no runs and claim none. The delete dialog promises that “Pre-save runs” stay intact. Say that runs made before the first save are deleted with the game.

**Saved history** [Run history](../../apps/studio/src/studio/run-history.tsx) decides from the revision’s game, so it calls this game’s linked runs “Account run · no saved game”. Use the stored link: list runs linked to this game as “This game” and unlinked ones as “Account run”, including runs that only name one of this game’s revisions. Leave out runs of other games, which their own history lists. Show “No generation runs for this draft yet” only when none is linked. This amends slice 4’s rule for the filter and label. After linking, refresh history and Export readiness in place and keep the selection.

**Verify** Add `studio-save-journey.spec.ts`, since no spec covers this path. At 1440×900 and 390px, run Quick start, search, Analyze, Export and Save, then reopen in a new browser context. Expect Generated on Home, unlocked Analyze and Export, an available visual kit, and “This game” in both lists. Repeat once from a named Minimal game. Test the action with Optimize, tour, purged, expired, linked, revision-linked, unknown and other owners’ IDs, 65 IDs, and an archived game. Test a failed save followed by another search, a save during a running, paused or unsettled search or sweep, a lost link response, a closed tab, an older server, the resend, and deletion with bookmarks and packages. Update the dialog assertion in `saved-history.test.tsx` and the run history tests.

### Slice 28: Generate says whether its result is current

- **Status:** in progress
- **Merge:** after testing

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/565 (f25f7f4a70acb887b472a1fe0e5cbb35959ce196) on Dec 23, 2026.

**Outcome** Generate’s badge and header describe the draft as it is now. Observed: changing a Targets preset after a run leaves “Matching result” and offers only Budget and Analyze result. A finished run’s row says “Running” until the panel reopens. Finished vessels read “Filling” under “Quotas filled”.

**Changes for members** After an edit that changes the math or payout plan, the result is marked as earlier and Search again becomes the main action. Undoing the edit restores the match.

The slice covers:

- One rule for the badge and header, reusing the comparison in the [run draft notice](../../apps/studio/src/runs/draft-notice.tsx): matches, changed, or unconfirmed when either payout plan is unknown. Apply it on every committed edit to the run Generate shows. That is the finished search on screen, even though Studio has not selected it yet, or else the selected run. Replace the `linkedMatch` flag, which is set at selection and never rechecked, for these two uses.
- **Proposed** badge, for a run linked to this game: “Matching result” when it matches, “Earlier version” when it changed, otherwise “This game”. Other runs keep “Other game”, “Account run” or no badge, whatever they match. Add no explanatory sentence.
- **Proposed** actions, whichever game the run came from: when it is changed or unconfirmed, Search again is primary and Analyze result secondary. While checking, keep the current order. When it matches, keep slice 5’s order, or the shortfall recovery actions. This narrows slice 5’s rule. The header after a run in the same session lacks Search again altogether, so add it in the slot the saved-result header uses. Phones show only the primary action. Analyze stays reachable from the stage bar.
- With complete-round targets, Studio withholds Search again because searches cover payout targets only. There, make the existing “Review payout-only launch” primary instead, at every width. It opens the search settings and their confirmation.
- Refresh history when a search finishes, fails, pauses or stops, so its row changes in place.
- **Proposed** wording: use “Filling” only while a search or its replay runs. Afterward say “Full”, “Minimum met” or “Below minimum”, in vessels, phone rows, the bucket inspector and screen-reader text. Remove “~15s choreographed demo” from the idle page.

This changes wording and button order within existing slots, so it needs no mockup under Decision 10. It leaves the rail alone. The rail’s Generate tick uses a looser comparison and can differ until slice 23.

**Verify** In `generation-service`, `live-generation` and `full-workflow`, at 1440×900 and 390px, finish a run and, before opening Analyze, change a preset, undo, redo and search again. Repeat with a reopened result. Cover an edit during a search, a wager change, an unknown plan, complete-round targets, results from another game and no game, shortfall, pause and Stop. The badge and header must agree after each step.

### Slice 28a: See and stop a result expiring

- **Status:** proposed
- **Gates:** Owner approves the Saved results mockup, including the Keep action and expiry wording.

**Outcome** Nobody loses a result to a deadline they never saw. Generate’s rows show no deadline of their own, only “24h retention” above the list. The bookmark that prevents expiry exists only in Saved history.

**Changes for members** Propose an expiry such as “Expires in 5 hours” on each unbookmarked row, and a Keep action that sets the same bookmark as Saved history. A kept row says so and can be released. Explain that bookmarks still count toward storage. Change no retention period or quota. Slice 8 keeps the bookmark in Saved history.

Home still returns a game to Draft once its results expire. Saying “expired” there would need a new stored marker, because expired history keeps only 256 rows per account, so it is out of scope.

**Verify** In `generation-service` and `saved-history`, keep and release a result from either place, let an unkept one expire, and hit the storage limit. Check failure and retry, a row that expires while open, and 390px touch targets.

### Slice 29: An Export verdict that agrees with its button

- **Status:** proposed
- **Gates:** Owner approves the Readiness mockup on desktop and phone, including the verdict wording, the combined save and download action, and the mismatch placement.

**Outcome** The verdict, its cause and the button tell one story. Observed: an unsaved draft shows “Verified · Mandatory checks passed” beside a disabled “Verify and download”. The cause is the sixth row. After the payout plan changes, the headline stays “Verified” and the notice is last on the page.

**Changes for members** Build the [verdict](../../apps/studio/src/export/readiness.tsx) from three independent facts, in this order. First come the run’s own checks: Verified, Incomplete or Invalid, as now. Next comes its match with the draft, unsaved edits included. Propose “for an earlier plan” when only the payout plan changed, “for an earlier version” when the math changed, and a plain note when Studio cannot confirm. Offer Generate beside it. A mismatch never blocks downloading the earlier result. Last comes what the draft still needs, as “Save to download”. The button shows the first that applies, with its reason beside it:

| Condition | Proposed action |
| --- | --- |
| Pending edit or save conflict | Resolve it |
| Checks block the chosen package | Go to Generate. An Incomplete run can still download its Development package |
| Never saved, or unsaved edits | Save and download |
| Otherwise | Verify and download |

Save and download needs a save that reports saved, failed or needs review, since today’s Export save returns nothing. Fix the run, package type and options when it is pressed. Download only after saved, and do not let the refresh after saving or linking cancel it. If the save fails, stop. If the check fails, keep the save and offer Retry. A download still needs a saved draft, and the [checks before download](../studio-design/math.md#required-checks-before-download) stay.

**Verify** In `feature-export`, `generation-service` and `showcase-starters`, cover each action and their combinations on desktop and the phone dock, above all unsaved with a changed plan, and unsaved with Development only. Test a failed save, a conflict, a repeated click, an edit during the save, and undo back to a match. `feature-export` expects a disabled download until Save. Replace that with the combined action. Reopen the package. With 27, a first save made here must also link the run.

### Slice 30: A way out of every pending edit

- **Status:** in progress
- **Merge:** after testing

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/565 (f25f7f4a70acb887b472a1fe0e5cbb35959ce196) on Dec 23, 2026.

**Outcome** Every unapplied edit can be finished or dropped from where it blocks. Observed: one nudge of a paytable award disables Continue, Playtest and every Targets control. The notice says “Return to Game to finish the unapplied edit.” and offers nothing to press.

**Changes for members** The notice on other stages gains Apply and Discard, and the edit’s own stage shows the same pair by its header (Decision 7). Both places exist, so this needs no new mockup. On other stages, the notice card already holds a Discard button when the edit’s stage is unavailable. Put the pair there, in the group Win rules uses. At 390px it sits under the text, left-aligned, 44px high, and wraps. On its own stage, use slice 3a’s places: below the desktop heading, inside the phone sheet, or in the phone dock when the sheet is closed.

**Proposed** treatment for each kind of pending edit, covering every owner in Studio today:

| Pending edit | Actions |
| --- | --- |
| Paytable award | Apply with the label its policy already gives, such as “Apply & lock” · Discard |
| Paytable default increment, reel frequencies, independent weights and symbol settings | Apply with the label already on the form · Discard |
| Win rules | Keep its actions and add them to the notice on other stages |
| Invalid value in the Targets mix | Discard only, restoring the last valid value. Valid values already apply at once |

The slice covers:

- Each editor registers apply, discard and its typed input with the pending edit. The input must not depend on a mounted form. The [shell](../../apps/studio/src/studio/shell.tsx) calls them and never duplicates validation.
- Rotating, resizing, closing a panel or changing stage never drops a pending edit. Today, switching to the phone layout from another stage discards it, because recovery looks at the open stage. Look at the edit’s own stage instead.
- **Proposed:** extend Decision 4 to these edits, so dismissing their Inspector also waits for Apply or Discard.
- A successful Apply is one undo step, keeps the current stage and clears the notice. A rejected Apply returns where the problem is. Studio opens that stage, section, Inspector or phone sheet, and any closed disclosure, then focuses the field with its error in the page. Validate the typed input, not a hidden form, so no browser bubble is needed. Discard restores the last applied value without an undo step. Name the edit in the notice, accessible label and help text, which now mention only Win rules and Priority. Point the “before starting a tour” message at the same actions.

**Verify** In `lines-journey`, `reels-preview`, `symbols-preview`, `targets-preview`, `paths-preview` and `shell`, apply and discard each kind from its own stage and from another, at 1440×900 and 390px. Reject an Apply from another stage for each kind, including one inside a closed disclosure. Rotate both ways on both stages. Cover a mode change, undo, Back, Save and a tour start. Update the notice text in `paytable.test.tsx`. Keep `paytable-apply` and other tour targets working in `tour`.

### Slice 31: Share a game and send its evidence

- **Status:** proposed
- **Gates:** Owner approves the sharing, recipient and Export mockup on desktop and phone, including where Share lives and which owner identity a recipient sees.

**Outcome** Sharing is one visible action that ends with a copied link, and the recipient knows what they received and from whom. Observed: the designer must name a revision, choose it, share it and confirm, then gets a link with no copy button. The recipient sees “Shared revision · v1”, and the copy is a game titled “v1”.

**Changes for members** Propose a Share action for saved games that opens a dialog:

- Name and share the current version, or pick an existing revision. If the current saved version already has a revision, offer that one first. Never-saved, pending and archived games explain what to do first.
- Before anything is written, say who can open the link, that it holds the design and artwork, not results (Decision 8), and that it shows the game’s name, later renames and the owner’s username. Keep the notice about original Studio results. Canceling here changes nothing.
- Confirming saves unsaved edits, names the revision, makes the game public, then shares it. These are separate requests. Stop at the first failure, say what is already done, and resume there with the same operation and revision. A retry never names a second revision.
- Show the link with Copy link and its feedback, and a selectable link if copying is blocked. Keep Stop sharing and Make private, and their effects.

For the recipient, show the game’s name, revision and owner before they copy, with a sentence that results are not included. Propose showing the owner’s username. The [public games list](../../crates/emotiona-api/src/games/store/read.rs) already returns title and username to signed-in members, but a shared revision returns neither. Add them to its response only while that revision is shared, also when the owner reads it, and never an email. Title the copy after the game and keep the revision name as its origin.

In Export, explain how to send evidence: download the archive, send the file, and send the `/verify` link. Name the three identities to compare in both places: math, payout plan and run hash. Use one set of names, since Export says “Frozen payout plan” where the verifier says `planHash`. Any verifier wording change is part of this review. Do not build a combined link or upload archives.

**Verify** In `saved-history`, `saved-game-lifecycle.spec.ts` and `consumer-verifier.spec.ts`, use two accounts to share, copy, revoke, reopen a revoked link and make the game private. Share with unsaved edits and check the recipient gets them. Fail each step, lose its response, and close and reopen the dialog, expecting one revision. Cover a blocked clipboard, long names, a rename after sharing and an archived game. Confirm a recipient never receives runs or an email, and an unshared revision returns no title or username. Check the copy’s name and that it has no runs. Follow the Export instructions with a real archive and match all three identities. Repeat at 390px.

### Slice 32: One name and an honest promise for the live tour

- **Status:** in progress
- **Merge:** after testing

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/565 (f25f7f4a70acb887b472a1fe0e5cbb35959ce196) on Dec 23, 2026.

**Outcome** The tour has one name, and its card describes what it shows (Decision 9). Observed: Home promises “See a game go from reels to export”, but the tour opens on Playtest and ends with Game. The tour is also called Quick tour and Guided tour. Home is also called Welcome.

**Changes for members** The tour itself does not change. Its order stays Playtest, Targets, Optimize, Generate, Analyze, Export, then Game, with the same 21 steps, timing, targets and closing actions. Section tours and the full tour keep their order too.

**Proposed** names and wording:

- On Home’s tour card, replace “See a game go from reels to export” with “Watch a finished game play, then see how it was made”. Keep the line below it, since the tour does visit all six stages.
- “Live tour” everywhere for this tour, including the closing card, status label and errors. Section tours are called by their section, and the longer walk is the “Full tour”. Rename no internal IDs.
- “Studio home” for the place, replacing “Welcome” in the tour, the deleted-game recovery in saved history and the update notice. The unsaved-changes prompt already says it. Keep “Your games” as the page heading.
- Replace jargon such as “holdout-verified champions” and “pool diversity fitting” with what the viewer sees, in the steps and the closing summary. Change the sign-in carousel’s “Genetic” label to “Optimize”. Replace the empty list’s offer to “let the tour build one while you watch”, since the tour keeps nothing. Say “Start from a template below, or watch the live tour.”

This changes wording only, so no mockup is needed. Update the names in the [tour guide](../studio-design/guided-tour.md) and the [Studio design guide](../studio-design/README.md). Slice 7’s mockup shows the old Home heading as context only.

**Verify** Run `tour` through all 21 steps at 1440×900 and 390px, checking that the longest new text fits each card and stays readable within its step’s time. Update names and copy in `catalog.test.ts`, `controller.test.tsx` and `studio-tour.spec.ts`, and in the Home, sign-in, saved history and release update tests. The step order assertions must pass unchanged. Check that nothing visible still says Quick tour, Guided tour or Welcome for these.
