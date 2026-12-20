# Studio desktop UX

**Status:** proposed

Proposed Dec 20, 2026 from the [desktop critique](evidence/studio-desktop-ux/desktop-ux-critique.md). No slice is authorized. No mockup, design choice or rejection has been approved for this work.

[Planning index](../plans.md) · [Choices and scope](#choices-and-scope) · [Delivery order](#delivery-order) · [Checks](#checks) · [Slices](#slices)

**Goal** A designer can tell what is clickable, what changed and what to do next, from choosing a starter through reopening a finished result. Keep useful figures close together, common edits in view and evidence within reach.

## Why

The critique followed Orchard Free Spins on `e71ebbd2`, saved, optimized with Quick, generated with Standard, analyzed and exported. It found an unexpected game behind New game, apparent failures on untouched starters and completed searches, and a hidden result on reopen. Uneven controls, repeated figures and stretched layouts compound those problems.

Each slice cites finding IDs and filenames from the [screenshots](evidence/studio-desktop-ux/shots/) without the `.png` suffix. These are observations at 1440×900, with extra 1280×720 and 1920×1080 captures for selected views. Preserve Readiness’s verdict and action, Analyze’s chart/table agreement, the paired payout bars, nested rail and Preferences selection treatment.

## Choices and scope

Every proposed change below is open for review. Prior decisions refer to the [Studio redesign](studio-redesign.md#decisions). Keep the [style guide](../studio-design/style-guide.md), [game editing model](../studio-design/game.md), [math and export rules](../studio-design/math.md) and [revision guarantees](../studio-design/revisions.md) unless the owner explicitly resolves a conflict. Amend affected guidance with the approved change.

- Prefer shared controls with adoption at the named sites. A global restyle would also change sign-in and the verifier. Screen-by-screen variants would perpetuate the current inconsistencies. Keep tokens and public classes in `styles.css`, shared Studio controls in `stage-kit`, data in the owning model or client and assembly in `studio`. Respect [module layers](../../apps/studio/module-layers.mjs), including CSS-only reuse below the shared controls.
- The proposal covers desktop Studio. Phone, keyboard-only use, live tour playback, Accounts, the offline verifier and the four showcase starters were outside the critique. Check affected paths for regressions. No general redesign of these surfaces, new gameplay, symbol creation, flow canvas redesign, payout changes, search algorithm changes or archive changes. Any required expansion returns for a separate decision.
- A gate means the owner reviews the named choice and, for visual work, an interactive mockup of that slice’s states and widths before building. Record confirmed choices with dates and resolve conflicts in a reviewed plan change. Commit each approved mockup at `docs/plans/mockups/studio-desktop-ux/<slice-id>.html`, link it from its slice and remove only satisfied gates. Record implementation authorization separately. The slice PR retires its mockup with its summary.

## Delivery order

| Work | Start and integration |
| --- | --- |
| Shared language | Start 1–3 together with the history contract in 4 once their respective gates clear. Integrate controls before polishing their consumers. |
| P1 journeys | Start 6–9 alongside the shared work. Start 5 after 4 supplies reliable saved-game identity. Join 5 and 6 in Generate and exercise reopening after a fresh search. |
| Stage work | Prefer 10 next, then 11–21 by surface. These and 22–25 can use existing fixtures independently. Join history labels, recovery, rail and links in one saved-game walkthrough. |
| Layout | Test 26 against current panels independently. Integrate after their content changes and repeat the width checks. |

Only `Depends on` expresses a required prior merge. Each slice owns the named behavior, its tests and affected tour targets. Coordinate shared edits to `studio/production.ts`, `studio/host.tsx`, styles and tour fixtures in integration. Use [PR #545](https://github.com/octadecimal/emotiona/pull/545)’s final feasibility, shortfall, Optimize and tour behavior when reconciling 1, 5, 6, 10, 17 and 24a. Recheck the affected states against its actual disposition before approving those mockups. Keep its fixes and avoid duplicating them.

## Checks

Each **Verify** adds to these checks. Browser names below abbreviate [Studio specs](../../apps/studio/e2e/) as `studio-<name>.spec.ts` unless written in full.

- Reproduce behavior in focused tests before changing it. Run `corepack pnpm check` and affected `corepack pnpm exec nx run studio:e2e -- <spec>` journeys, including `tour` for moved targets. Check undo, redo, save and reopen for edits. Keep draft, pending, permission, error, tour sandbox and reduced-motion behavior intact.
- Compare approved frames at matching widths and states. Check 1280×720, 1440×900 and 1920×1080 for clipping and alignment, both rail widths, and 390px for regressions. Check focus, keyboard operation, labels, contrast and non-colour cues. Use Rules 1–7, shared controls, spacing and type roles. Document new patterns in the guide.
- Follow [repository verification and preview instructions](../../AGENTS.md#verification). Include paired captures and account for every difference before PR review. Keep isolated local and tailnet previews available through CI. Require current-head checks, owner testing and explicit merge approval, including any visible deviation.

## Slices

Jump to a journey or surface.

| Area | Proposals |
| --- | --- |
| Shared controls | [Actions and status](#slice-1-recognizable-actions-and-honest-status) · [Choices](#slice-2-one-treatment-for-single-choices) · [Inspector](#slice-3-inspector-tabs-that-follow-the-task) |
| Start or return | [New game](#slice-7-choose-and-name-a-new-game) · [Home](#slice-12-home-for-new-and-returning-designers) · [History](#slice-8-saved-history-outside-the-menu) · [Run names](#slice-11-recognizable-run-names) |
| Game | [Starters](#slice-9-clean-starter-paytables) · [Overview and Symbols](#slice-13-game-overview-summaries-and-symbols) · [Reels and Paytable](#slice-14-reels-and-paytable-inspectors) · [Paylines and Win rules](#slice-15-paylines-and-win-rules) · [Features](#slice-16-features-and-wager-controls) · [Theme](#slice-19-theme-controls-and-preview) · [Mode](#slice-20-labelled-game-mode) |
| Targets to Generate | [Feasibility](#slice-17-feasibility-beside-continue) · [Mix](#slice-18-read-and-lock-the-payout-mix) · [Optimize](#slice-10-optimize-before-and-after-a-run) · [Search](#slice-6-separate-search-completion-from-replay) · [Run identity](#slice-4-identify-saved-game-runs-reliably) · [Reopen](#slice-5-reopen-on-a-usable-result) |
| Results | [Analyze](#slice-21-analyze-evidence-and-next-steps) · [Export](#slice-22-export-details-and-first-visible-replay) · [Playtest](#slice-25-playtest-space-shortcut) |
| Shell | [Stage marks](#slice-23-stage-marks-backed-by-evidence) · [Links](#slice-24-section-links-and-browser-history) · [Tours](#slice-24a-tour-entry-without-a-second-rail) · [Wide layouts](#slice-26-use-wide-desktops-without-stretching-rows) |

### Slice 1: Recognizable actions and honest status

- **Status:** proposed
- **Gates:** Owner approves the action and status mockup, including quiet-button exceptions.

**Outcome** X1 and X3. Distinguish actions from captions and reserve mint for progress, position, positive chips and the single forward action.

**Changes for members** Promote standalone quiet actions to secondary. Keep quiet actions with an icon in toolbars or beside a secondary, respecting running Stop and tour exceptions. Cover Features enable controls, Next Cherry, Run again, Budget, Open Run console, Open Parameter sweep, Inspect package, New seed, Quick start, Open and Refresh run history. Home row activation replaces Open in 12. Use existing shell slots and limits, including unfilled running actions.

Make Test round compact and secondary, feasibility checks neutral with evidence and status icons, Verified Run a good chip only when true, and BEST HIT and MAX TARGET neutral absent an alert. Own these call sites and button guidance, leaving the feasibility trigger to 17.

**Verify** Check default, hover, focused, disabled, pending and running states against `11-features`, `12-features-scrolled`, `11-reels`, `33-optimize-done`, `40-generate`, `44-generate-insp-weights`, `51-an-compare-runs`, `60-export`, `70-playtest-spun`, `01-home-full`, `74-home-actions`, `72-saved-history`, `21-targets-feasible`, `62-ex-par-sheet` and `43-generate-done-scrolled`. Exercise `shell` and `full-workflow`, including a coverage warning.

### Slice 2: One treatment for single choices

- **Status:** proposed
- **Gates:** Owner approves the segmented control and multiline option mockup.

**Outcome** X2. A selected choice is obvious even without reading its neighbours.

**Changes for members** Match Preferences and linked reel movement with one Segmented control using the existing well, raised selection and mint bottom edge. Adopt it for Paylines views, Features minimum Stars, timing and Flow/Rules/Test, Theme frame, badge and fit, Optimize strategy, budget and priority, and Targets Chance/RTP share. Give explanatory option cards, including Generate budgets, the same selected cue. Preserve the distinct semantics of a value selection and a panel switch.

**Verify** Compare `73-preferences`, `11-reels`, `11-paylines`, `11-features`, `11-theme`, `30-optimize`, `45-generate-run-tab` and `21-targets-row`. Assert the announced and raised choice agree after keyboard selection, undo and rerender. Check disabled options, long labels and `preferences`.

### Slice 3: Inspector tabs that follow the task

- **Status:** proposed
- **Gates:** Owner approves the sub-tab mockup and Preview reset policy.

**Outcome** X2, J12 Preview. Switching stages exposes the relevant inspector.

**Changes for members** Share one inspector sub-tab control across Generate, Optimize, Analyze including Range and Sessions, Export including PAR sheet, and Win rules. Keep these distinct from shell utility tabs. In the shell, return from Preview to Inspector on an actual stage change unless an explicit navigation or tour target requests a tab. Preserve same-stage choices, other utility tabs and mounted pending inputs under Rule 6.

**Verify** Switch Game Preview → Targets, then navigate within Targets. Exercise arrows, Home, End, focus return, sheet rotation and pending edits in `shell` and `jump`. Compare `13-preview-tab`, `20-targets`, `44-generate-insp-bucket`, `33-optimize-done`, `51-an-overview`, `51-an-sessions`, `60-export`, `62-ex-par-sheet` and `11-win-rules`.

### Slice 4: Identify saved-game runs reliably

- **Status:** proposed
- **Gates:** Owner approves the additive owner-only history contract.

**Outcome** J1, X8 (`45-generate-run-tab`, `72-saved-history`). Studio can tell which retained results belong to a saved game. This contract PR has no visual changes.

[History storage](../../crates/emotiona-api/src/jobs/history.sql) has `game_id`. The [history response](../../crates/emotiona-api/src/jobs/history.rs) omits it, and revision provenance alone misses draft runs. Expose nullable `gameId` for live and expired history. Own the validated shared history reader in `runs` and migrate `studio/run-history.tsx` to it. Include existing creation time, budget, availability and digests. Treat absent or conflicting associations conservatively. Keep account-only results manually accessible. No migration or change to artifact bytes, selection or permissions.

**Verify** Cargo and client contract tests cover two owners, identical drafts in different games, named revisions, linked draft runs, unlinked and expired rows, malformed input, old responses and deterministic creation-time/ID ordering. Trace save → generate → authenticated history with `generation-service` and `saved-history`.

### Slice 5: Reopen on a usable result

- **Status:** proposed
- **Depends on:** Slice 4
- **Gates:** Owner approves the recovery mockup, automatic selection precedence and treatment of older or mismatched runs.

**Outcome** J1 (`45-generate-reopen`, `45-generate-run-tab`, `46-generate-result-selected`). Reopening a saved game with a matching retained result leads directly to analysis.

**Changes for members** Move Saved results to rows in Generate’s main column. Propose newest matching usable result on open, with explicit selection during or after loading taking precedence. Keep stale, failed, expired or unrelated results distinct, preserving eligible manual review and recovery. Show Analyze result first and search again second for a usable selection. Otherwise explain checking, no match or retry and retain Start search where eligible.

[Selection](../../apps/studio/src/runs/selection.tsx) restores an account pick among 16 local references. Remembering a run does not select it. Automatic recovery changes the [manual selection rule](studio-redesign.md#stage-state) and needs 4’s server association even when local storage is empty. Verify owner, availability, input and result digests and frozen draft identity including applicable plan before selection. Never infer ownership from equal math. Bound verification work, fail closed on errors and ignore late replies after edits, game or account changes, navigation or a new choice. Keep locks unsettled during recovery, live jobs intact and tours isolated.

**Verify** In `saved-history`, `live-generation` and `full-workflow`, reopen after clearing local references, switch identical games and accounts, race a manual choice, expire the newest run and change the plan. Prove correct Analyze/Export access, matching frozen evidence and no unintended search or export.

### Slice 6: Separate search completion from replay

- **Status:** proposed
- **Gates:** Owner approves the live, terminal, shortfall and replay mockup.

**Outcome** J2, X11 Generate. A designer can tell when searching ended and skip the remaining animation.

**Changes for members** In `generation/discovery`, distinguish the live cursor and budget from playback time. Fill the completion bar on verified success with the actual count and reason, including early completion. Only claim every bucket filled when evidence proves it. The [job](../../crates/emotiona-api/src/jobs/generation.rs) can stop at saturation with shortfalls. Preserve partial, failed, paused, cancelled, timed-out and development-only outcomes and next steps.

Show replay elapsed/total at the actual speed, label replaying vessels and place Skip beside playback. Use named line icons for transport and chimes, 12px labels for Speed and Keep rate, two-line budget cards such as “100k seeds · keep 10k” with exact values accessible, and separate Seeds, Grids, Patterns and Experiences rows.

**Verify** Compare `42-generate-running`, `43-generate-done`, `43-generate-done-scrolled`, `45-generate-run-tab` and `44-generate-insp-bucket`. In `live-generation` exercise 6,653/10,000 as a fixture, full budget, saturated shortfall, reconnect, seek, speed, skip and reduced motion. Playback never changes job state or result eligibility.

### Slice 7: Choose and name a new game

- **Status:** proposed
- **Gates:** Owner approves the chooser mockup, what blank means and whether direct template starts also ask for a name.

**Outcome** J4 (`01-home-full`, `02-new-game`). New game makes the initial choice explicit.

**Changes for members** Replace the first-template shortcut in `studio/host.tsx` with a chooser sourced from the registered templates and a name field. Propose a clearly described minimal playable starting point using existing defaults. A literally empty definition conflicts with the [playable start](../studio-design/README.md#product-direction) and needs separate scope if required. Prefer retaining one-click template and Quick start paths. Carry the chosen name into the draft and first save without creating a record on cancel.

**Verify** In `welcome`, `showcase-starters` and `saved-history`, try each source, invalid names, cancellation, repeated submit and save/reopen. Verify correct landing, name and unchanged existing drafts.

### Slice 8: Saved history outside the menu

- **Status:** proposed
- **Gates:** Owner chooses dialog or inspector and approves the history and storage mockup.

**Outcome** J6, X8 storage (`13-game-menu`, `72-saved-history`, `75-library`). The menu stays short and history is usable on a short desktop.

**Changes for members** Prefer a focused dialog with scrollable Draft steps, Named revisions and Runs row lists. Separate Personal library and game management from history, preserve sharing and remove the gap below Delete permanently. Explain name and save prerequisites beside Name revision. Put measured, reserved, per-account and installation figures in Storage details with human units and exact values available. Keep retention, expiry, refresh, bookmark and verification visible where relevant.

**Verify** Exercise `saved-history`, `library` and `saved-game-lifecycle.spec.ts` at 720px height with empty and long lists, save conflict, revision comparison/fork/share, account-only results, retry, deletion confirmation, Escape and focus return. No action bypasses ownership checks.

### Slice 9: Clean starter paytables

- **Status:** proposed
- **Gates:** Owner approves a demonstrated starter-only fix and the clean and genuinely infeasible Paytable mockup.

**Outcome** J3 (`11-paytable`). Unmodified starters open without spurious progression warnings. Real conflicts still explain how to fix them.

**Changes for members** Reproduce the two five-match conflicts in [Orchard Free Spins](../../apps/studio/src/model/orchard-free-spins.ts) through [peer constraints](../../apps/studio/src/model/paytable-model.ts). Bell at 3× ties Diamond above Star at 2×, which ties Lemon below Bell. Explicit bounds are absent. Check tier and tie defaults before proposing a starter metadata correction. Do not suppress validation or silently change awards, optimizer constraints, saved games or the tour fixture. Return to the owner if no behavior-preserving fix exists.

**Verify** Audit every template and Quick start, including overrides. Exercise a deliberately impossible row, Show, correction and Undo. Compare original and revised effective awards, math identity and known replay/generation fixtures in `showcase-starters`, `lines-journey` and `tour`.

### Slice 10: Optimize before and after a run

- **Status:** proposed
- **Gates:** Owner approves the empty, running and finished Optimize mockup and terminology.

**Outcome** J9, X7, X8, X11 Optimize. Before a run the designer sees what may change, cost and Run. Afterward they can inspect a candidate and its verification.

**Changes for members** In `optimize/fit-view`, hide empty stats, charts, table, disabled playback and genome until a run starts. Keep scope, settings and warnings available. Put readiness in the heading, priority and verification conditions with their panels, and playback beside the Fitness scrubber. Keep Champion A and its verification legible with the hash in Details.

Use consistent eyebrows and plain names for Genetic/GA, Lattice/BFS, genes, population × generations, round counts, FS Wt, mutually exclusive count options, custom tuning and holdout requirements. Retain precise terms on hover and focus. Separate presentation from logic that currently compares labels such as `FS Wt`.

**Verify** Compare `30-optimize`, `32-optimize-running`, `33-optimize-done`, `34-optimize-candidate`. Run `optimize-preview` and `genetic-optimization` through both strategies, Until target, stop and verify, failed verification, Apply, Undo and Skip. Preserve Decisions 10–11 and ranking.

### Slice 11: Recognizable run names

- **Status:** proposed
- **Gates:** Owner approves run labels, metadata fallback and Details mockup.

**Outcome** X8 (`45-generate-run-tab`, `51-an-compare-runs`, `62-ex-par-sheet`, `72-saved-history`). Designers can distinguish runs without memorizing hashes.

**Changes for members** Share a formatter in `runs` across Generate results, Analyze and Compare, Export, history, shell and selected-run references in Targets and Playtest. Use local creation time, proven budget and actual retained rounds where available. History already carries time and seed budget. Never infer a preset from seed count alone or substitute a cap for actual rounds. Use numeric budget, source or state and a short disambiguator when data is partial or labels collide. Put full identifiers and digests in Details, retaining provenance and copy access. Keep IDs as keys.

**Verify** Test collisions, time zones, custom budgets, expired rows and offline metadata. In `analysis`, `saved-history` and `full-workflow`, select the same run across views, compare two and verify selection and artifact identity survive relabelling. Use history fixtures independently of 4.

### Slice 12: Home for new and returning designers

- **Status:** proposed
- **Gates:** Owner approves the empty and populated Home mockup and the exception to saved-games-first ordering.

**Outcome** J5, X1 Home (`01-home-full`, `74-home-saved`, `74-home-actions`, `75-library`). Templates lead when the library is empty. Returning designers have room to find and manage games.

**Changes for members** Amend redesign Decision 3 only for confirmed empty libraries. Keep the still tour card out of the table’s way and retain columns and draft/generated states under Decisions 23 and 26. Show small static grid previews, clear hover/focus and passive kind labels. Move offline verification to the footer, explain the Development build label, and style Personal library as a disclosure.

In `studio/saved-history/saved-chooser.tsx`, preserve the existing stretched name button over the editable row, add clear row hover and focus and keep Actions independently clickable. Remove redundant Open text while keeping its accessible name. Use menu items and danger styling for permanent deletion.

**Verify** In `welcome`, `release-history.spec.ts` and `saved-game-lifecycle.spec.ts`, distinguish empty, loading, failure, filtered, archived and populated states. Check long names, pagination, unavailable saves and keyboard row actions. Actions never open the game. Keep tour, library, verifier and changelog reachable.

### Slice 13: Game overview, summaries and symbols

- **Status:** proposed
- **Gates:** Owner chooses summary or removal for Overview and approves the summary, figure placement and symbol guidance mockup.

**Outcome** J10, J11, X4, X11 Custom artwork and Symbols polish. A designer can find issues, the next action and what can change about a symbol.

**Changes for members** Prefer keeping the Overview landing and themed preview from redesign slice 10. Replace the duplicate section list with key figures, actionable issues and a pointer to the existing next step. Removing Overview instead requires revising landing, tours and links. Use one compact unselected Game summary in Overview and Symbols. Keep the rail footer as persistent RTP/hit reference. Drop the rail’s Targets percentage, repeated subtitles and inspector cards. Keep distinct planned, actual and editable figures in context, including the Targets metrics from redesign slice 11 and a fallback when the rail is collapsed.

In `editor/symbols-library.tsx`, label reel shares with a legend and hover/focus values. Explain that general Add is unavailable. Point to existing Enable, Disable and confirmed Delete in Symbol settings, with restrictions. Keep the table read-only and use sentence case for Custom artwork.

**Verify** Compare `10-overview`, `11-symbols`, `12-symbols-selected`, `20-targets` and `71-collapsed`. In `symbols-preview` and `shell`, check independent weights, unequal strips, disabled symbols, blocked deletion, cancel and usage links. Confirm target edits update displayed figures.

### Slice 14: Reels and Paytable inspectors

- **Status:** proposed
- **Gates:** Owner approves the common and expanded inspector mockup.

**Outcome** X6 Paytable, X7 Game footers, Reels and Paytable polish (`11-reels`, `11-paytable`, `12-features-scrolled`). Common edits fit at 1440×900.

**Changes for members** Separate Strip length from Rebuild and add a heading between reel and selected symbol. Drop the repeated Composition column, preserving meaningful missing-symbol exceptions. Remove the shared duplicate footer under Reels, Paytable and Features. Use one label alignment for Paytable fields, group optimizer control and “Cell increment (×)” under Advanced, initially closed, and explain why Apply to row needs a viable preview. Expose pending changes and errors even when collapsed.

**Verify** In `reels-preview` and `lines-journey`, check rebuild, mixed lengths, next occurrence, inherited cells, locked or unchanged suggestions, invalid increment, preview, apply and cancel. Keep bounds and locks visible and common controls reachable without inspector scrolling at the reference height.

### Slice 15: Paylines and Win rules

- **Status:** proposed
- **Gates:** Owner approves the inspector mockup and inline Status toggle as an exception to inspector-only editing.

**Outcome** X6 Win rules, X11 Paylines and both screens’ polish (`11-paylines`, `11-win-rules`). Line state and test-grid results are easy to change and compare.

**Changes for members** Use the shared Generate a set eyebrow, separate Duplicate/Mirror/Remove from Line coverage, style Remove as destructive and use Rule 6 row selection. Propose a separately focusable Status switch wired to the existing edit, avoiding nested buttons. Redesign slice 10 keeps edits in the inspector, so retain that path.

Separate Rule settings/Matches from the rule header. Align On the test grid, Active lines and Awards with surrounding fields on the spacing scale. Keep the checkbox beside its label. Default the existing secondary settings disclosure to closed as Advanced for match type and priority, revealing errors and pending state.

**Verify** In `paths-preview`, toggle without selecting or double-editing, paint the same test grid, check award changes and undo. Exercise inherited and no-line games, keyboard removal and Decision 42’s immediate versus Apply/Discard behavior. Common fields fit at 1440×900.

### Slice 16: Features and wager controls

- **Status:** proposed
- **Gates:** Owner approves the Features controls and disclosure mockup within Decision 18’s canvas boundary.

**Outcome** X8, X11 Features and Features polish (`11-features`, `12-features-scrolled`, `12-features-scrolled2`). Enabling a feature is discoverable without emphasizing its removal.

**Changes for members** Use labelled white-track switches for Ante Bet and Buy Bonus instead of checkbox-plus-Off combinations. Separate Disable Free Spins from the positive Hold & Spin action and use clear destructive styling without a primary fill. Use sentence case for Wager modes and Grid effects. Explain Scoped state in plain language and gather technical identifiers including the math hash under Details inside the relevant panel. Keep the flow canvas and rules intact.

**Verify** In `features-preview`, `wager-modes` and `grid-effects`, exercise enable, disable, incompatible combinations, inherited settings, test round and undo. Confirm labels, switches and saved definitions agree.

### Slice 17: Feasibility beside Continue

- **Status:** proposed
- **Gates:** Owner chooses automatic checks or prominent manual checking and approves the feasibility mockup, request limits and error handling.

**Outcome** J8 feasibility, X3 status integration (`20-targets`, `21-targets-feasible`, `21-targets-tools`). Designers see what the current plan supports before leaving Targets.

**Changes for members** Prefer one debounced check per settled valid input while Payout mix is visible. In `targets/feasibility-check.tsx` invalidate old evidence immediately, coalesce bursts, abort superseded requests and reject late responses. Avoid polling, background Activity work and duplicate manual requests. Keep retry and Tools access. Publish current state through the stage heading next to Continue without adding an action or changing existing eligibility.

Distinguish unchecked, checking, passed, estimated support, coverage warnings, blocking errors and unavailable checks. Preserve the separate Round check and export gates. A feasible payout plan cannot promise discovery or verification.

**Verify** In `targets-preview` and `round-targets`, count calls through a drag, invalid edit, Undo, mode change and hidden stage. Race responses and test timeout, throttling, retry, blockers and coverage-only warnings. The chip and detail must agree.

### Slice 18: Read and lock the payout mix

- **Status:** proposed
- **Gates:** Owner approves the payout and contribution mockup including zero and positive shares.

**Outcome** J8 remaining items and Feature contributions polish (`20-targets`, `21-targets-row`, `22-feature-contrib`). The designer can distinguish target values, editing controls and navigation.

**Changes for members** Label preset percentages as hit rate even in compact layouts. Name the lock column and make Lock chance a switch. Present Whole round as scope text separate from View feature contributions. It is currently the sole view under Decision 68. Preserve the paired bars and aligned totals.

The grey Share of RTP bar shows a 0% feature target. [Contribution rows](../../apps/studio/src/targets/feature-contributions.tsx) already use the same colours as the bar. Explain zero or unset shares and distinguish an unapplied preview. Keep grey base and indigo combined features in proportion to committed values under Decisions 48 and 51.

**Verify** In `targets-preview` and `targets-volatility-synthesis`, test zero, positive, combined, orphaned and cleared targets, preset changes, locking and rebalance. Applying the illustrated 25 points at 96 total shows 71 base and 25 feature. Undo restores grey.

### Slice 19: Theme controls and preview

- **Status:** proposed
- **Gates:** Owner approves the Theme mockup and a scoped swatch-size exception to Rule 4.

**Outcome** Theme polish (`11-theme`). Dark colour samples look distinct from checkboxes.

**Changes for members** Give editable Theme samples a lighter outline and try 14px instead of the standard 10px desktop data swatch. Fill the available preview strip without distortion and group each option with its label. Match Preferences for selection and the game palette confined to previews.

**Verify** In `visual-kit`, inspect near-black and light samples, every fit option, reset, upload and undo at narrow and wide desktop sizes. Check preview aspect ratios and unchanged bucket colours.

### Slice 20: Labelled Game mode

- **Status:** proposed
- **Gates:** Owner approves the single, short and long mode-list mockup and narrow-header fallback.

**Outcome** X9 (`02-new-game`, `11-symbols`, `11-reels`). The header makes clear which mode is being edited.

**Changes for members** Hide the single disabled desktop choice. Label the multi-mode control Mode, use segments for two or three short options and retain a labelled select for longer lists or insufficient space. Preserve the phone picker under Decision 46, inherited/overridden cues and pending-edit guards.

**Verify** In `shell`, `reels-preview` and `features-preview`, switch modes across sections, remove an enabled mode and test a blocked switch. Use long-label fixtures alongside Reels movement and Continue at 1280px. Never clip the primary action.

### Slice 21: Analyze evidence and next steps

- **Status:** proposed
- **Gates:** Owner approves conditional Natural display, disabled Compare treatment and the Analyze mockup.

**Outcome** J12 Natural, Seed and Compare, X7 and X11 Analyze and inspector polish. Evidence remains aligned and unavailable actions explain what is missing.

**Changes for members** In `analysis`, propose hiding a wholly unavailable Natural series across affected charts, legends, columns, inspector and announcements together. Rule 4a and redesign slice 15 show unavailable values explicitly. Retain a visible method/reason, including enumeration limits versus unsupported rounds. Keep real zeros, partial figures and legitimate sampling results. Preserve breakdown footnotes in panel footers, replace dotted underlines with accessible info affordances retaining exact fractions and IDs, and reserve the replay column even for Heaviest rounds without a play action.

Cap Sessions and Convergence Seed at 160px while allowing full editing and copying. Disabled Compare follows the guide’s muted primary style. Explain the missing second eligible result beside setup and point to Generate. Keep Decision 28’s action transition unless the owner changes it.

**Verify** Compare `51-an-overview`, `51-an-distribution`, `51-an-symbols-lines`, `51-an-features`, `51-an-sessions`, `51-an-convergence` and `51-an-compare-runs`. In `analysis` test exact, unavailable and mixed evidence, replay alignment, long seeds and zero, one or two usable runs through Compare and Review for export.

### Slice 22: Export details and first visible replay

- **Status:** proposed
- **Gates:** Owner approves the Export mockup, initial event selection and placement of Copy Markdown.

**Outcome** J12 replay and PAR sheet, X7 Export (`60-export`, `62-ex-package`, `62-ex-par-sheet`, `62-ex-round-replay`). The first visible frame contains evidence and downloads are grouped.

**Changes for members** Move run-match and PAR verification, method and ledger notes into relevant panel headers or footers. Keep mismatches conspicuous. In the PAR inspector group Markdown, CSV and HTML under Download and distinguish Copy Markdown. Preserve appendices, package settings, Print / Save PDF and draft Go to Generate under Decision 52.

For a newly opened round select its first recorded grid or cell reveal, falling back to the first event with an explanation if none exists. Preserve explicit event choices, reset to event one, earlier steps, seed filters and synchronized scrubbing. Never synthesize a grid.

**Verify** In `par-sheet`, `feature-export` and `full-workflow`, test draft, retained, stale and development-only states, downloads, copy and print. Step backward and forward across a reveal and switch rounds. Reopen generated packages and apply the [download checks](../studio-design/math.md#required-checks-before-download).

### Slice 23: Stage marks backed by evidence

- **Status:** proposed
- **Gates:** Owner approves the completion and skipped-state table for new and reopened games and the rail mockup.

**Outcome** X10 (`70-playtest`, `80-1920-targets`). Visits alone cannot claim work is complete.

**Changes for members** [Stage state](../../apps/studio/src/studio/shell/stage-state.ts) uses the furthest visit and an optional issue count for Game and Targets, and active Apply history for Optimize. A missing issue count currently reads as zero. Propose amending the [redesign rule](studio-redesign.md#stage-state) using positive evidence.

| Stage | Proposed evidence outside the current stage |
| --- | --- |
| Game and Targets | Tick each independently for a valid playable definition or balanced usable plan respectively. Confirm whether valid untouched defaults count. Invalidate on relevant blockers. |
| Optimize | Tick only with evidence of Apply. Show optional before passing it and a labelled dash afterward without Apply. A reopened game lacking history has unknown provenance. Never assert that optimization was applied or deliberately skipped without evidence. |
| Generate | Retain the selected frozen draft match requirement. |
| Analyze and Export | Preserve result-based section locks, open exceptions and delayed resolution. No inferred completion or durable verification. |

Keep the current number, collapsed cues, phone equivalents and visit tracking needed to retain mounted stages. Do not persist new milestones without a separate decision.

**Verify** In `shell` and `full-workflow`, test valid defaults, broken edits, Skip, unapplied completion, Apply, Undo/Redo, stale results and reload with and without selection. Use injected selections independently of 5, then verify automatic reopen.

### Slice 24: Section links and browser history

- **Status:** proposed
- **Gates:** Owner approves the navigation mockup, browser history behavior and explicit Export link precedence.

**Outcome** X12 (`13-jump`, `11-symbols`). Back returns to a section and saved game links restore the intended view.

**Changes for members** Extend [host routing](../../apps/studio/src/studio/host.tsx) with a validated section query keyed to registry IDs alongside `studio-preview` and `studio-draft`. Preserve draft identity in history state and unrelated query values. Push explicit stage/section choices, replace corrections, ignore duplicates and handle popstate without loops. Keep normal Export entry on Readiness. Propose honoring explicit section links after restoration and eligibility checks. Fall back safely on unknown, unauthorized or locked destinations with the existing lock notice. Preserve dirty/pending guards and tour isolation. URLs cannot reconstruct unsaved work.

**Verify** In `shell` and `jump`, cover rail, palette, in-editor links, saved reload, old URLs, Back/Forward, locked links during delayed selection, blocked edits and tour exit. Verify both the address and active content after each transition.

### Slice 24a: Tour entry without a second rail

- **Status:** proposed
- **Gates:** Owner chooses Tour or contextual Help and approves the launcher mockup.

**Outcome** J7 (`13-help`). Tour entry is distinct from workflow navigation.

**Changes for members** [Help](../../apps/studio/src/studio/workflow-help.tsx) lists actual tour launchers. Prefer a labelled Tour entry, live and current-section starts and an expandable tour chooser, keeping all launch IDs available without duplicating the rail at first glance. This would revise Decision 22. Alternatively keep Help and show contextual guidance. Keep Continue unobscured and launchers secondary.

**Verify** In `shell` and `tour`, cover live and specific launches, pending edits, dismissal, focus return and tour exit. Check every tour remains reachable without polluting history.

### Slice 25: Playtest Space shortcut

- **Status:** proposed
- **Gates:** Owner resolves Space on focused controls and approves the shortcut hint mockup.

**Outcome** J12 Space (`70-playtest`, `70-playtest-spun`). Keyboard users can predict when Space spins.

**Changes for members** [Playtest](../../apps/studio/src/playtest/playtest-view.tsx) deliberately yields to focused buttons. Prefer retaining native activation and clarifying the cabinet hint and focus target. The critique’s broader interception could disable rail activation. Preserve Rules 5a and 7, Decision 66, text editing, composition, menus, dialogs, tours, repeat protection and disabled-spin guards.

**Verify** Extend `cabinet.test.tsx` and `playtest`. With cabinet focus Space starts one spin or skips active playback. On a rail button it activates the button only under the proposed policy. Check inputs, sliders, overlays, repeated keys and return from navigation.

### Slice 26: Use wide desktops without stretching rows

- **Status:** proposed
- **Gates:** Owner approves the full-width and centered mockup, panel caps and responsive transitions.

**Outcome** X5 (`80-1920-targets`, `80-1280-targets`, `11-symbols`, `11-paytable`, `51-an-overview`). Labels and values stay near each other as the workspace grows.

**Changes for members** Try a roughly 1100px reading width for wide tables and forms in Targets, Symbols, Paytable and Analyze. Starting around 1600px viewport width, use available workspace width after rail, inspector and gutters to place presets and feasibility beside the mix, or share bar and notes beside Symbols. Stack when either panel would crowd its content. Preserve [layout preferences](studio-preferences.md), wide matrices’ local scrolling and chart/table alignment. Avoid a global cap on the shell.

**Verify** Check the transition on either side of 1600px as well as the common widths, both rail states and both preferences. Run `preferences`, `targets-preview`, `symbols-preview` and `analysis` with long labels, expanded checks and high precision. Confirm logical reading order, no page overflow or inaccessible actions and no duplicated controls.
