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
} from "./lines-allocation";
import { one, share, wagerUnits, zero } from "./live-mix-starter";
import { decimalText, percent } from "./live-mix-display";

export interface MixSelection {
  readonly range: number;
  readonly payout?: bigint;
}

export interface CheckedMixExpectation {
  readonly zeroProbability?: AllocationFraction;
  readonly rtp?: AllocationFraction;
}

export type MixQuantity = "chance" | "contribution";

type Range = LinesAllocationLedger["ranges"][number];
type RangeInput = LinesAllocationInput["ranges"][number];

function difference(a: AllocationFraction, b: AllocationFraction) {
  return fraction(
    a.numerator * b.denominator - b.numerator * a.denominator,
    a.denominator * b.denominator,
  );
}

export function sameValue(a: AllocationFraction, b: AllocationFraction) {
  return a.numerator * b.denominator === b.numerator * a.denominator;
}

function magnitude(a: AllocationFraction, b: AllocationFraction) {
  return lessThan(a, b) ? difference(b, a) : difference(a, b);
}

export function mixHitRate(ledger: LinesAllocationLedger) {
  return difference(one, ledger.zero.probability);
}

function rtpPerProbability(
  baseMean: AllocationFraction,
  wager: bigint,
): AllocationFraction {
  return wager === wagerUnits
    ? baseMean
    : product(baseMean, fraction(wagerUnits, wager));
}

function conditionalMix(input: LinesAllocationInput, wager = wagerUnits) {
  // Give every range positive trial mass so its conditional mean is available
  // even when its current round probability is zero.
  return buildAllocationLedger(
    {
      ...input,
      zero: { share: share(zero) },
      ranges: input.ranges.map((range) => ({ ...range, share: share(one) })),
    },
    wager,
  );
}

export function mixRangeMean(
  input: LinesAllocationInput,
  current: Range,
  index: number,
  wager = wagerUnits,
) {
  return (
    current.mean ?? conditionalMix(input, wager).ranges[index]?.mean ?? null
  );
}

function revisedExact(
  range: RangeInput,
  current: Range,
  payout: bigint,
  chance: AllocationFraction,
) {
  const exact = range.exacts.find((leaf) => leaf.payout === payout);
  if (!exact || exact.share.kind === "locked")
    throw new RangeError(
      "Unlock the exact payout before changing its allocation.",
    );
  const siblings = range.exacts.filter((leaf) => leaf.payout !== payout);
  let locked = zero;
  let flexible = zero;
  for (const leaf of [...siblings, range.remainder]) {
    const metrics =
      "payout" in leaf
        ? current.exacts.find((bucket) => bucket.payout === leaf.payout)
        : current.remainder;
    if (!metrics) continue;
    if (leaf.share.kind === "locked")
      locked = sum(locked, metrics.conditionalShare);
    else flexible = sum(flexible, metrics.probability);
  }
  if (sameValue(locked, one))
    throw new RangeError(
      "Unlock another exact payout to make room within this range.",
    );
  const budget = difference(one, locked);
  const probability =
    range.share.kind === "locked"
      ? current.probability
      : quotient(sum(chance, flexible), budget);
  let siblingScale = one;
  if (range.share.kind === "locked") {
    const available = product(probability, budget);
    if (lessThan(available, chance))
      throw new RangeError(
        "This payout exceeds the available chance in the locked range.",
      );
    const remaining = difference(available, chance);
    if (flexible.numerator > 0n) siblingScale = quotient(remaining, flexible);
    else if (remaining.numerator > 0n)
      throw new RangeError(
        "Unlock the range to free chance with no flexible sibling allocation.",
      );
  }
  function rescale(previous: typeof range.share, mass: AllocationFraction) {
    return previous.kind === "locked" || probability.numerator === 0n
      ? previous
      : share(quotient(mass, probability));
  }
  return {
    ...range,
    share: share(probability, range.share.kind),
    exacts: range.exacts.map((leaf, index) => ({
      ...leaf,
      share: rescale(
        leaf.share,
        leaf === exact
          ? chance
          : product(current.exacts[index]?.probability ?? zero, siblingScale),
      ),
    })),
    remainder: {
      ...range.remainder,
      share: rescale(
        range.remainder.share,
        product(current.remainder.probability, siblingScale),
      ),
    },
  };
}

