import { readSymbolResponseBody } from "../../symbols/client";
import { requireContract, SymbolContractError } from "../../symbols/errors";
import {
  compareFractions,
  parseFraction,
  parseUnsignedDecimal,
} from "../../symbols/exact";
import { parseSymbolJson } from "../../symbols/wire";
import { canonicalJson } from "../draft/identity";
import {
  encodeReelJson,
  readReelForecast,
  readReelProblem,
  readReelRunSpec,
  readReelShape,
  REEL_RESPONSE_BYTES,
} from "../draft/wire";
import type { ReelForecast, ReelRunSpec } from "../draft/wire";
import type {
  ArrangementRequest,
  ArrangementSwap,
  SearchEstimate,
} from "./types";

function swapped(source: ReelRunSpec, swap: ArrangementSwap): ReelRunSpec {
  const { reel, from, to } = swap;
  const strip = source.model.strips[reel];
  const left = strip?.[from];
  const right = strip?.[to];
  requireContract(
    from < to && left !== undefined && right !== undefined && left !== right,
    "/trials",
    "A proposal must swap two different symbols on one source reel.",
  );
  const strips = source.model.strips.map((current, index) =>
    index === reel
      ? current.map((symbol, stop) =>
          stop === from ? right : stop === to ? left : symbol,
        )
      : current,
  );
  return { ...source, model: { ...source.model, strips } };
}

function checkEstimate(
  estimate: SearchEstimate,
  keys: readonly string[],
  budget: number,
  pool: number,
  forecast?: ReelForecast,
) {
  const {
    method,
    sampleSize,
    denominator,
    supply,
    limitingRatio,
    limitingKey,
    estimatedDraws,
    estimatedFill,
  } = estimate;
  const total = parseUnsignedDecimal(denominator, "/denominator", 65);
  requireContract(
    forecast
      ? method === forecast.method &&
          sampleSize === forecast.sampleSize &&
          denominator === forecast.denominator
      : method === "estimated" && sampleSize === 4096 && total === 4096n,
    "/estimate",
    "Supply must use the declared calculation and sample size.",
  );
  requireContract(
    supply.length === keys.length && estimatedFill <= pool,
    "/estimate",
    "Supply must cover the same funded keys within the pool size.",
  );
  const masses = new Map(forecast?.entries.map(({ key, mass }) => [key, mass]));
  let missing = false;
  let massTotal = 0n;
  for (const [index, row] of supply.entries()) {
    const mass = parseUnsignedDecimal(row.mass, "/estimate/supply/mass", 65);
    const support =
      method === "exact"
        ? mass === 0n
          ? "impossible"
          : "exact"
        : mass === 0n
          ? "unseen"
          : mass < 30n
            ? "sparse"
            : "observed";
    requireContract(
      row.key === keys[index] &&
        row.support === support &&
        (!forecast || row.mass === (masses.get(row.key) ?? "0")),
      "/estimate/supply",
      "Supply keys, masses and support must agree with the calculation.",
    );
    missing ||= mass === 0n;
    massTotal += mass;
  }
  requireContract(
    massTotal <= total && estimatedFill <= budget,
    "/estimate",
    "Supply cannot exceed the measured population or draw budget.",
  );
  requireContract(
    missing
      ? limitingRatio === null &&
          limitingKey === null &&
          estimatedDraws === null
      : limitingRatio !== null &&
          limitingKey !== null &&
          estimatedDraws !== null,
    "/estimate",
    "The limiting key and draws require support for every funded key.",
  );
  if (limitingRatio === null || estimatedDraws === null || limitingKey === null)
    return null;
  const ratio = parseFraction(limitingRatio, "/estimate/limitingRatio");
  requireContract(
    ratio.numerator > 0n &&
      keys.includes(limitingKey) &&
      parseUnsignedDecimal(estimatedDraws) ===
        (ratio.numerator + ratio.denominator - 1n) / ratio.denominator,
    "/estimate",
    "The draw estimate must round the limiting ratio up.",
  );
  return ratio;
}

function compareSwaps(left: ArrangementSwap, right: ArrangementSwap) {
  return left.reel - right.reel || left.from - right.from || left.to - right.to;
}

