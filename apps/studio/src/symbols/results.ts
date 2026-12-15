import { requireContract } from "./errors";
import {
  abs,
  boundedInteger,
  compareFractions,
  formatFraction,
  fraction,
  parseFraction,
  parseUnsignedDecimal,
  subtractFractions,
} from "./exact";
import type { Fraction } from "./exact";
import { marginalRtp } from "./marginal";
import { inspectSymbolModel, validateKeyOrder } from "./model";
import type { SymbolModelFacts } from "./model";
import type {
  SymbolChecks,
  SymbolForecast,
  SymbolForecastRequest,
  SymbolMetrics,
  SymbolModel,
  SymbolPlan,
  SymbolRun,
  SymbolRunSpec,
} from "./types";
import {
  MAX_SYMBOL_RESPONSE_BYTES,
  parseSymbolJson,
  readSymbolShape,
} from "./wire";

export function sameSymbolValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length &&
      left.every((value, index) => sameSymbolValue(value, right[index]))
    );
  if (
    left === null ||
    right === null ||
    typeof left !== "object" ||
    typeof right !== "object" ||
    Array.isArray(left) ||
    Array.isArray(right)
  )
    return false;
  const entries = Object.entries(left);
  const other = right as Record<string, unknown>;
  return (
    entries.length === Object.keys(other).length &&
    entries.every(
      ([key, value]) =>
        Object.hasOwn(other, key) && sameSymbolValue(value, other[key]),
    )
  );
}

function matches(
  actual: unknown,
  expected: unknown,
  path: string,
  description: string,
): void {
  requireContract(sameSymbolValue(actual, expected), path, description);
}

function format(numerator: bigint, denominator = 1n): string {
  return formatFraction(fraction(numerator, denominator));
}

function forecastAwards(
  forecast: SymbolForecast,
  facts: SymbolModelFacts,
  path: string,
): bigint[] {
  const entries = forecast.entries;
  const awards = validateKeyOrder(
    entries.map(({ key }) => key),
    facts,
    path + "/entries",
  );
  requireContract(
    awards[0] === 0n,
    path + "/entries/0/key",
    "The forecast must include the zero key.",
  );
  return awards;
}

function validateForecast(
  forecast: SymbolForecast,
  model: SymbolModel,
  facts: SymbolModelFacts,
  path = "",
): bigint[] {
  const exact = forecast.method === "exact";
  matches(
    forecast.method,
    facts.method,
    path + "/method",
    "The forecast method must follow the model's work cutoff.",
  );
  const awards = forecastAwards(forecast, facts, path);
  const exactDenominator = BigInt(facts.weightSum) ** BigInt(facts.cells);
  const denominator = parseUnsignedDecimal(
    forecast.denominator,
    path + "/denominator",
    768,
  );
  matches(
    denominator,
    exact ? exactDenominator : 100_000n,
    path + "/denominator",
    "The denominator must match the model or sample size.",
  );
  let aggregateMass = 0n;
  let weightedAward = 0n;
  let losingMass = 0n;
  forecast.entries.forEach(({ mass, sparse }, index) => {
    const entry = path + "/entries/" + index;
    const count = parseUnsignedDecimal(mass, entry + "/mass", 768);
    requireContract(
      count <= denominator && (index === 0 || count > 0n),
      entry + "/mass",
      "The mass exceeds the denominator or includes an empty positive key.",
    );
    matches(
      sparse,
      !exact && count > 0n && count < 30n,
      entry + "/sparse",
      "Sparse flags must match the estimated mass.",
    );
    aggregateMass += count;
    weightedAward += (awards[index] ?? 0n) * count;
    if (index === 0) losingMass = count;
  });
  matches(
    aggregateMass,
    denominator,
    path + "/entries",
    "Forecast masses must sum to the denominator.",
  );
  matches(
    forecast.hitRate,
    format(100n * (denominator - losingMass), denominator),
    path + "/hitRate",
    "The hit rate must match the forecast masses.",
  );
  matches(
    forecast.everyGridPays,
    facts.anyPaysProvesPayment,
    path + "/everyGridPays",
    "Certain payment requires proof from the model.",
  );
  requireContract(
    (!facts.anyPaysProvesPayment || losingMass === 0n) &&
      (!exact || facts.anyPaysProvesPayment === (losingMass === 0n)),
    path + "/entries/0/mass",
    "The loss mass disagrees with whether the model can lose.",
  );
  matches(
    forecast.expectedRtp,
    marginalRtp(model, facts),
    path + "/expectedRtp",
    "Marginal RTP must match the submitted model.",
  );
  if (exact) {
    matches(
      forecast.expectedRtp,
      format(weightedAward, denominator * BigInt(facts.stakes)),
      path + "/expectedRtp",
      "Exact RTP must match the forecast's weighted payout.",
    );
  }
  return awards;
}

