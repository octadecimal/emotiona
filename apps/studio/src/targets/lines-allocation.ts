import {
  fraction,
  lessThan,
  product,
  quotient,
  sum,
  type AllocationFraction,
} from "./allocation-fraction";
import { copyMinima, type DiversityMinima } from "./allocation-diversity";
import type { TargetRequest } from "./round-target-intent";

export { diversityShortfalls } from "./allocation-diversity";
export type { DiversityCounts, DiversityMinima } from "./allocation-diversity";
export type { AllocationFraction } from "./allocation-fraction";

const ZERO = fraction(0n);
const ONE = fraction(1n);
// v1 Lines represents total returns as uint64 millionths of the original wager.
const UNITS_PER_WAGER = 1_000_000n;
const MAX_PAYOUT = (1n << 64n) - 1n;

export interface AllocationShare {
  readonly kind: "locked" | "flexible";
  /** Conditional share, or the prior conditional share used as a flexible weight. */
  readonly value: AllocationFraction;
}

interface BucketInput {
  readonly share: AllocationShare;
  readonly minima?: DiversityMinima;
}

interface ExactInput extends BucketInput {
  readonly payout: bigint;
}

interface RemainderInput extends BucketInput {
  /** Mean of the non-carved-out returns, in wager units. */
  readonly mean?: AllocationFraction;
}

export interface PayoutRangeInput extends BucketInput {
  readonly lower: bigint;
  /** Exclusive except for the final range, which includes the cap. */
  readonly upper: bigint;
  readonly exacts: readonly ExactInput[];
  readonly remainder: RemainderInput;
}

export interface LinesAllocationInput {
  readonly roundTargets?: readonly TargetRequest[];
  readonly cap: bigint;
  readonly zero: BucketInput;
  /** Ordered positive intervals that cover every key through the inclusive cap. */
  readonly ranges: readonly PayoutRangeInput[];
}

interface Metrics {
  readonly probability: AllocationFraction;
  readonly mean: AllocationFraction | null;
  /** Expected return per paid round. Multiply by 100 for RTP points. */
  readonly contribution: AllocationFraction | null;
}

interface Bucket extends Metrics {
  readonly conditionalShare: AllocationFraction;
  readonly minima: DiversityMinima;
}

interface ZeroBucket extends Bucket {
  readonly kind: "zero";
}

interface ExactBucket extends Bucket {
  readonly kind: "exact";
  readonly payout: bigint;
}

interface RemainderBucket extends Bucket {
  readonly kind: "remainder";
  readonly lower: bigint;
  readonly upper: bigint;
  readonly includesUpper: boolean;
}

interface PayoutRange extends Bucket {
  readonly exacts: readonly ExactBucket[];
  readonly remainder: RemainderBucket;
  /** Unconditional mass within the range with no allocation basis. */
  readonly unallocated: AllocationFraction;
}

export interface LinesAllocationLedger extends Metrics {
  readonly cap: bigint;
  readonly wager: bigint;
  readonly zero: ZeroBucket;
  readonly ranges: readonly PayoutRange[];
  /** Mass with no basis at the root. */
  readonly unallocated: AllocationFraction;
  /** Mass with no basis anywhere in the tree. */
  readonly unresolved: AllocationFraction;
}

function checkedShare(
  value: AllocationFraction,
  scope: string,
): AllocationFraction {
  const normalized = fraction(value.numerator, value.denominator);
  if (lessThan(ONE, normalized))
    throw new RangeError(`${scope} has a share above 100%.`);
  return normalized;
}

function budget(shares: readonly AllocationShare[], scope: string) {
  let locked = ZERO;
  let flexible = ZERO;
  for (const { kind, value } of shares) {
    const normalized = checkedShare(value, scope);
    if (kind === "locked") locked = sum(locked, normalized);
    else flexible = sum(flexible, normalized);
  }
  if (lessThan(ONE, locked))
    throw new RangeError(`${scope} locks exceed 100%.`);

  const residual = fraction(
    locked.denominator - locked.numerator,
    locked.denominator,
  );
  return {
    unallocated: flexible.numerator === 0n ? residual : ZERO,
    shareOf({ kind, value }: AllocationShare) {
      if (kind === "locked")
        return fraction(value.numerator, value.denominator);
      if (flexible.numerator === 0n) return ZERO;
      return product(residual, quotient(value, flexible));
    },
  };
}

function leaf(
  input: BucketInput,
  conditionalShare: AllocationFraction,
  parentProbability: AllocationFraction,
  mean: AllocationFraction | null,
  wager: bigint,
): Bucket {
  const probability = product(parentProbability, conditionalShare);
  const minima = copyMinima(input.minima);
  if (probability.numerator === 0n) {
    return {
      probability,
      conditionalShare,
      minima,
      mean: null,
      contribution: ZERO,
    };
  }
  const baseContribution = mean === null ? null : product(probability, mean);
  const contribution =
    baseContribution === null
      ? null
      : wager === UNITS_PER_WAGER
        ? baseContribution
        : product(baseContribution, fraction(UNITS_PER_WAGER, wager));
  return {
    probability,
    conditionalShare,
    minima,
    mean,
    contribution,
  };
}

function aggregate(
  probability: AllocationFraction,
  unresolved: AllocationFraction,
  children: readonly Metrics[],
  wager: bigint,
): Metrics {
  if (probability.numerator === 0n)
    return { probability, mean: null, contribution: ZERO };
  let contribution = ZERO;
  if (unresolved.numerator > 0n)
    return { probability, mean: null, contribution: null };
  for (const child of children) {
    if (child.contribution === null)
      return { probability, mean: null, contribution: null };
    contribution = sum(contribution, child.contribution);
  }
  const baseContribution =
    wager === UNITS_PER_WAGER
      ? contribution
      : product(contribution, fraction(wager, UNITS_PER_WAGER));
  return {
    probability,
    mean: quotient(baseContribution, probability),
    contribution,
  };
}

