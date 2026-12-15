import { Ajv2020 } from "ajv/dist/2020.js";
import v1 from "../../../../../docs/solar-ridge/service/schema.json" with { type: "json" };
import v2 from "../../../../../docs/symbol-model/v2/schema.json" with { type: "json" };
import v3 from "../../../../../docs/reel-strips/v3/schema.json" with { type: "json" };
import { reportUnauthenticated } from "../../auth/client";
import { readSymbolResponseBody } from "../../symbols/client";
import { requireContract, SymbolContractError } from "../../symbols/errors";
import type { SymbolDetail } from "../../symbols/edits";
import { parseSymbolJson, frozenJson } from "../../symbols/wire";
import type { SymbolChecks } from "../../symbols/types";
import {
  createReelClient,
  encodeReelJson,
  readReelPlan,
  readReelProblem,
  readReelRunSpec,
  REEL_BUNDLE_BYTES,
  REEL_REQUEST_BYTES,
  REEL_RESPONSE_BYTES,
} from "../draft/wire";
import type { ReelPlan, ReelRunSpec, ReelSwap } from "../draft/wire";
import { reelStop } from "../draft/identity";
import {
  returnKey,
  scoreReels,
  stakeCount,
  totalAward,
  visibleReels,
} from "../draft/score-reels";
import {
  editedPool,
  expectValue,
  seedKey,
  unpackSeeds,
  verifyRun,
} from "./run";
import type { ReelRun, SubmittedReelRun } from "./run";
import type { SwapResult } from "../../targets/service";
import { checkComparison, comparisonSide } from "./comparison";
import type { ComparisonResult, HistoryRun } from "./comparison";

interface ReelDetail extends SymbolDetail {
  readonly stops: readonly number[];
}

export interface ReelBundle {
  readonly gameId: string;
  readonly title: string;
  readonly spec: ReelRunSpec;
  readonly swaps: readonly ReelSwap[];
  readonly bundleVersion: 3;
  readonly kind: "pool" | "diagnostic";
  readonly plan: ReelPlan;
  readonly checks: SymbolChecks;
  readonly fingerprint: string;
  readonly shuffledSeeds: string;
}

interface ReplayResult {
  readonly gameId: string;
  readonly title: string;
  readonly spec: ReelRunSpec;
  readonly swaps: readonly ReelSwap[];
  readonly fingerprint: string;
  readonly run: ReelRun;
}

export interface VerifiedReelReplay {
  readonly bundle: ReelBundle;
  readonly submitted: SubmittedReelRun;
  readonly swaps: readonly ReelSwap[];
  readonly edit: SwapResult;
}

interface Definitions {
  Run: ReelRun;
  Detail: ReelDetail;
  Bundle: ReelBundle;
  ReplayResult: ReplayResult;
  SwapResult: { shuffledSeeds: string; fingerprint: string };
  Compare: ComparisonResult;
  CompareRequest: unknown;
  DetailRequest: unknown;
  SwapRequest: unknown;
  ExportRequest: unknown;
}

const schemas = new Ajv2020({
  strict: true,
  strictRequired: false,
  strictTypes: false,
  ownProperties: true,
})
  .addSchema(v1)
  .addSchema(v2)
  .addSchema(v3);

function readShape<K extends keyof Definitions>(kind: K, value: unknown) {
  const validate = schemas.getSchema<Definitions[K]>(
    v3.$id + "#/$defs/" + kind,
  );
  if (validate && !("$async" in validate) && validate(value)) return value;
  requireContract(
    false,
    "/" + kind,
    "The document does not match the reel service schema.",
  );
}

type Operation =
  | "forecast"
  | "plan"
  | "runs"
  | "detail"
  | "swaps"
  | "export"
  | "replay"
  | "compare"
  | "search";
export type ReelWorkspaceTransport = (
  operation: Operation,
  body: string,
  signal: AbortSignal,
) => Promise<Response>;

export const postReelWorkspace: ReelWorkspaceTransport = async (
  operation,
  body,
  signal,
) => {
  const response = await fetch("/api/v3/" + operation, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body,
    signal,
  });
  if (response.status === 401 && !signal.aborted) reportUnauthenticated();
  return response;
};

