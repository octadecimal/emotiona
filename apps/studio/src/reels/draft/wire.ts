import { Ajv2020 } from "ajv/dist/2020.js";
import v1 from "../../../../../docs/solar-ridge/service/schema.json" with { type: "json" };
import v2 from "../../../../../docs/symbol-model/v2/schema.json" with { type: "json" };
import v3 from "../../../../../docs/reel-strips/v3/schema.json" with { type: "json" };
import { requireContract, SymbolContractError } from "../../symbols/errors";
import type { SymbolServiceProblem } from "../../symbols/errors";
import {
  compareFractions,
  formatFraction,
  fraction,
  gcd,
  parseFraction,
  parseUnsignedDecimal,
  subtractFractions,
} from "../../symbols/exact";
import { readSymbolResponseBody } from "../../symbols/client";
import type {
  SymbolForecastEntry,
  SymbolPlan,
  SymbolQuota,
  SymbolRules,
  SymbolRun,
  SymbolRunSpec,
  WeightedSymbol,
} from "../../symbols/types";
import { parseSymbolJson } from "../../symbols/wire";
import type { ArrangementRequest, ArrangementResult } from "../search/types";

export const REEL_VERSIONS = Object.freeze({
  api: 3,
  engine: 3,
  estimator: 1,
  fitter: 1,
} as const);
export const REEL_REQUEST_BYTES = 65_536;
export const REEL_RESPONSE_BYTES = 8_388_608;
export const REEL_BUNDLE_BYTES = 16_777_216;

export type ReelSymbol = Omit<WeightedSymbol, "weight">;
export interface ReelModel {
  readonly columns: number;
  readonly rows: number;
  readonly strips: readonly (readonly number[])[];
  readonly symbols: readonly ReelSymbol[];
  readonly rules: SymbolRules;
}
export interface ReelForecastRequest {
  readonly versions: typeof REEL_VERSIONS;
  readonly model: ReelModel;
}
export interface ReelRunSpec
  extends
    ReelForecastRequest,
    Omit<SymbolRunSpec, "versions" | "model" | "fitBasis"> {
  readonly fitBasis?: {
    readonly strips: ReelModel["strips"];
    readonly quotaMode: "fitted" | "explicit";
    readonly quotas: readonly SymbolQuota[];
  };
}
interface ForecastTable {
  readonly versions: typeof REEL_VERSIONS;
  readonly denominator: string;
  readonly entries: readonly SymbolForecastEntry[];
  readonly expectedRtp: string;
  readonly hitRate: string;
  readonly multiLineHitRate: string | null;
  readonly unreachableTiers: readonly { symbolId: string; count: number }[];
  readonly everyGridPays: boolean;
}
export type ReelForecast = ForecastTable &
  (
    | {
        readonly method: "exact";
        readonly algorithm: "grouped" | "counts";
        readonly sampleSize: null;
      }
    | {
        readonly method: "estimated";
        readonly algorithm: "sampled";
        readonly sampleSize: 65536;
      }
  );
export interface ReelPlan extends Omit<SymbolPlan, "forecast"> {
  readonly forecast: ReelForecast;
}
export interface ReelSwap {
  readonly retainedSeed: number;
  readonly replacementSeed: number;
}
export interface ReelClient {
  readonly forecast: (
    request: ReelForecastRequest,
    signal: AbortSignal,
  ) => Promise<ReelForecast>;
  readonly plan: (
    request: ReelRunSpec,
    signal: AbortSignal,
  ) => Promise<ReelPlan>;
}

// The frozen schema declares quotas and fitBasis on the spec root. Its
// conditional adds constraints to those declared sibling properties.
const ajv = new Ajv2020({
  strict: true,
  strictRequired: false,
  strictTypes: false,
  ownProperties: true,
});
ajv.addSchema(v1).addSchema(v2).addSchema(v3);

type ReelProblem =
  | SymbolServiceProblem
  | {
      code: "stale_run" | "edited_source";
      path: string | null;
      message: string;
    };
interface ReelDefinitions {
  ForecastRequest: ReelForecastRequest;
  RunSpec: ReelRunSpec;
  FitBasis: NonNullable<ReelRunSpec["fitBasis"]>;
  Run: Omit<SymbolRun, "plan"> & { readonly plan: ReelPlan };
  Forecast: ReelForecast;
  Plan: ReelPlan;
  KeyedCounts: readonly SymbolQuota[];
  Swaps: readonly ReelSwap[];
  ErrorResponse: { error: ReelProblem };
  SearchRequest: ArrangementRequest;
  Search: ArrangementResult;
}

