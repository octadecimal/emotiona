# Planning map and handoff

[Master design](README.md) · [Studio and editors](game.md) · [Mathematics](math.md)

## Supersession and release boundary

The owner explicitly retired Unified Game Math on 15 December 2026. It entered history through [#150](https://github.com/octadecimal/emotiona/pull/150) at 12:51 Pacific. [#151](https://github.com/octadecimal/emotiona/pull/151) recorded a build selection. Neither that selection, its parallel schedule nor its merge permissions transfer to this design. Preserve useful tests and compatibility evidence after evaluating them against the new contracts.

| Earlier proposal | Replacement direction |
| --- | --- |
| Fixed payout shares determined by integer quotas divided by total seeds | Hierarchical probability allocations independent of population, with explicit diversity constraints |
| Per-line stake and changing stake conversions | Exact total-wager multiples for every award |
| A static grid with a limited evaluator | Deterministic whole rounds, composable rules, modes, triggers and state |
| One plan covering schema, UI and cutover | Shared vision, focused plans and separately verified slices |

The current application remains on 0.x. The first merged implementation change for the redesigned Studio starts 1.0.0. All ten planning areas grow incrementally across 1.x. There is no fixed final minor version or requirement for the whole workflow to be ready at 1.0.0. Before the change that advances the major version, verify that all five [0.x tour slices](../plans/interactive-tour.md) have merged on main and the application is still on 0.x. Finishing the tour alone does not advance the major version. Keep planning changes on 0.x. Use the [version calculator](../../scripts/release/history.ts) major marker on the first implementation squash subject. Subsequent features and fixes follow the [release history rules](../plans/release-history.md). Data formats evolve independently. No tag or deployment is part of this design.

## Approved rollout and first game

- Offer the new workspace as an opt-in preview as each editor becomes usable. The [preview contract](../plans/studio-shell.md#preview-contract) protects existing saves and public links. The first integrated journey connects already available editors. Switch the default only after migration checks.
- Start with editable 5×3 Lines using the highest qualifying award per enabled line, summed across lines. Include both broad ranges and exact payout targets. Keep scatter (studio-game/8) and Free Spins (studio-features/2) in later 1.x work.

## Proposals for review

- The default example catalog and landing routes belong to studio-shell/1.
- Propose independent library copies (studio-experiments/4). Set storage defaults from measured fixture sizes and available server capacity in studio-generation/2. Revisit them in studio-experiments/2.
- [Visual configuration slice 5](../plans/visual-configuration.md#slice-5-author-a-standalone-symbol-design-and-paytable) stays gated because it describes a separate, unlinked sketch for review or sharing. Studio-game/2 and studio-game/5 own executable symbol and paytable editing. They neither require nor authorize that sketch.

## Proposed seams

A versioned definition separates presentation metadata, stable mathematical identities, inherited inputs and resolved executable settings. Resolve and validate references, limits, constraints and expressions at boundaries. Surface structural errors before fitting. The deterministic execution core should work without Studio, database, network or optimizer. Given a resolved snapshot and random stream, emit typed events for round start, grid reveal, transformations, evaluated wins, applied awards, multiplier and counter changes, feature entry and exit, removals and refills, round completion. Check replay against independent fixtures. The math layer consumes the execution core. Workers manage immutable jobs, checkpoints and reusable evidence. Studio edits drafts and displays the same events as external consumers.

Migrate compatible legacy configurations one way into new copies. Preserve symbols, weights, strip origin, order, rules and paytables where convertible. Convert line units only with known stake semantics. Direct payout studies supply targets requiring new rules and feasibility checks. Report unsupported data. Archive historical outcomes with original provenance. No fabricated grid, reinterpretation under a new engine or indefinite legacy editing. Preserve access control, save consistency, sharing and copies.

## Plan ownership

Each plan owns the interfaces in its row. The dependency lists govern when work can start. The integration slices prove that separately tested parts work together.

| Area | Owns | Inputs and integration evidence |
| --- | --- | --- |
| 1. [Foundation](../plans/studio-foundation.md) | Definition, exact keys, RNG, deterministic execution, events, validators, versioning and migration | Existing saved data and replay fixtures. Contract tests, stable IDs and import errors |
| 2. [Studio](../plans/studio-shell.md) | Guided shell, responsive editors, parameter controls, inspector, player and navigation | Enable ready editors individually with real drafts. Verify shared selection, stale states and phone layouts |
| 3. [Game configuration](../plans/studio-game.md) | Sources, symbols, layouts, clustering, awards, path geometry and rule evaluation | Foundation and Studio. Test short wraps, locks, line conflicts and rule arithmetic |
| 4. [Features](../plans/studio-features.md) | Modes, inheritance, variables, triggers, structured behaviors, diagrams and traces | Game events and evaluation. Replay nested rounds, caps and last-spin retriggers |
| 5. [Targets](../plans/studio-targets.md) | Mix hierarchy, probability partitions, constraints, contribution editing and diagnostics | Exact keys, reachability and feature semantics. Show residuals and prove conservation |
| 6. [Optimization](../plans/studio-optimize.md) | Allowed parameters, algorithms, candidate comparison and local actions | Targets and evaluator. Demonstrate deterministic candidates respecting locks |
| 7. [Generation](../plans/studio-generation.md) | Worker lifecycle, discovery, pool fitting, weights, diversity, outcome library and live charts | Frozen definitions and plan. Test resume, exhaustion, replay, sampling and exact mass |
| 8. [Analysis](../plans/studio-analysis.md) | Natural and pool statistics, verification evidence, simulations, sessions and inspection | Execution traces and methods. Validate independent fixtures, labels and uncertainty |
| 9. [Experimentation](../plans/studio-experiments.md) | History UI, comparison, parameter sweeps, reusable templates, components and imports | Snapshot identity must exist before jobs. Confirm compatibility, retention and rollback |
| 10. [Export](../plans/studio-export.md) | Development and verified packages, event contracts and manifests | Define consumer needs with Foundation. [Verify serialized packages](math.md#required-checks-before-download), reject missing coverage and prove exact totals |

## Start and integration order

1. After the five tour merges, studio-foundation/1 owns the 1.0.0 transition and publishes the shared vectors. No later slice needs its own major marker for this transition.
2. Start canonical resolution (studio-foundation/2), the workspace (studio-shell/1) and the consumer reader (studio-export/1) independently against those vectors. Foundation owns versioned identifiers. Shell owns navigation and selection. Export owns the archive format.
3. With resolved identity, independent work can proceed on the engine, migration adapter, allocation ledger, persistent jobs and revision storage. Generation owns the job protocol and persists canonical input bytes so recovery does not depend on a named revision. Experiments owns saved revision access. Game owns win evaluation. Features owns mode state. Targets owns the frozen allocation. Optimization consumes that allocation without changing it.
4. Join execution and feasibility in studio-generation/1. Join search and durable storage in studio-generation/3. Analysis owns statistical definitions and grouped navigation. Experiment views register there. The package verifier reads the same run independently of the UI. Studio-features/5 extends the baseline hard stop to configurable maximum-win policies.
5. [First complete journey](../plans/studio-shell.md#slice-3-first-complete-journey) proves the early milestone. Migration and advanced workflow integration follow in studio-shell/4 and studio-shell/5. Keep synthetic fixtures separate from operator data.

## First integration milestone

All six workflow stages have been reviewed. Use the [study index](README.md#evidence-and-review-sequence) for approved interactions and the domain notes for the underlying rules.

For the approved early 1.x milestone, a designer can edit a small reel game, set an exact payout mix, generate a weighted pool, inspect its distribution and replay a verified exported round. Use the direct path from Targets to Generate. Add optimization and richer features against the same contracts. Verify that a missing payout blocks export and that a changed serialized award fails replay. This milestone can span several releases.

Carry the agreed 1× total wager, exact probabilities, replay identity and preservation of original saves into Foundation. Specify tie breaking, recursion, execution limits and the initial feature catalog with Game configuration and Features. Targets and Optimization own infeasibility diagnostics, scoring and budgets. Generation and Experimentation must settle retention and reuse against saved-game access rules. Export and Foundation should share a consumer fixture from the outset.

## Deferred deliberately

Consider a Sounds section or global sound toggle in user preferences for Studio feedback such as bucket completion chimes. Keep this separate from game configuration and playback controls.

Full Flow canvas and visual programming, customizable IDE layouts, inline spreadsheet editing, full reusable design profiles, scheduled studies and advanced multi-parameter experiment management, shared community libraries and dependency management, alternate wager modes and feature purchases, portable or browser execution, distributed compute, and full presentation authoring including animation, sound and playable game exports. Preserve extension points without making these prerequisites.
