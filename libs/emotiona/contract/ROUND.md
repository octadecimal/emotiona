# Seeded rounds v1

The Rust `round::play_resolved_round` entry point takes an immutable [resolved Lines snapshot](RESOLUTION.md), a 32-byte seed and execution rules. It selects the production evaluator by version. The lower-level `round::play_round` also accepts a trusted evaluator for the snapshot's evaluator version. The snapshot hash identifies the resolved math. A replay uses that same math, the round, stream and evaluator versions, the seed and the exact execution rules. Equivalent authoring sources retain their shared snapshot identity.

## Cyclic Lines evaluator v1

Start one spin and draw once for each reel in reel order using that strip's actual length. The drawn stop is the top row. Rows below it advance in source order with wrap, including when a strip has one or two stops. Repeated symbols occupy independent stop positions. The resolved line list contains enabled paths only and rejects duplicate geometries.

On each path, find the consecutive run of identical symbols from the first reel. Awards for that symbol qualify when their count fits the run. Pay the highest amount. For equal amounts, use the longest qualifying match. The credit ID is the line ID for this one-spin evaluator. Process distinct lines in ascending ASCII ID order, adding their awards in original-total-wager units. The driver clips the last credit and ends the round immediately if the cap is reached. Enabling more lines adds independent award opportunities at the same wager.

`lines::trace_stops` reports each line's matched prefix and qualifying awards, their exact positions, and whether each was accepted, lost to a higher award or lost a stable tie. The trace describes matching before cap, so a traced winner can have a partial credit or no credit in the round ledger. The trace stays separate from the seeded event protocol. Use the ledger to read actual credited amounts.

`lines::enumerate` returns exact counts by total payout over equally likely stop tuples. The stop-product denominator includes distinct tuples showing identical grids. The function applies the same optional hard cap, rejects uncapped total overflow, and returns the combination count and effective limit when the request is too large. The effective limit is the minimum of the caller's limit, 1,000,000 combinations, and 10,000,000 divided by the number of enabled paths (using one when empty). The limits apply before visiting any tuple.

## Independent Lines evaluator v3

Start one spin and draw once per cell in column-major order, with rows running top to bottom. Draw IDs use `cell-{column}-{row}` with zero-based indices. Each draw is bounded by the sum of the normalized weights. Map the ticket into consecutive weight intervals in ascending symbol ID order. The ledger emits `cells-revealed` with the five columns. It has no stop indices. Payout rules, credit order and cap behavior match cyclic Lines.

Exact natural enumeration projects onto cells that can affect a paid prefix. It counts equally likely weighted tickets for these cells and sums out unused cells. The same work limits apply. Products that exceed the unsigned 64-bit range report a saturated combination count. A diversity bound includes the possible completions of the unused cells. The [shared independent vector](tests/fixtures/independent-lines.json) pins the canonical identity, draw order, tickets and grid.

## Target feasibility

`feasibility::inspect_support` binds natural support and seed replays to the resolved math hash, execution versions and hard cap. A tractable stop product supplies exact support. Above the enumeration limit, payout bounds can rule out some keys and leave others unknown. The Studio feasibility endpoint checks natural support without consuming discovery seeds. Generation calls `inspect_support` and `assess` with distinct replay inputs and a bounded discovery budget. Free Spins uses seeded support. A Free Spins round that reaches the step limit consumes a probe or discovery attempt and leaves its payout unclassified. A missing result is unsearched while the budget remains open and exhausted when the budget has been spent. Exhaustion does not prove impossibility.

`assess` accepts unconditional rational shares and disjoint range remainders. It conserves probability and RTP using positive weights across the eligible keys when the requested mean allows them. An endpoint mean gives all remainder mass to that endpoint. A frozen allocation records its separate plan hash, the actual weighted keys and the requested diversity minima. Only positively weighted keys can contribute evidence toward coverage or diversity. A mathematical allocation can enter discovery while export remains blocked by missing seed coverage or mandatory pool verification. Freeze the allocation before weighting a pool and reuse it when resuming that run. Reassessing a bounded range with newly witnessed payouts can change the weighted keys and plan hash or exceed the 1,024-key limit. Treat that result as a new proposal. Calculation and key limits return explicit blockers.