export function readReelShape<T extends keyof ReelDefinitions>(
  name: T,
  value: unknown,
): ReelDefinitions[T] {
  const validator = ajv.getSchema<ReelDefinitions[T]>(
    v3.$id + "#/$defs/" + name,
  );
  if (!validator || "$async" in validator)
    throw new Error("Unknown synchronous reel schema " + name);
  if (validator(value)) return value;
  const issue =
    validator.errors?.find(
      ({ keyword }) => keyword === "additionalProperties",
    ) ?? validator.errors?.[0];
  const field: unknown =
    issue?.params.additionalProperty ?? issue?.params.missingProperty;
  const suffix =
    typeof field === "string"
      ? "/" + field.replaceAll("~", "~0").replaceAll("/", "~1")
      : "";
  throw new SymbolContractError(
    "invalid_response",
    (issue?.instancePath ?? "") + suffix,
    issue?.message ?? "Invalid reel payload.",
  );
}

export function encodeReelJson(
  value: unknown,
  maxBytes = REEL_REQUEST_BYTES,
): string {
  const text = JSON.stringify(value);
  requireContract(text !== undefined, "", "Send one JSON value.");
  requireContract(
    new TextEncoder().encode(text).byteLength <= maxBytes,
    "",
    "The JSON exceeds its encoded byte limit.",
    "request_too_large",
  );
  return text;
}

function checkStrips(
  strips: ReelModel["strips"],
  model: ReelModel,
  path: string,
) {
  requireContract(
    strips.length === model.columns,
    path,
    "Provide one strip per column.",
  );
  strips.forEach((strip, reel) => {
    requireContract(
      strip.length >= model.rows,
      `${path}/${reel}`,
      `Reel ${reel + 1} needs at least ${model.rows} stops.`,
    );
    strip.forEach((symbol, stop) =>
      requireContract(
        symbol < model.symbols.length,
        `${path}/${reel}/${stop}`,
        "The stop references an unknown symbol.",
      ),
    );
  });
}

function checkModel(model: ReelModel) {
  const { columns, rows, symbols, strips, rules } = model;
  const cells = columns * rows;
  requireContract(cells >= 3 && cells <= 40, "/model", "Use 3–40 grid cells.");
  const names = new Set<string>();
  let previousId = "";
  let awardGcd = 0n;
  let maximum = 0;
  let maximumSum = 0;
  const cap = rules.mode === "lines" ? columns : cells;
  symbols.forEach(({ id, name, tiers }, index) => {
    const path = `/model/symbols/${index}`;
    requireContract(
      id > previousId,
      path + "/id",
      "Use unique symbols in ASCII ID order.",
    );
    previousId = id;
    requireContract(
      name === name.trim() &&
        !/[\ud800-\udfff]/u.test(name) &&
        !names.has(name),
      path + "/name",
      "Use a unique, trimmed symbol name.",
    );
    names.add(name);
    let priorCount = 2;
    let priorAward = 0;
    tiers.forEach(({ count, award }, tier) => {
      requireContract(
        count > priorCount && count <= cap,
        `${path}/tiers/${tier}/count`,
        `Match counts must increase from 3 through ${cap}.`,
      );
      requireContract(
        award >= priorAward,
        `${path}/tiers/${tier}/award`,
        "Awards must stay the same or increase with the match count.",
      );
      priorCount = count;
      priorAward = award;
      awardGcd = gcd(awardGcd, BigInt(award));
    });
    maximum = Math.max(maximum, priorAward);
    maximumSum += priorAward;
  });
  checkStrips(strips, model, "/model/strips");
  if (rules.mode === "lines") {
    requireContract(
      columns >= 3,
      "/model/columns",
      "Lines needs at least three columns.",
    );
    const paths = new Set<string>();
    rules.paths.forEach((path, index) => {
      const key = path.join(",");
      requireContract(
        path.length === columns && path.every((row) => row < rows),
        `/model/rules/paths/${index}`,
        "Choose a visible row in every column.",
      );
      requireContract(
        !paths.has(key),
        `/model/rules/paths/${index}`,
        "Every path must be unique.",
      );
      paths.add(key);
    });
  }
  requireContract(
    awardGcd > 0n,
    "/model/symbols",
    "Add at least one award tier.",
  );
  const awardCap =
    rules.mode === "lines" ? maximum * rules.paths.length : maximumSum;
  requireContract(
    1n + BigInt(awardCap) / awardGcd <= 1024n,
    "/model/symbols",
    "Reduce the number of possible exact payout keys.",
    "model_limit",
  );
}

