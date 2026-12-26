import {
  fraction,
  lessThan,
  product,
  quotient,
  sum,
  type AllocationFraction,
} from "../round-contract/allocation-fraction";
import { buildAllocationLedger } from "./lines-allocation";
import type {
  LinesAllocationInput,
  LinesAllocationLedger,
  PayoutRangeInput,
} from "./lines-allocation";
import { checkedMix, mixHitRate, sameValue } from "./live-mix";
import {
  decimalInput,
  decimalText,
  multiplier,
  percent,
} from "./live-mix-display";
import { one, share, wagerUnits, zero } from "./live-mix-starter";
import type { TargetRequest } from "./round-target-intent";

export type VolatilityProfileId = "low" | "medium" | "high" | "extreme";

export interface VolatilityProfileDefinition {
  readonly id: VolatilityProfileId;
  readonly label: string;
  readonly summary: string;
  readonly hitRate: AllocationFraction;
}

export interface BuildVolatilityMixOptions {
  readonly cap?: bigint;
  readonly roundTargets?: readonly TargetRequest[];
  readonly wager?: bigint;
  readonly naturalLimit?: boolean;
  /** The payouts Low planned before 0.7×, to recognize games saved with them. */
  readonly earlier?: boolean;
}

export const TARGET_RTP_PRESETS = [92, 94, 96, 98] as const;
export const MIN_TARGET_RTP = fraction(92n, 100n);
export const MAX_TARGET_RTP = fraction(98n, 100n);

const DEFAULT_CAP = 5000n * wagerUnits;
const STANDARD_TEMPLATE_MIN_CAP = 500n * wagerUnits;
const BASE_TEMPLATE_RTP = fraction(96n, 100n);
const BASIS_POINTS = 10_000n;

export const VOLATILITY_PROFILES: readonly VolatilityProfileDefinition[] = [
  {
    id: "low",
    label: "Low",
    summary: "44% hits · frequent small wins",
    hitRate: fraction(44n, 100n),
  },
  {
    id: "medium",
    label: "Medium",
    summary: "35% hits · balanced pacing",
    hitRate: fraction(35n, 100n),
  },
  {
    id: "high",
    label: "High",
    summary: "25% hits · heavier mid & top hits",
    hitRate: fraction(25n, 100n),
  },
  {
    id: "extreme",
    label: "Extreme",
    summary: "16% hits · steep jackpot tail",
    hitRate: fraction(16n, 100n),
  },
] as const;

export function getVolatilityProfile(
  id: VolatilityProfileId,
): VolatilityProfileDefinition {
  const profile = VOLATILITY_PROFILES.find((entry) => entry.id === id);
  if (!profile) {
    throw new RangeError(`Unknown volatility profile "${String(id)}".`);
  }
  return profile;
}

function difference(
  a: AllocationFraction,
  b: AllocationFraction,
): AllocationFraction {
  return fraction(
    a.numerator * b.denominator - b.numerator * a.denominator,
    a.denominator * b.denominator,
  );
}

function bitLength(value: bigint): number {
  return value === 0n ? 0 : value.toString(2).length;
}

function fractionToNumber(value: AllocationFraction): number {
  const { numerator, denominator } = value;
  if (numerator === 0n) return 0;
  const shift = 60 - (bitLength(numerator) - bitLength(denominator));
  if (shift >= 0) {
    const scaled = (numerator << BigInt(shift)) / denominator;
    return Number(scaled) * 2 ** -shift;
  }
  const scaled = numerator / (denominator << BigInt(-shift));
  return Number(scaled) * 2 ** -shift;
}

function normalizeTargetRtp(rtp: AllocationFraction): AllocationFraction {
  const normalized = fraction(rtp.numerator, rtp.denominator);
  if (
    lessThan(normalized, MIN_TARGET_RTP) ||
    lessThan(MAX_TARGET_RTP, normalized)
  ) {
    throw new RangeError(
      `Target RTP must be between ${percent(MIN_TARGET_RTP)} and ${percent(MAX_TARGET_RTP)}.`,
    );
  }
  return normalized;
}

export function parseTargetRtpPercent(text: string): AllocationFraction {
  const parsed = decimalInput(text);
  return normalizeTargetRtp(quotient(parsed, fraction(100n)));
}

function assertRoundTargetsCompatible(
  roundTargets: readonly TargetRequest[] | undefined,
  targetRtp: AllocationFraction,
): void {
  if (!roundTargets?.length) return;
  for (const request of roundTargets) {
    for (const constraint of request.constraints) {
      if (
        constraint.metric === "bonus" &&
        constraint.relation === "=" &&
        lessThan(targetRtp, constraint.value)
      ) {
        throw new RangeError(
          `Target RTP ${percent(targetRtp)} is below the locked feature bonus target (${percent(constraint.value)}). Lower or clear the feature target first.`,
        );
      }
    }
  }
}

