import { REEL_MODEL, SYMBOL_MODEL } from "./client";
import type { HydratedRun, RunEntry } from "./client";
import type {
  ReelWorkspaceRun,
  SymbolWorkspaceRun,
  WorkspaceRun,
} from "../workspace";
import { createSymbolDraft } from "../symbols";
import { symbolPlayback } from "../symbols/live-run";
import type { ComparisonRun } from "../symbols/compare/cross-model-service";
import { PAYOUTS, swappedOrder } from "../targets/service";
import { bucketLabels } from "../targets/payout-labels";
import type { Run, RunSpec } from "../targets/service";

export interface RunChoice {
  readonly id: string;
  readonly ordinal: number;
  readonly budget: number | null;
  readonly swapCount: number;
  readonly sourceRunId?: string;
  readonly variant?: boolean;
  readonly symbol?: true;
  readonly reel?: true;
}

export function storedChoice(entry: RunEntry): RunChoice {
  return entry.availability === "available"
    ? {
        id: entry.runId,
        ordinal: entry.ordinal,
        budget: entry.summary.drawBudget,
        swapCount: entry.summary.swapCount,
        variant: entry.origin === "variant",
        ...(entry.model === SYMBOL_MODEL ? { symbol: true } : {}),
        ...(entry.model === REEL_MODEL ? { reel: true } : {}),
        ...(entry.origin === "variant" && entry.sourceRunId
          ? { sourceRunId: entry.sourceRunId }
          : {}),
      }
    : { id: entry.runId, ordinal: entry.ordinal, budget: null, swapCount: 0 };
}

export function loadedChoice(
  run: ComparisonRun | ReelWorkspaceRun,
  ordinal: number,
): RunChoice {
  const model = "model" in run ? run.model : undefined;
  return {
    id: run.id,
    ordinal,
    budget: "model" in run ? run.submitted.spec.budget : run.spec.budget,
    swapCount: run.swaps?.length ?? 0,
    ...(run.sourceRunId ? { sourceRunId: run.sourceRunId } : {}),
    ...(model === "Symbols" ? { symbol: true } : {}),
    ...(model === "Reel strips" ? { reel: true } : {}),
  };
}

export function playbackRun(spec: RunSpec, run: Run) {
  return {
    bucketIndices: run.drawBuckets,
    quotas: run.plan.quotas,
    payouts: PAYOUTS,
    bucketLabels,
    startingSeed: spec.seed,
    targetRtp: spec.rtpPercent,
  };
}

export function hydrateWorkspaceRun(
  response: HydratedRun | null,
): WorkspaceRun | SymbolWorkspaceRun | ReelWorkspaceRun | null {
  if (response?.availability !== "available") return null;
  const source =
    response.origin === "variant" && response.sourceRunId
      ? { sourceRunId: response.sourceRunId }
      : {};
  if (response.model === REEL_MODEL) {
    return {
      id: response.runId,
      gameId: response.gameId,
      ...source,
      model: "Reel strips",
      submitted: response.submitted,
      swaps: response.swaps,
      edit: response.edit,
    };
  }
  if (response.model === SYMBOL_MODEL) {
    const { submitted, swaps, edit } = response;
    return {
      id: response.runId,
      gameId: response.gameId,
      ...source,
      model: "Symbols",
      durable: true,
      submitted,
      draft: createSymbolDraft(submitted.spec),
      playback: symbolPlayback(submitted),
      swaps,
      edit,
    };
  }
  const { spec, run, swaps } = response;
  return {
    id: response.runId,
    gameId: response.gameId,
    ...source,
    spec,
    result: run,
    swaps,
    edit: {
      shuffledSeeds: swappedOrder(spec, run, swaps),
      fingerprint: response.fingerprint,
    },
    playback: playbackRun(spec, run),
  };
}
