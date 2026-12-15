import { requireContract } from "./errors";
import { bitLength, gcd, parseFraction } from "./exact";
import type {
  SymbolMethod,
  SymbolModel,
  SymbolQuota,
  SymbolSupport,
  SymbolForecast,
} from "./types";
import type { SymbolForecastRequest, SymbolRunSpec } from "./types";
import {
  MAX_SYMBOL_BUNDLE_BYTES,
  MAX_SYMBOL_REQUEST_BYTES,
  MAX_SYMBOL_RESPONSE_BYTES,
  parseSymbolJson,
  readSymbolShape,
} from "./wire";

export const SYMBOL_PAYLINE_BOUNDS = Object.freeze({
  maxColumns: 8,
  maxRows: 8,
  maxCells: 40,
  maxLines: 64,
});

export interface SymbolModelFacts {
  readonly cells: number;
  readonly stakes: number;
  readonly weightSum: number;
  readonly awardIncrement: bigint;
  readonly keyBound: number;
  readonly maxRawAward: bigint;
  readonly method: SymbolMethod;
  readonly anyPaysProvesPayment: boolean;
}

function choose(total: number, count: number): bigint {
  let result = 1n;
  for (let index = 1; index <= count; index++) {
    result = (result * BigInt(total - index + 1)) / BigInt(index);
  }
  return result;
}

export function inspectSymbolModel(
  model: SymbolModel,
  budget = 0,
  pool = 0,
): SymbolModelFacts {
  const { columns, rows, symbols, rules } = model;
  const cells = columns * rows;
  const lines = rules.mode === "lines" ? rules.paths.length : 0;
  const stakes = lines || 1;
  const maxCount = lines ? columns : cells;
  requireContract(
    cells >= 3 && cells <= 40,
    "/model",
    "Use between 3 and 40 grid cells.",
    "invalid_model",
  );

  const ids = new Set<string>();
  const names = new Set<string>();
  const tiers = symbols.flatMap((symbol) => symbol.tiers);
  requireContract(
    tiers.length > 0,
    "/model/symbols",
    "Add a paying tier for at least one symbol.",
    "invalid_model",
  );

  let weightSum = 0;
  let increase = 0;
  let losingCells = 0;
  symbols.forEach((symbol, index) => {
    const pointer = "/model/symbols/" + index;
    requireContract(
      !ids.has(symbol.id),
      pointer + "/id",
      "Use a unique symbol ID.",
      "invalid_model",
    );
    requireContract(
      symbol.name === symbol.name.trim() && !names.has(symbol.name),
      pointer + "/name",
      "Use a unique name with no surrounding whitespace.",
      "invalid_model",
    );
    ids.add(symbol.id);
    names.add(symbol.name);
    weightSum += symbol.weight;
    increase = Math.max(
      increase,
      Math.min(Math.ceil(symbol.weight / 10), 10000 - symbol.weight),
    );
    losingCells += (symbol.tiers[0]?.count ?? cells + 1) - 1;
    let lastCount = 2;
    let lastAward = 0;
    symbol.tiers.forEach(({ count, award }, tierIndex) => {
      const tier = pointer + "/tiers/" + tierIndex;
      requireContract(
        count > lastCount && count <= maxCount,
        tier + "/count",
        "Increase minimum counts within the active grid or line.",
        "invalid_model",
      );
      requireContract(
        award >= lastAward,
        tier + "/award",
        "Awards cannot decrease as the count increases.",
        "invalid_model",
      );
      lastCount = count;
      lastAward = award;
    });
  });

  if (rules.mode === "lines") {
    requireContract(
      columns >= 3,
      "/model/columns",
      "Lines require at least three columns.",
      "invalid_model",
    );
    const seen = new Set<string>();
    rules.paths.forEach((path, index) => {
      const key = path.join(",");
      requireContract(
        path.length === columns &&
          path.every((row) => row < rows) &&
          !seen.has(key),
        "/model/rules/paths/" + index,
        "Use a distinct in-grid row path across all columns.",
        "invalid_model",
      );
      seen.add(key);
    });
  }

  const increment = tiers.reduce(
    (current, { award }) => gcd(current, BigInt(award)),
    0n,
  );
  const maxLineAward = Math.max(...tiers.map(({ award }) => award));
  const maxGridRate = Math.max(
    ...tiers.map(({ award, count }) =>
      Math.ceil(award / (Number(increment) * count)),
    ),
  );
  const keyBound = lines
    ? 1 + (lines * maxLineAward) / Number(increment)
    : 1 + cells * maxGridRate;
  const maxRawAward = BigInt(keyBound - 1) * increment;
  const symbolCount = symbols.length;
  const evaluation = lines ? 2 * lines * columns : cells + symbolCount;
  const marginalTerms = lines
    ? symbolCount + (symbolCount ** 2 * columns * (columns - 1)) / 2
    : symbolCount * (cells + 1);
  const work =
    (budget + 400_000 + (1 + 2 * symbolCount) * 25_000) *
      (cells * (9 + Math.floor(Math.log2(symbolCount))) + evaluation) +
    8 * keyBound ** 2;

  requireContract(
    keyBound <= 1024,
    "/model",
    "Use a common award increment or fewer paths to reduce the key bound.",
    "model_limit",
  );
  requireContract(
    marginalTerms <= 4096,
    "/model",
    "Reduce the grid size or symbol count to fit the marginal workload.",
    "model_limit",
  );
  requireContract(
    cells * bitLength(BigInt(weightSum + increase)) + bitLength(maxRawAward) <=
      768,
    "/model",
    "Reduce the grid or weight size to fit the arithmetic budget.",
    "model_limit",
  );
  requireContract(
    work <= 2_000_000_000,
    "/model",
    "Reduce the draw budget, grid size or path count.",
    "model_limit",
  );

  const modelAllowance = 256 + 24 * tiers.length + 4 * lines * columns;
  const packedBytes = (length: number) => 4 * Math.ceil(length / 3);
  const responseAllowance =
    512 +
    modelAllowance +
    256 * keyBound +
    packedBytes(2 * budget) +
    packedBytes(4 * pool);
  requireContract(
    modelAllowance + 40 * keyBound <= MAX_SYMBOL_REQUEST_BYTES &&
      responseAllowance <= MAX_SYMBOL_RESPONSE_BYTES &&
      responseAllowance + 11 * pool <= MAX_SYMBOL_BUNDLE_BYTES,
    "/model",
    "Reduce the key count, budget or pool to fit the wire allocation.",
    "model_limit",
  );

  const states = lines
    ? BigInt(symbolCount) ** BigInt(cells)
    : choose(cells + symbolCount - 1, symbolCount - 1);
  const exactWork = states * BigInt(lines ? cells + evaluation : symbolCount);
  return {
    cells,
    stakes,
    weightSum,
    awardIncrement: increment,
    keyBound,
    maxRawAward,
    method:
      states <= 250_000n && exactWork <= 20_000_000n ? "exact" : "estimated",
    anyPaysProvesPayment: !lines && losingCells < cells,
  };
}

