import { useLayoutEffect, useState } from "react";
import type { GuidedBucketAction, GuidedSwap } from "../buckets/buckets";
import type { TourAttempt } from "./scene";
import "./fixed-reference.css";

export function ReferenceRunChoice({
  attempt,
  select,
}: {
  attempt: TourAttempt;
  select: (signal: AbortSignal) => Promise<string>;
}) {
  const [pending, setPending] = useState(false);
  async function open() {
    if (pending || attempt.signal.aborted) return;
    setPending(true);
    try {
      const evidence = await select(attempt.signal);
      if (!attempt.signal.aborted) attempt.complete(evidence);
    } catch (error) {
      if (!attempt.signal.aborted) attempt.fail(error);
    }
  }
  return (
    <label className="tour-extra tour-run-choice tour-fixed-choice">
      <span>Run</span>
      <select
        data-tour-focus=""
        value={pending ? "reference" : ""}
        disabled={pending}
        onChange={(event) => {
          if (event.currentTarget.value === "reference") void open();
        }}
      >
        <option value="" disabled>
          Choose a run
        </option>
        <option value="short" disabled>
          Short run · 110,000 draws
        </option>
        <option value="optimized" disabled>
          Better odds · 110,000 draws
        </option>
        <option value="reference">
          {pending ? "Preparing reference…" : "Reference · 500,000 draws"}
        </option>
      </select>
    </label>
  );
}

export function ReferenceControls({
  action,
  attempt,
  setBucketAction,
  setSwapAction,
}: {
  action: GuidedBucketAction["action"] | "swap";
  attempt: TourAttempt;
  setBucketAction: (action: GuidedBucketAction | undefined) => void;
  setSwapAction: (action: GuidedSwap | undefined) => void;
}) {
  const [host, ref] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!host) return;
    if (action === "swap") {
      setSwapAction({
        controls: host,
        signal: attempt.signal,
        complete: (message) => attempt.complete(message),
      });
      return () => setSwapAction(undefined);
    }
    setBucketAction({ action, controls: host, attempt });
    return () => setBucketAction(undefined);
  }, [action, attempt, host, setBucketAction, setSwapAction]);
  return <div className="tour-extra tour-reference-controls" ref={ref} />;
}