function chooseBalance(
  ranges: readonly RangeInput[],
  measured: readonly Pick<Range, "probability" | "mean" | "contribution">[],
  zeroProbability: AllocationFraction,
  expectedRtp: AllocationFraction,
  edited: number,
  lockedRangeEditRtp: AllocationFraction | null,
) {
  const flexible = measured.flatMap((bucket, index) =>
    index !== edited && ranges[index]?.share.kind === "flexible" && bucket.mean
      ? [{ index, bucket, mean: bucket.mean }]
      : [],
  );
  let best:
    | { values: Map<number, AllocationFraction>; score: AllocationFraction }
    | undefined;
  for (const left of flexible) {
    for (const right of flexible) {
      if (!lessThan(left.mean, right.mean)) continue;
      let mass = zeroProbability;
      let rtp = zero;
      for (const [index, bucket] of measured.entries()) {
        if (index === left.index || index === right.index) continue;
        mass = sum(mass, bucket.probability);
        if (bucket.contribution === null)
          throw new RangeError("Define the range mean before balancing RTP.");
        rtp = sum(rtp, bucket.contribution);
      }
      if (lessThan(one, mass) || lessThan(expectedRtp, rtp)) continue;
      const remaining = difference(one, mass);
      const required = difference(expectedRtp, rtp);
      const minimum = product(remaining, left.mean);
      if (
        lessThan(required, minimum) ||
        lessThan(product(remaining, right.mean), required)
      )
        continue;
      const high = quotient(
        difference(required, minimum),
        difference(right.mean, left.mean),
      );
      const low = difference(remaining, high);
      const score = sum(
        quotient(
          magnitude(low, left.bucket.probability),
          left.bucket.probability.numerator
            ? left.bucket.probability
            : fraction(1n, 10_000n),
        ),
        quotient(
          magnitude(high, right.bucket.probability),
          right.bucket.probability.numerator
            ? right.bucket.probability
            : fraction(1n, 10_000n),
        ),
      );
      if (!best || lessThan(score, best.score)) {
        best = {
          values: new Map([
            [left.index, low],
            [right.index, high],
          ]),
          score,
        };
      }
    }
  }
  if (best) return best.values;
  if (flexible.length >= 2) {
    let lowest = flexible[0];
    let highest = flexible[0];
    for (const entry of flexible) {
      if (lowest && lessThan(entry.mean, lowest.mean)) lowest = entry;
      if (highest && lessThan(highest.mean, entry.mean)) highest = entry;
    }
    if (lowest && highest && lessThan(lowest.mean, highest.mean)) {
      let fixedMass = zeroProbability;
      let fixedRtp = zero;
      const middle: typeof flexible = [];
      for (const [index, bucket] of measured.entries()) {
        const isFlex = flexible.some((entry) => entry.index === index);
        if (!isFlex) {
          fixedMass = sum(fixedMass, bucket.probability);
          if (bucket.contribution === null)
            throw new RangeError("Define the range mean before balancing RTP.");
          fixedRtp = sum(fixedRtp, bucket.contribution);
        } else if (index !== lowest.index && index !== highest.index) {
          const match = flexible.find((entry) => entry.index === index);
          if (match) middle.push(match);
        }
      }
      if (!lessThan(one, fixedMass) && !lessThan(expectedRtp, fixedRtp)) {
        const remaining = difference(one, fixedMass);
        const required = difference(expectedRtp, fixedRtp);
        const minRtp = product(remaining, lowest.mean);
        const maxRtp = product(remaining, highest.mean);
        if (!lessThan(required, minRtp) && !lessThan(maxRtp, required)) {
          let midMass = zero;
          let midRtp = zero;
          for (const entry of middle) {
            midMass = sum(midMass, entry.bucket.probability);
            midRtp = sum(midRtp, product(entry.bucket.probability, entry.mean));
          }
          let scale = one;
          if (midMass.numerator > 0n) {
            const capMass = quotient(remaining, midMass);
            if (lessThan(capMass, scale)) scale = capMass;
            const lowExcess = difference(midRtp, product(midMass, lowest.mean));
            if (lowExcess.numerator > 0n) {
              const capLow = quotient(difference(required, minRtp), lowExcess);
              if (lessThan(capLow, scale)) scale = capLow;
            }
            const highSlack = difference(
              product(midMass, highest.mean),
              midRtp,
            );
            if (highSlack.numerator > 0n) {
              const capHigh = quotient(difference(maxRtp, required), highSlack);
              if (lessThan(capHigh, scale)) scale = capHigh;
            }
          }
          const remAfterMid = difference(remaining, product(scale, midMass));
          const reqAfterMid = difference(required, product(scale, midRtp));
          const high = quotient(
            difference(reqAfterMid, product(remAfterMid, lowest.mean)),
            difference(highest.mean, lowest.mean),
          );
          const low = difference(remAfterMid, high);
          const values = new Map<number, AllocationFraction>([
            [lowest.index, low],
            [highest.index, high],
          ]);
          for (const entry of middle) {
            values.set(entry.index, product(scale, entry.bucket.probability));
          }
          return values;
        }
      }
    }
  }
  if (lockedRangeEditRtp) {
    // A large change can need probability from several donor ranges.
    // Moving all flexible mass to an extreme bounds the reachable RTP;
    // interpolate toward that allocation while preserving the hit total.
    let mass = zero;
    let actual = zero;
    let lowest = flexible[0];
    let highest = flexible[0];
    for (const entry of flexible) {
      mass = sum(mass, entry.bucket.probability);
      actual = sum(actual, product(entry.bucket.probability, entry.mean));
      if (lowest && lessThan(entry.mean, lowest.mean)) lowest = entry;
      if (highest && lessThan(highest.mean, entry.mean)) highest = entry;
    }
    const extreme = lessThan(lockedRangeEditRtp, expectedRtp)
      ? highest
      : lowest;
    if (extreme) {
      const needed = magnitude(lockedRangeEditRtp, expectedRtp);
      const capacity = magnitude(actual, product(mass, extreme.mean));
      if (capacity.numerator > 0n && !lessThan(capacity, needed)) {
        const transfer = quotient(needed, capacity);
        const stay = difference(one, transfer);
        return new Map(
          flexible.map(({ index, bucket }) => [
            index,
            sum(
              product(bucket.probability, stay),
              index === extreme.index ? product(mass, transfer) : zero,
            ),
          ]),
        );
      }
    }
  }
  const hitRate = difference(one, zeroProbability);
  throw new RangeError(
    `This edit cannot keep ${percent(hitRate)} hits and ${percent(expectedRtp)} RTP. Try a smaller change or unlock another range.`,
  );
}

