import reference from "../../../../docs/solar-ridge/reference/runs.json";
import type {
  OverviewHistory,
  OverviewMetrics,
  OverviewRun,
} from "../overview/types";

const buckets = [
  { id: "zero", label: "0×" },
  { id: "under-one", label: "<1×" },
  { id: "one-to-two", label: "1–2×" },
  { id: "two-to-five", label: "2–5×" },
  { id: "five-to-ten", label: "5–10×" },
  { id: "ten-to-twenty", label: "10–20×" },
  { id: "twenty-to-fifty", label: "20–50×" },
  { id: "fifty-to-hundred", label: "50–100×" },
  { id: "hundred-plus", label: "100×+" },
] as const;

type Population = { counts: readonly number[]; n: number; twicePayout: number };
type ExampleResult = {
  name: string;
  budget: number;
  estimatedDraws: number;
  lastFillAt: number | null;
  candidates: Population;
  retained: Population;
};

function fixtureValue(values: readonly number[], index: number) {
  const value = values[index];
  if (value === undefined)
    throw new Error(`Missing overview fixture value at index ${index}`);
  return value;
}

function metrics({ counts, n, twicePayout }: Population): OverviewMetrics {
  const mean = twicePayout / (2 * n);
  const squaredHalfStakes = reference.payouts.reduce(
    (sum, payout, index) =>
      sum + (2 * payout) ** 2 * fixtureValue(counts, index),
    0,
  );
  return {
    count: n,
    rtpPercent: (100 * (twicePayout / 2)) / n,
    hitPercent: (100 * (n - fixtureValue(counts, 0))) / n,
    volatility: Math.sqrt(Math.max(0, squaredHalfStakes / (4 * n) - mean ** 2)),
  };
}

const targetPayout = reference.payouts.reduce(
  (sum, payout, index) =>
    sum + 2 * payout * fixtureValue(reference.quotas, index),
  0,
);
const targetVolatility =
  metrics({
    counts: reference.quotas,
    n: reference.poolSize,
    twicePayout: targetPayout,
  }).volatility ?? 0;

function within(value: number | null, target: number, tolerance: number) {
  return (
    value !== null && value >= target - tolerance && value <= target + tolerance
  );
}

function adapt(run: ExampleResult, label: string): OverviewRun {
  const retained = metrics(run.retained);
  return {
    id: run.name,
    label,
    seed: reference.seed,
    quotaMode: "Fitted quotas",
    budget: run.budget,
    poolSize: reference.poolSize,
    estimatedDraws: run.estimatedDraws,
    lastFillAt: run.lastFillAt,
    candidates: metrics(run.candidates),
    retained,
    buckets: buckets.map((bucket, index) => ({
      ...bucket,
      payout: fixtureValue(reference.payouts, index),
      quota: fixtureValue(reference.quotas, index),
      candidateCount: fixtureValue(run.candidates.counts, index),
      retainedCount: fixtureValue(run.retained.counts, index),
    })),
    targets: {
      rtpPercent: reference.rtpPercent,
      hitPercent: reference.hitPercent,
      volatility: targetVolatility,
      volatilityProfile: reference.volatility,
    },
    checks: {
      rtp: within(retained.rtpPercent, reference.rtpPercent, 0.1),
      hitRate: within(retained.hitPercent, reference.hitPercent, 0.1),
      volatility: within(retained.volatility, targetVolatility, 0.05),
      poolSize: retained.count === reference.poolSize,
      quotas: reference.quotas.every(
        (quota, index) => quota === run.retained.counts[index],
      ),
    },
  };
}

function referenceRun(name: string, label: string) {
  const run = reference.runs.find((fixture) => fixture.name === name);
  if (!run) throw new Error(`Unknown overview reference run: ${name}`);
  return adapt(run, label);
}

// emotiona_core::evaluate with the initial reference settings and a 90,000-draw budget.
const belowPoolPopulation: Population = {
  counts: [69926, 8393, 5450, 3432, 1537, 797, 324, 113, 28],
  n: 90000,
  twicePayout: 132995,
};

export const overviewRuns = {
  initial: referenceRun("initial", "Initial run"),
  tight: referenceRun("tight", "Tighter budget"),
  belowPool: adapt(
    {
      name: "below-pool-budget",
      budget: 90000,
      estimatedDraws: 196667,
      lastFillAt: null,
      candidates: belowPoolPopulation,
      retained: belowPoolPopulation,
    },
    "Budget below pool size",
  ),
  variant: referenceRun("variant-g32", "Changed generator"),
};

export const exampleHistory: OverviewHistory = {
  description:
    "Separate example history with 12 draws and 8 shuffled retained samples.",
  candidatePayouts: [0.5, 1.5, 0, 0, 3, 0.5, 0, 1.5, 0, 0, 0.5, 3],
  shuffledRetainedPayouts: [0, 3, 0, 0.5, 1.5, 0, 0.5, 0],
};