function checkBundle(
  bundle: ReelBundle,
  submitted: SubmittedReelRun,
  swaps: readonly ReelSwap[],
  edit: SwapResult,
) {
  const { run } = submitted;
  expectValue(bundle.spec, submitted.spec, "/spec");
  expectValue(bundle.swaps, swaps, "/swaps");
  expectValue(bundle.plan, run.plan, "/plan");
  expectValue(bundle.checks, run.checks, "/checks");
  expectValue(
    bundle.kind,
    Object.values(run.checks).every(Boolean) ? "pool" : "diagnostic",
    "/kind",
  );
  expectValue(bundle.fingerprint, edit.fingerprint, "/fingerprint");
  expectValue(
    Array.from(unpackSeeds(bundle.shuffledSeeds, edit.shuffledSeeds.length)),
    edit.shuffledSeeds,
    "/shuffledSeeds",
  );
}

export function readReelBundle(raw: string | Uint8Array) {
  const bundle = readShape("Bundle", parseSymbolJson(raw, REEL_BUNDLE_BYTES));
  readReelRunSpec(bundle.spec);
  readReelPlan(bundle.plan, bundle.spec);
  const length = packedCount(bundle.shuffledSeeds);
  requireContract(
    length <= Math.min(bundle.spec.budget, bundle.spec.poolSize),
    "/shuffledSeeds",
    "The pool cannot exceed the budget or pool size.",
  );
  unpackSeeds(bundle.shuffledSeeds, length);
  return bundle;
}

function packedCount(encoded: string) {
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  const bytes = (encoded.length * 3) / 4 - padding;
  requireContract(
    Number.isInteger(bytes / 4) && bytes <= 2_000_000,
    "/shuffledSeeds",
    "Expected at most 500,000 packed seed IDs.",
  );
  return bytes / 4;
}

async function checkDetail(
  detail: ReelDetail,
  source: SubmittedReelRun,
  seed: number,
) {
  const { model } = source.spec;
  expectValue(detail.seed, seed, "/seed");
  const stops = await Promise.all(
    model.strips.map((strip, lane) =>
      reelStop(0, BigInt(seed), lane, strip.length),
    ),
  );
  expectValue(detail.stops, stops, "/stops");
  const grid = visibleReels(model, stops);
  const rows = Array.from({ length: model.rows }, (_, row) =>
    grid.map((column) => model.symbols[column[row]!]!.id),
  );
  expectValue(detail.cells, rows.flat(), "/cells");
  const awards = scoreReels(model, grid);
  expectValue(
    detail.awards,
    awards.map(({ symbol, count, threshold, award, path, edge }) => {
      const symbolId = model.symbols[symbol]!.id;
      const rule = model.rules;
      const common = { symbolId, count, tierCount: threshold, award };
      if (rule.mode === "lines" && path !== undefined && edge) {
        const cells = Array.from({ length: count }, (_, index) => {
          const column = edge === "left" ? index : model.columns - 1 - index;
          return [rule.paths[path]![column], column];
        });
        return { ...common, path, edge, cells };
      }
      return {
        ...common,
        cells: rows.flatMap((row, r) =>
          row.flatMap((id, c) => (id === symbolId ? [[r, c]] : [])),
        ),
      };
    }),
    "/awards",
  );
  const stakes = stakeCount(model);
  expectValue(detail.stakes, stakes, "/stakes");
  expectValue(detail.key, returnKey(totalAward(awards), stakes), "/key");
  expectValue(detail.key, seedKey(source, seed), "/key");
}

