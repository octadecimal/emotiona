import {
  digestPattern,
  generationRecord,
  invalidGeneration,
  isCount,
  maxOrdinal,
  maxRetainedSeeds,
} from "./client";
import { conditionalMix, fullShare, weightPatterns } from "./weights";
import type { Pins } from "./weights";

export const families = {
  symbols: "Symbols on the opening grid",
  stacks: "Adjacent stacks on the opening grid",
  multiline: "Multiline wins",
  "losing-grids": "Losing grids",
  features: "Feature events",
  patterns: "Credited patterns",
  experiences: "Experiences",
} as const;
type Family = keyof typeof families;

export type FitPreferences = {
  priorities: Readonly<Partial<Record<Family, number>>>;
  experienceMinima: Readonly<Record<string, number>>;
};

type Fit = {
  preferences: FitPreferences;
  units: Readonly<Record<string, number>>;
};

const fitUnits = 1_000_000;

function family(value: unknown): Family {
  if (typeof value !== "string" || !Object.hasOwn(families, value))
    invalidGeneration();
  return value as Family;
}

function entries(value: unknown, maximum: number) {
  const values = Object.entries(generationRecord(value));
  if (values.length > maximum) invalidGeneration();
  return values;
}

function count(value: unknown, maximum: number) {
  if (!isCount(value, maximum)) invalidGeneration();
  return value;
}

function hash(value: unknown) {
  if (typeof value !== "string" || !digestPattern.test(value))
    invalidGeneration();
  return value;
}

export function readDiversityFits(value: unknown) {
  if (value === undefined) return undefined;
  let total = 0;
  return Object.fromEntries(
    entries(value, 1024).map(([payout, fit]) => {
      if (!/^(0|[1-9]\d{0,19})$/u.test(payout)) invalidGeneration();
      const { preferences, units } = generationRecord(fit);
      const { priorities, experienceMinima } = generationRecord(preferences);
      const priorityEntries = entries(priorities, 7).map(
        ([key, value]) => [family(key), count(value, 5)] as const,
      );
      if (
        !priorityEntries.length ||
        priorityEntries.some(([, priority]) => priority === 0)
      )
        invalidGeneration();
      const minima = entries(experienceMinima, 16).map(([id, points]) => {
        if (count(points, fullShare) === 0) invalidGeneration();
        return [hash(id), points] as const;
      });
      let mass = 0;
      const unitsByOrdinal = entries(units, maxRetainedSeeds).map(
        ([key, value]) => {
          if (!/^(0|[1-9]\d{0,5})$/u.test(key) || +key > maxOrdinal)
            invalidGeneration();
          const points = count(value, fitUnits);
          if (!points) invalidGeneration();
          mass += points;
          total++;
          return [key, points] as const;
        },
      );
      if (mass !== fitUnits || total > maxRetainedSeeds) invalidGeneration();
      return [
        payout,
        {
          preferences: {
            priorities: Object.fromEntries(priorityEntries),
            experienceMinima: Object.fromEntries(minima),
          },
          units: Object.fromEntries(unitsByOrdinal),
        },
      ] as const;
    }),
  ) as Readonly<Record<string, Fit>>;
}

export function verifyFittedMix(
  bucket: Record<string, unknown>,
  outcomes: readonly unknown[],
  pins: Pins,
  fit: Fit,
) {
  const patterns = weightPatterns(outcomes);
  const { remainder, automatic, error } = conditionalMix(patterns, pins);
  const shares = generationRecord(bucket.seedShares);
  if (
    error ||
    remainder <= 0 ||
    bucket.conditionalShare !== null ||
    bucket.patternSharePerSeed !== undefined ||
    Object.keys(shares).length !== outcomes.length ||
    Object.keys(fit.units).length !== automatic
  )
    invalidGeneration();

  const counts = new Map(patterns.map(({ id, seeds }) => [id, seeds]));
  const totals = new Map<string, number>();
  const seen = new Set<number>();
  const experienceShares = new Map<
    string,
    { denominator: bigint; numerator: bigint }
  >();
  for (const value of outcomes) {
    const outcome = generationRecord(value);
    const ordinal = count(outcome.ordinal, maxOrdinal);
    if (seen.has(ordinal)) invalidGeneration();
    seen.add(ordinal);
    const key = ordinal.toString();
    const pattern = hash(outcome.patternHash);
    const experience = hash(outcome.experienceHash);
    const points = pins[pattern];
    const units = fit.units[key];
    if ((points === undefined) === (units === undefined)) invalidGeneration();
    const numerator = BigInt(points ?? remainder * (units ?? 0));
    const denominator = BigInt(
      fullShare *
        (points === undefined ? fitUnits : (counts.get(pattern) ?? 0)),
    );
    const saved = generationRecord(shares[key]);
    if (
      typeof saved.numerator !== "string" ||
      !/^[1-9]\d{0,10}$/u.test(saved.numerator) ||
      typeof saved.denominator !== "string" ||
      !/^[1-9]\d{0,10}$/u.test(saved.denominator) ||
      numerator * BigInt(saved.denominator) !==
        BigInt(saved.numerator) * denominator
    )
      invalidGeneration();
    totals.set(pattern, (totals.get(pattern) ?? 0) + (units ?? 0));
    if (fit.preferences.experienceMinima[experience] !== undefined) {
      const current = experienceShares.get(experience);
      // A complete experience fingerprint includes its credited pattern.
      if (current && current.denominator !== denominator) invalidGeneration();
      experienceShares.set(experience, {
        denominator,
        numerator: numerator + (current?.numerator ?? 0n),
      });
    }
  }
  for (const [experience, minimum] of Object.entries(
    fit.preferences.experienceMinima,
  )) {
    const share = experienceShares.get(experience);
    if (
      !share ||
      share.numerator * BigInt(fullShare) < BigInt(minimum) * share.denominator
    )
      invalidGeneration();
  }
  return {
    patterns,
    points: Object.fromEntries(
      patterns.map(({ id }) => [
        id,
        pins[id] ?? (remainder * (totals.get(id) ?? 0)) / fitUnits,
      ]),
    ),
  };
}

