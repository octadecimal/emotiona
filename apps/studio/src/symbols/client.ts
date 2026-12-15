import {
  requireContract,
  SymbolContractError,
  SymbolServiceError,
} from "./errors";
import { parseFraction } from "./exact";
import { decodeSymbolDetail, decodeSymbolSwap } from "./edits";
import { symbolFiles } from "./files";
import type { Swap } from "../targets/service";
import { parseSymbolForecastRequest, parseSymbolRunSpec } from "./model";
import {
  decodeSymbolForecast,
  decodeSymbolPlan,
  decodeSymbolRun,
} from "./results";
import type { DecodedSymbolRun } from "./results";
import { decodeSymbolSearch } from "./search/contract";
import type {
  SymbolForecast,
  SymbolForecastRequest,
  SymbolPlan,
  SymbolRunSpec,
} from "./types";
import {
  MAX_SYMBOL_REQUEST_BYTES,
  MAX_SYMBOL_RESPONSE_BYTES,
  MAX_SYMBOL_BUNDLE_BYTES,
  frozenJson,
  parseSymbolJson,
  readSymbolShape,
} from "./wire";

export type SymbolServicePath =
  | "/api/v2/forecast"
  | "/api/v2/plan"
  | "/api/v2/runs"
  | "/api/v2/detail"
  | "/api/v2/swaps"
  | "/api/v2/search"
  | "/api/v2/compare"
  | "/api/v2/export"
  | "/api/v2/replay";

export type SymbolTransport = (
  path: SymbolServicePath,
  body: string,
  signal: AbortSignal,
) => Promise<Response>;

export interface SubmittedSymbolForecast {
  readonly spec: SymbolForecastRequest;
  readonly forecast: SymbolForecast;
}

export interface SubmittedSymbolPlan {
  readonly spec: SymbolRunSpec;
  readonly plan: SymbolPlan;
}

export interface SubmittedSymbolRun extends DecodedSymbolRun {
  readonly spec: SymbolRunSpec;
}

