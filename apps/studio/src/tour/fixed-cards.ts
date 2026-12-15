import type { SceneCard } from "./scene";

const example = ".tour-concept";
const playback = "[data-tour='playback-milestone']";
const seed = "[data-tour='replayed-seed'] .playback-seed-current";
const selectedBucket = ".bucket-stats h3";

type CardDetail = Pick<SceneCard, "view" | "title" | "text" | "next">;

function cardWithDetails<Id extends string>(
  id: Id,
  targets: readonly string[],
  details: readonly [CardDetail, ...CardDetail[]],
): SceneCard<Id> {
  return { id, ...details[0], targets, details };
}

const introduction = [
  {
    id: "welcome",
    view: "",
    title: "Design how a slot pays",
    text: "How often should a slot pay, and how much? Emotiona helps you build and test that mix of spin results.",
    next: "What are we making?",
    targets: [example],
  },
  {
    id: "pool",
    view: "",
    title: "Make a pool of results",
    text: "A pool is the collection of results you keep. A 3× payout returns three credits for every credit played.",
    next: "See the workflow",
    targets: [example],
  },
  {
    id: "workflow",
    view: "",
    title: "Plan, draw, and check",
    text: "Plan the mix you want. Generate possible results one draw at a time, then check whether you kept enough of each payout.",
    next: "Learn about seeds",
    targets: [example],
  },
] as const satisfies readonly SceneCard[];

const howItWorks = [
  {
    id: "seeds",
    view: "",
    title: "A seed lets you replay a spin",
    text: "Each draw uses a starting number called a seed. Use seed 42 with the same settings again and you’ll get the same result.",
    next: "Learn about buckets",
    targets: [example],
  },
  {
    id: "buckets",
    view: "",
    title: "Give results a place to go",
    text: "A 3× payout goes in the 2–5× bucket. If you need two and have both, a third 3× payout can’t fill a different bucket’s empty spot.",
    next: "Learn about odds",
    targets: [example],
  },
  {
    id: "odds",
    view: "",
    title: "Odds change how long it takes",
    text: "The plan says what to keep. The odds say how likely each payout is on a draw. Even one rare payout can hold up the whole pool.",
    next: "How can the search help?",
    targets: [example],
  },
  {
    id: "genetic-search",
    view: "",
    title: "Find a promising mix of odds",
    text: "A genetic algorithm estimates which odds fill the pool fastest. It mixes promising sets, makes small random changes, and repeats. The planned counts stay fixed.",
    next: "Open Midnight Valley",
    targets: [example],
  },
] as const satisfies readonly SceneCard[];