export function decodeSymbolForecast(
  raw: string | Uint8Array,
  submitted: SymbolForecastRequest,
): SymbolForecast {
  const forecast = readSymbolShape(
    "Forecast",
    parseSymbolJson(
      raw,
      MAX_SYMBOL_RESPONSE_BYTES,
      false,
      "response_too_large",
    ),
  );
  matches(
    forecast.versions,
    submitted.versions,
    "/versions",
    "Forecast versions must match the submitted tuple.",
  );
  validateForecast(
    forecast,
    submitted.model,
    inspectSymbolModel(submitted.model),
  );
  return forecast;
}

function population(
  counts: readonly number[],
  awards: readonly bigint[],
  facts: SymbolModelFacts,
): SymbolMetrics {
  let count = 0;
  let hits = 0;
  let total = 0n;
  let squares = 0n;
  counts.forEach((entries, index) => {
    const award = awards[index] ?? 0n;
    count += entries;
    if (award > 0n) hits += entries;
    total += BigInt(entries) * award;
    squares += BigInt(entries) * award * award;
  });
  const stakeUnits = BigInt(100 * facts.stakes);
  const payout = format(total, stakeUnits);
  if (count === 0)
    return {
      counts,
      count,
      payout,
      rtpPercent: null,
      hitPercent: null,
      variance: null,
    };
  const size = BigInt(count);
  return {
    counts,
    count,
    payout,
    rtpPercent: format(100n * total, stakeUnits * size),
    hitPercent: format(100n * BigInt(hits), size),
    variance: format(size * squares - total * total, (stakeUnits * size) ** 2n),
  };
}

function ratesPass(rate: string | null, targetMicros: number): boolean {
  if (rate === null) return false;
  const { numerator, denominator } = parseFraction(rate);
  return (
    abs(numerator * 1_000_000n - BigInt(targetMicros) * denominator) <=
    100_000n * denominator
  );
}

function volatilityPass(variance: string | null, target: Fraction): boolean {
  if (variance === null) return false;
  const a = parseFraction(variance);
  const b = target;
  const left = boundedInteger(
    400n * (a.numerator * b.denominator + b.numerator * a.denominator) -
      a.denominator * b.denominator,
  );
  if (left <= 0n) return true;
  const right = boundedInteger(
    640_000n * a.numerator * b.numerator * a.denominator * b.denominator,
  );
  return boundedInteger(left ** 2n) <= right;
}

function checks(
  metrics: SymbolMetrics,
  quotas: readonly number[],
  targetVariance: Fraction,
  spec: SymbolRunSpec,
): SymbolChecks {
  return {
    rtp: ratesPass(metrics.rtpPercent, spec.rtpMicros),
    hitRate: ratesPass(metrics.hitPercent, spec.hitMicros),
    volatility: volatilityPass(metrics.variance, targetVariance),
    poolSize: metrics.count === spec.poolSize,
    quotas: sameSymbolValue(metrics.counts, quotas),
  };
}

function totalResidual(payout: string, spec: SymbolRunSpec): string {
  return formatFraction(
    subtractFractions(
      parseFraction(payout),
      fraction(BigInt(spec.poolSize) * BigInt(spec.rtpMicros), 100_000_000n),
    ),
  );
}

