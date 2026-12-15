import { decodeSymbolServiceError, readSymbolResponseBody } from "../client";
import type { SubmittedSymbolRun } from "../client";
import { requireContract } from "../errors";
import {
  compareFractions,
  formatFraction,
  fraction,
  parseFraction,
  subtractFractions,
} from "../exact";
import type { SymbolMethod, SymbolMetrics, SymbolRunSpec } from "../types";
import {
  checkSymbolSchema,
  MAX_SYMBOL_REQUEST_BYTES,
  MAX_SYMBOL_RESPONSE_BYTES,
  parseSymbolJson,
} from "../wire";
import { PAYOUTS } from "../../targets/service";
import type {
  Metrics,
  Run,
  RunSpec,
  Swap,
  SwapResult,
} from "../../targets/service";
import type { WorkspaceRun } from "../../workspace";

export interface SymbolComparisonRun {
  readonly model: "Symbols";
  readonly id: string;
  readonly gameId: string;
  readonly sourceRunId?: string;
  readonly submitted: SubmittedSymbolRun;
  readonly swaps?: readonly Swap[];
  readonly edit?: SwapResult;
}

export type ComparisonRun = WorkspaceRun | SymbolComparisonRun;

export interface ComparisonPopulation {
  readonly quotas: readonly (number | null)[];
  readonly candidates: SymbolMetrics;
  readonly retained: SymbolMetrics;
  readonly deficits: readonly number[];
  readonly estimatedDraws: string;
  readonly lastFillAt: number | null;
  readonly method: SymbolMethod;
}

export interface CrossModelResult {
  readonly keys: readonly string[];
  readonly active: ComparisonPopulation;
  readonly baseline: ComparisonPopulation;
  readonly sharedSeeds: number;
  readonly sharedPercent: string | null;
  readonly candidateRtpDelta: string | null;
  readonly retainedRtpDelta: string | null;
}

type ComparisonSide = {
  readonly gameId: string;
  readonly swaps: readonly Swap[];
} & (
  | { readonly apiVersion: 1; readonly spec: RunSpec }
  | { readonly apiVersion: 2; readonly spec: SymbolRunSpec }
);

export const crossModelPath = "/api/v2/compare";
const schemaPrefix = "urn:emotiona:symbol-model:service:v2#/$defs/";
const fixedKeys = PAYOUTS.map((amount) =>
  formatFraction(fraction(BigInt(amount * 2), 2n)),
);

export function isSymbolComparisonRun(
  run: ComparisonRun,
): run is SymbolComparisonRun {
  return "model" in run;
}

function side(entry: ComparisonRun): ComparisonSide {
  const common = { gameId: entry.gameId, swaps: entry.swaps ?? [] };
  return isSymbolComparisonRun(entry)
    ? { ...common, apiVersion: 2, spec: entry.submitted.spec }
    : { ...common, apiVersion: 1, spec: entry.spec };
}

function exactFixedMetrics(metrics: Metrics): SymbolMetrics {
  const size = BigInt(metrics.count);
  const payout = BigInt(metrics.twicePayout);
  const squares = PAYOUTS.reduce(
    (sum, award, index) =>
      sum + BigInt(metrics.counts[index]!) * BigInt(award * 2) ** 2n,
    0n,
  );
  const ratio = (n: bigint, d: bigint) => formatFraction(fraction(n, d));
  return {
    counts: metrics.counts,
    count: metrics.count,
    payout: ratio(payout, 2n),
    rtpPercent: size ? ratio(50n * payout, size) : null,
    hitPercent: size
      ? ratio(100n * (size - BigInt(metrics.counts[0])), size)
      : null,
    variance: size
      ? ratio(size * squares - payout ** 2n, 4n * size ** 2n)
      : null,
  };
}

function fixedPopulation(run: Run) {
  return {
    keys: fixedKeys,
    quotas: new Map(
      fixedKeys.map((key, index) => [key, run.plan.quotas[index]!]),
    ),
    candidates: exactFixedMetrics(run.candidates),
    retained: exactFixedMetrics(run.retained),
    estimatedDraws: run.plan.estimatedDraws,
    lastFillAt: run.lastFillAt,
    method: "exact",
  };
}

function sourcePopulation(entry: ComparisonRun) {
  if (!isSymbolComparisonRun(entry)) return fixedPopulation(entry.result);
  const { run } = entry.submitted;
  return {
    keys: run.keys,
    quotas: new Map(run.plan.quotas.map(({ key, count }) => [key, count])),
    candidates: run.candidates,
    retained: run.retained,
    estimatedDraws: run.plan.estimatedDraws,
    lastFillAt: run.lastFillAt,
    method: run.plan.forecast.method,
  };
}

function validateMetrics(
  actual: SymbolMetrics,
  expected: SymbolMetrics,
  field: string,
) {
  for (const name of [
    "count",
    "payout",
    "rtpPercent",
    "hitPercent",
    "variance",
  ] as const) {
    requireContract(
      actual[name] === expected[name],
      `${field}/${name}`,
      "The comparison metrics differ from the original run.",
    );
  }
}

