import { useRef } from "react";
import { FixedAction } from "../fixed-practice";
import type { SceneCard, TourAttempt } from "../scene";
import { symbolCards } from "./cards";
import type { SymbolCardId } from "./cards";
import {
  fixedComparison,
  source,
  studyPlan,
  variant,
  variantPlan,
  weightChange,
} from "./study";

const cards: readonly SceneCard<SymbolCardId>[] = symbolCards;

function exerciseChoice(id: SymbolCardId, index: number) {
  switch (id) {
    case "symbols-rules":
      return {
        label: "Scoring rule",
        current: index === 0 ? "Lines" : "Any Pays",
        next: index === 0 ? "Any Pays" : "Lines",
      };
    case "symbols-weight":
      return index === 0
        ? {
            label: "Cherry weight",
            current: String(weightChange.source),
            next: String(weightChange.variant),
          }
        : undefined;
    case "symbols-compare":
      return {
        label: "Comparison baseline",
        current: "Source Lines run",
        next: "Fixed Payouts",
      };
  }
}

export function completeSymbolsExercise(
  id: SymbolCardId,
  index: number,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  const card = cards.find((card) => card.id === id);
  if (!card?.details?.[index]?.exercise)
    throw new Error("Unknown Symbols exercise.");

  switch (id) {
    case "symbols-rules":
      return Promise.resolve(
        index === 0
          ? "Four lemons pay 20 credits, or 20× the 1 credit staked."
          : `Lines restored. Estimated draws: ${studyPlan.estimatedDraws}.`,
      );
    case "symbols-forecast":
      return Promise.resolve(
        index === 0
          ? `${source.run.retained.count} of ${source.spec.poolSize} seeds kept.`
          : "Three lemons won 20 credits on Line 1.",
      );
    case "symbols-weight":
      return Promise.resolve(
        index === 0
          ? `Cherry weight ${weightChange.variant}. Estimate: ${variantPlan.estimatedDraws} draws. Same quotas.`
          : `Source: ${source.run.retained.count} kept. Variant: ${variant.run.retained.count} kept.`,
      );
    case "symbols-compare":
      return Promise.resolve(
        `Fixed Payouts kept ${fixedComparison.result.retained.count} of ${fixedComparison.spec.poolSize}.`,
      );
    default:
      throw new Error("Unknown Symbols exercise.");
  }
}

export function SymbolsExercise({
  id,
  index,
  attempt,
}: {
  id: SymbolCardId;
  index: number;
  attempt: TourAttempt;
}) {
  const used = useRef(false);
  const card = cards.find((card) => card.id === id);
  const prompt = card?.details?.[index];
  if (!prompt?.exercise || attempt.outcome !== undefined) return null;
  const choice = exerciseChoice(id, index);
  if (choice) {
    return (
      <label className="tour-extra tour-run-choice tour-fixed-choice">
        {choice.label}
        <select
          data-tour-focus=""
          defaultValue={choice.current}
          onChange={(event) => {
            if (
              event.currentTarget.value !== choice.next ||
              attempt.signal.aborted ||
              used.current
            )
              return;
            used.current = true;
            void completeSymbolsExercise(id, index, attempt.signal).then(
              (message) => {
                if (!attempt.signal.aborted) attempt.complete(message);
              },
              (reason: unknown) => {
                if (!attempt.signal.aborted) attempt.fail(reason);
              },
            );
          }}
        >
          <option>{choice.current}</option>
          <option>{choice.next}</option>
        </select>
      </label>
    );
  }
  return (
    <FixedAction
      attempt={attempt}
      label={prompt.next}
      pendingLabel={prompt.next}
      run={(signal) => completeSymbolsExercise(id, index, signal)}
    />
  );
}