function validatePlan(
  plan: SymbolPlan,
  spec: SymbolRunSpec,
  facts: SymbolModelFacts,
  path = "",
): void {
  matches(
    plan.forecast.versions,
    spec.versions,
    path + "/forecast/versions",
    "Plan versions must match the submitted tuple.",
  );
  const awards = validateForecast(
    plan.forecast,
    spec.model,
    facts,
    path + "/forecast",
  );
  const keys = plan.forecast.entries.map(({ key }) => key);
  matches(
    plan.quotas.map(({ key }) => key),
    keys,
    path + "/quotas",
    "Plan quotas must align with the forecast keys.",
  );
  const counts = plan.quotas.map(({ count }) => count);
  const resolved = population(counts, awards, facts);
  matches(
    resolved.count,
    spec.poolSize,
    path + "/quotas",
    "Resolved quotas must total the submitted pool.",
  );
  const target = parseFraction(plan.targetVariance, path + "/targetVariance");
  requireContract(
    compareFractions(
      target,
      fraction(facts.maxRawAward ** 2n, BigInt(100 * facts.stakes) ** 2n),
    ) <= 0,
    path + "/targetVariance",
    "Target variance exceeds the model's payout bound.",
  );
  const fitResidual = parseFraction(plan.fitResidual, path + "/fitResidual");
  const targetTotal = fraction(
    BigInt(spec.poolSize) * BigInt(spec.rtpMicros),
    100_000_000n,
  );
  const fittedRawDenominator =
    fitResidual.denominator * targetTotal.denominator;
  const fittedRawNumerator =
    (fitResidual.numerator * targetTotal.denominator +
      targetTotal.numerator * fitResidual.denominator) *
    BigInt(100 * facts.stakes);
  requireContract(
    fittedRawNumerator >= 0n &&
      fittedRawNumerator <=
        fittedRawDenominator * BigInt(spec.poolSize) * facts.maxRawAward &&
      fittedRawNumerator % (fittedRawDenominator * facts.awardIncrement) === 0n,
    path + "/fitResidual",
    "The fit residual must describe a total in model award units.",
  );
  requireContract(
    !plan.fitExhausted || fitResidual.numerator !== 0n,
    path + "/fitExhausted",
    "A fit with no residual cannot exhaust repair.",
  );

  if (spec.quotas.mode === "fitted") {
    const targetHits =
      (BigInt(spec.poolSize) * BigInt(spec.hitMicros) + 50_000_000n) /
      100_000_000n;
    matches(
      resolved.count - (counts[0] ?? 0),
      Number(targetHits),
      path + "/quotas",
      "Fitted counts must match the rounded target hits.",
    );
    matches(
      plan.targetVariance,
      resolved.variance,
      path + "/targetVariance",
      "Target variance must describe the fitted counts.",
    );
    matches(
      plan.fitResidual,
      totalResidual(resolved.payout, spec),
      path + "/fitResidual",
      "Fit residual must describe the fitted payout.",
    );
  } else if (spec.fitBasis) {
    const explicit = new Map(
      spec.quotas.counts.map(({ key, count }) => [key, count]),
    );
    matches(
      counts,
      keys.map((key) => explicit.get(key) ?? 0),
      path + "/quotas",
      "Variant quotas must join the frozen counts by exact key.",
    );
    const current = new Set(keys);
    requireContract(
      spec.quotas.counts.every(
        ({ key, count }) => count === 0 || current.has(key),
      ),
      path + "/quotas",
      "A positive frozen quota cannot lose support.",
    );
  } else {
    matches(
      plan.quotas,
      spec.quotas.counts,
      path + "/quotas",
      "Plan quotas must equal the submitted explicit counts.",
    );
  }

  const denominator = BigInt(plan.forecast.denominator);
  let limiting: { key: string; numerator: bigint; mass: bigint } | undefined;
  plan.forecast.entries.forEach(({ key, mass }, index) => {
    const count = counts[index] ?? 0;
    if (count === 0) return;
    const supported = BigInt(mass);
    requireContract(
      supported > 0n,
      path + "/quotas/" + index,
      "A positive quota needs positive forecast support.",
    );
    const numerator = BigInt(count) * denominator;
    if (!limiting || numerator * limiting.mass > limiting.numerator * supported)
      limiting = { key, numerator, mass: supported };
  });
  requireContract(
    limiting,
    path + "/quotas",
    "A nonempty pool needs a limiting key.",
  );
  matches(
    plan.estimatedDraws,
    String((limiting.numerator + limiting.mass - 1n) / limiting.mass),
    path + "/estimatedDraws",
    "The estimate must equal the ceiling of the maximum quota-to-mass ratio.",
  );
  matches(
    plan.limitingKey,
    limiting.key,
    path + "/limitingKey",
    "The limiting key must maximize the quota-to-mass ratio.",
  );
  matches(
    plan.keepPercent,
    spec.budget
      ? format(100n * BigInt(spec.poolSize), BigInt(spec.budget))
      : null,
    path + "/keepPercent",
    "Keep percentage must match the submitted budget and pool.",
  );
  matches(
    plan.projected,
    resolved,
    path + "/projected",
    "Projected metrics must match resolved counts.",
  );
  matches(
    plan.projectedResidual,
    totalResidual(resolved.payout, spec),
    path + "/projectedResidual",
    "Projected residual must describe the resolved payout.",
  );
  matches(
    plan.projectedChecks,
    checks(resolved, counts, target, spec),
    path + "/projectedChecks",
    "Projected checks must follow the pinned tolerances.",
  );
}

