import type { SceneCard } from "./scene";

const example = ".tour-concept";
const playback = "[data-tour='playback-milestone']";
const seed = "[data-tour='replayed-seed'] .playback-seed-current";
const selectedBucket = ".bucket-stats h3";

type CardDetail = Pick<
  SceneCard,
  "view" | "title" | "text" | "next" | "exercise"
>;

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
    text: "In Midnight Valley, let’s keep 100,000 results in 110,000 draws. Hit rate is how often a spin pays. Return to player (RTP) is the average share paid back. Volatility describes how much payouts vary.",
    next: "See the payout plan",
    targets: [".targets-input-panel h2"],
  },
  {
    id: "plan",
    view: "Targets",
    title: "Change the 100×+ odds",
    text: "Adjust the 100×+ odds. Watch the estimate and candidate RTP change while the quotas stay fixed.",
    next: "Start the first run",
    targets: ["[data-tour='planned-mix'] h2"],
    exercise: true,
  },
  {
    id: "generate",
    view: "Targets",
    title: "Generate the short run",
    text: "The practice odds reset. Generate with the original settings and a 110,000-draw budget.",
    next: "Control playback",
    targets: ["[data-tour-action='generate']"],
    exercise: true,
  },
  cardWithDetails(
    "first-fill",
    [
      ".playback-timeline",
      "[data-tour-playback-bucket='0']",
      "[data-tour-playback-bucket='0']",
      seed,
    ],
    [
      {
        view: "Playback",
        title: "Control playback",
        text: "Start playback, then pause it. If the run ends first, use Replay.",
        next: "Find the full bucket",
        exercise: true,
      },
      {
        view: "Playback",
        title: "Find the full bucket",
        text: "Use Jump to 0× fill to find the draw that supplies the last zero the plan calls for.",
        next: "Advance one draw",
        exercise: true,
      },
      {
        view: "Playback",
        title: "Advance one draw",
        text: "Use +1 draw or press Right Arrow on the Candidate draw slider. Watch the kept counts as the next draw arrives.",
        next: "Read the result",
        exercise: true,
      },
      {
        view: "Playback",
        title: "The extra draw is discarded",
        text: "Draw 90,096 also pays 0×. It counts in all draws. The 0× kept count stays at 70,000 and the total kept stays at 90,095.",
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
        exercise: true,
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
    [".overview-shortfall > :first-child", ".optimize-metrics > :first-child"],
    [
      {
        view: "Overview",
        title: "Search for better odds",
        text: "Start experiment to test odds over 32 generations. Each generation mixes and changes the more promising sets while the planned counts stay fixed.",
        next: "Read the estimate",
        exercise: true,
      },
      {
        view: "Optimize",
        title: "Read the estimate",
        text: "This is a prediction for the same planned counts. Run the selected odds to see whether they fill the pool within the budget.",
        next: "Test the new odds",
      },
    ],
  ),
  cardWithDetails(
    "compare",
    [".optimize-footer", ".compare-summary > :first-child", playback, playback],
    [
      {
        view: "Optimize",
        title: "Generate a variant",
        text: "Generate a separate run at the same 110,000-draw budget to test the generation 32 estimate.",
        next: "Compare both runs",
        exercise: true,
      },
      {
        view: "Compare",
        title: "Compare both runs",
        text: "Both runs have the same planned counts. The baseline missed 5,442 spots. All-draw RTP includes discards and rose from 74.01% to 108.72%. Kept-result RTP in the filled pool matches the 96% target.",
        next: "Revisit with Run",
      },
      {
        view: "Playback",
        title: "Revisit the short run",
        text: "Choose Short run in Run to revisit its 110,000-draw endpoint. Both runs keep their own results.",
        next: "Read the short run",
        exercise: true,
      },
      {
        view: "Playback",
        title: "Read the short run",
        text: "The short run used all 110,000 draws and left 5,442 spots unfilled. Use Run to see Better odds again.",
        next: "Find a rare spin",
      },
    ],
  ),
  cardWithDetails(
    "bucket",
    [
      selectedBucket,
      ".bucket-stats",
      ".bucket-list tbody tr:first-child",
      ".bucket-list tbody tr:first-child",
      "tr[data-tour-candidate='50430'][data-found='true']",
      seed,
    ],
    [
      {
        view: "Buckets",
        title: "Find a rare spin",
        text: "In Run, choose Reference to inspect the 100×+ bucket from a separate 500,000-draw run.",
        next: "Filter candidates",
        exercise: true,
      },
      {
        view: "Buckets",
        title: "Filter discarded results",
        text: "Choose Discarded to see the 150× candidates drawn after the bucket filled.",
        next: "Filter retained results",
        exercise: true,
      },
      {
        view: "Buckets",
        title: "Filter retained results",
        text: "Choose Retained to see the candidates that made it into the pool.",
        next: "Find kept seed 50,430",
        exercise: true,
      },
      {
        view: "Buckets",
        title: "Find kept seed 50,430",
        text: "Find seed 50,430 in the Retained list.",
        next: "Replay the retained result",
        exercise: true,
      },
      {
        view: "Buckets",
        title: "Replay the retained result",
        text: "Use Replay draw on seed 50,430 to return to its original draw.",
        next: "Inspect playback",
        exercise: true,
      },
      {
        view: "Playback",
        title: "Replay draw 2,140",
        text: "Replay takes you back to the original draw. You can inspect what happened without changing the pool.",
        next: "Try a swap",
      },
    ],
  ),
  {
    id: "practice-swap",
    view: "Buckets",
    title: "Swap a result and undo it",
    text: "Replace kept seed 50,430 with discarded seed 256,902 on a practice copy. Both pay 150×.",
    next: "Read the swap result",
    targets: [".bucket-swap details"],
    exercise: true,
  },
  {
    id: "swap",
    view: "Buckets",
    title: "The original results are unchanged",
    text: "The practice copy has its original selection and empty history. The three runs are ready to revisit.",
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
