# Studio redesign

**Status:** active

Proposed on Dec 19, 2026, from the approved design study `studio-redesign@4`. The owner authorized every slice the same day, to merge on green.

[Planning index](../plans.md) · [Studio design](../studio-design/README.md) · [Retire Studio 0.x](retire-studio-0x.md) · [Visual fidelity](studio-visual-fidelity.md) · [Guided tour](studio-tour.md)

**Goal** Every Studio screen, at 1280px and at 390px, answers the same three questions in the same place: where am I, what is selected, and what do I do next. Studio keeps its navy, mint, Inter and dark-only identity. Contributors get one token set and a committed style guide that later plans build from.

## Why

The study measured the running app at 1280×800 and 390×844 by reading computed styles. Its figures:

- **Chrome:** 201px sits above the first content on desktop (header 55, stage tabs 41, landscape band 84, then section tabs). The phone has 135px above and 64px below. The desktop header holds 13 controls in one row, and the phone header holds eight unlabeled icons.
- **Type:** Targets uses 14 text sizes and 8 weights, and no two pages share a scale. On phone Generate, 80 of 93 text elements are under 12px. Playtest has 90 of 101 under 12px at both widths, and desktop Optimize has 206 of 236.
- **Controls:** Desktop Generate shows 81 buttons, 66 of them under 40px tall. On phone Reels, 49 of 66 buttons are under 40px.
- **Colour:** Mint carries five meanings on one screen: main action, current stage, toggle on, eyebrow label and status. Analyze uses mint, amber and violet as data series, and Export shows every passed check in mint with no look for a warning or a failure.
- **Tokens:** Two token sets disagree on border, muted text, hover and warning: `--color-*` in `styles.css` and `--preview-*` in `shell.css`. A count on `e4696c9` confirms the study's figure of 712 distinct six-digit hex colours across 33,183 lines of Studio CSS.
- **Main action:** "Continue to Generate" sits at 1,360px of a 1,487px Targets page. A finished Optimize run shows two mint actions. Export › Readiness has no download button. On Home, saved games are a collapsed 44px disclosure under a 430px showcase.
- **Long pages:** A verified archive is 4,032px tall on the phone verifier, and phone Optimize is 1,782px.

The dark navy and mint identity, the flower mark, the symbol art, tabular numerals, the six-stage workflow, inspector editing, immediate edits with one undo, and Generate's filling vessels all stay.

## Decisions

The owner confirmed every decision on Dec 19, 2026. Decisions 1 to 16 approve the study's four revisions. Decisions 17, 18 and 20 to 26 were confirmed in the planning thread. Later ones were confirmed at the mockup review of the slice they name.

1. Desktop navigation moves to a 216px left rail that collapses to 56px, with stage state and nested sections. The phone gets a bottom stage bar and a scrolling section strip.
2. The landscape band leaves the stages. The art stays at the product's edges: sign-in, Home's tour card and the verifier.
3. Home leads with saved games, a still tour card and templates. The animated carousel is on sign-in only, with all five slides as animated scenes: reels spin to a win, the payout mix rebalances, a DNA helix turns over mutating genes, seeds drop into vessels, and checks draw their ticks. This is the final form after two amendments.
4. Mint is removed from the data palette. The bucket ramp is `#64748a`, `#5ebef2`, `#a18aff`, `#ed91ce`, `#ffbd7d`.
5. The phone gets a 12px type floor and 44px controls.
6. Analyze and Export lock until a generation result exists, with a tooltip that names the missing step. Refined by Decision 24.
7. Playtest joins the shell as a rail tool, not a seventh stage.
8. Analyze series stop being violet, amber and mint (Rule 4a).
9. "Verify and download" moves onto Export › Readiness. Package options move to the inspector.
10. A finished Optimize run has one filled action, "Apply Champion A". After applying, the slot becomes "Continue to Generate". "Skip to Generate" is secondary.
11. Optimize tuning moves to an inspector tab once a run exists.
12. Parameter sweep carries its own action, "Adopt 1.25×". It keeps today's behaviour: one undoable draft edit through `adoptSweepPoint`, with no fork.
13. Paytable drops the glyph legend and the "edited" star. Locks and bounds show in the cell and are edited in the inspector.
14. During a tour, the card's Next is the one filled button. The target is spotlit and the rest dims.
15. The offline verifier result becomes five sections: Checks, Pool, Round replay, Playtest and Files. Once a file is loaded it has no filled action. It uses the top bar, stage header, panels and inspector without the rail.
16. Status gains a neutral fourth value, a grey dash, for "skipped" or "not run".
17. A committed style guide lives at `docs/studio-design/style-guide.md` as Markdown. It holds the rules, type roles, colour roles, component sheet and states, and names tokens by their CSS names. Token values stay in CSS as the single source. It is the first slice. Every later slice links to it and updates it when it adds a pattern. There is no rendered HTML sheet.
18. The Game › Features flow canvas keeps its current layout on the new shell and tokens. It needs its own brainstorm and plan, and this plan adds no slice for it.
19. The design language is these rules, which slices cite by rule number:
    - **Rule 1:** Three surfaces (canvas, panel, well) and one border. A fourth tone, raised, is for hover, selection and menus. Radii are 12, 8 and 4.
    - **Rule 2:** Seven type roles in whole pixels (Display 28, Title 20, Heading 15, Body 13 on desktop and 14 on the phone, Label 12, Eyebrow 11 caps, Figure 22) and three weights (400, 550, 700). **Rule 2a:** The carousel is the one place Emotiona performs.
    - **Rule 3:** Mint means forward: one filled button per screen, marks for where you are, and live progress. It is never a label, a toggle fill or data. **Rule 3a:** Status is an icon that carries the colour, and the text stays neutral.
    - **Rule 4:** Data owns its colours, and no data series is mint. **Rule 4a:** Comparison series share the range's hue: natural faded, final solid, planned dashed.
    - **Rule 5:** One place for the next step: the right end of the stage header on desktop, the dock on the phone. **Rule 5a:** Playtest's only mint is Spin.
    - **Rule 6:** Lists are rows, and one item opens in the inspector: a 320px column on desktop, a bottom sheet on the phone.
    - **Rule 7:** The workflow is the navigation.
