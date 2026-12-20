# Studio desktop UX

**Status:** proposed

Proposed Dec 20, 2026 from the [desktop critique](evidence/studio-desktop-ux/desktop-ux-critique.md). The owner approved Draft 1 for slices 1, 2, 3, 3a and 4 as written on Dec 20, 2026. Slice status records implementation authorization separately.

[Planning index](../plans.md) · [Decisions](#decisions) · [Choices and scope](#choices-and-scope) · [Delivery order](#delivery-order) · [Checks](#checks) · [Slices](#slices)

**Goal** A designer can tell what is clickable, what changed and what to do next, from choosing a starter through reopening a finished result. Keep useful figures close together, common edits in view and evidence within reach.

## Why

The critique followed Orchard Free Spins on `e71ebbd2`, saved, optimized with Quick, generated with Standard, analyzed and exported. It found an unexpected game behind New game, apparent failures on untouched starters and completed searches, and a hidden result on reopen. Uneven controls, repeated figures and stretched layouts compound those problems.

Each slice cites finding IDs and filenames from the [screenshots](evidence/studio-desktop-ux/shots/) without the `.png` suffix. These are observations at 1440×900, with extra 1280×720 and 1920×1080 captures for selected views. Preserve Readiness’s verdict and action, Analyze’s chart/table agreement, the paired payout bars, nested rail and Preferences selection treatment.

## Decisions

The linked Draft 1 files preserve the exact review copies, including their original pending labels. These desktop decisions record the owner’s approval.

1. **Actions and status** (Dec 20, 2026). Give standalone actions a border. Keep icon-led toolbar actions and Run again beside Skip to Generate quiet, along with running Stop and End tour. Require both verified scope and verified eligibility for the positive Verified Run chip.
2. **Single choices** (Dec 20, 2026). Raise the selected option within one well and give it a 2px mint bottom edge, including multiline options. Use radios for values and tabs for switching panels.
3. **Inspector sub-tabs** (Dec 20, 2026). Use flat, equal-width tabs on a continuous hairline with a 2px mint edge under the active label. Keep shell utility tabs raised and hidden panels mounted and inert.
4. **Preview and dismissal** (Dec 20, 2026). Reset Preview to Inspector on a stage change unless a jump or tour explicitly targets a panel. Require Apply or Discard before dismissing Inspector with pending Win rules edits, removing the shell’s recovery exception for dismissal only.
5. **Saved-game history** (Dec 20, 2026). Only the stored game link can establish association. Conflicting revision evidence invalidates that association. Keep revision-only runs available for manual review under existing checks.

## Choices and scope

Choices in gated slices remain open for review. Decision references without the desktop qualifier refer to the [Studio redesign](studio-redesign.md#decisions). Keep the [style guide](../studio-design/style-guide.md), [game editing model](../studio-design/game.md), [math and export rules](../studio-design/math.md) and [revision guarantees](../studio-design/revisions.md) unless the owner explicitly resolves a conflict. Amend affected guidance with the approved change.

- Prefer shared controls with adoption at the named sites. A global restyle would also change sign-in and the verifier. Screen-by-screen variants would perpetuate the current inconsistencies. Keep tokens and public classes in `styles.css`, shared Studio controls in `stage-kit`, data in the owning model or client and assembly in `studio`. Respect [module layers](../../apps/studio/module-layers.mjs), including CSS-only reuse below the shared controls.
- The proposal covers desktop Studio. Phone, keyboard-only use, live tour playback, Accounts, the offline verifier and the four showcase starters were outside the critique. Check affected paths for regressions. No general redesign of these surfaces, new gameplay, symbol creation, flow canvas redesign, payout changes, search algorithm changes or archive changes. Any required expansion returns for a separate decision.
- A gate means the owner reviews the named choice and, for visual work, an interactive mockup of that slice’s states and widths before building. Record confirmed choices with dates and resolve conflicts in a reviewed plan change. Commit each approved mockup at `docs/plans/mockups/studio-desktop-ux/<slice-id>.html`, link it from its slice and remove only satisfied gates. Record implementation authorization separately. The slice PR retires its mockup with its summary.

## Delivery order

| Work | Start and integration |
| --- | --- |
| Shared language | Start 1–3 and 3a together with the history contract in 4 once their respective gates clear. Integrate controls before polishing their consumers. |
| P1 journeys | Start 6–9 alongside the shared work. Start 5 after 4 supplies reliable saved-game identity. Join 5 and 6 in Generate and exercise reopening after a fresh search. |
| Stage work | Prefer 10 next, then 12–21 by surface. These and 22–25 can use existing fixtures independently. Start 11 after 4 for the shared metadata reader. Join history labels, recovery, rail and links in one saved-game walkthrough. |
| Layout | Test 26 against current panels independently. Integrate after their content changes and repeat the width checks. |

Only `Depends on` expresses a required prior merge. Each slice owns its named behavior, tests and affected tour targets. Coordinate edits to shared files including `studio/production.ts`, `studio/host.tsx`, styles and tour fixtures in integration.

**One owner per change** A mockup specifies only its slice’s work. Show shared elements as context using the current or already approved design and identify which slice owns them. Integrate shared controls first where both are ready. Before developing or integrating an overlapping view, reconcile it with the latest approved revisions. Bring any conflict or change to an approved state back to the owner for a revised mockup and reviewed plan update.

| Shared surface | Ownership |
| --- | --- |
| Actions and status | 1 owns the shared treatment and its listed call sites. 8 owns Refresh, 12 owns the Open cue, 16 owns Features actions and 17 owns feasibility status. |
| Choice controls | 2 owns the common selection treatment and its listed sites. 6 owns Generate budget cards, 10 owns Optimize tuning choices and 20 owns the mode picker. Use the guide’s existing classes until the common control is available. 3 owns sub-tabs, 3a the shell reset. |
| History | 4 owns the response, reader, shared types and data adapter. 8 owns the history surface, 5 selection and Generate rows, 11 display names. Recheck all against the same contract fixtures. |
| Rail | 13 owns the Targets percentage in `stageMetas` and figure placement. 23 owns completion evidence and marks in `stage-state.ts`. 24 owns navigation history. |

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
| Targets to Generate | [Feasibility](#slice-17-feasibility-beside-continue) · [Mix](#slice-18-read-and-lock-the-payout-mix) · [Optimize](#slice-10-optimize-before-and-after-a-run) · [Search](#slice-6-separate-search-completion-from-replay) · [Run identity](#slice-4-identify-saved-game-runs-reliably) · [Reopen](#slice-5-reopen-on-a-usable-result) |
| Results | [Analyze](#slice-21-analyze-evidence-and-next-steps) · [Export](#slice-22-export-details-and-first-visible-replay) · [Playtest](#slice-25-playtest-space-shortcut) |
| Shell | [Stage marks](#slice-23-stage-marks-backed-by-evidence) · [Links](#slice-24-section-links-and-browser-history) · [Tours](#slice-24a-tour-entry-without-a-second-rail) · [Wide layouts](#slice-26-use-wide-desktops-without-stretching-rows) |

### Slice 1: Recognizable actions and honest status

- **Status:** in progress
- **Merge:** on green

Mockup: [Actions and status · Draft 1](mockups/studio-desktop-ux/1.html)

**Outcome** X1 and X3. Distinguish actions from captions and reserve mint for progress, position, positive chips and the single forward action.

**Changes for members** Give Next Cherry, Budget, Open Run console, Open Parameter sweep, Inspect package, New seed and Quick start the bordered secondary treatment. Add a repeat icon to Run again beside Skip to Generate (desktop Decision 1). Keep existing shell slots and limits. Running actions stay unfilled, the tour owns Next and only Spin is filled in Playtest.

Use the positive Verified Run chip only for an eligible verified run. Distinguish draft, development and ineligible evidence. Keep BEST HIT and MAX TARGET neutral absent an alert.

Preserve #545’s advisory Planned payouts at risk dialog in Optimize and Match game to targets. Cancel leaves the draft unchanged and Apply anyway confirms the change. Keep Generate’s coverage counts, failure context and recovery order. Exercise both warning paths and retain the `targets-volatility-synthesis` checks.

**Verify** Check default, hover, focused, disabled, pending and running states against [11-reels](evidence/studio-desktop-ux/shots/11-reels.png), [33-optimize-done](evidence/studio-desktop-ux/shots/33-optimize-done.png), [40-generate](evidence/studio-desktop-ux/shots/40-generate.png), [44-generate-insp-weights](evidence/studio-desktop-ux/shots/44-generate-insp-weights.png), [51-an-compare-runs](evidence/studio-desktop-ux/shots/51-an-compare-runs.png), [60-export](evidence/studio-desktop-ux/shots/60-export.png), [70-playtest-spun](evidence/studio-desktop-ux/shots/70-playtest-spun.png), [01-home-full](evidence/studio-desktop-ux/shots/01-home-full.png), [62-ex-par-sheet](evidence/studio-desktop-ux/shots/62-ex-par-sheet.png) and [43-generate-done-scrolled](evidence/studio-desktop-ux/shots/43-generate-done-scrolled.png). Exercise `shell` and `full-workflow`, including a coverage warning. Check the Apply advisories in `optimize-preview` and `targets-volatility-synthesis`.

### Slice 2: One treatment for single choices

- **Status:** in progress
- **Merge:** on green

Mockup: [Single choices · Draft 1](mockups/studio-desktop-ux/2.html)

**Outcome** X2. A selected choice is obvious even without reading its neighbours.

**Changes for members** Match Preferences and linked reel movement with one segmented control (desktop Decision 2). Adopt it for Paylines views, Features minimum Stars, timing and Flow/Rules/Test, Theme frame, badge and fit, and Targets Chance/RTP share. Connect panel tabs to their panels. Arrow keys wrap and skip unavailable options in both controls. Only draft edits enter undo history. The multiline example specifies the selection cue alone. Slices 6 and 10 own budget and tuning content. Update the style guide to specify radio `aria-checked` for values and reserve segmented panel tabs for controls such as Flow, Rules and Test.

**Verify** Compare [73-preferences](evidence/studio-desktop-ux/shots/73-preferences.png), [11-reels](evidence/studio-desktop-ux/shots/11-reels.png), [11-paylines](evidence/studio-desktop-ux/shots/11-paylines.png), [11-features](evidence/studio-desktop-ux/shots/11-features.png), [11-theme](evidence/studio-desktop-ux/shots/11-theme.png) and [21-targets-row](evidence/studio-desktop-ux/shots/21-targets-row.png). Assert the announced and raised choice agree after keyboard selection, undo and rerender. Check disabled options, long labels and `preferences`.

### Slice 3: Inspector tabs that follow the task

- **Status:** in progress
- **Merge:** on green

Mockup: [Inspector sub-tabs · Draft 1](mockups/studio-desktop-ux/3.html)

**Outcome** X2. The active inspector sub-tab is recognizable across stages.

**Changes for members** Share one Inspector sub-tab control across Generate, Optimize, Analyze including Range and Sessions, Export including PAR sheet, and Win rules (desktop Decision 3). Arrows select and focus enabled tabs. Preserve pending input across tab switches and sheet rotation under Rule 6. Done returns focus to the opener. Slice 3a owns the Win rules dismissal guard and pending action placement shown in both mockups. Update the style guide to distinguish flat Inspector sub-tabs from raised shell utility tabs and segmented panel tabs.

**Verify** Exercise arrows, Home, End, focus return, sheet rotation and pending edits in `shell` and the affected stage specs. Compare [44-generate-insp-bucket](evidence/studio-desktop-ux/shots/44-generate-insp-bucket.png), [33-optimize-done](evidence/studio-desktop-ux/shots/33-optimize-done.png), [51-an-overview](evidence/studio-desktop-ux/shots/51-an-overview.png), [51-an-sessions](evidence/studio-desktop-ux/shots/51-an-sessions.png), [60-export](evidence/studio-desktop-ux/shots/60-export.png), [62-ex-par-sheet](evidence/studio-desktop-ux/shots/62-ex-par-sheet.png) and [11-win-rules](evidence/studio-desktop-ux/shots/11-win-rules.png).

### Slice 3a: Return to Inspector on stage change

- **Status:** in progress
- **Merge:** on green

Mockup: [Preview on stage change · Draft 1](mockups/studio-desktop-ux/3a.html)

**Outcome** J12 Preview ([13-preview-tab](evidence/studio-desktop-ux/shots/13-preview-tab.png), [20-targets](evidence/studio-desktop-ux/shots/20-targets.png)). Switching stages exposes the relevant inspector.

**Changes for members** On an actual stage change, return from Preview to Inspector (desktop Decision 4). Preserve same-stage choices, other available utility tabs and closed inspectors. Ordinary navigation focuses the destination heading and leaves the phone sheet closed. An explicit jump or tour panel request opens and focuses its tab. Apply the same rules on Back and Forward. The extra Math tab is a registry fixture only.

Keep pending input mounted under Rule 6. Even when the [shell](../../apps/studio/src/studio/shell.tsx) offers recovery, block Inspector dismissal until the designer applies or discards pending Win rules edits. Keep recovery for opening Inspector and enabling both resolution actions. Apply the dismissal guard to the desktop Inspector and the phone sheet, including the close handler and its pending state. Slice 3a owns moving the pending actions from the shell action slot to the row below the heading on desktop and inside the phone sheet. Update the style guide for that action placement and for the dismissal guard on both surfaces.

**Verify** In `shell`, `jump` and `tour`, switch Game Preview → Targets, navigate within Targets, follow explicit panel targets and return through browser history. Check tab, focus and sheet state. Edit Win rules Priority, visit Matches and Preview, rotate the sheet and confirm the typed value survives. Check Close, Done, Escape and backdrop dismissal while pending and after both Apply and Discard, including invalid input that can only be corrected or discarded. Verify Inspector can reopen and that the pending actions stay enabled when their input is valid.

### Slice 4: Identify saved-game runs reliably

- **Status:** in progress
- **Merge:** on green

Contract: [Saved-game history · Draft 1](evidence/studio-desktop-ux/history-contract.md)

**Outcome** J1, X8 ([45-generate-run-tab](evidence/studio-desktop-ux/shots/45-generate-run-tab.png), [72-saved-history](evidence/studio-desktop-ux/shots/72-saved-history.png)). Studio can tell which retained results belong to a saved game. This contract PR has no visual changes.

[History storage](../../crates/emotiona-api/src/jobs/history.sql) has `game_id`. Expose it as a lowercase UUID v4 or explicit null on every live and expired row in the [authenticated history response](../../crates/emotiona-api/src/jobs/history.rs). Keep the account-wide query scoped to the signed-in owner, ordered by creation time then ID, both descending. Preserve availability, digest suppression, quotas and retention. No migration, backfill, permission change or artifact rewrite.

Use one validated `runs` reader for initial load, refresh and the pre-selection reread in `studio/run-history.tsx`. Keep the stored link separate from `revisionGameId` and `revisionId` (desktop Decision 5). A linked draft needs no revision. Missing legacy links, null links and conflicts are distinct cases that all yield a null `associatedGameId`. Reject malformed data. Never infer a link from matching math, a source job or client state. Decode queued, running, paused, succeeded, cancelled and failed history states.

Keep the existing null-or-current-game filter and Account run label based on revision provenance. Preserve manual access and all account and artifact checks. A link alone cannot select, verify or unlock a result. The client association rule is deliberately narrower than the server’s existing revision fallback. The server’s behavior for continuation, PAR titles, visual kit and purge stays in effect. Slices 5, 8 and 11 own selection, history presentation and names respectively and must account for the two rules disagreeing.

**Verify** Run the [contract evidence checks](evidence/studio-desktop-ux/history-contract.md#evidence-required-before-acceptance). Cover two owners, identical drafts in different games, every association case, live and archived ties, expiry, malformed input and older responses in Cargo and client tests. Trace save → generate → authenticated history with `generation-service` and `saved-history`. Confirm exact links, unchanged manual behavior and no automatic selection. Cover a revision-only source whose continuation is linked, unchanged PAR titles and visual kit for revision-only runs, and purge of revision-only rows.

### Slice 5: Reopen on a usable result

- **Status:** proposed
- **Depends on:** Slice 4
- **Gates:** Owner chooses saved-game or account-wide selection scope, resolves automatic versus deliberate picks, and approves the recovery and mismatch mockup.

**Outcome** J1 ([45-generate-reopen](evidence/studio-desktop-ux/shots/45-generate-reopen.png), [45-generate-run-tab](evidence/studio-desktop-ux/shots/45-generate-run-tab.png), [46-generate-result-selected](evidence/studio-desktop-ux/shots/46-generate-result-selected.png)). Reopening a saved game with a matching retained result leads directly to analysis.

**Changes for members** Move Saved results to rows in Generate’s main column. Propose newest matching usable result on open, with explicit selection during or after loading taking precedence. Keep stale, failed, expired or unrelated results distinct, preserving eligible manual review and recovery. Show Analyze result first and search again second for a usable selection. Otherwise explain checking, no match or retry and retain Start search where eligible.

The [host](../../apps/studio/src/studio/host.tsx) keys [selection](../../apps/studio/src/runs/selection.tsx) by viewer. It restores an account pick once from up to 16 references. A carried pick can unlock sections in a different game. Propose keeping the account catalogue while scoping the active selection to the open draft. This changes the [manual selection rule](studio-redesign.md#stage-state) and requires 4’s server association.

- On opening B, clear A’s active pick before rendering B, even if math matches. Treat stored references only as candidates. Keep result views pending until B settles, then unlock from B’s verified selection or show the existing no-result state. Start a new unsaved draft without an inherited selection. First save of the same open draft preserves its explicit pick without assigning prior jobs to it.
- A deliberate verified choice in B wins over automatic recovery. Allow existing manual inspection of eligible account runs with provenance and mismatch warnings, retaining frozen-run download checks. Such a choice can open evidence sections for that session without proving B has a matching saved result. Clear it on switching drafts. Keep Compare’s other run independent.
- Give 23 and 24 the same settled selection. Only linked matching evidence counts toward a reopened game’s Generate tick. A direct link waits for B’s answer before rendering or redirecting.

For automatic recovery, verify owner, availability, input and result digests and frozen draft identity including applicable plan before selection. Never infer ownership from equal math. Bound verification work, fail closed on errors and ignore late replies after edits, game or account changes, navigation or a new choice. Keep live jobs intact and tours isolated.

**Verify** In `saved-history`, `live-generation` and `full-workflow`, reopen after clearing local references, switch identical games and accounts, test A → B with and without B results, race a manual choice, expire the newest run and change the plan. Check a direct locked link during recovery and a deliberate account-run inspection afterward. Prove correct Analyze/Export access, matching frozen evidence and no unintended search or export.

### Slice 6: Separate search completion from replay

- **Status:** proposed
- **Gates:** Owner approves the live, terminal, shortfall and replay mockup.

**Outcome** J2, X2 budget cards, X11 Generate. A designer can tell when searching ended and skip the remaining animation.

**Changes for members** In `generation/discovery`, distinguish the live cursor and budget from playback time. Fill the completion bar on verified success with the actual count and reason, including early completion. Only claim every bucket filled when evidence proves it. The [job](../../crates/emotiona-api/src/jobs/generation.rs) can stop at saturation with shortfalls. Preserve partial, failed, paused, cancelled, timed-out and development-only outcomes and next steps.

Show replay elapsed/total at the actual speed, label replaying vessels and place Skip beside playback. Use named line icons for transport and chimes, 12px labels for Speed and Keep rate, two-line budget cards with a raised selection and mint bottom edge such as “100k seeds · keep 10k” with exact values accessible, and separate Seeds, Grids, Patterns and Experiences rows.

**Verify** Compare [42-generate-running](evidence/studio-desktop-ux/shots/42-generate-running.png), [43-generate-done](evidence/studio-desktop-ux/shots/43-generate-done.png), [43-generate-done-scrolled](evidence/studio-desktop-ux/shots/43-generate-done-scrolled.png), [45-generate-run-tab](evidence/studio-desktop-ux/shots/45-generate-run-tab.png) and [44-generate-insp-bucket](evidence/studio-desktop-ux/shots/44-generate-insp-bucket.png). In `live-generation` exercise 6,653/10,000 as a fixture, full budget, saturated shortfall, reconnect, seek, speed, skip and reduced motion. Playback never changes job state or result eligibility.

### Slice 7: Choose and name a new game

- **Status:** proposed
- **Gates:** Owner approves the chooser mockup, what blank means and whether direct template starts also ask for a name.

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

- **Status:** proposed
- **Gates:** Owner approves a demonstrated starter-only fix and the clean and genuinely infeasible Paytable mockup.

**Outcome** J3 ([11-paytable](evidence/studio-desktop-ux/shots/11-paytable.png)). Unmodified starters open without spurious progression warnings. Real conflicts still explain how to fix them.

**Changes for members** Reproduce the two five-match conflicts in [Orchard Free Spins](../../apps/studio/src/model/orchard-free-spins.ts) through [peer constraints](../../apps/studio/src/model/paytable-model.ts). Bell at 3× ties Diamond above Star at 2×, which ties Lemon below Bell. Explicit bounds are absent. Check tier and tie defaults before proposing a starter metadata correction. Do not suppress validation or silently change awards, optimizer constraints, saved games or the tour fixture. Return to the owner if no behavior-preserving fix exists.

**Verify** Audit every template and Quick start, including overrides. Exercise a deliberately impossible row, Show, correction and Undo. Compare original and revised effective awards, math identity and known replay/generation fixtures in `showcase-starters`, `lines-journey` and `tour`.

### Slice 10: Optimize before and after a run

- **Status:** proposed
- **Gates:** Owner approves the empty, running and finished Optimize mockup and terminology.

**Outcome** J9, X2 tuning, X7, X8, X11 Optimize. Before a run the designer sees what may change, cost and Run. Afterward they can inspect a candidate and its verification.

**Changes for members** In `optimize/fit-view`, hide empty stats, charts, table, disabled playback and genome until a run starts. Keep scope, settings and warnings available. Put readiness in the heading, priority and verification conditions with their panels, and playback beside the Fitness scrubber. Keep Champion A and its verification legible with the hash in Details.

Apply the shared segmented treatment to strategy and priority, and the same selected edge to budget options. Use consistent eyebrows and plain names for Genetic/GA, Lattice/BFS, genes, population × generations, round counts, FS Wt, mutually exclusive count options, custom tuning and holdout requirements. Retain precise terms on hover and focus. Separate presentation from logic that currently compares labels such as `FS Wt`.

**Verify** Compare [30-optimize](evidence/studio-desktop-ux/shots/30-optimize.png), [32-optimize-running](evidence/studio-desktop-ux/shots/32-optimize-running.png), [33-optimize-done](evidence/studio-desktop-ux/shots/33-optimize-done.png), [34-optimize-candidate](evidence/studio-desktop-ux/shots/34-optimize-candidate.png). Run `optimize-preview` and `genetic-optimization` through both strategies, Until target, stop and verify, failed verification, Apply, Undo and Skip. Preserve Decisions 10–11 and ranking.

### Slice 11: Recognizable run names

- **Status:** proposed
- **Depends on:** Slice 4
- **Gates:** Owner approves run labels, metadata fallback and Details mockup.

**Outcome** X8 ([45-generate-run-tab](evidence/studio-desktop-ux/shots/45-generate-run-tab.png), [51-an-compare-runs](evidence/studio-desktop-ux/shots/51-an-compare-runs.png), [62-ex-par-sheet](evidence/studio-desktop-ux/shots/62-ex-par-sheet.png), [72-saved-history](evidence/studio-desktop-ux/shots/72-saved-history.png)). Designers can distinguish runs without memorizing hashes.

**Changes for members** Share a formatter in `runs` across Generate results, Analyze and Compare, Export, history, shell and selected-run references in Targets and Playtest. Use local creation time, proven budget and actual retained rounds where available. Use 4’s validated creation time and seed budget from the shared reader. Existing local references alone lack that metadata. Never infer a preset from seed count alone or substitute a cap for actual rounds. Use numeric budget, source or state and a short disambiguator when data is partial or labels collide. Put full identifiers and digests in Details, retaining provenance and copy access. Keep IDs as keys.

**Verify** Test collisions, time zones, custom budgets, expired rows and offline metadata. In `analysis`, `saved-history` and `full-workflow`, select the same run across views, compare two and verify selection and artifact identity survive relabelling. Use 4’s contract fixtures for older and malformed responses.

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
