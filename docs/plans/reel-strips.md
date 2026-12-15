# Reel-strip authoring

**Status:** proposed

This plan adds an executable reel model to Emotiona Studio. The existing batch finishes its current slices before starting any of this work.

[Planning index](../plans.md) · [Independent-symbol model](symbol-model.md) · [Saved games](saved-games.md)

**Goal** An author can edit ordered reels, see how adjacency changes the math, use those reels to generate and verify a retained pool, and reopen or share the work without losing its history.

## Why

The current symbol model draws each cell independently from one set of weights. A strip lets an author control which symbols appear together within a reel window. The order of the stops can change hits and the payout distribution even when the symbols on each reel are unchanged. This makes the strip editor the source of the math used throughout Studio.

## Decisions

1. On 2026-12-15, the owner chose full reel-strip authoring as a core Studio feature and requested a complete plan, beyond the proposed test board.
2. On 2026-12-15, the owner authorized the plan to merge on green after adversarial review. The existing Emotiona batch owns implementation after completing its current slices. Every slice in this plan may merge on green.

## Proposed product

- Offer **Reel strips** beside the fixed-payout and independent-symbol models in personal games. Start with a labeled 5×3 Lines starter and an editable strip per column. Support the current Lines directions and Any Pays on a fixed rectangular grid, including the existing symbol art, awards and visual payline editing. Keep each model's draft and submitted history. Use explicit starter and resize actions. Switching models restores that model's draft.
- Show numbered vertical strips, the wrap seam, and the selected visible window on each reel. Link the windows to a static full-grid preview and optionally highlight one selected payline. The author can move the window, see matching symbols and award components, and inspect the chosen stop. These controls change preview state only. Actual seed detail shows the immutable strips, stop indices, grid and awarded rules from that run.
- Edit with same-reel drag reorder or equivalent Move controls, including by keyboard and touch. Insert, replace and delete stops explicitly using the symbol palette. Keep per-reel counts and percentages visible. Show adjacency across the wrap seam. Prevent removal of a symbol still referenced by stops and identify the reels to repair. Provide undo and redo for local editing. Treat a resize and any resulting reel or path changes as one reviewed, reversible edit. Preserve the shared symbol and payline rules for the dimensions that remain valid.
- At phone widths show one editable strip at a time, with a reel selector and the full grid still visible. Keep a reachable active stop, focus after edits, and screen-reader announcements for changes in order. Scroll within each strip as needed. The geometry and preview operate with reduced motion and without dragging.
- Compare the current draft forecast with the last applied reel draft or an explicitly pinned valid forecast. Show candidate RTP, hit rate, full payout distribution and, for Lines, the probability of two or more lines paying together. Identify the exact and estimated figures and their source drafts. Clear or explicitly mark stale results through edits or errors. Coalesce completed edits, cancel superseded work and bind responses to the exact math input, editor instance and request. Window movement and presentation edits need no forecast. Show the quota and supply consequences before applying. Require explicit reconciliation when an edit changes the exact payout keys.
- Allow ordinary generation, recovery, Playback, seed inspection, safe swaps and undo, Checks, export, replay, Compare and saved-game access. Open a prior run under its submitted reel order. Show compared strip changes and compare aggregate results by exact return. A shared seed can resolve to a different grid or payout. Public readers see completed accessible runs. Copies are independent.
- Offer a distinct **Optimize strip order** action to find same-count rearrangements under fixed quotas and run settings. Show the changed stops, limiting payout, candidate forecast and estimated fill. The author must generate a separate run to measure the result. An unchanged source is a valid result.

## Proposed math and contract

### Stops and identity

Use a closed engine-3 reel tuple, its own schema, API dispatch, stream domains and run fingerprint domain. Keep the existing fixed-payout and independent-symbol tuples, routes, fingerprints and results readable and unchanged. Reuse their stable symbol IDs, rule semantics and exact return representation. There are no symbol weights in the reel tuple. Provide no implicit conversion between models.

Each column has its own circular, explicitly ordered array of symbol IDs. Stops within a reel are equally likely and each reel draws independently. The selected stop is the top row. Row `r` uses `strip[(stop + r) mod length]`. Stop zero is meaningful. Rotation preserves the distribution and may change the grid associated with each seed. Preserve order and origin in canonical inputs. Presentation and manual window selection stay outside math identity. Validate each expanded strip against the symbol table and reject invalid lengths, indexed references, arithmetic overflow and unsupported tuples.

Start the admission study with the v2 geometry bounds and a ceiling of 256 stops per reel, with length at least the row count. Unequal lengths and symbols absent from a reel are valid. Slice 1 may lower proposed ceilings using measured evidence before Slice 2 freezes the contract. A compact encoding may use one byte per stop into a canonical symbol table with explicit reel boundaries. The wire shape must have one validated meaning and must preserve exact order. Budget encoded bytes, including array and JSON overhead, against the existing service and replay ceilings.

