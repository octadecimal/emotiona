# Free Spins evaluator

Resolved evaluator 5 uses the version 1 authoring and stream contracts. Supply
`winRules` and a `freeSpins` object in the same draft. Evaluators 1–4 keep their
existing inputs and traces. [Executable fixture](tests/fixtures/free-spins-v5.json)

| Field | Meaning |
| --- | --- |
| `modeId` | A distinct mode in `modes`. The mode can inherit math or override its source, symbols, lines and line paytable. Both modes use the same Win Rules. |
| `symbolId` | A symbol enabled in both modes. Each matching visible cell counts once. |
| `entryThreshold`, `retriggerThreshold` | Minimum scatter counts from 1 through 15. Triggering is independent of whether a scatter payout was accepted. |
| `initialSpins`, `retriggerSpins` | Positive numbers of spins to award, each at most 4,096. |
| `initialMultiplier`, `multiplierIncrement` | A positive starting whole-number multiplier and a nonnegative increment per finished feature spin. Resolution checks the counter and per-award arithmetic against the execution bound. |

The paid spin credits accepted wins before feature entry. Each feature spin
decrements `spins-remaining`, draws a grid in the feature mode, evaluates Win
Rules and copies `next-multiplier` into spin-scoped `current-multiplier`. Each
accepted win is credited at that multiplier. The evaluator then advances
`next-multiplier`, adds any retrigger spins and exits only if none remain.
Retriggers extend the current visit. Award IDs include their reveal sequence,
so replay can match a credit to the correct grid and candidate.

A credit that reaches the configured hard cap settles immediately. The
ledger stores the requested award and the exact credited delta. Exhausting
the step budget returns an error and discovery leaves the failed scan
uncommitted. Complete-round support uses seeded evidence since single-grid
enumeration cannot classify these rounds.

Canonical math binds the paid mode, the feature mode, Win Rules and the
feature parameters. Discovery classifies by the settled round total and
fingerprints every revealed grid and credited winning pattern. Replaying the
same snapshot, seed and execution rules reproduces the complete ledger.
