import { useLayoutEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { GuidedPlaybackTask } from "../playback/Playback";
import type { GuidedWorkspace } from "../workspace";
import type { TourAttempt } from "./scene";
import "./fixed-practice.css";

const count = new Intl.NumberFormat("en-US");
const threeTimes = 3;

export function FixedAction({
  attempt,
  label,
  pendingLabel,
  run,
}: {
  attempt: TourAttempt;
  label: string;
  pendingLabel: string;
  run: (signal: AbortSignal) => Promise<string>;
}) {
  const working = useRef(false);
  const [pending, setPending] = useState(false);

  async function act() {
    if (working.current || attempt.signal.aborted) return;
    working.current = true;
    setPending(true);
    try {
      const evidence = await run(attempt.signal);
      if (!attempt.signal.aborted) attempt.complete(evidence);
    } catch (error) {
      if (!attempt.signal.aborted) attempt.fail(error);
    }
  }

  return (
    <button
      className="button button-primary tour-extra"
      type="button"
      data-tour-focus=""
      disabled={pending}
      onClick={() => void act()}
    >
      {pending ? pendingLabel : label}
    </button>
  );
}

export function FixedPlaybackExercise({
  action,
  attempt,
  recordDraw,
  setControls,
  setTask,
}: {
  action: GuidedPlaybackTask["action"];
  attempt: TourAttempt;
  recordDraw: (draw: number) => void;
  setControls: Dispatch<SetStateAction<HTMLDivElement | null>>;
  setTask: Dispatch<SetStateAction<GuidedPlaybackTask | undefined>>;
}) {
  const latest = useRef({ attempt, recordDraw });
  useLayoutEffect(() => {
    latest.current = { attempt, recordDraw };
  }, [attempt, recordDraw]);
  const signal = attempt.signal;
  useLayoutEffect(() => {
    setTask({
      action,
      signal,
      complete(message, draw) {
        const current = latest.current;
        if (signal.aborted || current.attempt.signal !== signal) return;
        current.recordDraw(draw);
        current.attempt.complete(message);
      },
    });
    return () => setTask(undefined);
  }, [action, signal, setTask]);
  return <div className="tour-extra" ref={setControls} />;
}

export function FixedDeficits({
  workspace,
  attempt,
}: {
  workspace: GuidedWorkspace;
  attempt: TourAttempt;
}) {
  const [feedback, setFeedback] = useState("");
  const [selected, setSelected] = useState("");
  const deficits = workspace.deficits();
  return (
    <div className="tour-extra">
      <label className="tour-run-choice tour-fixed-choice">
        <span>Bucket deficits</span>
        <select
          data-tour-focus=""
          value={selected}
          onChange={(event) => {
            if (attempt.signal.aborted) return;
            const value = event.currentTarget.value;
            const deficit = deficits.find(
              ({ bucket }) => String(bucket) === value,
            );
            if (!deficit) return;
            setSelected(value);
            if (deficit.bucket !== threeTimes) {
              setFeedback(`${deficit.label} has a deficit too. Choose 2–5×.`);
              return;
            }
            workspace.openDeficit(deficit.bucket);
            attempt.complete(
              `2–5× needs ${count.format(deficit.missing)} more 3× payouts.`,
            );
          }}
        >
          <option value="" disabled>
            Choose a payout range
          </option>
          {deficits.map(({ bucket, label, missing }) => (
            <option key={bucket} value={bucket}>
              {label} · {count.format(missing)} missing
            </option>
          ))}
        </select>
      </label>
      {feedback && <p role="status">{feedback}</p>}
    </div>
  );
}

export function FixedRunChoice({
  attempt,
  initial,
  show,
  focus = Boolean(attempt),
}: {
  attempt: TourAttempt | undefined;
  initial: "short" | "optimized";
  show: (run: "short" | "optimized") => void;
  focus?: boolean;
}) {
  const [run, setRun] = useState(initial);
  return (
    <label className="tour-extra tour-run-choice tour-fixed-choice">
      <span>Run</span>
      <select
        data-tour-focus={focus ? "" : undefined}
        value={run}
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (next !== "short" && next !== "optimized") return;
          if (attempt?.signal.aborted) return;
          setRun(next);
          show(next);
          if (next === "short")
            attempt?.complete(
              "Short run ended at draw 110,000 with 5,442 spots unfilled.",
            );
        }}
      >
        <option value="optimized">Better odds · 110,000 draws</option>
        <option value="short">Short run · 110,000 draws</option>
      </select>
    </label>
  );
}
