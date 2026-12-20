import { baseWager } from "../round-contract/composed";
import type {
  DiversityCounts,
  DiversityMinima,
} from "../model/allocation-diversity";
import type { LinesAllocationInput } from "../model/lines-allocation";
import { buildAllocationLedger } from "../model/lines-allocation";
import { checkedMix, editMix } from "../model/live-mix";
import { multiplier } from "../model/live-mix-display";
import { share, zero } from "../model/live-mix-starter";
import {
  legacyMaxSeedBudget,
  maxRetainedSeeds,
  maxSeedBudget,
} from "../runs/client";
import type { RetentionPolicy } from "../runs/client";
import type { GenerationReport } from "../runs/report";
import { presets } from "./generate/presets";

export const legacyMaxRetainedSeeds = 2048;

export type BudgetLimits = {
  seedBudget: number;
  maxRetained: number;
  seconds: number;
};

export type ExtensionSource = {
  id: string;
  seedCount: number;
  maxRetained: number;
  failure: string | null;
  retentionPolicy: RetentionPolicy;
};

const baseFailures: Record<string, string> = {
  seed_budget: "Seed limit reached before the pool was complete.",
  retained_outcomes:
    "All positive payout buckets reached their retention caps before diversity minima were met. Extend the budget with a higher retained seed limit.",
  retention_limit: "Retained seed limit reached.",
  work_limit: "Worker attempt limit reached.",
  storage_limit: "Reserved checkpoint storage exhausted.",
  replay_failed: "The worker could not replay an outcome.",
  invalid_checkpoint: "The worker could not verify the checkpoint.",
};

export function inferredReportFailure(
  report: GenerationReport | null,
): string | null {
  if (!report) return null;
  if (report.missingKeys === 0 && report.shortfalls.length === 0) return null;
  return report.saturated ? "retained_outcomes" : "seed_budget";
}

export function describeGenerationFailure(
  failure: string | null | undefined,
  report: GenerationReport | null,
  { adviseOnUnfoundPayouts = true } = {},
): string | null {
  const suspectPayouts =
    report && adviseOnUnfoundPayouts
      ? unfoundPayoutsAfterLargeSearch(report)
      : [];
  if (report && suspectPayouts.length > 0) {
    const searched = report.searched - report.unclassifiedAttempts;
    const payouts = suspectPayouts
      .slice(0, 4)
      .map((payout) => multiplier(payout));
    const nMore = suspectPayouts.length - payouts.length;
    const list = payouts.join(", ") + (nMore > 0 ? ` and ${nMore} more` : "");
    const remaining = report.missingKeys - suspectPayouts.length;
    const missingNote =
      remaining > 0
        ? ` ${remaining.toLocaleString()} other ${remaining === 1 ? "payout is" : "payouts are"} missing.`
        : "";
    const message = `No seeds found for ${list} in ${searched.toLocaleString()} classified attempts. The game may be unable to pay ${suspectPayouts.length === 1 ? list : "these payouts"}.${missingNote}`;
    return failure && failure !== "seed_budget"
      ? `${baseFailures[failure] ?? "The worker stopped before completion."} ${message}`
      : message;
  }
  if (!failure) return null;
  if (
    failure === "retained_outcomes" &&
    report &&
    report.maxRetained >= maxRetainedSeeds
  ) {
    return "All positive payout buckets reached their retention caps at the maximum retained seed limit before diversity minima were met.";
  }
  if (failure === "seed_budget" && report) {
    if (report.missingKeys > 0) {
      const noun =
        report.missingKeys === 1 ? "target payout has" : "target payouts have";
      return `Seed limit reached: ${report.missingKeys.toLocaleString()} ${noun} no seeds yet.`;
    }
    if (report.shortfalls.length > 0) {
      const noun =
        report.shortfalls.length === 1 ? "diversity quota" : "diversity quotas";
      return `Seed limit reached: all payouts found, ${report.shortfalls.length.toLocaleString()} ${noun} unmet.`;
    }
  }
  return baseFailures[failure] ?? "The worker stopped before completion.";
}

