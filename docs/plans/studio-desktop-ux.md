# Studio desktop UX

**Status:** proposed

Proposed Dec 20, 2026 from the [desktop critique](evidence/studio-desktop-ux/desktop-ux-critique.md). The owner approved Draft 1 for slices 1, 2, 3, 3a and 4 as written on Dec 20, 2026. Slices 27–32 were proposed Dec 23, 2026 from a [hand-off walk](#hand-off-walk) through generating, saving, reopening and sharing a game. Slice status records implementation authorization separately.

On Dec 24, 2026 the owner said “Build them all merge on green”. Every slice not merged by then (8, 12–26, 24a, 28a, 29 and 31) merges on green, and the owner’s hands-on testing is waived for them. Their remaining gates still apply.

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
| Hand-off | Start 27, 28, 30 and 32 in parallel. 27 is the first milestone: a run made before the first save belongs to the game. Integrate 28 after 27 in Generate, then 28a. Merge 28a before 8, which moves its expiry and Keep line into the new history dialog. Merge 29 before 31, since both change Export and 31’s mockup shows 29’s verdict as context. |

Only `Depends on` expresses a required prior merge. Each slice owns its named behavior, tests and affected tour targets. Coordinate edits to shared files including `studio/production.ts`, `studio/host.tsx`, styles and tour fixtures in integration.

**One owner per change** A mockup specifies only its slice’s work. Show shared elements as context using the current or already approved design and identify which slice owns them. Integrate shared controls first where both are ready. Before developing or integrating an overlapping view, reconcile it with the latest approved revisions. Bring any conflict or change to an approved state back to the owner for a revised mockup and reviewed plan update.

| Shared surface | Ownership |
| --- | --- |
| Actions and status | 1 owns the shared treatment and its listed call sites. 8 owns Refresh, 12 owns the Open cue, 16 owns Features actions and 17 owns feasibility status. |
| Choice controls | 2 owns the common selection treatment and its listed sites. 6 owns Generate budget cards, 10 owns Optimize tuning choices and 20 owns the mode picker. Use the guide’s existing classes until the common control is available. 3 owns sub-tabs, 3a the shell reset. |
| History | 4 owns the response, reader, shared types and data adapter. 8 owns the history surface, 5 selection and Generate rows, 11 display names. Recheck all against the same contract fixtures. 27 owns linking and which game each run is said to belong to. 28 owns the match status and actions in Generate but not the rail’s tick, and 28a the expiry and Keep line on its rows and in Saved history. 8 moves the results of 27 and that line unchanged. |
| Rail | 13 owns the Targets percentage in `stageMetas` and figure placement. 23 owns completion evidence and marks in `stage-state.ts`. 24 owns navigation history. |
| Export | 29 owns the Readiness verdict, the save row, the download action and where a mismatch appears. 31 owns the Send this result panel and the identity names. 22 owns the PAR sheet, replay and remaining notes. |
| Pending edits | 30 owns the notice, header and phone actions for every pending edit. 14 and 15 own the fields inside each inspector. |
| Sharing | 31 owns the share action, link and recipient view. 8 owns where the rest of saved history goes and leaves sharing where 31 puts it. |
| Tour and Home | 32 owns tour names and wording. 24a owns the launcher and 12 the Home layout. Both use 32’s names. |

[PR #545](https://github.com/octadecimal/emotiona/pull/545) merged at `83bb5df1`. Slice 1 preserves its Apply warnings and shortfall recovery. Reconcile the mockups for 5, 6, 10, 17, 18 and 24a against the merged feasibility, shortfall, Optimize, Targets synthesis and tour changes before approval. Preserve the fixes and `targets-volatility-synthesis` coverage without duplicating them.

## Checks

Each **Verify** adds to these checks. Browser names below abbreviate [Studio specs](../../apps/studio/e2e/) as `studio-<name>.spec.ts` unless written in full.

- Reproduce behavior in focused tests before changing it. Run `corepack pnpm check` and affected `corepack pnpm exec nx run studio:e2e -- <spec>` journeys, including `tour` for moved targets. Check undo, redo, save and reopen for edits. Keep draft, pending, permission, error, tour sandbox and reduced-motion behavior intact.
- Compare approved frames at matching widths and states. Check 1280×720, 1440×900 and 1920×1080 for clipping and alignment, both rail widths, and 390px for regressions. Check focus, keyboard operation, labels, contrast and non-colour cues. Use Rules 1–7, shared controls, spacing and type roles. Document new patterns in the guide.
- Follow [repository verification and preview instructions](../../AGENTS.md#verification). Include paired captures and account for every difference before PR review. Keep isolated local and tailnet previews available through CI. Require current-head checks, owner testing and explicit merge approval, including any visible deviation. For slices marked `Merge: on green`, current-head checks replace owner testing and merge approval, but a visible deviation still needs the owner’s approval.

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

- **Status:** merged in #567
- **Merge:** on green

New game opens a chooser of every registered template plus a Minimal game, with a name field, and nothing is created until Create draft. The user asked on Dec 23, 2026 for the open choices to be decided on their behalf.

Rules:

- Template cards and Quick start stay one click and do not ask for a name.
- The chooser opens with 5×3 Lines selected and its name highlighted. The name follows the choice until it is typed over.
- Only a blank name is invalid, with an 80-character limit. Duplicates are allowed. Rename keeps its own limit. Reopen draft keeps the chosen name for the session.
- The Minimal game is 5×3 with all six symbols, the 5×3 Lines reels and paytable, one payline and no features. It is offered only in the chooser.
- It has its own payout targets: 96% RTP and 65% hit rate (volatility σ 0.87×), with no win 35%, 0.1× and 0.2× 2% each, 0.5× 4%, 1× 20.6% and 2× 36.4%. Everything from 5× up has a locked zero share, and the cap stays 5,000×. The build coordinator chose this because the starter targets could not complete on one line: only one reel-stop combination in 100,000 pays 25×. These targets completed 5 of 5 Standard searches with a verified export.

### Slice 8: Saved history outside the menu

- **Status:** merged in #579
- **Merge:** on green

Saved history is one dialog with Draft steps, Revisions and Runs, and Personal library has its own. The game menu keeps only the rows that open them and manage the game. No server change; every action keeps its disabled conditions and ownership checks.

Rules:

- The history dialog keeps one height, scrolls only its panel and reopens on the last tab used while the game stays open. On phones both are sheets over More.
- Escape and Close leave the menu open beneath and return focus to the opening control, or to the Saved history row. A running request locks the dialog.
- The dialog’s contents load on demand, to keep Studio’s first load within budget.
- Name revision shows the first reason that applies, and each revision is a row that opens one at a time.
- Each run row reads its draft match beside its seeds. Storage details compares reserved bytes with the limit, because the server enforces that figure.
- “Open another Lines draft” and the “Draft name” field are gone: Studio home and Rename cover them.

### Slice 9: Clean starter paytables

- **Status:** merged in #563
- **Merge:** on green

Unmodified templates and Quick starts open without paytable progression warnings. Orchard Free Spins' Star and Cascade Temple's Relic Orb use the Medium tier, with awards and math identity unchanged.

Rules:

- Fix starter conflicts in starter metadata; keep validation so a genuinely impossible row still warns until corrected.
- Keep the stored tier in saved games without migration.

### Slice 10: Optimize before and after a run

- **Status:** merged in #571
- **Merge:** on green

Optimize shows one "Before you run" panel until a run starts, then run progress, figures, charts, candidates and adjusted values. The heading carries the run state, and the candidate hero leads the inspector with the canonical hash under Details.

Rules:

- The header action is the only primary button. Playback, priority and verification stay with the panels they describe.
- Use Evolve (genetic), Step search, Run optimization, Adjusted values, Search budget, Base weights and Free Spins weights. Keep precise terms on hover and focus.
- Group candidate edits by their own field, never by display labels.

### Slice 11: Recognizable run names

- **Status:** merged in #557
- **Merge:** on green

Generate, Analyze, Compare, Export, Run history, and Targets share `runs/run-label` to display recognizable run names from local creation time, proven seed budget, and actual retained rounds.

Rules:

- Never infer a preset name from seed count alone or substitute a retention cap for actual retained rounds.
- Disambiguate colliding labels with the short run ID, fall back cleanly when metadata is partial, and keep full IDs as keys and in expandable details.

### Slice 12: Home for new and returning designers

- **Status:** proposed
- **Merge:** on green
- **Gates:** Owner approves the empty and populated Home mockup and the exception to saved-games-first ordering.

**Outcome** J5, X1 Home ([01-home-full](evidence/studio-desktop-ux/shots/01-home-full.png), [74-home-saved](evidence/studio-desktop-ux/shots/74-home-saved.png), [74-home-actions](evidence/studio-desktop-ux/shots/74-home-actions.png), [75-library](evidence/studio-desktop-ux/shots/75-library.png)). Templates lead when the library is empty. Returning designers have room to find and manage games.

**Changes for members** Amend redesign Decision 3 only for confirmed empty libraries. Keep the still tour card out of the table’s way and retain columns and draft/generated states under Decisions 23 and 26. Show small static grid previews, clear hover/focus and passive kind labels. Move offline verification to the footer, explain the Development build label, and style Personal library as a disclosure.

In `studio/saved-history/saved-chooser.tsx`, preserve the existing stretched name button over the editable row, add clear row hover and focus and keep Actions independently clickable. Remove only the redundant `aria-hidden` Open cue and retain the button’s accessible name. Use menu items and danger styling for permanent deletion.

**Verify** In `welcome`, `release-history.spec.ts` and `saved-game-lifecycle.spec.ts`, distinguish empty, loading, failure, filtered, archived and populated states. Check long names, pagination, unavailable saves and keyboard row actions. Actions never open the game. Keep tour, library, verifier and changelog reachable.

### Slice 13: Game overview, summaries and symbols

- **Status:** proposed
- **Merge:** on green
- **Gates:** Owner chooses summary or removal for Overview and approves the summary, figure placement and symbol guidance mockup.

**Outcome** J10, J11, X4, X11 Custom artwork and Symbols polish. A designer can find issues, the next action and what can change about a symbol.

**Changes for members** Prefer keeping the Overview landing and themed preview from redesign slice 10. Replace the duplicate section list with key figures, actionable issues and a pointer to the existing next step. Removing Overview instead requires revising landing, tours and links. Use one compact unselected Game summary in Overview and Symbols. Keep the rail footer as persistent RTP/hit reference. Drop the rail’s Targets percentage, repeated subtitles and inspector cards. Keep distinct planned, actual and editable figures in context, including the Targets metrics from redesign slice 11 and a fallback when the rail is collapsed.

In `editor/symbols-library.tsx`, label reel shares with a legend and hover/focus values. Explain that general Add is unavailable. Point to existing Enable, Disable and confirmed Delete in Symbol settings, with restrictions. Keep the table read-only and use sentence case for Custom artwork.

**Verify** Compare [10-overview](evidence/studio-desktop-ux/shots/10-overview.png), [11-symbols](evidence/studio-desktop-ux/shots/11-symbols.png), [12-symbols-selected](evidence/studio-desktop-ux/shots/12-symbols-selected.png), [20-targets](evidence/studio-desktop-ux/shots/20-targets.png) and [71-collapsed](evidence/studio-desktop-ux/shots/71-collapsed.png). In `symbols-preview` and `shell`, check independent weights, unequal strips, disabled symbols, blocked deletion, cancel and usage links. Confirm target edits update displayed figures.

### Slice 14: Reels and Paytable inspectors

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the open choices that day. The [inspector mockup](mockups/studio-desktop-ux/14.html) is the result; its figures and art are sample data.

Reels, in `ReelsStageInspector`:

- The strip length field becomes a label-left row like Lock reel (`studio-reel-stop-field`: “Strip length” in the 104px column, then the input), 8px above “Rebuild this reel”. Names, bounds and disabled conditions stay.
- A hairline and a `p` with `ui-eyebrow`, “Selected symbol”, start the symbol part, whether or not a stop is selected. The `ReelInspector` shown from other sections does not get it. The symbol name below it stays the `h3`, under the inspector’s `h2`.
- `studio-reel-stats` becomes one row of three equal columns, label above figure, with no hairlines between them. The “Each stop represents” note stays. Set the gap in `studio-reel-inspector` to 8px.
- Every other control keeps its order, name and disabled conditions, including Length with its bounds, Lock stop, Lock reel and Lock count. The three disclosures stay closed.

Workspace panels:

- Composition drops “all six symbols”. Render the text column only when at least one reel is missing a symbol, for every row, so the bars stay aligned. It then shows “no Star” or “2 symbols absent” and stays blank for complete reels. Phones still hide Composition.
- Delete the `studio-symbol-note` paragraph in `symbols-library.tsx` that repeats the grid, reels and paylines under Reels, Paytable and Features, at every width. The mode picker and inheritance bar already name the mode. Slice 16 does not repeat this.

Paytable, in `PayFields` with `showFooter`:

- Every field uses the label-left row, with labels in the 104px column. This includes Optimizer control, Preference, the preferred award or ratio, Cell increment (×) and Default increment (×). The last two replace “Cell increment ×” and “Default increment ×” wherever they appear. “Keep equal awards tied” keeps its checkbox beside its label.
- After Award, Lock, Bounds, Step, the edit actions and the Suggest section comes a `details` named “Advanced”, with class `studio-pay-disclosure`, inside the same form. It holds Optimizer control with its help, the Preferred fields and their common awards, Cell increment (×) with its hint, and “Keep equal awards tied”. Find on reels, Fit this paytable row, Paytable settings and the closing note follow. Common awards for a Locked edit move up to sit right after Step.
- Advanced starts closed. Its summary shows the current values at the right, such as “Auto · 0.1×”, which replaces the “Increment · 0.1×” line. A `ui-chip` reading “Not applied” precedes them while a pending edit differs from the applied policy, preference, preferred amount, increment or tie.
- Keep its open state in `PaytableStageInspector`, because `PayFields` remounts on each revision. Set it from `onToggle`, and set it to open when `revealNonce` changes for a field inside Advanced, since `useRevealField` opens the element directly. It stays as the designer left it across cells and edits, and starts closed again on the next visit to Paytable.
- Errors, the Bounded “Award changes from…” status, Apply and “Cancel edit” stay above it, always visible. Paytable keeps Apply, as Decision 7 says. A rejected increment or preferred amount still opens Advanced and focuses the field through `useRevealField`.
- After Apply or Cancel, focus returns to Optimizer control when Advanced is open and to the Lock switch when it is closed.
- Beside the disabled “Apply to row”, say why and link the text with `aria-describedby`. With no shape chosen: “Choose a shape above to preview it first. Locked cells stay as they are.” With a pending edit: “Apply or cancel this edit first.” On an inherited paytable, use the existing “Inherited from Base game…” sentence there. With a shape chosen, link the existing count, “No awards would change.” or error. The tied note now says to clear “Keep equal awards tied” under Advanced.
- `PaytableInspector`, shown from other sections, changes only its increment label.

**Outcome** X6 Paytable, X7 Game footers, Reels and Paytable polish ([11-reels](evidence/studio-desktop-ux/shots/11-reels.png), [11-paytable](evidence/studio-desktop-ux/shots/11-paytable.png), [12-features-scrolled](evidence/studio-desktop-ux/shots/12-features-scrolled.png)). Common edits fit at 1440×900.

**Changes for members** Change `reel-inspector.tsx`, `reels-editor.tsx`, `paytable-inspector.tsx`, `paytable.tsx`, `symbols-library.tsx` and their styles. The same content fills the phone sheet, where controls and summaries stay 44px tall. Leave slice 30’s pending notice, header and sheet actions alone.

**Verify** At 1440×900, everything from the top of the inspector through Edit distribution (with a stop selected) and through Paytable settings (with no pending edit) shows without scrolling. In `reels-preview` and `lines-journey`, check rebuild, mixed lengths, a missing symbol, next occurrence, inherited cells, locked or unchanged suggestions, invalid increment, preview, apply and cancel. Test the summary, focus and open state with Advanced open and closed, from the form and from the header. Specs that use Optimizer control, Cell increment or the tie must open Advanced first: `lines-journey`, `symbols-preview`, `targets-volatility-synthesis`, `paytable.test.tsx` and `pending-edits.test.tsx`. `pending-edits` and `symbols-preview` also use the renamed increment labels. `paytable.test.tsx` reads “Increment · 0.1×”. Run `optimize-preview` and `tour` too.

### Slice 15: Paylines and Win rules

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the open choices that day. The [lines and rules mockup](mockups/studio-desktop-ux/15.html) is the result; its lines and awards are sample data.

Paylines:

- On desktop, each row’s Status is a switch, as an exception to inspector-only editing. The row and inspector switches share the existing `update` edit: one “Enable line” or “Disable line” undo step, with the same `paylines:overlay` tour event. Using the row switch does not select the line or open the inspector.
- Wrap each row in a `div` with class `studio-payline-row`. It holds today’s row button, now with class `studio-payline-select`, and beside it a `button` with `ui-toggle`, `role="switch"` and `aria-checked`, named “Line 4”. Never nest them. The row button keeps `aria-pressed` and its “Line 4 enabled” or “Line 4 disabled” name.
- Disable the row switch when paylines are inherited, while any edit is pending, and for an off line whose path matches an enabled line. The inspector’s “On” switch changes from a styled checkbox to the same `ui-toggle` button at every width, inside its `studio-line-toggle` label, which keeps the row 44px tall on phones. It keeps its name and disabled conditions and adds the pending one. Remove the `studio-line-toggle input` styles. For a duplicate, link the row’s “Same as line 1” text with `aria-describedby`. The desktop row no longer shows “On” or “Off” as text. A rejected change still reports in the board panel.
- Phones keep today’s row with “On” or “Off” text and no row switch. The switch stays in the sheet, so one tap target fills the row.
- A selected row follows Rule 6: a raised background and 2px mint left edge across the whole row, switch included. Remove the mint `outline` and mint hover border from `paths.css`, and keep the keyboard focus ring. Scope the row button styles in `paths.css` and `game-sections.css`, including the phone rules, to `studio-payline-select` so they do not restyle the switch. Header and rows share an 84px Status column.
- In the inspector, `LineSetSettings` starts 16px below a hairline, so Line coverage no longer touches Duplicate, Mirror and Remove. Remove uses `button button-danger` with the same name and disabled conditions.
- “Generate a set” uses the plain `ui-eyebrow` size. Exclude it from the `.studio-path-inspector h3` size rule.

Win rules:

- Slice 3 already separates Rule settings and Matches from the rule header. Keep its 28px gap.
- “On the test grid”, Active lines and Awards align with the fields around them: no inline padding, a hairline above each, 8px gaps and no filled box behind the result. Limit this to the inspector, because `studio-game-detail-row` is shared.
- Checkboxes in the inspector are 16px, 8px before their label on one line, and never full width. This includes Qualifying symbols, Symbol behavior and pattern fields.
- “More settings” becomes “Advanced” and starts closed at every width. Keep the `studio-win-more` class, because the shell uses it to place the phone sheet’s Apply and Discard. Its contents and order stay, including “Remove rule”, which is not styled as destructive because it waits for Apply.
- Its summary shows a `ui-chip` reading “Not applied” while any setting inside differs from the applied rule, or the rule itself is not applied. With an invalid priority it reads “Check Priority” in `ui-chip-attention` instead.
- The disabled Apply reason ends “in Rule settings, under Advanced.” Change both copies, in `win-rules-editor.tsx` and in the recovery message in `studio/shell/actions.tsx`. A rejected Apply still opens Advanced and focuses the field. When Advanced is closed, resolving an edit focuses the inspector’s active tab, as the shell already does for a hidden field.
- Direction, minimum matches and awards still apply at once, and the rest still wait for Apply (redesign Decision 42).

**Outcome** X6 Win rules, X11 Paylines and both screens’ polish ([11-paylines](evidence/studio-desktop-ux/shots/11-paylines.png), [11-win-rules](evidence/studio-desktop-ux/shots/11-win-rules.png)). Line state and test-grid results are easy to change and compare.

**Changes for members** Change `paylines.tsx`, `win-rules-editor.tsx`, `lines-scenario.tsx`, `paths.css`, `game-sections.css` and the message in `studio/shell/actions.tsx`. Note the row switch as a desktop exception to Rule 6 in the [style guide](../studio-design/style-guide.md).

**Verify** In `paths-preview`, toggle a line that is not selected and check that selection stays, one undo step reverses it and coverage and the test-grid award change. Check pointer and keyboard, a disabled duplicate, an inherited mode, a pending edit, a no-line game and keyboard removal. Paint the same test grid before and after. Check every row state for the selected edge and focus ring, and that a 390px row still opens the sheet. Common Win rules fields through the Advanced summary fit at 1440×900. Update “More settings” in `openWinRule` (`e2e/studio-panels.ts`), `paths-preview` and the reason text it checks, but not the Sweep control of the same name. Desktop tests that reach Priority, Match type, Within this rule or the checkboxes must open Advanced: `paths-preview`, `topology-preview`, `optimize-real-games`, `win-rules-editor.test.tsx` and `pending-edits.test.tsx`. Run `showcase-starters` and `tour`.

### Slice 16: Features and wager controls

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the open choices that day. The [Features mockup](mockups/studio-desktop-ux/16.html) is the result; its values are sample data and its flow canvas is a placeholder.

Feature actions:

- “Test round →” becomes a compact `button button-secondary` at the left under the canvas hint, at every width. In the Grid effects inspector it becomes `studio-preview-outline studio-preview-full`. “Edit grid rules” in the Grid effects panel also becomes secondary. Names stay.
- The buttons that turn features on and off move from `studio-feature-meta` into the first panel (`features-workspace`), in one row under a hairline. Enable buttons come first at the left as `button button-secondary`. Disable buttons come last at the right as `button button-danger`. At 640px and below they stack at full width in the same order.
- Use that row in all three layouts: no features, only Grid effects, and Free Spins or Hold & Spin. With no features, Enable Free Spins is secondary too, since Continue is the header’s primary action. Enable buttons stay disabled when the game has no enabled symbols. Disabling stays one undo step without a confirmation.
- In the Grid effects panel, “Enable Grid effects” and “Restore default Lock action” become `button button-secondary`, and “Disable Base Grid effects” becomes `button button-danger`. The Inherit, Disable and Override choices for a feature are a selection, not actions, and stay as they are.

Wager modes:

- Ante Bet and each Buy Bonus row use a `button` with `ui-toggle`, `role="switch"` and `aria-checked` in place of the checkbox, its box and the “Enabled” or “Off” text. Name them “Ante Bet”, “Buy Free Spins” and “Buy Hold & Spin”, matching the visible text beside them. Edits and undo labels stay.
- On phones the track stays 44×26px. The two 44px `studio-wager-panel button` rules must exclude `ui-toggle`; a pseudo-element extends its hit area to 44px instead.
- Cost, entry threshold, Boost and cap content is unchanged.

Words and details:

- Write “Wager modes” and “Grid effects” in the Features headings, buttons, sentences and accessible names, changing case only. Ante Bet, Buy Bonus, Free Spins and Hold & Spin stay capitalized. Undo labels, Sweep, Optimize and the PAR sheet keep their wording.
- “Scoped state” and the loose math hash become one `details` named “Details”, class `studio-feature-details`, last in the first panel in all three layouts and every view. It starts closed and stays open across edits. Remove `studio-feature-meta`.
- It opens with “What a round keeps track of, and when it resets.” Each row has a plain name followed by the identifier in `code`, then today’s explanation: “Round total” (`credited total`), “Free Spins left” (`spins-remaining`), “Free Spins multiplier” (`next-multiplier / current-multiplier`), “Hold & Spin respins left” (`spins-remaining`) and “Hold & Spin locked coins” (`lockedValues`). Show only the rows for features that are on. `MathIdentity` comes last, unchanged and mounted while closed, so its “Math hash” output stays readable to tests.

The flow canvas, its nodes, the Rules view and the part inspectors do not change (redesign Decision 18). Slice 14 removes the grid summary under the last panel.

**Outcome** X1 and X3 Features actions, X8, X11 Features and Features polish ([11-features](evidence/studio-desktop-ux/shots/11-features.png), [12-features-scrolled](evidence/studio-desktop-ux/shots/12-features-scrolled.png), [12-features-scrolled2](evidence/studio-desktop-ux/shots/12-features-scrolled2.png)). Enabling a feature is discoverable without emphasizing its removal.

**Changes for members** Change `feature-editor.tsx`, `controls.tsx`, `mode-grid-effects.tsx`, `wager-modes.tsx`, `grid-effects-editor.tsx` and `features.css`. Keep every `data-tour` target.

**Verify** In `features-preview`, `wager-modes` and `grid-effects`, exercise enable, disable, incompatible combinations, inherited settings, test round and undo, by pointer and keyboard. Check each layout above with one feature, both and none, at 1440px and 390px, and that switches keep their shape on phones. Confirm labels, switches and saved definitions agree and that the math hash is unchanged. `wager-modes` and `feature-editor.test.tsx` look for “Enable Ante Bet” and “Enable Buy…” checkboxes; use the new switch names. Update case-sensitive matches: “Wager Modes” in `wager-modes`, “Enable Grid Effects” in `features-preview`, and both terms in the component tests. Specs that read “Math hash” must accept it inside closed Details: `features-preview`, `full-workflow`, `grid-effects`, `visual-kit`, `wager-modes` and `maximum-return.spec.ts`. `full-workflow` and `visual-kit` read it with `innerText`, which can be empty while Details is closed, so use `textContent`. Run `optimize-real-games`, `showcase-starters` and `tour` too.

### Slice 17: Feasibility beside Continue

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026. The [feasibility mockup](mockups/studio-desktop-ux/17.html) is the result; its game, figures and verdicts are sample data.

Checks stay manual, and the check gets more prominent (chosen Dec 24, 2026 under that delegation). The code shows why. Nobody measured load or latency:

- [Feasibility](../../crates/emotiona-api/src/lines_feasibility.rs) uses the [shared run limit](../../crates/emotiona-api/src/lib.rs) and may walk 100,000 combinations. The limit defaults to one less than the processor count, at least one. [Production](hosting.md) has two shared vCPUs and does not set it, so one check there holds the only run slot.
- Playtest, replay, feature tests and export requests do not wait for a slot. They get HTTP 503 `service_busy` straight away. Closing a check’s request does not free its slot until the computation ends.
- The Apply warnings from #545 run the same check with a five-second limit and stay silent on failure. A background check could make them disappear without a trace.

This slice adds no server scheduling. Automatic checks need load measurements and a reviewed scheduling policy first.

Chip, on both Targets sections:

- On desktop, a neutral `ui-chip` sits between Tools and Continue. It is text, not a button. Only its 14px icon carries colour. On phones it replaces the line under the title and uses 12px text.
- At 1280px the subtitle shortens with an ellipsis, as it does today, and the header stays on one line.

| State | Icon | Chip | Sentence in the panel |
| --- | --- | --- | --- |
| Not checked | Dash | Feasibility not checked | See whether this game can pay this mix before you search. |
| Checking | Live dot | Checking feasibility… | Checking the current game and targets… |
| Passed | Tick | Feasible | This game can pay this mix. |
| Coverage gaps only | Tick | Feasible, needs seeds | This game can pay this mix. Generate still has to find the minimum seeds. |
| Estimated support | Dash | Feasibility estimated | Estimated only. No conflict found, but Generate has to prove some payouts. |
| Blocked | Cross | Not feasible | Generate can’t start until you fix 2 conflicts. (“1 conflict” for one.) |
| Unavailable | Amber triangle | Feasibility unavailable | The reason, below |
| Out of date | Amber triangle | Feasibility out of date | The game or mix changed after the last check. |

- With round targets set, the passed chips read “Payouts feasible” and “Payouts need seeds”, because the check does not cover composition or patterns.
- Blocked wins over estimated, estimated over coverage gaps, and gaps over passed. Support is estimated when the method is not `enumerated` or the only blockers are `range-needs-evidence` and `rtp-needs-evidence`, which Generate’s own probe can resolve. Every other blocker is a conflict.
- Coverage gaps keep the tick. The check never looks for seeds, so any plan with seed minimums has gaps.
- Unavailable says “The server is busy with other runs. Wait a moment, then try again.” for a 503, “The check took longer than 15 seconds. Try again.” after a new 15-second limit in the browser, and today’s message for anything else. Nothing retries by itself.

Panel, on Payout mix only:

- The Feasibility panel moves from last to directly above Planned payout mix. One row holds the heading, a 20px `StatusIcon`, the sentence, Details and “Check feasibility”. On phones they stack, with the two buttons side by side. The button keeps its name after a check, and with round targets the panel keeps “Payout feasibility”, “Check payout feasibility” and its note.
- The button stays out of the header. While a Targets edit is pending the shell replaces that slot with Discard, and the check must still work on the last valid mix.
- Details appears with a result and opens three status rows in place at every width. It opens by itself when blocked and otherwise stays as the designer left it.
  - **Payout support:** today’s method sentence, with a tick when enumerated and a dash otherwise.
  - **Allocation:** a tick with today’s “Exact allocation ready…” or “Exact payout allocation ready…”, a dash with “Some ranges have no proven payouts yet.” and the evidence blockers, or a cross with “2 conflicts” and all the blockers.
  - **Seed coverage:** a tick with “No seed minimums to meet.”, a dash with “Not searched yet. Generate looks for these seeds, and Export waits for them.” and the gaps, or, with any blocker, a dash with “Not checked. The allocation has to pass first.” An `exhausted` gap uses the amber triangle.
- Under the rows, unless blocked: “A feasible plan can still run out of seeds or fail verification.” Blocker and gap texts stay as they are.

Evidence:

- Keep one record per draft with the last completed report and its exact request body, the running check and the last failure. Studio shows a report only while its body matches the current draft and valid mix. Otherwise the state is out of date and shows no old rows. An invalid pending edit leaves the last valid mix, so its result stays.
- Undo or redo to the checked game and mix shows its result again. This amends [Targets Slice 3](studio-targets.md#slice-3-feasibility-and-handoff), which cleared every check on a change.
- An edit during a check aborts the request and drops its answer. Only one check runs at a time, and the button does nothing until it ends. The next edit clears a failure.
- Results survive switching between Targets sections and stages. Leaving Targets aborts a running check. Nothing is saved with the game.
- Continue, Generate’s own check, Export’s gates, Round check and the Tools menu do not change. The command palette keeps the check while Payout mix is open.

**Outcome** J8 feasibility, X3 status integration ([20-targets](evidence/studio-desktop-ux/shots/20-targets.png), [21-targets-feasible](evidence/studio-desktop-ux/shots/21-targets-feasible.png), [21-targets-tools](evidence/studio-desktop-ux/shots/21-targets-tools.png)). Designers see what the current plan supports before leaving Targets.

**Changes for members** Replace the action signal in `targets/tools-state.ts` with the per-draft record in a new `targets/feasibility-state.ts`, used by `targets/feasibility-check.tsx`, the chip and `actionState` in `studio/production.ts`. Build the request body once per draft value. Return blocker codes, gap statuses and the 503 from `runs/feasibility-client.ts` with their texts. Render the chip after `TargetTools` in the accessory, and add an optional phone status to `StageHeading` in `model/registry.ts` that `studio/shell/header.tsx` shows in place of the subtitle. Move the panel in `live-mix-view.tsx` and update `payout-mix.css`. Record in the [style guide](../studio-design/style-guide.md) that a stage header may show one status chip and that these rows open in place on phones, an exception to Rule 3a. Coordinate `live-mix-view.tsx` with slice 18, which is best built together with this one.

Announce the sentence, and only it, with `role="status"`. Use `aria-disabled` on the button while checking so focus stays on it, and `aria-expanded` with `aria-controls` on Details. The chip is not a live region. Buttons are 44px tall on phones.

**Verify** In `feasibility-check.test.tsx`, cover each state and its chip, precedence, one conflict and several, evidence-only blockers, exhausted gaps, round targets, 503, the 15-second limit, an invalid report, one request for two quick clicks, a late response after an edit, and undo and redo to the checked input. In `targets-preview` and `round-targets`, count requests through a drag, an invalid edit, Undo, a wager mode change, a section switch and leaving Targets. Only a click or the palette may send one. Confirm Continue works in every state, and that Apply still shows its #545 warnings after a check. Check that chip and panel agree at 1440×900, 1280×720 and 390px, and the header at 1024px, on both sections with the longest chips.

Specs that read the old text or an empty status after Undo need updating: `feasibility-check.test.tsx`, `live-mix-preview.test.tsx`, `shell.test.tsx`, `targets-preview`, `reels-preview` and `wager-modes`, whose helper must open Details to see “Exact allocation ready for discovery.” Run `tour` for the moved panel; no tour target is inside it.

### Slice 18: Read and lock the payout mix

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026. The [payout and contribution mockup](mockups/studio-desktop-ux/18.html) is the result, chosen Dec 24, 2026; its game, figures and balancing are sample data.

Payout mix:

- Presets read “Low 44% hits” everywhere, including the phone dialog. Where the stage is 800px wide or less, such as 1280px with the inspector open, “hits” stays in the accessible name only and a second line under Volatility reads “hit rate”, so the presets stay on one row.
- The last table column is headed “Lock” and widens to 28px. A locked row shows the lock icon and an unlocked row shows nothing. Phones keep “· locked” in the row’s second line.
- “Whole round, features included” is plain text under the heading at every width, with no border or fill, so it no longer looks like a filter. “View feature contributions →” stands alone at the right, or full width on phones. This keeps redesign Decision 68.
- A range at 0% keeps its row with muted name and figures. When there is one, a line under the bars reads “Ranges at 0% are left out of the bars.”
- When the mix has no known total return, Share of RTP shows an empty track, “—” and “The RTP split shows once every range has a known return.” The “Mix needs balancing” message stays.

Inspector for a range:

- Lock chance becomes a `ui-toggle` switch named “Lock chance”, with that visible label at the left. It is on when locked. The same name serves ranges and exact payouts, and the inspector heading says which one. Undo labels stay “Lock …” and “Unlock …”.
- When on, a line linked with `aria-describedby` reads “Stays at 6.5% when other ranges change. Turn off to edit it.” For an exact payout it reads “Keeps its share of the range. Turn off to edit it.”
- A locked chance keeps its slider, disabled, instead of removing it, so nothing below moves. The switch is disabled while the inspector holds an invalid value, as now. No win keeps “Fixed by the 35% hit target.” and has no switch.

Feature contributions:

- An unset share is not zero. Without a feature share target, including one with an entry target only, the feature’s total and row show “—”. The notes stay “no target yet” and “No target”, or “no share set” beside an entry target. A share set to 0 shows 0.
- A line under the bar replaces “The base game absorbs changes”, at every width:
  - Not set: “No Free Spins target yet, so all 96 points count as base game.” Two features read “No feature target yet…”.
  - Set to 0: “Free Spins is set to 0 points, so the base game takes all 96.” Two features read “All features are set…”.
  - Above 0: “The base game takes what the feature target leaves.”
  - Over the limit, without its feature, or with no features at all: no line. Their current messages stay.
- The inspector’s calculated points sit in a bordered box headed “Preview” with a “Not applied” chip while they differ from the applied target, including the untouched 150 and 37.5 defaults. When they match, the heading reads “Applied target”, the chip goes and Apply is disabled. Bars, rows and totals always show the applied target.
- Base stays grey and features indigo, in proportion to applied values, with one “All features” row for two features (redesign Decisions 48, 49 and 51).

**Outcome** J8 remaining items and Feature contributions polish ([20-targets](evidence/studio-desktop-ux/shots/20-targets.png), [21-targets-row](evidence/studio-desktop-ux/shots/21-targets-row.png), [22-feature-contrib](evidence/studio-desktop-ux/shots/22-feature-contrib.png)). The designer can distinguish target values, editing controls and navigation.

**Changes for members** Change `live-mix-view.tsx`, `live-mix-inspector.tsx`, `volatility-profile-bar.tsx`, `feature-contributions.tsx`, `payout-mix.css` and `feature-contributions.css`. Drop the condition that hides “hits” when condensed. Have `featureContributionSummary` in `model/live-mix-display.ts` say whether a share is set, without changing its points, and use that for the “Rebalanced by your last edit” values too. Delete `studio-mix-lock` and the boxed `studio-payout-whole` style. Give the switch a 44px target on phones, as Paytable does. The math, saved targets, balancing, Apply dialog and warning helper do not change.

Keep every `data-tour` target, including `targets-lock-button` on the switch. In `tour/targets-tour.ts`, “click Lock range chance” becomes “turn on Lock chance”. Slice 32 still owns the rest of the tour’s wording. Slice 17 owns the Feasibility panel and chip, and slice 13 the rail.

**Verify** In `targets-preview` and `targets-volatility-synthesis`, test unset, zero, entry-only, positive, combined, over-limit, orphaned and cleared targets, preset changes, a range at 0%, locking a range and an exact payout, and rebalance with a locked range. Applying 25 points at 96 total shows 71 base and 25 feature, and one Undo restores grey and “—”. Typing in the inspector changes only the preview. Operate the switch with Space and Enter, and check its name, state and hint, and that focus stays on it. In the synthesized-game Apply dialog from #545, check that Cancel changes nothing, that Apply is one undo step and that its warnings still show.

Check 1440×900, 1280×720 and 390px, with the presets on one row at 1280px. Lock queries change from a button named “Lock range chance”, or “Lock conditional chance”, to a switch named “Lock chance”: `live-mix-preview.test.tsx` and `targets-preview`. `live-mix-preview.test.tsx` also reads “Whole round”, “0.00%” and “no target yet”, and `volatility-synthesis.test.tsx` the preset names. Run `round-targets`, `round-targets-active`, `tour`, `tour/catalog.test.ts` and `admin.spec.ts`, which clicks the lock target.

### Slice 19: Theme controls and preview

- **Status:** merged in #581
- **Merge:** on green

Made the Theme color samples read as colors rather than checkboxes, enlarged the desktop preview reels with the logo and badges beside them, and put each option beside its label.

Rules:

- Rule 4 exception, for Theme only: color list samples are 24×14px at every width with a 1px `--color-muted` outline. The 48px inspector sample takes the same outline. Other swatches are unchanged.
- The larger preview and label-column rows apply above 640px only. A game with more than five reels still previews five, and the game palette stays inside previews.

### Slice 20: Labelled Game mode

- **Status:** merged in #581
- **Merge:** on green

Labelled the desktop Game mode picker and showed short mode lists as segments.

Rules:

- Desktop shows no picker for one mode. Phones keep the plain select, disabled for one mode.
- Segments need two or three modes, labels of 14 characters or fewer and a stage header at least 720px or 840px wide. Otherwise a labelled 96–160px select shows.
- Pending edits disable the picker, and removing the selected mode still falls back to the first.

### Slice 21: Analyze evidence and next steps

- **Status:** proposed
- **Merge:** on green
- **Gates:** Owner approves conditional Natural display, disabled Compare treatment and the Analyze mockup.

**Outcome** J12 Natural, Seed and Compare, X7 and X11 Analyze and inspector polish. Evidence remains aligned and unavailable actions explain what is missing.

**Changes for members** In `analysis`, propose hiding a wholly unavailable Natural series across affected charts, legends, columns, inspector and announcements together. Rule 4a and redesign slice 15 show unavailable values explicitly. Retain a visible method/reason, including enumeration limits versus unsupported rounds. Keep real zeros, partial figures and legitimate sampling results. Preserve breakdown footnotes in panel footers, replace dotted underlines with accessible info affordances retaining exact fractions and IDs, and reserve the replay column even for Heaviest rounds without a play action.

Cap Sessions and Convergence Seed at 160px while allowing full editing and copying. Disabled Compare follows the guide’s muted primary style. Explain the missing second eligible result beside setup and point to Generate. Keep Decision 28’s action transition unless the owner changes it.

**Verify** Compare [51-an-overview](evidence/studio-desktop-ux/shots/51-an-overview.png), [51-an-distribution](evidence/studio-desktop-ux/shots/51-an-distribution.png), [51-an-symbols-lines](evidence/studio-desktop-ux/shots/51-an-symbols-lines.png), [51-an-features](evidence/studio-desktop-ux/shots/51-an-features.png), [51-an-sessions](evidence/studio-desktop-ux/shots/51-an-sessions.png), [51-an-convergence](evidence/studio-desktop-ux/shots/51-an-convergence.png) and [51-an-compare-runs](evidence/studio-desktop-ux/shots/51-an-compare-runs.png). In `analysis` test exact, unavailable and mixed evidence, replay alignment, long seeds and zero, one or two usable runs through Compare and Review for export.

### Slice 22: Export details and first visible replay

- **Status:** proposed
- **Merge:** on green
- **Gates:** Owner approves the Export mockup, initial event selection and placement of Copy Markdown.

**Outcome** J12 replay and PAR sheet, X7 Export ([60-export](evidence/studio-desktop-ux/shots/60-export.png), [62-ex-package](evidence/studio-desktop-ux/shots/62-ex-package.png), [62-ex-par-sheet](evidence/studio-desktop-ux/shots/62-ex-par-sheet.png), [62-ex-round-replay](evidence/studio-desktop-ux/shots/62-ex-round-replay.png)). The first visible frame contains evidence and downloads are grouped.

**Changes for members** Move run-match and PAR verification, method and ledger notes into relevant panel headers or footers. Keep mismatches conspicuous. In the PAR inspector group Markdown, CSV and HTML under Download and distinguish Copy Markdown. Preserve appendices, package settings, Print / Save PDF and draft Go to Generate under Decision 52.

For a newly opened round select its first recorded grid or cell reveal, falling back to the first event with an explanation if none exists. Preserve explicit event choices, reset to event one, earlier steps, seed filters and synchronized scrubbing. Never synthesize a grid.

**Verify** In `par-sheet`, `feature-export` and `full-workflow`, test draft, retained, stale and development-only states, downloads, copy and print. Step backward and forward across a reveal and switch rounds. Reopen generated packages and apply the [download checks](../studio-design/math.md#required-checks-before-download).

### Slice 23: Stage marks backed by evidence

- **Status:** proposed
- **Merge:** on green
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
- **Merge:** on green
- **Gates:** Owner approves the navigation mockup, browser history behavior and explicit Export link precedence.

**Outcome** X12 ([13-jump](evidence/studio-desktop-ux/shots/13-jump.png), [11-symbols](evidence/studio-desktop-ux/shots/11-symbols.png)). Back returns to a section and saved game links restore the intended view.

**Changes for members** [Host routing](../../apps/studio/src/studio/host.tsx) pushes explicit stage changes and replaces the entry during stage synchronization. [Section selection](../../apps/studio/src/studio/shell/stage-state.ts) uses the registry’s per-draft signal outside `writeRoute`. Add a validated section query keyed to registry IDs alongside `studio-preview` and `studio-draft`. Preserve draft identity in history state and unrelated query values.

Observe the active section and make one history entry per explicit navigation, including a combined stage and section jump. Replace automatic corrections. Avoid duplicating a stage push or overwriting an incoming section during restoration. Back and Forward select the corresponding section even within one stage, without pushing again. Wait for the target draft’s settled selection under 5 before resolving result links. Keep normal Export entry on Readiness. Propose honoring explicit section links after restoration and eligibility checks. Fall back safely on unknown, unauthorized or locked destinations with the existing lock notice. Preserve dirty/pending guards and tour isolation. URLs cannot reconstruct unsaved work.

**Verify** In `shell` and `jump`, cover rail, palette, in-editor links, saved reload, old URLs, Back/Forward, locked links during delayed selection, blocked edits and tour exit. Verify both the address and active content after each transition, including consecutive same-stage choices and a cross-stage jump that takes one Back to undo.

### Slice 24a: Tour entry without a second rail

- **Status:** proposed
- **Merge:** on green
- **Gates:** Owner chooses Tour or contextual Help and approves the launcher mockup.

**Outcome** J7 ([13-help](evidence/studio-desktop-ux/shots/13-help.png)). Tour entry is distinct from workflow navigation.

**Changes for members** [Help](../../apps/studio/src/studio/workflow-help.tsx) lists actual tour launchers. Prefer a labelled Tour entry, live and current-section starts and an expandable tour chooser, keeping all launch IDs available without duplicating the rail at first glance. This would revise Decision 22. Alternatively keep Help and show contextual guidance. Keep Continue unobscured and launchers secondary.

**Verify** In `shell` and `tour`, cover live and specific launches, pending edits, dismissal, focus return and tour exit. Check every tour remains reachable without polluting history.

### Slice 25: Playtest Space shortcut

- **Status:** merged in #581
- **Merge:** on green

Every entry to Playtest now focuses the cabinet, so Space spins on arrival.

Rules:

- Leave focus alone inside an open dialog, menu or tour card.
- Another focused control keeps its native Space. Studio ignores Shift+Space and input composition.
- Spin's key is a visual hint that hides, without resizing Spin, whenever Space would not reach it. The hiding rule in `playtest.css` and the handler share one control list.
- The offline verifier is unchanged.

### Slice 26: Use wide desktops without stretching rows

- **Status:** proposed
- **Merge:** on green
- **Gates:** Owner resolves the Full width conflict and approves both preference mockups, panel widths and transitions.

**Outcome** X5 ([80-1920-targets](evidence/studio-desktop-ux/shots/80-1920-targets.png), [80-1280-targets](evidence/studio-desktop-ux/shots/80-1280-targets.png), [11-symbols](evidence/studio-desktop-ux/shots/11-symbols.png), [11-paytable](evidence/studio-desktop-ux/shots/11-paytable.png), [51-an-overview](evidence/studio-desktop-ux/shots/51-an-overview.png)). Labels and values stay near each other as the workspace grows.

**Changes for members** Try a roughly 1100px reading width for wide tables and forms in Targets, Symbols, Paytable and Analyze. Starting around 1600px viewport width, use available workspace width after rail, inspector and gutters to place presets and feasibility beside the mix, or share bar and notes beside Symbols. Stack when either panel would crowd its content. [Preferences Decision 2](studio-preferences.md#decisions) preserves Full width as the default. A fixed panel cap could make that choice indistinguishable from Centered. Compare a cap on individual panels inside a full-width workspace with limiting only the span between columns. Preserve the saved preference and default, local scrolling in wide matrices and chart/table alignment. Avoid a global shell cap.

**Verify** Check the transition on either side of 1600px as well as the common widths, both rail states and both preferences. Run `preferences`, `targets-preview`, `symbols-preview` and `analysis` with long labels, expanded checks and high precision. Confirm logical reading order, no page overflow or inaccessible actions and no duplicated controls.

### Slice 27: The first save keeps its runs

- **Status:** merged in #570
- **Merge:** after testing

A run made before the first save belongs to the saved game, in every browser (Decision 6). After the first save, Home shows the game as Generated, a clean browser opens on its result, and Export can include the visual kit. Deleting the game also deletes those runs, their bookmarks and their packages (Decision 11), and the delete dialog says so.

Rules:

- Studio lists the open draft’s run IDs above the stages. An ID joins when the draft submits a search or sweep point without a game, including between a failed first save and its retry, or when a run is derived from a listed one. Tour runs, runs only picked from Saved results and a live search resumed from another draft stay out. Matching math never creates a link.
- The owner-only `linkRuns` action is the only way an existing run gains a link. It takes up to 64 IDs and one active game, and reports each as linked, refused or not found. It accepts only the caller’s own Lines generation runs that live run history lists and that have no saved revision and no other game. Repeating it is safe, and no run moves between games.
- Saving is unchanged. Studio links after the first draft write succeeds, sending every outstanding ID each time. It drops linked and refused IDs, and keeps one that is not found only until its submission settles. A submission that ends in an error settles after 30 seconds.
- Failures retry while the game is open, after 2 seconds, then 4, up to a minute. The third shows “Saved, but some results are not attached to this game yet. Studio will keep trying.” Outstanding IDs stay in this browser with the game, so opening it here again resumes. An archived game stops attempts until it is restored and then saved or reopened. A deleted game clears the list and ends it, so an earlier sweep’s later points stay account runs. Saving the draft as a new game ends it too.
- A resent request that names no game returns its run even if it has since been linked. Naming a different game is a conflict.
- Linking changes no quota, reservation, expiry or bookmark. Runs stay owner-only, including when the game is public.
- The list ends if the draft closes before its first save (Decision 12). Those runs stay account runs until they expire. Reopen draft keeps only the chosen name. Older runs are not backfilled.
- Duplicates, forks, copies of a shared revision and “save as new game” start with no runs and claim none.
- Saved history uses the stored link: “This game” for linked runs and “Account run” for unlinked ones, including runs that only name one of this game’s revisions. It leaves out runs of other games. This amends slice 4’s rule for the filter and label. Linking refreshes history and Export readiness in place and keeps the selection. When a reopened game had no result to select, a late link looks again and selects the newest match, unless the member picked a result or started a sweep.

### Slice 28: Generate says whether its result is current

- **Status:** merged in #573
- **Merge:** after testing

After an edit that changes the math or payout plan, Generate marks its result as earlier and makes Search again the main action. Undoing the edit restores the match.

Rules:

- The badge and header compare the run Generate shows with every committed edit, using the run draft notice’s rule: matches, changed, or unconfirmed when either payout plan is unknown. That run is the finished search on screen, or else the selected run.
- A run linked to this game reads “Matching result”, “Earlier version” when changed, or otherwise “This game”. Other runs keep “Other game”, “Account run” or no badge.
- Changed or unconfirmed puts Search again first and Analyze result second, and phones show only the first. A matching result keeps slice 5’s order or the shortfall recovery actions.
- With complete-round targets, “Review payout-only launch” is primary instead, at every width.
- Saved results refresh when a search finishes, fails, pauses or stops.
- Buckets read “Filling” only while a search or its replay runs, then “Full”, “Minimum met” or “Below minimum”.
- The rail’s Generate tick keeps its looser comparison until slice 23.

### Slice 28a: See and stop a result expiring

- **Status:** merged in #578
- **Merge:** on green

Generate and Saved history show when each result expires, with Keep and Release. Deadlines are judged by the server's time, and a release that would delete the result at once asks first. Retention and quota are unchanged.

Rules:

- Available runs with a result have the line. Running, paused, expired and tour runs do not, nor do results held in memory.
- Releasing asks when the deadline has passed or is under a minute away, and always when the server's time is unknown.
- A row becomes Expired only when the server says so. Kept runs never schedule a refresh.
- Slice 8 moves the line and its confirmation into its history dialog. That dialog must leave Escape to an open confirmation, marked `data-run-release`.

### Slice 29: An Export verdict that agrees with its button

- **Status:** merged in #575
- **Merge:** on green

One Readiness verdict card holds the run's checks, any mismatch with the draft and what the draft still needs, and its main action says the same.

Rules:

- The heading adds “for an earlier plan” or “for an earlier version” with the attention mark. A match reads “Matches your draft.”, and an unconfirmed or pending match keeps the checks' heading and adds a neutral row. A mismatch never blocks downloading the earlier result.
- The main action is the first that applies: Review save conflict (Open game menu for an archived or deleted game), Review edit, Go to Generate when checks block the package, Save and download for an unsaved draft, otherwise Verify and download. Its short reason sits beside it, or above it in the phone dock.
- Save and download fixes the run, package type and options when pressed and downloads only after the save succeeds. A failed save or check reports in the save row, the latter offering Retry download. A verification failure still [blocks the package](../studio-design/math.md#required-checks-before-download). Any edit clears the report.
- The shell passes Export a typed blocker with a callback. Only an action marked `whilePending` stays enabled during a pending edit.
- Package, PAR sheet and Round replay show the mismatch row at the top, and the Package status panel repeats the save row without a second primary action.

### Slice 30: A way out of every pending edit

- **Status:** merged in #572
- **Merge:** after testing

Every unapplied edit in Studio can be applied or discarded from its own stage header, phone sheet or dock, and from the pending-edit notice on other stages.

Rules:

- Register each pending edit's typed input, Apply and Discard actions, and reveal handler on the draft so the shell calls them without duplicating validation or relying on a mounted form.
- Show the policy or form Apply label with Discard for Paytable awards, default increment, reel frequencies, independent weights, symbol settings and Win rules, and Discard only for invalid Targets mix values.
- Keep pending edits alive across stage switches, rotation, resize and panel changes by checking recovery on the edit's own stage; require Apply or Discard before dismissing the Inspector.
- Apply in one undo step while staying on the current stage; on rejection, return to the edit's stage, section, Inspector or phone sheet and open any closed disclosure to focus the invalid field with its error. Discard restores the last applied value without an undo step.
- Name the pending edit and its actions in the notice, accessible group label, help text and tour-blocked message.

### Slice 31: Share a game and send its evidence

- **Status:** merged in #576
- **Merge:** on green

Share is one action beside Playtest, or in the phone More sheet, that ends with a copied link. The recipient sees which game it is and whose, and Export explains how to send a result that can be checked.

Rules:

- The Share dialog owns sharing. Saved history keeps naming, comparing and forking. The dialog says who can open the link and what it discloses before it writes anything, and canceling there changes nothing.
- A share saves, names, makes public and shares as separate requests. A failure keeps the finished steps, and Try again or reopening the dialog resumes with the same operation and revision. While the game is public the dialog says so and offers Make private.
- `gameTitle` and `ownerUsername` leave the server only while the revision is shared with `showOwner`. Each `setRevisionSharing` request replaces that choice, so omitting it hides both names. See [who sees a shared revision](../studio-design/revisions.md).
- The choice lives in a companion table, cleared by a trigger when the share changes, so the share table and schema version stay as the [previous release](../../deploy/vps/README.md) expects.
- Earlier shares keep showing the revision name alone until the owner picks “Show names”, which shares the same link again.
- A “Shared with you” card on Studio home replaces the banner. A revision that is not shared looks the same as one that does not exist. A copy takes the game’s name and keeps the revision name as its origin.
- Export and the verifier call the identities Math, Payout plan and Run hash. Labels keep the raw field name in their tooltip, and archive files keep their keys.

### Slice 32: One name and an honest promise for the live tour

- **Status:** merged in #569
- **Merge:** after testing

Home’s tour card now says “Watch a finished game play, then see how it was made”, matching a tour that opens on Playtest and ends with Game (Decision 9). Steps, order, timing and targets are unchanged.

Rules:

- Call the hands-free walk “Live tour”, the longer walk “Full tour” and a section tour by its section. Internal IDs are unchanged.
- Call the place “Studio home” and keep “Your games” as its page heading.
- Describe what the viewer sees in the live tour’s steps and closing card, without verification jargon.
