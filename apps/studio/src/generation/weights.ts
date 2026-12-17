import {
  digestPattern,
  generationRecord,
  invalidGeneration,
  isCount,
  maxOrdinal,
  maxRetainedSeeds,
} from "./client";

export type Pins = Readonly<Record<string, number>>;
export type Pattern = {
  id: string;
  seeds: number;
  grids: number;
  experiences: number;
  example: number;
};

export const fullShare = 10_000;

export function readWeightPins(
  value: unknown,
): Readonly<Record<string, Pins>> | undefined {
  if (value === undefined) return undefined;
  const entries = Object.entries(generationRecord(value));
  if (entries.length > 1024) invalidGeneration();
  let count = 0;
  return Object.fromEntries(
    entries.map(([payout, value]) => {
      if (!/^(0|[1-9]\d{0,19})$/u.test(payout)) invalidGeneration();
      const pins = Object.entries(generationRecord(value));
      count += pins.length;
      if (!pins.length || count > maxRetainedSeeds) invalidGeneration();
      return [
        payout,
        Object.fromEntries(
          pins.map(([id, points]) => {
            if (
              !digestPattern.test(id) ||
              !isCount(points, fullShare) ||
              !points
            )
              invalidGeneration();
            return [id, points];
          }),
        ),
      ];
    }),
  );
}

export function weightPatterns(outcomes: readonly unknown[]): Pattern[] {
  const byPattern = new Map<
    string,
    {
      seeds: number;
      grids: Set<string>;
      experiences: Set<string>;
      example: number;
    }
  >();
  for (const value of outcomes) {
    const { patternHash, gridHash, experienceHash, ordinal } =
      generationRecord(value);
    if (
      typeof patternHash !== "string" ||
      !digestPattern.test(patternHash) ||
      typeof gridHash !== "string" ||
      !digestPattern.test(gridHash) ||
      typeof experienceHash !== "string" ||
      !digestPattern.test(experienceHash) ||
      !isCount(ordinal, maxOrdinal)
    )
      invalidGeneration();
    const group = byPattern.get(patternHash) ?? {
      seeds: 0,
      grids: new Set<string>(),
      experiences: new Set<string>(),
      example: ordinal,
    };
    group.seeds++;
    group.grids.add(gridHash);
    group.experiences.add(experienceHash);
    byPattern.set(patternHash, group);
  }
  return Array.from(
    byPattern,
    ([id, { seeds, grids, experiences, example }]) => ({
      id,
      seeds,
      grids: grids.size,
      experiences: experiences.size,
      example,
    }),
  ).sort((left, right) => left.example - right.example);
}

export function conditionalMix(patterns: readonly Pattern[], pins: Pins) {
  const remainder =
    fullShare - Object.values(pins).reduce((sum, points) => sum + points, 0);
  const automatic = patterns.reduce(
    (sum, { id, seeds }) => sum + (pins[id] === undefined ? seeds : 0),
    0,
  );
  const error =
    remainder < 0
      ? "Pinned shares exceed 100%."
      : Object.keys(pins).some(
            (id) => !patterns.some((pattern) => pattern.id === id),
          )
        ? "A pinned pattern has no retained seeds."
        : Object.values(pins).some(
              (points) => !isCount(points, fullShare) || !points,
            )
          ? "Enter a pinned share from 0.01% to 100%."
          : (automatic === 0) !== (remainder === 0)
            ? "Leave a positive share for automatic patterns, or pin every pattern to a total of 100%."
            : null;
  return { automatic, remainder, error };
}

export function verifyPatternMix(
  bucket: Record<string, unknown>,
  outcomes: readonly unknown[],
  pins: Pins,
) {
  const patterns = weightPatterns(outcomes);
  const mix = conditionalMix(patterns, pins);
  const shares = generationRecord(bucket.patternSharePerSeed);
  if (
    mix.error ||
    bucket.conditionalShare !== null ||
    Object.keys(shares).length !== patterns.length
  )
    invalidGeneration();
  for (const pattern of patterns) {
    const points = pins[pattern.id];
    const part = BigInt(points ?? mix.remainder);
    const seats = BigInt(
      fullShare * (points === undefined ? mix.automatic : pattern.seeds),
    );
    const { numerator, denominator } = generationRecord(shares[pattern.id]);
    if (
      typeof numerator !== "string" ||
      !/^[1-9]\d{0,10}$/u.test(numerator) ||
      typeof denominator !== "string" ||
      !/^[1-9]\d{0,10}$/u.test(denominator) ||
      BigInt(numerator) * seats !== part * BigInt(denominator)
    )
      invalidGeneration();
  }
  return patterns;
}

export function exactPercent(numerator: bigint, denominator: bigint) {
  const scaled = (numerator * 100_000_000n) / denominator;
  if (numerator > 0n && scaled === 0n) return "<0.000001%";
  const decimals = (scaled % 1_000_000n)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/u, "");
  return `${scaled / 1_000_000n}${decimals ? `.${decimals}` : ""}%`;
}
