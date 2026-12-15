# Emotiona Studio · 1.x master design

**Design checkpoint · 15 December 2026 · all six workflow stages reviewed**

Use this as the entry point for continuing design. The owner approved one product vision, ten focused planning areas and independently deliverable slices. This is a record of the brainstorm. The first implementation change starts 1.0.0. The full design spans 1.x with no fixed ending version. No build, merge or deployment is authorized by this record.

1. Read [Game and Studio](game.md) for authoring, the guided workflow and the Features boundary.
2. Read [Mathematics and execution](math.md) for constraints, outcomes, analysis and delivery.
3. Read [Planning map](roadmap.md) for ownership, prerequisites, overlap with existing work and open questions.
4. Review the [proposed first integration milestone](roadmap.md#first-integration-milestone) when sequencing the plans.

## Product direction

A designer can start with the experience they want, a handcrafted game or a mixture of the two. All paths open the same editable game. Start with a valid playable configuration. Keep the **planned payout mix** immediately accessible. A designer can go straight to targets and skip optimization.

A game describes what can actually occur. Optimize unlocked parameters toward the desired natural distribution, discover seeds that earn the requested outcomes, then select and weight a diverse pool. The planned mix has final authority over probabilities within what the rules permit. Every retained award must be earned by a replayable round. Never invent a grid to satisfy a quota.

Separate editing, game optimization, generation and pool optimization. Give everything useful defaults, allow inspection and progressively disclose control. The current product boundary ends with verified math and complete precomputed playable outcomes. Presentation belongs to the consuming application.

## Evidence and review sequence

These are self-contained, local HTML studies. Open them in a browser. Use **Reset sample** or reload to restore the fixture. They contain sample math and partial interactions. Later studies build on earlier ones. Use the named study for each decision. A chart, label, slider limit, sample count or sample algorithm alone does not establish a requirement.

| Study | What to try | Decision carried forward |
| --- | --- | --- |
| [01 · Shell](mockups/studio.html) | Compare From template with Quick start. Open and close the inspector. | Overall layout liked. Contextual landing is a working assumption. |
| [02 · Generate](mockups/generate.html) | Select a filling bucket, seek, pause and play. | Keep animated charts and visible progress. The chime control in early studies is superseded. |
| [03 · Editors](mockups/editors.html) | Follow Diamond from Symbols to Reels and Paytable. | Shared selection and inspector. Symbols table stays read-only. |
| [04 · Reel scrolling](mockups/reels-live.html) | Drag the slider through a cyclic boundary. | Live input while dragging. Coalesce frame updates if needed. |
| [05 · Mixed lengths](mockups/variable-reels.html) | Move the 6-stop strip beside 72, 100, 48 and 120-stop neighbors. | Independent lengths and positions. One-reel and linked movement. Add per-reel bounds and locks. |
| [06 · Paytable](mockups/paytable.html) | Lock an award, bound another, preview a steep progression and undo. | Inspector editing. Suggestions preserve locks. No inline editing yet. |
| [07 · Paylines and rules](mockups/paylines-rules.html) | Disable line 4 and test. Sample return changes from 29× to 4×. | Keep path authoring separate from rule evaluation. Test on a manual grid. |
| [08 · Features](mockups/features.html) | Award two spins and step through the last-spin retrigger. | Flow, Rules and Test share one definition. Save freeform graph authoring for later. |
| [09 · Targets](mockups/targets.html) | Edit 2× from 7% to 8%, inspect the amber changes and undo. | Valid edits apply immediately. One undo restores the entire gesture and rebalance. |
| [10 · Optimize](mockups/optimize.html) | Compare natural estimates, inspect a candidate, apply and undo. | Preserve convergence charts and explicit acceptance. |
| [11 · Priorities](mockups/optimize-priorities.html) | Switch from Basic to Advanced, raise Fewer edits and return to Basic. | Presets and sliders share settings. Live ranking leaves the game untouched. |
| [12 · Generate inspector](mockups/bucket-inspector.html) | Select 10× to explore pattern weights. Review a shortfall and extend the search. | Keep advanced weighting inside each exact payout. Separate replay from the job checkpoint. No sound control here. |
| [13 · Analyze](mockups/analyze.html) | Compare distributions, change metrics and replay sessions. | Keep Overview concise. |
| [14 · Analyze navigation](mockups/analysis-navigation.html) | Use B, the grouped list, to explore all nine views. | One navigation component, with no separate dropdown for advanced analysis. |
| [15 · Export](mockups/export.html) | Switch among three runs, expand checks, inspect files and step through the 5× round. | Always open on Readiness. Keep Package and Round replay directly accessible. |

## Design handoff

The visual reviews are complete. Preserve these studies as evidence in the ten focused plans under the [planning index](../plans.md). Resolve the remaining product decisions before selecting slices. The detailed Flow canvas gets its own later brainstorm.
