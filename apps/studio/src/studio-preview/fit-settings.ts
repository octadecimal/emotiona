import { awardUnits } from "../round-contract/resolution-exact";
import type { AllocationFraction } from "../targets/allocation-fraction";
import { buildAllocationLedger } from "../targets/lines-allocation";
import { mixHitRate } from "../targets/live-mix";
import { activeLines, tiers } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { fitVariants } from "./fit-variants";
import type { VariantScope } from "./fit-variants";
import { readPayCell } from "./paytable-model";
import { countStops, reelConstraints } from "./reel-constraints";
import { hasArrangementLimits } from "./reel-weighting";

export type FitScope =
  | { kind: "all"; awards: boolean; reels: boolean; reel?: number }
  | { kind: "paytable"; symbolId: string }
  | { kind: "reel"; reel: number }
  | VariantScope;

const units = (value: string) => BigInt(awardUnits([value], "exact"));
const maxUnits = (1n << 64n) - 1n;
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);
const budget = 64;
const maxSeconds = 20;
const parameterLimit = 32;

const fitSourceHelp =
  "In Reels, switch Draw source to Cyclic reel strips to use fitting.";
const fitWinRulesHelp =
  "Fitting requires classic line wins. In Win Rules, choose Restore classic line wins.";
export const fitArrangementHelp =
  "Use Clear arrangement limits in Reels to fit those counts.";

export function fitCountScope(draft: LinesDraft, scope: FitScope) {
  const included: number[] = [];
  const excluded: number[] = [];
  if (
    (scope.kind !== "all" && scope.kind !== "reel") ||
    (scope.kind === "all" && !scope.reels)
  )
    return { included, excluded };

  for (const reel of draft.strips.keys()) {
    if (scope.reel !== undefined && scope.reel !== reel) continue;
    const rows = draft.reelWeights?.find((entry) => entry.reel === reel)?.rows;
    (rows?.some(hasArrangementLimits) ? excluded : included).push(reel);
  }
  return { included, excluded };
}

function goal(value: AllocationFraction) {
  const numerator = value.numerator * 1_000_000n;
  return (numerator * 2n + value.denominator) / (2n * value.denominator);
}

type AwardKey = { symbolId: string; count: number };

function awardSettings(draft: LinesDraft, scope: FitScope) {
  const rows = new Map(
    draft.symbols.map((symbol) => [symbol.id, tiers.indexOf(symbol.tier)]),
  );
  const cells = draft.awards.map(({ symbolId, count, multiplier }) => {
    const key = { symbolId, count };
    const { rule, increment, policy } = readPayCell(draft, key);
    const amount = units(multiplier);
    const step = units(increment);
    const allowed =
      policy !== "Locked" &&
      ((scope.kind === "all" && scope.awards) ||
        (scope.kind === "paytable" && scope.symbolId === symbolId));
    return {
      key,
      amount,
      step,
      min: allowed ? (rule?.min ? units(rule.min) : step) : amount,
      max: allowed
        ? rule?.max
          ? units(rule.max)
          : max(amount, min(draft.targets.cap, maxUnits))
        : amount,
      independent: rule?.independent === true,
    };
  });
  const adjustable = (cell: (typeof cells)[number]) =>
    cell.min < cell.amount || cell.max > cell.amount;
  const order: [AwardKey, AwardKey][] = [];
  const pairs: [(typeof cells)[number], (typeof cells)[number]][] = [];
  const groups: (typeof cells)[] = [];
  for (const [index, cell] of cells.entries()) {
    const tied = cell.independent
      ? []
      : groups.filter((group) =>
          group.some(
            (peer) =>
              peer.amount === cell.amount &&
              (peer.key.symbolId === cell.key.symbolId ||
                peer.key.count === cell.key.count),
          ),
        );
    if (!cell.independent) {
      groups.push([cell, ...tied.flat()]);
      for (const group of tied) groups.splice(groups.indexOf(group), 1);
    }
    for (const peer of cells.slice(index + 1)) {
      if (
        cell.key.symbolId === peer.key.symbolId ||
        cell.key.count !== peer.key.count
      )
        continue;
      const a = rows.get(cell.key.symbolId) ?? 0;
      const b = rows.get(peer.key.symbolId) ?? 0;
      if (a !== b) pairs.push(a < b ? [cell, peer] : [peer, cell]);
    }
  }
  for (const group of groups) {
    if (group.some((cell) => !adjustable(cell))) {
      for (const cell of group) cell.min = cell.max = cell.amount;
    }
  }
  for (const [low, high] of pairs) {
    if (!adjustable(low) && !adjustable(high)) continue;
    if (low.amount > high.amount)
      throw new Error(
        "Correct paytable tier order before fitting these awards.",
      );
    if (!adjustable(low)) high.min = max(high.min, low.amount);
    else if (!adjustable(high)) low.max = min(low.max, high.amount);
    else order.push([low.key, high.key]);
  }
  const awards = cells.filter(adjustable).map((cell) => ({
    ...cell.key,
    min: cell.min.toString(),
    max: cell.max.toString(),
    increment: cell.step.toString(),
  }));
  const ties = groups
    .filter((group) => group.length > 1 && group.some(adjustable))
    .map((group) => group.map(({ key }) => key));
  return { awards, ties, awardOrder: order };
}

