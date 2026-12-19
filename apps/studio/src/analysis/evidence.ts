import { maxRetainedSeeds, maxSeedBudget } from "../generation/client";
import { readDiversityFits, verifyFittedMix } from "../generation/diversity";
import { readWeightPins, verifyPatternMix } from "../generation/weights";
import {
  fraction,
  product,
  type AllocationFraction,
} from "../targets/allocation-fraction";
import { combineDenominators, summarize, type WeightedReturn } from "./report";
import {
  composedMathTag,
  maxWagerCost,
  readCanonicalComposedWagerMode,
  wagerModeCost,
  type WagerMode,
} from "../round-contract/composed";
import {
  roundAward,
  readFrozenMaximumReturnPolicy,
  readMaximumReturnPolicy,
  readMaximumReturnStats,
  type MaximumReturnPolicy,
} from "../round-contract/maximum-return";

// Match the v1 generation sampler's integer-weight budget. RTP also has an
// unsigned 64-bit payout and up to MAX_WAGER_COST (10_000_000_000) in its exact ratio.
const weightLimit = 1n << 16_384n;
const rtpNumeratorLimit = weightLimit << 64n;
const rtpDenominatorLimit = weightLimit * maxWagerCost;
const weightDigits = (weightLimit - 1n).toString().length;
const rtpNumeratorDigits = (rtpNumeratorLimit - 1n).toString().length;
const rtpDenominatorDigits = (rtpDenominatorLimit - 1n).toString().length;

function snapshotWagerMode(snapshot: unknown): WagerMode | undefined {
  let tuple: unknown = snapshot;
  if (Array.isArray(tuple) && tuple[0] === "emotiona-maximum-return-math") {
    if (tuple.length !== 3) return invalid();
    tuple = tuple[1];
  }
  if (Array.isArray(tuple) && tuple[0] === composedMathTag) {
    try {
      return readCanonicalComposedWagerMode(snapshot);
    } catch {
      return invalid();
    }
  }
  return undefined;
}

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

function readRatio(value: unknown, rtp = false): AllocationFraction {
  const { numerator, denominator } = record(value);
  const n = exactInteger(numerator, rtp ? rtpNumeratorDigits : weightDigits);
  const d = exactInteger(
    denominator,
    rtp ? rtpDenominatorDigits : weightDigits,
  );
  if (
    d === 0n ||
    n >= (rtp ? rtpNumeratorLimit : weightLimit) ||
    d >= (rtp ? rtpDenominatorLimit : weightLimit) ||
    (!rtp && n > d)
  )
    return invalid();
  // The service serializes normalized ratios. Match claimed totals and pool
  // weights against our normalized values without reducing untrusted claims.
  return { numerator: n, denominator: d };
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
  const weight = readRatio(probability);
  if (units > cap) return invalid();
  return { payout: units, probability: weight };
}

