# Studio desktop UX and visual critique

Reviewed 20 December 2026 against the running app at `e71ebbd2` (main), not the mockups.
Game used: the Orchard Free Spins template, saved, optimized (Quick), generated (Standard), analyzed and exported.
Widths: 1440×900 for everything, plus 1920×1080 and 1280×720 for Game, Targets, Optimize and Generate.
Screenshots are in `shots/` beside this file; each finding names the ones that show it.

Priority: **P1** breaks or confuses a journey, **P2** hurts clarity or consistency, **P3** is polish.
Rule numbers refer to `docs/studio-design/style-guide.md`.

Not reviewed: phone widths, the live tour while playing, Accounts, the offline verifier, keyboard-only use, and the 243 Ways, Cascade, Cluster and Hold & Spin templates.

## What already works

Keep these as the reference for the rest.

- **Export › Readiness** (`60-export`): one verdict, three figures, a list of checks, one mint action. The clearest screen in the app.
- **Analyze › Overview and Distribution** (`51-an-overview`, `51-an-distribution`): chart, table and inspector agree, and the header has one obvious next step.
- **Targets › Payout mix** (`20-targets`): the two stacked bars and the table read well together.
- **The rail**: stage numbers, ticks and nested sections are easy to follow.
- **Preferences** (`73-preferences`): its segmented controls are the correct, canonical style.

## Cross-cutting findings

### X1 · P1 · Quiet buttons read as plain text

The quiet button has no fill, border or icon, so it looks like a caption. Several of these are the only way to do something.

| Where | Button | Shot |
| --- | --- | --- |
| Game › Features | Enable Grid Effects, Enable Hold & Spin | `11-features`, `12-features-scrolled` |
| Game › Reels inspector | Next Cherry | `11-reels` |
| Optimize header | Run again | `33-optimize-done` |
| Generate header | Budget ▾ | `40-generate` |
| Generate › Weights tab | Open Run console | `44-generate-insp-weights` |
| Analyze › Compare runs inspector | Open Parameter sweep | `51-an-compare-runs` |
| Export › Readiness | Inspect package → | `60-export` |
| Playtest header | New seed | `70-playtest-spun` |
| Home | Quick start, and Open on a game row | `01-home-full`, `74-home-actions` |
| Saved history | Refresh run history | `72-saved-history` |

Fix: a quiet button that stands alone becomes a secondary button. Keep quiet only inside a toolbar or beside a secondary button, and give it a leading or trailing icon there.

### X2 · P1 · At least six looks for "pick one of these"

The style guide defines one segmented control: a well, the chosen segment raised with a mint bottom edge. That is what Preferences and Reels › "One reel / Move together" use. Everything below differs:

- Paylines › Selected / All / Coverage: chosen segment has a mint-tinted fill (`11-paylines`).
- Features inspector › Minimum Stars, Trigger timing: mint-tinted chips. Rule 3 says mint is never a toggle fill (`11-features`).
- Features › Flow / Rules / Test: the chosen tab is the dim one, so it reads as disabled (`11-features`).
- Theme › Symbol frame, Badge style, Artwork fit: separate secondary buttons with an underline (`11-theme`).
- Optimize inspector › strategy, budget and priority: cards with a white outline (`30-optimize`).
- Targets inspector › Chance / RTP share: one plain label and one outlined box, and it is unclear which is chosen (`21-targets-row`).

Inspector sub-tabs have four looks of their own: pills (Generate), underline (Analyze › Range), a boxed pair with underline (Sessions, Export, PAR sheet), and a boxed pair without (Optimize).

Fix: one `Segmented` component and one inspector sub-tab component, used everywhere. Option cards with a second line (budget presets) may stay cards, but should take the same selected treatment.

### X3 · P2 · Mint is used outside "the next step"

- Features has a full-width mint **Test round →** in the page body while the header already has a mint Continue (`11-features`). Make it secondary and normal width.
- Targets › Feasibility prints all three results in mint text, including the blocker "Export is blocked by missing seed coverage" (`21-targets-feasible`). Use status rows (Rule 3a): tick, attention or failed icon, neutral text.
- PAR sheet inspector › "Verified Run" is a mint heading (`62-ex-par-sheet`). Use the good chip.
- Generate › BEST HIT and MAX TARGET tiles are amber-filled though nothing needs attention (`43-generate-done-scrolled`). Amber means changed or needs action.