export function assertCapFeasible(
  cap: bigint,
  hitRate: AllocationFraction,
  targetRtp: AllocationFraction,
  contextLabel: string,
  wager: bigint = wagerUnits,
  naturalLimit = false,
): void {
  if (cap <= 0n) {
    throw new RangeError("Payout cap must be greater than 0×.");
  }
  if (wager <= 0n) {
    throw new RangeError("Wager must be positive.");
  }
  if (naturalLimit) return;
  const maxTotal = cap * hitRate.numerator * targetRtp.denominator;
  const requiredTotal = targetRtp.numerator * wager * hitRate.denominator;
  if (maxTotal < requiredTotal) {
    const requiredCap = quotient(
      product(targetRtp, fraction(wager, wagerUnits)),
      hitRate,
    );
    throw new RangeError(
      `${contextLabel} (${percent(hitRate)} hits) at ${percent(targetRtp)} RTP requires a payout cap of at least ${decimalText(requiredCap)}× (active cap is ${multiplier(cap)}).`,
    );
  }
}

interface StandardRangeSpec {
  readonly lower: bigint;
  readonly upperUnits: bigint | null;
  readonly pays: readonly (readonly [bigint, bigint])[];
  readonly distinctSeeds: number;
  readonly locked?: boolean;
}

interface StandardProfileTemplate {
  readonly zeroSeeds: number;
  readonly lowBalanceIndex: number;
  readonly highBalanceIndex: number;
  readonly ranges: readonly StandardRangeSpec[];
}

const STANDARD_TEMPLATES: Readonly<
  Record<VolatilityProfileId, StandardProfileTemplate>
> = {
  low: {
    zeroSeeds: 160,
    lowBalanceIndex: 0,
    highBalanceIndex: 2,
    ranges: [
      {
        lower: 1n,
        upperUnits: wagerUnits,
        pays: [
          [500_000n, 600n],
          [700_000n, 1000n],
        ],
        distinctSeeds: 110,
      },
      {
        lower: wagerUnits,
        upperUnits: 5n * wagerUnits,
        pays: [
          [wagerUnits, 890n],
          [2n * wagerUnits, 850n],
          [3n * wagerUnits, 620n],
        ],
        distinctSeeds: 84,
      },
      {
        lower: 5n * wagerUnits,
        upperUnits: 20n * wagerUnits,
        pays: [
          [5n * wagerUnits, 200n],
          [10n * wagerUnits, 200n],
        ],
        distinctSeeds: 36,
      },
      {
        lower: 20n * wagerUnits,
        upperUnits: 100n * wagerUnits,
        pays: [[25n * wagerUnits, 38n]],
        distinctSeeds: 6,
      },
      {
        lower: 100n * wagerUnits,
        upperUnits: null,
        pays: [[100n * wagerUnits, 2n]],
        distinctSeeds: 2,
        locked: true,
      },
    ],
  },
  // At 96% RTP and cap = 5000× this matches Studio's canonical starterMix.
  medium: {
    zeroSeeds: 180,
    lowBalanceIndex: 0,
    highBalanceIndex: 3,
    ranges: [
      {
        lower: 1n,
        upperUnits: wagerUnits,
        pays: [
          [200_000n, 500n],
          [500_000n, 1000n],
        ],
        distinctSeeds: 96,
      },
      {
        lower: wagerUnits,
        upperUnits: 5n * wagerUnits,
        pays: [
          [wagerUnits, 500n],
          [2n * wagerUnits, 700n],
          [3n * wagerUnits, 500n],
        ],
        distinctSeeds: 72,
      },
      {
        lower: 5n * wagerUnits,
        upperUnits: 20n * wagerUnits,
        pays: [
          [5n * wagerUnits, 20n],
          [10n * wagerUnits, 125n],
        ],
        distinctSeeds: 36,
      },
      {
        lower: 20n * wagerUnits,
        upperUnits: 100n * wagerUnits,
        pays: [[25n * wagerUnits, 150n]],
        distinctSeeds: 6,
      },
      {
        lower: 100n * wagerUnits,
        upperUnits: null,
        pays: [[100n * wagerUnits, 5n]],
        distinctSeeds: 2,
        locked: true,
      },
    ],
  },
  high: {
    zeroSeeds: 200,
    lowBalanceIndex: 0,
    highBalanceIndex: 3,
    ranges: [
      {
        lower: 1n,
        upperUnits: wagerUnits,
        pays: [
          [200_000n, 400n],
          [500_000n, 600n],
        ],
        distinctSeeds: 80,
      },
      {
        lower: wagerUnits,
        upperUnits: 5n * wagerUnits,
        pays: [
          [wagerUnits, 460n],
          [2n * wagerUnits, 480n],
          [3n * wagerUnits, 200n],
        ],
        distinctSeeds: 64,
      },
      {
        lower: 5n * wagerUnits,
        upperUnits: 20n * wagerUnits,
        pays: [
          [5n * wagerUnits, 110n],
          [10n * wagerUnits, 120n],
        ],
        distinctSeeds: 36,
      },
      {
        lower: 20n * wagerUnits,
        upperUnits: 100n * wagerUnits,
        pays: [
          [25n * wagerUnits, 90n],
          [50n * wagerUnits, 34n],
        ],
        distinctSeeds: 8,
      },
      {
        lower: 100n * wagerUnits,
        upperUnits: null,
        pays: [[250n * wagerUnits, 6n]],
        distinctSeeds: 2,
        locked: true,
      },
    ],
  },
  extreme: {
    zeroSeeds: 220,
    lowBalanceIndex: 0,
    highBalanceIndex: 3,
    ranges: [
      {
        lower: 1n,
        upperUnits: wagerUnits,
        pays: [
          [200_000n, 300n],
          [500_000n, 400n],
        ],
        distinctSeeds: 60,
      },
      {
        lower: wagerUnits,
        upperUnits: 5n * wagerUnits,
        pays: [
          [wagerUnits, 320n],
          [2n * wagerUnits, 220n],
          [3n * wagerUnits, 100n],
        ],
        distinctSeeds: 48,
      },
      {
        lower: 5n * wagerUnits,
        upperUnits: 20n * wagerUnits,
        pays: [
          [5n * wagerUnits, 70n],
          [10n * wagerUnits, 98n],
        ],
        distinctSeeds: 24,
      },
      {
        lower: 20n * wagerUnits,
        upperUnits: 100n * wagerUnits,
        pays: [
          [25n * wagerUnits, 50n],
          [60n * wagerUnits, 30n],
        ],
        distinctSeeds: 6,
      },
      {
        lower: 100n * wagerUnits,
        upperUnits: null,
        pays: [
          [150n * wagerUnits, 6n],
          [500n * wagerUnits, 6n],
        ],
        distinctSeeds: 2,
        locked: true,
      },
    ],
  },
};