export function readArrangementResult(value: unknown, spec: ReelRunSpec) {
  const result = readReelShape("Search", value);
  const { trials, source, finalists, selected } = result;
  const keys = source.estimate.supply.map(({ key }) => key);
  keys.forEach((key, index) => {
    const parsed = parseFraction(key, "/source/estimate/supply");
    const previous = keys[index - 1];
    requireContract(
      parsed.numerator >= 0n &&
        (previous === undefined ||
          compareFractions(parseFraction(previous), parsed) < 0),
      "/source/estimate/supply",
      "Funded keys must be unique and in ascending return order.",
    );
  });
  const sourceForecast = readReelForecast(source.forecast, spec);
  const sourceRatio = checkEstimate(
    source.estimate,
    keys,
    spec.budget,
    spec.poolSize,
    sourceForecast,
  );
  requireContract(
    source.index === 0 && sourceRatio,
    "/source",
    "The ordinary source must support all funded keys.",
  );

  let previousSwap: ArrangementSwap | null = null;
  let bestIndex = 0;
  let bestRatio: ReturnType<typeof checkEstimate> = null;
  let candidate = spec;
  for (const [index, trial] of trials.entries()) {
    requireContract(
      trial.index === index,
      "/trials",
      "Trials must be in order.",
    );
    const ratio = checkEstimate(
      trial.estimate,
      keys,
      spec.budget,
      spec.poolSize,
    );
    if (index === 0) {
      bestRatio = ratio;
      continue;
    }
    requireContract(
      trial.swap &&
        (!previousSwap || compareSwaps(previousSwap, trial.swap) < 0),
      "/trials",
      "Proposed swaps must be unique and sorted.",
    );
    previousSwap = trial.swap;
    const model = swapped(spec, trial.swap);
    if (ratio && (!bestRatio || compareFractions(ratio, bestRatio) < 0)) {
      bestIndex = index;
      bestRatio = ratio;
      candidate = model;
    }
  }

  const finalist = finalists[0];
  requireContract(
    (finalist?.index ?? 0) === bestIndex && finalist?.index !== 0,
    "/finalists",
    "Recheck only the best trial improvement.",
  );
  let improved = false;
  if (finalist) {
    const forecast = readReelForecast(finalist.forecast, candidate);
    const ratio = checkEstimate(
      finalist.estimate,
      keys,
      spec.budget,
      spec.poolSize,
      forecast,
    );
    improved = ratio !== null && compareFractions(ratio, sourceRatio) < 0;
  }
  const selectedSpec = readReelRunSpec(selected.spec);
  let expected = spec;
  if (improved) {
    const basis = spec.fitBasis ?? selectedSpec.fitBasis;
    requireContract(
      basis &&
        (spec.fitBasis ||
          (basis.quotaMode === spec.quotas.mode &&
            canonicalJson(basis.strips) === canonicalJson(spec.model.strips) &&
            (spec.quotas.mode === "fitted" ||
              canonicalJson(basis.quotas) ===
                canonicalJson(spec.quotas.counts)))),
      "/selected/spec/fitBasis",
      "Preserve the original fit when accepting an arrangement.",
    );
    expected = {
      ...candidate,
      fitBasis: basis,
      quotas: { mode: "explicit", counts: basis.quotas },
    };
  }
  const quotas =
    expected.fitBasis?.quotas ??
    (expected.quotas.mode === "explicit" ? expected.quotas.counts : undefined);
  requireContract(
    !quotas ||
      canonicalJson(
        quotas.filter(({ count }) => count > 0).map(({ key }) => key),
      ) === canonicalJson(keys),
    "/source/estimate/supply",
    "Supply must cover the frozen or explicit positive quotas.",
  );
  requireContract(
    selected.index === (improved ? bestIndex : 0) &&
      canonicalJson(selectedSpec) === canonicalJson(expected),
    "/selected",
    "An arrangement changes only source stop order and freezes the original quotas.",
  );
  return result;
}

export function createArrangementClient(
  transport = (body: string, signal: AbortSignal) =>
    fetch("/api/v3/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal,
    }),
) {
  return async (input: ArrangementRequest, signal: AbortSignal) => {
    signal.throwIfAborted();
    const request = readReelShape("SearchRequest", input);
    const spec = readReelRunSpec(request.spec);
    const response = await transport(encodeReelJson(request), signal);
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
    if (response.ok) return readArrangementResult(value, spec);
    const problem = readReelProblem(value);
    throw new SymbolContractError(problem.code, problem.path, problem.message);
  };
}
