import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode, Ref } from "react";
import { ReplayExamples } from "./ReplayExamples";
import { OpenGameExample, ShareGameExample } from "./SavedExamples";
import "./keeping.css";

interface SceneCard<Id extends string> {
  readonly id: Id;
  readonly view: string;
  readonly title: string;
  readonly text: string;
  readonly next: string;
  readonly targets: readonly string[];
  readonly details?: readonly {
    readonly view: string;
    readonly title: string;
    readonly text: string;
    readonly next: string;
  }[];
}

// The tour controller owns position and guides focus. This scene only prepares
// its root-scoped targets and cleans up its temporary examples.
export interface TourScene<Id extends string> {
  readonly root: () => HTMLElement | null;
  readonly prepare: (
    id: Id,
    targetIndex: number,
    signal: AbortSignal,
    retrying: boolean,
  ) => Promise<void>;
  readonly exit: () => void;
}

export const keepingCards = [
  {
    id: "export-replay",
    view: "Replay files",
    title: "Export and reopen a run",
    text: "A pool meets the plan. A diagnostic shows what fell short. Open replay checks the run from its file.",
    next: "Next",
    targets: ["[data-keeping-target='export-replay']"],
  },
  {
    id: "open-game",
    view: "Personal games",
    title: "Pick up where you left off",
    text: "Studio autosaves your working settings in a personal game. Choose Open game to restore the private draft, then use the Run picker to revisit saved results.",
    next: "Restore draft",
    targets: [
      "[data-keeping-target='open-game']",
      "[data-keeping-target='restored-draft']",
    ],
    details: [
      {
        view: "Open game",
        title: "Pick up where you left off",
        text: "Studio autosaves your working settings in a personal game. Choose Open game when signed in to get back to your draft.",
        next: "Restore draft",
      },
      {
        view: "Targets",
        title: "Pick up where you left off",
        text: "The owner’s private draft restores its settings. Use the Run picker to revisit earlier results while keeping the draft.",
        next: "Next",
      },
    ],
  },
  {
    id: "share-result",
    view: "Sharing",
    title: "Share a result",
    text: "Set the audience in Game Settings. Signed-in readers can view and copy completed public runs while your drafts stay private.",
    next: "See audience",
    targets: [
      "[data-keeping-target='share-result']",
      "[data-keeping-target='sharing-audience']",
      "[data-keeping-target='reader-copy']",
    ],
    details: [
      {
        view: "Sharing",
        title: "Share a result",
        text: "Open Game Settings beside the game name to find its audience.",
        next: "See audience",
      },
      {
        view: "Game Settings",
        title: "Share a result",
        text: "For a public game, signed-in members can view completed runs. Your autosaved drafts stay private.",
        next: "See reader view",
      },
      {
        view: "Public game",
        title: "Share a result",
        text: "A signed-in reader can use Copy run to start an independent game. This example illustrates a private copy.",
        next: "Finish",
      },
    ],
  },
] as const satisfies readonly SceneCard<string>[];

export type KeepingCardId = (typeof keepingCards)[number]["id"];

export function useKeepingReplayControls() {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const extra = useCallback((id: string, targetIndex: number): ReactNode => {
    return id === "export-replay" && targetIndex === 0 ? (
      <div ref={setHost} />
    ) : null;
  }, []);
  return { host, extra };
}

interface Entry {
  readonly id: KeepingCardId;
  readonly key: number;
  readonly targetIndex: number;
  readonly lifetime: AbortSignal;
}

function waitForTarget(target: () => HTMLElement | null, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    let frame: number;
    const deadline = performance.now() + 5_000;

    function abort() {
      cancelAnimationFrame(frame);
      reject(
        new DOMException("Sample preparation was cancelled.", "AbortError"),
      );
    }

    function check(now: number) {
      const element = target();
      const rect = element?.getBoundingClientRect();
      if (
        element &&
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        getComputedStyle(element).visibility === "visible"
      ) {
        signal.removeEventListener("abort", abort);
        resolve();
      } else if (now >= deadline) {
        signal.removeEventListener("abort", abort);
        reject(new Error("This part of the sample took too long to load."));
      } else {
        frame = requestAnimationFrame(check);
      }
    }

    signal.addEventListener("abort", abort, { once: true });
    frame = requestAnimationFrame(check);
  });
}

export function KeepingScene({
  ref,
  replayControlsHost,
}: {
  ref: Ref<TourScene<KeepingCardId>>;
  replayControlsHost?: HTMLDivElement | null | undefined;
}) {
  const root = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const [entry, setEntry] = useState<Entry | null>(null);

  useLayoutEffect(() => () => pending.current?.abort(), []);
  useImperativeHandle(
    ref,
    () => ({
      root: () => root.current,
      async prepare(id, targetIndex, signal) {
        signal.throwIfAborted();
        const card = keepingCards.find((item) => item.id === id);
        const target = card?.targets[targetIndex];
        if (!target) throw new Error("This sample view is unavailable.");
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        const lifetime = AbortSignal.any([controller.signal, signal]);
        const key = ++sequence.current;
        setEntry({ id, key, targetIndex, lifetime });
        await waitForTarget(
          () =>
            root.current
              ?.querySelector(`[data-keeping-entry='${key}']`)
              ?.querySelector<HTMLElement>(target) ?? null,
          lifetime,
        );
      },
      exit() {
        pending.current?.abort();
        pending.current = null;
        setEntry(null);
      },
    }),
    [],
  );

  return (
    <div ref={root} className="keeping-scene">
      {entry && (
        <div key={entry.key} data-keeping-entry={entry.key}>
          <div className="keeping-example" data-keeping-target={entry.id}>
            {entry.id === "export-replay" && (
              <ReplayExamples
                lifetime={entry.lifetime}
                controlsHost={replayControlsHost}
              />
            )}
            {entry.id === "open-game" && (
              <OpenGameExample showRestored={entry.targetIndex === 1} />
            )}
            {entry.id === "share-result" && (
              <ShareGameExample
                showSettings={entry.targetIndex === 1}
                showCopy={entry.targetIndex === 2}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