### X4 · P2 · RTP and hit rate are repeated up to four times on one screen

On Targets they appear in the rail ("Targets 96%"), the rail footer, the stat cards and the page subtitle. On Symbols the inspector's Game summary repeats them again as two large cards (`11-symbols`). Keep the rail footer as the one persistent place and drop the inspector cards.

The inspector's "Game summary" also has two different layouts: a chevron list on Overview (`10-overview`) and cards plus a plain list on Symbols (`11-symbols`). Use one.

### X5 · P2 · Wide screens stretch instead of using the room

At 1920 the default "full width" layout pulls Targets' table columns about 700px apart and leaves the bottom half of the screen empty (`80-1920-targets`). The same happens on Symbols, Paytable and Analyze tables.

Fix: cap table and form panels at about 1100px, and at 1600px and wider place secondary panels beside the main one. For Targets: mix table on the left, presets and feasibility on the right. For Symbols: table left, share bar and notes right.

### X6 · P2 · The inspector scrolls while the page beside it is half empty

At 1440×900 the Paytable inspector runs off the bottom (`11-paytable`) and so does Win rules (`11-win-rules`), while the workspace has 250 to 400px of empty canvas under its last panel. Move rarely used settings (optimizer control, cell increment, match type, priority) behind one "Advanced" disclosure, closed by default, so the common controls fit without scrolling.

### X7 · P2 · Loose text sits between and under panels

- A footer line such as "5×3 cyclic Lines · 5 reels · 5 enabled paylines" repeats the subtitle under Reels, Paytable and Features.
- Optimize has "Ready to evolve" above the cards and a three-part line "Prioritize RTP · Top 8 finalists verify on 16,384 holdout rounds · Apply gated on holdout" floating between panels (`30-optimize`).
- Analyze breakdown pages end with two footnote paragraphs on the bare canvas (`51-an-symbols-lines`).
- Features shows a raw "Math hash f9eabe31…" row on the canvas (`12-features-scrolled`).
- Export pages end with "This run matches the current game and payout plan." in its own bordered box, and PAR sheet stacks three such one-line boxes (`62-ex-par-sheet`).

Fix: delete the duplicate footers, and move the rest into the header as a chip or into the footer of the panel they describe.

### X8 · P2 · Internal terms and identifiers are on the surface

- Optimize: "Genetic (GA)", "Lattice (BFS)", "54 genes", "16×16 · 256r", "FS Wt", "excl. w/ counts", "Custom GA & holdout knobs", "Apply gated on holdout".
- A run's only name is its hash ("384dec58") in every Run selector and in Saved results.
- Features shows a "Scoped state" disclosure and the math hash. Optimize shows a sha256 chip.
- Saved history lists raw byte counts and quotas (see J6).

Fix: plain labels with the technical term in a tooltip ("Evolve (genetic)", "Step search", "54 adjustable values", "Free Spins weights"). Name runs by time and budget, for example "Today 12:04 · Standard · 2,048 rounds", with the hash in the inspector's run details. Put hashes behind one "Details" disclosure.

### X9 · P2 · The header's "Base game" select has no label

It is a native select with no caption on every Game section (`11-symbols`), and on a game with one mode it is shown disabled (`02-new-game`). Label it "Mode", use the segmented control when there are two or three modes, and hide it when there is one.

### X10 · P2 · Stage ticks record visits, not state

Running an optimization without applying leaves Optimize as "3", though later stages are ticked. After reopening the saved game, Game and Targets show numbers again while Generate is ticked (`70-playtest`, `80-1920-targets`). A tick should mean the stage's work exists. Optimize should show "skipped" or a dash once the user has moved past it.

### X11 · P3 · Small type inconsistencies

- Eyebrows differ: "GENERATE A SET" (Paylines) and Optimize's inspector headings are larger with wider tracking than "PAYS" or "CONTENTS".
- Generate's stat tiles (SPEED, KEEP RATE) use 13px caps labels instead of the 12px label role.
- "Custom Artwork", "Wager Modes" and "Grid Effects" are title case where every other heading is sentence case.
- Analyze figures carry a dotted underline to signal a tooltip (`51-an-features`). It reads as a link or a spelling mark. Use an info icon or nothing.

