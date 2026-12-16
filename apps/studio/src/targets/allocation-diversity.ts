const diversityKinds = [
  "distinctSeeds",
  "grids",
  "patterns",
  "experiences",
] as const;
type DiversityKind = (typeof diversityKinds)[number];

export type DiversityCounts = Readonly<Record<DiversityKind, number>>;
export type DiversityMinima = Partial<DiversityCounts>;

interface DiversityShortfall {
  readonly kind: DiversityKind;
  readonly required: number;
  readonly observed: number;
  readonly blocking: boolean;
}

function validateCount(value: number, kind: DiversityKind): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Expected a nonnegative safe integer for ${kind}.`);
  }
}

export function copyMinima(minima: DiversityMinima = {}): DiversityMinima {
  for (const kind of diversityKinds) validateCount(minima[kind] ?? 0, kind);
  return { ...minima };
}

export function diversityShortfalls(
  minima: DiversityMinima,
  counts: DiversityCounts,
  purpose: "verified" | "development",
): readonly DiversityShortfall[] {
  const shortfalls: DiversityShortfall[] = [];
  for (const kind of diversityKinds) {
    const required = minima[kind] ?? 0;
    const observed = counts[kind];
    validateCount(required, kind);
    validateCount(observed, kind);
    if (observed < required) {
      shortfalls.push({
        kind,
        required,
        observed,
        blocking: kind !== "distinctSeeds" || purpose !== "development",
      });
    }
  }
  return shortfalls;
}
