import type { SubmittedSymbolRun } from "../../symbols/client";
import { requireContract } from "../../symbols/errors";
import {
  compareFractions,
  formatFraction,
  parseFraction,
  subtractFractions,
} from "../../symbols/exact";
import { sameSymbolValue } from "../../symbols/results";
import type { SymbolMethod, SymbolMetrics } from "../../symbols/types";
import { PAYOUTS } from "../../targets/service";
import type { Run, RunSpec, Swap, SwapResult } from "../../targets/service";
import type { ReelForecast, ReelModel, ReelSwap } from "../draft/wire";
import { readReelForecast } from "../draft/wire";
import { exact, expectValue, population } from "./run";
import type { SubmittedReelRun } from "./run";

interface HistoryEntry {
  readonly id: string;
  readonly label: string;
  readonly gameId: string;
  readonly gameTitle: string;
  readonly sourceRunId?: string;
}

export type HistoryRun = HistoryEntry &
  (
    | {
        readonly apiVersion: 1;
        readonly spec: RunSpec;
        readonly run: Run;
        readonly swaps?: readonly Swap[];
        readonly editedSeeds?: readonly number[];
      }
    | {
        readonly apiVersion: 2;
        readonly submitted: SubmittedSymbolRun;
        readonly swaps?: readonly Swap[];
        readonly editedSeeds?: readonly number[];
      }
    | {
        readonly apiVersion: 3;
        readonly submitted: SubmittedReelRun;
        readonly swaps?: readonly ReelSwap[];
        readonly edit?: SwapResult;
      }
  );

interface ComparisonPopulation {
  readonly quotas: readonly (number | null)[];
  readonly candidates: SymbolMetrics;
  readonly retained: SymbolMetrics;
  readonly deficits: readonly number[];
  readonly estimatedDraws: string;
  readonly lastFillAt: number | null;
  readonly method: SymbolMethod;
  readonly forecast: ReelForecast | null;
}

export interface ComparisonResult {
  readonly keys: readonly string[];
  readonly active: ComparisonPopulation;
  readonly baseline: ComparisonPopulation;
  readonly sharedSeeds: number;
  readonly sharedPercent: string | null;
  readonly candidateRtpDelta: string | null;
  readonly retainedRtpDelta: string | null;
}

export const modelNames = {
  1: "Fixed payouts",
  2: "Symbols",
  3: "Reel strips",
} as const;

export function comparisonSide(entry: HistoryRun) {
  const { apiVersion, gameId } = entry;
  switch (apiVersion) {
    case 1:
      return { apiVersion, gameId, spec: entry.spec, swaps: entry.swaps ?? [] };
    case 2:
      return {
        apiVersion,
        gameId,
        spec: entry.submitted.spec,
        swaps: entry.swaps ?? [],
      };
    case 3:
      return {
        apiVersion,
        gameId,
        spec: entry.submitted.spec,
        swaps: entry.swaps ?? [],
        runFingerprint: entry.submitted.runFingerprint,
      };
  }
}

const fixedKeys = PAYOUTS.map((value) => exact(BigInt(value * 2), 2n));

export function historyMetrics(entry: HistoryRun) {
  if (entry.apiVersion === 1) {
    const { run } = entry;
    return {
      keys: fixedKeys,
      quotas: fixedKeys.map((key, index) => ({
        key,
        count: run.plan.quotas[index]!,
      })),
      candidates: population(fixedKeys, run.candidates.counts, 2n),
      retained: population(fixedKeys, run.retained.counts, 2n),
      estimatedDraws: run.plan.estimatedDraws,
      lastFillAt: run.lastFillAt,
      method: "exact" as const,
      forecast: null,
      seeds: entry.editedSeeds ?? run.shuffledSeeds,
    };
  }
  const { run } = entry.submitted;
  return {
    keys: run.keys,
    quotas: run.plan.quotas,
    candidates: run.candidates,
    retained: run.retained,
    estimatedDraws: run.plan.estimatedDraws,
    lastFillAt: run.lastFillAt,
    method: run.plan.forecast.method,
    forecast: entry.apiVersion === 3 ? entry.submitted.run.plan.forecast : null,
    seeds:
      entry.apiVersion === 3
        ? (entry.edit?.shuffledSeeds ?? entry.submitted.shuffledSeedIds)
        : (entry.editedSeeds ?? entry.submitted.shuffledSeedIds),
  };
}

function aligned(
  keys: readonly string[],
  value: ReturnType<typeof historyMetrics>,
): ComparisonPopulation {
  const quotaMap = new Map(value.quotas.map(({ key, count }) => [key, count]));
  const index = new Map(value.keys.map((key, index) => [key, index]));
  const alignCounts = (metrics: SymbolMetrics) => ({
    ...metrics,
    counts: keys.map((key) => metrics.counts[index.get(key) ?? -1] ?? 0),
  });
  const quotas = keys.map((key) => quotaMap.get(key) ?? null);
  const retained = alignCounts(value.retained);
  return {
    quotas,
    retained,
    candidates: alignCounts(value.candidates),
    deficits: quotas.map((quota, index) =>
      Math.max(0, (quota ?? 0) - (retained.counts[index] ?? 0)),
    ),
    estimatedDraws: value.estimatedDraws,
    lastFillAt: value.lastFillAt,
    method: value.method,
    forecast: value.forecast,
  };
}