export function rawAwardForKey(
  key: string,
  facts: SymbolModelFacts,
  path: string,
): bigint {
  const { numerator, denominator } = parseFraction(key, path);
  const scaled = numerator * BigInt(100 * facts.stakes);
  const award = scaled / denominator;
  requireContract(
    scaled % denominator === 0n &&
      award >= 0n &&
      award <= facts.maxRawAward &&
      award % facts.awardIncrement === 0n,
    path,
    "The key is outside the model's award increments or bounds.",
  );
  return award;
}

export function validateKeyOrder(
  keys: readonly string[],
  facts: SymbolModelFacts,
  path: string,
): bigint[] {
  requireContract(
    keys.length <= facts.keyBound,
    path,
    "The key table exceeds the model bound.",
  );
  let previous = -1n;
  return keys.map((key, index) => {
    const field = path + "/" + index;
    const current = rawAwardForKey(key, facts, field);
    requireContract(
      current > previous,
      field,
      "Use unique keys in ascending payout order.",
    );
    previous = current;
    return current;
  });
}

function validateQuotas(
  quotas: readonly SymbolQuota[],
  spec: SymbolRunSpec,
  facts: SymbolModelFacts,
  path: string,
): void {
  validateKeyOrder(
    quotas.map(({ key }) => key),
    facts,
    path,
  );
  requireContract(
    quotas.reduce((count, quota) => count + quota.count, 0) === spec.poolSize,
    path,
    "Explicit quotas must total the pool size.",
    "invalid_quota_total",
  );
}

export function parseSymbolForecastRequest(
  raw: string | Uint8Array,
): SymbolForecastRequest {
  const request = readSymbolShape(
    "ForecastRequest",
    parseSymbolJson(raw, MAX_SYMBOL_REQUEST_BYTES),
    "invalid_model",
  );
  inspectSymbolModel(request.model);
  return request;
}

export function parseSymbolRunSpec(raw: string | Uint8Array): SymbolRunSpec {
  const spec = readSymbolShape(
    "RunSpec",
    parseSymbolJson(raw, MAX_SYMBOL_REQUEST_BYTES),
    "invalid_run_spec",
  );
  const facts = inspectSymbolModel(spec.model, spec.budget, spec.poolSize);
  requireContract(
    spec.budget === 0 || spec.seed + spec.budget - 1 <= 0xffffffff,
    "/budget",
    "The last draw exceeds the u32 seed range.",
    "seed_range_overflow",
  );
  if (spec.quotas.mode === "explicit")
    validateQuotas(spec.quotas.counts, spec, facts, "/quotas/counts");
  if (spec.fitBasis) {
    const basis = spec.fitBasis;
    validateQuotas(basis.quotas, spec, facts, "/fitBasis/quotas");
    const ids = spec.model.symbols.map(({ id }) => id).sort();
    requireContract(
      spec.quotas.mode === "explicit" &&
        spec.quotas.counts.length === basis.quotas.length &&
        spec.quotas.counts.every(
          ({ key, count }, index) =>
            key === basis.quotas[index]?.key &&
            count === basis.quotas[index]?.count,
        ),
      "/fitBasis/quotas",
      "Keep the original resolved basis as explicit quotas.",
      "invalid_fit_basis",
    );
    requireContract(
      basis.weights.length === ids.length &&
        basis.weights.every(({ id }, index) => id === ids[index]),
      "/fitBasis/weights",
      "Provide the original weights in ascending symbol ID order.",
      "invalid_fit_basis",
    );
    const weights = new Map(
      basis.weights.map(({ id, weight }) => [id, weight]),
    );
    inspectSymbolModel(
      {
        ...spec.model,
        symbols: spec.model.symbols.map((symbol) => ({
          ...symbol,
          weight: weights.get(symbol.id) ?? symbol.weight,
        })),
      },
      spec.budget,
      spec.poolSize,
    );
  }
  return spec;
}

export function symbolKeySupport(
  forecast: SymbolForecast,
  key: string,
): SymbolSupport {
  if (forecast.entries.some((entry) => entry.key === key && entry.mass !== "0"))
    return "supported";
  return forecast.method === "exact" ||
    (key === "0/1" && forecast.everyGridPays)
    ? "impossible"
    : "unseen";
}
