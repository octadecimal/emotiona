import type { SceneCard } from "../scene";

const lines = {
  view: "Lines",
  title: "See two ways to win",
  text: "Seed 48,362 pays 20 credits for three lemons on Line 1. That’s 10× the 2 credits staked. Switch to Any Pays on the same grid.",
  next: "Switch to Any Pays",
  exercise: true,
} as const;

const forecast = {
  view: "Forecast",
  title: "Read the forecast, then generate",
  text: "The Lines forecast estimates 334 draws to fill the pool. Generate the 100-draw study to see how many seeds it keeps.",
  next: "Generate Lines run",
  exercise: true,
} as const;

const weight = {
  view: "Inspect seed",
  title: "Test a higher weight",
  text: "Raise Cherry from 10 to 11.",
  next: "Raise Cherry to 11",
  exercise: true,
} as const;

const compare = {
  view: "Compare Symbols",
  title: "Compare the two Lines runs",
  text: "Switch to the Fixed Payouts baseline from this 20-result study.",
  next: "Switch to Fixed Payouts",
  exercise: true,
} as const;

export const symbolCards = [
  {
    id: "symbols-configure",
    view: "Configure symbols",
    title: "Give Midnight Valley a symbol grid",
    text: "This recorded study aims to keep 20 results from 100 draws. Each symbol has a weight and an award for three matches. A higher weight makes a symbol more likely in each cell.",
    next: "See Lines",
    targets: ["[data-symbol-tour-target='configure']"],
  },
  {
    id: "symbols-rules",
    ...lines,
    targets: [
      ":is([data-symbol-tour-target='lines'], [data-symbol-tour-target='any-pays'])",
      ":is([data-symbol-tour-target='any-pays'], [data-symbol-tour-target='forecast'] .symbol-estimated-draws)",
    ],
    details: [
      lines,
      {
        view: "Any Pays",
        title: "Count matches anywhere",
        text: "Any Pays counts four lemons. Restore Lines to forecast a pool that uses both paths.",
        next: "Restore Lines",
        exercise: true,
      },
    ],
  },
  {
    id: "symbols-forecast",
    ...forecast,
    targets: [
      ":is([data-symbol-tour-target='forecast'] .symbol-estimated-draws, [data-symbol-tour-target='source-run'])",
      ":is([data-symbol-tour-target='source-run'], [data-symbol-tour-target='seed']:has([aria-label='Winning components']))",
    ],
    details: [
      forecast,
      {
        view: "Generated Lines run",
        title: "Open a kept seed",
        text: "Open seed 48,362 to find the cells that won and what they paid.",
        next: "Open seed 48,362",
        exercise: true,
      },
    ],
  },
  {
    id: "symbols-weight",
    ...weight,
    targets: [
      ":is([data-symbol-tour-target='seed']:has([aria-label='Winning components']), [data-symbol-tour-target='variant-forecast'])",
      ":is([data-symbol-tour-target='variant-forecast'], [data-symbol-tour-target='compare-symbols'] [aria-label='Key results'])",
    ],
    details: [
      weight,
      {
        view: "Variant forecast",
        title: "Generate with the higher weight",
        text: "Generate another 100 draws with the same quotas.",
        next: "Generate variant",
        exercise: true,
      },
    ],
  },
  {
    id: "symbols-compare",
    ...compare,
    targets: [
      ":is([data-symbol-tour-target='compare-symbols'] [aria-label='Key results'], [data-symbol-tour-target='compare-fixed'] [aria-label='Key results'])",
      "[data-symbol-tour-target='compare-fixed'] [aria-label='Key results']",
    ],
    details: [
      compare,
      {
        view: "Compare fixed payouts",
        title: "Compare actual payouts",
        text: "The Fixed Payouts run filled all 20 spots. The Symbols variant paid back more per credit on the draws it kept.",
        next: "Try reel strips",
      },
    ],
  },
] as const satisfies readonly SceneCard[];

export type SymbolCardId = (typeof symbolCards)[number]["id"];