export async function readSymbolResponseBody(
  response: Response,
  signal: AbortSignal,
  maximum = MAX_SYMBOL_RESPONSE_BYTES,
): Promise<Uint8Array> {
  const contentType = response.headers
    .get("Content-Type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  requireContract(
    contentType === "application/json",
    "",
    "Expected an application/json service response.",
  );
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      requireContract(
        bytes <= maximum,
        "",
        `The service response exceeds ${maximum / 1_048_576} MiB.`,
        "response_too_large",
      );
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export function decodeSymbolServiceError(
  status: number,
  raw: string | Uint8Array,
  retryAfter: string | null = null,
): SymbolServiceError {
  const { error } = readSymbolShape(
    "ErrorResponse",
    parseSymbolJson(
      raw,
      MAX_SYMBOL_RESPONSE_BYTES,
      false,
      "response_too_large",
    ),
  );
  if (error.code === "unsupplied_quota") parseFraction(error.key, "/error/key");
  const seconds =
    retryAfter && /^[0-9]+$/u.test(retryAfter) ? Number(retryAfter) : NaN;
  return new SymbolServiceError(
    status,
    error,
    Number.isSafeInteger(seconds) ? seconds : null,
  );
}

export function createSymbolClient(transport: SymbolTransport) {
  // Only plans validated by this client can authorize its generation.
  const submissions = new WeakSet<SubmittedSymbolPlan>();

  async function request(
    path: SymbolServicePath,
    serialized: string,
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    signal.throwIfAborted();
    let response: Response;
    try {
      response = await transport(path, serialized, signal);
    } catch (error) {
      signal.throwIfAborted();
      throw new SymbolContractError(
        "network_error",
        null,
        error instanceof Error
          ? error.message
          : "Could not reach the symbol service.",
      );
    }
    signal.throwIfAborted();
    const body = await readSymbolResponseBody(
      response,
      signal,
      path === "/api/v2/export" && response.status === 200
        ? MAX_SYMBOL_BUNDLE_BYTES
        : MAX_SYMBOL_RESPONSE_BYTES,
    );
    signal.throwIfAborted();
    if (response.status !== 200)
      throw decodeSymbolServiceError(
        response.status,
        body,
        response.headers.get("Retry-After"),
      );
    return body;
  }

  return {
    ...symbolFiles(request),
    async forecast(
      input: SymbolForecastRequest,
      signal: AbortSignal,
    ): Promise<SubmittedSymbolForecast> {
      signal.throwIfAborted();
      const serialized = JSON.stringify(input);
      const spec = frozenJson(parseSymbolForecastRequest(serialized));
      const body = await request("/api/v2/forecast", serialized, signal);
      return frozenJson({ spec, forecast: decodeSymbolForecast(body, spec) });
    },
    async plan(
      input: SymbolRunSpec,
      signal: AbortSignal,
    ): Promise<SubmittedSymbolPlan> {
      signal.throwIfAborted();
      const serialized = JSON.stringify(input);
      const spec = frozenJson(parseSymbolRunSpec(serialized));
      const body = await request("/api/v2/plan", serialized, signal);
      const submitted = frozenJson({
        spec,
        plan: decodeSymbolPlan(body, spec),
      });
      submissions.add(submitted);
      return submitted;
    },
    async generate(
      displayed: SubmittedSymbolPlan,
      signal: AbortSignal,
    ): Promise<SubmittedSymbolRun> {
      signal.throwIfAborted();
      requireContract(
        submissions.has(displayed),
        "/plan",
        "Request and display a validated plan before generating.",
        "invalid_plan",
      );
      const body = await request(
        "/api/v2/runs",
        JSON.stringify(displayed.spec),
        signal,
      );
      const decoded = decodeSymbolRun(body, displayed.spec, displayed.plan);
      return Object.freeze({
        ...decoded,
        run: frozenJson(decoded.run),
        spec: displayed.spec,
      });
    },
    async search(input: SymbolRunSpec, plan: SymbolPlan, signal: AbortSignal) {
      signal.throwIfAborted();
      const serialized = JSON.stringify({
        ...input,
        quotas: {
          mode: "explicit",
          counts: input.fitBasis?.quotas ?? plan.quotas,
        },
      });
      const spec = parseSymbolRunSpec(serialized);
      requireContract(
        spec.budget >= spec.poolSize,
        "/budget",
        "Raise the budget to at least the pool size before searching.",
        "budget_below_pool",
      );
      const body = await request("/api/v2/search", serialized, signal);
      return frozenJson(decodeSymbolSearch(body, spec, plan));
    },
    async detail(
      submitted: SubmittedSymbolRun,
      seed: number,
      signal: AbortSignal,
    ) {
      signal.throwIfAborted();
      const serialized = JSON.stringify({ spec: submitted.spec, seed });
      readSymbolShape(
        "DetailRequest",
        parseSymbolJson(serialized, MAX_SYMBOL_REQUEST_BYTES),
        "invalid_run_spec",
      );
      const body = await request("/api/v2/detail", serialized, signal);
      return frozenJson(decodeSymbolDetail(body, submitted, seed));
    },
    async swap(
      submitted: SubmittedSymbolRun,
      swaps: readonly Swap[],
      signal: AbortSignal,
    ) {
      signal.throwIfAborted();
      const serialized = JSON.stringify({ spec: submitted.spec, swaps });
      const { swaps: history } = readSymbolShape(
        "SwapRequest",
        parseSymbolJson(serialized, MAX_SYMBOL_REQUEST_BYTES),
        "invalid_run_spec",
      );
      const body = await request("/api/v2/swaps", serialized, signal);
      return decodeSymbolSwap(body, submitted, history);
    },
  };
}

export type SymbolClient = ReturnType<typeof createSymbolClient>;