export function readReelForecastRequest(value: unknown): ReelForecastRequest {
  const request = readReelShape("ForecastRequest", value);
  checkModel(request.model);
  encodeReelJson(request);
  return request;
}

function checkKeys(records: readonly { key: string }[], path: string) {
  let previous: ReturnType<typeof parseFraction> | undefined;
  records.forEach(({ key }, index) => {
    const pointer = `${path}/${index}/key`;
    const exact = parseFraction(key, pointer);
    requireContract(
      exact.numerator >= 0n &&
        (!previous || compareFractions(previous, exact) < 0),
      pointer,
      "Use unique reduced payout keys in ascending return order.",
    );
    previous = exact;
  });
}

export function readReelRunSpec(value: unknown): ReelRunSpec {
  const spec = readReelShape("RunSpec", value);
  checkModel(spec.model);
  requireContract(
    spec.budget === 0 || spec.seed + spec.budget - 1 <= 0xffff_ffff,
    "/budget",
    "The requested draws exceed the seed range.",
    "seed_range_overflow",
  );
  const explicit =
    spec.quotas.mode === "explicit" ? spec.quotas.counts : undefined;
  if (explicit) {
    checkKeys(explicit, "/quotas/counts");
    requireContract(
      explicit.reduce((sum, { count }) => sum + count, 0) === spec.poolSize,
      "/quotas/counts",
      "Quota counts must add up to the pool size.",
      "invalid_quota_total",
    );
  }
  const basis = spec.fitBasis;
  if (basis) {
    checkStrips(basis.strips, spec.model, "/fitBasis/strips");
    checkKeys(basis.quotas, "/fitBasis/quotas");
    requireContract(
      basis.quotas.length === explicit?.length &&
        basis.quotas.every(
          ({ key, count }, index) =>
            key === explicit[index]?.key && count === explicit[index]?.count,
        ),
      "/fitBasis/quotas",
      "Keep the first fit's original resolved quotas.",
      "invalid_fit_basis",
    );
    basis.strips.forEach((strip, reel) => {
      const sorted = [...strip].sort((a, b) => a - b);
      const current = [...(spec.model.strips[reel] ?? [])].sort(
        (a, b) => a - b,
      );
      requireContract(
        sorted.length === current.length &&
          sorted.every((symbol, stop) => symbol === current[stop]),
        `/fitBasis/strips/${reel}`,
        "Keep the first fit's reel lengths and symbol counts.",
        "invalid_fit_basis",
      );
    });
  }
  encodeReelJson(spec);
  return spec;
}

