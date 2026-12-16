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

- **Status:** proposed
- **Depends on:** studio-foundation/1

**Outcome** A standalone reader reconstructs a round without executing game math (Decisions 1, 3).

Specify a versioned archive with canonical JSON manifest and resolved definition, streamed pool and event records, exact numbers encoded as strings, file lengths and digests. Include target allocations, tolerances, version identities and run provenance. Bound extraction and validate required fields, unique paths, IDs and event order. Publish consumer examples separate from the writer.

**Verify** Read the golden fixture without Studio. Reject duplicate entries, traversal, excessive expansion, unknown versions and dangling references. Independently sum award events and show the correct grid.

### Slice 2: Writer and verification gate

- **Status:** proposed
- **Depends on:** Slice 1, studio-generation/3

**Outcome** Only verified bytes become downloadable (Decisions 2, 3).

Write to private staging. Reopen with the reader and compare against the frozen run and trusted targets. Verify completeness, exact key and seed odds, totals, mandatory tolerances, cap and every replay. Reject missing, extra or corrupted records. Bind authorization, package type and digest to immutable output. Fail closed on cancellation or unavailable evidence. Expire temporary files.

**Verify** Mutate one weight, remove a round, swap an award and omit a required payout while preserving RTP. Recompute file digests in adversarial fixtures. Each fails. Test replacement after verification and another account’s download.

### Slice 3: Readiness and package inspection

- **Status:** proposed
- **Depends on:** Slice 2, studio-shell/2

Mockup: [Readiness and package inspection](mockups/studio-export/3.html)

**Outcome** A designer can examine evidence and export the selected run (Decisions 1, 2, 3).

**Changes for members** Inspect check details, package files and a replay before downloading.

Default to Readiness on entry and run change. Clear stale eligibility. Offer Package and Round replay with synchronized positions, payload and running total. Include optional reports and replay evidence independently of mandatory checks. Recheck authorization on the server. Keep partial results inside Studio.

**Verify** Exercise all three mock runs and an uncovered payout. Only the diversity case permits Development alone. Reparse a real download without optional files. Test keyboard and narrow widths.

### Slice 4: Feature round interoperability

- **Status:** proposed
- **Depends on:** Slice 3, studio-features/4

**Outcome** External playback includes every feature transition (Decisions 1, 3).

Extend fixtures through scoped accumulators, transformed grids, counter changes, refills, wins, retriggers and cap stops. Verify required event capabilities against reader versions. Maintain the original Lines vectors.

**Verify** Play the 2× plus 1× plus 2× study in Studio and an independent consumer. Drop a multiplier event while preserving the final total and reject the package.
