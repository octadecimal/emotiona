// Finds awards that let a game pay the exact payouts its mix plans. Awards
// scaled to a target RTP land on values such as 2.3× and 46.1×, and no sum of
// them may ever be the planned 2× or 50×. Generate then has nothing to retain.

import { wagerUnits } from "../model/live-mix-starter";

/** Awards that share one value, with the limits that value must keep. */
export interface AwardGroup {
  readonly initial: bigint;
  readonly step: bigint;
  readonly min: bigint;
  readonly max: bigint;
  readonly locked: boolean;
  /** Whether the designer gave a value or ratio to stay near. */
  readonly hasPreferred: boolean;
  /** How much RTP one wager multiple of this award adds. */
  readonly coeff: number;
}

/** The award groups that win together in one round, and how often. */
export interface RoundPattern {
  readonly groups: readonly number[];
  readonly chance: number;
}

export interface PlannedPayout {
  readonly payout: bigint;
  readonly chance: number;
}

export interface AwardGoal {
  readonly groups: readonly AwardGroup[];
  /** Pairs whose first award may not pay more than the second. */
  readonly edges: readonly (readonly [number, number])[];
  /** The edges between two match counts of one symbol. */
  readonly rows: readonly (readonly [number, number])[];
  readonly patterns: readonly RoundPattern[];
  readonly planned: readonly PlannedPayout[];
  /** Where a round's payout is cut off, if it is. */
  readonly clip: bigint | null;
  readonly rtp: number;
  readonly sigma: number | null;
}

export interface AwardChoice {
  readonly values: readonly bigint[];
  /** Planned payouts that no round can pay with these awards. */
  readonly missing: readonly bigint[];
  /** Lower is better. */
  readonly score: number;
}

/** For each group, the index of its value among those it may take. */
type Choice = readonly number[];

const units = Number(wagerUnits);
/** Closer than what a percentage with two decimals shows. */
const rtpPrecision = 4e-5;
const maxPasses = 40;

// One planned payout is worth more than a tenth of RTP, and that more than
// any difference in volatility, rarity or shape.
export const missingWeight = 10;
const rtpWeight = 100;
const rarityWeight = 0.1;
const scarceWeight = 0.15;
const shapeWeight = 0.05;
const preferredWeight = 1;
/** For a match count that pays the same as the shorter one below it. */
const tieWeight = 0.2;
/** How many times the shorter match a longer one pays to look worth it. */
const clearStep = 1.5;

/** Five rounds in the 10,000 seeds that a Standard search plays. */
const findable = 5e-4;

const smallestDecade = wagerUnits / 100n;
const largestDecade = wagerUnits * 1_000_000n;

/** The first multiple of the step that is not below the value. */
const upTo = (value: bigint, step: bigint) =>
  ((value + step - 1n) / step) * step;

/**
 * The values an award may take: two leading digits, or the award's own step
 * where that is coarser, and the planned payouts themselves.
 */
function allowedValues(group: AwardGroup, planned: readonly bigint[]) {
  if (group.locked) return [group.initial];
  const { step, min, max } = group;
  const values = new Set(
    planned.filter(
      (value) => value >= min && value <= max && value % step === 0n,
    ),
  );
  for (
    let decade = smallestDecade;
    decade <= max && decade <= largestDecade;
    decade *= 10n
  ) {
    const spacing = upTo(decade / 10n, step);
    const last = decade * 10n - 1n < max ? decade * 10n - 1n : max;
    for (
      let value = upTo(decade > min ? decade : min, spacing);
      value <= last;
      value += spacing
    )
      values.add(value);
  }
  if (values.size === 0) values.add(min).add(max);
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The index of the last value not above the given one, or the first. */
function floorIndex(values: readonly number[], value: number) {
  let low = 0;
  let high = values.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((values[middle] ?? 0) <= value) low = middle;
    else high = middle - 1;
  }
  return low;
}

function nearestIndex(values: readonly number[], value: number) {
  const below = floorIndex(values, value);
  const above = Math.min(values.length - 1, below + 1);
  return Math.abs((values[above] ?? 0) - value) <
    Math.abs((values[below] ?? 0) - value)
    ? above
    : below;
}

/**
 * Starting awards with the largest payouts on the awards that seldom win, as
 * far as the RTP goes, and the rest as low as they may be. Improving another
 * start can't always get there, since each large payout crowds out the next.
 */
