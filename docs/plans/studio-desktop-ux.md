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
13. **Home for an empty library** (Dec 24, 2026, chosen under the owner’s Dec 23 delegation). When the saved-games list has loaded and holds no active or archived games, templates and the tour come first. Every other state, including loading and failure, keeps saved games first. This amends redesign Decision 3 for confirmed empty libraries only. Leading with templates for everyone was rejected because returning designers come to reopen a game, and leading with an empty list was rejected because it offers nothing to open.
14. **Overview stays, with one Game summary** (Dec 24, 2026, chosen under the owner’s Dec 23 delegation). Overview keeps its landing and themed grid, and one shared summary replaces its section list. Removing Overview was rejected because the landing, the tours and saved links depend on it. The rail footer is the one persistent place for the target RTP and hit rate, open or collapsed, so the rail’s Targets percentage and the summary’s two cards go. The symbol bar is labelled as a share of weight, which is what it draws. Actual reel stops appear beside it in words.
15. **Tour instead of Help** (Dec 24, 2026, chosen under the owner’s Dec 23 delegation). The “?” button becomes a labelled Tour button, because everything behind it starts a tour. It offers the live tour and the tour for the current section, and keeps the full list closed under All tours. This amends redesign Decisions 22 and 32. Keeping Help and writing guidance for each section was rejected: that is new content nobody asked for, and tours would still need their own entry.
16. **Full width adds columns** (Dec 24, 2026, chosen under the owner’s Dec 23 delegation). From 1600px, Full width puts related panels side by side and stops tables of rows at 1100px. Centered always stacks them in its narrower column. The preference and its Full width default stay, as [Preferences Decision 2](studio-preferences.md#decisions) says. One cap on the whole workspace was rejected because Full width would then look like Centered. Capping only the space between columns was rejected because it leaves the rest of a wide window empty.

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

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026, and [Decision 13](#decisions) records them. The [Home mockup](mockups/studio-desktop-ux/12.html) is the result; its games and dates are sample data.

Order:

- A library is confirmed empty when the saved-games list has loaded without an error and reports no active and no archived games. Only then does Home show the start block, Personal library and footer, in that order.
- Every other state shows saved games at the full 1120px, Personal library, the start block and the footer. That includes loading, a failed load, no search matches, no active games and no archived games. The shared-game card and the archived-link card stay first, unchanged.
- DOM order always matches the visual order. Do not reorder with CSS `order`, because Tab would then jump around the page.
- Once confirmed, an empty library stays confirmed through later refreshes and failed refreshes, until a response reports a game. An error then shows above the start block. Loading keeps the saved-games-first order, so the start block never jumps from the top to the bottom.
- Deleting the last game empties the library. After the dialog closes, move focus to the “Your games” heading.

Heading:

- The subtitle for a confirmed empty library is “No saved games yet. Start from a template, or watch the live tour.” It also shows on phones and replaces the large empty panel. With active games, today’s sentence stays. Otherwise it reads “Pick up where you left off, or start from a template.”
- “Reopen draft” keeps its name, icon and behavior and moves beside New game as a secondary button. On phones it is a full-width row under the heading.
- Replace both “Verify an archive offline” links with one in the footer at every width, with a 44px target on phones.
- The “Development” label becomes a button with the same text. It opens a small popover: “Development build”, then “This copy was built from source, so it has no version number or changelog.” Escape closes it and returns focus. Released builds keep their changelog button. The same `ReleaseVersion` also appears in the account menu, the phone More sheet and `AccountTopBar`. Its content therefore needs `data-studio-dialog=""`, so those menus do not treat a click in it as outside, and the same z-index as the help popover (165), above their 41. In all of them, Escape and an outside click inside the menu close only the popover.

Start block, in `HomeTemplates` and `HomeTourCard`:

- The heading is “Start from a template”, followed by “Opens a new draft. Save it to keep your changes.” `HomeTemplates` stays a `section` named “Templates” that holds only its heading and the eight `studio-home-template` buttons. Each keeps `aria-label={source.label}`, such as “Start 5×3 Lines”, and its description as `aria-description`. The tour card is a sibling, outside that region.
- On desktop, templates fill two columns and four rows, with the still tour card 340px wide at the right and as tall as the list. At 1039px and below, the tour goes under the templates. Templates come first in the DOM at every width.
- Each template shows an 80px static 5×3 grid, its title, its kind as plain muted text and its description. The grid is `aria-hidden` and shows the first three stops of each reel in the template’s own art. The kind replaces the `studio-home-chip` in `HomeTemplates`, which looked like a control. Remove that chip and the `.studio-home-template .studio-home-chip` rule only. The saved games’ Draft, Generated and Archived chips use the same class and keep it. Hover raises the background and strengthens the border, and focus uses the shared ring.
- At 760px and below, templates are 56px tiles in two columns with an 8px gap. A tile shows the grid’s middle row, the kind and the title. The visible description is hidden, and `aria-description` still carries it. At 320×640, Start live tour and Quick start both stay in view without scrolling, as the [live tour plan](welcome-live-tour.md) requires.

Saved games, in `saved-chooser.tsx`:

- Today a load error appears below Personal library, while the heading still says “Games you save appear here.” Move it to where the list is, as an `ErrorState` with the title “Your saved games didn’t load”, the description “Nothing was changed. Check your connection and try again.”, Try again, and `details={loadError}`, which adds Copy details. There are three cases:
  - **First load:** the error replaces the list, with no toolbar.
  - **Refresh or search in the same scope:** the rows stay and the error shows above them, below the toolbar.
  - **Switching between Active and Archived:** clear the other scope’s rows, as today. Keep the toolbar and show the error in place of the list.
- An error never appears beside an empty message, as today. The first load shows skeleton rows in the list’s place, without the toolbar.
- Delete the `studio-home-open-cue` element. The stretched name button still opens the game and keeps its accessible name.
- Hovering a row uses `--color-row-hover`. The name underlines only while the open button, not Actions, is hovered. Keyboard focus on the open button draws a 2px inset ring around the whole row. Long names clamp to two lines on desktop and end in an ellipsis on phones.
- Actions stays a `Popover` whose entries keep their button roles, names and disabled conditions. Style it with `ui-menu` and `ui-menu-item`, left-aligned: the visibility line first (with kind and target RTP on phones), then the actions, a hairline, and “Delete” or “Delete permanently” in the danger color. The popover renders outside `.studio-preview`, so its styles must not depend on that parent. Items are 44px on phones. The confirmation dialogs stay.
- Search sits at the right of the toolbar, at most 352px wide. Columns, filters, sorting, pagination and the Draft and Generated states stay as redesign Decisions 23 and 26 set them.

Personal library is a bordered disclosure, 48px tall and 56px on phones, with a chevron and the muted text “Your own templates and imports”, which phones hide. Keep “Personal library” in its own element so exact text lookups still find it. Scope the style to Home. The game menu’s Personal library dialog and everything inside the disclosure stay.

**Outcome** J5, X1 Home ([01-home-full](evidence/studio-desktop-ux/shots/01-home-full.png), [74-home-saved](evidence/studio-desktop-ux/shots/74-home-saved.png), [74-home-actions](evidence/studio-desktop-ux/shots/74-home-actions.png), [75-library](evidence/studio-desktop-ux/shots/75-library.png)). Templates lead when the library is empty. Returning designers have room to find and manage games.

**Changes for members** Change `studio/host.tsx`, `studio/home.tsx`, `studio/home.css`, `saved-history/saved-chooser.tsx`, `saved-history.css`, `release-history/release-version.tsx` and the styles for `library/library.tsx`. `SavedChooser` owns the shared-game card, the archived-link card and Personal library, so it also places the start block:

- `host.tsx` builds the start block (templates, then the tour card) and passes it to `SavedChooser` as a `startBlock` slot. Without a `SavedChooser`, the host renders it directly under the heading.
- `SavedChooser` renders the two cards, then either the list, Personal library and the slot, or, for a confirmed empty library, the slot and Personal library. Give these siblings stable React keys.
- Its outer element becomes a plain `div` that keeps today’s classes. One `section` named “Saved games” holds only the toolbar, list, status and errors, and replaces both nested regions, “Saved games” and “Saved Lines drafts”. Leave it out when it would be empty. Update the `.studio-saved-browser >` child rules to match, and check that saved-list styles do not reach the start block.
- Replace `onActiveCount` with `onCounts`, called with the active and archived counts of each successful response. The host uses it for the subtitle and for focus after the last delete.

Add `readonly preview?: readonly { readonly icon: string; readonly color: string }[]` to `StudioSource` in `model/registry.ts`, and draw it with `SymbolGlyph`. It holds 15 items in row-major order: stop 0 of reels 1 to 5, then stop 1, then stop 2. On phones, items 6 to 10 are the middle row. Fill it in `production.ts` from the starters it already imports, so Home downloads nothing extra. A source without one shows no grid.

Update the Home, menu and Home-exception text in the [style guide](../studio-design/style-guide.md). Leave the names and wording from slice 32, the tour’s behavior and the sign-in carousel alone. Slice 24a owns the help launcher.

**Verify**

- In `saved-history.test.tsx`, cover every mockup state: empty, loading, failed load, failed refresh, failed switch to Archived, populated, filtered, no matches, archived and archived only. Check where the error appears in each of the three failure cases and that Try again recovers. The scope-switch and same-scope search tests assert that the alert contains “Could not load saved games.” Change both to “Your saved games didn’t load” and check that Copy details copies the server’s message. Check that only a confirmed empty library changes the order, that a shared-game link opened with an empty library shows its card above the templates, and that focus reaches the heading after the last game is deleted.
- In `studio-welcome.spec.ts`, update the template rows to four at every width and replace the `.studio-home-chip` lookup with the kind text. Keep the `welcome-live-tour` target and the live tour in view at 320×640, and check Quick start there too. Check that 1920×955 needs no vertical scroll when empty and with two saved games.
- Update `production.test.tsx`, `new-game.test.tsx`, `draft-runs.test.tsx`, `release-version.test.tsx`, `release-history.test.tsx` and `gate.test.tsx` for the moved and restyled controls. In `gate.test.tsx`, open the Development popover from Home and from the account menu, and check that clicking inside it and pressing Escape leave the menu open. Check the same in the phone More sheet.
- Change the region name “Saved Lines drafts” to “Saved games” in `release-history.spec.ts`, `saved-game-lifecycle.spec.ts`, `studio-paths-preview.spec.ts`, `studio-visual-kit.spec.ts` and `studio-wager-modes.spec.ts`. The loading check in `release-history.spec.ts` would otherwise pass without testing anything.
- In `saved-game-lifecycle.spec.ts` and `release-history.spec.ts`, check long names, pagination, unavailable saves, and Enter on a row and on Actions. Actions never open the game. Keep the tour, library, verifier and changelog reachable, and run `studio-library.spec.ts` and the live tour specs.
- Compare each mockup state at 1440×900 and 390px, and check 1280×720 for the Actions menu and the first template row.

### Slice 13: Game overview, summaries and symbols

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026, and [Decision 14](#decisions) records them. The [overview and symbols mockup](mockups/studio-desktop-ux/13.html) is the result; its figures and art are sample data.

Game summary:

- Overview stays the Game landing, with its themed grid, Shuffle and tour targets unchanged. Replace the list of links that repeats the rail’s sections, and the separate `GameSummary`, with one shared Game summary. The inspector shows it on Overview, on Symbols with nothing selected, and wherever `GameSummary` appears today. Phones show it on Overview, in place of the link list, and in the Inspector sheet when nothing is selected. It calls `usePhoneLayout()` itself, so both phone places match.
- It starts with the eyebrow “Nothing selected” (desktop only) and the heading “Game summary”, then a `StatusRow`. The row reads “No paytable rows need attention”, or “1 paytable row needs attention” or “2 paytable rows need attention” with an “Open Paytable” button. Count with `payRowIssues`. This status never blocks Continue.
- Resolve the draft for the active mode once with `resolveModeDraft` and `effectiveModeId`. The status count, Grid, Symbols, Reels and Paylines all read it. Today’s `GameSummary` reads the base game even in Free Spins.
- Facts follow in label and value rows: Grid (“5×3 Lines”, with the rule label from `symbolsSubtitle`), Symbols (“6”, or “5 of 6 on”), Reels (“5 × 12 stops”, “5 · 12, 12, 12, 18, 20 stops” when lengths differ, or “Independent cells”), Paylines (“5 enabled”, only with the default rules or when a line rule uses them), Features and Max win.
- Desktop drops the Target RTP and Hit rate cards, because the rail footer always shows both. Phones have no rail, so there the list starts with Target RTP and Hit rate, unrounded.
- It ends with “Select a symbol to edit it here.”, on desktop only, because phones edit in a sheet and Overview already says “Select a symbol to inspect it”. Then, in Game only, comes “Next step: Continue to Targets.” as plain text. Continue in the header remains the only primary action. On desktop, the other sections that show the summary keep today’s hint about symbols, reels and payouts.

Rail and headers:

- Remove `targets` from `stageMetas`, along with its tooltip and `aria-description`. Keep “optional” for Optimize and every stage mark, which slice 23 owns. Targets keeps its own planned, actual and editable figures.
- The rail footer stays the one persistent place for the target RTP and hit rate. A collapsed rail keeps it, stacked above the toggle as “RTP” over “96%” and “Hit” over “35%”: labels 11px, values 12px bold, whole percentages from `formatCompactPercent`. Keep the collapsed rail’s current-stage mark where `shell.css` puts it.
- The open footer shows at most two decimals, without trailing zeros, such as “34.78%” for 34.782609%. Six decimals do not fit its column.
- Wherever the footer shortens a name or rounds a figure, the visible text is `aria-hidden` and `studio-preview-sr-only` text carries the full name or unrounded value. Text shown in full appears once. The rail’s existing tooltip shows them too: “Target RTP 96.25%” and “Hit rate 34.782609%”. It opens on hover over the figures and on keyboard focus of the rail toggle, always when collapsed and only when a figure is rounded when open. The figures add no tab stop.
- Overview and Symbols drop their header subtitle, since the summary and the library header carry it. In `shell/header.tsx`, an empty subtitle must not fall back to `source.name`. Render the line only when text remains, and drop the leading “ · ” when only the selected run is left. Other sections and stages keep theirs.

Symbols library:

- The header shows “6 symbols · weight 100” at the right at every width. The table stays read-only. On phones, each symbol’s button is itself at least 44px tall.
- The bar is drawn from symbol weights, so label it “Share of weight” instead of “Share of reel stops”. Under it, a legend lists each symbol’s color, name and percentage, in three columns on phones. Disabled symbols are left out of the bar, legend and total.
- One line under the legend compares weight with the actual reels. By default it reads “Point to or select a symbol to compare its weight with its reel stops.” Hovering, focusing or selecting a row or segment shows, for example, “Star: 12.0% of weight, 8.3% of reel stops (5 of 60)” and dims the other segments to 35%. Hover comes first, then focus, then selection. Count stops across every reel of the active mode, so reels of different lengths weigh in by their real stops.
- With independent cells, the default ends “its chance per cell” and a symbol shows “12.0% of weight, 11.4% chance per cell” from `cellWeightRows`. Those rows use a symbol’s own cell weight where one is set and its symbol weight otherwise. A disabled symbol reads “Seven: disabled, so it has no share”. If a total is ever zero, show 0.0%, never NaN.
- Put the same sentence in each row’s `aria-description`. The visible line is `aria-hidden` and not a live region, so moving through rows does not announce it twice. Bar segments are not tab stops.
- Under the table, add “Weights are the target. Reels keep their stops until you rebuild them in Reels.” With independent cells, it reads “Weights set each cell’s chance, unless you set cell weights in Reels.” Then add “You can’t add symbols to a game. Select one, then open Symbol settings to disable, enable or delete it.” Keep the sentence that child modes show today.

Symbol settings:

- The section “Reference impact” becomes “Disable or delete”, or “Enable or delete” for a disabled symbol, as both heading and region name. Its counts stay, with correct singulars such as “1 group” and “1 award”.
- When something other than the missing replacement blocks removal, say so before the designer starts. Show an attention row, such as “Star starts Free Spins. Choose another trigger symbol before you disable or delete it.”, with a button to the section that fixes it. The button first switches to the mode that holds the blocker, or to the base game, then opens the section. It is disabled while an edit is pending. Disable and Delete symbol are disabled and point to that text with `aria-describedby`. Enable stays available.
- Use these messages, with the mode’s name first when a mode override is the cause (“In Free Spins, …”):

| Cause | Message | Button |
| --- | --- | --- |
| Free Spins trigger | “Star starts Free Spins. Choose another trigger symbol before you disable or delete it.” | Open Features |
| Hold & Spin trigger | “Star starts Hold & Spin. Choose another trigger symbol before you disable or delete it.” | Open Features |
| Grid effects | “Grid effects uses Star. Remove it there before you disable or delete it.” | Open Features |
| Win rules | “A win rule uses Star. Remove it there before you disable or delete it.” | Open Win rules |
| Locked stops | “Star is on locked reel stops. Unlock them before you disable or delete it.” | Open Reels |
| Locked count | “Star has a locked count on a reel. Unlock it before you disable or delete it.” | Open Reels |
| Last enabled symbol | “Star is the only enabled symbol. Enable another symbol before you disable or delete it.” | None |
| Only positive cell weight | “Star is the only symbol with a cell weight above 0. Give another symbol a weight before you disable or delete it.” | Open Reels |

- The last two apply only to an enabled symbol. The cell weight check covers the base game and each mode override whose reels use independent cells, with `cellWeightRows` and `cellWeightRowsForSymbols`. No replacement fixes it, because the removed symbol’s cell weight is dropped, not moved.
- Problems with the chosen replacement are still reported when the designer confirms. These are a count lock on it, or its separation, stack or visible limits, which `decodeReelWeights` rejects. Choosing a replacement, “Remap and disable”, “Remap and delete”, Cancel and the single undo step stay. Delete symbol uses the danger button.
- “Custom Artwork” becomes “Custom artwork” in the heading and the region name.

**Outcome** J10, J11, X4, X11 Custom artwork and Symbols polish. A designer can find issues, the next action and what can change about a symbol.

**Changes for members** Move the summary to `editor/game-summary.tsx`, because `editor` may not import from `studio`, and use it from `studio/lines-inspector.tsx` and the phone `GameOverview`. Delete `OverviewSummary`. Extract `symbolRemovalBlocker(draft, symbolId)` in `model/lines-draft/references.ts`, returning the cause, the mode and the section that fixes it. It keeps today’s order and adds the last two rows of the table at the end. `changeSymbolParticipation` calls it first, so the notice and the edit apply the same checks. Change `editor/symbols-library.tsx`, `editor/symbol-inspector.tsx`, `symbols.css`, `studio/production.ts`, `studio/shell/header.tsx`, `rail.tsx`, `stage-state.ts` and `shell.css`. Update the Symbols and rail text in the [style guide](../studio-design/style-guide.md). Build after #583, which removes `studio-symbol-note` from the same file. Leave the mode picker to slice 20, stage evidence to 23, feasibility to 17 and wide layout to 26.

**Verify**

- In `symbols.test.tsx`, replace the header subtitle checks (“6 symbols · 100 total weight · 5×3 Lines” and “… 5×3 Ways · Free Spins”) with the library header and the summary’s Grid row in each mode. Compare the weight and stop shares with hand-counted values for equal strips, unequal strips, a child mode, independent cells with and without cell weights, and a disabled symbol. Check that changing a weight moves the bar but not the stop share until the reel is rebuilt.
- Unit-test `symbolRemovalBlocker` for every row of the table, in the base game and in a mode override, and check that `changeSymbolParticipation` still rejects each one, a count lock on the replacement and a replacement whose reel limits do not fit. Check that each button lands in the right mode, for example a win rule set only in Free Spins.
- In `symbol-inspector.test.tsx`, `shell.test.tsx` and `production.test.tsx`, check the blocked and clear states, singulars, issues in the summary, the missing subtitles with and without a selected run, and that Target RTP and Hit rate appear once per screen. Rename the “Custom Artwork” suite in `symbol-inspector.test.tsx`. With 96.25% and 34.782609%, check the open, collapsed, screen reader and tooltip text on hover and on focus. Edit both on Targets and confirm the footer updates in the open and collapsed rail. Check the summary in the phone Inspector sheet and in Free Spins.
- In `studio-symbols-preview.spec.ts` and `studio-reels-preview.spec.ts`, check delete with a replacement, Cancel, undo, usage links and a blocked delete that leads to Features. Update `studio-visual-kit.spec.ts` for “Custom artwork” and `studio-targets-volatility-synthesis.spec.ts` for the rail footer. Run `studio-grid-dimensions.spec.ts`.
- In `studio-tour.spec.ts`, keep these targets: `overview-card`, `overview-grid`, `overview-shuffle`, `symbols-card`, `symbols-list`, `symbol-row-*`, `symbol-inspector-sliders`, `symbol-weight-slider` and `game-tab-*`. The bar still follows weights, so the tour’s “Watch the mix bar rebalance live as weights move” stays true.
- Compare [10-overview](evidence/studio-desktop-ux/shots/10-overview.png), [11-symbols](evidence/studio-desktop-ux/shots/11-symbols.png), [12-symbols-selected](evidence/studio-desktop-ux/shots/12-symbols-selected.png), [20-targets](evidence/studio-desktop-ux/shots/20-targets.png), [71-collapsed](evidence/studio-desktop-ux/shots/71-collapsed.png) and the mockup at 1440×900, 1280×720 with the rail collapsed, and 390px.

### Slice 14: Reels and Paytable inspectors

- **Status:** merged in #583
- **Merge:** on green

Reels fields sit label-left, a “Selected symbol” heading starts the symbol part, and its three figures share one row. Paytable keeps common edits in view and moves optimizer control, preferences, the cell increment and the tie into an Advanced disclosure that starts closed, shows the current values and marks unapplied ones. Apply to row says why it is disabled. Composition names only missing symbols, and the repeated grid summary under Reels, Paytable and Features is gone.

### Slice 15: Paylines and Win rules

- **Status:** merged in #583
- **Merge:** on green

Desktop payline rows carry an enable switch beside the row button, an exception to inspector-only editing that the style guide records. A selected row uses the raised background and mint edge. Remove is styled as destructive and line coverage starts below a hairline. Win rules “More settings” is now “Advanced”, closed at every width, with a “Not applied” or “Check Priority” chip, and test-grid results align with the fields around them.

### Slice 16: Features and wager controls

- **Status:** merged in #583
- **Merge:** on green

Enable and disable buttons for features sit in one row in the first panel, with disabling styled as destructive. Ante Bet and Buy Bonus use switches. “Scoped state” and the math hash are in a closed Details disclosure. Features writes “Wager modes” and “Grid effects”.

### Slice 17: Feasibility beside Continue

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026. The [feasibility mockup](mockups/studio-desktop-ux/17.html) is the result; its game, figures and verdicts are sample data.

Checks stay manual, and the check gets more prominent (chosen Dec 24, 2026 under that delegation). The code shows why. Nobody measured load or latency:

- [Feasibility](../../crates/emotiona-api/src/lines_feasibility.rs) uses the [shared run limit](../../crates/emotiona-api/src/lib.rs) and may walk 100,000 combinations. The limit defaults to one less than the processor count, at least one. [Production](hosting.md) has two shared vCPUs and does not set it, so one check there holds the only run slot.
- Most other requests do not wait for a slot. Playtest, seeded replay and feature tests get HTTP 503 `service_busy` straight away. Starting Generate, Export readiness, packages and analysis get HTTP 429 `job_capacity` for `worker_slots`. Replays from a saved run wait briefly first. Closing a check’s request does not free its slot until the computation ends.
- The Apply warnings from #545 run the same check with a five-second limit and stay silent on failure. A background check could make them disappear without a trace.

This slice adds no server scheduling. Automatic checks need load measurements and a reviewed scheduling policy first.

Chip, on both Targets sections:

- Above 1080px, a neutral `ui-chip` sits between Tools and Continue. It is text, not a button. Only its 14px icon carries colour. At 1080px or less, including phones, it replaces the line under the title instead, because Tools, the chip and Continue do not fit one line there. Phones use 12px text.
- While the header has this status, its title block keeps at least 220px, as it already does for a good badge. At 1280px everything stays on one line and the subtitle shortens with an ellipsis, as it does today. At 1024px Tools and Continue move to a second line.
- Above 1080px, Discard replaces the chip together with Tools and Continue while a Targets edit is pending. At narrower widths the chip stays. The panel shows the state at every width.

| State | Icon | Chip | Sentence in the panel |
| --- | --- | --- | --- |
| Not checked | Dash | Feasibility not checked | See whether this game can pay this mix before you search. |
| Checking | Live dot | Checking feasibility… | Checking the current game and targets… |
| Passed | Tick | Feasible | This game can pay this mix. |
| Coverage gaps only | Tick, or the amber triangle with an `exhausted` gap | Feasible, needs seeds | This game can pay this mix. Generate still has to find the minimum seeds. |
| Estimated support | Dash | Feasibility estimated | Estimated only. No conflict found, but Generate has to prove some payouts. |
| Blocked | Cross | Not feasible | Generate can’t start until you fix 2 conflicts. (“1 conflict” for one.) |
| Unavailable | Amber triangle | Feasibility unavailable | The reason, below |
| Out of date | Amber triangle | Feasibility out of date | The game or mix changed after the last check. |

- With round targets set, the passed chips read “Payouts feasible” and “Payouts need seeds”, because the check does not cover composition or patterns.
- Blocked wins over estimated, estimated over coverage gaps, and gaps over passed. Support is estimated when the method is not `enumerated` or the only blockers are `range-needs-evidence` and `rtp-needs-evidence`, which Generate’s own probe can resolve. Every other blocker is a conflict, and only conflicts count in the sentence.
- Coverage gaps keep the tick, because they say nothing about the plan. The check never looks for seeds, and every payout with a chance above 0 needs at least one, so today every check without blockers returns gaps.
- That makes two states defensive: Passed, which needs no gaps, and `exhausted` gaps, which need a seed search. The response format allows both, so support them and test them with mocked responses. An `exhausted` gap turns the icon amber in the chip, the panel and the Seed coverage row. In an estimate the chip and panel keep the dash, and only the row turns amber.
- Unavailable says “The server is busy with other runs. Wait a moment, then try again.” for a 503, “The check took longer than 15 seconds. Try again.” after a new 15-second limit in the browser, and today’s message for anything else. Nothing retries by itself.

Panel, on Payout mix only:

- The Feasibility panel moves from last to directly above Planned payout mix. One row holds the heading, a 20px `StatusIcon`, the sentence, Details and “Check feasibility”. On phones they stack, with the two buttons side by side. The button keeps its name after a check, and with round targets the panel keeps “Payout feasibility”, “Check payout feasibility” and its note.
- The button stays out of the header. While a Targets edit is pending the shell replaces that slot with Discard, and the check must still work on the last valid mix.
- Details appears with a result and opens three status rows in place at every width. It opens by itself when blocked and otherwise stays as the designer left it.
  - **Payout support:** today’s method sentence, with a tick when enumerated and a dash otherwise.
  - **Allocation:** a tick with today’s “Exact allocation ready…” or “Exact payout allocation ready…”, a dash with “Some ranges have no proven payouts yet.” and the evidence blockers, or a cross with “2 conflicts” and those conflicts. Leave evidence blockers out of that list, so it matches the count. They show again once the conflicts are fixed.
  - **Seed coverage:** a tick with “No seeds are missing.”, a dash with “Not searched yet. Generate looks for these seeds, and Export waits for them.” and the gaps, or, with any blocker, a dash with “Not checked. The allocation has to pass first.” With an `exhausted` gap, the amber triangle, “A search ended before it found these seeds.” and the gaps.
- Under the rows, unless blocked: “A feasible plan can still run out of seeds or fail verification.” Blocker and gap texts stay as they are.

Evidence:

- Keep one record per draft with the last completed report and its exact request body, the running check and the last failure. Studio shows a report only while its body matches the current draft and valid mix. Otherwise the state is out of date and shows no old rows. An invalid pending edit leaves the last valid mix, so its result stays.
- Only a changed request body counts as an edit here. The body holds the active wager mode’s math and payout mix. Adding, applying or clearing a round or feature target, renaming the game or changing its theme leaves it alone, so a result, a running check and a failure all stay. Round targets only switch the wording between “Feasible” and “Payouts feasible”.
- Undo or redo to the checked game and mix shows its result again. This amends [Targets Slice 3](studio-targets.md#slice-3-feasibility-and-handoff), which cleared every check on a change.
- A changed body during a check aborts the request and drops its answer. Only one check runs at a time, and the button does nothing until it ends. The next changed body clears a failure, and undoing it does not bring the failure back.
- The record watches `draft.revision` itself while a check runs or a failure is stored. Undo, a wager mode switch or a synthesized game therefore counts from Feature contributions or the top bar too, where the panel is not mounted.
- A running check continues, and results stay, when the designer switches between Payout mix and Feature contributions. Leaving Targets aborts a running check but keeps the last result. Nothing is saved with the game.
- Continue, Generate’s own check, Export’s gates, Round check and the Tools menu do not change. The command palette keeps the check while Payout mix is open.

**Outcome** J8 feasibility, X3 status integration ([20-targets](evidence/studio-desktop-ux/shots/20-targets.png), [21-targets-feasible](evidence/studio-desktop-ux/shots/21-targets-feasible.png), [21-targets-tools](evidence/studio-desktop-ux/shots/21-targets-tools.png)). Designers see what the current plan supports before leaving Targets.

**Changes for members** Replace the action signal in `targets/tools-state.ts` with the per-draft record in a new `targets/feasibility-state.ts`, used by `targets/feasibility-check.tsx`, the chip and `actionState` in `studio/production.ts`. Build the request body once per draft value. Move the abort on leaving from `FeasibilityCheck`, which unmounts on Feature contributions, to an effect cleanup in `LiveMix`, which stays mounted across both sections and runs its cleanup when the stage is hidden. Return blocker codes, gap statuses and the 503 from `runs/feasibility-client.ts` with their texts. Render the chip after `TargetTools` in the accessory. Add an optional `status` to `StageHeading` in `model/registry.ts`, which `studio/shell/header.tsx` renders beside the subtitle. A media query at 1080px shows either the accessory chip and subtitle or the title chip, using `display: none` so only one is read out. With a status, the header sets `data-status`, which joins the `data-badged` 220px rule in `shell.css`. Other stages keep their headers. Move the panel in `live-mix-view.tsx` and update `payout-mix.css`. In `live-mix.css`, remove the padded box and mint text that `.studio-mix-feasibility [role="status"]` gives the sentence. Record in the [style guide](../studio-design/style-guide.md) that a stage header may show one status chip and that these rows open in place on phones, an exception to Rule 3a. Coordinate `live-mix-view.tsx` with slice 18, which is best built together with this one.

Announce the sentence, and only it, with `role="status"`. Use `aria-disabled` on the button while checking so focus stays on it, and `aria-expanded` with `aria-controls` on Details. The chip is not a live region. Buttons are 44px tall on phones.

**Verify** In `feasibility-check.test.tsx`, cover each state and its chip, precedence, one conflict and several, conflicts mixed with evidence blockers, evidence-only blockers, mocked Passed and exhausted responses, round targets, 503, the 15-second limit, an invalid report, one request for two quick clicks, a late response after an edit, and undo and redo to the checked input. Check that a round target or theme edit keeps a result, a running check and a failure, and that Undo and a wager mode switch from Feature contributions abort a check and clear a failure. In `targets-preview` and `round-targets`, count requests through a drag, an invalid edit, Undo, a wager mode change, a section switch during a check, which must finish, and leaving Targets, which must abort it. Only a click or the palette may send one. Confirm Continue works in every state, and that Apply still shows its #545 warnings after a check. Check that chip and panel agree at 1440×900, 1280×720, 1024×768 and 390px on both sections with the longest chips, that only one chip is ever visible, and that the title never overlaps the buttons. Scope chip queries, since both copies are in the document.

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
  - Not set: “No Free Spins share target yet, so all 96 points count as base game.” Two features read “No feature share target yet…”. It names the share because an entry target may already exist.
  - Set to 0: “Free Spins is set to 0 points, so the base game takes all 96.” Two features read “All features are set…”.
  - Above 0: “The base game takes what the feature target leaves.”
  - Over the limit, without its feature, or with no features at all: no line. Their current messages stay. A target left without its feature still shows its row, warning and Clear, even when it only sets entry.
- The inspector’s calculated points sit in a bordered box headed “Preview” with a “Not applied” chip while they differ from the applied target, including the untouched 150 and 37.5 defaults. When they match, the heading reads “Applied target”, the chip goes and Apply is disabled. Bars, rows and totals always show the applied target.
- Base stays grey and features indigo, in proportion to applied values, with one “All features” row for two features (redesign Decisions 48, 49 and 51).

**Outcome** J8 remaining items and Feature contributions polish ([20-targets](evidence/studio-desktop-ux/shots/20-targets.png), [21-targets-row](evidence/studio-desktop-ux/shots/21-targets-row.png), [22-feature-contrib](evidence/studio-desktop-ux/shots/22-feature-contrib.png)). The designer can distinguish target values, editing controls and navigation.

**Changes for members** Change `live-mix-view.tsx`, `live-mix-inspector.tsx`, `volatility-profile-bar.tsx`, `feature-contributions.tsx`, `live-mix.css`, `payout-mix.css` and `feature-contributions.css`. Drop the condition that hides “hits” when condensed. Have `featureContributionSummary` in `model/live-mix-display.ts` say whether a share is set, without changing its points, and use that for the “Rebalanced by your last edit” values too. In `live-mix-inspector.tsx`, add it to the `rebalanced` condition and to the `FeatureTargetControls` key. Both compare points only, so a change between unset and 0 would otherwise show no summary and keep old inputs. Delete the `studio-mix-lock` rules in `live-mix.css` and `payout-mix.css`. Replace the boxed `studio-payout-whole` style, and remove the rules that hide it on phones in `payout-mix.css` and position it in `feature-contributions.css`. Give the switch a 44px target on phones, as Paytable does. The math, saved targets, balancing, Apply dialog and warning helper do not change.

Keep every `data-tour` target, including `targets-lock-button` on the switch. In `tour/targets-tour.ts`, “click Lock range chance” becomes “turn on Lock chance”. Slice 32 still owns the rest of the tour’s wording. Slice 17 owns the Feasibility panel and chip, and slice 13 the rail.

**Verify** In `targets-preview` and `targets-volatility-synthesis`, test unset, zero, entry-only, positive, combined, over-limit, orphaned (with a share and entry only) and cleared targets, going from unset to 0 and back, preset changes, a range at 0%, locking a range and an exact payout, and rebalance with a locked range. Applying 25 points at 96 total shows 71 base and 25 feature, and one Undo restores grey and “—”. Typing in the inspector changes only the preview. Operate the switch with Space and Enter, and check its name, state and hint, and that focus stays on it. In the synthesized-game Apply dialog from #545, check that Cancel changes nothing, that Apply is one undo step and that its warnings still show.

Check 1440×900, 1280×720, 1024×768 and 390px, with the presets on one row at 1280px. On phones, keep the quantity buttons, switch and full-width slider at least 44px tall. Lock queries change from a button named “Lock range chance”, or “Lock conditional chance”, to a switch named “Lock chance”: `live-mix-preview.test.tsx` and `targets-preview`. `live-mix-preview.test.tsx` also reads “Whole round”, “0.00%” and “no target yet”, and `volatility-synthesis.test.tsx` the preset names. Run `round-targets`, `round-targets-active`, `tour`, `tour/catalog.test.ts` and `admin.spec.ts`, which clicks the lock target.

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

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026. The [Analyze mockup](mockups/studio-desktop-ux/21.html) is the result, chosen Dec 24, 2026; its games, figures and samples are sample data.

When Natural is hidden:

- Hide Natural only when the whole run has no natural odds: `analysis.natural.method` is `unavailable` (over the enumeration limit) or `unsupported` (complete-round enumeration does not cover the evaluator). A column of dashes there says nothing about any row, and one sentence does.
- Never hide it for an `enumerated` run. A real 0% stays 0%. A single figure that is missing, such as Variance share for a provisional pool, stays “—” and is announced as “unavailable”.
- On Overview and Distribution it leaves the bars, legend, table columns, range and payout inspector, Round statistics and chart announcements together.
- With it hidden, the small lines under Hit rate and Std. deviation read “planned 35%” and “planned 2.4553×”. The card is “Planned to final”, its phone label is “planned → final”, and the Overview subtitle is “The retained pool against your plan.”
- Phone tables show two series. They are Natural and Final today, and Planned and Final when Natural is hidden.

How its absence is explained, using the same two sentences as Run details:

- Over the limit: “Natural odds are unknown. 248,832 possibilities exceed the enumeration limit of 10,000. Search observations do not estimate natural odds.”
- Unsupported: “Natural odds are unknown. Complete-round enumeration is unavailable for this game’s evaluator.”
- Overview shows it in the footer of Payout ranges, and Distribution in the footer of Exact payouts. Run details keeps its method line and Round statistics keeps “Provable uncapped maximum: Unknown”.
- The Selected run facts on Sessions and Convergence drop the Natural RTP row and show the reason under the list.
- A Convergence sample of Natural with no known RTP drops the Error column and the Error figure. The table footer reads “No error column, because natural RTP is unknown.” and the reason. “Known RTP” and “Expected at this size” stay “Not available”.
- In Compare runs the two Natural rows stay while either run has them. The missing side and its change show “—”, and the table footer names the run: “Other run: natural odds are unknown.” or “Baseline: natural odds are unknown.”, then the reason. The rows go only when neither run has them, with “Natural odds are unknown for both runs.” and the reason. If the reasons differ, two lines follow it: “Baseline: ” and “Other run: ”, each with its own reason. Provenance gives the reason instead of “Unavailable”.
- Drawing a sample from Natural rules still works when enumeration does not, so Sessions, Convergence and Parameter sweep keep their Natural choices and results. Pool diversity’s Natural play comparison is a labelled estimate and stays too.

Disabled Compare:

- It keeps the guide’s disabled primary: raised, `--color-line` border, muted text, full opacity. The app already does this. The critique read the page as having no main action, because nothing says what Compare is waiting for. The reason now sits at the right of the setup row in place of “0 other saved results”.
- The reasons are “Needs two saved results”, “Needs a baseline” when results are saved but none is selected, “Needs a second saved result” and “Choose a saved result first”. Once a result is chosen, or while the runs are verified, the count of other saved results returns.
- The Other run select and Compare are described by the reason only while it is on screen. The count and “Compare again” describe nothing.
- While the runs are verified the button is the secondary “Verifying runs…”, disabled, as today. No button is filled then.
- When there is nothing to compare, “Open Generate” in the panel below becomes the filled button. Compare is not mint then, so one filled button remains. The [style guide](../studio-design/style-guide.md#rule-3-mint-means-forward) records this exception. With results to choose from the panel has no button.
- The panel says “No saved results yet” and “Run two searches in Generate, then come back to compare them.” With one result it says “Nothing to compare yet” and “Run another search in Generate, then come back to compare the two.” Finished searches are already saved, so the old “Save another generation result” asked for a step that does not exist. The other two messages stay.
- Studio does not choose a run for the designer. Redesign Decision 28 is unchanged: Compare is the main action until there is a comparison, then Review for export.

Seed:

- The desktop Seed field in Sessions and Convergence is 160px wide at most. It still holds all 64 characters, so typing, arrow keys, Home and End, Select all and Copy work on the full value. The phone field stays full width.

Breakdowns and inspector:

- Each breakdown’s own note and the shared “Figures count all paid rounds…” line move into a footer inside the view’s last panel. When an empty panel or a loading panel is last, it holds the shared line. An error panel has no footer. Notes about a provisional pool or unexamined rounds stay at the top.
- In Natural play the four figures get their own panel, with this footer: “The first two figures are the chance that two draws show the same experience within this payout. Natural figures are estimates.”
- When natural draws match the payout, the table panel follows, and its footer holds “The characteristics overlap, so they do not add up.” and the shared line. When none match there is no table, so the overlap sentence goes and the figures panel’s footer ends with the shared line. Notices about skipped draws or few matches stay between the two panels, or after the figures when there is no table.
- Dotted underlines go. A figure with an exact fraction is plain text with a 20px info button after it, on the same line. The button keeps the figure’s current name, such as “32.16, exact fraction”, and opens the same “Exact fraction” line. The `*` for a value rounded to zero stays with the figure.
- A figure and its button never overflow or wrap. In a strip or a row of wells, a cell is at least as wide as they are, and the others share the rest. On phones, the three Features figures are 15px with 10px side padding, so equal cells hold `100.00%*`. Strips of four stay two by two at 20px.
- An open “Exact fraction” line shows on phones too. Today a phone rule for the small print hides it in the figures above each breakdown.
- An inspector heading with an ID gets the same button, named “Cherry, identifier”. The ID was only in a tooltip before.
- Heaviest rounds keeps a replay column in every row, so payouts line up. The round that has the full “Replay #0” button leaves its cell empty.

**Outcome** J12 Natural, Seed and Compare, X7 and X11 Analyze and inspector polish. Evidence remains aligned and unavailable actions explain what is missing.

**Changes for members** In `analysis/view.tsx`, leave Natural out of the shared `sources` list when the run has none, and drive the legend, bars, columns, inspector wells and statistics from that list. Three places assume three series: `values[2]` under each range, `colSpan={4}` in the empty payout row, and `repeat(3, …)` for `result-inspector-series`. In `results.css`, the phone rule that hides Planned columns applies only when Natural is shown. Export one component for the reason from the sentences in `NaturalMethod`, and use it in `sampling-view.tsx` and `compare-runs.tsx`. `studio/production.ts` does not know the run’s method, so Overview has to set its own subtitle. `useAnalyzeViewActions` cannot do that, because it returns early without actions and Overview has none. In `model/analyze-actions.ts`, add `useAnalyzeViewSubtitle(draft, view, subtitle)`. With a draft and a subtitle, its layout effect writes `presentation[view]` and leaves `views` alone, so the shared Review for export and run picker stay. Its cleanup removes the entry only if it is still the object the effect wrote. Overview calls it with “The retained pool against your plan.” when Natural is hidden and with nothing otherwise, so the subtitle returns to today’s line for an enumerated run, while evidence loads and after leaving Overview.

In `compare-runs.tsx`, compute the reason once. It exists when there is a draft, no result, nothing running, and no baseline or no chosen run. While it exists, render it with an ID and point the Other run select’s `aria-describedby` and the action’s `describedBy` at it. Otherwise leave both unset, because the element is gone or shows the count. Keep `running` on the action, which makes the button secondary.

In `sample-views.css`, `.sample-view:not([hidden]) .sample-seed` has `flex: 1 0 172px`, which beats a width on the input. On desktop make it `flex: none` and the input 160px wide. Phones keep the full width. `.sample-wells .analysis-kv-list` always makes three columns. Use `grid-auto-flow: column` with `grid-auto-columns: minmax(0, 1fr)`, so Lower and Upper fill the row when Error is gone.

In `breakdown-view/parts.tsx`, change `Exact` inside `Facts`, and add an info icon button that `InspectorHeading` shares. The figure is text in `.breakdown-exact`, and the button and the open `<small>` are its direct children. Do not wrap the figure and button together, because `breakdown-view.test.tsx` looks for “1/250” in the button’s parent. Outside `Facts`, `Exact` keeps its title and description. In `breakdowns.css`, delete the dotted underline, set `.breakdown-exact` to `white-space: nowrap` and its `<small>` back to `normal`, and give `.breakdown-figures` `grid-auto-columns: minmax(min-content, 1fr)`. Keep the phone rule that hides small print in the figures away from `.breakdown-exact > small`.

Pass the shared line from `breakdown-view.tsx` into each view as its last footer. The Natural play figures panel needs its own class, not `breakdown-panel`, which slice 26 stops at 1100px. Give the heaviest-rounds list its own class, because “How rounds earn it” shares `result-inspector-list`. Give info buttons and replay buttons a 44px target on phones. Math, the API, sampling and replay do not change.

Keep every `data-tour` target. Two tour texts promise natural odds that may not exist. In `tour/analyze-tours.ts`, say “comparing Planned targets with the Final weighted pool, and with Natural odds when Studio can enumerate them”. In `tour/quick-tour.ts`, say “Compare Planned targets and Final pools with exact RTP, hit rate, and percentiles. Natural odds join them when Studio can enumerate the game.” Slice 13 owns the rail and slice 26 the wide layout. In slice 26’s side-by-side Overview, the reason stays in the Payout ranges footer, and “Planned to final” takes the place of “Natural to final” at the same widths. Tables keep their footers inside the 1100px limit, and the Natural play figures panel keeps the full width, like other totals.

**Verify** Compare [51-an-overview](evidence/studio-desktop-ux/shots/51-an-overview.png), [51-an-distribution](evidence/studio-desktop-ux/shots/51-an-distribution.png), [51-an-symbols-lines](evidence/studio-desktop-ux/shots/51-an-symbols-lines.png), [51-an-features](evidence/studio-desktop-ux/shots/51-an-features.png), [51-an-sessions](evidence/studio-desktop-ux/shots/51-an-sessions.png), [51-an-convergence](evidence/studio-desktop-ux/shots/51-an-convergence.png) and [51-an-compare-runs](evidence/studio-desktop-ux/shots/51-an-compare-runs.png).

In `evidence.test.tsx` and `analyze.test.tsx`, test an enumerated run, a run over the limit, an unsupported evaluator and a provisional pool with exact natural odds, on all three metrics. Check that no legend, column, well or description names Natural when it is hidden, that zeros and single missing figures stay, and that the reason appears once on each section. Check the Overview subtitle when switching between an enumerated run and one without natural odds, and after leaving Overview, and that Review for export stays. Two tests in `evidence.test.tsx` change with this. The one that opens Run details for an unsupported evaluator finds “complete-round enumeration is unavailable” once, and now finds it in the footer too. The one that reads the 142× bar expects “Natural Chance, unavailable” before Planned and Final, and that series is gone. In `sampling-view.test.tsx`, run Natural and Final samples with and without a known RTP, and paste, edit, clear and copy a 64-character seed. For Compare runs, test no saved result, results with no baseline, one, two unchosen, two chosen, verifying, failed, and compared with both, one and neither run enumerated, and neither for two different reasons. Check that the select and the button name a reason only while it shows, and that no `aria-describedby` points at a missing element. Follow it through Compare to Review for export, and check that at most one enabled button is filled in each state.

In `breakdown-view.test.tsx`, open an exact fraction and an ID by mouse, Enter and Space, including a value rounded to zero, and check each note in every breakdown, empty states included, and in Natural play before a comparison, with matches and with none. The existing check that opens “1/250” still passes. In the browser at 390px, put `100.00%*` in every Features figure and in the Pool diversity Chance well, and check that no button leaves its cell and that the open fraction shows. Repeat the well at 1280px. Check that payouts in Heaviest rounds share one right edge. Run the browser specs `studio-analysis`, `studio-generation-service` and `studio-grid-dimensions`, and `analyze-export-tours.test.tsx` and `tour/catalog.test.ts`. Queries for “exact fraction” and “Natural to final” on enumerated runs still pass. Check 1440×900, 1280×720 and 390px.

### Slice 22: Export details and first visible replay

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026. The [Export mockup](mockups/studio-desktop-ux/22.html) is the result, chosen Dec 24, 2026; its game, figures, rounds and events are sample data.

Export layout:

- Slice 29 already removed the box that said a run matches. Nothing shows for a match, and a mismatch keeps its panel at the top of Package, PAR sheet and Round replay. That does not change here, and neither do Readiness and Package.
- In the PAR sheet’s Summary & Math, one “Distribution metrics” panel replaces the table and the three pieces around it. The verdict is evidence about these figures, so it sits in the header with its status icon: “Verification: Verified · 2,048 retained · 6,485/10,000 searched · 5/5 buckets”. Development uses the attention icon and Blocked the failed icon. A draft has no verification, so its header has only the title. On phones the line wraps under the title.
- The panel’s footer holds the natural method line when natural odds were not enumerated. It keeps its current words, including the enumeration limit. When no distribution exists, the panel shows that line in place of the table, and nothing about the ledger, because there are no payouts to list.
- With Exact payout ledger unticked, the footer adds “Exact payout ledger is off. Turn it on under Include appendices in the inspector.” With it ticked, “Exact payout ledger (5 entries)” keeps its own panel. An empty panel that opens to say it is empty goes. The checkbox decides which one shows, never a missing ledger in the sheet, so the note cannot say “off” about an option that is on.
- In Modes & Reels, a “Symbols by reel” panel does the same. Strip lengths and total cycle move into its header. Independent cells get “Symbols by weight” with Source and Total weight there. For strips with the option unticked, the footer says “Ordered reel strips are off. Turn on Full reel strips under Include appendices in the inspector.” Independent cells have no strips, so they get no footer. Phone footers say “in Export & Print”.

Downloads:

- The PAR inspector groups three equal buttons, “Markdown”, “CSV” and “HTML”, in one row under a “Download” heading. A menu was rejected because it hides the formats behind a click and saves one row.
- Copy Markdown sits below that group as a quiet button with a copy icon. It fills the clipboard and saves no file, so it is not one of the downloads.
- Status messages drop “verified”: “Download started (…).”, “Markdown copied to clipboard.” and “Print dialog opened.” They also appear for draft and Development sheets, where the word is wrong. The chip and the header carry the verdict.
- Print / Save PDF, a draft’s Go to Generate and Print, appendices, digests, evidence chip and Package settings stay as they are (redesign Decision 52).

Opening event for a round:

- A newly opened round selects its first `grid-revealed` or `cells-revealed` event. That is the first moment the board can show something true. Selecting the last event or the biggest win was rejected, because it starts the round at its end.
- If the round recorded no grid, it opens on event 1 and the board says “This round recorded no grid” and “Step through its events instead.”
- “Newly opened” means entering Round replay for a run, choosing a round in the picker, or “Step through →” on Package. A choice of event, by row, slider, Back, Next or Restart, holds while the round stays open, through other Export sections and Retry. Restart always goes to event 1.
- Where an event has no grid, the board keeps its size and says “No grid yet” and “Event 8 reveals the next one.”, or “No grid at this event” when none follows. It draws no tiles. Today it shows 15 dotted tiles, which read as an empty grid. A recorded empty cell still shows as an empty tile.
- The event list, counter, slider and inspector all show the opening event, and the list scrolls to it.

**Outcome** J12 replay and PAR sheet, X7 Export ([60-export](evidence/studio-desktop-ux/shots/60-export.png), [62-ex-package](evidence/studio-desktop-ux/shots/62-ex-package.png), [62-ex-par-sheet](evidence/studio-desktop-ux/shots/62-ex-par-sheet.png), [62-ex-round-replay](evidence/studio-desktop-ux/shots/62-ex-round-replay.png)). The first visible frame contains evidence and downloads are grouped.

**Changes for members** In `export/par-sheet-view.tsx`, change `SummaryMathSection`, `ModesReelsSection`, `ParSheetInspector` and the messages in `runExportAction`. Pass `options.includePayoutLedger` and `options.includeReelStrips` into the two sections, which today infer them from the sheet. While a newly ticked option loads, show neither the note nor an empty panel. Reuse `ui-panel`, its header, and `StatusIcon`. Give the panel footer the look slice 21 gives breakdown footers. Remove `studio-par-verification`, `studio-par-meta-line` and `studio-par-download-grid` from `export.css` once nothing uses them. Download buttons keep the accessible names “Download Markdown (.md)”, “Download CSV (.csv)” and “Download HTML (.html)” while idle. Drop the `aria-label` from the one that is running, so its name is the “Downloading…” it shows. The group is a `role="group"` named by its heading, with Copy Markdown outside it. Printed, downloaded and copied documents come from the server and do not change.

In `export/export.tsx`, hold `number | null` for the event, with null meaning not chosen, and set null where `openSampleReplay` and `onSelectOrdinal` set 0 today. Add one tested function in `export/round.tsx` that finds the opening index, and resolve the index once for `RoundReplay` and `EventInspector`. In `ReplayGrid`, replace the dotted fallback with one message, sized from the round’s first recorded grid, or 5×3 without one. Only tiles give the board its height today, so an empty board needs row tracks. Set `--export-grid-rows` beside `--export-grid-cols`, as the larger of 3 and the longest column. In `export.css`, move the replay tile height into `--export-tile`: 96px, and `min(64px, 16.5vw)` on phones. The empty board uses `grid-template-rows: repeat(var(--export-grid-rows), var(--export-tile))`, and the message spans every row and column. Keep the theme attributes on the board. Never fill it from strips, seeds or another event. Give the slider a 44px target on phones.

The tour step `export-replay-step` keeps its targets and text. Next is enabled at the opening event, because a round goes on after its first reveal. Slice 29 owns the verdict, save row, download and mismatch, slice 31 Send this result, slice 1 the evidence chip and slice 26 the wide layout.

**Verify** In `par-sheet-view.test.tsx` and `studio-par-sheet`, test draft, Verified, Development, Blocked and earlier-plan sheets, natural odds enumerated and not, a sheet with no distribution with the ledger on and off, independent cells with strips on and off, each appendix on and off, all three downloads, copy, print, busy and failed states. Three checks change: the ledger summary that `studio-par-sheet` expects while it is off, and the “Verified Markdown copied” and “Print dialog opened for verified PAR sheet” messages.

In `export.test.tsx`, open a round that starts with a reveal at event 8, one with cells only, one on a 6×4 board, and one with no grid. The board keeps one height at every event of a round. Step back and forward across a reveal, across a feature entry that clears the grid, and to both ends. Restart, scrub, search for a seed, switch rounds and return, retry a failed replay, leave for Package and come back, and use “Step through →”. After each, the counter, list, slider and inspector agree, and the board shows only that event’s recorded grid. The tests that expect “Waiting for grid reveal” or “Event 1 of” on opening change, in `export.test.tsx` and `studio-generation-service`. Tests that press Next to reach the first grid no longer need to.

Run `studio-feature-export`, `studio-full-workflow`, `studio-visual-kit`, `studio-lines-journey`, `studio-showcase-starters` and the Export tour tests. Check 1440×900, 1280×720 and 390px, and the keyboard on the downloads, slider and event list. Reopen generated packages and apply the [download checks](../studio-design/math.md#required-checks-before-download).

### Slice 23: Stage marks backed by evidence

- **Status:** in progress
- **Depends on:** Slice 13
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026. The [stage marks mockup](mockups/studio-desktop-ux/23.html) is the result; its game and runs are sample data.

**Outcome** X10 ([70-playtest](evidence/studio-desktop-ux/shots/70-playtest.png), [80-1920-targets](evidence/studio-desktop-ux/shots/80-1920-targets.png)). A tick says what Studio can prove about the current draft. A visit alone never earns one.

Choices, made Dec 24, 2026 under that delegation. They amend the [redesign’s Done rule](studio-redesign.md#stage-state):

- **Untouched defaults count.** A valid default is a real choice once the designer has moved past the stage. Requiring an edit would leave a good starter unticked for good.
- **A matching result also counts as passing Game, Targets and Optimize.** The result was made from this exact game and mix, so it proves the first two. A reopened game then agrees with itself, which X10 asked for, and Studio saves no new milestones.
- **A skipped Optimize shows a dash.** Studio never says “skipped”, because a reopened game has no edit history to tell it so.
- **Blockers are an unapplied edit or something that stops the stage’s own output being usable.** Paytable suggestions and feasibility stay advice.
- **A result ticks Generate only when it belongs to this draft.** Any selected result still opens Analyze and Export.

| Stage | Tick | Says when ticked |
| --- | --- | --- |
| Game | Passed, with no unapplied Game edit | Done: the game is valid |
| Targets | Passed, with no unapplied Targets edit, and the active wager’s mix adds up | Done: the payout mix adds up |
| Optimize | An “Apply candidate fit” step is in the active history, and the current game, mix and feature targets equal one an Apply produced in this session | Done: candidate applied |
| Generate | The selected result is verified, belongs to this draft, matches it and has no gaps | Done: the result matches this game |
| Analyze, Export | Never | Locks and their reason stay as they are |

When there is no tick, the badge keeps its number unless the table says dash, and the open rail shows a short note where “optional” sits. The Targets rows apply once Targets is passed:

| Situation | Note | Tooltip and description |
| --- | --- | --- |
| Unapplied edit, passed or not | unapplied edit, amber | Not done: unapplied edit |
| Feature target above the overall RTP | needs attention, amber | Not done: the feature target is above the overall RTP |
| Feature target, but no feature | needs attention, amber | Not done: the feature target has no feature |
| The wager’s default mix can’t be built | needs attention, amber | Not done: this wager has no valid targets |
| The mix throws, is unresolved or has no contribution | needs attention, amber | Not done: the payout mix does not add up |
| Optimize, not passed | optional | Optional |
| Optimize, passed without Apply, Apply undone, or reopened | optional, with a dash badge | Optional: no candidate applied in this session |
| Optimize, game, any target or wager changed after Apply | optional, with a dash badge | Optional: changed after a candidate was applied |
| No result selected, once that is known | none | none |
| Result, link or comparison still being checked | none | Checking the result |
| Result belongs to another game | other game | Not done: this result belongs to another game |
| Result is linked to no game | account run | Not done: this result is not linked to this game |
| Draft changed since the result | earlier version | Not done: the game, targets or wager changed after this result |
| Link, payout plan or comparison unknown | not confirmed | Not done: Studio could not confirm this result for this game |
| Matching result with missing keys or shortfalls | shortfall, amber | Not done: this result has a shortfall |

For Generate, use the first row that applies. The words match the badges in Generate’s Saved results.

The open stage shows its number and none of this, because its own page says it. Two things stay as they are today: Optimize keeps “optional” while it has no tick, and a locked stage keeps its reason.

**Changes for members**

Evidence:

- Add an optional `evidence(draft)` to `StudioEditor` in [the registry types](../../apps/studio/src/model/registry.ts). It returns `{ done, note?, tone?, detail }` for the committed draft. Register it for Game and Targets in [production](../../apps/studio/src/studio/production.ts). A stage without it never ticks. Stop reading `issueCount` in [stage state](../../apps/studio/src/studio/shell/stage-state.ts), and leave it to the Issues badge.
- Game’s evidence is the committed revision itself. `createStudioDraft` decodes every edit, and [decoding](../../apps/studio/src/model/lines-draft/decode.ts) already rejects invalid symbols, strips and rules and math that does not resolve, for the base game and every enabled wager. Add tests that prove those rejections instead of resolving again.
- Targets’ evidence reuses `resolveActiveTargets`, `buildAllocationLedger`, `targetFeatures` and `featureContributionSummary`. Catch a throwing ledger. Move the `over` and no-feature tests out of [feature contributions](../../apps/studio/src/targets/feature-contributions.tsx) into one shared function, so the panel and the rail cannot disagree.
- An unapplied edit marks only the stage `draft.pendingEditor()` names, whether or not that stage is passed. It never changes another stage’s mark, so Generate keeps its tick until the edit is applied. The owner’s tick goes as soon as the edit starts and returns on Discard, or on Apply if the evidence holds.
- “Passed” means a later stage has been opened in this session, as `visited` records today, or a Generate tick has shown in this session. Once passed, a stage stays passed until the draft closes.
- Compute the current identity once with `currentRunDraft` and share it between Optimize and Generate. Until it resolves for this exact revision, neither ticks: Generate says “Checking the result”, and Optimize says “Optional” with a dash once passed. If it cannot be resolved, Generate is “not confirmed” and Optimize loses its tick and says “Optional”.
- For Optimize, have the [fit session](../../apps/studio/src/fit/fit-session.ts) keep the drafts its Applies produced, and compare their math hash, payout plan and active wager’s `roundTargets` with the current ones. `currentRunDraft` leaves out `roundTargets`, which hold the feature targets. Compare them for Optimize only, so Generate keeps agreeing with slice 28. Theme and name edits therefore keep the tick. Undo removes it and Redo restores it.
- For Generate, require both payout plans to be known, as [the run comparison](../../apps/studio/src/runs/draft-notice.tsx) does. Remove the looser `identitiesMatch`, which passes when a plan is unknown.
- A result belongs to a saved game when its history row’s `associatedGameId` is that game, which keeps Decision 5. Before the first save, and until those runs are linked, it belongs when the draft’s [own run list](../../apps/studio/src/runs/draft-runs.ts) holds it. A tour’s in-memory runs always belong to its sandbox.
- Expose the run list as `has(id)`. Today a run leaves the list as soon as the server links it, before history reloads. Keep the IDs the server answered “linked” in a second set, and let `has` read both. Clear that set when the game is deleted or the draft is saved as another game. An ID the server refused is in neither.
- Searches on a saved game never enter that list, so they depend on history. In the [selection provider](../../apps/studio/src/runs/selection.tsx), load history quietly when the selected run has no row, once per run, and expose whether that run’s link is still loading. It counts as loading from the moment the run is selected, so no frame says “not confirmed” first.
- Read the link in this order: `has(id)` or a row for this game belongs, a row that is still loading is “Checking the result”, any other row says what it says, and a finished or failed load with no row is “not confirmed”. A quiet reload never takes away a link already known.

Rail and phone bar:

- Keep the number on the current stage, the current tick and lock drawings, the 20px badge and slice 13’s footer. For the dash, add a 14px `ShellDashIcon` with the path `M6 12h12` to `shell/icons.tsx`, in `--color-muted` inside the plain `--color-line-strong` ring. Do not nest `StatusIcon`, which draws its own 20px circle.
- Notes are 11px. Amber ones use `--color-warning`, the rest `--color-muted`. Set `flex: none` on `.studio-shell-stage-label`, and `min-width: 0` with an ellipsis on `.studio-shell-stage-meta`, so the note shortens and the stage name never does.
- Show the tooltip on hover and keyboard focus whenever a stage has a description, with the rail open or collapsed. Collapsed keeps the stage name and its keys, and says “current” for the open stage and “ready” with no description, as today.
- Give stage buttons that text as `aria-description`, in the rail and the phone bar. Locked stages use only `aria-describedby`, as today, including while open. Button names stay as they are, because tests and tours find them by name. Hide the note from screen readers so it is not read twice.
- On phones, replace the 6px dot with a 14px circle at the icon’s upper right: a tick in `--color-action-ink` on `--color-action`, or a dash in `--color-foreground` on `--color-line-strong`. Both have a 2px `--color-chrome` ring. Notes have no room there, so only the description carries them.
- Marks change silently. Do not add a live region or an animation.
- While Playtest is open no stage is current, so every stage shows its mark, as today.
- Update Rule 7 and the stage mark table in the [style guide](../studio-design/style-guide.md#selection-and-position).

**Verify**

- In `shell.test`, give the test registry injected evidence and selections. Cover every row of both tables, plus: a new game, defaults passed by a direct link to Generate, Discard and Apply, Undo and Redo across Apply, two Applies, a wager change and back, a theme edit after Apply, a feature target changed after Apply, and a registry with no `evidence`. Open each stage in turn and check that its note and text go, except “optional” and the lock reason. Check that a locked button has one description. Assert no tick at every step while a comparison is unresolved.
- Unit-test the shared Targets function, and `has(id)` before linking, after it, after a refusal, after a delete and after saving as another game.
- In `selection.test`, delay and fail the history load for a first save, a new search on a saved game, and a run picked in Analyze or Export on an unsaved draft. Generate says “Checking the result” until the load ends, then the right state. It never says “not confirmed” in between.
- In `studio-full-workflow`, go from defaults through Apply, Generate and save, then edit and undo. Reload with a result and without one. In `studio-shell`, check the rail open and collapsed, a tooltip by keyboard, and phone descriptions.
- Run `studio-tour` and `tour`’s unit tests. `stage-*` targets do not move, and the sandbox still ticks Generate after its own run.
- Compare the mockup’s “No colour” view with the build in greyscale.

### Slice 24: Section links and browser history

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026. The [section history mockup](mockups/studio-desktop-ux/24.html) is the result; its games are sample data. It shows the browser’s address and entries beside Studio.

**Outcome** X12 ([13-jump](evidence/studio-desktop-ux/shots/13-jump.png), [11-symbols](evidence/studio-desktop-ux/shots/11-symbols.png)). Back returns to the last section, and a game’s link opens the section it names. The layout does not change.

Choices, made Dec 24, 2026 under that delegation:

- **One entry per action.** Back undoes one click, whether it changed the stage, the section or both. An entry per signal change would make a cross-stage jump take two Backs. No section entries at all is X12.
- **The query is `studio-section`.** Its value is the registry ID in lowercase with each run of other characters as one hyphen: `win-rules`, `symbols-lines`, `par-sheet`. IDs are stable, while labels are copy. The first section of a stage is left out, so existing links and addresses stay the same.
- **An explicit Export link wins.** `studio-section=package` opens Package once the result check ends, if a result is selected. Every other way into Export starts on Readiness, which today fails when a result is selected. The link does not name a run; the game’s selected result decides what it shows.
- **An open draft is never replaced without asking.** Today, after a reload, Back to an older entry reloads the saved game and drops unsaved edits, because Home keeps `studio-draft` in the address. The same happens when Back reaches another game’s entry. Choosing a game on Home also replaces a draft left open behind it. All three stop.

What each navigation does to history:

| Navigation | Entry |
| --- | --- |
| Rail stage or section, phone tabs and section strip, Jump to, G then a number, Continue, links inside editors, going to a pending edit | Push one, if the stage or section changes |
| Start a new draft from Home or New game | Push, as today |
| Open a saved game from Home, or a copy from the game menu: Duplicate, Fork, or a Personal library copy | Push. Today it replaces, so Back skips Home |
| Choose the game that is already open behind Home, or “Reopen draft” for an unsaved one | Push the open draft’s stage and section. Nothing loads |
| Open a game or section from an address or a reload | Replace |
| First save | Replace: adds `studio-draft` to the current entry |
| Locked section, unknown section, unavailable stage | Replace with the section that opened |
| Analyze and Export changing section because the selected result changed | Replace |
| Studio home, closing or deleting the game | Replace with Home, as today |
| Choosing the section that is already open | None |
| Playtest, inspector, menus, dialogs, wager and mode choices, starting or ending a tour | None |
| Account pages | Unchanged: they set `account-page` on the current entry |

What Back and Forward restore, using the first row that applies:

| Situation | Result |
| --- | --- |
| A tour is running | End the tour and return to the entry it covered. No entry changes |
| The phone inspector sheet holds an unapplied edit | Stay, as today |
| The entry belongs to the open draft, but would change the section of a stage while an edit is unapplied | Stay and show the toast “Apply or discard the unapplied win rule edit first.” From Home, open the entry’s stage on that stage’s current section, and replace the entry |
| The entry belongs to the open draft | Show its stage and section in place. Nothing reloads |
| No game is open and the entry names a saved game | Load it at that stage and section, with today’s archived and no-access messages |
| Anything else: Home, an unsaved draft that was closed, or another game while one is open | Show Home and remove `studio-preview`, `studio-section` and `studio-draft` from that entry. Keep `account-page` and unrelated values. An open draft stays open behind Home, as today |

An entry belongs to the open draft when its history state holds that draft’s ID, or its `studio-draft` is that saved game. The second test covers entries from before a reload.

Choosing on Home while a draft is open behind it:

- The same saved game returns to the open draft with its edits, undo history, stage and section. Check the ID before loading, so it also works offline. For an unsaved draft, “Reopen draft” does the same. Without one, that button works as [slice 12](#slice-12-home-for-new-and-returning-designers) leaves it.
- Anything else replaces the draft: another saved game, a template, New game, Quick start, a copy from Home’s actions, Personal library, or a shared or archived-link card. If the draft has unsaved or unapplied edits, ask first with the existing dialog. Its titles stay “Discard unsaved changes?” and “Discard session-only changes?”. The text is “Opening another game clears unsaved changes in this tab.”, and the buttons are “Cancel” and “Discard and open”. With no such edits, open at once.
- Cancel and Escape keep Home and the open draft, and return focus to the button that was used. A copy the server already made stays in the list.

**Changes for members**

Land first, as its own commit with its regression tests, because it fixes lost work: the Home rules above, removing all three parameters when Back or Forward shows Home, and restoring an older entry of the open saved game in place.

- Put the check in the host’s `openSaved` and `start`, which every path uses, after `finishEdit` as `requestExit` does. Skip it only when no draft is open. The game menu already blocks Duplicate, Fork and library copies while edits are unsaved, so it never asks twice.
- `SavedChooser` loads a game before it calls `open`. Give it a function from the host that returns to the open draft for a matching ID, and call it in `openById` first. Drop a load that finishes after Home has closed.
- Render the dialog outside the hidden draft, so Home can show it.

Writing history:

- Keep [the host](../../apps/studio/src/studio/host.tsx) as the only writer of stage and section entries. Move reading, slugs and writing into a small `studio/route.ts`. Read `studio-section` only against the items of the stage that opened. Drop it for a stage without sections, an unknown value and Home. Leave unrelated query values alone.
- Write once per action, from one queued commit. `onStage` records the requested stage in a ref at once, and a user change to a section signal of the open draft only asks for a commit. The first request queues a microtask. The commit reads the recorded stage and that stage’s section, compares them with the address, and pushes once if they differ. `jumpToSection` sets the stage and then the section before React renders, and some editor links do the reverse, so both end in one final entry. A section change on a stage that is not open therefore adds nothing by itself.
- The host’s stage effect stops writing entries for a change that has a commit queued. It still remembers the stage.
- Mark automatic changes so they replace. Shell redirects already pass `automatic: true` to `select`. The result resets in [Analyze](../../apps/studio/src/analysis/analyze.tsx) and [Export](../../apps/studio/src/export/export.tsx) set their signal directly, so send them through one shared helper that does the same.
- Export’s effect cannot reset the section on leaving, because React stops the effects of a hidden stage. Remove that branch. In `openStage`, set Readiness as an automatic change when Export opens from another stage. `jumpToSection` sets its own section afterwards, and addresses and Back do not use `openStage`, so they keep theirs.
- Never watch the tour’s sandbox draft. While a tour runs, the address belongs to the draft or Home beneath it.
- Browsers can refuse `pushState` when it is called too often. Catch that: the view still changes and the address catches up on the next write. Change `routePosition` only after the call succeeds.

Restoring:

- Set the section and stage together, with history writing off until both are applied. Then rewrite the entry’s draft ID, `studio-draft` and position, so older entries match from then on.
- Read `routePosition` from `history.state` at startup. Showing Home after Back or Forward always writes that entry’s position, 0 if it had none, so Studio can find its way back to it.
- To stay, first read `window.history.state`. If its position already equals `routePosition`, the browser never moved: do nothing. Otherwise call `history.go` once with the difference. For an entry with no position, use `routePosition` as the difference, or 1 when that is 0. Never call `history.go(0)`, which reloads the page.
- Then hold a guard with the expected position, and write no entries while it is held. The `popstate` that lands on that position ends the guard and changes nothing else. If a different entry arrives first, the person pressed Back again: wait until 100ms pass without a `popstate`, then correct once more from `history.state`. The guard also ends on the next explicit navigation, or after one second, so a refused `history.go` cannot leave it held.
- Ending a tour today lets the layout effect overwrite the entry the browser moved to. The same guard prevents that.
- Check for an unapplied edit before `finishEdit`. Compare the entry’s section with that stage’s own current section, not the visible one. A change of stage alone stays allowed, as it is from the rail. Take the toast’s name from `pendingEdit`; without one say “Apply or discard the unapplied edit first.”
- Loading a saved game from Home depends on `surface`, which does not change between two Home entries. Make it follow the address as well. When a load ends, use the stage and section the address names now, and drop the result if it names another game or none.
- Decide locks only after the selection settles, as `lockActive` does. Until then the linked section stays open. If nothing is selected, open the stage’s `defaultUnlockedId` with “Generate or select a result first”, and replace that one entry. Back then goes to the entry before it, so it cannot loop.
- Neither stage has a loading state for that wait today: Export shows Readiness’s content under a Package heading, and Analyze asks for a result. While `settled` is false and no run is selected, show `Skeleton` with four rows and the label “Checking the result” in place of the content of every section with `requiresResult`. Readiness, PAR sheet, Compare runs and Parameter sweep stay as they are.
- The section in an address wins over the remembered stage. With no section, open the first one, including on Back. Do not remember sections anywhere else.
- Close Playtest only when Back or Forward changes the stage or section. Going to Home and back keeps it, as today.
- Focus the `h1` after Back or Forward changes the stage or section, and “Your games” on Home. A section picked in the rail keeps focus where it is, as today.

Known limits: entries of a draft that was closed without saving each show Home. So do an unsaved draft’s older entries after a reload, because Studio cannot rebuild its edits. Document titles do not change.

**Verify**

- Regression tests for the first commit. The first three, and asking in the fourth, fail on today’s code:
  - Save a game, open another stage, reload, edit, then press Back to the entry from before the reload. The edit survives, the stage changes and no draft request is sent.
  - Open a saved game, open another stage, use Studio home, start a template, edit it, then press Back twice to reach the saved game’s entry. Home shows, the address has none of the three parameters, and going Forward to the template’s entry shows the edited draft.
  - Start a template from Home, save it, edit it and press Back to Home, then choose it in the list. The edits and undo history are there and nothing loads. Repeat offline, and with an unsaved draft and “Reopen draft”.
  - From the same Home, choose another game, a template, New game and a Personal library copy. Each asks. Cancel keeps the edit and the focus, and “Discard and open” opens the new game. Repeat with an unapplied edit, and with no edits, which does not ask.
- Unit-test `route.ts`: every registry ID’s slug is unique and round-trips, the first section is omitted, unknown and wrong-stage values open the first section, a repeated parameter uses its first value, and unrelated parameters survive.
- In `shell.test` and a host test, check the address, history length and visible section after every row of both tables. Include two sections in one stage, a jump that changes both in each order, the same section twice, a refused `pushState` followed by Back, and a synthetic `popstate` that moves nothing. After each of the last two, the next navigation still writes an entry.
- In `studio-shell` and `studio-jump`, use real Back and Forward at 1440px and 390px. A cross-stage jump takes one Back. Forward returns after a stay. Two quick Back presses against an unapplied edit still end on its entry. A locked entry followed by Back never returns to itself.
- With a result selected, leave Export on Package and return from the rail, Continue and G then 6. Each opens Readiness. Back to the earlier entry opens Package.
- In `studio-loading`, delay the result check for a Package and a Sessions link, with and without a result. Both show the loading rows, never another section’s content. Press Back during the check and during a slow game load.
- Repeat the first regression test with a second game open. With no game open, go Back to an archived and an inaccessible game.
- In `studio-tour`, press Back in a tour started from Home and from a draft. The address, entries and draft match those from before, and the next Back works. Keep the `controller.test` case that sends `popstate` with no state.
- Update tests that counted stage entries only. In `studio-symbols-preview`, Back with an unapplied symbol name used to reach Home; it now stays, so jump to the Home entry to test that the edit survives there. `studio-paths-preview` compares whole addresses and needs the Win rules section.

### Slice 24a: Tour entry without a second rail

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026, and [Decision 15](#decisions) records them. The [tour entry mockup](mockups/studio-desktop-ux/24a.html) is the result; its game, figures and page contents are sample data.

Entry:

- On desktop, a quiet button with the 16px `LiveTourIcon` and the word “Tour” replaces the “?” icon, in the same place before the avatar. Below 1100px the word hides, as Share’s does. Its accessible name is always “Tour”. Its title is “Tour”, or “Loading tour…” while a tour loads. Keep `aria-busy` and `data-tour="help-trigger"`.
- On phones, the More row “Help for this stage” becomes “Tour”, with the same icon at 18px. The sheet is titled “Tour”, and its button is “Close” instead of “Close help”.
- On account pages, desktop shows the same button. Phones have no More there, so the account bar shows it as a 44px `button button-icon` with the 18px icon and no visible word, between Jump to and the account menu. Its name, title, `aria-busy` and `data-tour` are the same as on desktop.
- The “?” shortcut still opens Keyboard shortcuts.

The popover and the sheet hold the same things, in this order:

1. The heading “Tour”. The dialog’s name is “Tour” too. While a tour runs, the chip “Tour active” and a line such as “Reels tour is running.”, from `tourName`.
2. “Start live tour” with “Hands-free · ~2m”, or “Restart live tour” while the live tour runs. It is `button-secondary`, not mint, because Continue is the page’s one primary action. Under it stays “Drives all 6 stages inside Studio. Pause or take over anytime.”
3. “End tour”, only while a tour runs. It becomes a quiet `button`, full width, as Decision 1 asks. Today it has a border.
4. The notice for an unapplied edit, with today’s text and `role="status"`. Every launcher is disabled at 42% opacity, “Start live tour” included, and All tours still opens. On account pages the edit’s buttons are out of reach, so the text starts “Go back to Studio, then use Apply & lock or Discard…”.
5. The eyebrow “This section” over one button, such as “Start Symbols tour”. The eyebrow reads “This stage” when only the stage has a tour. Hide this part while a tour runs.
6. A hairline, then “All tours”, a disclosure button with `aria-expanded` and `aria-controls`. It is closed each time Tour opens. Its list is named “All tours” and shows the 6 stage tours, with the 13 section tours indented under their stage. Each name ends in “tour”, such as “Game tour” and “Win rules tour”. The tour from part 5 has `aria-current="location"` and the “Current” chip, except while a tour runs.

This replaces both “Jump to a stage” lists and the arrow button beside each stage. The live tour, 6 stage and 13 section launch IDs all stay in the launcher. `full` is not in it today and still starts only from the live tour’s last card, as the [live tour plan](welcome-live-tour.md) decided.

| Section open | Tour offered |
| --- | --- |
| Game: Overview, Symbols, Reels, Paytable, Paylines, Win rules, Features | That section’s tour |
| Game: Theme | Game tour, “This stage” |
| Targets (both sections), Optimize, Generate | The stage’s tour, “This stage” |
| Analyze: Overview, Distribution, Sessions | Results tour |
| Analyze: Symbols & lines, Features, Pool diversity | Breakdowns tour |
| Analyze: Convergence, Compare runs, Parameter sweep | Experiments tour |
| Export: Readiness, Package, Round replay | That section’s tour |
| Export: PAR sheet | Export tour, “This stage” |
| Account pages, or no stage | None. Leave part 5 and “Current” out |

Position and size, on desktop:

- The popover is 312px wide. Its right edge sits 12px from the window’s edge and its top 8px under the Tour button.
- If it would cover a visible action button there, open it 8px under the lowest one it would cover. Check the buttons in `.studio-shell-actions`, `.studio-pending-rule-actions` and `.studio-preview-notice`, whatever their style and whether or not the inspector is open. That covers Continue, Pause and Budget during a run, a Targets edit that offers only Discard, and the notice for an edit made on another stage.
- With the inspector open above 1000px, nothing is in the way: at 1440px the popover starts at 1116px and Continue ends at 1096px. From 641px to 1000px the inspector floats below the header, so Continue is in the way even when it is open.
- It is never above 8px under the Tour button, even when those rows have scrolled away. Its height is at most `min(74vh, 460px, 100vh - top - 12px)`, and it scrolls inside.
- Measure when it opens, when the window resizes, and when an edit or run starts or ends while it is open. Opening All tours changes only the height, never the position.
- On phones the sheet is at most 85dvh tall and scrolls inside. Every control is at least 44px tall.

**Outcome** J7 ([13-help](evidence/studio-desktop-ux/shots/13-help.png)). The button says what it opens, one click starts the tour for the section on screen, and the list no longer looks like the workflow rail.

**Changes for members** Rework [the launcher](../../apps/studio/src/studio/workflow-help.tsx) and its CSS. On desktop, replace the Radix Popover with a fixed, non-modal Radix Dialog like [the account menu](../../apps/studio/src/studio/shell/account-menu.tsx), with the same handling of clicks on the trigger and outside. Popover aligns to the button instead of the window, and it moves when All tours changes its height. In [the tour menu](../../apps/studio/src/tour/menu.ts), add `sectionTour(stage, sectionId)` for the table above, keyed by registry section IDs such as `"Win Rules"` and `"Symbols & Lines"`, falling back to the stage. That file must not import tour steps. Change its label “Win Rules” to “Win rules”, to match the rail. The Game and full tours build their linking step from that label, so its title becomes “Open Win rules”. In `tour/quick-tour.ts`, change the stage label “Game · Win Rules” the same way. Name every button with `tourName`.

Pass `activeSectionId` from [stage state](../../apps/studio/src/studio/shell/stage-state.ts) through `studio/shell.tsx` to `shell/header.tsx` and the phone sheet, and make `stage` optional. [The account bar](../../apps/studio/src/studio/account-top-bar.tsx) passes neither, because it falls back to Game today and marks it Current on a page with no stage. Change the row in `shell/draft-menu.tsx`. Remove `HelpIcon` and `ShellHelpIcon` once nothing uses them.

On account pages, add an optional `tourBlockedMessage` to `AccountGameContext`. `studio/shell.tsx` sets it while an edit is unapplied, and the bar passes it on, so the launcher blocks there instead of closing the page and showing an alert in Studio. A launch from there closes the account page first, as today. The button that started it is then gone, so when the tour ends today, focus is lost. In `studio/host.tsx`, when the stored control is no longer in the page, focus Studio’s Tour button, More on phones, or “Your games” on Home.

Keep Arrow Up, Arrow Down, Home and End across the enabled buttons, Escape, and focus returning to Tour or to More. A launch still closes the popover first and does nothing while an edit is unapplied. Launching and ending a tour write no history, and the sandbox stays separate from the draft. In `tour/catalog.ts`, the full tour’s last card says “reopen any section anytime from the ? Help menu”. Change the end to “from Tour”. Other tour wording, the steps and the tour card on Home do not change.

In the same PR, replace Help with Tour in the [tour names](../studio-design/guided-tour.md#names), the [design guide](../studio-design/README.md) and the [README](../../README.md), which says Help “describes the current stage”. Record the Tour entry in the [style guide](../studio-design/style-guide.md).

**Verify**

- Unit-test `sectionTour` for every section in the production registry, so a new section cannot be missed. In `workflow-help.test.tsx`, collect the launch IDs from the open launcher and compare them with `quick` plus every ID in `tourMenu`.
- In the same file, cover the idle, live, section-tour and unapplied-edit states, the account page, All tours closing again on reopen, arrow keys with the list open and closed, and focus after Escape, a launch and End tour. For account pages, cover the phone and desktop button, a loading tour, an unapplied edit, which must keep the page open, and where focus lands when a tour started there ends, in a game and on Home.
- Update the queries for “Help”, “Help for this stage”, “Close help”, “Live tour”, “Stage tours”, “Switch tour” and “… subsections” in `loading`, `pending-edits`, `production`, `saved-history`, `shell` and `tour/controller` tests, and in `studio-tour.spec.ts`, which also asks for bare names such as “Paytable” and “Breakdowns”, and `admin.spec.ts`. In the helpers `tour/test-helpers.ts` and `e2e/tour-steps.ts`, open All tours before choosing a stage or section tour, also while a tour runs. Use exact names, because “Tour”, “End tour” and “Start live tour” overlap.
- Run `studio-tour`, `studio-full-workflow`, `studio-loading`, `studio-shell`, `studio-pending-edits` and `admin.spec.ts`. `studio-full-workflow` looks for “Game Current” and “Generate Current”, which become the section button and the chip in All tours. `studio-tour.spec.ts` expects “Open Win Rules” twice and `tour/catalog.test.ts` “Game · Win Rules” once.
- In `studio-shell`, at 1440×900, 1280×720 and 900×800, with the inspector open and closed and in both layout widths, compare the popover’s box with every visible action button. Cover Continue, a running search, an unapplied Paytable award, the same award seen from Targets, and an invalid Targets mix (Discard only). Then scroll the edit’s row away, open All tours and resize the window. The popover may not cover a button, leave the window or, when All tours opens, move.
- Check the top bar at 1099px, 1100px and 641px, and the account bar at 320px, for overflow with a long game name.
- In `studio-tour`, start a tour from Tour, end it, and check that the address, history length, stage, section and draft are what they were.
- Compare the mockup at 1440×900, 1280×720, 900×800 and 390×844.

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

- **Status:** in progress
- **Depends on:** Slice 13, Slice 17, Slice 18
- **Merge:** on green

Picked for a build by the user on Dec 24, 2026. The user delegated the gated choices on Dec 23, 2026, and [Decision 16](#decisions) records them. The [wide layout mockup](mockups/studio-desktop-ux/26.html) is the result; its game and figures are sample data.

One rule covers everything here: `@media (min-width: 1600px)` with `.studio-preview[data-wide="true"]`, which is Full width.

- Below 1600px, and in Centered at any width, nothing changes. The saved preference, its default, the shell, the header, the toolbars and the inspector do not change either.
- The rule looks at the window, not at the space left for content. Opening the rail or the inspector resizes the panels but never moves them between stacked and side by side. With both open at 1600px the content is 1016px wide, which still fits.
- It is CSS only. Nothing animates, nothing is duplicated and the order in the page stays the same, so tab and reading order do too.

Widths of the left column and the table in Payout mix, at Full width:

| Window | Rail and inspector open | Rail collapsed | Inspector closed | Both |
| --- | --- | --- | --- | --- |
| 1600px | 308 + 696 | 308 + 856 | 308 + 1016 | 384 + 1100 |
| 1920px | 308 + 1016 | 384 + 1100 | 544 + 1100 | 704 + 1100 |

At 1600px the narrowest table is 696px, the width it already has at 1280px. Tables stop at 1100px, and wider windows widen the left column.

**Payout mix**

- The grid is `minmax(308px, 1fr) minmax(0, 1100px)`, with a 12px gap, `align-items: start` and rows `auto auto minmax(0, 1fr)`. The four totals span both columns. Volatility and RTP sit in column 1, row 2, and Feasibility in column 1, row 3. Planned payout mix takes column 2, rows 2 and 3.
- The controls go on the left because they already come first in the page. The table then sits beside the inspector that edits its rows.
- In the left column, Volatility and RTP each put the label above the options, and the options are at most 640px wide. The panel and both `.studio-payout-shape-control` groups become grids with one `minmax(0, 1fr)` column, or the options overflow. Presets keep “hits”.
- Volatility: `.studio-mix-vol-profiles` is a grid of `repeat(auto-fit, minmax(118px, 1fr))`, which is two by two at 308px.
- RTP: `.studio-payout-rtp-options` has two children, the preset group and Custom. Make it a grid of `minmax(0, 4fr) minmax(max-content, 1fr)`, and make `.studio-mix-vol-rtp-presets` inside it a grid of `repeat(4, minmax(0, 1fr))`. Keep both 2px gaps and the 6px button padding, and centre the text. The group keeps its role and name. At 308px, each preset is 51px wide and Custom 57px, all on one row.
- Feasibility stacks its heading, sentence and buttons, and Details puts each label above its value, as on phones.
- Set all this inside the 1600px rule. Slices 17 and 18 use container rules on the whole of `.studio-payout-mix`, which stays wide here, so theirs do not apply to the left column.

**Feature contributions** The totals keep the full width. The contributions panel, Round targets and Round check stay stacked and stop at 1100px.

**Symbols** The library stays one card with the same two columns. Its header (title, count, share bar, legend and comparison line) goes on the left. The table goes on the right across both rows, and the notes, which follow the table in the page, sit under the header. They hold no controls, so tab order does not change. The table has a 1px `--color-line` left border. Inside one card the columns have no gap.

**Paytable** The panel is `width: fit-content; min-width: min(100%, 1100px); max-width: 100%`. It stops at 1100px unless its columns need more, and then grows before it scrolls. The matrix keeps its own scrolling. The suggestions below stop at 1100px.

**Analyze**

- In Overview, Payout ranges sits beside Natural to final, or Planned to final when slice 21 hides Natural, at `minmax(0, 5fr) minmax(0, 6fr)`, at equal heights. The table uses 12px of cell padding, and 16px at the outer edges, so all five columns stay on one line in high precision at 1600px.
- Everywhere else, charts, totals and toolbars keep the full width, because more width gives a chart more detail. Tables of rows stop at 1100px and align left: Distribution’s payout table, the Symbols & lines, Features and Pool diversity panels, the rows in Sessions, Convergence and Compare runs, and the Parameter sweep points. A chart’s bars and its table’s rows do not line up by position today, so nothing is lost.

**Full width and Centered** At 1920px with the rail and inspector open, Full width has 1336px for content and Centered 792px. Full width puts panels side by side from 1600px, and Centered always stacks them. Where a section has a single table, such as Paytable, the difference is smaller: Full width keeps the header and toolbar across the window with the table at the left, and Centered centres all of it.

**Known limit** At 1599px, panels still stack at up to 1495px wide with the rail collapsed and the inspector closed, as today. A second breakpoint for that case would make panels jump when the rail toggles.

**Outcome** X5 ([80-1920-targets](evidence/studio-desktop-ux/shots/80-1920-targets.png), [80-1280-targets](evidence/studio-desktop-ux/shots/80-1280-targets.png), [11-symbols](evidence/studio-desktop-ux/shots/11-symbols.png), [11-paytable](evidence/studio-desktop-ux/shots/11-paytable.png), [51-an-overview](evidence/studio-desktop-ux/shots/51-an-overview.png)). Labels and values stay near each other as the window grows, and Full width still shows more at once than Centered.

**Changes for members** Add the rule to the CSS file that owns each panel: `targets/payout-mix.css`, `feature-contributions.css` and `round-partition-view.css`; `editor/symbols.css` and `paytable.css`; `analysis/analysis.css`, `results.css`, `breakdowns.css`, `sample-views.css` and `parameter-sweep.css`. The selectors are `.studio-payout-mix`, `.studio-payout-vitals`, `.studio-payout-shape`, `.studio-payout-shape-control`, `.studio-mix-vol-profiles`, `.studio-payout-rtp-options`, `.studio-mix-vol-rtp-presets`, `.studio-mix-feasibility`, `.studio-payout-panel`, `.studio-feature-panel`, `.studio-round-targets`, `.studio-round-check`, `.studio-symbol-catalog`, `.studio-symbol-list`, `.studio-pay-table-panel`, `.studio-pay-issues`, `.analysis-overview-panels`, `.breakdown-panel`, `.sample-rows` and `.sweep-point-rows`. Distribution’s table card has no class of its own, so add one in `analysis/view.tsx`. The only other markup change allowed is a wrapper in Symbols, if slice 13’s notes need one to share a grid cell. The header, table and notes keep that order in the page.

Record the 1600px rule, the 308px and 1100px widths and the chart exception in the [style guide](../studio-design/style-guide.md), beside the shell sizes. Slice 21 changes what Analyze shows: it hides Natural in some runs and moves notes into panel footers. Leave its content alone. The rules here work with and without it. Whichever merges second repeats the 1600px check for Overview and the breakdowns.

**Verify**

- In `studio-preferences`, at 1599, 1600 and 1920px, check Payout mix, Symbols, Paytable and Overview in both layout widths with the rail and inspector each open and closed. Compare bounding boxes: stacked at 1599px and in Centered, side by side at 1600px in Full width, tables at most 1100px wide, and no horizontal page scrolling. Toggle the rail and the inspector and check that no panel changes column. Confirm that Full width stays the default and that the saved preference keeps its format.
- Keep the 1280×720 and 1440×900 captures identical to those before this slice, apart from other slices’ changes.
- In `studio-targets-preview` at 1600×900, use the longest profile names, a custom RTP, which no preset matches, “Not feasible” with Details open and several conflicts, a range at 0% and high precision. Nothing may clip, and the table may not move when Details opens. Tab goes from the presets to RTP, Check feasibility, View feature contributions and then the rows.
- In `studio-symbols-preview`, use the longest symbol names the editor allows, a disabled symbol and Free Spins. Tab goes from the rows to the inspector.
- In a game with many award columns, check that the Paytable panel grows past 1100px before the matrix scrolls, and that arrow keys still reach every cell.
- In `studio-analysis` and `studio-round-targets`, check high precision with and without natural odds, a wide Distribution chart that scrolls, and the 1100px limit in every section listed.
- Run `studio-tour` at 1600×900. No target is renamed, but these move or shrink: `targets-mix`, `targets-table`, `targets-row-*`, `targets-features-card`, `targets-feature-row`, `symbols-card`, `symbols-list`, `symbol-row-*`, `paytable-matrix`, `paytable-cell`, `analyze-overview-panels`, `analyze-metric-switch`, `analyze-range-*` and `analyze-breakdown-features`. Check that the spotlight fits each one and the card stays on screen.
- Compare the mockup at 1280×720, 1440×900, 1599×900, 1600×900 and 1920×1080.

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