function validatePopulation(
  keys: readonly string[],
  value: ComparisonPopulation,
  run: ReturnType<typeof sourcePopulation>,
  path: string,
) {
  requireContract(
    [
      value.quotas,
      value.deficits,
      value.candidates.counts,
      value.retained.counts,
    ].every((column) => column.length === keys.length),
    path,
    "The comparison columns do not match the return keys.",
  );
  requireContract(
    value.method === run.method &&
      value.estimatedDraws === run.estimatedDraws &&
      value.lastFillAt === run.lastFillAt,
    path,
    "The comparison fill differs from the original run.",
  );
  validateMetrics(value.candidates, run.candidates, `${path}/candidates`);
  validateMetrics(value.retained, run.retained, `${path}/retained`);
  const indices = new Map(run.keys.map((key, index) => [key, index]));
  keys.forEach((key, index) => {
    const slot = indices.get(key) ?? -1;
    const quota = run.quotas.get(key) ?? null;
    const candidates = run.candidates.counts[slot] ?? 0;
    const retained = run.retained.counts[slot] ?? 0;
    requireContract(
      value.quotas[index] === quota &&
        value.candidates.counts[index] === candidates &&
        value.retained.counts[index] === retained &&
        value.deficits[index] === Math.max(0, (quota ?? 0) - retained),
      path,
      "The comparison counts differ from the original run.",
    );
  });
}

function retainedIds(entry: ComparisonRun): Iterable<number> {
  return (
    entry.edit?.shuffledSeeds ??
    (isSymbolComparisonRun(entry)
      ? entry.submitted.shuffledSeedIds
      : entry.result.shuffledSeeds)
  );
}

function isResult(value: unknown): value is CrossModelResult {
  return checkSymbolSchema(schemaPrefix + "Compare", value);
}

export function decodeCrossModelResult(
  body: string | Uint8Array,
  active: ComparisonRun,
  baseline: ComparisonRun,
): CrossModelResult {
  const result = parseSymbolJson(
    body,
    MAX_SYMBOL_RESPONSE_BYTES,
    false,
    "response_too_large",
  );
  requireContract(
    isResult(result),
    "",
    "The comparison response does not match the service contract.",
  );
  const a = sourcePopulation(active);
  const b = sourcePopulation(baseline);
  const expected = new Set(a.keys.concat(b.keys));
  let previous = fraction(-1n);
  requireContract(
    expected.size === result.keys.length,
    "/keys",
    "The comparison is missing exact returns.",
  );
  result.keys.forEach((key, index) => {
    const current = parseFraction(key, `/keys/${index}`);
    requireContract(
      expected.has(key) && compareFractions(previous, current) < 0,
      `/keys/${index}`,
      "Use the sorted union of exact returns.",
    );
    previous = current;
  });
  validatePopulation(result.keys, result.active, a, "/active");
  validatePopulation(result.keys, result.baseline, b, "/baseline");
  const baselineIds = new Set(retainedIds(baseline));
  let shared = 0;
  for (const id of retainedIds(active)) if (baselineIds.has(id)) shared++;
  const sharedPercent = a.retained.count
    ? formatFraction(fraction(BigInt(100 * shared), BigInt(a.retained.count)))
    : null;
  requireContract(
    result.sharedSeeds === shared && result.sharedPercent === sharedPercent,
    "/sharedSeeds",
    "The shared seeds differ from the current retained pools.",
  );
  const delta = (value: string | null, base: string | null) =>
    value === null || base === null
      ? null
      : formatFraction(
          subtractFractions(parseFraction(value), parseFraction(base)),
        );
  requireContract(
    result.candidateRtpDelta ===
      delta(a.candidates.rtpPercent, b.candidates.rtpPercent) &&
      result.retainedRtpDelta ===
        delta(a.retained.rtpPercent, b.retained.rtpPercent),
    "",
    "The RTP changes differ from the original runs.",
  );
  return result;
}

export type CrossModelRequest = (
  active: ComparisonRun,
  baseline: ComparisonRun,
  signal: AbortSignal,
) => Promise<CrossModelResult>;

export function createCrossModelRequest(
  transport: (
    path: typeof crossModelPath,
    body: string,
    signal: AbortSignal,
  ) => Promise<Response>,
): CrossModelRequest {
  return async (active, baseline, signal) => {
    signal.throwIfAborted();
    const serialized = JSON.stringify({
      active: side(active),
      baseline: side(baseline),
    });
    const request = parseSymbolJson(serialized, MAX_SYMBOL_REQUEST_BYTES, true);
    requireContract(
      checkSymbolSchema(schemaPrefix + "CompareRequest", request),
      "",
      "Choose two valid run snapshots.",
      "invalid_run_spec",
    );
    const response = await transport(crossModelPath, serialized, signal);
    signal.throwIfAborted();
    const body = await readSymbolResponseBody(response, signal);
    signal.throwIfAborted();
    if (response.status !== 200)
      throw decodeSymbolServiceError(
        response.status,
        body,
        response.headers.get("Retry-After"),
      );
    return decodeCrossModelResult(body, active, baseline);
  };
}