export function readDiversityComparison(value: unknown) {
  const raw = generationRecord(value);
  const attempted = count(raw.attempted, 1024);
  const completed = count(raw.completed, attempted);
  const unallocatable = count(raw.unallocatable, completed);
  const evaluatorUnclassified = count(raw.evaluatorUnclassified, attempted);
  const ledgerTruncated = count(raw.ledgerTruncated, attempted);
  const retainedTruncated = count(raw.retainedTruncated, maxRetainedSeeds);
  const minimumMatches = count(raw.minimumMatches, attempted);
  const matching = count(raw.matching, completed);
  const evidenceBlock =
    completed < attempted
      ? "incomplete-reference"
      : retainedTruncated > 0
        ? "retained-replay-limit"
        : matching < minimumMatches
          ? "sparse-reference"
          : null;
  const fitBlock =
    evidenceBlock ??
    (raw.fitBlock === "no-automatic-mass" ? "no-automatic-mass" : null);
  if (
    minimumMatches === 0 ||
    completed + evaluatorUnclassified + ledgerTruncated !== attempted ||
    raw.fitBlock !== fitBlock ||
    !Array.isArray(raw.rows) ||
    raw.rows.length > 56 ||
    !Array.isArray(raw.experiences) ||
    raw.experiences.length > maxRetainedSeeds
  )
    invalidGeneration();
  let fitDiagnostics = null;
  if (raw.fitDiagnostics !== null) {
    const diagnostics = generationRecord(raw.fitDiagnostics);
    const transferBudget = count(diagnostics.transferBudget, 4096);
    const transfers = count(diagnostics.transfers, transferBudget);
    const { stop } = diagnostics;
    if (
      fitBlock !== null ||
      transferBudget === 0 ||
      (stop !== "no-improving-transfer" && stop !== "transfer-budget") ||
      (stop === "transfer-budget") !== (transfers === transferBudget)
    )
      invalidGeneration();
    fitDiagnostics = { transferBudget, transfers, stop };
  }
  const ppm = (value: unknown) => count(value, fitUnits);
  const optionalPpm = (value: unknown) => (value === null ? null : ppm(value));
  const rows = (raw.rows as unknown[]).map((value) => {
    const row = generationRecord(value);
    if (typeof row.label !== "string" || row.label.length > 256)
      invalidGeneration();
    return {
      family: family(row.family),
      label: row.label,
      observed: count(row.observed, matching),
      current: ppm(row.currentPpm),
      fitted: optionalPpm(row.fittedPpm),
    };
  });
  const repeat = generationRecord(raw.repetition);
  const experiences = (raw.experiences as unknown[]).map((value) => {
    const experience = generationRecord(value);
    return {
      id: hash(experience.id),
      example: count(experience.example, maxOrdinal),
      seeds: count(experience.seeds, maxRetainedSeeds),
    };
  });
  return {
    attempted,
    completed,
    evaluatorUnclassified,
    ledgerTruncated,
    retainedTruncated,
    unallocatable,
    matching,
    minimumMatches,
    fitBlock,
    fitDiagnostics,
    rows,
    experiences,
    repeat: {
      observed: optionalPpm(repeat.observedPpm),
      current: ppm(repeat.currentPpm),
      fitted: optionalPpm(repeat.fittedPpm),
    },
  };
}