function validatePartition({ cap, ranges }: LinesAllocationInput): void {
  if (cap < 0n || cap > MAX_PAYOUT)
    throw new RangeError("Invalid Lines payout cap.");
  let nextLower = 1n;
  for (const [index, range] of ranges.entries()) {
    const final = index === ranges.length - 1;
    if (
      range.lower !== nextLower ||
      range.upper < range.lower ||
      (final ? range.upper !== cap : range.upper === range.lower)
    ) {
      throw new RangeError(
        "Positive ranges must partition the payout keys through the cap.",
      );
    }
    nextLower = range.upper;
  }
  if (ranges.length === 0 && cap > 0n) {
    throw new RangeError("A positive cap requires positive payout ranges.");
  }
}

function addRange(
  range: PayoutRangeInput,
  conditionalShare: AllocationFraction,
  includesUpper: boolean,
  wager: bigint,
): PayoutRange {
  const { lower, upper, exacts, remainder } = range;
  const scope = `Range ${lower}`;
  const lastKey = includesUpper ? upper : upper - 1n;
  const keys = new Set<bigint>();
  for (const { payout } of exacts) {
    if (payout < lower || payout > lastKey || keys.has(payout)) {
      throw new RangeError(
        `Exact payout ${payout} must appear once inside its range.`,
      );
    }
    keys.add(payout);
  }

  let firstRemaining = lower;
  let lastRemaining = lastKey;
  while (keys.has(firstRemaining)) firstRemaining += 1n;
  while (keys.has(lastRemaining)) lastRemaining -= 1n;
  const empty = firstRemaining > lastRemaining;
  const suppliedMean = remainder.mean;
  const mean = suppliedMean
    ? fraction(suppliedMean.numerator, suppliedMean.denominator)
    : firstRemaining === lastRemaining
      ? fraction(firstRemaining, UNITS_PER_WAGER)
      : null;
  if (
    mean &&
    (empty ||
      lessThan(mean, fraction(firstRemaining, UNITS_PER_WAGER)) ||
      lessThan(fraction(lastRemaining, UNITS_PER_WAGER), mean))
  ) {
    throw new RangeError(
      `Remainder mean is outside the payout bounds for range ${lower}.`,
    );
  }
  const remainderShare = remainder.share;
  if (empty) {
    const prior = checkedShare(remainderShare.value, scope);
    if (remainderShare.kind === "locked" && prior.numerator > 0n) {
      throw new RangeError(
        `Cannot lock positive probability to the empty remainder of range ${lower}.`,
      );
    }
  }
  const effectiveRemainderShare = empty
    ? { ...remainderShare, value: ZERO }
    : remainderShare;
  const allocation = budget(
    [effectiveRemainderShare, ...exacts.map((exact) => exact.share)],
    scope,
  );
  const probability = conditionalShare;
  const unallocated = product(probability, allocation.unallocated);
  const exactBuckets: ExactBucket[] = exacts.map((exact) => ({
    kind: "exact",
    payout: exact.payout,
    ...leaf(
      exact,
      allocation.shareOf(exact.share),
      probability,
      fraction(exact.payout, UNITS_PER_WAGER),
      wager,
    ),
  }));
  const remainderBucket: RemainderBucket = {
    kind: "remainder",
    lower,
    upper,
    includesUpper,
    ...leaf(
      remainder,
      allocation.shareOf(effectiveRemainderShare),
      probability,
      mean,
      wager,
    ),
  };
  return {
    ...aggregate(
      probability,
      unallocated,
      [...exactBuckets, remainderBucket],
      wager,
    ),
    conditionalShare,
    minima: copyMinima(range.minima),
    unallocated,
    exacts: exactBuckets,
    remainder: remainderBucket,
  };
}

function freezeLedger<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeLedger(child);
    Object.freeze(value);
  }
  return value;
}

/** Resolve conditional shares without using natural outcome frequencies. */
export function buildAllocationLedger(
  input: LinesAllocationInput,
  wager: bigint = UNITS_PER_WAGER,
): LinesAllocationLedger {
  if (wager <= 0n) {
    throw new RangeError("Wager must be positive.");
  }
  validatePartition(input);
  const allocation = budget(
    [input.zero.share, ...input.ranges.map((range) => range.share)],
    "Root",
  );
  const zero: ZeroBucket = {
    kind: "zero",
    ...leaf(input.zero, allocation.shareOf(input.zero.share), ONE, ZERO, wager),
  };
  const ranges = input.ranges.map((range, index) =>
    addRange(
      range,
      allocation.shareOf(range.share),
      index === input.ranges.length - 1,
      wager,
    ),
  );
  const unallocated = allocation.unallocated;
  const unresolved = ranges.reduce(
    (total, range) => sum(total, range.unallocated),
    unallocated,
  );
  return freezeLedger({
    ...aggregate(ONE, unresolved, [zero, ...ranges], wager),
    cap: input.cap,
    wager,
    zero,
    ranges,
    unallocated,
    unresolved,
  });
}

export function classifyPayout(
  ledger: LinesAllocationLedger,
  payout: bigint,
): ZeroBucket | ExactBucket | RemainderBucket {
  if (payout === 0n) return ledger.zero;
  for (const { remainder, exacts } of ledger.ranges) {
    const { lower, upper, includesUpper } = remainder;
    if (
      payout >= lower &&
      (payout < upper || (includesUpper && payout === upper))
    ) {
      return exacts.find((exact) => exact.payout === payout) ?? remainder;
    }
  }
  throw new RangeError("Payout is outside the Lines allocation ledger.");
}