export function rarestFirst({ groups, planned, rtp }: AwardGoal) {
  const values = groups.map(({ initial, locked, min, step }) =>
    locked ? initial : upTo(min, step),
  );
  const cost = (group: number, value: bigint) =>
    ((groups[group]?.coeff ?? 0) * Number(value)) / units;
  let left = values.reduce(
    (rest, value, group) => rest - cost(group, value),
    rtp,
  );
  const rarest = groups
    .flatMap(({ coeff, locked }, group) =>
      coeff > 0 && !locked ? [group] : [],
    )
    .sort((a, b) => cost(a, wagerUnits) - cost(b, wagerUnits));
  for (const { payout } of [...planned].sort((a, b) =>
    a.payout < b.payout ? 1 : -1,
  )) {
    const group = rarest[0];
    if (group === undefined) break;
    const more = cost(group, payout - (values[group] ?? 0n));
    if (more > left) continue;
    values[group] = payout;
    left -= more;
    rarest.shift();
  }
  return values;
}

/**
 * Improves the starting awards one or two at a time until nothing helps. The
 * same input always gives the same awards.
 */
export function chooseAwards(
  { groups, edges, rows, patterns, planned, clip, rtp, sigma }: AwardGoal,
  start: readonly bigint[],
): AwardChoice {
  const payouts = planned.map(({ payout }) => payout);
  const domains = groups.map((group) => allowedValues(group, payouts));
  const amounts = domains.map((values) => values.map(Number));
  const amountOf = (choice: Choice, group: number) =>
    amounts[group]?.[choice[group] ?? 0] ?? 0;
  const lower: number[][] = groups.map(() => []);
  const upper: number[][] = groups.map(() => []);
  for (const [low, high] of edges) {
    upper[low]?.push(high);
    lower[high]?.push(low);
  }
  const free = groups.flatMap(({ locked }, index) => (locked ? [] : [index]));
  const targets = payouts.map(Number);
  // Flat arrays, because every judgement goes through all of them.
  const payoutValues = Float64Array.from(targets);
  const members = Int32Array.from(patterns.flatMap((each) => each.groups));
  const chances = Float64Array.from(patterns, ({ chance }) => chance);
  const ends = new Int32Array(patterns.length);
  patterns.reduce(
    (end, each, index) => (ends[index] = end + each.groups.length),
    0,
  );
  const limit = clip === null ? Infinity : Number(clip);
  /** RTP for each unit of an award. */
  const coefficients = Float64Array.from(groups, ({ coeff }) => coeff / units);
  /** What each value costs for being away from the starting shape. */
  const shapes = groups.map(({ hasPreferred, locked }, group) =>
    locked
      ? [0]
      : (amounts[group] ?? []).map(
          (amount) =>
            (Math.abs(Math.log(amount / Math.max(1, Number(start[group])))) *
              (hasPreferred ? preferredWeight : shapeWeight)) /
            free.length,
        ),
  );

  function rtpOf(choice: Choice) {
    let total = 0;
    for (let group = 0; group < coefficients.length; group++)
      total += (coefficients[group] ?? 0) * amountOf(choice, group);
    return total;
  }

  const found = new Float64Array(targets.length);
  const now = new Float64Array(groups.length);
  /**
   * The score, with `found` left as each planned payout's natural chance. It
   * stops at Infinity once the score can't be below `under`.
   */
  function judge(choice: Choice, under = Infinity) {
    let reached = 0;
    let squares = 0;
    let score = 0;
    for (let group = 0; group < now.length; group++) {
      const amount = amountOf(choice, group);
      const part = (coefficients[group] ?? 0) * amount;
      now[group] = amount;
      reached += part;
      squares += (part * amount) / units;
      score += shapes[group]?.[choice[group] ?? 0] ?? 0;
    }
    const error = Math.abs(reached - rtp);
    if (error > rtpPrecision) score += error * rtpWeight;
    for (const [low, high] of rows) {
      const step = (now[high] ?? 0) / (now[low] ?? 1);
      if (step < clearStep)
        score += (tieWeight * (clearStep - step)) / (clearStep - 1);
    }
    const spread = () => Math.sqrt(Math.max(0, squares - reached * reached));
    // Awards that win together only add to the spread.
    const least =
      sigma === null ? 0 : Math.max(0, spread() - sigma) / Math.max(1, sigma);
    if (score + least >= under) return Infinity;
    found.fill(-1);
    let from = 0;
    for (let pattern = 0; pattern < chances.length; pattern++) {
      const to = ends[pattern] ?? from;
      const chance = chances[pattern] ?? 0;
      let total = 0;
      let own = 0;
      for (let member = from; member < to; member++) {
        const amount = now[members[member] ?? 0] ?? 0;
        total += amount;
        own += amount * amount;
      }
      if (to - from > 1)
        squares += (chance * (total * total - own)) / (units * units);
      from = to;
      const index = payoutValues.indexOf(Math.min(total, limit));
      if (index >= 0) found[index] = Math.max(0, found[index] ?? 0) + chance;
    }
    for (let index = 0; index < planned.length; index++) {
      const natural = found[index] ?? -1;
      const chance = planned[index]?.chance ?? 0;
      if (natural < 0) {
        score += missingWeight;
        continue;
      }
      if (natural < chance)
        score += (Math.log(chance / natural) * rarityWeight) / planned.length;
      if (natural < findable)
        score += Math.log(findable / natural) * scarceWeight;
    }
    if (sigma !== null)
      score += Math.abs(spread() - sigma) / Math.max(1, sigma);
    return score;
  }

  /** Moves the awards on one side as far as the order needs, if they can. */
  function follow(next: number[], group: number, up: boolean): boolean {
    const amount = amountOf(next, group);
    for (const other of (up ? upper : lower)[group] ?? []) {
      const current = amountOf(next, other);
      if (up ? current >= amount : current <= amount) continue;
      const values = amounts[other] ?? [];
      let position = floorIndex(values, amount);
      if (up && (values[position] ?? 0) < amount) position++;
      const value = values[position];
      if (value === undefined || (up ? value < amount : value > amount))
        return false;
      next[other] = position;
      if (!follow(next, other, up)) return false;
    }
    return true;
  }

  function moved(choice: Choice, group: number, index: number) {
    const next = [...choice];
    next[group] = index;
    return follow(next, group, true) && follow(next, group, false)
      ? next
      : null;
  }

  /** The planned payouts, and values near the current one. */
  function tries(group: number) {
    const position = choice[group] ?? 0;
    const values = amounts[group] ?? [];
    const near = [-8, -3, -2, -1, 1, 2, 3, 8].map((by) => position + by);
    const exact = targets.map((payout) => values.indexOf(payout));
    return [...new Set([...exact, ...near])].filter(
      (index) => index !== position && index >= 0 && index < values.length,
    );
  }

  let choice: Choice = start.map((value, group) =>
    nearestIndex(amounts[group] ?? [], Number(value)),
  );
  // Rounding may have parted two awards in the wrong order.
  for (const group of free)
    choice = moved(choice, group, choice[group] ?? 0) ?? choice;
  let best = judge(choice);

  function consider(option: Choice) {
    const score = judge(option, best);
    if (score >= best - 1e-9) return;
    best = score;
    choice = option;
  }

  /** Judges an option, alone and with one more award taking back its RTP. */
  function balance(option: Choice, fixed: readonly number[]) {
    consider(option);
    const gap = rtp - rtpOf(option);
    for (const other of free) {
      const rate = coefficients[other] ?? 0;
      if (rate === 0 || fixed.includes(other)) continue;
      const position = nearestIndex(
        amounts[other] ?? [],
        amountOf(option, other) + gap / rate,
      );
      if (position === option[other]) continue;
      const balanced = moved(option, other, position);
      if (balanced && fixed.every((group) => balanced[group] === option[group]))
        consider(balanced);
    }
  }

  for (let pass = 0; pass < maxPasses; pass++) {
    const before = best;
    for (const group of free) {
      for (const index of tries(group)) {
        const option = moved(choice, group, index);
        if (option) balance(option, [group]);
      }
      // Two awards may each hold the payout that suits the other.
      for (const other of free) {
        if (other <= group) continue;
        const [one, two] = [amountOf(choice, group), amountOf(choice, other)];
        const index = amounts[group]?.indexOf(two) ?? -1;
        const back = amounts[other]?.indexOf(one) ?? -1;
        if (one === two || index < 0 || back < 0) continue;
        const half = moved(choice, group, index);
        const option = half && moved(half, other, back);
        if (option && option[group] === index) balance(option, [group, other]);
      }
    }
    if (best >= before - 1e-9) break;
  }

  judge(choice);
  return {
    values: groups.map(
      ({ initial }, group) => domains[group]?.[choice[group] ?? 0] ?? initial,
    ),
    missing: payouts.filter((_, index) => (found[index] ?? -1) < 0),
    score: best,
  };
}
