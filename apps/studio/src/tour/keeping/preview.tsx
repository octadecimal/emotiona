import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "../../styles.css";
import "../motion.css";
import "./preview.css";
import { Brand } from "../../brand";
import { keepingTitle } from "./files";
import { KeepingScene, keepingCards } from "./KeepingScene";
import type { TourScene } from "../scene";
import type { KeepingCardId } from "./KeepingScene";

interface Position {
  card: number;
  target: number;
}

const first: Position = { card: 0, target: 0 };
const guided = new URLSearchParams(window.location.search).has("guided");

function Preview() {
  const [position, setPosition] = useState<Position | null>(first);
  const [prepared, setPrepared] = useState<Position>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const scene = useRef<TourScene<KeepingCardId>>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const reopen = useRef<HTMLButtonElement>(null);
  const card = position ? keepingCards[position.card] : undefined;
  const detail =
    card && position && "details" in card
      ? card.details[position.target]
      : card;
  const ready = prepared === position;

  useEffect(() => {
    const current = scene.current;
    if (!position || !card || !current) {
      reopen.current?.focus();
      return;
    }
    const abort = new AbortController();
    void current
      .prepare(card.id, position.target, abort.signal, attempt > 0)
      .then(
        () => {
          if (abort.signal.aborted) return;
          setPrepared(position);
          title.current?.focus();
        },
        (cause: unknown) => {
          if (abort.signal.aborted) return;
          setError(
            cause instanceof Error
              ? cause.message
              : "The sample could not open.",
          );
        },
      );

    function leave(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      current?.exit();
      setPosition(null);
    }

    window.addEventListener("keydown", leave);
    return () => {
      abort.abort();
      window.removeEventListener("keydown", leave);
    };
  }, [attempt, card, position]);

  function go(next: Position | null) {
    scene.current?.exit();
    setError(undefined);
    setAttempt(0);
    setPosition(next && { ...next });
  }

  function forward() {
    if (!position || !card) return;
    if (position.target + 1 < card.targets.length) {
      go({ card: position.card, target: position.target + 1 });
    } else {
      const cardIndex = position.card + 1;
      go(
        cardIndex < keepingCards.length ? { card: cardIndex, target: 0 } : null,
      );
    }
  }

  function back() {
    if (!position) return;
    if (position.target > 0) {
      go({ card: position.card, target: position.target - 1 });
    } else {
      const cardIndex = position.card - 1;
      const previous = keepingCards[cardIndex];
      if (previous)
        go({ card: cardIndex, target: previous.targets.length - 1 });
    }
  }

  return (
    <div className="keeping-preview">
      <header className="studio-header" inert={guided}>
        <div className="studio-container header-content keeping-header">
          <Brand />
          <h1>
            {keepingTitle} <small>Temporary sample</small>
          </h1>
        </div>
      </header>
      <main className="studio-container keeping-layout">
        {position && card && detail ? (
          <section className="tour-card keeping-card" aria-label="Guided tour">
            <div className="tour-card-header">
              <span>{detail.view}</span>
              <span>
                {keepingTitle} {position.card + 1} of {keepingCards.length}
              </span>
            </div>
            <div className="tour-progress" aria-hidden="true">
              {keepingCards.map((item, index) => (
                <span key={item.id} data-reached={index <= position.card} />
              ))}
            </div>
            <h2 ref={title} tabIndex={-1}>
              {detail.title}
            </h2>
            <p>{detail.text}</p>
            {guided && ready && card.id === "export-replay" && (
              <div ref={setHost} />
            )}
            <nav className="tour-card-actions" aria-label="Tour navigation">
              <button
                className="button button-quiet"
                type="button"
                onClick={() => go(null)}
              >
                Return
              </button>
              <button
                className="button button-secondary"
                type="button"
                disabled={position.card === 0 && position.target === 0}
                onClick={back}
              >
                Back
              </button>
              <button
                className="button button-primary"
                type="button"
                disabled={!ready}
                onClick={forward}
              >
                {detail.next}
              </button>
            </nav>
            {error && (
              <p role="alert">
                {error}{" "}
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={() => {
                    setError(undefined);
                    setAttempt(attempt + 1);
                  }}
                >
                  Retry
                </button>
              </p>
            )}
          </section>
        ) : (
          <section className="tour-card keeping-card">
            <h2>Sample cleared</h2>
            <p>The temporary workspace clears when you return.</p>
            <div className="tour-card-actions">
              <button
                className="button button-primary"
                type="button"
                ref={reopen}
                onClick={() => go(first)}
              >
                Restart example
              </button>
            </div>
          </section>
        )}
        <div inert={guided}>
          <KeepingScene
            ref={scene}
            replayControlsHost={guided ? host : undefined}
          />
        </div>
      </main>
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("The Keeping preview root is missing.");
createRoot(root).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