20. The Jump to palette and the shortcut set are part of this plan.
21. The Math, Issues and Jobs panels stay reachable as further inspector tabs beside Inspector and Preview.
22. Preferences and Help are restyled in the shell slice on the drawn menu and sheet patterns, with unchanged content and no mockup of their own. That slice's pull request shows before-and-after captures of both.
23. Home keeps the columns as drawn. Where the saved-games response already carries the data, the list derives the column. Where it does not, the Home slice may add a small read-only field to that response. Anything that needs a migration or new stored state goes to the owner before the pull request opens.
24. Analyze and Export show the lock mark while the game has no generation result, but they stay enterable. Only the sections that need a result are locked, so Analyze › Parameter sweep and the Export draft PAR sheet open as today. Decision 27 keeps both flows there. This refines Decision 6.
25. Generate's Bucket tab shows the latest kept seeds per bucket, with the base and feature split and "Replay seed", live during a search, as the mockup draws it.
26. Home's status column shows Draft and Generated only. The mockup's third status, Verified, is left out, because Studio keeps no lasting record of a verified export. Slice 23's pull request lists it as an approved deviation.
27. Parameter sweep stays in Analyze, and the draft PAR sheet stays in Export. With no generation result, Analyze opens on Parameter sweep and says why its other sections are locked. (Slice 17, Dec 19, 2026)
28. On Sessions, Convergence and Compare runs, the filled button is "Run sample" or "Compare" until there is something to read, and then "Review for export". Until then, "Review for export" is a secondary action. (Slice 17, Dec 19, 2026)
29. Convergence loses its checkpoint slider, because every checkpoint is a row. Sessions loses "Playtest interactively", because Playtest is always in the top bar. (Slice 17, Dec 19, 2026)
30. A sweep starts in one step. The points and the cost show as it is set up, so "Preview sweep" goes away. (Slice 17, Dec 19, 2026)
31. A finished sweep keeps the figures that Slice 16's mockup leaves out. Final RTP, volatility, feature entry and coverage go in a "More" menu on the chart, and "Reproduce" for the current value goes in the inspector's Sweep tab. (Slice 17, Dec 19, 2026)
32. The account pages keep the open game's name and save state, Jump to, Help and the account menu in the top bar. Undo, Redo and Playtest are left out, because they act on a game that is not on screen. (Slice 27, Dec 19, 2026)
33. On Accounts, selecting a row opens that account's actions and recent sessions in the inspector, or in a sheet on the phone. (Slice 27, Dec 19, 2026)
34. "Add member" is the filled button on Accounts. It opens the form in the inspector or a sheet, so the list comes first. (Slice 27, Dec 19, 2026)
35. Operations gets one overall status: amber for a full limit or a locked sign-in, red for a failed job. A search that runs out of seeds or retained outcomes shows amber in the lists and leaves the overall status alone. (Slice 27, Dec 19, 2026)
36. Long Operations lists start at five rows with "Show all". Everything stays on one page, in today's order. (Slice 27, Dec 19, 2026)
37. The phone's More sheet also has "Your account", and "Accounts" for a root account, above the account row. This adds to Slice 3's mockup. (Slice 27, Dec 19, 2026)
38. When a package fails its checks, the verifier's other four sections still open and say why they are empty. Slice 24 may keep them disabled until Slice 25 lands. (Slice 25, Dec 19, 2026)
39. In the verifier's Files section, a file's contents open in a wide panel under the list, with its size and digest in the inspector. The phone shows both in one sheet. (Slice 25, Dec 19, 2026)
40. When a package has no artwork, the verifier shows each symbol by its name, once. It does not borrow Studio's icons. (Slice 25, Dec 19, 2026)
41. Space starts a spin in the verifier's Playtest, as in Studio. It still skips to the result while a spin plays. (Slice 25, Dec 19, 2026)
42. A win rule has one editor, in the inspector. Direction, minimum matches and awards apply at once. The other settings wait for "Apply win rules", which is the filled button while they wait, with Discard beside it. (Slice 10, Dec 19, 2026)
43. In a game without paylines, Paylines stays and says how the game pays. Add line and Load preset stay. (Slice 10, Dec 19, 2026)
44. Four duplicates go: Overview's Playtest button, the second link to Win rules on Paylines, "Between rules" on Win rules (the same setting as "Across rules"), and the inspector's colour list on Theme. (Slice 10, Dec 19, 2026)
45. Deleting unused artwork asks first, with the standard confirm. (Slice 10, Dec 19, 2026)
46. Slices 7, 8 and 9 keep two things their mockups leave out. The mode picker (Base game or Free Spins) stays on the phone, at the top of the page. Artwork upload, the Auto and lock controls and Symbol settings stay in the Symbols inspector. (Slice 10, Dec 19, 2026)
47. Complete-round partitions moves to Feature contributions as "Round targets" and "Round check". Payout mix keeps the panel until Slice 12 lands, although Slice 11's mockup does not draw it. (Slice 12, Dec 19, 2026)
48. A game with two features shows one "All features" row, with each feature listed under it, because Studio keeps one target for all of them. Separate targets would need their own plan. (Slice 12, Dec 19, 2026)
49. A game with no features cannot take a new feature target, and the section offers "Add a feature" instead. A target that is already set stays visible, with a warning and Clear. (Slice 12, Dec 19, 2026)
50. The Free Spins example opens from the Targets Tools menu. (Slice 12, Dec 19, 2026)
51. The base game is grey and features are indigo (`#6789fd`) on Targets › Feature contributions and Analyze › Features. Indigo is also the sixth payout range. (Slice 12, Dec 19, 2026)
52. The filled button is "Verify and download" on Package and Round replay, and "Print / Save PDF" on PAR sheet. The draft PAR sheet fills "Go to Generate". Next in Round replay is secondary. (Slice 20, Dec 19, 2026)
53. Package options keep today's names: Math report, Replay evidence and Visual kit. Slice 19's mockup shows items a package can't contain, and a size that is not known before the package is built. Slice 19 follows this decision instead. (Slice 20, Dec 19, 2026)
54. In Package, a file's contents open in a wide panel under the list, with its facts in the inspector. The phone shows both in one sheet. (Slice 20, Dec 19, 2026)
55. Round replay's round list gains a payout filter and a seed search. (Slice 20, Dec 19, 2026)
56. The long breakdown lists get views of their own: Awards beside Symbols and Paylines, and Experiences and Natural play beside Ranges. (Slice 18, Dec 19, 2026)
57. A recorded event opens in its own inspector tab. On the phone it takes over the sheet, with a way back. (Slice 18, Dec 19, 2026)
58. Figures that repeat the rows or the inspector go, such as the feature blocks under the mode table. Their event buttons move to the inspector. (Slice 18, Dec 19, 2026)
59. Breakdowns show names instead of ids, and two decimals. The exact fraction and the id stay in the tooltip. Experiences keep four decimals. (Slice 18, Dec 19, 2026)

## Supersedes

The redesign deliberately replaces parts of completed plans. Merging this plan is the owner's answer to each conflict below. Anything else a slice finds in conflict goes to the owner, as [approved mockups](../../AGENTS.md#approved-mockups) requires.

- **[Navigation](studio-navigation.md) and [Studio shell](studio-shell.md):** The sticky header with top stage tabs, the section tab rows, the bottom status bar and the header's 13 controls give way to the rail, the stage header, the game menu and the account menu (Decision 1).
- **[Studio landscape](studio-landscape.md):** The skyline band no longer appears in the stages (Decision 2).
- **[Visual fidelity](studio-visual-fidelity.md):** Its shell and stage mockups are replaced by this plan's. Its single right-rail inspector stays and becomes 320px wide with tabs (Rule 6).
- **[Feature showcase](feature-showcase.md), [Quick tour](quick-tour.md) and [Welcome live tour](welcome-live-tour.md):** The showcase leaves Welcome, with its stacked deck, the handoff from sign-in and the "Start tour here" link. The tour card on Home stays, as a still card (Decision 3).
- **[Studio tour](studio-tour.md) and [Live tour resequence](live-tour-resequence.md):** The step order and wording stay. The card, the spotlight and the steps that point at the old header and tabs change (Decision 14).
- **[Generation demo dashboard](generation-demo-dashboard.md):** The zero-scroll cockpit, Command Strip, Telemetry Bento Deck and right-rail console are replaced. The vessels and the seed matrix stay.
- **[Genetic optimization](studio-genetic-optimization.md):** The zero-scroll Evolution Cockpit layout is replaced (Decisions 10 and 11). The algorithm and telemetry stay.
- **[Studio Playtest](studio-playtest.md):** Playtest loses its own header and uses the shell (Decision 7).
- **[Studio analysis](studio-analysis.md) and [experiments](studio-experiments.md):** Series colours change (Decision 8). The grouped section list stays and moves into the rail.
- **[Studio export](studio-export.md):** Export still opens on Readiness. The download and its options move there from Package (Decision 9).
- **[Verify player](consumer-sdk-verify-player.md):** The one-scroll result becomes five sections (Decision 15).
- **[Studio preferences](studio-preferences.md) and [release history](release-history.md):** Preferences, layout width and Help open from the game menu and the phone's More sheet (Decision 22). The version button moves from the header to the account menu. It still opens the changelog, and required-update prompts behave as today.

## Proposed design

These are the plan's choices, not owner decisions. Merging the plan approves them.

### Work in flight

[Retire Studio 0.x](retire-studio-0x.md) is being built. Its Slice 1 merged in #464, and Slices 2 to 13 are in progress. This plan edits none of it and waits for the slices it needs:

- **Slice 1** needs no code and can start when this plan merges.
- **Every other slice** waits for `retire-studio-0x/3`, which moves every Studio file once. Slices name files by the paths they will have after that move.
- **Slices that restyle a module being split** wait for its extraction, so the extraction's zero-drift proof is not disturbed: `retire-studio-0x/4` and `/12` for the shell, `/6` for Optimize, `/8` and `/9` for Generate, `/10` for the Analyze breakdowns, and `/11` for the saved-games list.
- `retire-studio-0x/13` adds a table of folder layers. A slice that lands after it registers any new folder there.

| After `retire-studio-0x/3` | Today's path |
| --- | --- |
| `studio/shell.tsx`, `studio/shell.css`, `studio/host.tsx`, `studio/gate.tsx` | `studio-preview/shell.tsx`, `shell.css`, `host.tsx`, `auth/gate.tsx` |
| `studio/saved-history.tsx`, `studio/workflow-help.tsx` | `studio-preview/` |
| `model/registry.ts`, `model/live-mix-display.ts` | `studio-preview/registry.ts`, `targets/live-mix-display.ts` |
| `stage-kit/inspector-slot.tsx`, `stage-kit/preferences-menu.tsx` | `studio-preview/`, `preferences/` |
| `editor/` (symbols, reels, paytable, paylines, win rules, theme) | `studio-preview/` |
| `optimize/fit-view.tsx` | `studio-preview/fit-view.tsx` |
| `tour/` | `tour-v1/` |
| `showcase/landscape.tsx` | `landscape.tsx` |

### Tokens and shared components

- **One set:** Tokens live in the `@theme` block of `styles.css`, the only stylesheet that Studio, sign-in and the verifier all load. Slice 1 names them by role, and Slice 2 defines them and removes the `--preview-*` set.
- **Shared classes:** Buttons, fields, panels, rows, chips, status icons and type roles are classes in the same file. `showcase/` and `verifier/` may not import Studio code, so they share the look through CSS, not through components.
- **Bucket colours:** Studio 1.x has no single bucket palette today. Targets uses `colors` in `live-mix-display.ts`, and Generate uses `vesselShades` in `generation/discovery.tsx`. They differ, and both contain a mint. Slice 2 replaces both with one ramp (Decision 4), with `#6789fd` as the sixth colour. Later ranges cycle from the second colour, as Targets does today.

### Keeping Studio coherent between slices

Every merge deploys, so each slice leaves Studio complete:

- **After Slice 2:** Old pages take the new token values. Colours, borders and radii converge everywhere at once. Layouts don't change.
- **After Slices 3 and 4:** The new shell wraps each stage's existing body. A stage not yet redesigned keeps its own layout inside the new frame, including any main action of its own.
- **Stages** then change one at a time. A stage is internally consistent at every merge, and the mix of old and new stage bodies is expected until the last one lands.
- **Ownership of shared surfaces:** Slice 2 owns the token file and the shared classes. Slice 3 owns the rail, top bar and phone bars. Slice 4 owns the action slot, dock and inspector host. Slice 5 owns state components. A stage slice changes these only through their registries and adds a pattern to the style guide when it needs a new one.

### Tours at every slice boundary

Tours find their targets by `data-tour` name. Those names are the contract:

- A slice that replaces an element moves its `data-tour` name to the replacement in the same pull request, at both widths. Slice 3 does this for `stage-*`, `game-tab-*`, `analyze-nav-*`, `export-tab-*`, `targets-feature-tab` and `draft-undo`.
- When a target has no replacement, the slice re-points the step in the tour catalog and updates `docs/studio-design/guided-tour.md` if the step's instruction changes.
- Every slice that changes a screen a tour visits runs `studio-tour.spec.ts` and plays the live tour in its preview. Slice 26 restyles the tour itself and changes no anchors.
- A step that clicks a control must still find it visible. When a slice puts a clicked control inside a menu or sheet, it adds the step that opens it.

### Stage state

The rail and the stage bar show one state per stage, derived from the draft and its runs. The study names the states but not every rule, so these are proposed:

- **Lock mark:** Analyze and Export while no generation result is selected (Decisions 6 and 24). A marked stage stays enterable.
- **Why "selected":** It is the only test Studio can make without an API change, and it is the test today's Analyze and Export already use. The run selection is account-wide and carries no game, and the generation history response has no game id, so "this game has a run" can't be computed for draft runs. A member who has saved results but none selected picks one from Generate's saved results, as today.
- **Locked sections:** A section is locked when it reads the selected result and none is selected. On Analyze that is Overview and Distribution, which open to a "choose a result" prompt today, and Sessions, Symbols & lines, Features, Pool diversity and Convergence, which are disabled today. Parameter sweep and Compare runs stay open, as today. On Export, Readiness stays open and says what is missing, PAR sheet stays open and shows the draft sheet marked unverified, and Package and Round replay are locked, as they are disabled today. A new section declares which kind it is in the stage registry.
- **Tooltip:** A locked section, and the stage's lock mark, name the missing step: "Generate or select a result first".
- **Never locked while unknown:** The run selection restores and verifies a saved run after the page opens. Until that settles, nothing is marked, locked or redirected, so a link or a restored position waits for the answer. A tour sandbox is exempt, because the live tour opens on Export before its sandbox run exists.
- **Redirects:** Once the selection has settled, a saved position or a link that points at a locked section opens that stage's first open section (Parameter sweep, or Readiness) and shows the tooltip's sentence as a notice. Entering a marked stage from the rail does the same.
- **Optional:** Optimize.
- **Done:** Game and Targets once the member has moved past them with no blocking issue, Optimize once a candidate is applied, and Generate once the selected result matches the current draft. Export is never marked done, because Studio keeps no lasting record of a verified export.

### Standard checks

Each slice's Verify adds to these:

- `corepack pnpm check`, and the named specs with `corepack pnpm exec nx run studio:e2e -- <spec>`. CI runs the full suite.
- **Capture pairs:** For each frame in the slice's mockup, capture the implementation in the same state at 1280×800 and 390×844 and put the pairs in the pull request. Fix every difference or list it for the owner.
- **Preview:** Start Studio from the slice's worktree with demo data, share it on the tailnet, and check the changed screens on a phone.
- **Editing:** Where the slice touches an editor, check undo and redo, and save and reopen.
- **Budget:** Stay inside the JavaScript and CSS limits that `retire-studio-0x/4` adds to `verify-build.test.ts`, or raise them deliberately in the pull request.
- **Style guide:** Update `style-guide.md` when the slice adds a pattern.

Studio has no screenshot baselines. Its specs assert computed colours and sizes in places. Slice 2 owns updating every assertion that a token or bucket colour changes, and each later slice updates the assertions for the screens it changes.

## Slices

Slice 1 can start at merge. Slices 2 to 4 run in order, and Slice 5 can run beside 3 and 4. After Slice 2, Slice 22 can start, and Slice 24 once the layer table has merged. Slice 23 follows Slices 3, 5 and 22. After Slices 4 and 5, Slice 6, the stage slices (7 to 9, 11, 13 to 15, 19, 21) and Slice 26 are independent of each other and can run together. Slice 13a changes no screen and can start after `retire-studio-0x/3`. Slice 14 waits for it. Slices 10, 12, 17, 18, 20, 25 and 27 cover pages the study did not draw, so each waits for its own mockup review. Slice 28 closes the plan.

### Slice 1: Style guide

- **Status:** merged in #480
- **Merge:** on green

Added [the Studio style guide](../studio-design/style-guide.md) with the numbered rules, colour and type roles with their token names, size and space, the component sheet, the four status values, the shared states and the measured contrast ratios. The Studio design README links it and lists what the redesign supersedes.

Rules:

- Build from `docs/studio-design/style-guide.md`, cite its rules by number, and add a new pattern to it in the same pull request.
- Define the tokens under the guide’s names. `--color-hover` becomes `--color-raised`, and `styles.css` is the single source of values.
- A locked stage stays enterable, only result-dependent sections lock, and the tooltip reads "Generate or select a result first".