export function editMix(
  input: LinesAllocationInput,
  { range: index, payout }: MixSelection,
  quantity: MixQuantity,
  value: AllocationFraction,
  wager = wagerUnits,
): LinesAllocationInput {
  const before = buildAllocationLedger(input, wager);
  const expectedRtp = before.contribution;
  if (!expectedRtp) {
    throw new RangeError("Define all range means before editing the mix.");
  }
  const expectedHitRate = mixHitRate(before);
  const current = before.ranges[index];
  const range = input.ranges[index];
  if (!current || !range)
    throw new RangeError("Select a positive payout range.");
  const exact =
    payout === undefined
      ? undefined
      : current.exacts.find((leaf) => leaf.payout === payout);
  if (payout !== undefined && !exact)
    throw new RangeError("Select an exact payout within the range.");
  const baseMean =
    payout === undefined
      ? mixRangeMean(input, current, index, wager)
      : fraction(payout, wagerUnits);
  const unitContribution = baseMean ? rtpPerProbability(baseMean, wager) : null;
  if (
    quantity === "contribution" &&
    (!unitContribution || unitContribution.numerator === 0n)
  ) {
    throw new RangeError("Enter chance when the mean payout is undefined.");
  }
  const chance =
    quantity === "contribution" && unitContribution
      ? quotient(value, unitContribution)
      : value;
  if (sameValue(chance, (exact ?? current).probability)) return input;
  if (lessThan(expectedHitRate, chance))
    throw new RangeError(
      `A payout cannot exceed the ${percent(expectedHitRate)} hit budget.`,
    );
  if (payout === undefined && range.share.kind === "locked")
    throw new RangeError("Unlock the range to change its chance.");

  const edited =
    payout === undefined
      ? { ...range, share: share(chance) }
      : revisedExact(range, current, payout, chance);
  const ranges = input.ranges.map((bucket, position) =>
    position === index
      ? edited
      : {
          ...bucket,
          share: share(
            before.ranges[position]?.probability ?? zero,
            bucket.share.kind,
          ),
        },
  );
  const conditional = conditionalMix({ ...input, ranges }, wager);
  const measured = ranges.map((bucket, position) => {
    const probability = bucket.share.value;
    const rangeBaseMean = conditional.ranges[position]?.mean ?? null;
    const mean = rangeBaseMean ? rtpPerProbability(rangeBaseMean, wager) : null;
    return {
      probability,
      mean,
      contribution:
        probability.numerator === 0n
          ? zero
          : mean && product(probability, mean),
    };
  });
  const total = measured.reduce(
    (mass, bucket) => sum(mass, bucket.probability),
    before.zero.probability,
  );
  const rtp = measured.reduce<AllocationFraction | null>(
    (total, bucket) =>
      total && bucket.contribution && sum(total, bucket.contribution),
    zero,
  );
  const updates =
    sameValue(total, one) && rtp && sameValue(rtp, expectedRtp)
      ? new Map<number, AllocationFraction>()
      : chooseBalance(
          ranges,
          measured,
          before.zero.probability,
          expectedRtp,
          index,
          range.share.kind === "locked" ? rtp : null,
        );
  return checkedMix(
    {
      ...input,
      ranges: ranges.map((bucket, position) => {
        const balanced = updates.get(position);
        return balanced ? { ...bucket, share: share(balanced) } : bucket;
      }),
    },
    { zeroProbability: before.zero.probability, rtp: expectedRtp },
    wager,
  );
}

