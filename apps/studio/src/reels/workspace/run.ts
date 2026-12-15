import type { ReelRunSpec, ReelPlan, ReelSwap } from "../draft/wire";
import { readReelPlan, readReelShape } from "../draft/wire";
import { hashReelRun, reelStop } from "../draft/identity";
import { stakeCount } from "../draft/score-reels";
import { requireContract } from "../../symbols/errors";
import {
  abs,
  compareFractions,
  formatFraction,
  fraction,
  parseFraction,
} from "../../symbols/exact";
import { decodePackedBytes, sameSymbolValue } from "../../symbols/results";
import { frozenJson } from "../../symbols/wire";
import type { SwapResult } from "../../targets/service";
import type {
  SymbolChecks,
  SymbolMetrics,
  SymbolRun,
} from "../../symbols/types";

export interface ReelRun extends Omit<SymbolRun, "plan"> {
  readonly plan: ReelPlan;
}

export interface SubmittedReelRun {
  readonly spec: ReelRunSpec;
  readonly run: ReelRun;
  readonly drawKeyIndices: Uint16Array;
  readonly shuffledSeedIds: Uint32Array;
  readonly runFingerprint: string;
}

export const exact = (n: bigint, d = 1n) => formatFraction(fraction(n, d));

export function expectValue(actual: unknown, expected: unknown, path: string) {
  requireContract(
    sameSymbolValue(actual, expected),
    path,
    "The service evidence does not match the submitted run.",
  );
}

export function population(
  keys: readonly string[],
  counts: readonly number[],
  unit: bigint,
): SymbolMetrics {
  let count = 0n;
  let hits = 0n;
  let total = 0n;
  let squares = 0n;
  keys.forEach((key, index) => {
    const { numerator, denominator } = parseFraction(key, "/keys/" + index);
    const weight = BigInt(counts[index] ?? 0);
    requireContract(
      numerator >= 0n && unit % denominator === 0n,
      "/keys/" + index,
      "Return must use the model's exact stake units.",
    );
    const payout = numerator * (unit / denominator);
    count += weight;
    if (payout) hits += weight;
    total += payout * weight;
    squares += payout * payout * weight;
  });
  return {
    counts,
    count: Number(count),
    payout: exact(total, unit),
    rtpPercent: count ? exact(100n * total, unit * count) : null,
    hitPercent: count ? exact(100n * hits, count) : null,
    variance: count
      ? exact(count * squares - total ** 2n, (unit * count) ** 2n)
      : null,
  };
}

function rateMatches(rate: string | null, target: number) {
  if (rate === null) return false;
  const { numerator, denominator } = parseFraction(rate);
  return (
    abs(numerator * 1_000_000n - BigInt(target) * denominator) <=
    100_000n * denominator
  );
}

function varianceMatches(actual: string | null, target: string) {
  if (actual === null) return false;
  const a = parseFraction(actual);
  const b = parseFraction(target);
  const denominators = a.denominator * b.denominator;
  const difference =
    400n * (a.numerator * b.denominator + b.numerator * a.denominator) -
    denominators;
  return (
    difference <= 0n ||
    difference ** 2n <= 640_000n * a.numerator * b.numerator * denominators
  );
}

function poolChecks(
  metrics: SymbolMetrics,
  spec: ReelRunSpec,
  plan: ReelPlan,
  full: boolean,
): SymbolChecks {
  return {
    rtp: rateMatches(metrics.rtpPercent, spec.rtpMicros),
    hitRate: rateMatches(metrics.hitPercent, spec.hitMicros),
    volatility: varianceMatches(metrics.variance, plan.targetVariance),
    poolSize: metrics.count === spec.poolSize,
    quotas: full,
  };
}

export function unpackSeeds(encoded: string, count: number) {
  const view = decodePackedBytes(encoded, count * 4, "/shuffledSeeds");
  return Uint32Array.from({ length: count }, (_, index) =>
    view.getUint32(index * 4),
  );
}

async function shuffle(seeds: number[], seed: number, signal: AbortSignal) {
  // Compute independent stream positions in batches, then apply swaps in descending order.
  for (let end = seeds.length - 1; end > 0; end -= 256) {
    signal.throwIfAborted();
    const lanes = Array.from(
      { length: Math.min(256, end) },
      (_, index) => end - index,
    );
    const others = await Promise.all(
      lanes.map((lane) => reelStop(4, BigInt(seed), lane, lane + 1)),
    );
    for (const [offset, lane] of lanes.entries()) {
      const other = others[offset]!;
      [seeds[lane], seeds[other]] = [seeds[other]!, seeds[lane]!];
    }
  }
}

