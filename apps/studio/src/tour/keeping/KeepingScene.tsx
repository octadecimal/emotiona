import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Ref } from "react";
import { waitForTarget } from "../scene";
import type { SceneCard, TourAttempt, TourScene } from "../scene";
import { ReplayExamples } from "./ReplayExamples";
import { OpenGameExample, ShareGameExample } from "./SavedExamples";
import "./keeping.css";

export const keepingCards = [
  {
    id: "export-replay",
    view: "Replay files",
    title: "Export and reopen a run",
    text: "A pool meets the plan. A diagnostic shows the shortfall. Open replay and choose Verify pool.",
    next: "Next",
    targets: ["[data-keeping-target='export-replay']"],
    exercise: true,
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
        text: "Studio autosaves the working settings in your personal game. Open game and choose the owner’s private example.",
        next: "Restore draft",
        exercise: true,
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
        exercise: true,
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
] as const satisfies readonly SceneCard[];

export type KeepingCardId = (typeof keepingCards)[number]["id"];

export interface KeepingControls {
  readonly host: HTMLDivElement;
  readonly attempt: TourAttempt;
}

export function KeepingControlsHost({
  attempt,
  setControls,
}: {
  attempt: TourAttempt;
  setControls: (controls: KeepingControls | null) => void;
}) {
  const attach = useCallback(
    (host: HTMLDivElement | null) =>
      setControls(host ? { host, attempt } : null),
    [attempt, setControls],
  );
  return <div ref={attach} />;
}

interface Entry {
  readonly id: KeepingCardId;
  readonly key: number;
  readonly targetIndex: number;
  readonly lifetime: AbortSignal;
  readonly reviewed: boolean;
}

export function KeepingScene({
  ref,
  controls,
  replayControlsHost,
}: {
  ref: Ref<TourScene<KeepingCardId>>;
  controls?: KeepingControls | null;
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
      async prepare(id, targetIndex, signal, _retrying, outcome) {
        signal.throwIfAborted();
        const card = keepingCards.find((item) => item.id === id);
        const target = card?.targets[targetIndex];
        if (!target) throw new Error("This sample view is unavailable.");
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        const lifetime = AbortSignal.any([controller.signal, signal]);
        const key = ++sequence.current;
        setEntry({
          id,
          key,
          targetIndex,
          lifetime,
          reviewed: outcome !== undefined,
        });
        await waitForTarget(
          () =>
            root.current
              ?.querySelector(`[data-keeping-entry='${key}']`)
              ?.querySelector<HTMLElement>(target) ?? null,
          lifetime,
        );
      },
      skip(id, _index, signal) {
        signal.throwIfAborted();
        if (id === "export-replay")
          return Promise.resolve("Pool verification was skipped.");
        if (id === "open-game")
          return Promise.resolve(
            "The example shows the owner’s restored private draft.",
          );
        return Promise.resolve(
          "Game Settings shows the example game’s public audience.",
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
                controlsHost={
                  controls === undefined
                    ? replayControlsHost
                    : (controls?.host ?? null)
                }
                attempt={controls?.attempt}
              />
            )}
            {entry.id === "open-game" && (
              <OpenGameExample
                showRestored={entry.targetIndex === 1 || entry.reviewed}
                controls={
                  controls === undefined || entry.targetIndex === 0
                    ? controls
                    : null
                }
              />
            )}
            {entry.id === "share-result" && (
              <ShareGameExample
                showSettings={entry.targetIndex === 1 || entry.reviewed}
                showCopy={entry.targetIndex === 2}
                controls={
                  controls === undefined || entry.targetIndex === 0
                    ? controls
                    : null
                }
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