function specMean(spec: StandardRangeSpec): AllocationFraction {
  const mass = spec.pays.reduce((total, [, weight]) => total + weight, 0n);
  const weightedSum = spec.pays.reduce(
    (total, [payout, weight]) => total + payout * weight,
    0n,
  );
  return fraction(weightedSum, mass * wagerUnits);
}

/** Low when it planned 0.75×, which awards in tenths can't pay. */
const EARLIER_LOW_TEMPLATE: StandardProfileTemplate = {
  ...STANDARD_TEMPLATES.low,
  ranges: STANDARD_TEMPLATES.low.ranges.map((spec, index) =>
    index === 0
      ? {
          ...spec,
          pays: [
            [500_000n, 800n],
            [750_000n, 800n],
          ],
        }
      : spec,
  ),
};

function buildStandardProfileMix(
  profileId: VolatilityProfileId,
  targetRtp: AllocationFraction,
  cap: bigint,
  roundTargets: readonly TargetRequest[] | undefined,
  template: StandardProfileTemplate,
): LinesAllocationInput {
  const profile = getVolatilityProfile(profileId);
  const zeroProbability = difference(one, profile.hitRate);

  const rangeMasses: AllocationFraction[] = template.ranges.map((spec) => {
    const mass = spec.pays.reduce((total, [, weight]) => total + weight, 0n);
    return fraction(mass, BASIS_POINTS);
  });

  if (!sameValue(targetRtp, BASE_TEMPLATE_RTP)) {
    const lowSpec = template.ranges[template.lowBalanceIndex];
    const highSpec = template.ranges[template.highBalanceIndex];
    const lowMass = rangeMasses[template.lowBalanceIndex];
    const highMass = rangeMasses[template.highBalanceIndex];
    if (!lowSpec || !highSpec || !lowMass || !highMass) {
      throw new RangeError("Invalid volatility profile template.");
    }
    const spread = difference(specMean(highSpec), specMean(lowSpec));
    if (lessThan(BASE_TEMPLATE_RTP, targetRtp)) {
      const delta = quotient(difference(targetRtp, BASE_TEMPLATE_RTP), spread);
      rangeMasses[template.lowBalanceIndex] = difference(lowMass, delta);
      rangeMasses[template.highBalanceIndex] = sum(highMass, delta);
    } else {
      const delta = quotient(difference(BASE_TEMPLATE_RTP, targetRtp), spread);
      rangeMasses[template.lowBalanceIndex] = sum(lowMass, delta);
      rangeMasses[template.highBalanceIndex] = difference(highMass, delta);
    }
  }

  const ranges: PayoutRangeInput[] = template.ranges.map((spec, index) => {
    const mass = spec.pays.reduce((total, [, weight]) => total + weight, 0n);
    const rangeProbability = rangeMasses[index] ?? zero;
    return {
      lower: spec.lower,
      upper: spec.upperUnits ?? cap,
      share: share(rangeProbability, spec.locked ? "locked" : "flexible"),
      minima: { distinctSeeds: spec.distinctSeeds },
      exacts: spec.pays.map(([payout, weight]) => ({
        payout,
        share: share(fraction(weight, mass)),
      })),
      remainder: { share: share(zero) },
    };
  });

  return checkedMix(
    {
      cap,
      zero: {
        share: share(zeroProbability, "locked"),
        minima: { distinctSeeds: template.zeroSeeds },
      },
      ranges,
      ...(roundTargets?.length ? { roundTargets } : {}),
    },
    { zeroProbability, rtp: targetRtp },
  );
}