export function canExtendSource(source: ExtensionSource): boolean {
  if (source.retentionPolicy === "global-limit") {
    return (
      source.seedCount < legacyMaxSeedBudget ||
      source.maxRetained < legacyMaxRetainedSeeds
    );
  }
  if (source.failure === "retained_outcomes") {
    return source.maxRetained < maxRetainedSeeds;
  }
  return (
    source.seedCount < maxSeedBudget || source.maxRetained < maxRetainedSeeds
  );
}

export function defaultExtensionBudget(
  source: ExtensionSource,
  defaultSeconds: number,
): BudgetLimits {
  if (source.retentionPolicy === "global-limit") {
    return {
      seedBudget: Math.min(legacyMaxSeedBudget, source.seedCount * 2),
      maxRetained: Math.min(legacyMaxRetainedSeeds, source.maxRetained * 2),
      seconds: defaultSeconds,
    };
  }
  if (source.failure === "retained_outcomes") {
    const nextRetained = Math.min(
      maxRetainedSeeds,
      Math.max(source.maxRetained + 1, source.maxRetained * 2),
    );
    const nextBudget = Math.min(
      maxSeedBudget,
      Math.max(source.seedCount, nextRetained),
    );
    return {
      seedBudget: nextBudget,
      maxRetained: Math.min(nextRetained, nextBudget),
      seconds: defaultSeconds,
    };
  }
  const nextBudget = Math.min(maxSeedBudget, source.seedCount * 2);
  const nextRetained =
    nextBudget > source.seedCount
      ? source.maxRetained
      : Math.min(maxRetainedSeeds, source.maxRetained * 2);
  return {
    seedBudget: nextBudget,
    maxRetained: Math.min(nextRetained, nextBudget),
    seconds: defaultSeconds,
  };
}

export type QuickExtendPlan = {
  budget: BudgetLimits;
  label: string;
};

export function quickExtendPlan(
  source: ExtensionSource,
  retainedFloor: number,
  defaultSeconds: number,
): QuickExtendPlan | null {
  if (!canExtendSource(source)) return null;
  const isLegacy = source.retentionPolicy === "global-limit";
  const retainedOnly = source.failure === "retained_outcomes";
  const seedCeiling = isLegacy ? legacyMaxSeedBudget : maxSeedBudget;
  const retainedCeiling = isLegacy ? legacyMaxRetainedSeeds : maxRetainedSeeds;
  const next = defaultExtensionBudget(source, defaultSeconds);

  if (!isLegacy && retainedFloor > next.maxRetained) {
    if (retainedFloor > retainedCeiling) return null;
    next.maxRetained = retainedFloor;
    next.seedBudget = Math.min(
      seedCeiling,
      Math.max(next.seedBudget, retainedFloor),
    );
    if (next.maxRetained > next.seedBudget) return null;
  }

  const grew = retainedOnly
    ? next.maxRetained > source.maxRetained
    : next.seedBudget > source.seedCount ||
      next.maxRetained > source.maxRetained;
  if (!grew) return null;

  const label =
    retainedOnly || next.seedBudget === source.seedCount
      ? `Raise cap to ${next.maxRetained.toLocaleString()}`
      : `Extend to ${next.seedBudget.toLocaleString()} seeds`;
  return { budget: next, label };
}

const diversityKeys = [
  "distinctSeeds",
  "grids",
  "patterns",
  "experiences",
] as const;

function clampMinimaToCounts(
  minima: DiversityMinima | undefined,
  actual: DiversityCounts | undefined,
): { minima: DiversityMinima | undefined; changed: boolean } {
  if (!minima || !actual) return { minima, changed: false };
  let changed = false;
  const next: Partial<Record<(typeof diversityKeys)[number], number>> = {};
  for (const key of diversityKeys) {
    const required = minima[key];
    if (required === undefined) continue;
    const found = actual[key];
    if (required > found) {
      next[key] = found;
      changed = true;
    } else {
      next[key] = required;
    }
  }
  return changed ? { minima: next, changed: true } : { minima, changed: false };
}