### X12 · P3 · Sections are not in the URL

Moving between sections never changes the address, so a link or the Back button can only reach a stage. Add the section to the query string.

## Journeys

### J1 · P1 · A reopened game hides its result

Open a saved game that already has a result and go to Generate. The page shows "0 / 10,000 · Ready to discover" with a mint **Start search**. The existing result is a small "Result 384dec58" chip at the bottom of the inspector's Run tab, and Analyze and Export stay locked until you find and click it (`45-generate-run-tab`).

Fix: select the latest retained result automatically when a game opens. Show saved results in the main column as rows. The primary action becomes "Analyze result" and searching again becomes secondary.

### J2 · P1 · "Search complete" looks like a failure

The search finishes in under a second, but the header reads "6,653 / 10,000 · Search complete" with the bar stopped at two thirds, and the vessels keep animating for about 14 seconds with "Filling" chips (`42-generate-running`, `43-generate-done`). It reads as a run that stopped early or is still going.

Fix: when the search ends early because every bucket is full, say so ("Complete · every bucket filled after 6,653 seeds") and fill the bar. Label the animation as a replay ("Replaying discovery · 0:07 / 0:14") and offer Skip beside it.

Also in Generate:
- The transport buttons use coloured emoji-style glyphs (⏮ ⏭ 🔔) beside line icons everywhere else.
- Budget preset cards wrap to three lines: "Thorough 100,000 · 10,000 cap" (`45-generate-run-tab`). Shorten to "100k seeds · keep 10k".
- The bucket inspector's "Seeds 845 Grids 842 / Patterns 1 Experiences 842" block is cramped. Make it four ordinary rows.

### J3 · P1 · A starter template opens with warnings

Orchard Free Spins shows "2 rows need attention" in Paytable before the user has changed anything (`11-paytable`). Fix the template's bounds so every starter opens clean.

### J4 · P1 · "New game" gives no choice

The mint **New game** button creates "Orchard Lines" immediately, while eight templates sit lower on the same page (`01-home-full`, `02-new-game`). Have it open a chooser with the templates and a blank game, and ask for a name.

### J5 · P2 · Home

- With no games, a 265px empty panel pushes templates down. Lead with the templates when the list is empty.
- "Verify an archive offline" has the same weight as New game. Move it to the footer or the account menu.
- "Development" in the top bar is unexplained.
- Template cards have no picture and no hover affordance, and their kind chips look clickable. Add a small grid thumbnail.
- With a saved game, the table is squeezed beside the tour card. "Open" is plain text sitting lower than the "…" button next to it (`74-home-actions`). Make the whole row the open target and drop the word.
- The actions popover stacks four outlined buttons. Use menu items, with Delete in the danger colour.
- "Personal library" is an unstyled disclosure triangle between two sections.

### J6 · P1 · Saved history is the roughest surface

It opens inside the game menu as an 830px-tall popover (`72-saved-history`). It mixes menu items, draft history, a "Personal library" button, named revisions and run history. It shows "1,417,961 byte measured · 3,785,936 byte reserved" and account quotas as body text. "Name revision" sits disabled beside its field, and there is an empty gap under "Delete permanently".

Fix: keep the menu a menu. Open Saved history as a dialog or an inspector tab with three labelled sections (Draft steps, Named revisions, Runs), each a row list. Move storage figures into a "Storage" details line with human units.

### J7 · P2 · Help is not help

The "?" button opens "Live tour" plus a second copy of the stage and section list (`13-help`). It covers the Continue button. Either rename it to Tour, or give it real content for the current section. Drop the duplicate navigation.

### J8 · P2 · Feasibility is easy to miss

Feasibility decides whether Generate can succeed, but "Check feasibility" is a secondary button in the last panel (`20-targets`). Run it automatically after edits settle, and show the result as a chip beside "Continue to Generate".

Also in Targets:
- Volatility presets read "Low 44%" with no hint of what the percentage is.
- The lock icons at the end of two rows have no column heading.
- "Whole round" and "View feature contributions" sit together, but one is a filter and the other navigates.
- The inspector's "Lock chance [Free]" is a button that reads as a value. Use the toggle.