Pin every draw and forecast to a stream revision. Use a domain-separated counter lane per reel, indexed by seed and reel, with pinned byte order and bounded unbiased selection against the length. Use existing tested unbiased-selection primitives where suitable. Exhausting the retry bound is a typed failure. Separate generation, ordinary forecast, search trials and retained shuffling. Reopen a seed directly from its spec and seed ID. Verify stable stop vectors independently in Rust and TypeScript without treating a client preview as the authoritative draw.

### Forecast and selection

Evaluate all rules on the same generated grid. Retain exact rational return keys, stake and tie rules from the shared evaluator. Exact joint distributions can enumerate tuples of distinct reel windows with multiplicities under deterministic state and work ceilings. For Any Pays, also evaluate whether bounded convolution of complete symbol-count vectors can cover more exact cases. Otherwise sample whole grids using a fixed method, deterministic sample size and stream revision. Preserve the count and method of an estimate. Keys absent from samples are unseen unless proven impossible. Apply the existing supported-quota policy explicitly and surface why an unobserved positive quota cannot be planned. Return a typed limit error when the admission or retry bounds prevent calculation.

Calculate candidate expected RTP exactly in both modes, separately from sampled distribution and generated results. In Lines, one path sees one uniformly sampled row per reel, so that path sees the reel marginals independently. Generalize the full line-award expectation to distinct per-reel symbol frequencies, including the joint two-edge calculation and highest matching tier and tie rules for Both. Then sum across lines with their stake divisor. This preserves Lines expected RTP for same-count reorderings. Payout distribution and hit rate still depend on joint line outcomes. For Any Pays, convolve each symbol's visible-count distribution across the reels, apply its highest tier, then sum those expectations. Reordering can change expected RTP in this mode. Use the full joint distribution or a separate proven test for always-paying claims. The independent-cell capacity shortcut and multinomial masses do not apply.

Show old and new forecast methods side by side. Use common sampled stops for same-length comparisons whenever both forecasts use the same ordinary method and revision. Label any delta that includes an estimate. Exact zero mass and sampled zero observations have different meanings. Apply the existing bounded quota fitter to the verified payout-key distribution, without substituting independent-symbol marginals. Use the same metrics, allocation and checks for forecast, planning, generation and replay. Retain the earliest qualifying seeds per quota, preserve draw order separately from shuffled retained order, and retain short runs for diagnosis.

### Run history and frozen variants

Record the exact submitted reel math, expanded paths, algorithm revisions, plan provenance, quota basis and ordered edits in versioned immutable snapshots. Replay rebuilds from the bundle alone, verifies math and retained order, and commits state only after successful verification. Equal-return swaps use exact amounts, preserve source Playback and remain replayable in order. A strip edit creates a draft and a newly generated run, while an existing run keeps its original spec.

For optimization, pin a bounded deterministic set of same-reel, unequal-symbol swaps. Include the source, use the same trial stop positions across candidates, deduplicate equal proposals and break ties stably. Keep length and counts per reel, rules, targets, original fitted variance and quotas, start seed, pool size and budget fixed. Score contenders by worst positive quota divided by its estimated probability. Reject candidates that fail ordinary method support. Recheck ranked finalists with the ordinary method and keep the source unless there is strict improvement. Keep the original strips and the frozen fit basis through chained variants. A normal math edit leaves that basis and requires a fresh fit or explicit quota reconciliation.

### Reference fixture

Use three four-stop reels and two visible rows. In Lines, the two straight paths each pay 8× on three As, with one stake per line. Starting with `AABB` on each reel, the 64 stop tuples include 14 single-line wins and one double win. Reorder just the middle reel to `ABAB`. The result has 16 single-line wins and no double wins. Expected RTP remains 100% while hit rate changes from 15/64 to 16/64. As an Any Pays fixture, pay 1× for three or more As. The same reordering changes hit rate and RTP from 42/64 to 44/64 in their respective units. Use a separate bounded 5×3 starter with a verified target, shortfall, recovery, winning seed and a stable replay for the integrated journey.

## Start and integration order

After the current batch completes as required by Decision 2, Slices 1 and 3 can start together using the fixed reference fixture. Slice 2 freezes the contract needed by Rust and TypeScript. Slices 4 and 5 can then proceed independently. Slice 6 owns service routing and authoritative replay. Slice 7 owns persistence and the old-client write boundary. Slice 8 owns the live workspace and Compare integration. Slice 9 owns arrangement search before the final rollout. Feature-visible wiring stays behind repository-appropriate test access until Slice 10. Live integration consumes the merged generation, seed explanation, replay and Compare behaviors from the symbol-model plan. Persistence builds on the merged mixed-history contract. This plan adds a separate model and asks for no edits to existing slices.