function delta(active: string | null, baseline: string | null) {
  return active === null || baseline === null
    ? null
    : formatFraction(
        subtractFractions(parseFraction(active), parseFraction(baseline)),
      );
}

export function checkComparison(
  result: ComparisonResult,
  active: HistoryRun,
  baseline: HistoryRun,
) {
  const a = historyMetrics(active);
  const b = historyMetrics(baseline);
  const keys = [...new Set([...a.keys, ...b.keys])].sort((left, right) =>
    compareFractions(parseFraction(left), parseFraction(right)),
  );
  const baselineSeeds = new Set(b.seeds);
  let sharedSeeds = 0;
  for (const seed of a.seeds) if (baselineSeeds.has(seed)) sharedSeeds++;
  requireContract(
    active.gameId === baseline.gameId,
    "/gameId",
    "Choose runs from the same game.",
  );
  if (result.active.forecast && active.apiVersion === 3)
    readReelForecast(result.active.forecast, active.submitted.spec);
  if (result.baseline.forecast && baseline.apiVersion === 3)
    readReelForecast(result.baseline.forecast, baseline.submitted.spec);
  expectValue(result.keys, keys, "/keys");
  expectValue(result.active, aligned(keys, a), "/active");
  expectValue(result.baseline, aligned(keys, b), "/baseline");
  expectValue(result.sharedSeeds, sharedSeeds, "/sharedSeeds");
  expectValue(
    result.sharedPercent,
    a.retained.count
      ? exact(100n * BigInt(sharedSeeds), BigInt(a.retained.count))
      : null,
    "/sharedPercent",
  );
  expectValue(
    result.candidateRtpDelta,
    delta(a.candidates.rtpPercent, b.candidates.rtpPercent),
    "/candidateRtpDelta",
  );
  expectValue(
    result.retainedRtpDelta,
    delta(a.retained.rtpPercent, b.retained.rtpPercent),
    "/retainedRtpDelta",
  );
  return result;
}

function describeRules(rules: ReelModel["rules"]) {
  if (rules.mode === "any") return "Any Pays";
  const direction =
    rules.direction === "both"
      ? "from both edges"
      : "from the " + rules.direction;
  return (
    "Lines " +
    direction +
    " · " +
    rules.paths.map((path) => path.map((row) => row + 1).join("–")).join(", ")
  );
}

export function reelChanges(active: ReelModel, baseline: ReelModel) {
  const changes: string[] = [];
  if (active.columns !== baseline.columns || active.rows !== baseline.rows) {
    changes.push(
      "Grid resized from " +
        baseline.columns +
        "×" +
        baseline.rows +
        " to " +
        active.columns +
        "×" +
        active.rows +
        ".",
    );
  }
  if (!sameSymbolValue(active.rules, baseline.rules)) {
    changes.push(
      "Rules changed from " +
        describeRules(baseline.rules) +
        " to " +
        describeRules(active.rules) +
        ".",
    );
  }
  const before = new Map(baseline.symbols.map((symbol) => [symbol.id, symbol]));
  for (const symbol of active.symbols) {
    const previous = before.get(symbol.id);
    if (!previous) {
      changes.push("Symbol " + symbol.id + " added.");
      continue;
    }
    before.delete(symbol.id);
    if (!sameSymbolValue(previous.tiers, symbol.tiers))
      changes.push("Awards changed for " + symbol.id + ".");
    if (previous.name !== symbol.name)
      changes.push(
        "Label changed from " + previous.name + " to " + symbol.name + ".",
      );
    if (previous.art !== symbol.art)
      changes.push("Artwork changed for " + symbol.id + ".");
  }
  for (const id of before.keys()) changes.push("Symbol " + id + " removed.");

  const n = Math.max(active.strips.length, baseline.strips.length);
  for (let reel = 0; reel < n; reel++) {
    const next = active.strips[reel]?.map((stop) => active.symbols[stop]!.id);
    const prior = baseline.strips[reel]?.map(
      (stop) => baseline.symbols[stop]!.id,
    );
    const name = "Reel " + (reel + 1);
    if (!next || !prior) {
      changes.push(name + (next ? " added." : " removed."));
    } else if (next.length !== prior.length) {
      changes.push(
        name +
          " resized from " +
          prior.length +
          " to " +
          next.length +
          " stops.",
      );
    } else if (!sameSymbolValue(next, prior)) {
      const reordered = sameSymbolValue([...next].sort(), [...prior].sort());
      const stops = next.flatMap((value, index) =>
        prior[index] === value
          ? []
          : [index + " (" + prior[index] + " → " + value + ")"],
      );
      changes.push(
        name +
          (reordered ? " reordered" : " replaced symbols") +
          " at stops " +
          stops.join(", ") +
          ".",
      );
    }
  }
  return changes;
}
