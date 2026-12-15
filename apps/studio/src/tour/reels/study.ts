import { readReelForecast } from "../../reels/draft/wire";
import { createArrangementClient } from "../../reels/search/client";
import type { HistoryRun } from "../../reels/workspace/comparison";
import { createReelWorkspaceClient } from "../../reels/workspace/service";
import { sameSymbolValue } from "../../symbols/results";
import { gameId, originalForecastInput, sourceSpec } from "./study-inputs";
import recorded from "./study-results.json";

type ReelEntry = Extract<HistoryRun, { apiVersion: 3 }>;

export const originalForecast = readReelForecast(
  recorded.before,
  originalForecastInput,
);
export const reorderedForecast = readReelForecast(
  recorded.source.plan.forecast,
  sourceSpec,
);

// Use the shipped clients and validators with the responses verified by the
// tour service regression. The sample works without a personal reel workspace.
export const studyClient = createReelWorkspaceClient(
  (operation, body, signal) => {
    signal.throwIfAborted();
    switch (operation) {
      case "runs": {
        const spec: unknown = JSON.parse(body);
        if (sameSymbolValue(spec, sourceSpec))
          return Promise.resolve(Response.json(recorded.source));
        if (sameSymbolValue(spec, recorded.search.selected.spec))
          return Promise.resolve(Response.json(recorded.variant));
        throw new Error("This reel run is unavailable in the sample.");
      }
      case "detail":
        return Promise.resolve(Response.json(recorded.detail));
      case "compare":
        return Promise.resolve(Response.json(recorded.comparison));
      default:
        throw new Error("This reel operation is unavailable in the sample.");
    }
  },
);

const search = createArrangementClient((_body, signal) => {
  signal.throwIfAborted();
  return Promise.resolve(Response.json(recorded.search));
});

export async function generateSource(signal: AbortSignal): Promise<ReelEntry> {
  const submitted = await studyClient.generate(sourceSpec, signal);
  return {
    apiVersion: 3,
    id: "source",
    gameId,
    gameTitle: "Midnight Valley",
    label: "Source run",
    submitted,
  };
}

export function searchSource(signal: AbortSignal) {
  return search({ spec: sourceSpec, swaps: [] }, signal);
}

export async function generateVariant(
  source: ReelEntry,
  spec: ReelEntry["submitted"]["spec"],
  signal: AbortSignal,
): Promise<ReelEntry> {
  const submitted = await studyClient.generate(spec, signal);
  return {
    ...source,
    id: "variant",
    label: "Optimized variant",
    sourceRunId: source.id,
    submitted,
  };
}
