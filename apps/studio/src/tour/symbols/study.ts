import { playbackRun } from "../../games/run-catalog";
import { exampleSeed, fixedSpec, gameId, sourceSpec } from "./study-inputs";
import { decodeRun } from "../../targets/service";
import type { WorkspaceRun } from "../../workspace";
import { createSymbolClient } from "../../symbols/client";
import type { SubmittedSymbolRun } from "../../symbols/client";
import {
  decodeCrossModelResult,
  isSymbolComparisonRun,
} from "../../symbols/compare/cross-model-service";
import type {
  CrossModelRequest,
  SymbolComparisonRun,
} from "../../symbols/compare/cross-model-service";
import { createSymbolDraft } from "../../symbols/draft";
import { decodeSymbolDetail } from "../../symbols/edits";
import type { SymbolDetail } from "../../symbols/edits";
import {
  editorForecastFromService,
  editorPlanFromService,
} from "../../symbols/editor/projection";
import type { SymbolEditorExample } from "../../symbols/editor/projection";
import { parseSymbolRunSpec } from "../../symbols/model";
import { decodeSymbolRun } from "../../symbols/results";
import type { SymbolRunSpec } from "../../symbols/types";
import { readSymbolShape } from "../../symbols/wire";
import recorded from "./study-results.json";

export const studyDraft = createSymbolDraft(sourceSpec);
const variantSpec = parseSymbolRunSpec(JSON.stringify(recorded.variant));

function submission(spec: SymbolRunSpec, result: unknown): SubmittedSymbolRun {
  return { spec, ...decodeSymbolRun(JSON.stringify(result), spec) };
}

export const source = submission(sourceSpec, recorded.sourceRun);
export const variant = submission(variantSpec, recorded.variantRun);
const fixed = decodeRun(recorded.fixedRun, fixedSpec);
export const studyForecast = editorForecastFromService(
  source.run.plan.forecast,
);
export const studyPlan = editorPlanFromService({
  spec: source.spec,
  plan: source.run.plan,
});
export const variantPlan = editorPlanFromService({
  spec: variant.spec,
  plan: variant.run.plan,
});

const lines = decodeSymbolDetail(
  JSON.stringify(recorded.lines),
  source,
  exampleSeed,
);
const names = new Map(
  sourceSpec.model.symbols.map(({ id, name }) => [id, name]),
);

function example(detail: SymbolDetail, rule: string): SymbolEditorExample {
  return {
    cells: detail.cells,
    key: detail.key,
    wins: detail.awards.map(({ symbolId, count, award, cells }) => ({
      label: `${rule} · ${names.get(symbolId)} · ${count} matches`,
      award,
      cells: cells.map(
        ([row, column]) => row * sourceSpec.model.columns + column,
      ),
    })),
  };
}

export const examples = {
  lines: example(lines, "Line 1"),
  "any-pays": example(readSymbolShape("Detail", recorded.anyPays), "Any Pays"),
};

// The read-only preview can use the shipped inspectors and validators with the
// recorded responses. These adapters never send a request over the network.
export const studyClient = createSymbolClient((path, _body, signal) => {
  signal.throwIfAborted();
  if (path !== "/api/v2/detail") throw new Error("Unsupported tour operation.");
  return Promise.resolve(Response.json(recorded.lines));
});

export const sourceComparison: SymbolComparisonRun = {
  model: "Symbols",
  id: "source",
  gameId,
  submitted: source,
};

export const variantComparison: SymbolComparisonRun = {
  model: "Symbols",
  id: "variant",
  gameId,
  sourceRunId: "source",
  submitted: variant,
};

export const fixedComparison: WorkspaceRun = {
  id: "fixed",
  gameId,
  spec: fixedSpec,
  result: fixed,
  playback: playbackRun(fixedSpec, fixed),
};

export const studyComparison: CrossModelRequest = (active, baseline, signal) =>
  Promise.resolve().then(() => {
    signal.throwIfAborted();
    const result = isSymbolComparisonRun(baseline)
      ? recorded.symbolsComparison
      : recorded.fixedComparison;
    return decodeCrossModelResult(JSON.stringify(result), active, baseline);
  });

export const weightChange = {
  source: sourceSpec.model.symbols.find(({ id }) => id === "a")?.weight,
  variant: variantSpec.model.symbols.find(({ id }) => id === "a")?.weight,
};
