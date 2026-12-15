# Planning map and handoff

[Master design](README.md) · [Studio and editors](game.md) · [Mathematics](math.md)

## Supersession and release boundary

The owner explicitly retired Unified Game Math on 15 December 2026. It entered history through [#150](https://github.com/octadecimal/emotiona/pull/150) at 12:51 Pacific. [#151](https://github.com/octadecimal/emotiona/pull/151) recorded a build selection. Neither that selection, its parallel schedule nor its merge permissions transfer to this design. Check actual branch and PR state before future planning. Preserve useful tests and compatibility evidence after evaluating them against the new contracts.

| Earlier proposal | Replacement direction |
| --- | --- |
| Fixed payout shares determined by integer quotas divided by total seeds | Hierarchical probability allocations independent of population, with explicit diversity constraints |
| Per-line stake and changing stake conversions | Exact total-wager multiples for every award |
| A static grid with a limited evaluator | Deterministic whole rounds, composable rules, modes, triggers and state |
| One plan covering schema, UI and cutover | Shared vision, focused plans and separately verified slices |

The owner considered the current iteration worthy of 1.0.0. Confirm the precise release boundary when finalizing. Keep the [0.x tour prerequisite](../plans/interactive-tour.md) intact. Do not assume 1.0.0 belongs to a schema change or name this redesign 2.0 without a decision. Data formats and application release numbers evolve separately. No tag or deployment is part of this design.

## Proposed seams

A versioned definition separates presentation metadata, stable mathematical identities, inherited inputs and resolved executable settings. Resolve and validate references, limits, constraints and expressions at boundaries. Surface structural errors before fitting. The deterministic execution core should work without Studio, database, network or optimizer. Given a resolved snapshot and random stream, emit typed events for round start, grid reveal, transformations, evaluated wins, applied awards, multiplier and counter changes, feature entry and exit, removals and refills, round completion. Check replay against independent fixtures. The math layer consumes the execution core. Workers manage immutable jobs, checkpoints and reusable evidence. Studio edits drafts and displays the same events as external consumers.

Migrate compatible legacy configurations one way into new copies. Preserve symbols, weights, strip origin, order, rules and paytables where convertible. Convert line units only with known stake semantics. Direct payout studies supply targets requiring new rules and feasibility checks. Report unsupported data. Archive historical outcomes with original provenance. No fabricated grid, reinterpretation under a new engine or indefinite legacy editing. Preserve access control, save consistency, sharing and copies.

## Proposed planning boundaries

These are ownership suggestions for later design, not a build schedule. Separate initial dependencies from integration checks in the actual plans.

| Area | Owns | Inputs and integration evidence |
| --- | --- | --- |
| 1. Foundation | Definition, exact keys, RNG, deterministic execution, events, validators, versioning and migration | Existing saved data and replay fixtures. Contract tests, stable IDs and import errors |
| 2. Studio | Guided shell, responsive editors, parameter controls, inspector, player and navigation | Start with agreed fixture contracts. Verify shared selection, stale states and phone layouts |
| 3. Game configuration | Sources, symbols, layouts, clustering, awards, path geometry and rule evaluation | Foundation and Studio. Test short wraps, locks, line conflicts and rule arithmetic |
| 4. Features | Modes, inheritance, variables, triggers, structured behaviors, diagrams and traces | Game events and evaluation. Replay nested rounds, caps and last-spin retriggers |
| 5. Targets | Mix hierarchy, probability partitions, constraints, contribution editing and diagnostics | Exact keys, reachability and feature semantics. Show residuals and prove conservation |
| 6. Optimization | Allowed parameters, algorithms, candidate comparison and local actions | Targets and evaluator. Demonstrate deterministic candidates respecting locks |
| 7. Generation | Worker lifecycle, discovery, pool fitting, weights, diversity, outcome library and live charts | Frozen definitions and plan. Test resume, exhaustion, replay, sampling and exact mass |
| 8. Analysis | Natural and pool statistics, verification evidence, simulations, sessions and inspection | Execution traces and methods. Validate independent fixtures, labels and uncertainty |
| 9. Experimentation | History UI, comparison, parameter sweeps, reusable templates, components and imports | Snapshot identity must exist before jobs. Confirm compatibility, retention and rollback |
| 10. Export | Development and verified packages, event contracts and manifests | Define consumer needs with Foundation. Round-trip examples, invalid data rejection and exact totals |

Build around useful vertical slices when planning. For example, one tiny deterministic game through targeting and export can expose contract errors early. Do not require all ten areas to finish before any end-to-end verification. Keep demo previews, anonymized fixtures and nonproduction data separate from saved games.

## Remaining decisions

All six workflow stages have been reviewed. Use the [study index](README.md#evidence-and-review-sequence) for approved interactions and the domain notes for the underlying rules.

- **Development export** — Decide what a consumer may do when a positive-probability payout has no retained outcome. The approved shortfall example has complete probability coverage.
- **Release** — Confirm which iteration receives 1.0.0 after the tour prerequisite and which milestones belong to the redesign.
- **Scope** — Agree the first end-to-end milestone and record dependencies between the ten areas. Keep implementation choices in their owning plans.

Carry the agreed 1× total wager, exact probabilities, replay identity and preservation of original saves into Foundation. Specify tie breaking, recursion, execution limits and the initial feature catalog with Game configuration and Features. Targets and Optimization own infeasibility diagnostics, scoring and budgets. Generation and Experimentation must settle retention and reuse against saved-game access rules. Export and Foundation should share a consumer fixture from the outset.

## Deferred deliberately

Consider a Sounds section or global sound toggle in user preferences for Studio feedback such as bucket completion chimes. Keep this separate from game configuration and playback controls.

Full Flow canvas and visual programming, customizable IDE layouts, inline spreadsheet editing, full reusable design profiles, scheduled studies and advanced multi-parameter experiment management, shared community libraries and dependency management, alternate wager modes and feature purchases, portable or browser execution, distributed compute, and full presentation authoring including animation, sound and playable game exports. Preserve extension points without making these prerequisites.
