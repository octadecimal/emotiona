# Studio workspace and integration

**Status:** proposed

Part of the [Studio 1.x design](../studio-design/README.md). No work selected.

[Planning index](../plans.md) · [Integration and ownership](../studio-design/roadmap.md)

**Goal** Connect the six stages in one responsive workspace and prove the first complete journey.

## Why

The approved studies share selection and a utility panel. Integration needs one owner for navigation, state and the transition from existing games.

## Decisions

1. Use one freely navigable guided workspace. Optimization is optional. (2026-12-15)
2. Prove a small editable reel game through Targets, Generate, Analyze and Export early in 1.x. (2026-12-15)
3. Preserve original saves and public access during migration. (2026-12-15)

## Slices

### Slice 1: Workspace and history

- **Status:** proposed
- **Depends on:** studio-foundation/1

Mockup: [Workspace and history](mockups/studio-shell/1.html)

**Outcome** A fixture-backed shell owns routing and draft history (Decision 1).

**Test-only preview until studio-shell/3** The new workspace keeps context as you switch stages.

Use the existing React Studio, strict runtime decoders and scoped subscriptions. Keep selection, mode, layout and inspector distinct from math, draft history and job identity. Offer Game, Targets, Optimize, Generate, Analyze and Export with honest unavailable states, plus Inspector, Preview, Math, Issues and Jobs. Until Slice 3, restrict the new routes and fixture providers to test builds. Exclude them from released bundles and reject direct URLs. Keep the current Studio as the default. Quick start opens Targets with a valid editable example. Custom creation and templates open Game. Reopening restores the last stage. Keep these routes testable against the shared fixture.

**Verify** On desktop and phone navigate, collapse, restore focus and undo a grouped edit. Verify stale badges and selection persist. Recheck the current guided tour. Verify a release build cannot reach the test route by URL or flag.

### Slice 2: Round player

- **Status:** proposed
- **Depends on:** Slice 1, studio-foundation/3

**Outcome** Playback consumes shared events without recomputing wins (Decisions 1, 2).

**Test-only preview until studio-shell/3** Step through a round and inspect the award that changed its total.

Render visible grids, accepted positions, counters, intermediate awards and totals. Separate natural, selected, weighted, scenario and automatic playback sources through typed adapters. Mark forced grids. Provide keyboard stepping, speed, seeking, pause and reduced motion.

**Verify** Seek both directions over the golden trace. Restart, compare totals and reject missing events. Show one selected round without enabling network calls.

### Slice 3: First complete journey

- **Status:** proposed
- **Depends on:** studio-game/3, studio-game/5, studio-generation/4, studio-analysis/1, studio-export/3, studio-experiments/1

**Outcome** An editable game reaches a verified package without optimization (Decisions 1, 2).

**Changes for members** Try the complete workflow on a small game while existing games retain their original readers.

Expose only connected, service-backed stages behind an opt-in entry while preserving current routes. Never ship fixture providers. Use a small editable Lines game. Freeze a draft, change exact allocations, generate, inspect Overview, then download and replay. Keep advanced stages optional. Replace fixture adapters on this path. No fixture may satisfy a production check.

**Verify** Run Playwright desktop and phone against isolated data. Change a stop and a pay, undo, save, reconnect, verify mass and consumer totals. Exercise missing coverage, stale output and corrupt records. Smoke-test an existing public link.

### Slice 4: Migration and default entry

- **Status:** proposed
- **Depends on:** Slice 3, studio-foundation/4, studio-experiments/2, studio-game/7

**Outcome** Compatible copies open in the new workspace and legacy links remain readable (Decision 3).

**Changes for members** Open old results or make an editable copy and review any conversion gaps.

Route by stored version. Preview conversion, preserve account boundaries, require confirmation for a new copy and provide actionable unsupported states. Switch the default only after conversion, public link, rollback and recovery checks. Retain read-only archives. Keep the 0.x tour and help on their original versioned routes with the original sample until replacements are available. Roll back routing without rewriting saves.

**Verify** Exercise private drafts, public copies, revoked links, old runs and malformed data. After switching, launch all six legacy tour sections and open the matching help from a legacy link. Roll back and reopen both generations without overwrites.

### Slice 5: Guidance and full workflow

- **Status:** proposed
- **Depends on:** Slice 4, studio-optimize/4, studio-analysis/3, studio-experiments/3, studio-export/4, studio-features/4

**Outcome** The completed workflow and its help agree across stages (Decisions 1, 2).

**Changes for members** Follow the whole workflow and revisit previous results without silently changing them.

Connect remaining commands and status indicators. Refresh contextual help, examples and onboarding using isolated synthetic games. Keep a separate design for the future guided tour. Run all stages with a feature game, optional fitting and a saved fork. Ensure advanced grid actions also pass consumer parity.

**Verify** Compare a fitted candidate, undo, resume a paused run, inspect a feature, sweep a parameter and export the original result. Test refresh recovery, narrow layout, keyboard and reduced motion.
