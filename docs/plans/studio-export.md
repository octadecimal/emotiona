# Studio export and verification

**Status:** proposed

Part of the [Studio 1.x design](../studio-design/README.md). No work selected.

[Planning index](../plans.md) · [Integration and ownership](../studio-design/roadmap.md)

**Goal** Deliver verified, self-contained precomputed rounds to a consumer.

## Why

Run 09 covers the full payout probability with three seeds missing. A missing payout or invalid replay requires a different response. See the [verification rules](../studio-design/math.md#required-checks-before-download).

## Decisions

1. Open on Readiness for every run. Include manifest, definition, exact odds, full round events and essential verification evidence. (2026-12-15)
2. Require complete math and deterministic replay for every export. Only Development may relax disclosed seed diversity. (2026-12-15)
3. Check the serialized package and release only the bytes that passed. (2026-12-15)

## Slices

### Slice 1: Consumer package reader

- **Status:** merged in #168
- **Depends on:** studio-foundation/1
- **Merge:** on green

Added a [standalone consumer](../../crates/emotiona-export/README.md) for the versioned archive and a golden package containing both Foundation Lines rounds. The package includes streamed pool and event records, exact odds, prototype targets, provenance and file integrity evidence.

Rules:

- Consumer playback reads the serialized event ledger. The reader verifies award arithmetic, exact odds, file integrity and references across the entire archive before returning a round.
- The v1 target section and seeds describe the illustrative package. The writer binds actual allocations, tolerances and replay evidence to the trusted frozen run.

### Slice 2: Writer and verification gate

- **Status:** merged in #202
- **Depends on:** Slice 1, studio-generation/3
- **Merge:** on green

Added [seeded v2 packages](../../crates/emotiona-export/README.md) for authorized, completed Lines generation runs. The server reopens the privately staged archive with the consumer reader and releases only the bytes that passed.

Rules:

- Bind the decoded definition, evaluator and stream versions, frozen allocation and source artifacts to the authorized run. Replay every delivered seed and recompute exact payout mass, RTP and hit rate from the delivered weights.
- Both package types require complete payout coverage and all mandatory grid, pattern and experience minima. Only Development can carry a distinct-seed shortfall, with the required and actual counts for each affected allocation in the manifest.
- Reserve shared retention capacity before encoding. Lease source evidence through verification and reserve the verified archive through expiry and active downloads. Fence cancelled requests and authenticate each download.
- The seeded v2 event contract supports evaluators 1, 3 and 4. Later evaluators require explicit event support.

### Slice 3: Readiness and package inspection

- **Status:** in progress
- **Depends on:** Slice 2, studio-shell/2
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Readiness and package inspection](mockups/studio-export/3.html)

**Outcome** A designer can examine evidence and export the selected run (Decisions 1, 2, 3).

**Changes for members** Inspect check details, package files and a replay before downloading.

Default to Readiness on entry and run change. Clear stale eligibility. Offer Package and Round replay with synchronized positions, payload and running total. Include optional reports and replay evidence independently of mandatory checks. Accept downloads only through the Slice 2 server gate. Reject fixture identifiers and recheck authorization on the server. Keep partial results inside Studio.

**Verify** Exercise all three mock runs and an uncovered payout. Only the diversity case permits Development alone. Reparse a real download without optional files. Test keyboard and narrow widths.

### Slice 4: Feature round interoperability

- **Status:** in progress
- **Depends on:** Slice 3, studio-features/4, studio-features/5
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** External playback includes every feature transition (Decisions 1, 3).

Extend fixtures through scoped accumulators, transformed grids, counter changes, refills, wins, retriggers and cap stops. Verify required event capabilities against reader versions. Maintain the original Lines vectors.

**Verify** Play the 2× plus 1× plus 2× study in Studio and an independent consumer. Drop a multiplier event while preserving the final total and reject the package.