### Slice 2: One token set and shared components

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1, retire-studio-0x/3 and retire-studio-0x/8

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Tokens and components](mockups/studio-redesign/2.html)

**Outcome** Studio, sign-in and the verifier read one token set, and the shared classes exist for every later slice.

**Changes for members** Borders, muted text, hover and warning colours become consistent across Studio. Corners and control heights become uniform. Payout ranges change colour: the mint range becomes violet, and the ramp runs from slate through blue, violet and pink to amber on Targets and Generate.

The slice covers:

- The tokens Slice 1 names, defined in `styles.css` with the study's values. Every `--preview-*` use is re-pointed and that set is removed from `studio/shell.css`.
- The shared classes from the component sheet in `styles.css`, with the existing shared control classes (`studio-preview-primary`, `-outline`, `-soft`, `-icon-button`, `-eyebrow`) expressed through them. Class names don't change.
- One bucket ramp in `model/`, used by `live-mix-display.ts`, `generation/discovery.tsx` and the weight inspector (Decision 4). Symbol art and theme-kit colours are not touched.
- The status icon set with its neutral value (Decision 16). Pages adopt it in their own slices.
- Every unit and browser assertion that names a changed colour. Layouts, type sizes on pages and Analyze's series colours wait for their slices.

**Verify** Standard checks, with `studio-targets-preview.spec.ts`, `studio-live-generation.spec.ts`, `studio-shell.spec.ts`, `auth.spec.ts` and `consumer-verifier.spec.ts`. A search finds no `--preview-` variable. A computed-style check on one button, field, panel and chip in Studio, on sign-in and on `/verify` matches the mockup's values. Walk all six stages, Playtest, sign-in and `/verify` at both widths and confirm nothing is unreadable or misplaced.

### Slice 3: Navigation shell

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2, retire-studio-0x/4, retire-studio-0x/11, retire-studio-0x/12 and saved-game-lifecycle/4

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Navigation shell](mockups/studio-redesign/3.html)

**Outcome** The workflow is the navigation at both widths, and content starts 48px from the top on desktop.

**Changes for members** The top stage tabs, the landscape band, the section tab rows and the bottom status bar are gone. Desktop has a left rail with numbered stages, the current stage's sections and target RTP and hit rate at its foot. The phone has a top bar with two icons, one scrolling section strip, and the stage bar. Save, history, layout width, preferences and Studio home are in the game menu. The version button, Accounts and sign out are in the account menu. Until a result exists, Analyze and Export carry a lock mark and open only on the sections that work without one: Parameter sweep, and Readiness with the draft PAR sheet.

The slice covers:

- The rail, its collapsed 56px form with tooltips, and a remembered preference (Decision 1, Rule 7). Game's eight sections, Targets' two and Analyze's grouped list render from the stage registry.
- The top bar, game switcher, save-state chip, game menu and account menu. Save, history, rename and duplicate are rendered by `studio/saved-history/`, which is why this slice waits for its split. It also waits for `saved-game-lifecycle/4`, which adds the visibility line to `history.tsx`, and keeps that line and its wording.
- Preferences and Help on the menu and sheet patterns, with unchanged content and before-and-after captures of both in the pull request (Decision 22).
- The version button in the account menu and the phone's More sheet. It stays the `ReleaseVersion` control: a changelog button in release and preview builds, with its open state still reported to the gate so required-update prompts wait as today.
- The phone top bar, section strip, stage bar and More sheet (Decision 5).
- The stage header with title, one-line context and mode select. Its action slot is Slice 4's.
- Stage state as proposed above: the lock mark, locked sections with their tooltip, redirects for locked sections, the wait while the run selection settles, and the tour-sandbox exemption (Decisions 6 and 24).
- Playtest as a rail tool and a top-bar button that open today's Playtest (Decision 7). Slice 21 moves Playtest itself into the shell.
- Removing the landscape band from the stages (Decision 2).
- Every `data-tour` name on the elements this slice replaces.

**Verify** Standard checks, with `studio-shell.spec.ts`, `studio-welcome.spec.ts`, `studio-preferences.spec.ts`, `studio-tour.spec.ts`, `studio-playtest.spec.ts`, `studio-full-workflow.spec.ts`, `release-history.spec.ts`, `studio-saved-history.spec.ts`, `studio-sweep.spec.ts`, `studio-analysis.spec.ts` and `studio-par-sheet.spec.ts`. A link and a restored position to Analyze and to Export open correctly for a game with a saved run, on a slow connection too. The live tour's cold open reaches Export. Keyboard: every rail item, menu and sheet is reachable and shows focus. Without a result, Parameter sweep and the draft PAR sheet open as today, and each locked section is announced as unavailable with its reason. Check the preview in Firefox and on a physical phone, and with a screen reader on the rail and the stage bar. Record what was not checked. The study did not check Safari, Firefox, screen readers or a physical phone.

### Slice 4: Action slot, dock and inspector host

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Action slot, dock and inspector](mockups/studio-redesign/4.html)

**Outcome** Each stage has one place for its next step and one inspector that works as a column or a sheet.

**Changes for members** "Continue to…" moves from a bar under the content to the top right of the stage header on desktop and to a dock above the stage bar on the phone. The inspector is a 320px column with Inspector and Preview tabs. With nothing selected it shows the game summary. On the phone, selecting something opens the same content as a bottom sheet, and the Panels button is gone.

The slice covers:

- A registry where a stage declares one primary and up to two secondary actions. The shell renders them in the header or the dock, with a running state where nothing is filled (Rule 5).
- The shell's own Continue actions in the slot. A stage's own main button stays in its page until that stage's slice moves it.
- One inspector host with two presentations (Rule 6). Preview becomes a tab. The registry's Math, Issues and Jobs panels stay reachable as further tabs (Decision 21).
- The dock's height as a token, so Slice 5's toasts sit above it.

**Verify** Standard checks, with `studio-shell.spec.ts`, `studio-symbols-preview.spec.ts`, `studio-targets-preview.spec.ts`, `studio-full-workflow.spec.ts` and `studio-tour.spec.ts`. On the phone, the dock never covers the last row of content, and a sheet returns focus to the row that opened it. An unapplied inspector edit survives switching tabs.

### Slice 5: Shared states

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2, retire-studio-0x/4, retire-studio-0x/11 and saved-game-lifecycle/4

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Shared states](mockups/studio-redesign/5.html)

**Outcome** Empty, loading, error and confirmation states look and behave the same on every screen.

**Changes for members** Confirmations are a dialog on desktop and a bottom sheet with full-width buttons on the phone. Errors say what happened and what to do. Loading shows a skeleton of the content. A lost connection shows one strip under the top bar.

The slice covers:

- Components for empty, skeleton, error, field error, confirm, toast and the connection strip, in `stage-kit/`. Their look comes from shared classes in `styles.css`, so the account pages, sign-in and the verifier, which sit below `stage-kit/`, can match them.
- Existing dialogs, alerts and the loading and failed-load states from `retire-studio-0x/4`, moved onto them. This includes the rename, archive and delete dialogs in `studio/saved-history/dialogs.tsx`, and the share and make-private dialogs that `saved-game-lifecycle/4` adds there. Their wording and behaviour stay.
- Status rows with the four values (Rule 3a, Decision 16).

**Verify** Standard checks, with `studio-saved-history.spec.ts`, `saved-game-lifecycle.spec.ts`, `studio-loading.spec.ts` and `studio-shell.spec.ts`. Each state is reached in the preview at both widths. Confirm and toast are announced to assistive technology, and Escape closes a confirm.

### Slice 6: Jump to palette and shortcuts

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4 and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Jump to palette](mockups/studio-redesign/6.html)

**Outcome** A member can reach any stage, section, symbol or action from the keyboard.