export const fixedExample = [
  {
    id: "goal",
    view: "Targets",
    title: "Set the goal",
    text: "Let’s keep 100,000 results in 110,000 draws. Hit rate is how often a spin pays. Return to player (RTP) is the average share paid back. Volatility describes how much payouts vary.",
    next: "See the payout plan",
    targets: [".targets-input-panel h2"],
  },
  {
    id: "plan",
    view: "Targets",
    title: "Turn the goal into counts",
    text: "See how many results to keep at each payout. Try the 100×+ odds if you like. The slider resets when you leave.",
    next: "Start the first run",
    targets: ["[data-tour='planned-mix'] h2"],
  },
  cardWithDetails(
    "first-fill",
    [".playback-timeline", "[data-tour-playback-bucket='0']", seed],
    [
      {
        view: "Playback",
        title: "Watch the first run",
        text: "Playback shows the 110,000 draws in order. Try pausing and moving the draw slider, or jump straight to when the 0× bucket fills.",
        next: "Pause at a full bucket",
      },
      {
        view: "Playback",
        title: "The 0× bucket is full",
        text: "At draw 90,095 we’ve kept all 70,000 zero payouts the plan calls for. Let’s step forward one draw.",
        next: "Show the next draw",
      },
      {
        view: "Playback",
        title: "The extra draw is discarded",
        text: "Draw 90,096 also pays 0×. It counts in all draws and the 0× kept count stays at 70,000.",
        next: "See what’s missing",
      },
    ],
  ),
  cardWithDetails(
    "shortfall",
    [".overview-shortfall > :first-child", selectedBucket],
    [
      {
        view: "Overview",
        title: "Find what’s missing",
        text: "We drew 110,000 candidates and kept 94,558. The remaining 5,442 spots need specific payouts. Follow the 2–5× bucket to see one deficit.",
        next: "Open the 3× bucket",
      },
      {
        view: "Buckets",
        title: "Count the missing 3× payouts",
        text: "Here every 2–5× result pays 3×. We drew and kept 4,154 of the 4,200 planned, leaving 46 spots empty.",
        next: "Search for better odds",
      },
    ],
  ),
  cardWithDetails(
    "search",
    [".optimize-chart", ".optimize-metrics > :first-child"],
    [
      {
        view: "Optimize",
        title: "Search for better odds",
        text: "Watch the search test sets of odds over 32 generations. Each generation mixes and changes the more promising sets. The plan still asks for the same mix.",
        next: "Read the estimate",
      },
      {
        view: "Optimize",
        title: "Read the estimate",
        text: "The best odds from the search are estimated to fill the pool in 100,348 draws. Let’s run them to see what happens.",
        next: "Test the new odds",
      },
    ],
  ),
  cardWithDetails(
    "compare",
    [playback, ".compare-summary > :first-child", playback],
    [
      {
        view: "Playback",
        title: "The new odds fill the pool",
        text: "Playback shows an observed fill at draw 101,960 in the same 110,000-draw budget. We can now keep the full planned mix.",
        next: "Compare both runs",
      },
      {
        view: "Compare",
        title: "Compare both runs",
        text: "The short run is our baseline. Its 5,442 empty spots became a full pool with the same planned counts. All-draw RTP includes discards and rose from 74.01% to 108.72%.",
        next: "Revisit with Run",
      },
      {
        view: "Playback",
        title: "Revisit either result",
        text: "Use Run to switch between the short run and the run with better odds. Each keeps its own results.",
        next: "Find a rare spin",
      },
    ],
  ),
  cardWithDetails(
    "bucket",
    [
      selectedBucket,
      "[data-tour='bucket-seed-filter']",
      "tr:has([data-tour-replay='50430'])",
      seed,
    ],
    [
      {
        view: "Buckets",
        title: "Find a rare spin",
        text: "Switch to an earlier reference run with a 500,000-draw budget. It drew 140 payouts of 150× and kept 59. Let’s filter the candidates.",
        next: "Show discarded seeds",
      },
      {
        view: "Buckets",
        title: "Filter discarded results",
        text: "Discarded shows the 150× seeds we drew after the bucket was full. Retained shows the seeds that made it into the pool.",
        next: "Show kept seed 50,430",
      },
      {
        view: "Buckets",
        title: "Find kept seed 50,430",
        text: "Seed 50,430 paid 150×. Replay takes you back to that exact draw in the original run.",
        next: "Replay draw 2,140",
      },
      {
        view: "Playback",
        title: "Replay draw 2,140",
        text: "The same seed and settings give us the same 150× payout and the original run shows that we kept it.",
        next: "Try a swap",
      },
    ],
  ),
  {
    id: "swap",
    view: "Buckets",
    title: "Swap a result and undo it",
    text: "Try replacing kept seed 50,430 with discarded seed 256,902 in a temporary copy. Both pay 150×, so the counts stay fixed. Check the history and undo when ready.",
    next: "Build with symbols",
    targets: [".bucket-swap details"],
  },
] as const satisfies readonly SceneCard[];

export const checksCard = cardWithDetails(
  "checks",
  [".checks-header h2", ".checks-header h2"],
  [
    {
      view: "Checks",
      title: "Check the short run",
      text: "The short run fails the pool checks. Its 5,442 missing seeds include the 46 missing 3× results we saw in Buckets.",
      next: "Check the finished pool",
    },
    {
      view: "Checks",
      title: "Check the finished pool",
      text: "All five checks passed. The improved odds gave us enough results in every bucket. Now let’s see what we can keep from the run.",
      next: "See replay files",
    },
  ],
);

export const conceptSections = [
  { label: "What is Emotiona?", cards: introduction },
  { label: "How it works", cards: howItWorks },
] as const;

export const fixedCards = [
  ...introduction,
  ...howItWorks,
  ...fixedExample,
  checksCard,
] as const;

export type FixedCardId = (typeof fixedCards)[number]["id"];
