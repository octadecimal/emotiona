import {
  fraction,
  type AllocationFraction,
} from "../targets/allocation-fraction";
import { summarize, type WeightedReturn } from "./report";

export interface EvidenceArtifact {
  readonly data: unknown;
  readonly digest: string;
}

export interface EvidenceIdentity {
  readonly inputDigest: string;
  readonly resultDigest: string;
}

function invalid(): never {
  throw new Error("The selected run evidence is invalid or has changed.");
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return invalid();
  return value as Record<string, unknown>;
}

function list(value: unknown, limit: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > limit) return invalid();
  return value;
}

function exactInteger(value: unknown, digits = 20): bigint {
  if (
    typeof value !== "string" ||
    value.length > digits ||
    !/^(0|[1-9][0-9]*)$/u.test(value)
  )
    return invalid();
  return BigInt(value);
}

function amount(value: unknown) {
  const units = exactInteger(value);
  if (units > (1n << 64n) - 1n) return invalid();
  return units;
}

function count(value: unknown, limit: number) {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > limit
  )
    return invalid();
  return value;
}

function share(value: unknown): AllocationFraction {
  const { numerator, denominator } = record(value);
  const n = exactInteger(numerator, 301_050);
  const d = exactInteger(denominator, 301_050);
  if (!d) return invalid();
  return fraction(n, d);
}

function equals(a: AllocationFraction, b: AllocationFraction) {
  return a.numerator === b.numerator && a.denominator === b.denominator;
}

function hash(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/u.test(value))
    return invalid();
  return value;
}

function weighted(value: unknown, cap: bigint): WeightedReturn {
  const { payout, probability } = record(value);
  const units = amount(payout);
  const weight = share(probability);
  if (units > cap || weight.numerator > weight.denominator) return invalid();
  return { payout: units, probability: weight };
}

function naturalEvidence(
  value: unknown,
  identity: EvidenceIdentity,
  mathHash: string,
  cap: bigint,
) {
  const wire = record(value);
  if (
    wire.version !== 1 ||
    wire.inputDigest !== identity.inputDigest ||
    wire.resultDigest !== identity.resultDigest ||
    wire.snapshotHash !== mathHash ||
    amount(wire.cap) !== cap
  )
    return invalid();

  const distribution = record(wire.distribution);
  const combinations = exactInteger(distribution.combinations);
  if (!combinations) return invalid();
  if (distribution.method === "unavailable") {
    const limit = count(distribution.limit, 10_000);
    if (combinations <= BigInt(limit)) return invalid();
    return { method: "unavailable", combinations, limit } as const;
  }
  if (distribution.method !== "enumerated" || combinations > 10_000n)
    return invalid();

  const rows = Object.entries(record(distribution.counts)).map(
    ([key, occurrences]) => {
      const payout = amount(key);
      const frequency = count(occurrences, Number(combinations));
      if (!frequency || payout > cap) return invalid();
      return { payout, probability: fraction(BigInt(frequency), combinations) };
    },
  );
  const summary = summarize(rows, cap);
  if (summary.missing.numerator) return invalid();
  const uncappedMaximum =
    distribution.uncappedMaximum === null
      ? null
      : amount(distribution.uncappedMaximum);
  if (
    uncappedMaximum !== null &&
    (uncappedMaximum > cap ? cap : uncappedMaximum) !== summary.maximum
  )
    return invalid();
  return {
    method: "enumerated",
    combinations,
    summary,
    uncappedMaximum,
  } as const;
}

export function decodeAnalysis(
  identity: EvidenceIdentity,
  inputArtifact: EvidenceArtifact,
  resultArtifact: EvidenceArtifact,
  natural: unknown,
) {
  if (
    hash(inputArtifact.digest) !== identity.inputDigest ||
    hash(resultArtifact.digest) !== identity.resultDigest
  )
    return invalid();
  const input = record(inputArtifact.data);
  const result = record(resultArtifact.data);
  const mathHash = hash(input.snapshotHash);
  const planHash = hash(input.planHash);
  const runHash = hash(input.runHash);
  const allocation = record(result.allocation);
  const rules = record(allocation.identity);
  const pool = record(result.pool);
  const cap = amount(record(input.plan).cap);
  if (
    input.driver !== "lines-generation-v1" ||
    result.driver !== input.driver ||
    result.version !== 1 ||
    allocation.version !== 1 ||
    result.snapshotHash !== mathHash ||
    rules.mathHash !== mathHash ||
    pool.planHash !== planHash ||
    pool.runHash !== runHash ||
    cap === 0n ||
    amount(rules.cap) !== cap
  )
    return invalid();

  const plannedRows = new Map<bigint, WeightedReturn>();
  for (const value of list(allocation.exacts, 1024)) {
    const row = weighted(value, cap);
    if (plannedRows.has(row.payout)) return invalid();
    plannedRows.set(row.payout, row);
  }
  const planned = summarize([...plannedRows.values()], cap);
  if (
    planned.missing.numerator ||
    !equals(planned.rtp, share(allocation.rtp)) ||
    !equals(planned.hit, share(allocation.hitRate))
  )
    return invalid();

  const seedBudget = count(input.seedBudget, 10_000);
  const maxRetained = count(input.maxRetained, seedBudget);
  const searched = count(pool.searched, seedBudget);
  if (!seedBudget || !maxRetained || pool.seedBudget !== seedBudget)
    return invalid();
  const represented: WeightedReturn[] = [];
  const buckets = new Set<bigint>();
  const ordinals = new Set<number>();
  for (const value of list(pool.buckets, plannedRows.size)) {
    const bucket = record(value);
    const row = weighted(bucket, cap);
    const plannedRow = plannedRows.get(row.payout);
    if (
      !plannedRow ||
      buckets.has(row.payout) ||
      !row.probability.numerator ||
      !equals(plannedRow.probability, row.probability)
    )
      return invalid();
    buckets.add(row.payout);
    const outcomes = list(bucket.outcomes, maxRetained);
    if (outcomes.length === 0) {
      if (
        bucket.conditionalShare !== null ||
        (bucket.missingStatus !== "unsearched" &&
          bucket.missingStatus !== "exhausted")
      )
        return invalid();
      continue;
    }
    if (
      bucket.missingStatus !== null ||
      !equals(
        share(bucket.conditionalShare),
        fraction(1n, BigInt(outcomes.length)),
      )
    )
      return invalid();
    for (const value of outcomes) {
      const outcome = record(value);
      const ordinal = count(outcome.ordinal, searched - 1);
      if (ordinals.has(ordinal) || amount(outcome.payout) !== row.payout)
        return invalid();
      ordinals.add(ordinal);
    }
    if (ordinals.size > maxRetained) return invalid();
    // Each complete round carries bucket probability × conditional seed share.
    // All rounds within a bucket share the same total, so coalesce their mass.
    represented.push(row);
  }
  if (
    [...plannedRows.values()].some(
      (row) => row.probability.numerator > 0n && !buckets.has(row.payout),
    )
  )
    return invalid();
  const final = summarize(represented, cap);
  if (
    !equals(final.rtp, share(pool.assignedRtp)) ||
    !equals(final.hit, share(pool.assignedHitRate)) ||
    !equals(final.missing, share(pool.missingProbability))
  )
    return invalid();

  return {
    planned,
    final,
    cap,
    natural: naturalEvidence(natural, identity, mathHash, cap),
    retained: ordinals.size,
    searched,
    shortfalls: list(pool.shortfalls, 30_000).length,
  };
}

export type Analysis = ReturnType<typeof decodeAnalysis>;