function rangeKey(lower: bigint, upper: bigint): string {
  return `${lower.toString()}:${upper.toString()}`;
}

export type MinimaAdjustmentPlan = {
  targets: LinesAllocationInput;
  adjustedCount: number;
};

export function lowerMinimaToFoundCounts(
  targets: LinesAllocationInput,
  report: GenerationReport,
  wager: bigint = baseWager,
): MinimaAdjustmentPlan | null {
  if (report.shortfalls.length === 0) return null;

  const exactShortfalls = new Map<bigint, DiversityCounts>();
  const remainderShortfalls = new Map<string, DiversityCounts>();
  const wholeRangeShortfalls = new Map<string, DiversityCounts>();

  for (const item of report.shortfalls) {
    if (item.scope === "exact") {
      exactShortfalls.set(item.lower, item.actual);
    } else if (item.scope === "remainder") {
      remainderShortfalls.set(rangeKey(item.lower, item.upper), item.actual);
    } else {
      wholeRangeShortfalls.set(rangeKey(item.lower, item.upper), item.actual);
    }
  }

  let adjustedCount = 0;

  const zeroResult = clampMinimaToCounts(
    targets.zero.minima,
    exactShortfalls.get(0n),
  );
  if (zeroResult.changed) adjustedCount += 1;
  const nextZero = zeroResult.changed
    ? {
        ...targets.zero,
        ...(zeroResult.minima ? { minima: zeroResult.minima } : {}),
      }
    : targets.zero;

  const nextRanges = targets.ranges.map((range, index) => {
    const isLast = index === targets.ranges.length - 1;
    const planUpper = isLast ? range.upper : range.upper - 1n;
    const key = rangeKey(range.lower, planUpper);

    const wholeResult = clampMinimaToCounts(
      range.minima,
      wholeRangeShortfalls.get(key),
    );
    if (wholeResult.changed) adjustedCount += 1;

    const remainderResult = clampMinimaToCounts(
      range.remainder.minima,
      remainderShortfalls.get(key),
    );
    if (remainderResult.changed) adjustedCount += 1;

    let exactChanged = false;
    const nextExacts = range.exacts.map((exact) => {
      const exactResult = clampMinimaToCounts(
        exact.minima,
        exactShortfalls.get(exact.payout),
      );
      if (!exactResult.changed) return exact;
      exactChanged = true;
      adjustedCount += 1;
      return {
        ...exact,
        ...(exactResult.minima ? { minima: exactResult.minima } : {}),
      };
    });

    if (!wholeResult.changed && !remainderResult.changed && !exactChanged) {
      return range;
    }

    return {
      ...range,
      ...(wholeResult.minima ? { minima: wholeResult.minima } : {}),
      exacts: nextExacts,
      remainder: remainderResult.changed
        ? {
            ...range.remainder,
            ...(remainderResult.minima
              ? { minima: remainderResult.minima }
              : {}),
          }
        : range.remainder,
    };
  });

  if (adjustedCount === 0) return null;

  try {
    const nextTargets = checkedMix(
      {
        ...targets,
        zero: nextZero,
        ranges: nextRanges,
      },
      undefined,
      wager,
    );
    return { targets: nextTargets, adjustedCount };
  } catch {
    return null;
  }
}