**Changes for members** `Ctrl K` opens "Jump to". `G` then `1` to `6` changes stage, `[` and `]` toggle the rail and the inspector, and `?` lists the shortcuts.

The slice covers:

- The palette, with stages, sections, symbols and actions (Decision 20). A symbol opens in Slice 4's inspector, actions come from its action registry, and a locked section is listed with its reason.
- The shortcut set from the mockup. Shortcuts don't fire while a field has focus, and they don't replace existing ones (`P` for Playtest, Space for Spin).

**Verify** Standard checks, with a new browser spec for the palette and each shortcut, and `studio-shell.spec.ts`. No shortcut fires while typing in an input or with a dialog, sheet or menu open.

### Slice 7: Game › Symbols

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4 and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Game › Symbols](mockups/studio-redesign/7.html)

**Outcome** Symbols is a table of rows that ends where its data ends, with editing in the inspector or a sheet.

**Changes for members** The symbol table no longer stretches across the page. A share bar in each symbol's art colour sits above it. On the phone each symbol is a two-line row that opens a sheet with 44px controls.

The slice covers:

- The table, share bar and row states in `editor/` (Rule 6). The table stays read-only.
- The symbol inspector's fields and its links to where the symbol is used.
- Game › Overview and Features keep their content on the new shell (Decision 18).

**Verify** Standard checks, with `studio-symbols-preview.spec.ts`, `studio-lines-journey.spec.ts` and `studio-tour.spec.ts`. Edit a weight, undo, redo, save and reopen.

### Slice 8: Game › Reels

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4 and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Game › Reels](mockups/studio-redesign/8.html)

**Outcome** Every reel stop is a comfortable target at both widths, and the visible window reads without colour.

**Changes for members** Strips are as wide as a symbol needs, with 40px stops on desktop and 48px on the phone. The visible window is one outlined band, and stops outside it dim. A Composition panel shows how each reel divides by symbol. Selecting a stop opens it in the inspector, or in a sheet on the phone.

The slice covers:

- Fixed-width stop cells, the window band and the Composition panel, which needs per-reel symbol counts.
- The stop inspector with the reel's length, bounds and locks beneath.
- Dragging, the one-reel and move-together modes and the scrubber keep their behaviour.

**Verify** Standard checks, with `studio-reels-preview.spec.ts`, `studio-grid-dimensions.spec.ts` and `studio-tour.spec.ts`. Drag through a cyclic boundary, change a stop, undo, redo, save and reopen. Check a game with mixed reel lengths and one with eight reels on the phone.

### Slice 9: Game › Paytable

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4 and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Game › Paytable](mockups/studio-redesign/9.html)

**Outcome** The paytable is as wide as its content, and locks, bounds and problems are readable in place.

**Changes for members** The ◆ ↔ ★ – glyphs and their legend are gone, and so is the "edited" star. A locked cell shows a lock icon and a bounded cell shows its range. A row that cannot be satisfied gets an amber triangle, with the reason listed under the table. A small line per row shows how the award grows.

The slice covers:

- Cell selection that drives the inspector, where lock, bounds and step are edited (Decision 13).
- Per-row validation as attention rows with a Show button (Rule 3a).

**Verify** Standard checks, with `studio-lines-journey.spec.ts`, `studio-wager-modes.spec.ts` and `studio-tour.spec.ts`. Lock an award, bound another, apply a suggestion, undo, redo, save and reopen. Check a per-mode override paytable.

### Slice 10: Game › Overview, Paylines, Win rules and Theme

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4 and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Game › Overview, Paylines, Win rules and Theme](mockups/studio-redesign/10.html)

**Outcome** The four remaining Game sections follow the list-and-inspector pattern. Features is unchanged (Decision 18).

**Changes for members** Overview as a full page, the paylines board and editor, the win-rules grid and the theme-kit panel take the layout of Symbols, Reels and Paytable: one panel of content, with the selection in the inspector or a sheet. A win rule has one editor (Decision 42). Paylines says how the game pays when it has no lines (Decision 43). Four duplicate controls go (Decision 44), and deleting artwork asks first (Decision 45).

**Verify** Standard checks, with `studio-paths-preview.spec.ts`, `studio-topology-preview.spec.ts`, `studio-visual-kit.spec.ts` and `studio-tour.spec.ts`. Disable a payline, change a win rule and a theme colour, then undo, redo, save and reopen.

### Slice 11: Targets › Payout mix

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4 and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Targets › Payout mix](mockups/studio-redesign/11.html)

**Outcome** Targets reads in decision order on one screen: the four figures, the shape, then the mix.

**Changes for members** Six stacked panels become three and a one-line feasibility row. The two bars share one label column. Each range's row has its own small bar and an average-pay column. The last rebalance is listed in the inspector with one Undo. Synthesize matching game, Optimize to target and the maximum-return policy move into Tools.

The slice covers:

- The figures, shape row, stacked bars and mix table, with average pay per range (RTP ÷ chance).
- The range inspector with the before and after of the last rebalance, which the live mix already tracks.
- The Tools menu, and the phone's summary row and mix list.

**Verify** Standard checks, with `studio-targets-preview.spec.ts`, `studio-round-targets.spec.ts`, `studio-targets-volatility-synthesis.spec.ts`, `maximum-return.spec.ts` and `studio-tour.spec.ts`. Edit 2× from 7% to 8%, check the amber marks, and undo once to restore the whole gesture. Save and reopen. Mix totals still match known inputs from the [symbol model](../symbol-model/README.md).

### Slice 12: Targets › Feature contributions

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 11

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Targets › Feature contributions](mockups/studio-redesign/12.html)

**Outcome** Feature contributions matches Payout mix.

**Changes for members** The section takes the figures, rows and inspector of Payout mix. Complete-round partitions moves here from Payout mix as "Round targets" and "Round check" (Decision 47). Games with two features or none follow Decisions 48 and 49. The Free Spins example moves to Tools (Decision 50), and modes take the colours of Decision 51.

**Verify** Standard checks, with `studio-round-targets.spec.ts`, `studio-round-targets-active.spec.ts` and `studio-tour.spec.ts`. Edit a contribution, undo, redo, save and reopen. Replay seeds against a round target, and compare the result with the one from before the change.

### Slice 13: Optimize

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4, Slice 5 and retire-studio-0x/6

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Optimize](mockups/studio-redesign/13.html)

**Outcome** A finished run says what changed, how the search went, who won and what applying does, with one filled action.

**Changes for members** Six panels become four parts. "Apply Champion A" is the one filled button. After applying, it becomes "Continue to Generate". "Skip to Generate" is secondary. Figures say "was 98.50%, target 96.00%" in words. Tuning moves to an inspector tab, which is open before the first run. Pending edits are amber.

The slice covers:

- The action slot's three states (Decision 10) and tuning as an inspector tab (Decision 11).
- Candidates as rows with a loss bar, and the candidate inspector with edits grouped by Awards, Reels and feature weights.
- The fitness and population views in the shared panel and type roles. Playback and Until target keep their behaviour.

**Verify** Standard checks, with `studio-optimize-preview.spec.ts`, `studio-genetic-optimization.spec.ts`, `studio-optimize-real-games.spec.ts`, `studio-diversity-fitting.spec.ts` and `studio-tour.spec.ts`. Run, apply, undo and re-apply. The game stays untouched until Apply. Check a running Until target run and a stopped one.

### Slice 13a: Live kept seeds in generation progress

- **Status:** in progress
- **Merge:** on green
- **Depends on:** retire-studio-0x/3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

**Outcome** While a search runs, its progress reports each bucket's latest kept seeds with their base and feature split, a listed seed can be replayed at once, and the split is still there when the run finishes or is reopened. No screen changes.

The slice covers:

- **Split (`crates/emotiona-contract/src/generation/discovery.rs`):** Nothing retains the split today. Compute it where a kept round is described, from the round's events: credited amounts at the top of the mode path are base, and deeper ones are feature. This needs nothing from `crates/emotiona-core`.
- **Progress:** `Discovery` already holds every kept `Outcome` during a run. The progress report gains an optional per-bucket list of the latest kept outcomes: ordinal, seed tag, payout and the split. The progress report is built in memory and only serialized. `Checkpoint` is persisted and rejects unknown fields, so it stays byte-for-byte as it is and paused jobs resume.
- **Finished and reopened results:** Studio switches from `/progress` to `/result` when a search ends (`generation/live-run.ts`) and when a saved result is opened, and `Outcome` there has no split. The split is carried for finished results too, as an optional value. If putting it inside `Outcome` would change export archive bytes or any hash that verified archives rely on, carry it beside the outcomes. A result saved before this change decodes without it.
- **Replay mid-run (`crates/emotiona-api/src/jobs/mod.rs`, `worker.rs`):** Replay is `GET /api/generation/jobs/{id}/trace/{ordinal}`, during and after a run. Today it takes a `run_limit` slot, which the job's own worker holds during each batch, so with the default limit of 1 it answers 429 `job_capacity`. Each published batch also evicts the previous checkpoint from the cache, so a request that races a publish rescans from seed 0. The slice makes a trace request for a listed kept seed succeed while its own job runs, without a full rescan, and without letting trace requests exceed the service's compute bound.
- **Studio (`runs/report.ts`, today `generation/report.ts`):** `decodeGenerationProgress` rejects `outcomes` on a per-bucket progress snapshot today. It accepts the new list and the split as optional, validates them at the boundary, and keeps accepting data without them.
- **Bounded size:** At most eight kept seeds per bucket in progress, newest first, whatever the retention cap. The slice states the largest snapshot this allows and asserts it in a test.
- **Unchanged:** Which seeds are kept, checkpoints, run hashes, and the bytes of exported archives.

**Verify** `corepack pnpm check`, with `studio-live-generation.spec.ts`, `studio-generation-service.spec.ts` and `studio-feature-export.spec.ts`. Trace one run through Rust, the API and the Studio decoder. For a fixed game and seed budget, the kept seeds reported for each bucket match a list derived independently from the finished result, and each split sums to its payout and matches a hand-derived split for a known Free Spins round from the [symbol model](../symbol-model/README.md) fixtures. With the run limit at 1, a kept seed replayed mid-run answers without a 429, including while a batch is being published, and gives the same round, by trace hash, as the same seed replayed after the run. The split is the same in progress, in the finished result and after reopening it. A paused job resumes and finishes with the same result as an uninterrupted one. A checkpoint, a progress snapshot and a result saved before this change still decode in Rust and in Studio. An archive exported from a new result verifies in `/verify`, and one exported before the change still verifies.

### Slice 14: Generate

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4, Slice 5, Slice 13a, retire-studio-0x/8 and retire-studio-0x/9

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Generate](mockups/studio-redesign/14.html)

**Outcome** One figure says how far along a run is, the vessels are the centrepiece, and nothing is filled while a run is in progress.

**Changes for members** Seeds evaluated, rate and time left are one headline. The vessels are taller and use the Targets colours. "Start search" is in the header slot before a run. During a run, Pause is secondary and "Analyze result" waits there disabled. The search console becomes three inspector tabs: Bucket, Run and Weights. On the phone, a tapped bucket opens a sheet and the dock holds Pause.

The slice covers:

- The progress headline, with seeds per second and a time estimate.
- The Bucket tab, with each bucket's latest kept seeds, their base and feature split and "Replay seed", live during a search (Decision 25). The data comes from Slice 13a. A result saved before Slice 13a shows its kept seeds without the split.
- The vessels, the seed matrix and the pool panel in shared panels (Rule 4).
- The run settings, saved results and conditional weights as inspector tabs. Playback, pause and resume keep their behaviour.

**Verify** Standard checks, with `studio-live-generation.spec.ts`, `studio-generation-service.spec.ts`, `studio-round-targets-active.spec.ts`, `studio-full-workflow.spec.ts` and `studio-tour.spec.ts`. Run, pause, resume and finish a Standard run. During the run, select a bucket, watch its kept seeds arrive and replay one. Pin a conditional share and save the result. Vessels keep animating, and stop under reduced motion.

### Slice 15: Analyze › Overview and Distribution

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4 and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Analyze › Overview and Distribution](mockups/studio-redesign/15.html)

**Outcome** Analyze shows natural, planned and final as one quantity at three moments, and its main action is in the header.

**Changes for members** Bars take each range's colour from Targets: faded for natural, solid for final, a dashed line for the plan. Table numbers are neutral, with a "final − planned" column. "This run matches the current plan" becomes a chip. "Review for export" moves to the header and the dock. Distribution has a log-scale chart over the same data as rows, and ranges expand with a chevron.

The slice covers:

- The Analyze frame: run picker, match chip and the per-view action registration that Slice 16 uses.
- Series by treatment (Decision 8, Rule 4a), replacing `sourceColors` in `analysis/view.tsx`.
- The range inspector with heaviest rounds, and the exact-payout inspector with how rounds earn it.
- The Chance, RTP and Variance switch for chart and rows. On the phone, Distribution drops the Planned and count columns. Their sheet is Slice 17's.

**Verify** Standard checks, with `studio-analysis.spec.ts`, `studio-full-workflow.spec.ts` and `studio-tour.spec.ts`. Chart values match the table for a known run. The legend distinguishes the three treatments without colour. A screen reader reads each bar's series and value.

### Slice 16: Analyze › Parameter sweep

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 15

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Analyze › Parameter sweep](mockups/studio-redesign/16.html)

**Outcome** A finished sweep shows its setup, its result and one action of its own.

**Changes for members** The setup is one row above the result. The result is a line of natural RTP against the dashed target, then the same points as rows. The header action is "Adopt 1.25×", named for the selected point. An "Exploration only" chip replaces the paragraph.

The slice covers:

- The setup row, chart, point rows and point inspector in `analysis/parameter-sweep.tsx`.
- "Adopt" calls `adoptSweepPoint` unchanged (Decision 12). It still refuses a stale revision and the centre point, and says why.
- Before a sweep runs, the setup row and a filled "Run sweep" sit above today's explanatory content. The drawn empty state is Slice 17's.

**Verify** Standard checks, with `studio-sweep.spec.ts` and `studio-tour.spec.ts`. Adopt a point, undo once to restore the draft, and redo. Adopting after the draft changed is refused.

### Slice 17: Analyze › Sessions, Convergence and Compare runs

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 15 and Slice 16

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Analyze › Sessions, Convergence and Compare runs](mockups/studio-redesign/17.html)

**Outcome** The sampled and comparison views follow the chart-over-rows pattern of Distribution.

**Changes for members** Sessions, Convergence and Compare runs take the chart, rows and inspector of Distribution. The sampling setup is one row above the result, with "Run again" for the same seed and "New sample" for a new one. Run provenance moves to an inspector tab. A sweep that has not run shows what a sweep is for, its points and its cost, and starts in one step (Decision 30). On the phone, a Distribution row opens a sheet with the inspector's content.

The slice covers:

- The filled action before and after a sample or comparison (Decision 28), and the two controls that go (Decision 29).
- Parameter sweep before and during a run, including with no generation result (Decision 27), and the finished sweep's "More" menu and Sweep tab (Decision 31).
- The phone sheet for an exact payout and for a range in Distribution.

**Verify** Standard checks, with `studio-analysis.spec.ts`, `studio-sweep.spec.ts` and `studio-tour.spec.ts`. Replay a session, and compare two runs of a known game.

### Slice 18: Analyze › Symbols & lines, Features and Pool diversity

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 15 and retire-studio-0x/10

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Analyze › Symbols & lines, Features and Pool diversity](mockups/studio-redesign/18.html)

**Outcome** The breakdown views follow the list-and-inspector pattern and Rule 4.