export function checkedMix(
  input: LinesAllocationInput,
  expected?: CheckedMixExpectation,
  wager = wagerUnits,
) {
  const ledger = buildAllocationLedger(input, wager);
  const totalProbability = ledger.ranges.reduce(
    (total, bucket) => sum(total, bucket.probability),
    ledger.zero.probability,
  );
  const invalidConservation =
    ledger.unresolved.numerator > 0n ||
    !sameValue(totalProbability, one) ||
    !ledger.contribution ||
    ledger.contribution.numerator < 0n;
  const mismatchedZero =
    expected?.zeroProbability !== undefined &&
    !sameValue(ledger.zero.probability, expected.zeroProbability);
  const mismatchedRtp =
    expected?.rtp !== undefined &&
    (!ledger.contribution || !sameValue(ledger.contribution, expected.rtp));
  if (invalidConservation || mismatchedZero || mismatchedRtp) {
    if (expected?.zeroProbability !== undefined && expected.rtp !== undefined) {
      const hitLabel = percent(difference(one, expected.zeroProbability));
      const rtpLabel = decimalText(expected.rtp, 100n);
      throw new RangeError(
        `The mix must allocate 100% of probability with ${hitLabel} hits and ${rtpLabel} RTP points.`,
      );
    }
    throw new RangeError(
      "The mix must allocate 100% of probability with a defined non-negative RTP.",
    );
  }
  return input;
}

function preservedExpectation(
  ledger: LinesAllocationLedger,
): CheckedMixExpectation {
  return {
    zeroProbability: ledger.zero.probability,
    ...(ledger.contribution ? { rtp: ledger.contribution } : {}),
  };
}

export function lockMix(
  input: LinesAllocationInput,
  { range: index, payout }: MixSelection,
  wager = wagerUnits,
): LinesAllocationInput {
  const before = buildAllocationLedger(input, wager);
  const current = before.ranges[index];
  if (!current) return input;
  function toggle(prior: RangeInput["share"], value: AllocationFraction) {
    return share(value, prior.kind === "locked" ? "flexible" : "locked");
  }
  return checkedMix(
    {
      ...input,
      ranges: input.ranges.map((range, position) => {
        if (position !== index) return range;
        if (payout === undefined)
          return { ...range, share: toggle(range.share, current.probability) };
        return {
          ...range,
          exacts: range.exacts.map((leaf, exactIndex) => {
            const metrics = current.exacts[exactIndex];
            return leaf.payout === payout && metrics
              ? { ...leaf, share: toggle(leaf.share, metrics.conditionalShare) }
              : leaf;
          }),
        };
      }),
    },
    preservedExpectation(before),
    wager,
  );
}

export function changeMixSeeds(
  input: LinesAllocationInput,
  index: number,
  distinctSeeds: number,
  wager = wagerUnits,
): LinesAllocationInput {
  function updated<T extends LinesAllocationInput["zero"]>(bucket: T): T {
    return { ...bucket, minima: { ...bucket.minima, distinctSeeds } };
  }
  const bucket = index < 0 ? input.zero : input.ranges[index];
  if (!bucket || bucket.minima?.distinctSeeds === distinctSeeds) return input;
  const before = buildAllocationLedger(input, wager);
  return checkedMix(
    index < 0
      ? { ...input, zero: updated(input.zero) }
      : {
          ...input,
          ranges: input.ranges.map((item, position) =>
            position === index ? updated(item) : item,
          ),
        },
    preservedExpectation(before),
    wager,
  );
}

export function addExact(
  input: LinesAllocationInput,
  index: number,
  payout: bigint,
  wager = wagerUnits,
): LinesAllocationInput {
  const before = buildAllocationLedger(input, wager);
  return checkedMix(
    {
      ...input,
      ranges: input.ranges.map((range, position) =>
        position === index
          ? {
              ...range,
              exacts: [...range.exacts, { payout, share: share(zero) }].sort(
                (a, b) => (a.payout < b.payout ? -1 : 1),
              ),
            }
          : range,
      ),
    },
    preservedExpectation(before),
    wager,
  );
}