function naturalEvidence(
  value: unknown,
  identity: EvidenceIdentity,
  mathHash: string,
  cap: bigint,
  policy: MaximumReturnPolicy | undefined,
  wagerCost: bigint,
) {
  const wire = record(value);
  if (
    wire.version !== 1 ||
    wire.inputDigest !== identity.inputDigest ||
    wire.resultDigest !== identity.resultDigest ||
    wire.snapshotHash !== mathHash ||
    amount(wire.cap) !== cap ||
    readMaximumReturnPolicy(wire.maximumReturnPolicy)?.kind !== policy?.kind
  )
    return invalid();

  const distribution = record(wire.distribution);
  const uncapped =
    policy?.kind === "natural-limit" || policy?.kind === "pool-exclusion";
  const readPayout = policy ? roundAward : amount;
  if (distribution.method === "unsupported") {
    const evaluatorVersion = count(distribution.evaluatorVersion, 2 ** 32 - 1);
    if (!evaluatorVersion) return invalid();
    return { method: "unsupported", evaluatorVersion } as const;
  }
  const combinations = exactInteger(distribution.combinations);
  if (!combinations) return invalid();
  if (distribution.method === "unavailable") {
    const limit = count(distribution.limit, 10_000);
    if (combinations <= BigInt(limit)) return invalid();
    return { method: "unavailable", combinations, limit } as const;
  }
  if (distribution.method !== "enumerated" || combinations > 10_000n)
    return invalid();

  let assigned = 0;
  const rows = Object.entries(record(distribution.counts)).map(
    ([key, occurrences]) => {
      const payout = readPayout(key);
      const frequency = count(occurrences, Number(combinations));
      assigned += frequency;
      if (
        !frequency ||
        (!uncapped && payout > cap) ||
        assigned > Number(combinations)
      )
        return invalid();
      return { payout, probability: fraction(BigInt(frequency), combinations) };
    },
  );
  if (assigned !== Number(combinations)) return invalid();
  const summary = summarize(rows, cap, combinations, wagerCost);
  const uncappedMaximum =
    distribution.uncappedMaximum === null
      ? null
      : readPayout(distribution.uncappedMaximum);
  if (
    uncappedMaximum !== null &&
    (uncapped || uncappedMaximum <= cap ? uncappedMaximum : cap) !==
      summary.maximum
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
  const policy = readFrozenMaximumReturnPolicy(input.snapshot);
  const wagerMode = snapshotWagerMode(input.snapshot);
  const wagerCost = wagerModeCost(wagerMode);
  const result = record(resultArtifact.data);
  const pins = readWeightPins(input.weightPins);
  const fits = readDiversityFits(input.diversityFits);
  if (
    JSON.stringify(pins) !==
      JSON.stringify(readWeightPins(result.weightPins)) ||
    JSON.stringify(fits) !==
      JSON.stringify(readDiversityFits(result.diversityFits))
  )
    return invalid();
  const mathHash = hash(input.snapshotHash);
  const planHash = hash(input.planHash);
  const runHash = hash(input.runHash);
  const allocation = record(result.allocation);
  const rules = record(allocation.identity);
  const pool = record(result.pool);
  const cap = amount(record(input.plan).cap);
  const payoutLimit = policy?.kind === "natural-limit" ? (1n << 64n) - 1n : cap;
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
  let commonDenominator = 1n;
  for (const value of list(allocation.exacts, 1024)) {
    const row = weighted(value, payoutLimit);
    const { numerator, denominator } = row.probability;
    if (plannedRows.has(row.payout)) return invalid();
    if (numerator) {
      commonDenominator = combineDenominators(commonDenominator, denominator);
      if (commonDenominator >= weightLimit) return invalid();
    }
    plannedRows.set(row.payout, row);
  }
  const weights = [...plannedRows.values()];
  const mass = weights.reduce(
    (total, { probability: { numerator, denominator } }) =>
      total + (commonDenominator / denominator) * numerator,
    0n,
  );
  if (mass !== commonDenominator) return invalid();
  const planned = summarize(weights, cap, commonDenominator, wagerCost);
  if (
    !equals(planned.rtp, readRatio(allocation.rtp, true)) ||
    !equals(planned.hit, readRatio(allocation.hitRate))
  )
    return invalid();

  const seedBudget = count(input.seedBudget, maxSeedBudget);
  const maxRetained = count(
    input.maxRetained,
    Math.min(maxRetainedSeeds, seedBudget),
  );
  const searched = count(pool.searched, seedBudget);
  const unclassifiedAttempts = count(
    pool.unclassifiedAttempts === undefined ? 0 : pool.unclassifiedAttempts,
    searched,
  );
  const maximumReturn = readMaximumReturnStats(
    pool.maximumReturn,
    searched - unclassifiedAttempts,
    cap,
  );
  if (maximumReturn?.policy.kind !== policy?.kind) return invalid();
  if (!seedBudget || !maxRetained || pool.seedBudget !== seedBudget)
    return invalid();
  const represented: WeightedReturn[] = [];
  const buckets = new Set<bigint>();
  const outcomesByOrdinal = new Map<
    number,
    {
      payout: bigint;
      traceHash: string | null;
      probability: AllocationFraction;
    }
  >();
  let refinedPayouts = 0;
  let fittedPayouts = 0;
  for (const value of list(pool.buckets, plannedRows.size)) {
    const bucket = record(value);
    const row = weighted(bucket, payoutLimit);
    const plannedRow = plannedRows.get(row.payout);
    if (
      !plannedRow ||
      buckets.has(row.payout) ||
      !row.probability.numerator ||
      !equals(plannedRow.probability, row.probability)
    )
      return invalid();
    buckets.add(row.payout);
    const bucketPins = pins?.[row.payout.toString()];
    const fit = fits?.[row.payout.toString()];
    const outcomes = list(bucket.outcomes, maxRetained);
    if (outcomes.length === 0) {
      if (
        bucket.conditionalShare !== null ||
        bucketPins !== undefined ||
        fit !== undefined ||
        bucket.seedShares !== undefined ||
        bucket.patternSharePerSeed !== undefined ||
        (bucket.missingStatus !== "unsearched" &&
          bucket.missingStatus !== "exhausted")
      )
        return invalid();
      continue;
    }
    if (bucket.missingStatus !== null) return invalid();
    if (!fit && bucket.seedShares !== undefined) return invalid();
    let conditionalShares: Record<string, unknown> | undefined;
    if (fit) {
      verifyFittedMix(bucket, outcomes, bucketPins ?? {}, fit);
      conditionalShares = record(bucket.seedShares);
      fittedPayouts++;
    } else if (bucketPins) {
      verifyPatternMix(bucket, outcomes, bucketPins);
      conditionalShares = record(bucket.patternSharePerSeed);
    } else {
      const conditional = record(bucket.conditionalShare);
      if (
        conditional.numerator !== "1" ||
        conditional.denominator !== outcomes.length.toString() ||
        bucket.patternSharePerSeed !== undefined
      )
        return invalid();
    }
    if (bucketPins) refinedPayouts++;
    for (const value of outcomes) {
      const outcome = record(value);
      const ordinal = count(outcome.ordinal, searched - 1);
      const raw =
        outcome.rawAward === undefined
          ? undefined
          : roundAward(outcome.rawAward);
      const credited =
        raw === undefined ||
        (policy?.kind === "capped-continuation" && raw > cap)
          ? cap
          : raw;
      if (
        outcomesByOrdinal.has(ordinal) ||
        amount(outcome.payout) !== row.payout ||
        (policy
          ? raw === undefined || credited !== row.payout
          : raw !== undefined) ||
        (raw !== undefined &&
          (maximumReturn?.rawMaximum == null || raw > maximumReturn.rawMaximum))
      )
        return invalid();
      outcomesByOrdinal.set(ordinal, {
        payout: row.payout,
        probability: product(
          row.probability,
          conditionalShares
            ? readRatio(
                conditionalShares[
                  fit ? ordinal.toString() : hash(outcome.patternHash)
                ],
              )
            : fraction(1n, BigInt(outcomes.length)),
        ),
        traceHash:
          outcome.traceHash === undefined ? null : hash(outcome.traceHash),
      });
    }
    if (
      outcomesByOrdinal.size > maxRetained ||
      outcomesByOrdinal.size +
        unclassifiedAttempts +
        (maximumReturn?.excluded ?? 0) >
        searched
    )
      return invalid();
    // The conditional shares sum to one within each represented payout.
    represented.push(row);
  }
  if (
    refinedPayouts !== Object.keys(pins ?? {}).length ||
    fittedPayouts !== Object.keys(fits ?? {}).length ||
    [...plannedRows.values()].some(
      (row) => row.probability.numerator > 0n && !buckets.has(row.payout),
    )
  )
    return invalid();
  const final = summarize(represented, cap, commonDenominator, wagerCost);
  if (
    !equals(final.rtp, readRatio(pool.assignedRtp, true)) ||
    !equals(final.hit, readRatio(pool.assignedHitRate)) ||
    !equals(final.missing, readRatio(pool.missingProbability))
  )
    return invalid();

  return {
    planned,
    final,
    cap,
    wager: wagerCost,
    ...(wagerMode !== undefined ? { wagerMode } : {}),
    maximumReturn,
    natural: naturalEvidence(
      natural,
      identity,
      mathHash,
      cap,
      policy,
      wagerCost,
    ),
    retained: outcomesByOrdinal.size,
    outcomesByOrdinal,
    mathHash,
    searched,
    unclassifiedAttempts,
    shortfalls: list(pool.shortfalls, 30_000).length,
  };
}

export type Analysis = ReturnType<typeof decodeAnalysis>;
