import { requireContract, SymbolContractError } from "../errors";
import {
  boundedInteger,
  compareFractions,
  formatFraction,
  fraction,
  parseFraction,
  parseUnsignedDecimal,
} from "../exact";
import type { Fraction } from "../exact";
import { inspectSymbolModel, parseSymbolRunSpec } from "../model";
import type { SymbolModelFacts } from "../model";
import { sameSymbolValue } from "../results";
import type { SymbolModel, SymbolPlan, SymbolRunSpec } from "../types";
import {
  MAX_SYMBOL_RESPONSE_BYTES,
  parseSymbolJson,
  readSymbolShape,
} from "../wire";
import type {
  SymbolSearchEstimate,
  SymbolSearchResult,
  SymbolWeights,
} from "./types";

function idOrder(left: { id: string }, right: { id: string }) {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

export function modelWithWeights(
  model: SymbolModel,
  weights: SymbolWeights,
): SymbolModel {
  const byId = new Map(weights.map(({ id, weight }) => [id, weight]));
  return {
    ...model,
    symbols: model.symbols.map((symbol) => ({
      ...symbol,
      weight: byId.get(symbol.id) ?? symbol.weight,
    })),
  };
}

function expectValue(
  value: unknown,
  expected: unknown,
  path: string,
  message: string,
) {
  requireContract(sameSymbolValue(value, expected), path, message);
}

function trialWeights(spec: SymbolRunSpec): SymbolWeights[] {
  const original = spec.model.symbols
    .map(({ id, weight }) => ({ id, weight }))
    .sort(idOrder);
  const trials = [original];
  for (const symbol of original) {
    const delta = Math.ceil(symbol.weight / 10);
    for (const weight of [symbol.weight - delta, symbol.weight + delta]) {
      if (weight < 1 || weight > 10_000) continue;
      const proposal = original.map((entry) =>
        entry === symbol ? { id: symbol.id, weight } : entry,
      );
      try {
        inspectSymbolModel(
          modelWithWeights(spec.model, proposal),
          spec.budget,
          spec.poolSize,
        );
      } catch (error) {
        if (
          error instanceof SymbolContractError &&
          error.code === "model_limit"
        )
          continue;
        throw error;
      }
      trials.push(proposal);
    }
  }
  return trials;
}

function checkEstimate(
  estimate: SymbolSearchEstimate,
  weights: SymbolWeights,
  facts: SymbolModelFacts,
  plan: SymbolPlan,
  path: string,
  samples: number,
): Fraction {
  expectValue(
    estimate.weights,
    weights,
    path + "/weights",
    "The estimate must use this step's weights.",
  );
  expectValue(
    estimate.method,
    facts.method,
    path + "/method",
    "The estimate must use the model's forecast method.",
  );
  const score = parseFraction(estimate.score, path + "/score");
  const draws = parseUnsignedDecimal(
    estimate.estimatedDraws,
    path + "/estimatedDraws",
    787,
  );
  const numerator = boundedInteger(score.numerator, path + "/score", 787);
  const denominator = boundedInteger(score.denominator, path + "/score", 787);
  const quota =
    plan.quotas.find(({ key }) => key === estimate.limitingKey)?.count ?? 0;
  const size = BigInt(plan.projected.count);
  requireContract(
    numerator > 0n && numerator <= denominator,
    path + "/score",
    "Supply efficiency must be greater than zero and at most one.",
  );
  requireContract(
    quota > 0,
    path + "/limitingKey",
    "The limiting return needs a positive quota.",
  );
  requireContract(
    draws === (size * denominator + numerator - 1n) / numerator,
    path + "/estimatedDraws",
    "The draw estimate must match the supply efficiency.",
  );
  const massDenominator =
    facts.method === "estimated"
      ? BigInt(samples)
      : BigInt(weights.reduce((sum, symbol) => sum + symbol.weight, 0)) **
        BigInt(facts.cells);
  const mass = fraction(
    numerator * BigInt(quota) * massDenominator,
    denominator * size,
  );
  requireContract(
    mass.denominator === 1n && mass.numerator <= massDenominator,
    path + "/score",
    "The score must correspond to a possible forecast mass.",
  );
  return score;
}

export function planSupplyScore(plan: SymbolPlan) {
  const mass = parseUnsignedDecimal(
    plan.forecast.entries.find(({ key }) => key === plan.limitingKey)?.mass ??
      "0",
  );
  const quota =
    plan.quotas.find(({ key }) => key === plan.limitingKey)?.count ?? 0;
  return formatFraction(
    fraction(
      BigInt(plan.projected.count) * mass,
      BigInt(quota) * BigInt(plan.forecast.denominator),
    ),
  );
}

export function decodeSymbolSearch(
  raw: Uint8Array,
  spec: SymbolRunSpec,
  plan: SymbolPlan,
): SymbolSearchResult {
  const result = readSymbolShape(
    "Search",
    parseSymbolJson(
      raw,
      MAX_SYMBOL_RESPONSE_BYTES,
      false,
      "response_too_large",
    ),
  );
  const facts = inspectSymbolModel(spec.model, spec.budget, spec.poolSize);
  const weights = trialWeights(spec);
  const sourceWeights = weights[0] ?? [];
  const exact = facts.method === "exact";
  expectValue(
    result.trials.length,
    weights.length,
    "/trials",
    "The trial count must match the admitted weight changes.",
  );
  const ranked = result.trials
    .flatMap((trial, index) => {
      const path = "/trials/" + index;
      const expected = weights[index] ?? [];
      expectValue(
        trial.index,
        index,
        path + "/index",
        "Trial indices must follow submission order.",
      );
      expectValue(
        trial.weights,
        expected,
        path + "/weights",
        "The trial must change one weight in the pinned order.",
      );
      if (!trial.estimate) {
        requireContract(
          !exact,
          path + "/estimate",
          "Changing valid weights preserves support for exact models.",
        );
        return [];
      }
      const score = checkEstimate(
        trial.estimate,
        expected,
        facts,
        plan,
        path + "/estimate",
        25_000,
      );
      return index > 0 ? [{ index, score }] : [];
    })
    .sort((a, b) => compareFractions(b.score, a.score) || a.index - b.index);

  let best = { index: 0, estimate: result.source };
  let bestScore = checkEstimate(
    result.source,
    sourceWeights,
    facts,
    plan,
    "/source",
    100_000,
  );
  expectValue(
    result.source,
    {
      weights: sourceWeights,
      method: plan.forecast.method,
      estimatedDraws: plan.estimatedDraws,
      limitingKey: plan.limitingKey,
      score: planSupplyScore(plan),
    },
    "/source",
    "The ordinary source estimate must match its original plan.",
  );
  if (exact)
    expectValue(
      result.trials[0]?.estimate,
      result.source,
      "/trials/0/estimate",
      "The exact trial and ordinary source must agree.",
    );

  expectValue(
    result.finalists.map(({ index }) => index),
    ranked.slice(0, 3).map(({ index }) => index),
    "/finalists",
    "Recheck the three best supported trials in rank order.",
  );
  for (const [position, { index, estimate }] of result.finalists.entries()) {
    const path = "/finalists/" + position + "/estimate";
    if (exact)
      expectValue(
        estimate,
        result.trials[index]?.estimate,
        path,
        "Exact finalists must agree with their trial.",
      );
    if (!estimate) continue;
    const score = checkEstimate(
      estimate,
      weights[index] ?? [],
      facts,
      plan,
      path,
      100_000,
    );
    const comparison = compareFractions(score, bestScore);
    if (comparison > 0 || (comparison === 0 && index < best.index)) {
      best = { index, estimate };
      bestScore = score;
    }
  }
  expectValue(
    result.selected.index,
    best.index,
    "/selected/index",
    "Select a strict improvement on the ordinary source, breaking ties by trial order.",
  );
  expectValue(
    result.selected.estimate,
    best.estimate,
    "/selected/estimate",
    "Use the selected step's ordinary estimate.",
  );
  const fitBasis = spec.fitBasis ?? {
    weights: sourceWeights,
    quotas: plan.quotas,
  };
  const selected = parseSymbolRunSpec(JSON.stringify(result.selected.spec));
  expectValue(
    selected,
    {
      ...spec,
      model: modelWithWeights(spec.model, best.estimate.weights),
      quotas: { mode: "explicit", counts: fitBasis.quotas },
      fitBasis,
    },
    "/selected/spec",
    "The variant may change only the weights and must carry the first frozen fit basis.",
  );
  return result;
}