export function missingPayoutsFromReport(
  report: GenerationReport,
): readonly bigint[] {
  const missing: bigint[] = [];
  for (const group of report.groups) {
    for (const item of group.buckets) {
      if (item.diversity.distinctSeeds === 0) {
        missing.push(item.payout);
      }
    }
  }
  return missing.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function shortfallCount(report: GenerationReport): number {
  const buckets = report.groups.flatMap((group) => group.buckets);
  const missing = new Set(missingPayoutsFromReport(report));
  let count = report.missingKeys;
  for (const shortfall of report.shortfalls) {
    const { scope, lower, upper, actual } = shortfall;
    // A quota with actual coverage is a separate problem. Only merge a quota
    // when its entire payout scope is a single already-counted missing payout.
    if (actual.distinctSeeds === 0) {
      if (scope === "exact" && missing.has(lower)) continue;
      if (scope === "whole-range") {
        const covered = buckets.filter(
          ({ payout }) => lower <= payout && payout <= upper,
        );
        if (covered.length === 1 && missing.has(covered[0]!.payout)) continue;
      }
      if (scope === "remainder") {
        const payouts = report.groups.find(
          (group) => group.id === lower.toString(),
        )?.remainderPayouts;
        if (payouts?.length === 1 && missing.has(payouts[0]!)) continue;
      }
    }
    count += 1;
  }
  return count;
}

export function unfoundPayoutsAfterLargeSearch(
  report: GenerationReport,
): bigint[] {
  const classified = report.searched - report.unclassifiedAttempts;
  if (classified < presets.Standard.seedBudget) return [];

  // Target probability is not the natural hit rate. Ten nominal hits at the
  // target chance is a reason to inspect the rules, never proof of impossibility.
  return report.groups.flatMap((group) =>
    group.buckets
      .filter(
        (bucket) =>
          bucket.payout > 0n &&
          bucket.diversity.distinctSeeds === 0 &&
          (classified * bucket.probability) / 100 >= 10,
      )
      .map((bucket) => bucket.payout),
  );
}

export function firstMissingTargetGroup(
  report: GenerationReport,
  preferred: readonly bigint[] = [],
): GenerationReport["groups"][number] | undefined {
  return (
    report.groups.find((group) =>
      group.buckets.some((item) => preferred.includes(item.payout)),
    ) ??
    report.groups.find((group) =>
      group.buckets.some((item) => item.diversity.distinctSeeds === 0),
    )
  );
}

export type DropMissingPlan = {
  targets: LinesAllocationInput;
  droppedPayouts: readonly bigint[];
  adjustedMinimaCount: number;
};

export function dropMissingPayoutsAndRebalance(
  targets: LinesAllocationInput,
  report: GenerationReport,
  wager: bigint = baseWager,
): DropMissingPlan | null {
  const missing = missingPayoutsFromReport(report);
  if (missing.length === 0 || missing.includes(0n)) return null;

  const missingSet = new Set(missing);
  let ledger;
  try {
    ledger = buildAllocationLedger(targets, wager);
  } catch {
    return null;
  }

  // Every missing payout must be a positive exact in the current draft targets.
  const exactLocations = new Map<bigint, number>();
  for (const [rangeIndex, range] of ledger.ranges.entries()) {
    for (const exact of range.exacts) {
      if (exact.probability.numerator > 0n && missingSet.has(exact.payout)) {
        exactLocations.set(exact.payout, rangeIndex);
      }
    }
  }
  if (exactLocations.size !== missing.length) return null;

  let working: LinesAllocationInput = targets;
  const zeroedRanges = new Set<number>();
  const zeroedExacts = new Set<bigint>();

  try {
    for (const [rangeIndex, range] of working.ranges.entries()) {
      const rangeLedger = buildAllocationLedger(working, wager).ranges[
        rangeIndex
      ];
      if (!rangeLedger) return null;

      const missingInRange = range.exacts
        .filter(
          (exact, idx) =>
            missingSet.has(exact.payout) &&
            (rangeLedger.exacts[idx]?.probability.numerator ?? 0n) > 0n,
        )
        .map((exact) => exact.payout);
      if (missingInRange.length === 0) continue;

      const hasSurvivingPositiveChild =
        rangeLedger.remainder.probability.numerator > 0n ||
        rangeLedger.exacts.some(
          (exact) =>
            exact.probability.numerator > 0n && !missingSet.has(exact.payout),
        );

      if (!hasSurvivingPositiveChild) {
        // Every positive allocation in this range is missing: zero the whole range.
        const currentLedger = buildAllocationLedger(working, wager);
        working = {
          ...working,
          ranges: working.ranges.map((item, idx) => {
            const prob = currentLedger.ranges[idx]?.probability ?? zero;
            if (idx !== rangeIndex) {
              return { ...item, share: share(prob, item.share.kind) };
            }
            return {
              ...item,
              share: share(prob, "flexible"),
              minima: {},
              exacts: item.exacts.map((exact) =>
                missingSet.has(exact.payout) ? { ...exact, minima: {} } : exact,
              ),
            };
          }),
        };
        working = editMix(
          working,
          { range: rangeIndex },
          "chance",
          zero,
          wager,
        );
        // Temporarily lock this zeroed range so subsequent drops cannot push mass back onto it.
        working = {
          ...working,
          ranges: working.ranges.map((item, idx) =>
            idx === rangeIndex
              ? { ...item, share: share(zero, "locked"), minima: {} }
              : item,
          ),
        };
        zeroedRanges.add(rangeIndex);
      } else {
        for (const payout of missingInRange) {
          // Ensure this exact payout (and its range if locked) can be zeroed without shifting current probabilities.
          const currentLedger = buildAllocationLedger(working, wager);
          const currentRangeLedger = currentLedger.ranges[rangeIndex];
          working = {
            ...working,
            ranges: working.ranges.map((item, idx) => {
              const prob = currentLedger.ranges[idx]?.probability ?? zero;
              if (idx !== rangeIndex) {
                return { ...item, share: share(prob, item.share.kind) };
              }
              return {
                ...item,
                share: share(prob, "flexible"),
                exacts: item.exacts.map((exact, exactIdx) => {
                  const cond =
                    currentRangeLedger?.exacts[exactIdx]?.conditionalShare ??
                    exact.share.value;
                  return exact.payout === payout
                    ? { ...exact, share: share(cond, "flexible"), minima: {} }
                    : { ...exact, share: share(cond, exact.share.kind) };
                }),
                remainder: {
                  ...item.remainder,
                  share: share(
                    currentRangeLedger?.remainder.conditionalShare ??
                      item.remainder.share.value,
                    item.remainder.share.kind,
                  ),
                },
              };
            }),
          };
          working = editMix(
            working,
            { range: rangeIndex, payout },
            "chance",
            zero,
            wager,
          );
          // Lock the zeroed exact during remaining drops.
          working = {
            ...working,
            ranges: working.ranges.map((item, idx) =>
              idx === rangeIndex
                ? {
                    ...item,
                    exacts: item.exacts.map((exact) =>
                      exact.payout === payout
                        ? { ...exact, share: share(zero, "locked"), minima: {} }
                        : exact,
                    ),
                  }
                : item,
            ),
          };
          zeroedExacts.add(payout);
        }
      }
    }

    // Restore temporarily locked zeroed entries to flexible zero so designers can re-enable them later.
    working = {
      ...working,
      ranges: working.ranges.map((item, idx) => ({
        ...item,
        share: zeroedRanges.has(idx) ? share(zero, "flexible") : item.share,
        exacts: item.exacts.map((exact) =>
          zeroedExacts.has(exact.payout)
            ? { ...exact, share: share(zero, "flexible") }
            : exact,
        ),
      })),
    };

    const lowered = lowerMinimaToFoundCounts(working, report, wager);
    const finalTargets = checkedMix(
      lowered ? lowered.targets : working,
      undefined,
      wager,
    );
    const finalLedger = buildAllocationLedger(finalTargets, wager);

    // Confirm every missing payout now carries exact zero probability.
    for (const range of finalLedger.ranges) {
      for (const exact of range.exacts) {
        if (
          missingSet.has(exact.payout) &&
          exact.probability.numerator !== 0n
        ) {
          return null;
        }
      }
    }

    return {
      targets: finalTargets,
      droppedPayouts: missing,
      adjustedMinimaCount: lowered?.adjustedCount ?? 0,
    };
  } catch {
    return null;
  }
}