## Slices

### Slice 1: Measure reel calculations and pin limits

- **Status:** proposed
- **Merge:** on green

**Outcome** Isolated feasibility and admission study with a brute-force oracle, deterministic estimator, exact marginal methods and representative workloads. Benchmark 5×3 and larger valid workloads for both rule modes, with unequal strip lengths, repeated windows, rare awards, sparse support and a representative arrangement search. Compare straightforward enumeration, window grouping and bounded Any Pays count convolution. Publish timing and peak memory, deterministic ceilings for exact and sampled work, keys, intermediate arithmetic, trace, search, paired forecasts and wire size. Set limits that permit the chosen starter and reject oversized work before allocation. Record the forecast method changes needed to preserve rare-award semantics.

**Verify** Check exact masses and expected RTP against independent enumeration, including the reference fixture, wrap and unequal lengths, Both wins and ties, all-paying and all-losing cases. Verify bounds at and beyond the ceiling and when compact encoding grows. Repeated runs give the same vectors and admission decision.

### Slice 2: Freeze the reel contract and independent vectors

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 1

**Outcome** Publish the closed v3 reel request, response and bundle schemas, normalization and identity rules, deterministic stream and method revisions, exact metric encodings, resource ceilings and independent vectors. The study supplies the bounds and forecast method. Publish the engine contract and 5×3 starter with proof it supports the target and expected diagnostic and recovery runs. Specify errors for malformed, stale, unsupported and over-limit inputs.

**Verify** Independent vectors pin seed range, lane and rejection behavior, stop position, wrapped grids, payout breakdown, distribution, rational normalization, frozen basis, replay hash, ordered swaps and distinct hashes for rotations. Capture byte-level sampler and canonical encodings. Existing v1 and v2 golden vectors remain stable.

### Slice 3: Build the isolated strip editor controls

- **Status:** proposed
- **Merge:** on green

**Outcome** Fixture-backed React controls for track and window rendering, the wrap seam, grid linkage, selection, reorder, insert, replace, delete and undo/redo. Keep visual editor state local and make edits typed, atomic commands. Use the reference fixture and fixture data at desktop and phone widths. The controls can be tested before the service contract exists.

**Verify** Drag, keyboard and touch produce identical ordered stops and reveal the same wrap behavior. Verify focus, announcements, viewport overflow, reduced motion, undo/redo, duplicate stops, and narrow navigation with the grid in view.

### Slice 4: Implement reel math, forecasts and runs in Rust

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 2

**Outcome** Implement the pinned reel sampler, shared grid evaluator, exact and estimated projections, fit, generation, diagnostics and detail. Reuse pure evaluator and selection components where safe. Reel-specific admission and exact marginals replace independent-cell assumptions for v3 only. Keep the compact trace and existing run-time limits applicable to this model. Expose authoritative source stops, wrapped cells and awards for a single seed.

**Verify** Match the independent vectors, cover boundary cases from the study, compare marginal and joint calculations, and run fixed-payout and symbol reference fixtures. Check forecast, run, shortfall, unavailable metrics, unseen key, no-positive-quota and retained-order behavior, including arithmetic and retry caps.

### Slice 5: Connect the editor to a typed draft and forecast client

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 2, Slice 3

**Outcome** Compose the strip controls with symbol, awards, payline and quota editing in a fixture-backed reel editor. Implement TypeScript wire validation, canonical identities and typed client integration from the contract. Cover resize, referenced symbols, raw invalid edits, baseline and preview state, and quota reconciliation. An injected client supplies deterministic results until service integration.

**Verify** Match contract and starter fixtures, validate invalid and unknown wire values, handle obsolete responses after A → B → A, preserve draft state across close/reopen, and exercise focus and touch at phone widths. Check preview window changes make zero network calls. Compare the exact and sampled forecast presentation against fixtures.

### Slice 6: Serve v3 generation, seed detail and verified replay

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 4, symbol-model/11

**Outcome** Bind authenticated v3 forecast, planning, run, seed detail, swap and replay operations to the verified Rust model. Consume the existing edit and replay boundaries once they are stable. Validate origins, ownership or temporary request scope, resource limits and immutable run identity using the established service contracts. Regenerate and verify independent bundles including ordered equal-return edits. Keep service errors typed and avoid partial mutation.

**Verify** Exercise authenticated and rejected requests, origin, size, retries, shuffled order, exact equal-return swaps, early and late malformed edits, all version mismatches, replay tampering, and cross-game or stale run identity. Confirm old service payloads and bundles still pass and v3 preview fixtures can run without a data migration.

