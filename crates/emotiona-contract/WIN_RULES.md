# Win Rules evaluator v4

A Lines draft opts into evaluator 4 with a top-level winRules object. The
executable identity wraps the canonical source math in an array with the
emotiona-win-rules-math tag, evaluator version, source math, and winRules object.
The source math keeps its own version and encoding. Reordering rules, symbol
references, or grid award rows preserves identity.

## Matches

- Lines follow enabled paths from their selected end. Each qualifying prefix
  uses the paytable. Both directions can qualify, but the same positions,
  symbol, and award on one path are credited only once.
- A wild can stand in for a line symbol unless excluded. A wild symbol can
  receive its own award only when own pay is enabled. Grid rules match the
  actual symbol on each cell.
- Scatter thresholds qualify when at least that many cells contain the symbol.
  Each threshold takes its first N actual symbol cells in reel order, then row
  order. Selection happens before overlap checks. A blocked scatter cannot
  move to unused cells. Count rules require exactly the award's number of cells.
- Every rule applies its minimum first. By default a line chooses one candidate
  per path and a grid rule chooses one per symbol. A rule can also choose one
  candidate across all its matches or sum distinct matches. When choosing the
  best, order by multiplied payout, longer match, symbol ID, then path ID.
  Equivalent directions retain left-to-right order. Sum with shared positions
  enabled stacks distinct qualifying prefixes, wild substitutions for different
  symbols, and scatter thresholds. Five scatters with thresholds paying 2× at
  three, 5× at four, and 10× at five pay 10× by default and 17× under Sum.

## Resolution and credits

Higher numeric priority is processed first. Ties use rule ID. If either rule
disallows overlap, shared paying positions block the later candidate. This
also applies within a rule when overlap is disabled. An exclusive rule cannot
pay alongside another rule. Blocked candidates leave positions available and
allow another candidate within the rule to qualify.

After those checks, sum the surviving rules, select the rule with the highest
total, or select the first surviving rule by priority. Highest totals tie by
priority, then rule ID.

A multiplier applies once per eligible cell. Its scope is any cell in the
match, a wild cell substituting in the match, or any cell in the visible grid.
Highest uses the greatest factor. Additive bonus sums the increments above
1× and adds 1×. Product multiplies the factors. Two 2× factors on 10× produce
20×, 30×, and 40×, respectively. Amounts remain exact millionths of the
original total wager.

A seeded ledger emits one rule trace after the reveal, followed by its
accepted credits in trace order. A hard cap can clip a credit or prevent later
credits. An uncapped award sum that cannot fit in exact units fails without a
completed ledger or scenario result. The trace describes the full pre-cap decision. Painted scenarios
provide the uncapped trace without seed evidence. Exact natural support and
seed discovery use the same grid rules for cyclic strips and weighted cells. When exact enumeration
exceeds its budget, support treats payouts up to the cap as unproven until
seeded evidence establishes them.