export function createReelWorkspaceClient(transport: ReelWorkspaceTransport) {
  async function exchange(
    operation: Operation,
    body: string,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const response = await transport(operation, body, signal);
    const limit =
      operation === "export" && response.ok
        ? REEL_BUNDLE_BYTES
        : REEL_RESPONSE_BYTES;
    const raw = await readSymbolResponseBody(response, signal, limit);
    signal.throwIfAborted();
    if (response.status === 200) return raw;
    const { code, path, message } = readReelProblem(
      parseSymbolJson(raw, limit),
    );
    throw new SymbolContractError(code, path, message);
  }

  function request(operation: Operation, value: unknown, signal: AbortSignal) {
    return exchange(
      operation,
      encodeReelJson(value, REEL_REQUEST_BYTES),
      signal,
    );
  }

  function binding({ spec, runFingerprint }: SubmittedReelRun) {
    return { spec, runFingerprint };
  }

  return {
    draft: createReelClient(transport),
    async generate(value: ReelRunSpec, signal: AbortSignal, plan?: ReelPlan) {
      const spec = frozenJson(readReelRunSpec(structuredClone(value)));
      const raw = await request("runs", spec, signal);
      return verifyRun(
        readShape(
          "Run",
          parseSymbolJson(
            raw,
            REEL_RESPONSE_BYTES,
            false,
            "response_too_large",
          ),
        ),
        spec,
        signal,
        plan,
      );
    },
    async detail(source: SubmittedReelRun, seed: number, signal: AbortSignal) {
      requireContract(
        Number.isInteger(seed) && seedKey(source, seed) !== undefined,
        "/seed",
        "Choose a seed from the original trace.",
      );
      const input = { ...binding(source), seed };
      readShape("DetailRequest", input);
      const raw = await request("detail", input, signal);
      const detail = readShape(
        "Detail",
        parseSymbolJson(raw, REEL_RESPONSE_BYTES, false, "response_too_large"),
      );
      await checkDetail(detail, source, seed);
      signal.throwIfAborted();
      return frozenJson(detail);
    },
    async swap(
      source: SubmittedReelRun,
      swaps: readonly ReelSwap[],
      signal: AbortSignal,
    ) {
      signal.throwIfAborted();
      const input = { ...binding(source), swaps };
      readShape("SwapRequest", input);
      const next = await editedPool(source, swaps);
      const raw = await request("swaps", input, signal);
      const response = readShape(
        "SwapResult",
        parseSymbolJson(raw, REEL_RESPONSE_BYTES, false, "response_too_large"),
      );
      expectValue(response.fingerprint, next.fingerprint, "/fingerprint");
      expectValue(
        Array.from(
          unpackSeeds(response.shuffledSeeds, next.shuffledSeeds.length),
        ),
        next.shuffledSeeds,
        "/shuffledSeeds",
      );
      return next;
    },
    async export(
      entry: Extract<HistoryRun, { apiVersion: 3 }>,
      signal: AbortSignal,
    ) {
      const { gameId, gameTitle: title, submitted, edit, swaps = [] } = entry;
      const current = edit ?? (await editedPool(submitted, swaps));
      const input = {
        gameId,
        title,
        ...binding(submitted),
        swaps,
      };
      readShape("ExportRequest", input);
      const raw = await request("export", input, signal);
      const bundle = readReelBundle(raw);
      expectValue(bundle.gameId, gameId, "/gameId");
      expectValue(bundle.title, title, "/title");
      checkBundle(bundle, submitted, swaps, current);
      return raw;
    },
    async replay(
      raw: string | Uint8Array,
      gameId: string | undefined,
      signal: AbortSignal,
    ): Promise<VerifiedReelReplay> {
      signal.throwIfAborted();
      const bundle = readReelBundle(raw);
      requireContract(
        gameId === undefined || bundle.gameId === gameId,
        "/gameId",
        "Choose a bundle for the open game.",
      );
      const body =
        typeof raw === "string"
          ? raw
          : new TextDecoder("utf-8", { fatal: true }).decode(raw);
      const response = await exchange("replay", body, signal);
      const replay = readShape(
        "ReplayResult",
        parseSymbolJson(
          response,
          REEL_RESPONSE_BYTES,
          false,
          "response_too_large",
        ),
      );
      expectValue(replay.gameId, bundle.gameId, "/gameId");
      expectValue(replay.title, bundle.title, "/title");
      expectValue(replay.spec, bundle.spec, "/spec");
      expectValue(replay.swaps, bundle.swaps, "/swaps");
      const submitted = await verifyRun(
        replay.run,
        bundle.spec,
        signal,
        bundle.plan,
      );
      const edit = await editedPool(submitted, replay.swaps);
      expectValue(replay.fingerprint, edit.fingerprint, "/fingerprint");
      checkBundle(bundle, submitted, replay.swaps, edit);
      signal.throwIfAborted();
      return {
        bundle: frozenJson(bundle),
        submitted,
        swaps: bundle.swaps,
        edit,
      };
    },
    async compare(
      active: HistoryRun,
      baseline: HistoryRun,
      signal: AbortSignal,
    ) {
      requireContract(
        active.gameId === baseline.gameId,
        "/gameId",
        "Choose two runs from the same game.",
        "different_games",
      );
      const input = {
        active: comparisonSide(active),
        baseline: comparisonSide(baseline),
      };
      readShape("CompareRequest", input);
      const raw = await request("compare", input, signal);
      const result = readShape(
        "Compare",
        parseSymbolJson(raw, REEL_RESPONSE_BYTES, false, "response_too_large"),
      );
      return frozenJson(checkComparison(result, active, baseline));
    },
  };
}

export type ReelWorkspaceClient = ReturnType<typeof createReelWorkspaceClient>;