### Slice 7: Save reel drafts and mixed run histories

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 6, saved-games/5

**Outcome** Extend the model-aware saved-game contract to reel drafts and completed runs. Preserve per-model active and dormant drafts, invalid input text, provenance and ordered edits. Use existing autosave and revision conflict flow. Apply public access, deliberate linking and copy policy. Verify that an old client or service cannot silently drop an unknown model or overwrite a newer record, including during a rollback. Use the mixed-history contract rather than creating a separate store.

**Verify** Restore across reload and devices, switch models across invalid and valid drafts, retry interrupted saves, and cover both conflict exits. Test private, public, revocation, copy and older supported client or service behavior using mixed fixtures. Confirm shared data excludes owner drafts and preserves exact replay.

### Slice 8: Integrate reel runs, inspection and mixed Compare

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 5, Slice 6, symbol-model/13

**Outcome** Add the new model to the workspace behind test access. Connect Targets, runs, recovery, Playback, Overview, Buckets, Checks and replay to the v3 contract and isolated editor. In seed detail show the actual stop index and its matching wrapped window, with winning path or count and exact award. Extend Compare with exact normalized return alignment, scope and version validation, meaningful strip diffs and paired result metrics. A diff distinguishes reorder, replacement, resize and mode or rule changes from a label edit. The existing version-aware Compare behavior supplies the shared comparison contract.

**Verify** Exercise a draft, a successful run, a shortage, fixed-budget recovery, zero budget, seed drill-down, equal-return swap and undo, download and import, compare mixed histories and switch among models without stale results. Check narrow layouts and isolation of pre-swap Playback.

### Slice 9: Optimize arrangement under fixed quotas

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 6, symbol-model/12

**Outcome** Implement the versioned order-only search and fixture-backed progress and variant selection. Reuse existing workflow conventions for an immutable source, cancellation and applying an explicit variant. Search each proposal on full correlated grids. Define the authoritative frozen basis, serialized evidence and admissible support checks through search, run, comparison and replay. Integrate its replay and save contract alongside the existing v3 result shape before release.

**Verify** Pin trials, tie order, common samples, budget ceiling, cancellation, support failures, no improvement, stable result and ordinary-method finalist checks. Verify invariance of counts, lengths and Lines expected RTP, and allow candidate RTP change in Any Pays. Replay and save a variant of a variant without rerunning search. Keep the old weight optimizer results stable.

### Slice 10: Enable reel-strip authoring and verify end to end

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 7, Slice 8, Slice 9

**Outcome** Enable the complete authoring flow and help in personal games, including Optimize strip order. Verify the integration of persisted drafts, mixed comparison and immutable frozen variants on the final model. Put the three-model workflow behind normal Studio entry points. Keep guided v1 example behavior and shared game privacy consistent with the existing product.

**Changes for members** Choose Reel strips in Targets. Change the structure of a reel, see how the payout profile shifts, inspect what a seed paid, and return to the same game and its history later.

**Verify** Through Studio on desktop and phone, edit both rule modes, pin a forecast, change adjacency across the seam, compare and reconcile quotas, run, diagnose a miss, inspect and edit a retained seed, search, measure a variant, export, reopen, reload, copy and test visibility changes. Verify independent-symbol and fixed-payout runs, earlier files and the existing guided workflow. Run focused local journeys and `corepack pnpm check` before push, retain an isolated test preview through CI, and report the tested behavior and current green head.

## Considered and set aside

- Weighted or virtual stops, per-row reel shapes, wins defined by ways, wild substitution, cascades and bonus state are separate math features. The reel feature uses equal stops and the existing evaluation rules.
- Studio continues to be a math workbench. Static stop selection and deterministic run playback provide inspection. Playable spins and wagering stay outside the product.
- Automatic conversion of weights to a sequence would conceal the effect of adjacency and can change the payout distribution. Start with an explicit reel draft.
- A separate long-running exhaustive job adds a second planning workflow. Use bounded exact calculation and labeled whole-grid estimates, with exact candidate RTP in either case.

## Risks

- **Rare outcomes.** Sampled absence is visibly distinct from impossibility. Keep the support requirement explicit, show the method and sample count, and test a rare award that is unseen in one forecast.
- **Combinatorial growth.** Admission covers exact and ordinary and paired sampled work, key count and wire sizes. Deterministic work ceilings and fixtures guard against a method change caused by machine load.
- **Historical compatibility.** New model boundaries, additive persistence with rollback tests, and immutable canonical specs protect old and newly verified runs.
- **Shared files.** The existing batch completes before these slices start. The reel build coordinator checks file overlap and serializes shared router, workspace and saved-game changes before merge.
