import type { SceneCard } from "../scene";

export const reelCards = [
  {
    id: "reels-reorder",
    view: "Reel strips",
    title: "Change the order of a reel",
    text: "Each reel shows a window of neighboring stops. Group the cherries together on Reel 1. It still has two cherries and two lemons.",
    next: "Read the forecast",
    targets: ["[data-reel-tour-target='reorder']"],
  },
  {
    id: "reels-forecast",
    view: "Reel forecast",
    title: "Same counts, different odds",
    text: "Three cherries anywhere pay 1×. Changing which symbols appear together drops the chance of a win from 68.75% to 65.625%.",
    next: "Inspect a generated seed",
    targets: ["[data-reel-tour-target='forecast']"],
  },
  {
    id: "reels-seed",
    view: "Seed detail",
    title: "See where the reels stopped",
    text: "Seed 48,365 paid 1×. Reel 2 starts at stop 3 and wraps around to stop 0 to complete its window.",
    next: "Optimize strip order",
    targets: ["[data-reel-tour-target='seed'] .reel-detail-strips"],
  },
  {
    id: "reels-optimize",
    view: "Optimize strip order",
    title: "Predict a faster fill",
    text: "Studio tests swaps on the same sample of stops, then rechecks the best one. The estimated fill drops from seven draws to six. The plan still needs four wins.",
    next: "Generate variant",
    targets: ["[data-reel-tour-target='optimize']"],
  },
  {
    id: "reels-compare",
    view: "Compare",
    title: "Test the variant",
    text: "The variant filled at draw 10. The source filled at draw 6. Back in fixed payouts, we’ll check the finished pool before keeping it.",
    next: "Check the pool",
    targets: ["[data-reel-tour-target='compare']:has(table)"],
  },
] as const satisfies readonly SceneCard[];

export type ReelCardId = (typeof reelCards)[number]["id"];
