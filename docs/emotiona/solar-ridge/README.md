# Emotiona Studio · Design handoff

**Initial design approved. Production is paused.** This packet captures the Solar Ridge study and the Midnight Valley guided demo. It can be read independently of the temporary preview.

## Start here

1. [Product specification](product.md) defines the one-game workflow, checks, deterministic math and three reference runs.
2. [Visual and interaction guide](style-guide.md) shows the reviewed Overview, Playback and tour screens, with layout, color, typography, accessibility and motion rules.
3. [Solar Ridge plan](../../plans/solar-ridge.md) guides implementation after authorization. The [historical implementation proposal](implementation-plan.md) records the original seven stages, ownership, contracts and verification.
4. [Reference data](reference/runs.json) supplies exact generator thresholds, counts, payout totals, fill points and shuffled seed samples. Use it to check an independent implementation.

## What to preserve

Open on Welcome. Give visitors a choice between creating a game, exploring the labeled Solar Ridge example and taking the isolated Midnight Valley tour. Generate opens Playback with Skip to end. Keep the chart-first Studio layout, seed inspection, tour-only flat pans and a scrolling landscape banner.

The key demonstration is a **5,442-seed shortfall**. Change the generator odds and test the same 110,000-draw budget. Compare candidate and retained results and replay the export. A search estimate alone cannot confirm the outcome.

## What still needs a decision

The product rules supersede older screenshot labels and the study’s direct entry into Solar Ridge. The proposed Rust service contract, session storage strategy, tooling and bundle format remain open. Confirm major choices before building. The historical proposal also describes read-only isolation for foreign imports and using the original run when experimenting after manual swaps.

Coordinate with the existing Nx and Cargo foundation. Keep infrastructure, authentication and deployment decisions with their respective owners. Hybrid layout, optional zoom and camera movement outside the tour are future options.