**Changes for members** The three sections take rows, neutral numbers and the event inspector as a column or sheet. Symbols keep their art colours. Mode and feature series take the colours of Decision 51 instead of mint. The long lists get views of their own (Decision 56), a recorded event opens in its own inspector tab (Decision 57), repeated figures go (Decision 58), and names replace ids (Decision 59).

**Verify** Standard checks, with `studio-analysis.spec.ts`, `studio-feature-export.spec.ts` and `studio-tour.spec.ts`. Select a symbol and step through its events.

### Slice 19: Export › Readiness

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4 and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Export › Readiness](mockups/studio-redesign/19.html)

**Outcome** The verdict, the checks and the download sit on one screen.

**Changes for members** "Verify and download" is on Readiness, in the header and the dock. The verdict is one panel with a state, a reason and three figures. Checks are rows with a status icon and neutral text, and a check expands to its evidence. An unsaved draft is an attention row with its own Save. Package type and optional reports are in the inspector, or a sheet on the phone. Playtest run and the offline verifier are quiet actions.

The slice covers:

- A status per check (passed, attention, failed, not run) in place of a value string (Rule 3a, Decision 16).
- Package options readable and editable from Readiness (Decision 9). The Package section keeps its file list.
- The [required checks before download](../studio-design/math.md#required-checks-before-download) are unchanged.

**Verify** Standard checks, with `studio-full-workflow.spec.ts`, `studio-feature-export.spec.ts`, `studio-par-sheet.spec.ts` and `studio-tour.spec.ts`. Download a package, reopen it with the reader and with `/verify`, and apply the required checks. A failing check and an unsaved draft each block the download and say why.

### Slice 20: Export › Package, PAR sheet and Round replay

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 19

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Export › Package, PAR sheet and Round replay](mockups/studio-redesign/20.html)

**Outcome** The remaining Export sections follow the checks-and-rows pattern.

**Changes for members** Package files are rows with an inspector, and a file's contents open under the list (Decision 54). The PAR sheet preview and Round replay use the shared panels and type roles. Each section has the filled button of Decision 52, and Round replay's list can be filtered and searched (Decision 55).

**Verify** Standard checks, with `studio-par-sheet.spec.ts`, `studio-feature-export.spec.ts`, `studio-visual-kit.spec.ts` and `studio-tour.spec.ts`. Step through a round, and compare a PAR sheet with the one from before the change.

### Slice 21: Playtest in the shell

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4 and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Playtest](mockups/studio-redesign/21.html)

**Outcome** Playtest uses the shell like every other screen, and Spin is its only mint.

**Changes for members** Playtest loses its own header and Back button and sits in the rail under the stages. One panel holds the reels, the result in words and the controls. Speed, auto-spin and sound are neutral. A win is a white outline with the rest dimmed. Session figures, the bankroll trace and recent spins are in the inspector, which switches to "This spin" on selection. On the phone, the reels start 120px from the top, and Spin and Auto are in the dock. Symbol names under each glyph are removed and stay available to screen readers. Final pool is disabled with a reason when the game has no result.

The slice covers:

- Rendering inside the shell, with the session panel as inspector content (Decision 7, Rule 5a).
- Spin at 48px on desktop with Space, and 52px in the phone dock.
- Cascade, grid-effect and free-spin playback, sound cues and the theme kit keep their behaviour.
- The two tour steps this breaks. The step that clicks `playtest-back` is re-pointed to the rail or stage bar item for the stage it returns to. On the phone, Auto 10, 25 and 50 fold into one Auto menu, so the 50 item keeps `data-tour="playtest-auto-50"` and the quick tour opens the menu before it clicks.

**Verify** Standard checks, with `studio-playtest.spec.ts`, `studio-grid-effects.spec.ts`, `studio-visual-kit.spec.ts`, `studio-preferences.spec.ts` and `studio-tour.spec.ts`. Spin, auto-spin and stop on natural and final pools. Leaving and returning to Playtest keeps the session and returns to the stage the member came from. Reduced motion still shows each result.

### Slice 22: Sign-in and the carousel

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Sign-in and the carousel](mockups/studio-redesign/22.html)

**Outcome** Sign-in has one filled button and the product's one performance beside it.

**Changes for members** The form is on the left with 44px labelled fields. The carousel is on the right, over the landscape. Its five slides are animated scenes with today's titles and descriptions. It advances every 5.2 seconds and has tabs and a pause button. On the phone the form comes first and fits above the fold. "Verify an archive offline" is a quiet action under the form.

The slice covers:

- The carousel in `showcase/` with five CSS-animated scenes that restart when their slide becomes active (Decision 3, Rule 2a). Its only mint is the progress line. The scenes are drawn in `showcase/` itself, because that folder may not import Studio code.
- Tab roles, the pause control, and a finished resting state for every scene under reduced motion, including the Studio motion preference.
- The form in `auth/sign-in.tsx`. Sign-in behaviour, the expired-session notice and error handling are unchanged.
- A new carousel component for sign-in. Today's `FeatureShowcaseHero` stays untouched for Welcome until Slice 23. Sign-in no longer writes a handoff, so this slice removes the two handoff tests in `auth.spec.ts` and the handoff assertions in `studio-welcome.spec.ts`. Welcome's showcase then starts on its first slide.

**Verify** Standard checks, with `auth.spec.ts`, `landscape.spec.ts` and `studio-welcome.spec.ts`. The release-server test still finds no private Studio code in the sign-in files. The carousel advances, a tab jumps to its slide, and pause stops it. Under reduced motion it rests on slide 1 and each scene, when selected, shows its finished state with nothing moving. The study captured this but did not check it with the system setting. Tabs and pause work from the keyboard and are announced.

### Slice 23: Home

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3, Slice 5, Slice 22 and retire-studio-0x/11

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Home](mockups/studio-redesign/23.html)

**Outcome** A returning member sees their saved games first and reopens one in a click.

**Changes for members** Saved games lead, as a table on desktop and two-line rows on the phone. Each shows its kind, how far through the six stages it got, target RTP, status and when it was edited. "New game" is the one filled button. The showcase carousel leaves Home. The tour is a still card over the night landscape. Templates are quiet cards, or rows on the phone. An account with no games sees an empty state in the list's place.

The slice covers:

- The saved-games list in `studio/saved-history/saved-chooser.tsx`, keeping search, rename, duplicate, archive, restore and delete.
- The tour card with `data-tour="welcome-live-tour"`, the templates, and the first-run empty state (Decision 3).
- Removing the showcase from `studio/host.tsx`, then deleting `FeatureShowcaseHero`, its styles and tests, and `showcase/handoff.ts`, which nothing uses after Slice 22.
- The version button on Home, which keeps opening the changelog.
- The list's fields (Decision 23). The list response carries only identity, title, dates, revision, visibility, archive state and `hasStudioDraft`, so kind, progress, target RTP and status all need an addition. The expected addition is one read-only summary per entry, computed when the list is read: kind (grid and win model) and target RTP from the stored Studio draft, and status (draft or generated) from the game's retained runs. Progress is shown from the same facts. The mockup's third status, verified, can't be computed on read: exported packages are staging rows that are deleted 15 minutes after export, and nothing else records a verified export. Home shows it only if the owner approves stored state for it (Decision 23), and the pull request lists its absence as a deviation otherwise. The summary is absent for a game with no Studio draft, and the list's page size bounds the extra reads.
- The line to the owner: a stored "furthest stage", a stored record of a verified export, any backfill or migration, or a new write path.

**Verify** Standard checks, with `studio-welcome.spec.ts`, `saved-game-lifecycle.spec.ts`, `studio-saved-history.spec.ts`, `studio-library.spec.ts`, `studio-showcase-starters.spec.ts`, `release-history.spec.ts` and `studio-tour.spec.ts`. The API's own tests cover the summary, including a game with no draft and one with a retained run, and the list is no slower for a full page of games. Open, rename, archive and restore a game on both widths. An empty account shows the first-run state. A game with no Studio draft still shows its badge and its allowed actions.

