import { fraction } from "../../targets/allocation-fraction";
import { share, zero } from "../../targets/live-mix-starter";
import type { PayoutRangeInput } from "../../targets/lines-allocation";
import { autoSetting, clusteringRange, weightRange } from "../lines-draft";
import type { DraftLine, LinesAward, LinesSymbol } from "../lines-draft";

export const fiveLines: readonly DraftLine[] = [
  { id: "middle", rows: [1, 1, 1, 1, 1] },
  { id: "top", rows: [0, 0, 0, 0, 0] },
  { id: "bottom", rows: [2, 2, 2, 2, 2] },
  { id: "valley", rows: [0, 1, 2, 1, 0] },
  { id: "peak", rows: [2, 1, 0, 1, 2] },
];

export interface StarterSymbolSpec {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly color: string;
  readonly tier: LinesSymbol["tier"];
  readonly groups: readonly string[];
  readonly weight: number;
  readonly clustering: number;
}

export function buildSymbols(
  specs: readonly StarterSymbolSpec[],
): readonly LinesSymbol[] {
  return specs.map(
    ({ id, name, icon, color, tier, groups, weight, clustering }) => ({
      id,
      name,
      icon,
      color,
      tier,
      groups,
      enabled: true,
      weight: autoSetting(weight, weightRange),
      clustering: autoSetting(clustering, clusteringRange),
    }),
  );
}

export function buildLineAwards(
  schedule: Readonly<Record<string, readonly [string, string, string]>>,
): readonly LinesAward[] {
  return Object.entries(schedule).flatMap(([symbolId, pays]) =>
    pays.map((multiplier, index) => ({
      symbolId,
      count: index + 3,
      multiplier,
    })),
  );
}

export function plannedRange(
  lower: bigint,
  upper: bigint,
  pays: readonly (readonly [bigint, bigint])[],
  distinctSeeds: number,
  locked = false,
): PayoutRangeInput {
  const mass = pays.reduce((total, [, weight]) => total + weight, 0n);
  return {
    lower,
    upper,
    share: share(fraction(mass, 10_000n), locked ? "locked" : "flexible"),
    minima: { distinctSeeds },
    exacts: pays.map(([payout, weight]) => ({
      payout,
      share: share(fraction(weight, mass)),
    })),
    remainder: { share: share(zero) },
  };
}
