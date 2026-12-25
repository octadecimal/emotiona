# Emotiona Studio · 1.x master design

**Design checkpoint · 15 December 2026 · all six workflow stages reviewed**

Use this as the entry point for continuing design. The owner approved one product vision, ten focused planning areas and independently deliverable slices. This is a record of the brainstorm. The first implementation change starts 1.0.0. The full design spans 1.x with no fixed ending version. No build, merge or deployment is authorized by this record.

1. Read [Game and Studio](game.md) for authoring, the guided workflow and the Features boundary.
2. Read [Mathematics and execution](math.md) for constraints, outcomes, analysis and delivery.
3. Read [Planning map](roadmap.md) for ownership, prerequisites, overlap with existing work and proposals for review.
4. Use the [approved first integration milestone](roadmap.md#first-integration-milestone) when sequencing the plans.
5. Build screens from the [style guide](style-guide.md). It holds the design rules, colour and type roles, components and shared states of the [Studio redesign](../../plans/studio-redesign.md).

## Product direction

A designer can start with the experience they want, a handcrafted game or a mixture of the two. All paths open the same editable game. Start with a valid playable configuration. Keep the **planned payout mix** immediately accessible. A designer can go straight to targets and skip optimization.

A game describes what can actually occur. Optimize unlocked parameters toward the desired natural distribution, discover seeds that earn the requested outcomes, then select and weight a diverse pool. The planned mix has final authority over probabilities within what the rules permit. Every retained award must be earned by a replayable round. Never invent a grid to satisfy a quota.

Separate editing, game optimization, generation and pool optimization. Give everything useful defaults, allow inspection and progressively disclose control. The current product boundary ends with verified math and complete precomputed playable outcomes. Presentation belongs to the consuming application.

## Evidence and review sequence

Open the linked HTML studies in a browser. Use **Reset sample** or reload to restore the fixture. They contain sample math and partial interactions. Later studies build on earlier ones. For retired studies, follow the linked slice summary. Their sample data, counts and algorithms alone do not establish a requirement. An approved mockup does set the visual design; follow [approved mockups](../../../AGENTS.md#approved-mockups).

| Study | What to try | Decision carried forward |
| --- | --- | --- |
| [01 · Shell](../../plans/studio-shell.md#slice-1-workspace-and-history) | Read the delivered workspace and history summary. | Keep contextual landing, shared selection and grouped undo. |
| [02 · Generate](../../plans/studio-generation.md#slice-4-live-generation) | Select a filling bucket, seek, pause playback and pause the live job. | Keep animated charts, visible progress and independent playback controls. |
| [03 · Editors](../../plans/studio-game.md#slice-2-symbols-and-parameter-inspector) | Follow Diamond from Symbols to its reel and paytable references. | Shared selection and inspector. Symbols table stays read-only. |
| [04 · Reel scrolling](../../plans/studio-game.md#slice-3-live-reel-manipulation) | Drag through a cyclic boundary in Reels. | Update the visible rows live and keep viewing offsets outside game math. |
| [05 · Mixed lengths](../../plans/studio-game.md#slice-4-mixed-lengths-and-constraints) | Move the 6-stop strip beside 72, 100, 48 and 120-stop neighbors. | Independent lengths and positions. One-reel and linked movement. Add per-reel bounds and locks. |
| [06 · Paytable](../../plans/studio-game.md#slice-5-paytable-authoring) | Lock an award, bound another, preview a steep progression and undo. | Inspector editing. Suggestions preserve locks. No inline editing yet. |
| [07 · Paylines and rules](../../plans/studio-game.md#slice-6-paths-and-scenario-testing) | Disable line 4 and test the same painted grid. The Studio preview return changes from 26× to 1×. | Keep path authoring separate from rule evaluation. Test on a manual grid. |
| [08 · Features](../../plans/studio-features.md#slice-3-structured-feature-editor) | Award two spins and step through the last-spin retrigger. In [Grid Effects](../../plans/studio-features.md#slice-4-grid-effects-and-respins), follow a held cell across a respin and inspect the cells refilled by a cascade. | Flow, Rules and Test share one definition. Save freeform graph authoring for later. |
| [09 · Targets](../../plans/studio-targets.md#slice-2-live-mix-editor) | Edit 2× from 7% to 8%, inspect the amber changes and undo. | Valid edits apply immediately. One undo restores the entire gesture and rebalance. |
| [10 · Optimize](../../plans/studio-optimize.md#slice-2-comparison-and-adoption) | Compare natural estimates, inspect a candidate, apply and undo. | Preserve convergence charts and explicit acceptance. |
| [11 · Priorities](../../plans/studio-optimize.md#slice-3-priority-controls) | Switch from Basic to Advanced, raise Fewer edits and return to Basic. | Presets and sliders share settings. Live ranking leaves the game untouched. |
| [Arrangement and distribution fitting](../../plans/studio-optimize.md#slice-4-arrangement-and-distribution-fitting) | Fit a constrained short reel or an explicit Free Spins cell-weight override, then apply and undo the change. | Compare sampled complete rounds and preserve game settings outside the chosen scope. |
| [12 · Generate inspector](../../plans/studio-generation.md#slice-5-conditional-weight-inspector) | Inspect an exact payout, pin a conditional share and save the new result. | Preserve payout chance and count diversity independently of weight. |
| [13 · Analyze](../../plans/studio-analysis.md#slice-1-overview-and-distribution) | Compare distributions, change metrics and inspect exact returns. | Keep Overview concise. |
| [14 · Analyze navigation](math.md#analyze-experiment-and-deliver) | Use the grouped list to explore the available views. | One navigation component, with no separate dropdown for advanced analysis. |
| [15 · Export](math.md#export-review) | Switch retained runs, expand checks, inspect package files and step through a round. | Always open on Readiness. Keep Package and Round replay directly accessible. |

## Superseded by the redesign

The [Studio redesign](../../plans/studio-redesign.md#supersedes) replaces these decisions from the studies and earlier plans. The rest of each decision stands.

- **Shell and navigation:** Top stage tabs, section tab rows and the bottom status bar give way to a rail, stage header and phone bars. The landscape band leaves the stages.
- **Single inspector rail (visual fidelity):** It stays, 320px wide with tabs.
- **Sign-in showcase and tour card:** The carousel is on sign-in only. Studio home keeps a still tour card. Tour steps stay, with a new card and spotlight. Names and wording follow the [tour guide](guided-tour.md#names).
- **Generate and Optimize (02, 10):** The zero-scroll cockpit layouts are replaced. The filling vessels, seed matrix, algorithm and telemetry stay. Optimize tuning moves to an inspector tab once a run exists.
- **Playtest:** It loses its own header and uses the shell.
- **Analyze (13, 14):** Series take the range’s hue instead of violet, amber and mint. The grouped section list moves into the rail.
- **Export (15) and verifier:** Export still opens on Readiness, and the download and its options move there from Package. The verifier result becomes five sections.
- **Preferences, Tour and version:** Preferences and the version open from the game menu, account menu and the phone’s More sheet. Tour is its own button in the desktop top bar and the phone account bar, and a row in More.

## Design handoff

The visual reviews are complete. Use the [planning index](../../plans.md) to open the ten proposed plans. When a study retires with its slice, replace its link here with the merged slice summary. The detailed Flow canvas gets its own later brainstorm.