export function readReelForecast(
  value: unknown,
  request?: ReelForecastRequest,
): ReelForecast {
  const forecast = readReelShape("Forecast", value);
  encodeReelJson(forecast, REEL_RESPONSE_BYTES);
  const denominator = parseUnsignedDecimal(
    forecast.denominator,
    "/denominator",
    65,
  );
  requireContract(
    denominator > 0n && denominator <= 2n ** 64n,
    "/denominator",
    "The common denominator is out of range.",
  );
  checkKeys(forecast.entries, "/entries");
  requireContract(
    forecast.entries[0]?.key === "0/1",
    "/entries/0",
    "Include the zero payout.",
  );
  let massTotal = 0n;
  let zeroMass = 0n;
  let exactRtp = fraction(0n);
  forecast.entries.forEach(({ key, mass, sparse }, index) => {
    const weight = parseUnsignedDecimal(mass, `/entries/${index}/mass`, 65);
    requireContract(
      weight <= denominator && (index === 0 || weight > 0n),
      `/entries/${index}/mass`,
      "Only the zero return can have zero mass.",
    );
    requireContract(
      sparse ===
        (forecast.method === "estimated" && weight > 0n && weight < 30n),
      `/entries/${index}/sparse`,
      "Sparse entries require 1–29 observations.",
    );
    massTotal += weight;
    if (index === 0) zeroMass = weight;
    if (forecast.method === "exact") {
      const payout = parseFraction(key);
      const term = fraction(
        -100n * weight * payout.numerator,
        denominator * payout.denominator,
      );
      exactRtp = subtractFractions(exactRtp, term);
    }
  });
  requireContract(
    massTotal === denominator,
    "/entries",
    "Forecast masses must add up to the denominator.",
  );
  requireContract(
    forecast.hitRate ===
      formatFraction(fraction(100n * (denominator - zeroMass), denominator)),
    "/hitRate",
    "The hit rate must match the distribution.",
  );
  requireContract(
    forecast.everyGridPays === (forecast.method === "exact" && zeroMass === 0n),
    "/everyGridPays",
    "Certain payment requires exact proof.",
  );
  parseFraction(forecast.expectedRtp, "/expectedRtp");
  requireContract(
    forecast.method !== "exact" ||
      formatFraction(exactRtp) === forecast.expectedRtp,
    "/expectedRtp",
    "Exact expected RTP must agree with the distribution.",
  );
  if (forecast.multiLineHitRate !== null) {
    const rate = parseFraction(forecast.multiLineHitRate, "/multiLineHitRate");
    requireContract(
      compareFractions(rate, parseFraction(forecast.hitRate)) <= 0,
      "/multiLineHitRate",
      "Multiple-line hit rate cannot exceed the total hit rate.",
    );
  }
  const model = request?.model;
  if (model) {
    requireContract(
      (model.rules.mode === "any") === (forecast.multiLineHitRate === null),
      "/multiLineHitRate",
      "Multiple-line hit rate applies only to Lines.",
    );
    if (forecast.method === "exact") {
      const combinations = model.strips.reduce(
        (total, strip) => total * BigInt(strip.length),
        1n,
      );
      requireContract(
        combinations === denominator,
        "/denominator",
        "The exact denominator must include all stop tuples.",
      );
    }
    if (model.rules.mode === "lines")
      requireContract(
        forecast.algorithm !== "counts",
        "/algorithm",
        "Count convolution applies only to Any Pays.",
      );
  }
  let previousTier: ReelForecast["unreachableTiers"][number] | undefined;
  forecast.unreachableTiers.forEach((tier, index) => {
    const { symbolId, count } = tier;
    const exists =
      !model ||
      model.symbols.some(
        ({ id, tiers }) =>
          id === symbolId && tiers.some((award) => award.count === count),
      );
    requireContract(
      exists &&
        (!previousTier ||
          previousTier.symbolId < symbolId ||
          (previousTier.symbolId === symbolId && previousTier.count < count)),
      `/unreachableTiers/${index}`,
      "Report existing tiers once in symbol and match order.",
    );
    previousTier = tier;
  });
  return forecast;
}

export function reelSupply(
  forecast: ReelForecast,
  quotas: readonly SymbolQuota[],
  budget: number,
) {
  let limitingKey = "0/1";
  let limitingMass = 1n;
  let limitingQuota = 0n;
  let projectedFill = 0;
  const denominator = BigInt(forecast.denominator);
  const masses = new Map(
    forecast.entries.map(({ key, mass }) => [key, BigInt(mass)]),
  );
  const unsupported: string[] = [];
  for (const { key, count } of quotas) {
    if (count === 0) continue;
    const weight = masses.get(key) ?? 0n;
    if (weight === 0n) {
      unsupported.push(key);
      continue;
    }
    const quota = BigInt(count);
    if (quota * limitingMass > limitingQuota * weight) {
      limitingKey = key;
      limitingMass = weight;
      limitingQuota = quota;
    }
    projectedFill += Math.min(
      count,
      Number((BigInt(budget) * weight) / denominator),
    );
  }
  const draws =
    (limitingQuota * denominator + limitingMass - 1n) / limitingMass;
  return {
    limitingKey: unsupported.length ? null : limitingKey,
    estimatedDraws: unsupported.length ? null : String(draws),
    projectedFill,
    unsupported,
  };
}

