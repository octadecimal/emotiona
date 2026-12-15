import { bundleKind, validGameTitle } from "../targets/service";
import type { Swap, SwapResult } from "../targets/service";
import type { SubmittedSymbolRun } from "./client";
import { verifySymbolSwap } from "./edits";
import { requireContract } from "./errors";
import { parseSymbolRunSpec } from "./model";
import { decodeSymbolRun, sameSymbolValue } from "./results";
import type {
  SymbolChecks,
  SymbolPlan,
  SymbolRun,
  SymbolRunSpec,
} from "./types";
import {
  MAX_SYMBOL_BUNDLE_BYTES,
  MAX_SYMBOL_REQUEST_BYTES,
  MAX_SYMBOL_RESPONSE_BYTES,
  frozenJson,
  parseSymbolJson,
  readSymbolShape,
} from "./wire";

export interface SymbolExportRequest {
  readonly gameId: string;
  readonly title: string;
  readonly spec: SymbolRunSpec;
  readonly swaps: readonly Swap[];
}

export interface SymbolBundle extends SymbolExportRequest {
  readonly bundleVersion: 2;
  readonly kind: "pool" | "diagnostic";
  readonly checks: SymbolChecks;
  readonly plan: SymbolPlan;
  readonly fingerprint: string;
  readonly shuffledSeeds: string;
}

export interface SymbolReplayResult extends SymbolExportRequest {
  readonly fingerprint: string;
  readonly run: SymbolRun;
}

export interface SymbolExportSource {
  readonly gameId: string;
  readonly title: string;
  readonly submitted: SubmittedSymbolRun;
  readonly swaps: readonly Swap[];
  readonly edit: SwapResult | undefined;
}

export interface VerifiedSymbolReplay extends SymbolExportSource {
  readonly edit: SwapResult;
}

function match(actual: unknown, expected: unknown, path: string) {
  requireContract(
    sameSymbolValue(actual, expected),
    path,
    "The file evidence does not match the verified run.",
    "bundle_mismatch",
  );
}

function matchEvidence(bundle: SymbolBundle, source: SymbolExportSource) {
  const { gameId, title, submitted, swaps, edit } = source;
  const { spec, run } = submitted;
  requireContract(
    validGameTitle(title),
    "/title",
    "Use a nonblank title up to 512 UTF-16 code units.",
  );
  match(bundle.gameId, gameId, "/gameId");
  match(bundle.title, title, "/title");
  match(bundle.spec, spec, "/spec");
  match(bundle.swaps, swaps, "/swaps");
  match(bundle.plan, run.plan, "/plan");
  match(bundle.checks, run.checks, "/checks");
  match(bundle.kind, bundleKind(run.checks), "/kind");
  if (edit) match(bundle.fingerprint, edit.fingerprint, "/fingerprint");
}

export function symbolFiles(
  request: (
    path: "/api/v2/export" | "/api/v2/replay",
    raw: string,
    signal: AbortSignal,
  ) => Promise<Uint8Array>,
) {
  return {
    async exportBundle(source: SymbolExportSource, signal: AbortSignal) {
      const { gameId, title, submitted, swaps, edit } = source;
      const raw = JSON.stringify({
        gameId,
        title,
        spec: submitted.spec,
        swaps,
      });
      readSymbolShape(
        "ExportRequest",
        parseSymbolJson(raw, MAX_SYMBOL_REQUEST_BYTES),
        "invalid_run_spec",
      );
      const response = await request("/api/v2/export", raw, signal);
      const bundle = readSymbolShape(
        "Bundle",
        parseSymbolJson(
          response,
          MAX_SYMBOL_BUNDLE_BYTES,
          false,
          "response_too_large",
        ),
      );
      matchEvidence(bundle, source);
      if (edit) {
        const verified = verifySymbolSwap(bundle, submitted, swaps);
        match(verified.shuffledSeeds, edit.shuffledSeeds, "/shuffledSeeds");
      } else {
        match(
          bundle.shuffledSeeds,
          submitted.run.shuffledSeeds,
          "/shuffledSeeds",
        );
      }
      return bundle;
    },
    async replayJson(
      raw: string,
      signal: AbortSignal,
    ): Promise<VerifiedSymbolReplay> {
      const response = await request("/api/v2/replay", raw, signal);
      // Rust checks the original tokens and regenerates the complete run.
      // Also bind every returned field to the chosen file at this trust boundary.
      const bundle = readSymbolShape(
        "Bundle",
        parseSymbolJson(raw, MAX_SYMBOL_BUNDLE_BYTES),
        "bundle_mismatch",
      );
      const { gameId, title, spec, swaps, run, fingerprint } = readSymbolShape(
        "ReplayResult",
        parseSymbolJson(
          response,
          MAX_SYMBOL_RESPONSE_BYTES,
          false,
          "response_too_large",
        ),
      );
      const validated = parseSymbolRunSpec(JSON.stringify(spec));
      const decoded = decodeSymbolRun(
        JSON.stringify(run),
        validated,
        bundle.plan,
      );
      const submitted = Object.freeze({
        ...decoded,
        run: frozenJson(decoded.run),
        spec: frozenJson(validated),
      });
      const edit = verifySymbolSwap(
        { shuffledSeeds: bundle.shuffledSeeds, fingerprint },
        submitted,
        swaps,
      );
      const replayed = Object.freeze({
        gameId,
        title,
        submitted,
        swaps: frozenJson(swaps),
        edit,
      });
      matchEvidence(bundle, replayed);
      return replayed;
    },
  };
}
