import type { HydratedRun, RunEntry } from "./client";
import type { WorkspaceRun } from "../workspace";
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
}

export function storedChoice(entry: RunEntry): RunChoice {
  return entry.availability === "available"
    ? {
        id: entry.runId,
        ordinal: entry.ordinal,
        budget: entry.summary.drawBudget,
        swapCount: entry.summary.swapCount,
        variant: entry.origin === "variant",
        ...(entry.origin === "variant" && entry.sourceRunId
          ? { sourceRunId: entry.sourceRunId }
          : {}),
      }
    : { id: entry.runId, ordinal: entry.ordinal, budget: null, swapCount: 0 };
}

export function loadedChoice(run: ComparisonRun, ordinal: number): RunChoice {
  const symbols = "model" in run;
  return {
    id: run.id,
    ordinal,
    budget: symbols ? run.submitted.spec.budget : run.spec.budget,
    swapCount: run.swaps?.length ?? 0,
    ...(run.sourceRunId ? { sourceRunId: run.sourceRunId } : {}),
    ...(symbols ? { symbol: true } : {}),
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
): WorkspaceRun | null {
  if (response?.availability !== "available") return null;
  const { spec, run, swaps, sourceRunId } = response;
  return {
    id: response.runId,
    gameId: response.gameId,
    ...(response.origin === "variant" && sourceRunId ? { sourceRunId } : {}),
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