## Draw stream

For block counter `c`, starting at zero, compute SHA-256 over this byte concatenation.

```text
ASCII("emotiona-round-stream-v1") || 0x00 || seed[32] || u64_be(c)
```

Read each digest from left to right as eight unsigned big-endian 32-bit words. After all eight words are consumed, increment the counter. Use all eight words of the final block and report exhaustion before the counter can wrap. Each round starts its own stream. The seed and stream version determine the word sequence independently of the snapshot or any presentation metadata.

A draw uses a positive unsigned 32-bit bound `b`. Let `limit = 2^32 - (2^32 mod b)`. Consume and discard words at or above `limit`. Return the first accepted word modulo `b`. The accepted interval contains exactly the same number of words for each residue. A bound of one consumes one word and returns zero. Rejections consume words permanently, including across block boundaries. If none of the first 64 words is accepted, abort the round. Each draw event records the bound, result and rejection count.

The [stream vectors](tests/fixtures/stream-v1.json) express each seed as 64 hexadecimal digits and each expected draw as `[value,rejectedWords]`. Apply the listed bounds in order from a fresh stream for each seed.

## Effects and state

An evaluator reads the resolved definition, event history, running return, active mode path and typed variables. Each successful call supplies one effect. A call can start a spin, request a draw, reveal a cyclic 5×3 Lines grid at selected stops, assign a scoped variable, enter or return from a feature, credit an award or finish. The reveal checks each stop against its actual strip length and wraps the visible rows in source order. The evaluator owns the rules that choose effects, including how draws select stops and what awards are due. Use one deterministic implementation per evaluator version and derive effects from the executable math and driver context.

Variables support flags, unsigned 32-bit counters, exact amounts and identifier text strings. Select the scope explicitly. An assignment fixes the variable's type for that scope's lifetime. Round variables start empty and last until completion. Each feature entry creates a fresh frame with its own variables. Nested features expose their own frame and returning restores the caller's frame. A spin starts with `BeginSpin` and gets fresh variables. Feature entry and exit discard the active spin's variables. The base mode has no feature frame. A normal finish requires a return to the base mode.

An evaluation can use at most 4,096 effects and 16 nested feature frames. Callers may lower the effect limit. The driver checks the limit before each evaluator call. A finish or cap may complete on the final allowed step. Returning no effect before completion, exceeding a limit, producing an invalid effect or returning an evaluator error fails the call without producing a generated outcome. The evaluator is trusted executable code. The budget bounds calls and driver work rather than the time spent inside an individual evaluator call.

## Award ledger

Each event has a zero-based sequence, a mode path, an award delta and a running total. Sequence identifies an event within the generated round. Feature entry is recorded in the entered path and feature exit is recorded in the departing path. The paid wager is one million units. Wagers, requested awards, credits and totals serialize as decimal strings in millionths of the original total wager. Only an award event has a positive delta. An award requires a positive amount and an ID unique within the whole round. Repeated awards from the same rule on different spins need distinct credit IDs.

When a positive cap is supplied, the driver credits the lesser of the requested amount and the remaining headroom. Reaching the cap emits one completion with reason `hard-cap` immediately, even inside a feature. No later effect runs. Without a cap, checked addition rejects totals above the unsigned 64-bit limit. The [cap ledger](tests/fixtures/seeded-cap-v1.json) pins a five-reel reveal, a 4,800× base credit and a 700× feature request credited as 200×. Its completion records a total of 5,000×.

`GeneratedRound` carries the replay inputs and completed ledger. Manual authoring scenarios have no input or representation in this protocol. The [original Lines fixtures](tests/fixtures/lines-v1.json) remain on their historical record format and IDs. The seeded protocol has its own version and the v1 math hash retains its original stream-version field.