export function decodeSymbolPlan(
  raw: string | Uint8Array,
  submitted: SymbolRunSpec,
): SymbolPlan {
  const plan = readSymbolShape(
    "Plan",
    parseSymbolJson(
      raw,
      MAX_SYMBOL_RESPONSE_BYTES,
      false,
      "response_too_large",
    ),
  );
  validatePlan(
    plan,
    submitted,
    inspectSymbolModel(submitted.model, submitted.budget, submitted.poolSize),
  );
  return plan;
}

function shuffle(seeds: Uint32Array, seed: number): void {
  for (let index = seeds.length - 1; index > 0; index--) {
    let mixer = index ^ seed ^ 0xaaa45;
    mixer = Math.imul(mixer ^ (mixer >>> 16), 0x7feb352d);
    mixer = Math.imul(mixer ^ (mixer >>> 15), 0x846ca68b);
    mixer = (mixer ^ (mixer >>> 16)) >>> 0;
    // u32 × 500,000 stays below Number.MAX_SAFE_INTEGER.
    const other = Math.floor((mixer * (index + 1)) / 0x100000000);
    const previous = seeds[index] ?? 0;
    seeds[index] = seeds[other] ?? 0;
    seeds[other] = previous;
  }
}

export function decodePackedBytes(
  encoded: string,
  length: number,
  path: string,
): DataView {
  requireContract(
    encoded.length === 4 * Math.ceil(length / 3),
    path,
    "Packed data has the wrong encoded length.",
  );
  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    requireContract(false, path, "Use canonical padded base64.");
  }
  requireContract(
    binary.length === length && btoa(binary) === encoded,
    path,
    "Use canonical padded base64.",
  );
  return new DataView(
    Uint8Array.from(binary, (character) => character.charCodeAt(0)).buffer,
  );
}

export interface DecodedSymbolRun {
  readonly run: SymbolRun;
  readonly drawKeyIndices: Uint16Array;
  readonly shuffledSeedIds: Uint32Array;
}

