# Studio Lines contract v1

[lines-v1.json](lines-v1.json) is the shared reference for the Rust contract and
the Studio TypeScript consumer. Its two rounds use the same resolved snapshot
and pay from the original total wager.

- **Versions.** The definition, snapshot, round and snapshot evaluator each
  require version 1 independently. Readers reject unknown required versions,
  event kinds and fields. The application release version is independent of
  these versions.
- **References.** The fixture uses definition ID `cyclic-lines`, snapshot ID
  `cyclic-lines-resolved` and mode ID `base`. A snapshot carries its executable
  definition. Every round references the snapshot ID. The symbol IDs
  `amber`, `blue`, and `coral` identify strip entries and paytable entries.
  The line IDs `top` and `bottom` identify line geometry, wins and credits.
  These IDs are stable strings. The snapshot ID is fixture-assigned.
- **Reels and lines.** Reels, rows and stops are zero-based. Each stop selects
  the first visible symbol on its reel. Read forward for three rows, wrapping
  cyclically even when a reel is shorter than three stops. Columns are
  reel-major. A line lists one row for each of five reels. Each listed line
  participates. Match the symbol consecutively from reel zero, then select the
  highest qualifying award. If awards tie, use the longest qualifying match.
  Winning positions are ordered `[reel, row]` pairs for the paying prefix.
- **Amounts.** Wager, award, delta and running total are canonical unsigned
  decimal integer strings within the 64-bit range, measured in millionths of
  the original total wager. The paid round uses `"1000000"` for 1×. No award is
  divided by the line count. The winning round credits the top line at 2× and
  the bottom line at 0.75×, totaling 2.75×. The losing round credits zero.
- **Ledger.** The round starts at zero credited awards. Events have stable IDs
  unique within the round, contiguous sequence numbers starting at zero, and
  the mode path `["base"]`. The round-started, grid-revealed and wins-evaluated
  events occur in that order, followed by one award-applied event per recorded
  win in the same order, then round-completed. An award-applied delta equals its
  line win amount. Other deltas are zero. Every event records the running
  credited award total after its delta. The final running total is gross
  return in total-wager units.

The readers validate this fixed Lines contract against the recorded stops.
Authoring resolution, computed snapshot identity, seeded draws and packaging
are future contracts.

# Natural base-lines parity

[natural-base-lines.json](natural-base-lines.json) holds, for Studio's
`pocketLines` and `orchardQuick` drafts, the authoring JSON (`game`) and Rust's
counts over every stop combination. `counts` maps each uncapped payout, in
millionths of the wager, to its combinations. `crossTermCounts` does the same
for `total² − Σ line²`, in millionths squared, which bounds the error of
Studio's sampled sigma. The Rust `natural_base_lines` test checks the counts.
Studio's `natural-base-lines-parity` test checks `game` against the draft and
compares its estimates with the counts.