export function fitTargets(draft: LinesDraft) {
  const ledger = buildAllocationLedger(draft.targets);
  return { cap: ledger.cap, rtp: ledger.contribution, hit: mixHitRate(ledger) };
}

export function plannedExactPayouts(draft: LinesDraft) {
  const { zero, ranges } = buildAllocationLedger(draft.targets);
  const positive = ranges.flatMap(({ exacts }) =>
    exacts
      .filter(({ probability }) => probability.numerator > 0n)
      .map(({ payout }) => payout.toString()),
  );
  return zero.probability.numerator > 0n ? ["0", ...positive] : positive;
}

export function fitSettings(
  draft: LinesDraft,
  scope: FitScope,
  sampleSeed: number[],
) {
  const target = fitTargets(draft);
  const stopLocks = draft.lockedStops ?? [];
  const countLocks = (draft.reelConstraints ?? []).flatMap(({ reel, counts }) =>
    counts.map((lock) => ({ reel, ...lock })),
  );
  const variantScope =
    scope.kind === "arrangement" || scope.kind === "distribution"
      ? scope
      : undefined;
  const variants = variantScope && fitVariants(draft, variantScope, sampleSeed);
  if (variants?.kind === "strip") {
    const { reel } = variants;
    for (const { id, enabled, weight } of draft.symbols) {
      if (
        enabled &&
        weight.policy === "Locked" &&
        !countLocks.some((lock) => lock.reel === reel && lock.symbolId === id)
      )
        countLocks.push({
          reel,
          symbolId: id,
          count: countStops(draft.strips[reel] ?? [], id),
        });
    }
  }
  const requiredPayout = variantScope?.requiredPayout;
  if (requiredPayout && !plannedExactPayouts(draft).includes(requiredPayout))
    throw new Error("Choose an exact payout from the current planned mix.");
  const requiredPayouts = requiredPayout ? [requiredPayout] : [];
  const { included, excluded } = fitCountScope(draft, scope);
  const counts = draft.strips.flatMap((strip, reel) => {
    if (!included.includes(reel)) return [];
    const locks = stopLocks.filter((lock) => lock.reel === reel);
    const fixedCounts = reelConstraints(draft, reel).counts;
    const adjustable = draft.symbols.filter(
      ({ id, enabled, weight }) =>
        enabled &&
        weight.policy !== "Locked" &&
        !fixedCounts.some(({ symbolId }) => symbolId === id),
    );
    const movable = adjustable.reduce(
      (total, { id }) =>
        total +
        countStops(strip, id) -
        locks.filter(({ stop }) => strip[stop] === id).length,
      0,
    );
    if (!movable || adjustable.length < 2) return [];
    return adjustable.map(({ id: symbolId }) => {
      const min = locks.filter(({ stop }) => strip[stop] === symbolId).length;
      return { reel, symbolId, min, max: min + movable };
    });
  });
  const pay = awardSettings(draft, scope);
  if (
    pay.awards.length + counts.length > parameterLimit ||
    pay.awardOrder.length > 64
  )
    throw new Error(
      "Narrow the search to an award row or one reel to fit within the optimizer’s limits.",
    );
  if (!variants && !pay.awards.length && !counts.length)
    throw new Error(
      excluded.length
        ? `There are no adjustable awards or reel counts in this scope. ${fitArrangementHelp}`
        : "There are no adjustable awards or reel counts in this scope.",
    );
  return {
    iterations: budget,
    maxSeconds,
    samples: Math.min(
      128,
      Math.floor(16_384 / Math.max(1, activeLines(draft.lines).length)),
    ),
    sampleSeed,
    cap: target.cap.toString(),
    targetRtp: target.rtp === null ? null : goal(target.rtp).toString(),
    targetHitPpm: Number(goal(target.hit)),
    ...pay,
    counts,
    stopLocks,
    countLocks,
    ...(variants && { variants, constraints: { requiredPayouts } }),
  };
}

export type FitSettings = ReturnType<typeof fitSettings>;

// The optimizer accepts only cyclic strips with the classic v1 evaluator.
export function fitBlockReason(draft: LinesDraft, scope?: FitScope) {
  if (draft.maximumReturnPolicy)
    return "Fit requires the Hard stop maximum return policy.";
  if (scope?.kind === "distribution") {
    if (scope.feature)
      return !draft.freeSpins || !draft.featureWeights
        ? "Enable Free Spins and override its source with cell weights in Features to fit a feature distribution."
        : undefined;
    if (draft.freeSpins || draft.winRules)
      return "Base cell weights can be fitted with classic line wins. Use the separate Free Spins override to fit a feature distribution.";
    return draft.source !== "independent"
      ? "Choose Independent cell weights in Reels to fit the base distribution."
      : undefined;
  }
  if (draft.freeSpins)
    return "Optimization is unavailable with Free Spins. Use generation to evaluate settled rounds.";
  if (draft.winRules !== undefined)
    return draft.source === "independent"
      ? `${fitWinRulesHelp} ${fitSourceHelp}`
      : fitWinRulesHelp;
  if (draft.source === "independent") return fitSourceHelp;
  return undefined;
}
