import { fraction } from "./allocation-fraction";
import type { AllocationFraction } from "./allocation-fraction";
import type {
  AllocationShare,
  LinesAllocationInput,
  PayoutRangeInput,
} from "./lines-allocation";

export const wagerUnits = 1_000_000n;
export const targetRtp = fraction(96n, 100n);
export const noWin = fraction(65n, 100n);
export const one = fraction(1n);
export const zero = fraction(0n);

export function share(
  value: AllocationFraction,
  kind: AllocationShare["kind"] = "flexible",
): AllocationShare {
  return { kind, value };
}

function plannedRange(
  lower: bigint,
  upper: bigint,
  pays: readonly (readonly [bigint, bigint])[],
  seeds: number,
  locked = false,
): PayoutRangeInput {
  const mass = pays.reduce((total, [, weight]) => total + weight, 0n);
  return {
    lower,
    upper: upper * wagerUnits,
    share: share(fraction(mass, 10_000n), locked ? "locked" : "flexible"),
    minima: { distinctSeeds: seeds },
    exacts: pays.map(([payout, weight]) => ({
      payout,
      share: share(fraction(weight, mass)),
    })),
    remainder: { share: share(zero) },
  };
}

// These are authoring goals. They do not estimate the underlying reel game.
export const starterMix: LinesAllocationInput = {
  cap: 5000n * wagerUnits,
  zero: { share: share(noWin, "locked"), minima: { distinctSeeds: 45_000 } },
  ranges: [
    plannedRange(
      1n,
      1n,
      [
        [200_000n, 500n],
        [500_000n, 1000n],
      ],
      24_000,
    ),
    plannedRange(
      wagerUnits,
      5n,
      [
        [wagerUnits, 500n],
        [2n * wagerUnits, 700n],
        [3n * wagerUnits, 500n],
      ],
      18_000,
    ),
    plannedRange(
      5n * wagerUnits,
      20n,
      [
        [5n * wagerUnits, 20n],
        [10n * wagerUnits, 125n],
      ],
      9_000,
    ),
    plannedRange(20n * wagerUnits, 100n, [[25n * wagerUnits, 150n]], 3_600),
    plannedRange(
      100n * wagerUnits,
      5000n,
      [[100n * wagerUnits, 5n]],
      400,
      true,
    ),
  ],
};