export function readReelPlan(value: unknown, spec?: ReelRunSpec): ReelPlan {
  const plan = readReelShape("Plan", value);
  encodeReelJson(plan, REEL_RESPONSE_BYTES);
  readReelForecast(plan.forecast, spec);
  checkKeys(plan.quotas, "/quotas");
  requireContract(
    plan.quotas.length === plan.forecast.entries.length &&
      plan.quotas.every(
        ({ key, count }, index) =>
          key === plan.forecast.entries[index]?.key &&
          count === plan.projected.counts[index] &&
          (count === 0 || plan.forecast.entries[index]?.mass !== "0"),
      ),
    "/quotas",
    "Plan quotas must align with supported forecast keys and projected counts.",
  );
  const count = plan.quotas.reduce((sum, quota) => sum + quota.count, 0);
  requireContract(
    plan.projected.counts.length === plan.quotas.length &&
      count === plan.projected.count &&
      (!spec || count === spec.poolSize),
    "/projected/count",
    "Projected counts must add up to the pool size.",
  );
  if (spec?.quotas.mode === "explicit") {
    const submitted = new Map(
      spec.quotas.counts.map(({ key, count }) => [key, count]),
    );
    const resolved = new Map(plan.quotas.map(({ key, count }) => [key, count]));
    requireContract(
      plan.quotas.every(
        ({ key, count }) => count === (submitted.get(key) ?? 0),
      ) &&
        spec.quotas.counts.every(
          ({ key, count }) => count === (resolved.get(key) ?? 0),
        ),
      "/quotas",
      "Preserve explicit counts for each exact payout key.",
    );
    if (!spec.fitBasis) {
      requireContract(
        submitted.size === resolved.size &&
          [...submitted.keys()].every((key) => resolved.has(key)),
        "/quotas",
        "Explicit quotas must match the exact forecast key set.",
      );
    }
  }
  const supply = reelSupply(plan.forecast, plan.quotas, spec?.budget ?? 0);
  requireContract(
    plan.limitingKey === supply.limitingKey &&
      plan.estimatedDraws === supply.estimatedDraws,
    "/estimatedDraws",
    "Plan supply must match the funded key with the largest quota-to-mass ratio.",
  );
  if (spec) {
    const keepPercent =
      spec.budget === 0
        ? null
        : formatFraction(
            fraction(100n * BigInt(spec.poolSize), BigInt(spec.budget)),
          );
    requireContract(
      keepPercent === plan.keepPercent,
      "/keepPercent",
      "The keep percentage must match the pool size and budget.",
    );
  }
  for (const metric of [
    plan.targetVariance,
    plan.keepPercent,
    plan.limitingKey,
    plan.fitResidual,
    plan.projectedResidual,
    plan.projected.payout,
    plan.projected.rtpPercent,
    plan.projected.hitPercent,
    plan.projected.variance,
  ]) {
    if (metric !== null) parseFraction(metric);
  }
  parseUnsignedDecimal(plan.estimatedDraws, "/estimatedDraws");
  return plan;
}

export function parseReelResponse(
  raw: string | Uint8Array,
  kind: "Forecast",
  request?: ReelForecastRequest,
): ReelForecast;
export function parseReelResponse(
  raw: string | Uint8Array,
  kind: "Plan",
  request?: ReelRunSpec,
): ReelPlan;
export function parseReelResponse(
  raw: string | Uint8Array,
  kind: "Forecast" | "Plan",
  request?: ReelForecastRequest | ReelRunSpec,
) {
  const value = parseSymbolJson(
    raw,
    REEL_RESPONSE_BYTES,
    false,
    "response_too_large",
  );
  return kind === "Forecast"
    ? readReelForecast(value, request)
    : readReelPlan(
        value,
        request && "poolSize" in request ? request : undefined,
      );
}

export function parseReelRequest(
  raw: string | Uint8Array,
  kind: "forecast",
): ReelForecastRequest;
export function parseReelRequest(
  raw: string | Uint8Array,
  kind: "plan",
): ReelRunSpec;
export function parseReelRequest(
  raw: string | Uint8Array,
  kind: "forecast" | "plan",
) {
  const value = parseSymbolJson(raw, REEL_REQUEST_BYTES);
  return kind === "forecast"
    ? readReelForecastRequest(value)
    : readReelRunSpec(value);
}

export function readReelProblem(value: unknown) {
  const { error } = readReelShape("ErrorResponse", value);
  if ("key" in error) parseFraction(error.key, "/error/key");
  return error;
}

export type ReelTransport = (
  operation: "forecast" | "plan",
  body: string,
  signal: AbortSignal,
) => Promise<Response>;

/** No routes are wired here. A caller supplies an authenticated transport. */
export function createReelClient(transport: ReelTransport): ReelClient {
  async function exchange(
    operation: "forecast" | "plan",
    request: ReelForecastRequest,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const response = await transport(
      operation,
      encodeReelJson(request),
      signal,
    );
    const raw = await readSymbolResponseBody(
      response,
      signal,
      REEL_RESPONSE_BYTES,
    );
    signal.throwIfAborted();
    const value = parseSymbolJson(
      raw,
      REEL_RESPONSE_BYTES,
      false,
      "response_too_large",
    );
    if (response.ok) return value;
    const problem = readReelProblem(value);
    const support =
      "support" in problem ? ` ${problem.key} is ${problem.support}.` : "";
    throw new SymbolContractError(
      problem.code,
      problem.path,
      problem.message + support,
    );
  }
  return {
    async forecast(value, signal) {
      const request = readReelForecastRequest(value);
      return readReelForecast(
        await exchange("forecast", request, signal),
        request,
      );
    },
    async plan(value, signal) {
      const request = readReelRunSpec(value);
      return readReelPlan(await exchange("plan", request, signal), request);
    },
  };
}