### Slice 24: Offline verifier: frame and Checks

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2 and retire-studio-0x/13

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Offline verifier](mockups/studio-redesign/24.html)

**Outcome** The verifier reads as the same product, and a result is five sections with the verdict first.

**Changes for members** Before a file, "Choose file" is the one filled button, over the landscape. After a file, a verdict panel leads, then the checks as rows with status icons. Nothing is filled, and "Load another" is secondary. The result has five sections: Checks, Pool, Round replay, Playtest and Files. "Nothing is uploaded" is a chip in the top bar. A failed archive shows a red cross on the icon, a sentence on what to do, and grey dashes for checks that could not run.

The slice covers:

- The top bar, stage header, panels and inspector without the rail (Decision 15), built in `verifier/` from the shared classes. `verifier/` keeps importing no Studio code and no dynamic imports.
- The Checks section and the empty state. The other four sections keep today's content inside the new frame until Slice 25.
- The landscape behind "Choose file". `verifier/` may import only `brand.tsx` and `grid-motion/`, and the art sits in `showcase/` after the retirement move. This slice moves `skyline-art.tsx`, which imports only React, to the root beside `brand.tsx`. It adds that one module to the verifier's allow-list in the layer table, which the ESLint rule and `verify-build.test.ts` read. `showcase/landscape.tsx` imports it from there.
- The four status values (Decision 16).

**Verify** Standard checks, with `consumer-verifier.spec.ts` and `auth.spec.ts`. `verify-build.test.ts` still passes with no private module bundled, and a temporary import of `showcase/` from `verifier/` still fails lint. Verify the bundled sample and a tampered archive at both widths, offline, and confirm that no request leaves the page.

### Slice 25: Offline verifier › Pool, Round replay, Playtest and Files

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 24

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Offline verifier › Pool, Round replay, Playtest and Files](mockups/studio-redesign/25.html)

**Outcome** The four remaining verifier sections match Checks.

**Changes for members** Pool and Files are rows with an inspector, and a file's contents open under the list (Decision 39). Round replay and Playtest use the shared panels, with Spin as the only mint. Symbols without artwork show by name (Decision 40), and Space starts a spin (Decision 41). With a failed package, the four sections open and say why they are empty (Decision 38).

**Verify** Standard checks, with `consumer-verifier.spec.ts`. Replay a round and play the sample offline at both widths. Open each section with a tampered archive.

### Slice 26: Live tour

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Live tour](mockups/studio-redesign/26.html)

**Outcome** A tour step has one target, one card and one filled button.

**Changes for members** The step's target gets a white outline and everything else dims. The card is a product panel with End tour, Pause and time left, and a thin mint progress line. Next is the only filled button while a tour runs. The top bar says "Tour sandbox" where the save state is. On the phone, the card takes the dock's place and the page scrolls the target into view above it.

The slice covers:

- The card, spotlight, dim layer and virtual cursor in `tour/` (Decision 14).
- The stage's own action under the dim layer while a step shows.
- Step order, wording, timing and anchors are unchanged.

**Verify** Standard checks, with `studio-tour.spec.ts`, including its colour assertions for the card and the action ring. Play the live tour end to end at both widths, pause and resume it, and end it early. Focus and scroll return to where it started. With reduced motion, steps change without the cursor animation.

### Slice 27: Accounts and Operations

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3 and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

Mockup: [Account, Accounts and Operations](mockups/studio-redesign/27.html)

**Outcome** The account pages sit under the shell's top bar and use the shared panels and rows.

The slice covers:

- The gate, which is in `studio/`, renders Slice 3's top bar above each account page. Today it mounts them outside the shell.
- `accounts/` sits below `stage-kit/` and `studio/` in the layer table and imports neither. Its panels, rows, confirms and status icons come from the shared classes in `styles.css`.

**Changes for members** Accounts lists members as rows, with "Add member" as the one filled action. Selecting a member opens their actions and sessions in the inspector or a sheet (Decisions 33 and 34). Operations opens with an overall status, then shows its telemetry in shared panels with status icons, and long lists start short (Decisions 35 and 36). The top bar follows Decision 32.

**Verify** Standard checks, with `admin.spec.ts`, `admin-ops.spec.ts` and `auth.spec.ts`. Only a root account reaches Accounts and Operations. Back returns to the open game.

### Slice 28: Retire the old look

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 6, Slice 7, Slice 8, Slice 9, Slice 10, Slice 11, Slice 12, Slice 13, Slice 14, Slice 16, Slice 17, Slice 18, Slice 19, Slice 20, Slice 21, Slice 22, Slice 23, Slice 25, Slice 26 and Slice 27

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/474 (100feeaccb53beabe04d49b4f7a9c78ca47b82f1) on Dec 19, 2026.

**Outcome** No Studio stylesheet carries a colour, radius, text size or weight outside the token set, and a check keeps it that way.

The slice covers:

- Removing selectors, classes and one-off values that no redesigned screen uses.
- A unit test that fails when a Studio stylesheet declares a hex colour outside `styles.css`. Symbol art, theme-kit defaults and the landscape are listed exceptions.
- The style guide's final pass against the built product.

**Verify** Standard checks and the full browser suite in CI. The built CSS is smaller than before Slice 2, and the pull request records both sizes. One capture of every screen at both widths goes in the pull request. Check the whole journey in Firefox, on a physical phone and with a screen reader, and list anything still unchecked.

## Considered and set aside

- **Top stage tabs with merged header rows:** It recovers about 85px, not 150, and leaves Game's eight sections as a second tab row.
- **The landscape as a 32px sliver behind the stage header:** The art is kept for the product's edges.
- **The carousel on Home:** Revision 3 drew it as a tour card beside the games list. The owner prefers Home without it.
- **Forking a draft from a sweep point:** A second draft to track for something Undo already covers.
- **Another product's look:** Emotiona keeps its own identity.
- **A rendered HTML component sheet beside the style guide:** The owner chose Markdown only.
- **A gated Features slice in this plan:** The flow canvas gets its own brainstorm and plan (Decision 18).
- **One slice for the whole shell:** Navigation, the action slot with the inspector host, and the shared states are each testable alone, and one pull request would rewrite the shell and touch every stage.

## Risks

- **Collision with the retirement build:** Every code slice waits for the retirement slices that own its files, as listed above. If that plan changes a destination path, the slice follows the merged layout.
- **Other work in flight:** `saved-game-lifecycle/4` is in progress. It adds a visibility line to `studio/saved-history/history.tsx` and two dialogs to `dialogs.tsx`, and adds nothing to Home, so Slices 3 and 5 wait for it and Slice 23 does not. [Playtest animations Slice 4](playtest-cascade-animations.md) and [Artwork Slice 8](custom-symbol-artwork-theme-kit.md) touch `playtest/`, `verifier/` and `export/`. They rebase over Slices 20, 21, 24 and 25, or those slices rebase over them.
- **A mixed look for weeks:** Old stage bodies sit in the new shell until their slices land. Slice 2 converges colours first, and the stage slices can run in parallel to shorten the period.
- **Longer phone pages:** The 12px floor and 44px controls add height. The dock and sheets keep the main action and editing in reach, and each slice checks scroll length on a phone.
- **Tours break quietly:** A renamed or removed anchor makes a step wait and time out. The `data-tour` contract and `studio-tour.spec.ts` in every affected slice catch it.
- **Unchecked platforms:** The study checked Chromium only. Slices 3 and 28 check Firefox, a physical phone and a screen reader. iOS Safari is covered only by the owner's phone test.
- **Pages without a mockup:** Seven slices are gated on a mockup review. Until each passes, its pages keep today's layout on the new shell and tokens.
- **Rust in a styling plan:** Slice 23 adds a read-only field to the saved-games list, and Slice 13a extends generation progress, results and seed replay. Each runs the Rust checks and stays inside its stated limit.
