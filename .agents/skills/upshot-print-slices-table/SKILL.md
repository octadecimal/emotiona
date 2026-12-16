---
name: upshot-print-slices-table
description: Use when asked to print or refresh the indexed Markdown status table for Emotiona's selected Upshot slices.
---

# Print the selected slices

1. Identify the current remote `main` tip with a read-only remote query such as `git ls-remote origin refs/heads/main`. Use a clean checkout at that SHA for plan data. If one is unavailable, name the snapshot you used and say that it could not be verified as current. The [renderer](scripts/print-slices-table.mjs) reads the source checkout's pinned `npm run --silent upshot -- plans status --json`, including merged summaries. Run it from the repo root or pass `--repo` with the path of a separate source checkout.
2. Reconcile any recorded PRs and known slice threads with live evidence. Check that the PR belongs to the slice, distinguish an open implementation PR from the selection PR, and read CI against the current PR head. Use `Building` only with confirmed active slice work or an open implementation PR. Use `Merged` for a merged main summary or a confirmed merged implementation PR into main, even while the summary is catching up. A selection, branch, stale thread, old green check, or closed unmerged PR alone supplies neither status. Mention unavailable live evidence and cite sources for any overrides. Keep the report read-only, including Git, plans, PRs, and CI.
3. Run the renderer and paste its single Markdown table, counts, and wave explanation. To incorporate verified live evidence, pass `--evidence <file>` with a temporary JSON object such as `{"studio-foundation/1":"merged","studio-shell/1":"building"}`. Supply only confirmed observations. The renderer gives merged evidence precedence and recomputes direct dependency readiness across the table. Selected work with an unmerged prerequisite is `Waiting`. Available selected work without live work evidence is `Next`. Leave the nonbreaking spaces in status cells intact.

```sh
node .agents/skills/upshot-print-slices-table/scripts/print-slices-table.mjs
```

The [selection list](assets/selected-slices.txt) assigns indexes by line number. Its original 48 refs follow increasing prerequisite depth, then foundation, shell, game, features, targets, optimize, generation, analysis, experiments, and export, then numeric slice ID. When recording an authorized addition to this selection, append its ref to the list and preserve every existing line. Reporting reads that list as-is. The table shows direct slice prerequisites by index within the selection and by full ref for external slices. Open gates and free-text prerequisites also keep a slice waiting.

Run the [renderer tests](scripts/print-slices-table.test.mjs) with `node --test .agents/skills/upshot-print-slices-table/scripts/print-slices-table.test.mjs` after changes.
