import {
  StrictMode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "../../styles.css";
import "../motion.css";
import { SymbolsScene } from "./SymbolsScene";
import { symbolCards } from "./cards";
import type { TourScene } from "../scene";
import type { SymbolCardId } from "./cards";

const stops = symbolCards.flatMap((card, cardIndex) =>
  card.targets.map((_target, targetIndex) => ({
    id: card.id,
    cardIndex,
    targetIndex,
    copy: ("details" in card ? card.details[targetIndex] : undefined) ?? card,
  })),
);

function Preview() {
  const scene = useRef<TourScene<SymbolCardId>>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const restart = useRef<HTMLButtonElement>(null);
  const [step, setStep] = useState<number | null>(0);
  const [readyStep, setReadyStep] = useState<number | null>(null);
  const [problem, setProblem] = useState("");
  const stop = step === null ? undefined : stops[step];
  const ready = step !== null && step === readyStep;

  useEffect(() => {
    if (!stop || step === null) return;
    const controller = new AbortController();
    void scene.current
      ?.prepare(stop.id, stop.targetIndex, controller.signal, false)
      .then(
        () => {
          if (!controller.signal.aborted) setReadyStep(step);
        },
        (failure: unknown) => {
          if (!controller.signal.aborted)
            setProblem(
              failure instanceof Error
                ? failure.message
                : "The lesson could not open.",
            );
        },
      );
    return () => controller.abort();
  }, [step, stop]);

  useLayoutEffect(() => {
    if (ready) heading.current?.focus();
    if (step === null) restart.current?.focus();
  }, [ready, step]);

  function move(next: number | null) {
    const nextStop = next === null ? undefined : stops[next];
    if (stop?.id !== nextStop?.id) scene.current?.exit();
    setReadyStep(null);
    setProblem("");
    setStep(next);
  }

  return (
    <main
      className="symbols-tour-preview"
      onKeyDown={(event) => {
        if (event.key === "Escape" && step !== null) {
          event.preventDefault();
          move(null);
        }
      }}
    >
      <div className="tour-card">
        {stop && step !== null ? (
          <>
            <header className="tour-card-header">
              <span>Midnight Valley · Symbols</span>
              <span>
                {stop.cardIndex + 1} of {symbolCards.length}
              </span>
            </header>
            <div className="tour-progress" aria-hidden="true">
              {symbolCards.map(({ id }, index) => (
                <span key={id} data-reached={index <= stop.cardIndex} />
              ))}
            </div>
            <h2 tabIndex={-1} ref={heading}>
              {stop.copy.title}
            </h2>
            <p>{stop.copy.text}</p>
            {problem && <p role="alert">{problem}</p>}
            <nav
              className="tour-card-actions"
              aria-label="Symbols tour controls"
            >
              <button
                className="button button-secondary"
                type="button"
                onClick={() => move(null)}
              >
                Exit
              </button>
              <button
                className="button button-secondary"
                type="button"
                disabled={!ready || step === 0}
                onClick={() => move(step - 1)}
              >
                Back
              </button>
              <button
                className="button button-primary"
                type="button"
                disabled={!ready}
                onClick={() => move(step + 1 < stops.length ? step + 1 : null)}
              >
                {step + 1 === stops.length ? "Finish" : stop.copy.next}
              </button>
            </nav>
          </>
        ) : (
          <>
            <h2>Midnight Valley Symbols</h2>
            <button
              className="button button-primary"
              ref={restart}
              type="button"
              onClick={() => move(0)}
            >
              Restart tour
            </button>
          </>
        )}
      </div>
      <SymbolsScene ref={scene} />
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Symbols tour preview root is missing.");
createRoot(root).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
