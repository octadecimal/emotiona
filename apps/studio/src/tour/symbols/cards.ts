const lines = {
  view: "Lines",
  title: "See two ways to win",
  text: "Three lemons match from the left of Line 1. The lemon at the bottom right is off that line. The 20-credit award pays back 10× the 2 credits we played across both lines.",
  next: "Switch to Any Pays",
} as const;

const forecast = {
  view: "Forecast",
  title: "Read the forecast, then generate",
  text: "Back in Lines, Studio uses exact odds and our targets to fit the planned counts. It estimates 334 draws to fill the pool. Let’s see what 100 draws actually produced.",
  next: "Inspect a generated seed",
} as const;

const compare = {
  view: "Compare Symbols",
  title: "Improve the symbol version",
  text: "Search raises the Cherry weight and keeps the payout counts fixed. We test the improved estimate in a separate 100-draw run. Both tests kept 17 seeds and paid the same amount.",
  next: "See fixed payouts",
} as const;

export const symbolCards = [
  {
    id: "symbols-configure",
    view: "Configure symbols",
    title: "Give Midnight Valley a symbol grid",
    text: "Let’s try a small Midnight Valley study with a goal of 20 results in 100 draws. Choose the grid, give each symbol a weight, then set what a match pays. A larger weight makes a symbol more likely in each cell.",
    next: "See Lines",
    targets: ["[data-symbol-tour-target='configure']"],
  },
  {
    id: "symbols-rules",
    ...lines,
    targets: [
      "[data-symbol-tour-target='lines']",
      "[data-symbol-tour-target='any-pays']",
    ],
    details: [
      lines,
      {
        view: "Any Pays",
        title: "Count matches anywhere",
        text: "Any Pays counts all four lemons on the same grid. With three or more, we win 20 credits. We played 1 credit on the whole grid, so it pays back 20×.",
        next: "Read the forecast",
      },
    ],
  },
  {
    id: "symbols-forecast",
    ...forecast,
    targets: [
      "[data-symbol-tour-target='forecast']",
      "[data-symbol-tour-target='seed'] [aria-label='Winning components']",
    ],
    details: [
      forecast,
      {
        view: "Inspect seed",
        title: "Read the generated award",
        text: "This seed was kept in the Lines run. Inspection recreates its grid and shows the cells that won, the match threshold and the award.",
        next: "Test a new set of weights",
      },
    ],
  },
  {
    id: "symbols-compare",
    ...compare,
    targets: [
      "[data-symbol-tour-target='compare-symbols'] [aria-label='Key results']",
      "[data-symbol-tour-target='compare-fixed'] [aria-label='Key results']",
    ],
    details: [
      compare,
      {
        view: "Compare fixed payouts",
        title: "Compare actual payouts",
        text: "Compare the Symbols variant with fixed payouts in the same study. Both draw 100 times. Fixed payouts filled all 20 spots. The Symbols variant paid back more per credit on the draws it kept.",
        next: "Continue",
      },
    ],
  },
] as const;

export type SymbolCardId = (typeof symbolCards)[number]["id"];

export interface SymbolsTourScene {
  readonly root: () => HTMLElement | null;
  readonly prepare: (
    id: SymbolCardId,
    targetIndex: number,
    signal: AbortSignal,
    retrying: boolean,
  ) => Promise<void>;
  readonly exit: () => void;
}
