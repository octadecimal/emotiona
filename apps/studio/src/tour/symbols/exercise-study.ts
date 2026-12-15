import { createSymbolDraft, prepareSymbolPlan } from "../../symbols/draft";
import type { SymbolDraft } from "../../symbols/draft";
import type { SubmittedSymbolRun } from "../../symbols/client";
import type { ComparisonRun } from "../../symbols/compare/cross-model-service";
import { sameSymbolValue } from "../../symbols/results";
import type { SymbolCardId } from "./cards";
import {
  fixedComparison,
  source,
  sourceComparison,
  studyClient,
  studyComparison,
  studyDraft,
  studyPlan,
  variant,
  variantComparison,
  variantPlan,
  weightChange,
} from "./study";
import { anyPaysSpec, exampleSeed } from "./study-inputs";

const anyPaysDraft = createSymbolDraft(anyPaysSpec);
const variantDraft = createSymbolDraft(variant.spec);

type Stage =
  | { kind: "configure" }
  | { kind: "rules"; draft: SymbolDraft }
  | { kind: "forecast"; draft: SymbolDraft }
  | { kind: "generated"; run: SubmittedSymbolRun }
  | { kind: "seed"; run: SubmittedSymbolRun; seed: number; draft: SymbolDraft }
  | { kind: "variant-forecast"; draft: SymbolDraft }
  | {
      kind: "compare";
      active: typeof variantComparison;
      baseline: ComparisonRun;
    };

export type { Stage };

const inputs = {
  "symbols-configure": [{ kind: "configure" }],
  "symbols-rules": [
    { kind: "rules", draft: studyDraft },
    { kind: "rules", draft: anyPaysDraft },
  ],
  "symbols-forecast": [
    { kind: "forecast", draft: studyDraft },
    { kind: "generated", run: source },
  ],
  "symbols-weight": [
    { kind: "seed", run: source, seed: exampleSeed, draft: studyDraft },
    { kind: "variant-forecast", draft: variantDraft },
  ],
  "symbols-compare": [
    { kind: "compare", active: variantComparison, baseline: sourceComparison },
    { kind: "compare", active: variantComparison, baseline: fixedComparison },
  ],
} as const satisfies Record<SymbolCardId, readonly Stage[]>;

export function studyInput(id: SymbolCardId, index: number): Stage {
  const input = inputs[id][index];
  if (!input) throw new Error("Unknown Symbols prompt.");
  return input;
}

export function cherryWeight(draft: SymbolDraft) {
  return draft.symbols.find(({ id }) => id === "a")?.weight;
}

export function studyChoice(stage: Stage) {
  switch (stage.kind) {
    case "rules":
      return {
        label: "Scoring rule",
        current: stage.draft.mode === "lines" ? "Lines" : "Any Pays",
        next: stage.draft.mode === "lines" ? "Any Pays" : "Lines",
      };
    case "seed":
      return {
        label: "Cherry weight",
        current: cherryWeight(stage.draft) ?? "",
        next: String(weightChange.variant),
      };
    case "compare":
      return {
        label: "Comparison baseline",
        current:
          stage.baseline.id === fixedComparison.id
            ? "Fixed Payouts"
            : "Source Lines run",
        next: "Fixed Payouts",
      };
  }
}

function generate(draft: SymbolDraft, recorded: SubmittedSymbolRun) {
  requireMatchingPlan(draft, recorded.spec);
  return recorded;
}

function requireMatchingPlan(
  draft: SymbolDraft,
  spec: SubmittedSymbolRun["spec"],
) {
  const prepared = prepareSymbolPlan(draft);
  if (!prepared.valid || !sameSymbolValue(prepared.value, spec)) {
    throw new Error("The recorded run does not match the current study plan.");
  }
}

export async function applyStudyAction(
  stage: Stage,
  signal: AbortSignal,
  value = studyChoice(stage)?.next,
): Promise<{ stage: Stage; message: string }> {
  signal.throwIfAborted();
  if (value !== studyChoice(stage)?.next) {
    throw new Error("This choice is outside the recorded Symbols study.");
  }

  switch (stage.kind) {
    case "rules":
      if (stage.draft.mode === "lines") {
        requireMatchingPlan(stage.draft, source.spec);
        return {
          stage: { kind: "rules", draft: anyPaysDraft },
          message: "Four lemons pay 20 credits, or 20× the 1 credit staked.",
        };
      }
      requireMatchingPlan(stage.draft, anyPaysSpec);
      return {
        stage: { kind: "forecast", draft: studyDraft },
        message: `Lines restored. Estimated draws: ${studyPlan.estimatedDraws}.`,
      };
    case "forecast": {
      const run = generate(stage.draft, source);
      return {
        stage: { kind: "generated", run },
        message: `${run.run.retained.count} of ${run.spec.poolSize} seeds kept.`,
      };
    }
    case "generated":
      if (!stage.run.shuffledSeedIds.includes(exampleSeed))
        throw new Error("The tour seed must be retained in its source run.");
      await studyClient.detail(stage.run, exampleSeed, signal);
      return {
        stage: {
          kind: "seed",
          run: stage.run,
          seed: exampleSeed,
          draft: createSymbolDraft(stage.run.spec),
        },
        message: "Three lemons won 20 credits on Line 1.",
      };
    case "seed": {
      const draft = {
        ...variantDraft,
        symbols: stage.draft.symbols.map((symbol) =>
          symbol.id === "a" && value !== undefined
            ? { ...symbol, weight: value }
            : symbol,
        ),
      };
      requireMatchingPlan(draft, variant.spec);
      return {
        stage: { kind: "variant-forecast", draft },
        message: `Cherry weight ${cherryWeight(draft)}. Estimate: ${variantPlan.estimatedDraws} draws. Same quotas.`,
      };
    }
    case "variant-forecast": {
      const run = generate(stage.draft, variant);
      return {
        stage: {
          kind: "compare",
          active: { ...variantComparison, submitted: run },
          baseline: sourceComparison,
        },
        message: `Source: ${source.run.retained.count} kept. Variant: ${run.run.retained.count} kept.`,
      };
    }
    case "compare":
      await studyComparison(stage.active, fixedComparison, signal);
      return {
        stage: { ...stage, baseline: fixedComparison },
        message: `Fixed Payouts kept ${fixedComparison.result.retained.count} of ${fixedComparison.spec.poolSize}.`,
      };
    case "configure":
      throw new Error("Unknown Symbols exercise.");
  }
}
