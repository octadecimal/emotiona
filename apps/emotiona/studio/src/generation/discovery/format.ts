import { bucketColor } from "../../model/bucket-color";
import { baseWager } from "../../round-contract/composed";
import type { LinesDraft } from "../../model/lines-draft";
import { buildAllocationLedger } from "../../model/lines-allocation";
import { payoutRange } from "../../runs/report";
import type { GenerationReport } from "../../runs/report";

export const pageSize = 12;
export const percent = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 4,
});
export const formatTime = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}.${Math.floor(ms / 100) % 10}`;
};

export function vesselShade(group: { readonly rangeSlot: number } | undefined) {
  return group ? bucketColor(group.rangeSlot) : "var(--color-muted)";
}

export function formatRate(rate: number): string {
  if (rate >= 1000) return `${(rate / 1000).toFixed(1)}k/s`;
  return `${Math.round(rate).toLocaleString()}/s`;
}

function fractionPercent(numerator: bigint, denominator: bigint): number {
  if (denominator === 0n) return 0;
  return Number((numerator * 100_000_000n) / denominator) / 1_000_000;
}

export function buildPlaceholderGroups(
  targets: LinesDraft["targets"] | undefined,
  maxRetained: number,
  wager: bigint = baseWager,
): GenerationReport["groups"] {
  if (!targets || typeof targets !== "object" || !("ranges" in targets)) {
    return [];
  }
  const ledger = buildAllocationLedger(targets, wager);
  const rawGroups: {
    id: string;
    rangeSlot: number;
    name: string;
    minimum: number;
    chance: number;
    buckets: { payout: bigint; probability: number; min: number }[];
  }[] = [];

  const zeroChance = fractionPercent(
    ledger.zero.probability.numerator,
    ledger.zero.probability.denominator,
  );
  if (zeroChance > 0) {
    const min = Math.max(1, ledger.zero.minima.distinctSeeds ?? 0);
    rawGroups.push({
      id: "0",
      rangeSlot: 0,
      name: "No win",
      minimum: ledger.zero.minima.distinctSeeds ?? 0,
      chance: zeroChance,
      buckets: [{ payout: 0n, probability: zeroChance, min }],
    });
  }

  for (const [index, range] of ledger.ranges.entries()) {
    const inputRange = targets.ranges[index];
    const lower = inputRange?.lower ?? range.remainder.lower;
    const rawUpper = inputRange?.upper ?? range.remainder.upper;
    const upper =
      inputRange && index < targets.ranges.length - 1 && rawUpper > lower
        ? rawUpper - 1n
        : rawUpper;
    const exacts = range.exacts
      .map((exact) => {
        const probability = fractionPercent(
          exact.probability.numerator,
          exact.probability.denominator,
        );
        return {
          payout: exact.payout,
          probability,
          min: Math.max(1, exact.minima.distinctSeeds ?? 0),
        };
      })
      .filter((item) => item.probability > 0);
    const chance = exacts.reduce((sum, item) => sum + item.probability, 0);
    if (exacts.length === 0 && chance <= 0) continue;
    rawGroups.push({
      id: lower.toString(),
      rangeSlot: index + 1,
      name: payoutRange(lower, upper),
      minimum: range.minima.distinctSeeds ?? 0,
      chance,
      buckets: exacts,
    });
  }

  const totalFloor = rawGroups.reduce(
    (sum, group) =>
      sum +
      Math.max(
        group.minimum,
        group.buckets.reduce((bSum, b) => bSum + b.min, 0),
      ),
    0,
  );
  const surplus = Math.max(0, maxRetained - totalFloor);
  const totalChance = Math.max(
    0.0001,
    rawGroups.reduce((sum, group) => sum + group.chance, 0),
  );

  return rawGroups.map((group) => {
    const groupFloor = Math.max(
      group.minimum,
      group.buckets.reduce((sum, b) => sum + b.min, 0),
    );
    const groupCap =
      maxRetained > 0
        ? Math.max(
            groupFloor,
            groupFloor + Math.round((surplus * group.chance) / totalChance),
          )
        : undefined;
    const groupChance = Math.max(0.0001, group.chance);
    return {
      id: group.id,
      rangeSlot: group.rangeSlot,
      name: group.name,
      minimum: group.minimum,
      retained: 0,
      covered: 0,
      chance: group.chance,
      retentionCap: groupCap,
      saturatedCount: 0,
      saturated: false,
      buckets: group.buckets.map((bucket) => ({
        payout: bucket.payout,
        probability: bucket.probability,
        retentionCap:
          groupCap !== undefined
            ? Math.max(
                bucket.min,
                Math.round((groupCap * bucket.probability) / groupChance),
              )
            : undefined,
        saturated: false,
        diversity: {
          distinctSeeds: 0,
          grids: 0,
          patterns: 0,
          experiences: 0,
        },
      })),
    };
  });
}

export function shortVesselLabel(name: string, isLastGroup: boolean): string {
  if (name === "No win") return "0×";
  if (name === "Below 1×") return "<1×";
  const andUp = /^([^×]+)× and up$/u.exec(name);
  if (andUp?.[1]) return `${andUp[1]}×+`;
  const openUpper = /^([^×]+)× to <([^×]+)×$/u.exec(name);
  if (openUpper?.[1] && openUpper[2]) return `${openUpper[1]}–${openUpper[2]}×`;
  const closedUpper = /^([^×]+)× to ([^×]+)×$/u.exec(name);
  if (closedUpper?.[1] && closedUpper[2]) {
    return isLastGroup
      ? `${closedUpper[1]}×+`
      : `${closedUpper[1]}–${closedUpper[2]}×`;
  }
  return name;
}

export function groupRtpContribution(
  group: GenerationReport["groups"][number],
  wager: bigint = baseWager,
): number {
  const divisor = Number(wager > 0n ? wager : baseWager);
  return group.buckets.reduce(
    (sum, item) => sum + (Number(item.payout) / divisor) * item.probability,
    0,
  );
}

/**
 * A minimum of zero is met once every payout in the bucket has a seed. A capped
 * bucket is full at its cap, and an uncapped one once its minimum is met.
 */
export function bucketQuota(group: {
  readonly minimum: number;
  readonly retained: number;
  readonly covered: number;
  readonly buckets: readonly unknown[];
  readonly retentionCap?: number | undefined;
  readonly saturated: boolean;
}) {
  const met =
    group.minimum === 0
      ? group.buckets.length > 0 && group.covered >= group.buckets.length
      : group.retained >= group.minimum;
  return { met, full: group.retentionCap ? group.saturated : met };
}

export function bucketStatus(
  { full, met }: { full: boolean; met: boolean },
  filling: boolean,
) {
  if (full) return "Full";
  if (filling) return "Filling";
  return met ? "Minimum met" : "Below minimum";
}