export function decodeSymbolRun(
  raw: string | Uint8Array,
  submitted: SymbolRunSpec,
  displayedPlan?: SymbolPlan,
): DecodedSymbolRun {
  const run = readSymbolShape(
    "Run",
    parseSymbolJson(
      raw,
      MAX_SYMBOL_RESPONSE_BYTES,
      false,
      "response_too_large",
    ),
  );
  const facts = inspectSymbolModel(
    submitted.model,
    submitted.budget,
    submitted.poolSize,
  );
  if (displayedPlan) {
    matches(
      run.plan,
      displayedPlan,
      "/plan",
      "The run must match the displayed plan.",
    );
  }
  validatePlan(run.plan, submitted, facts, "/plan");
  const awards = validateKeyOrder(run.keys, facts, "/keys");
  const planned = new Map(
    run.plan.quotas.map(({ key, count }) => [key, count]),
  );
  const exactUnsupported =
    run.plan.forecast.method === "exact"
      ? new Set(
          run.plan.forecast.entries
            .filter(({ mass }) => mass === "0")
            .map(({ key }) => key),
        )
      : new Set<string>();
  const keys = new Set(run.keys);
  requireContract(
    run.plan.quotas.every(({ key }) => keys.has(key)),
    "/keys",
    "The run must preserve every planned key.",
  );

  const trace = decodePackedBytes(
    run.drawKeys,
    submitted.budget * 2,
    "/drawKeys",
  );
  const drawKeyIndices = new Uint16Array(submitted.budget);
  const quotas = run.keys.map((key) => planned.get(key) ?? 0);
  const candidateCounts = run.keys.map(() => 0);
  const retainedCounts = run.keys.map(() => 0);
  const fills = run.keys.map<number | null>(() => null);

  for (let draw = 0; draw < submitted.budget; draw++) {
    const index = trace.getUint16(draw * 2);
    const prior = candidateCounts[index];
    requireContract(
      prior !== undefined,
      "/drawKeys",
      "A draw points outside the run key table.",
    );
    drawKeyIndices[draw] = index;
    const count = prior + 1;
    candidateCounts[index] = count;
    const quota = quotas[index] ?? 0;
    if (count <= quota) retainedCounts[index] = count;
    if (count === quota) fills[index] = draw + 1;
  }
  run.keys.forEach((key, index) => {
    requireContract(
      planned.has(key) ||
        (run.plan.forecast.method === "estimated" &&
          (candidateCounts[index] ?? 0) > 0),
      "/keys/" + index,
      "Run-only keys must be sampled omissions with actual draws.",
    );
    requireContract(
      !exactUnsupported.has(key) || candidateCounts[index] === 0,
      "/drawKeys",
      "The trace contains an exactly unsupported key.",
    );
  });
  requireContract(
    !run.plan.forecast.everyGridPays || candidateCounts[0] === 0,
    "/drawKeys",
    "The trace contains a loss in a model that always pays.",
  );

  const candidates = population(candidateCounts, awards, facts);
  const retained = population(retainedCounts, awards, facts);
  matches(
    run.candidates,
    candidates,
    "/candidates",
    "Candidate metrics must match the full draw trace.",
  );
  matches(
    run.retained,
    retained,
    "/retained",
    "Retained metrics must match the earliest draws within quotas.",
  );
  matches(
    run.keyFillAt,
    fills,
    "/keyFillAt",
    "Each key fill must identify the first draw meeting its quota.",
  );
  matches(
    run.lastFillAt,
    retained.count === submitted.poolSize
      ? Math.max(...fills.map((fill) => fill ?? 0))
      : null,
    "/lastFillAt",
    "Overall fill must match the last qualifying key fill or indicate a shortage.",
  );
  matches(
    run.checks,
    checks(retained, quotas, parseFraction(run.plan.targetVariance), submitted),
    "/checks",
    "Run checks must follow the observed counts and pinned tolerances.",
  );

  const encodedSeeds = decodePackedBytes(
    run.shuffledSeeds,
    retained.count * 4,
    "/shuffledSeeds",
  );
  const expectedIds = new Uint32Array(retained.count);
  let next = 0;
  const offsets = retainedCounts.map((count) => {
    const start = next;
    next += count;
    return start;
  });
  const placed = run.keys.map(() => 0);
  drawKeyIndices.forEach((keyIndex, draw) => {
    const count = placed[keyIndex] ?? 0;
    if (count >= (quotas[keyIndex] ?? 0)) return;
    expectedIds[(offsets[keyIndex] ?? 0) + count] = submitted.seed + draw;
    placed[keyIndex] = count + 1;
  });
  shuffle(expectedIds, submitted.seed);
  expectedIds.forEach((id, index) => {
    requireContract(
      encodedSeeds.getUint32(index * 4) === id,
      "/shuffledSeeds",
      "Retained IDs must equal the canonical shuffled first qualifying draws.",
    );
  });
  return { run, drawKeyIndices, shuffledSeedIds: expectedIds };
}