interface AdaptiveProfileWeights {
  readonly maxAnchorUnits: bigint;
  readonly tight: AllocationFraction;
  readonly mid: AllocationFraction;
  readonly wide: AllocationFraction;
  readonly tail: AllocationFraction;
}

const ADAPTIVE_PROFILE_WEIGHTS: Readonly<
  Record<VolatilityProfileId, AdaptiveProfileWeights>
> = {
  low: {
    maxAnchorUnits: 100n * wagerUnits,
    tight: fraction(65n, 100n),
    mid: fraction(25n, 100n),
    wide: fraction(8n, 100n),
    tail: fraction(2n, 100n),
  },
  medium: {
    maxAnchorUnits: 100n * wagerUnits,
    tight: fraction(35n, 100n),
    mid: fraction(35n, 100n),
    wide: fraction(20n, 100n),
    tail: fraction(10n, 100n),
  },
  high: {
    maxAnchorUnits: 250n * wagerUnits,
    tight: fraction(15n, 100n),
    mid: fraction(25n, 100n),
    wide: fraction(30n, 100n),
    tail: fraction(30n, 100n),
  },
  extreme: {
    maxAnchorUnits: 500n * wagerUnits,
    tight: fraction(5n, 100n),
    mid: fraction(10n, 100n),
    wide: fraction(20n, 100n),
    tail: fraction(65n, 100n),
  },
};

const ADAPTIVE_ANCHOR_GRID: readonly bigint[] = [
  500_000n,
  wagerUnits,
  2n * wagerUnits,
  3n * wagerUnits,
  5n * wagerUnits,
  10n * wagerUnits,
  25n * wagerUnits,
  50n * wagerUnits,
  100n * wagerUnits,
  250n * wagerUnits,
];