export async function verifyRun(
  run: ReelRun,
  spec: ReelRunSpec,
  signal: AbortSignal,
  plan?: ReelPlan,
): Promise<SubmittedReelRun> {
  readReelPlan(run.plan, spec);
  if (plan) expectValue(run.plan, plan, "/plan");
  const units = BigInt(100 * stakeCount(spec.model));
  const quotas = new Map(run.plan.quotas.map(({ key, count }) => [key, count]));
  const support = new Map(
    run.plan.forecast.entries.map(({ key, mass }) => [key, mass]),
  );
  const candidate = run.keys.map(() => 0);
  const retained = run.keys.map(() => 0);
  const fills = run.keys.map<number | null>(() => null);
  const earliestByKey = run.keys.map((): number[] => []);
  const trace = decodePackedBytes(run.drawKeys, spec.budget * 2, "/drawKeys");
  const drawKeyIndices = new Uint16Array(spec.budget);
  const funded = run.keys.map((key) => quotas.get(key) ?? 0);

  requireContract(run.keys[0] === "0/1", "/keys/0", "Include the zero return.");
  let previous = fraction(-1n);
  for (const [index, key] of run.keys.entries()) {
    const current = parseFraction(key, "/keys/" + index);
    requireContract(
      compareFractions(previous, current) < 0,
      "/keys",
      "Sort distinct exact returns.",
    );
    previous = current;
  }
  const keys = new Set(run.keys);
  requireContract(
    run.plan.quotas.every(({ key }) => keys.has(key)),
    "/keys",
    "Preserve planned keys.",
  );

  for (let draw = 0; draw < spec.budget; draw++) {
    const index = trace.getUint16(draw * 2);
    const prior = candidate[index];
    requireContract(
      prior !== undefined,
      "/drawKeys",
      "A draw points outside the exact key table.",
    );
    drawKeyIndices[draw] = index;
    const count = prior + 1;
    candidate[index] = count;
    const quota = funded[index] ?? 0;
    if (count <= quota) {
      retained[index] = count;
      earliestByKey[index]!.push(spec.seed + draw);
      if (count === quota) fills[index] = draw + 1;
    }
  }

  run.keys.forEach((key, index) => {
    const observed = (candidate[index] ?? 0) > 0;
    requireContract(
      quotas.has(key) || (observed && run.plan.forecast.method === "estimated"),
      "/keys/" + index,
      "Only observed sampled omissions may extend the plan's keys.",
    );
    requireContract(
      !observed ||
        run.plan.forecast.method === "estimated" ||
        support.get(key) !== "0",
      "/drawKeys",
      "The trace includes an exactly unsupported return.",
    );
  });
  const earliest = earliestByKey.flat();
  const full = earliest.length === spec.poolSize;
  const retainedMetrics = population(run.keys, retained, units);
  const projected = population(
    run.plan.quotas.map(({ key }) => key),
    run.plan.quotas.map(({ count }) => count),
    units,
  );
  expectValue(run.plan.projected, projected, "/plan/projected");
  expectValue(
    run.plan.projectedChecks,
    poolChecks(projected, spec, run.plan, true),
    "/plan/projectedChecks",
  );
  expectValue(
    run.candidates,
    population(run.keys, candidate, units),
    "/candidates",
  );
  expectValue(run.retained, retainedMetrics, "/retained");
  expectValue(
    run.checks,
    poolChecks(retainedMetrics, spec, run.plan, full),
    "/checks",
  );
  expectValue(run.keyFillAt, fills, "/keyFillAt");
  expectValue(
    run.lastFillAt,
    full ? Math.max(...fills.map((fill) => fill ?? 0)) : null,
    "/lastFillAt",
  );

  const shuffledSeedIds = unpackSeeds(run.shuffledSeeds, earliest.length);
  await shuffle(earliest, spec.seed, signal);
  requireContract(
    shuffledSeedIds.every((seed, index) => seed === earliest[index]),
    "/shuffledSeeds",
    "Playback must contain the shuffled earliest retained seeds.",
  );
  const runFingerprint = await hashReelRun(spec, run.plan.quotas, []);
  signal.throwIfAborted();
  return {
    spec: frozenJson(spec),
    run: frozenJson(run),
    drawKeyIndices,
    shuffledSeedIds,
    runFingerprint,
  };
}

export function seedKey(source: SubmittedReelRun, seed: number) {
  return source.run.keys[source.drawKeyIndices[seed - source.spec.seed] ?? -1];
}

export async function editedPool(
  source: SubmittedReelRun,
  swaps: readonly ReelSwap[],
): Promise<SwapResult> {
  readReelShape("Swaps", swaps);
  const seeds = Array.from(source.shuffledSeedIds);
  // The map is keyed by seed so repeated swaps can replace the same slot.
  const retained = new Map(seeds.map((seed, index) => [seed, index] as const));
  for (const [index, swap] of swaps.entries()) {
    const slot = retained.get(swap.retainedSeed);
    const key = seedKey(source, swap.replacementSeed);
    requireContract(
      slot !== undefined &&
        key !== undefined &&
        !retained.has(swap.replacementSeed) &&
        seedKey(source, swap.retainedSeed) === key,
      "/swaps/" + index,
      "Swap a retained seed for a discarded seed with the same exact return.",
    );
    seeds[slot] = swap.replacementSeed;
    retained.delete(swap.retainedSeed);
    retained.set(swap.replacementSeed, slot);
  }
  return frozenJson({
    shuffledSeeds: seeds,
    fingerprint: swaps.length
      ? await hashReelRun(source.spec, source.run.plan.quotas, swaps)
      : source.runFingerprint,
  });
}
