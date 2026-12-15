import type { SceneCard } from "../scene";

export const reelCards = [
  {
    id: "reels-reorder",
    view: "Reel strips",
    title: "Change the order of a reel",
    text: "Select the third stop on Reel 1 (Stop 2, Cherry), then move it up one position.",
    next: "Read the forecast",
    exercise: true,
    targets: [
      "[data-reel-tour-target='reorder'] .reel-strip[data-active='true']",
    ],
  },
  {
    id: "reels-forecast",
    view: "Reel forecast",
    title: "Same counts, different odds",
    text: "Three cherries anywhere pay 1×. Changing which symbols appear together drops the chance of a win from 68.75% to 65.625%.",
    next: "Find the sample seed",
    targets: ["[data-reel-tour-target='forecast']"],
  },
  {
    id: "reels-seed-open",
    view: "Seed detail",
    title: "Open a seed from the grouped run",
    text: "Open seed 48,365 from the source run to see how the grouped strips played.",
    next: "Inspect the seed",
    exercise: true,
    targets: ["[data-reel-tour-target='seed-open']"],
  },
  {
    id: "reels-seed",
    view: "Seed detail",
    title: "See where the reels stopped",
    text: "Seed 48,365 paid 1×. Reel 2 starts at stop 3 and wraps around to stop 0 to complete its window.",
    next: "Try an optimization",
    targets: ["[data-reel-tour-target='seed'] .reel-detail-strips"],
  },
  {
    id: "reels-optimize",
    view: "Optimize strip order",
    title: "Optimize strip order",
    text: "Search for a stop swap that could fill the four planned wins sooner.",
    next: "Read the prediction",
    exercise: true,
    targets: ["[data-reel-tour-target='optimize']"],
  },
  {
    id: "reels-prediction",
    view: "Optimize strip order",
    title: "Predict a faster fill",
    text: "The swap predicts six draws instead of seven for the same four wins. Generate the variant to test that estimate.",
    next: "Compare runs",
    exercise: true,
    targets: ["[data-reel-tour-target='prediction']"],
  },
  {
    id: "reels-compare",
    view: "Compare",
    title: "Test the variant",
    text: "The variant filled at draw 10 and the source at draw 6. The estimate uses overall odds. A particular seed sequence can fill at a different rate.",
    next: "Check the pool",
    targets: ["[data-reel-tour-target='compare']:has(table)"],
  },
] as const satisfies readonly SceneCard[];

export type ReelCardId = (typeof reelCards)[number]["id"];

export function isReelExercise(id: ReelCardId) {
  return reelCards.some((card) => card.id === id && "exercise" in card);
}