function adaptiveRangeBounds(
  cap: bigint,
  wager: bigint = wagerUnits,
): readonly { readonly lower: bigint; readonly upper: bigint }[] {
  let rawCutoffs: readonly bigint[];
  if (wager >= 5n * wagerUnits) {
    rawCutoffs = [wager / 4n, wager, (wager * 5n) / 2n, wager * 10n];
  } else if (cap <= 10n * wager) {
    rawCutoffs = [wager, 2n * wager, 5n * wager];
  } else {
    rawCutoffs = [wager, 5n * wager, 20n * wager, 100n * wager];
  }
  const validCutoffs = [
    ...new Set(rawCutoffs.filter((cutoff) => cutoff > 1n && cutoff < cap)),
  ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const bounds: { lower: bigint; upper: bigint }[] = [];
  let lower = 1n;
  for (const cutoff of validCutoffs) {
    bounds.push({ lower, upper: cutoff });
    lower = cutoff;
  }
  bounds.push({ lower, upper: cap });
  return bounds;
}

function adaptiveAnchorGrid(wager: bigint): readonly bigint[] {
  if (wager === wagerUnits) return ADAPTIVE_ANCHOR_GRID;
  if (wager >= 5n * wagerUnits) {
    return [
      wager / 10n,
      wager / 5n,
      (wager * 2n) / 5n,
      (wager * 3n) / 4n,
      wager,
      (wager * 3n) / 2n,
      wager * 2n,
      wager * 4n,
      (wager * 15n) / 2n,
      wager * 15n,
      wager * 25n,
    ].filter((anchor) => anchor >= 1n);
  }
  return [
    wager / 2n,
    wager,
    2n * wager,
    3n * wager,
    5n * wager,
    10n * wager,
    25n * wager,
    50n * wager,
    100n * wager,
    250n * wager,
  ].filter((anchor) => anchor >= 1n);
}

function addTwoAnchorDistribution(
  weights: Map<bigint, AllocationFraction>,
  lowPayout: bigint,
  highPayout: bigint,
  componentWeight: AllocationFraction,
  hitRate: AllocationFraction,
  targetRtp: AllocationFraction,
  wager: bigint = wagerUnits,
): void {
  if (componentWeight.numerator === 0n) return;
  const scaledHit = product(componentWeight, hitRate);
  const scaledRtp = product(componentWeight, targetRtp);
  if (lowPayout === highPayout) {
    weights.set(lowPayout, sum(weights.get(lowPayout) ?? zero, scaledHit));
    return;
  }
  const lowMult = fraction(lowPayout, wager);
  const highMult = fraction(highPayout, wager);
  const highMass = quotient(
    difference(scaledRtp, product(scaledHit, lowMult)),
    difference(highMult, lowMult),
  );
  const lowMass = difference(scaledHit, highMass);
  weights.set(lowPayout, sum(weights.get(lowPayout) ?? zero, lowMass));
  weights.set(highPayout, sum(weights.get(highPayout) ?? zero, highMass));
}

function buildCapAdaptiveProfileMix(
  profileId: VolatilityProfileId,
  targetRtp: AllocationFraction,
  cap: bigint,
  roundTargets: readonly TargetRequest[] | undefined,
  wager: bigint = wagerUnits,
  hitRateOverride?: AllocationFraction,
): LinesAllocationInput {
  const profile = getVolatilityProfile(profileId);
  const hitRate = hitRateOverride ?? profile.hitRate;
  const config = ADAPTIVE_PROFILE_WEIGHTS[profileId];
  const zeroProbability = difference(one, hitRate);
  const bounds = adaptiveRangeBounds(cap, wager);
  const anchorGrid = adaptiveAnchorGrid(wager);

  const rangeExactLists: bigint[][] = bounds.map(({ lower, upper }, index) => {
    const isFinal = index === bounds.length - 1;
    const lastKey = isFinal ? upper : upper - 1n;
    const selected = anchorGrid.filter(
      (anchor) => anchor >= lower && anchor <= lastKey,
    );
    if (isFinal && !selected.includes(cap)) {
      selected.push(cap);
    }
    if (selected.length === 0) {
      selected.push(lower === 1n && upper > 1n ? upper / 2n : lower);
    }
    selected.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return selected;
  });

  const allAnchors = rangeExactLists.flat();
  const conditionalMean = quotient(targetRtp, hitRate);
  const anchorWeights = new Map<bigint, AllocationFraction>();

  const capMult = fraction(cap, wager);
  if (sameValue(capMult, conditionalMean)) {
    anchorWeights.set(cap, hitRate);
  } else {
    const maxAnchor =
      wager === wagerUnits
        ? config.maxAnchorUnits
        : wager >= 5n * wagerUnits
          ? (config.maxAnchorUnits * wager) / (10n * wagerUnits)
          : (config.maxAnchorUnits * wager) / wagerUnits;
    const preferredAnchors = allAnchors.filter((anchor) => anchor <= maxAnchor);
    const highestPreferred = preferredAnchors[preferredAnchors.length - 1];
    const activeAnchors =
      highestPreferred !== undefined &&
      !lessThan(fraction(highestPreferred, wager), conditionalMean)
        ? preferredAnchors
        : allAnchors;

    const belowOrEqual: bigint[] = [];
    const aboveOrEqual: bigint[] = [];
    for (const anchor of activeAnchors) {
      const mult = fraction(anchor, wager);
      if (!lessThan(conditionalMean, mult)) belowOrEqual.push(anchor);
      if (!lessThan(mult, conditionalMean)) aboveOrEqual.push(anchor);
    }

    const tightLo = belowOrEqual[belowOrEqual.length - 1] ?? activeAnchors[0];
    const tightHi = aboveOrEqual[0] ?? activeAnchors[activeAnchors.length - 1];
    const midLo = belowOrEqual[Math.max(0, belowOrEqual.length - 2)] ?? tightLo;
    const midHi = aboveOrEqual[Math.min(aboveOrEqual.length - 1, 1)] ?? tightHi;
    const wideLo = belowOrEqual[0] ?? tightLo;
    const wideHi =
      aboveOrEqual[Math.max(0, aboveOrEqual.length - 2)] ?? tightHi;
    const tailLo = belowOrEqual[0] ?? tightLo;
    const tailHi = aboveOrEqual[aboveOrEqual.length - 1] ?? tightHi;

    if (
      tightLo === undefined ||
      tightHi === undefined ||
      midLo === undefined ||
      midHi === undefined ||
      wideLo === undefined ||
      wideHi === undefined ||
      tailLo === undefined ||
      tailHi === undefined
    ) {
      throw new RangeError("Unable to construct payout anchors for this cap.");
    }

    addTwoAnchorDistribution(
      anchorWeights,
      tightLo,
      tightHi,
      config.tight,
      hitRate,
      targetRtp,
      wager,
    );
    addTwoAnchorDistribution(
      anchorWeights,
      midLo,
      midHi,
      config.mid,
      hitRate,
      targetRtp,
      wager,
    );
    addTwoAnchorDistribution(
      anchorWeights,
      wideLo,
      wideHi,
      config.wide,
      hitRate,
      targetRtp,
      wager,
    );
    addTwoAnchorDistribution(
      anchorWeights,
      tailLo,
      tailHi,
      config.tail,
      hitRate,
      targetRtp,
      wager,
    );
  }

  const seedDefaults =
    cap >= 100n * wager ? [96, 72, 36, 6, 2] : [16, 12, 8, 6, 2];
  const zeroSeeds =
    zeroProbability.numerator === 0n ? 0 : cap >= 100n * wager ? 160 : 24;
  const lockFinal = bounds.length >= 4;

  const ranges: PayoutRangeInput[] = bounds.map(({ lower, upper }, index) => {
    const isFinal = index === bounds.length - 1;
    const exactPayouts = rangeExactLists[index] ?? [];
    const rangeMass = exactPayouts.reduce(
      (total, payout) => sum(total, anchorWeights.get(payout) ?? zero),
      zero,
    );
    const equalFallback =
      exactPayouts.length > 0
        ? fraction(1n, BigInt(exactPayouts.length))
        : zero;
    // A range with no probability has no reachable payouts to sample.
    const distinctSeeds =
      rangeMass.numerator === 0n
        ? 0
        : (seedDefaults[Math.min(index, seedDefaults.length - 1)] ?? 2);
    return {
      lower,
      upper,
      share: share(rangeMass, isFinal && lockFinal ? "locked" : "flexible"),
      minima: { distinctSeeds },
      exacts: exactPayouts.map((payout) => {
        const mass = anchorWeights.get(payout) ?? zero;
        const conditionalShare =
          rangeMass.numerator > 0n ? quotient(mass, rangeMass) : equalFallback;
        return { payout, share: share(conditionalShare) };
      }),
      remainder: { share: share(zero) },
    };
  });

  return checkedMix(
    {
      cap,
      zero: {
        share: share(zeroProbability, "locked"),
        minima: { distinctSeeds: zeroSeeds },
      },
      ranges,
      ...(roundTargets?.length ? { roundTargets } : {}),
    },
    { zeroProbability, rtp: targetRtp },
    wager,
  );
}

/**
 * Builds an exact BigInt rational payout mix for one of the four Volatility
 * Profiles at the requested Target RTP (within 92%–98%).
 */
export function buildVolatilityMix(
  profileId: VolatilityProfileId,
  rtp: AllocationFraction,
  options?: BuildVolatilityMixOptions,
): LinesAllocationInput {
  const profile = getVolatilityProfile(profileId);
  const targetRtp = normalizeTargetRtp(rtp);
  const cap = options?.cap ?? DEFAULT_CAP;
  const roundTargets = options?.roundTargets;
  const wager = options?.wager ?? wagerUnits;
  const naturalLimit = options?.naturalLimit ?? false;

  assertRoundTargetsCompatible(roundTargets, targetRtp);
  assertCapFeasible(
    cap,
    profile.hitRate,
    targetRtp,
    `${profile.label} volatility`,
    wager,
    naturalLimit,
  );

  if (wager === wagerUnits && cap >= STANDARD_TEMPLATE_MIN_CAP) {
    return buildStandardProfileMix(
      profileId,
      targetRtp,
      cap,
      roundTargets,
      options?.earlier && profileId === "low"
        ? EARLIER_LOW_TEMPLATE
        : STANDARD_TEMPLATES[profileId],
    );
  }
  return buildCapAdaptiveProfileMix(
    profileId,
    targetRtp,
    cap,
    roundTargets,
    wager,
  );
}

/**
 * Builds a valid, cap-feasible cost-scaled default payout mix for an alternate
 * wager mode (Ante Bet or Buy Bonus) at the requested Target RTP.
 */
export function buildDefaultWagerMix(
  cap: bigint,
  wager: bigint,
  rtp: AllocationFraction = BASE_TEMPLATE_RTP,
  options?: {
    readonly roundTargets?: readonly TargetRequest[];
    readonly naturalLimit?: boolean;
  },
): LinesAllocationInput {
  const targetRtp = normalizeTargetRtp(rtp);
  const roundTargets = options?.roundTargets;
  const naturalLimit = options?.naturalLimit ?? false;
  assertRoundTargetsCompatible(roundTargets, targetRtp);

  if (wager === wagerUnits) {
    return buildVolatilityMix("medium", targetRtp, {
      cap,
      ...(roundTargets ? { roundTargets } : {}),
      naturalLimit,
    });
  }

  // Buy Bonus (>= 5× base wager) enters a bonus directly, so almost every round
  // pays a positive return. Use a 95% default hit rate (clamped up to 98%/100%
  // when cap is tight) with cost-scaled brackets around `wager`.
  if (wager >= 5n * wagerUnits) {
    const preferredHitRates = [
      fraction(95n, 100n),
      fraction(98n, 100n),
      one,
    ] as const;
    const chosenHitRate =
      preferredHitRates.find(
        (candidate) =>
          cap * candidate.numerator * targetRtp.denominator >=
          targetRtp.numerator * wager * candidate.denominator,
      ) ?? preferredHitRates[0];
    assertCapFeasible(
      cap,
      chosenHitRate,
      targetRtp,
      "Buy Bonus mix",
      wager,
      naturalLimit,
    );
    return buildCapAdaptiveProfileMix(
      "medium",
      targetRtp,
      cap,
      roundTargets,
      wager,
      chosenHitRate,
    );
  }

  return buildVolatilityMix("medium", targetRtp, {
    cap,
    wager,
    ...(roundTargets ? { roundTargets } : {}),
    naturalLimit,
  });
}

/**
 * Computes exact theoretical standard deviation σ = sqrt(E[(X/W)^2] - E[X/W]^2)
 * from the allocation ledger. Returns null whenever any probability sits in an
 * unresolved bucket or a non-exact remainder bucket.
 */
export function mixVolatilitySigma(
  ledger: LinesAllocationLedger,
  wager: bigint = ledger.wager,
): number | null {
  if (ledger.unresolved.numerator !== 0n || !ledger.contribution) {
    return null;
  }
  let totalProbability = ledger.zero.probability;
  let secondMoment = zero;
  for (const range of ledger.ranges) {
    if (range.remainder.probability.numerator !== 0n) {
      return null;
    }
    totalProbability = sum(totalProbability, range.probability);
    for (const exact of range.exacts) {
      if (exact.probability.numerator === 0n) continue;
      const x = fraction(exact.payout, wager);
      const xSquared = product(x, x);
      secondMoment = sum(secondMoment, product(exact.probability, xSquared));
    }
  }
  if (!sameValue(totalProbability, one)) {
    return null;
  }
  const meanSquared = product(ledger.contribution, ledger.contribution);
  const varianceNumerator =
    secondMoment.numerator * meanSquared.denominator -
    meanSquared.numerator * secondMoment.denominator;
  if (varianceNumerator <= 0n) return 0;
  const variance = fraction(
    varianceNumerator,
    secondMoment.denominator * meanSquared.denominator,
  );
  return Math.sqrt(fractionToNumber(variance));
}

function sameLedgerDistribution(
  left: LinesAllocationLedger,
  right: LinesAllocationLedger,
): boolean {
  if (left.cap !== right.cap) return false;
  if (!sameValue(left.zero.probability, right.zero.probability)) return false;
  if (left.ranges.length !== right.ranges.length) return false;
  for (let index = 0; index < left.ranges.length; index += 1) {
    const a = left.ranges[index];
    const b = right.ranges[index];
    if (!a || !b) return false;
    if (
      a.remainder.lower !== b.remainder.lower ||
      a.remainder.upper !== b.remainder.upper ||
      !sameValue(a.probability, b.probability) ||
      !sameValue(a.remainder.probability, b.remainder.probability) ||
      a.exacts.length !== b.exacts.length
    ) {
      return false;
    }
    for (let exactIndex = 0; exactIndex < a.exacts.length; exactIndex += 1) {
      const exactA = a.exacts[exactIndex];
      const exactB = b.exacts[exactIndex];
      if (
        !exactA ||
        !exactB ||
        exactA.payout !== exactB.payout ||
        !sameValue(exactA.probability, exactB.probability)
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Returns the active Volatility Profile ID when the mix exactly matches one of
 * the four canonical profile distributions at its active RTP and cap, or null
 * for custom mixes.
 */
export function detectVolatilityProfile(
  input: LinesAllocationInput,
  wager: bigint = wagerUnits,
): VolatilityProfileId | null {
  let ledger: LinesAllocationLedger;
  try {
    ledger = buildAllocationLedger(input, wager);
  } catch {
    return null;
  }
  if (ledger.unresolved.numerator !== 0n || !ledger.contribution) {
    return null;
  }
  if (
    lessThan(ledger.contribution, MIN_TARGET_RTP) ||
    lessThan(MAX_TARGET_RTP, ledger.contribution)
  ) {
    return null;
  }
  const hitRate = mixHitRate(ledger);
  const match = VOLATILITY_PROFILES.find((profile) =>
    sameValue(profile.hitRate, hitRate),
  );
  if (!match) return null;
  try {
    const { contribution } = ledger;
    const matches = [false, true].some((earlier) => {
      const options = { cap: input.cap, wager, earlier };
      const canonical = buildVolatilityMix(match.id, contribution, options);
      return sameLedgerDistribution(
        ledger,
        buildAllocationLedger(canonical, wager),
      );
    });
    return matches ? match.id : null;
  } catch {
    return null;
  }
}

function conditionalLedger(
  input: LinesAllocationInput,
  wager: bigint = wagerUnits,
): LinesAllocationLedger {
  return buildAllocationLedger(
    {
      ...input,
      zero: { share: share(zero) },
      ranges: input.ranges.map((range) => ({ ...range, share: share(one) })),
    },
    wager,
  );
}

/**
 * Rescales an arbitrary valid mix to a new Target RTP within 92%–98% while
 * preserving its exact hit rate, locked ranges, internal range shapes, seed
 * minima, and roundTargets.
 */
export function rescaleMixRtp(
  input: LinesAllocationInput,
  nextRtp: AllocationFraction,
  wager: bigint = wagerUnits,
  naturalLimit = false,
): LinesAllocationInput {
  const targetRtp = normalizeTargetRtp(nextRtp);
  assertRoundTargetsCompatible(input.roundTargets, targetRtp);

  const before = buildAllocationLedger(input, wager);
  if (before.unresolved.numerator > 0n || !before.contribution) {
    throw new RangeError(
      "Resolve all payout allocations before changing Target RTP.",
    );
  }
  const hitRate = mixHitRate(before);
  assertCapFeasible(
    input.cap,
    hitRate,
    targetRtp,
    "This mix",
    wager,
    naturalLimit,
  );

  if (sameValue(before.contribution, targetRtp)) {
    return checkedMix(
      input,
      {
        zeroProbability: before.zero.probability,
        rtp: targetRtp,
      },
      wager,
    );
  }

  const conditional = conditionalLedger(input, wager);
  const rtpScale = wager === wagerUnits ? one : fraction(wagerUnits, wager);
  let fixedMass = before.zero.probability;
  let fixedRtp = zero;

  const flexible: {
    readonly index: number;
    readonly probability: AllocationFraction;
    readonly mean: AllocationFraction;
  }[] = [];

  for (let index = 0; index < input.ranges.length; index += 1) {
    const rangeInput = input.ranges[index];
    const currentRange = before.ranges[index];
    if (!rangeInput || !currentRange) continue;
    const baseMean =
      currentRange.mean ?? conditional.ranges[index]?.mean ?? null;
    const mean =
      baseMean === null
        ? null
        : wager === wagerUnits
          ? baseMean
          : product(baseMean, rtpScale);
    if (rangeInput.share.kind === "flexible" && mean !== null) {
      flexible.push({
        index,
        probability: currentRange.probability,
        mean,
      });
    } else {
      fixedMass = sum(fixedMass, currentRange.probability);
      if (currentRange.contribution === null) {
        throw new RangeError(
          "Define all range means before changing Target RTP.",
        );
      }
      fixedRtp = sum(fixedRtp, currentRange.contribution);
    }
  }

  const remainingMass = difference(one, fixedMass);
  if (flexible.length === 0 || remainingMass.numerator === 0n) {
    throw new RangeError(
      `Locked ranges prevent changing Target RTP to ${percent(targetRtp)}. Unlock at least two ranges with different mean payouts.`,
    );
  }

  if (lessThan(targetRtp, fixedRtp)) {
    throw new RangeError(
      `Locked ranges already contribute ${percent(fixedRtp)} RTP, exceeding ${percent(targetRtp)}. Unlock a range to lower Target RTP.`,
    );
  }

  let lowest = flexible[0];
  let highest = flexible[0];
  let currentFlexRtp = zero;
  for (const entry of flexible) {
    if (lowest && lessThan(entry.mean, lowest.mean)) lowest = entry;
    if (highest && lessThan(highest.mean, entry.mean)) highest = entry;
    currentFlexRtp = sum(
      currentFlexRtp,
      product(entry.probability, entry.mean),
    );
  }
  if (!lowest || !highest) {
    throw new RangeError(
      `Locked ranges prevent changing Target RTP to ${percent(targetRtp)}. Unlock another range.`,
    );
  }

  const minReachableRtp = sum(fixedRtp, product(remainingMass, lowest.mean));
  const maxReachableRtp = sum(fixedRtp, product(remainingMass, highest.mean));

  if (lessThan(targetRtp, minReachableRtp)) {
    throw new RangeError(
      `Locked ranges keep Target RTP at or above ${percent(minReachableRtp)}. Unlock a lower-payout range to reach ${percent(targetRtp)} RTP.`,
    );
  }
  if (lessThan(maxReachableRtp, targetRtp)) {
    throw new RangeError(
      `Locked ranges keep Target RTP at or below ${percent(maxReachableRtp)}. Unlock a higher-payout range to reach ${percent(targetRtp)} RTP.`,
    );
  }

  const requiredFlexRtp = difference(targetRtp, fixedRtp);
  const extreme = lessThan(currentFlexRtp, requiredFlexRtp) ? highest : lowest;
  const extremeRtp = product(remainingMass, extreme.mean);
  const needed = lessThan(currentFlexRtp, requiredFlexRtp)
    ? difference(requiredFlexRtp, currentFlexRtp)
    : difference(currentFlexRtp, requiredFlexRtp);
  const capacity = lessThan(currentFlexRtp, extremeRtp)
    ? difference(extremeRtp, currentFlexRtp)
    : difference(currentFlexRtp, extremeRtp);

  if (capacity.numerator === 0n) {
    throw new RangeError(
      `Locked ranges prevent changing Target RTP to ${percent(targetRtp)}. Unlock another range with a different mean payout.`,
    );
  }

  const transfer = quotient(needed, capacity);
  const stay = difference(one, transfer);
  const updatedFlexible = new Map<number, AllocationFraction>(
    flexible.map(({ index, probability }) => [
      index,
      sum(
        product(probability, stay),
        index === extreme.index ? product(remainingMass, transfer) : zero,
      ),
    ]),
  );

  return checkedMix(
    {
      ...input,
      zero: {
        ...input.zero,
        share: share(before.zero.probability, input.zero.share.kind),
      },
      ranges: input.ranges.map((rangeInput, index) => {
        const nextMass = updatedFlexible.get(index);
        if (nextMass !== undefined) {
          return { ...rangeInput, share: share(nextMass, "flexible") };
        }
        const currentMass = before.ranges[index]?.probability ?? zero;
        return {
          ...rangeInput,
          share: share(currentMass, rangeInput.share.kind),
        };
      }),
    },
    { zeroProbability: before.zero.probability, rtp: targetRtp },
    wager,
  );
}