### J9 · P2 · Optimize is the densest screen before anything has happened

Before a run it shows four empty stat cards, two empty charts, an empty table, a disabled playback row and a "genome" grid (`30-optimize`). Show a short empty state instead: what may change, the budget, and Run. Reveal charts and table when the run starts.

After a run:
- The playback row (Jump to baseline, 1×, Jump to end, Chimes) floats between panels. Put it in the Fitness panel beside the scrubber.
- The inspector's "Champion A · Holdout verified" card wraps under its hash chip (`33-optimize-done`).

### J10 · P2 · Game › Overview repeats the rail

The page is one large grid, and the inspector lists the same seven sections the rail shows directly beside it (`10-overview`). Make Overview a summary: key figures, anything that needs attention, and the next step. Or remove it and open on Symbols.

### J11 · P2 · I could not find how to add or remove a symbol

Symbols is a read-only table with no Add button (`11-symbols`). If adding is supported, put "Add symbol" in the panel header. If it is not, say so in the panel.

### J12 · P3 · Smaller journey snags

- The inspector's Preview tab stays chosen when you change stage, so Targets opens beside a small unlabelled grid (`20-targets`). Return to Inspector on a stage change.
- Round replay opens on event 1 with a grid of dots (`62-ex-round-replay`). Open on "Grid revealed".
- For this game the Natural column and legend entry are all dashes across Analyze (`51-an-overview`). Hide them when natural figures do not apply.
- Sessions and Convergence stretch the Seed field to about 470px (`51-an-sessions`). Cap it at 160px.
- Compare runs' disabled "Compare" looks like a secondary button, so the page seems to have no primary action (`51-an-compare-runs`).
- PAR sheet's inspector stacks four full-width download buttons (`62-ex-par-sheet`). Use one "Download" menu.
- In Playtest, Space did nothing while focus was on a rail button. Check that Space spins unless a text field has focus.

## Screen nitpicks (P3)

**Reels** (`11-reels`)
- "Rebuild this reel" touches the Strip length field above it.
- The inspector shows two selections, "Reel 1" and "Cherry", with no visual break. Separate them with a heading.
- Composition repeats "all six symbols" on every row. Drop the column.

**Paytable** (`11-paytable`)
- The inspector mixes label-left rows (Award, Lock, Bounds, Step) with label-above fields below. Pick one.
- "Cell increment ×" reads as a typo. Use "Cell increment (×)".
- "Apply to row" is disabled with no reason given.

**Paylines** (`11-paylines`)
- Duplicate / Mirror / Remove touch the "Line coverage" heading beneath them.
- Remove is not styled as destructive.
- The chosen row has a full mint outline. Rule 6 uses a raised row with a mint left edge.
- The Status column says "On" as text. A toggle would save a trip to the inspector.

**Win rules** (`11-win-rules`)
- "Rule settings / Matches" touch the rule header beneath them.
- "On the test grid", "Active lines" and "Awards" are indented 12px more than the fields around them, with about 40px between them.
- At the bottom a checkbox renders above its label instead of beside it.

**Features** (`12-features-scrolled`)
- Ante Bet and Buy Bonus use a checkbox-plus-"Off" button. Use the toggle switch.
- "Disable Free Spins" is a secondary button beside the quiet "Enable Hold & Spin". The destructive one is the more prominent.

**Theme** (`11-theme`)
- Swatches for dark colours look like empty checkboxes. Give swatches a lighter outline and make them 14px.
- The preview strip is small with dead space on both sides. Let it fill the panel.
- Option rows put their controls about 500px from their labels.

**Symbols** (`11-symbols`)
- The "Share of reel stops" bar has no legend or hover labels.

**Feature contributions** (`22-feature-contrib`)
- The Share of RTP bar is one grey block. Colour the modes as the table swatches do.

**Analyze inspector** (`51-an-overview`)
- "Heaviest rounds" rows are misaligned: the first has no play button, so its columns shift.

## Suggested order

1. Shared components: X1, X2, X3. Most screens improve at once.
2. Journeys: J1, J2, J4, J6, then J3.
3. Optimize: J9 with X8.
4. Inspector spacing and the screen nitpicks, one stage at a time.
5. Wide layout: X5 and X6.
6. The rest of the P2 and P3 items.
