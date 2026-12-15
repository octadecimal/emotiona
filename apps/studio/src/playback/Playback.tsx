import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Ref } from "react";
import { createPortal } from "react-dom";
import { ExactReturns } from "../symbols/exact-returns";
import { createPlaybackHistory } from "./history";
import type {
  PlaybackEvent,
  PlaybackHistory,
  PlaybackRun,
  PlaybackSnapshot,
} from "./history";
import { count, PlaybackChart, rate } from "./PlaybackChart";
import { usePlayback } from "./usePlayback";
import "./playback.css";

export interface PlaybackShortage {
  readonly missing: number;
  readonly deficits: readonly {
    readonly bucket: number;
    readonly missing: number;
  }[];
}

export interface PlaybackProps {
  /** Supply an immutable run and key the component by run ID to start a fresh replay. */
  readonly run: PlaybackRun;
  readonly onRecover?: (shortage: PlaybackShortage) => void;
  readonly recoveryLabel?: string;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly onOpenBucket?: ((bucket: number) => void) | undefined;
  readonly onInspectSeed?: (bucket: number, seed: number) => void;
  readonly initialDraw?: number | undefined;
  readonly visible?: boolean;
  readonly edited?: boolean;
  readonly guidedMilestone?: PlaybackMilestone | undefined;
  readonly guidedControls?: HTMLElement | null | undefined;
  readonly guidedTask?: GuidedPlaybackTask | undefined;
}

export type PlaybackMilestone = number | "fill";

export type GuidedPlaybackTask = {
  readonly action: "pause" | "jump" | "advance";
  readonly complete: (message: string, draw: number) => void;
  readonly signal?: AbortSignal;
};

