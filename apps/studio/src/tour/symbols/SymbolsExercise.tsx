import { useRef } from "react";
import { FixedAction } from "../fixed-practice";
import type { SceneCard, TourAttempt } from "../scene";
import { symbolCards } from "./cards";
import type { SymbolCardId } from "./cards";
import type { SymbolsSceneHandle } from "./SymbolsScene";

const cards: readonly SceneCard<SymbolCardId>[] = symbolCards;

export function SymbolsExercise({
  id,
  index,
  attempt,
  scene,
}: {
  id: SymbolCardId;
  index: number;
  attempt: TourAttempt;
  scene: SymbolsSceneHandle;
}) {
  const used = useRef(false);
  const card = cards.find((card) => card.id === id);
  const prompt = card?.details?.[index];
  if (!prompt?.exercise || attempt.outcome !== undefined) return null;
  const choice = scene.choice();
  if (choice) {
    return (
      <label className="tour-extra tour-run-choice tour-fixed-choice">
        {choice.label}
        <select
          data-tour-focus=""
          defaultValue={choice.current}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (value !== choice.next || attempt.signal.aborted || used.current)
              return;
            used.current = true;
            void scene.exercise(id, index, attempt.signal, value).then(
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
      run={(signal) => scene.exercise(id, index, signal)}
    />
  );
}