const gapFormat = new Intl.NumberFormat("en-US", {
  signDisplay: "exceptZero",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function bucketLabel(run: PlaybackRun, bucket: number) {
  return run.bucketLabels?.[bucket] ?? `${rate.format(run.payouts[bucket]!)}×`;
}

function payoutLabel(run: PlaybackRun, bucket: number) {
  return (
    run.exactPayouts?.labels[bucket] ?? `${rate.format(run.payouts[bucket]!)}×`
  );
}

function eventLabel(
  event: PlaybackEvent,
  run: PlaybackRun,
  history: PlaybackHistory,
) {
  switch (event.kind) {
    case "bucket-fill":
      return `${bucketLabel(run, event.bucket)} fills${event === history.firstFill ? " first" : ""}`;
    case "divergence":
      return "RTP traces diverge";
    case "pool-fill":
      return "Pool filled";
    case "budget":
      return history.lastFill ? "Budget complete" : "Budget exhausted";
  }
}

function explanation(
  run: PlaybackRun,
  history: PlaybackHistory,
  snapshot: PlaybackSnapshot,
  gap: number | null,
  shortage: PlaybackShortage | null,
) {
  if (shortage) {
    const message = `Budget exhausted · ${count.format(shortage.missing)} ${shortage.missing === 1 ? "seed" : "seeds"} missing.`;
    return history.budget < history.poolSize
      ? `${message} Each draw can supply at most one retained seed. Increase the budget or reduce the pool size.`
      : message;
  }
  if (history.lastFill && snapshot.draw >= history.lastFill.draw) {
    const afterFill =
      snapshot.draw === history.budget
        ? "The full budget has been evaluated."
        : "Remaining draws are discarded.";
    return `Pool filled at draw ${count.format(history.lastFill.draw)}. ${afterFill}`;
  }
  if (
    history.firstDivergence &&
    snapshot.draw >= history.firstDivergence.draw &&
    gap !== null
  ) {
    if (gap < 0)
      return "Discarding high payouts has pulled retained RTP below candidate RTP.";
    if (gap > 0)
      return "Discarding low payouts has lifted retained RTP above candidate RTP.";
    return "The curves meet again. Candidate RTP includes every draw, while retained RTP follows the kept seeds.";
  }
  const fill = history.firstFill;
  if (fill?.kind === "bucket-fill" && snapshot.draw >= fill.draw) {
    const label = bucketLabel(run, fill.bucket);
    return `${label} is the first quota to fill. Later draws in this bucket are discarded.`;
  }
  if (snapshot.draw === 0)
    return "At the start, the curves overlap as long as every draw is kept.";
  if (snapshot.discarded === 0)
    return "Every draw so far is kept, so the RTP curves overlap.";
  return gap === null
    ? "Retained RTP appears once the first seed is kept."
    : "The RTP curves overlap while the discarded payouts leave the running average unchanged.";
}

function ControlIcon({ kind }: { kind: "next" | "pause" | "play" | "replay" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {kind === "next" && (
        <path
          d="M3 2.8 10 8l-7 5.2z M12.5 2.8v10.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      )}
      {kind === "play" && <path d="M3.5 2v12l10-6z" fill="currentColor" />}
      {kind === "pause" && (
        <path d="M5.5 2.5v11m5-11v11" stroke="currentColor" strokeWidth="2.3" />
      )}
      {kind === "replay" && (
        <path
          d="M2.6 7A5.5 5.5 0 1 1 4 12m-1.4-9v4h4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

function DrawField({
  cursor,
  budget,
  seek,
  pause,
}: {
  cursor: number;
  budget: number;
  seek: (draw: number) => void;
  pause: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const formatted = count.format(cursor);
  const displayLength =
    draft === null ? formatted.length : count.format(budget).length;

  function commit() {
    if (draft !== null && /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(draft)) {
      const draw = Number(draft.replaceAll(",", ""));
      if (draw <= budget) seek(draw);
    }
    setDraft(null);
  }

  return (
    <input
      className="playback-draw-field"
      type="text"
      inputMode="numeric"
      aria-label="Go to draw"
      disabled={budget === 0}
      value={draft ?? formatted}
      style={{ width: `${Math.max(2, displayLength + 0.5)}ch` }}
      onFocus={(event) => {
        pause();
        setDraft(formatted);
        event.currentTarget.select();
      }}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          setDraft(null);
          event.currentTarget.select();
        }
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
}

export function Playback({
  run,
  onRecover,
  recoveryLabel = "Edit targets",
  headingRef,
  onOpenBucket,
  onInspectSeed,
  initialDraw,
  visible = true,
  edited = false,
  guidedMilestone,
  guidedControls,
  guidedTask,
}: PlaybackProps) {
  const heading = useId();
  const bucketHeading = useId();
  const history = useMemo(() => createPlaybackHistory(run), [run]);
  const {
    cursor,
    active,
    reduce,
    speed,
    seek,
    pause,
    setSpeed,
    togglePlayback,
  } = usePlayback(
    history,
    guidedTask ? (initialDraw ?? 0) : initialDraw,
    visible,
    guidedMilestone,
  );
  const startedInGuide = useRef(false);
  const taskSignal = guidedTask?.signal;
  useEffect(() => {
    if (!taskSignal) return;
    function stopGuidedPlayback() {
      startedInGuide.current = false;
      pause();
    }
    if (taskSignal.aborted) stopGuidedPlayback();
    else
      taskSignal.addEventListener("abort", stopGuidedPlayback, { once: true });
    return () => taskSignal.removeEventListener("abort", stopGuidedPlayback);
  }, [pause, taskSignal]);
  const { budget, events } = history;
  const snapshot = history.snapshot(cursor);
  const points = history.series(cursor);
  const seeds = history.latestSeeds(cursor);
  const currentSeed = seeds.at(-1);
  const next = events.find((event) => event.draw > cursor);
  const milestones = events.filter((event) => event.draw <= cursor);
  const ticks = Array.from(new Set(events.map((event) => event.draw)));
  const complete = cursor === budget;
  const progress = budget === 0 ? 100 : (cursor / budget) * 100;
  const gap =
    snapshot.retainedRtp !== null && snapshot.candidateRtp !== null
      ? snapshot.retainedRtp - snapshot.candidateRtp
      : null;
  const shortage =
    snapshot.outcome === "short"
      ? {
          missing: history.poolSize - snapshot.retained,
          deficits: run.quotas.flatMap((quota, bucket) => {
            const missing = quota - snapshot.buckets[bucket]!;
            return missing > 0 ? [{ bucket, missing }] : [];
          }),
        }
      : null;
  const filled = run.quotas.filter(
    (quota, index) => quota > 0 && snapshot.buckets[index] === quota,
  ).length;
  const quotaCount = run.quotas.filter((quota) => quota > 0).length;
  const exact = run.exactPayouts;
  const rows = exact
    ? exact.groups.map(({ label, buckets }) => ({
        label,
        bucket:
          buckets.find((index) => snapshot.buckets[index]! > 0) ??
          buckets.find((index) => run.quotas[index]! > 0) ??
          buckets[0]!,
        quota: buckets.reduce((sum, bucket) => sum + run.quotas[bucket]!, 0),
        retained: buckets.reduce(
          (sum, bucket) => sum + snapshot.buckets[bucket]!,
          0,
        ),
      }))
    : run.quotas.map((quota, bucket) => ({
        label: bucketLabel(run, bucket),
        bucket,
        quota,
        retained: snapshot.buckets[bucket]!,
      }));
  const zeroFill =
    guidedTask && guidedTask.action !== "pause"
      ? events.find(
          (event) => event.kind === "bucket-fill" && event.bucket === 0,
        )
      : undefined;
  const canAdvance =
    guidedTask?.action === "advance" &&
    !active &&
    cursor === zeroFill?.draw &&
    cursor < budget;

  function playFromGuide() {
    if (taskSignal?.aborted) return;
    if (guidedTask?.action !== "pause") {
      togglePlayback();
      return;
    }
    if (!active) {
      startedInGuide.current = true;
      togglePlayback();
    } else {
      const stopped = pause();
      if (startedInGuide.current && stopped < budget) {
        startedInGuide.current = false;
        guidedTask.complete(
          `Paused at draw ${count.format(stopped)}.`,
          stopped,
        );
      }
    }
  }

  function jumpToZeroFill() {
    if (!zeroFill || taskSignal?.aborted) return;
    const { draw, buckets } = history.snapshot(zeroFill.draw);
    seek(draw);
    if (guidedTask?.action === "jump") {
      guidedTask.complete(
        `Paused at draw ${count.format(draw)} with ${count.format(buckets[0]!)} zeros kept. The 0× quota is full.`,
        draw,
      );
    }
  }

  function advanceOneDraw() {
    if (!canAdvance || guidedTask?.action !== "advance" || taskSignal?.aborted)
      return;
    const nextDraw = cursor + 1;
    const seed = history.latestSeeds(nextDraw).at(-1);
    if (!seed) return;
    const { draw, retained, buckets } = history.snapshot(nextDraw);
    seek(draw);
    guidedTask.complete(
      `At draw ${count.format(draw)}, the ${payoutLabel(run, seed.bucket)} result was ${seed.kept ? "kept" : "discarded"}. There are ${count.format(buckets[0]!)} zeros kept and ${count.format(retained)} total retained.`,
      draw,
    );
  }

  const playButton = (guided: boolean) => (
    <button
      type="button"
      className="button button-primary playback-toggle"
      disabled={budget === 0}
      data-tour-playing={active}
      data-tour-focus={
        guided && guidedTask?.action === "pause" ? "" : undefined
      }
      onClick={guided ? playFromGuide : togglePlayback}
    >
      <ControlIcon kind={complete ? "replay" : active ? "pause" : "play"} />
      {complete ? "Replay" : active ? "Pause" : "Resume"}
    </button>
  );
  const drawScrubber = (guided: boolean) => (
    <input
      type="range"
      aria-label="Candidate draw"
      aria-valuetext={`Draw ${count.format(cursor)} of ${count.format(budget)}`}
      min={0}
      max={budget}
      step={1}
      value={cursor}
      disabled={budget === 0}
      onFocus={pause}
      onPointerDown={pause}
      onChange={(event) => seek(event.currentTarget.valueAsNumber)}
      onKeyDown={(event) => {
        if (guided && canAdvance && event.key === "ArrowRight") {
          event.preventDefault();
          advanceOneDraw();
        }
      }}
    />
  );

  return (
    <div className="playback">
      {guidedControls &&
        createPortal(
          <div
            className="tour-playback-controls"
            role="group"
            aria-label="Playback controls"
          >
            {playButton(true)}
            <div>
              <span>
                Draw {count.format(cursor)} of {count.format(budget)}
              </span>
              {drawScrubber(true)}
            </div>
            {guidedTask && guidedTask.action !== "pause" && (
              <div className="tour-playback-task-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={!zeroFill}
                  data-tour-focus={!canAdvance ? "" : undefined}
                  onClick={jumpToZeroFill}
                >
                  Jump to 0× fill
                </button>
                {guidedTask.action === "advance" && (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={!canAdvance}
                    data-tour-focus={canAdvance ? "" : undefined}
                    onClick={advanceOneDraw}
                  >
                    +1 draw
                  </button>
                )}
              </div>
            )}
          </div>,
          guidedControls,
        )}
      <section
        className="playback-panel playback-controls"
        aria-labelledby={heading}
      >
        <div className="playback-section-head">
          <div>
            <h2
              id={heading}
              ref={headingRef}
              tabIndex={headingRef ? -1 : undefined}
            >
              Selection playback
            </h2>
            <p>
              {edited
                ? "Pre-swap playback · Original selection in seed order"
                : "Completed run in seed order"}
            </p>
          </div>
          <div className="playback-actions">
            <button
              type="button"
              className="button button-quiet"
              disabled={!next}
              onClick={() => next && seek(next.draw)}
            >
              <ControlIcon kind="next" /> Next event
            </button>
            <select
              className="playback-speed"
              aria-label="Playback speed"
              value={speed}
              onChange={(event) => setSpeed(Number(event.currentTarget.value))}
            >
              {[0.5, 1, 2, 4].map((option) => (
                <option key={option} value={option}>
                  {option}×
                </option>
              ))}
            </select>
            {playButton(false)}
          </div>
        </div>
        <div className="playback-timeline">
          <div className="playback-track" aria-hidden="true">
            <span
              className="playback-track-fill"
              style={{ width: `${progress}%` }}
            />
            {budget > 0 &&
              ticks.map((draw) => (
                <span
                  key={draw}
                  className="playback-tick"
                  style={{ left: `${(draw / budget) * 100}%` }}
                />
              ))}
          </div>
          {drawScrubber(false)}
        </div>
        <div className="playback-progress">
          <p>
            <DrawField
              cursor={cursor}
              budget={budget}
              seek={seek}
              pause={pause}
            />
            {" / "}
            {count.format(budget)} candidates · {rate.format(progress)}%
          </p>
          <button
            type="button"
            className="playback-link"
            disabled={complete}
            onClick={() => seek(budget)}
          >
            Skip to end <span aria-hidden="true">→</span>
          </button>
        </div>
        <div className="playback-caption" data-tour="playback-milestone">
          <p
            role="status"
            className={shortage ? "playback-warning" : undefined}
          >
            {explanation(run, history, snapshot, gap, shortage)}
          </p>
          <p
            className={
              gap !== null && gap < 0
                ? "playback-gap playback-warning"
                : "playback-gap"
            }
          >
            Kept − raw{" "}
            {gap === null
              ? "—"
              : `${gapFormat.format(gap).replace("-", "−")} pp`}
          </p>
        </div>
        {shortage && (
          <div className="playback-shortage">
            <ul aria-label="Bucket deficits">
              {rows.map(
                ({ label, quota, retained }) =>
                  quota > retained && (
                    <li key={label}>
                      {label} needs {count.format(quota - retained)} more
                    </li>
                  ),
              )}
            </ul>
            {onRecover && (
              <button
                type="button"
                className="button button-primary"
                onClick={() => onRecover(shortage)}
              >
                {recoveryLabel}
              </button>
            )}
          </div>
        )}
      </section>

      <div className="playback-columns">
        <div className="playback-panel playback-trace">
          <dl className="playback-metrics">
            {(
              [
                ["Candidates", cursor, "playback-candidate"],
                ["Retained", snapshot.retained, "playback-kept"],
                ["Discarded", snapshot.discarded, "playback-discarded"],
              ] as const
            ).map(([label, value, color]) => (
              <div key={label}>
                <dt>
                  <i aria-hidden="true" className={`playback-mark ${color}`} />
                  {label}
                </dt>
                <dd>{count.format(value)}</dd>
              </div>
            ))}
          </dl>
          <PlaybackChart
            budget={budget}
            target={run.targetRtp}
            cursor={snapshot}
            points={points}
          />
          <div className="playback-seeds" data-tour="replayed-seed">
            <div className="playback-section-head">
              <h3>Latest 48 seeds</h3>
              <p>Mint kept · Amber discarded</p>
            </div>
            <div className="playback-seed-strip" aria-hidden="true">
              {seeds.map((seed) => (
                <span
                  key={seed.draw}
                  className={seed.kept ? "playback-kept" : "playback-discarded"}
                />
              ))}
            </div>
            <div className="playback-seed-current">
              {currentSeed ? (
                <>
                  <p>
                    Seed #{count.format(currentSeed.seed)} ·{" "}
                    {payoutLabel(run, currentSeed.bucket)}
                  </p>
                  <p
                    className={
                      currentSeed.kept
                        ? "playback-ink-kept"
                        : "playback-warning"
                    }
                  >
                    {currentSeed.kept
                      ? "Kept"
                      : run.quotas[currentSeed.bucket] === 0
                        ? `Discarded · ${bucketLabel(run, currentSeed.bucket)} has no quota`
                        : `Discarded · ${bucketLabel(run, currentSeed.bucket)} full`}
                  </p>
                  {onInspectSeed && (
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() =>
                        onInspectSeed(currentSeed.bucket, currentSeed.seed)
                      }
                    >
                      Inspect seed {count.format(currentSeed.seed)}
                    </button>
                  )}
                </>
              ) : (
                <p>No seeds drawn yet.</p>
              )}
            </div>
            {seeds.length > 0 && (
              <details className="playback-data">
                <summary>Latest seed data</summary>
                <div className="playback-table">
                  <table>
                    <caption>Latest draws in seed order</caption>
                    <thead>
                      <tr>
                        <th scope="col">Draw</th>
                        <th scope="col">Seed</th>
                        <th scope="col">Payout</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {seeds.map((seed) => (
                        <tr key={seed.draw}>
                          <th scope="row">{count.format(seed.draw)}</th>
                          <td>{count.format(seed.seed)}</td>
                          <td>{payoutLabel(run, seed.bucket)}</td>
                          <td>{seed.kept ? "Kept" : "Discarded"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </div>
          <div className="playback-milestones">
            <h3>Milestones</h3>
            {milestones.length === 0 ? (
              <p>Reached milestones appear here.</p>
            ) : (
              <ol>
                {milestones.map((event) => (
                  <li key={`${event.kind}-${event.draw}`}>
                    <button
                      type="button"
                      className="playback-milestone"
                      onClick={() => seek(event.draw)}
                    >
                      <span>Draw {count.format(event.draw)}</span>
                      {eventLabel(event, run, history)}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>

        <section
          className="playback-panel playback-buckets"
          aria-labelledby={bucketHeading}
        >
          <div className="playback-section-head">
            <h2 id={bucketHeading}>
              {exact ? "Payout group fill" : "Bucket fill"}
            </h2>
            <p className="playback-fill-badge">
              {filled} of {quotaCount}{" "}
              {exact ? "exact quotas filled" : "filled"}
            </p>
          </div>
          <p>Earliest seeds fill each quota</p>
          <ul>
            {rows.map(({ quota, retained, label, bucket }) => {
              const done = quota > 0 && retained === quota;
              const fillStreak =
                !exact &&
                cursor > 0 &&
                milestones.some(
                  (event) =>
                    event.kind === "bucket-fill" &&
                    event.bucket === bucket &&
                    event.draw === cursor,
                );
              return (
                <li key={bucket} data-tour-playback-bucket={bucket}>
                  <div className="playback-bucket-label">
                    {onOpenBucket ? (
                      <button
                        className="playback-link"
                        type="button"
                        aria-label={`Open bucket ${label}`}
                        onClick={() => onOpenBucket(bucket)}
                      >
                        {label}
                      </button>
                    ) : (
                      <span>{label}</span>
                    )}
                    <span className={done ? "playback-ink-kept" : undefined}>
                      {count.format(retained)}{" "}
                      <span className={done ? undefined : "playback-muted"}>
                        / {count.format(quota)}
                      </span>
                      {done && (
                        <>
                          <span aria-hidden="true"> ✓</span>
                          <span className="sr-only"> filled</span>
                        </>
                      )}
                      {quota === 0 && (
                        <span className="playback-muted"> · no quota</span>
                      )}
                    </span>
                  </div>
                  <div
                    className="playback-bucket-meter"
                    role={quota > 0 ? "progressbar" : undefined}
                    aria-label={quota > 0 ? `${label} quota` : undefined}
                    aria-valuenow={quota > 0 ? retained : undefined}
                    aria-valuemax={quota > 0 ? quota : undefined}
                    aria-valuetext={
                      quota > 0
                        ? `${count.format(retained)} of ${count.format(quota)}${done ? ", filled" : ""}`
                        : undefined
                    }
                  >
                    <span
                      className={done ? "playback-meter-filled" : ""}
                      style={{
                        width: `${quota > 0 ? (retained / quota) * 100 : 0}%`,
                      }}
                    >
                      {fillStreak && !reduce && (
                        <i
                          aria-hidden="true"
                          className="playback-fill-streak"
                        />
                      )}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          {exact && (
            <ExactReturns
              rows={exact.detailOrder.map((index) => ({
                label: exact.labels[index]!,
                quota: run.quotas[index]!,
                retainedCount: snapshot.buckets[index]!,
                fillAt:
                  (exact.fillAt[index] ?? Infinity) <= cursor
                    ? exact.fillAt[index]!
                    : null,
                unseen: exact.unseen[index]!,
                ...(onOpenBucket ? { onOpen: () => onOpenBucket(index) } : {}),
              }))}
            />
          )}
        </section>
      </div>
    </div>
  );
}
