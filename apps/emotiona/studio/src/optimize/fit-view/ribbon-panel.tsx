import { Panel } from "@slotbench/ui/panel";
import { Button, IconButton } from "@slotbench/ui/button";
import { useMemo } from "react";
import type { ReactNode } from "react";
import { StrokeIcon } from "../../stage-kit/icons";
import { Segmented as SegmentedRadioGroup } from "@slotbench/ui/segmented";
import { metricsToHitPct, metricsToRtpPct } from "../evolution-timeline";
import type { EvolutionFrame, EvolutionTimeline } from "../evolution-timeline";
import type { FitReport } from "../../fit/fit-service";
import { fractionNumber } from "./policy";
import type { LatticeReportState, RibbonMetric } from "./policy";

export function RibbonPanel({
  isLattice,
  metric,
  onMetric,
  timeline,
  activeFrame,
  playCursor,
  maxScrubGen,
  openEnded,
  onScrub,
  playing,
  onPlay,
  speedLabel,
  onCycleSpeed,
  chimes,
  onToggleChimes,
  targetRtpPct,
  targetHitPct,
  latticeReport,
  latticeRanking,
  latticeBaselineLoss,
}: {
  isLattice: boolean;
  metric: RibbonMetric;
  onMetric: (next: RibbonMetric) => void;
  timeline: EvolutionTimeline;
  activeFrame: EvolutionFrame | undefined;
  playCursor: number;
  maxScrubGen: number;
  openEnded: boolean;
  playing: boolean;
  onPlay: () => void;
  speedLabel: string;
  onCycleSpeed: () => void;
  chimes: boolean;
  onToggleChimes: () => void;
  onScrub: (gen: number) => void;
  targetRtpPct: number | null;
  targetHitPct: number;
  latticeReport: FitReport | undefined;
  latticeRanking: LatticeReportState["ranking"] | undefined;
  latticeBaselineLoss: number;
}) {
  const end = isLattice
    ? (latticeReport?.pointsInBudget ?? 64)
    : timeline.totalGenerations;
  const target =
    metric === "rtp" ? targetRtpPct : metric === "hit" ? targetHitPct : null;
  const trace = useMemo(() => {
    if (isLattice) {
      const value = (
        metrics: NonNullable<FitReport["baseline"]>,
        loss: number,
      ) =>
        metric === "loss"
          ? loss
          : metric === "rtp"
            ? metricsToRtpPct(metrics)
            : metricsToHitPct(metrics);
      const baseline = latticeReport?.baseline;
      return [
        ...(baseline
          ? [{ index: 0, best: value(baseline, latticeBaselineLoss) }]
          : []),
        ...(latticeReport?.convergence ?? []).map((row) => {
          const match = latticeRanking?.find(
            (r) => r.candidate.snapshotHash === row.snapshotHash,
          );
          return {
            index: row.iteration + 1,
            best: value(
              row.metrics,
              match ? fractionNumber(match.loss) : latticeBaselineLoss,
            ),
          };
        }),
      ];
    }
    return timeline.frames.map((frame) => ({
      index: frame.generation,
      best:
        metric === "loss"
          ? frame.bestLoss
          : metric === "rtp"
            ? frame.bestRtpPct
            : frame.bestHitPct,
      breakthrough: frame.isBreakthrough,
      median: frame.medianLoss,
    }));
  }, [
    isLattice,
    latticeReport,
    latticeRanking,
    latticeBaselineLoss,
    metric,
    timeline.frames,
  ]);
  const values = trace.map((point) => point.best);
  if (target !== null) values.push(target);
  if (!isLattice && metric === "loss")
    for (const frame of timeline.frames) values.push(frame.medianLoss);
  const min =
    metric === "loss" || !values.length
      ? 0
      : Math.floor(Math.min(...values) - 1);
  const max =
    metric === "loss"
      ? Math.max(0.1, Math.ceil(Math.max(0, ...values) * 10) / 10)
      : Math.max(min + 2, Math.ceil(Math.max(...values) + 1));
  const x = (n: number) => (100 * n) / Math.max(1, end);
  const y = (v: number) => (100 * (max - v)) / (max - min);
  const shown = trace.filter((point) => isLattice || point.index <= playCursor);
  const last = shown.at(-1);
  return (
    <Panel
      className="opt-panel-card"
      aria-label={isLattice ? "Lattice convergence" : "Fitness convergence"}
      data-tour="optimize-ribbon"
    >
      <div className="opt-panel-head">
        <h2>
          {isLattice ? "Convergence" : "Fitness"}{" "}
          <small>
            {isLattice
              ? "Best trial loss"
              : metric === "loss"
                ? "best and median loss"
                : "best candidate"}
          </small>
        </h2>
        <SegmentedRadioGroup
          ariaLabel="Chart metric"
          value={metric}
          onChange={onMetric}
          options={[
            { value: "loss", label: "Loss" },
            { value: "rtp", label: "RTP" },
            { value: "hit", label: "Hit" },
          ]}
        />
      </div>

      <div
        className="opt-chart"
        role="img"
        aria-label="Optimization convergence trace"
      >
        {[max, (min + max) / 2, min].map((v) => (
          <div key={v} className="opt-gridline" style={{ top: y(v) + "%" }}>
            <span>
              {Number(v.toFixed(2))}
              {metric !== "loss" ? "%" : ""}
            </span>
          </div>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {target !== null && (
            <line
              x1={0}
              x2={100}
              y1={y(target)}
              y2={y(target)}
              stroke="var(--color-muted)"
              strokeDasharray="4 3"
            />
          )}
          {metric === "loss" && !isLattice && (
            <polyline
              stroke="var(--color-muted)"
              opacity={0.5}
              strokeWidth={1.5}
              points={timeline.frames
                .filter((frame) => frame.generation <= playCursor)
                .map((frame) => x(frame.generation) + "," + y(frame.medianLoss))
                .join(" ")}
            />
          )}
          <polyline
            stroke="currentColor"
            strokeWidth={2}
            points={shown
              .map((point) => x(point.index) + "," + y(point.best))
              .join(" ")}
          />
        </svg>
        {shown.map(
          (point) =>
            "breakthrough" in point &&
            point.breakthrough === true && (
              <i
                key={point.index}
                style={{ left: x(point.index) + "%", top: y(point.best) + "%" }}
              />
            ),
        )}
        {last && (
          <i
            className="opt-last"
            style={{ left: x(last.index) + "%", top: y(last.best) + "%" }}
          />
        )}
        {[...new Set([0, Math.round(end / 2), end])].map((g) => (
          <span className="opt-axis" key={g} style={{ left: x(g) + "%" }}>
            {isLattice ? "T" : "G"}
            {g}
          </span>
        ))}
      </div>
      {!isLattice && (
        <div
          className="opt-playback"
          role="group"
          aria-label="Playback controls"
        >
          <div className="opt-playback-transport">
            <PlaybackButton
              label="Jump to baseline"
              title="Jump to baseline"
              disabled={!maxScrubGen}
              onClick={() => onScrub(0)}
              path={<path d="M19 20 9 12l10-8v16ZM5 19V5" />}
            />
            <PlaybackButton
              label={playing ? "Pause" : "Play"}
              title="Play or pause generation replay"
              pressed={playing}
              disabled={!maxScrubGen}
              onClick={onPlay}
              path={<path d={playing ? "M8 5v14M16 5v14" : "M7 4v16l13-8Z"} />}
            />
            <PlaybackButton
              label="Jump to end"
              title="Jump to latest generation"
              disabled={!maxScrubGen}
              onClick={() => onScrub(maxScrubGen)}
              path={<path d="m5 4 10 8-10 8V4ZM19 5v14" />}
            />
          </div>
          <input
            type="range"
            aria-label="Scrub generation"
            min={0}
            max={maxScrubGen}
            value={playCursor}
            onChange={(event) => onScrub(event.currentTarget.valueAsNumber)}
          />
          <span className="opt-cmd-cursor ui-label">
            Gen {activeFrame?.generation ?? playCursor}
            {!openEnded && " / " + end}
          </span>
          <div className="opt-playback-util">
            <Button
              type="button"
              variant="secondary"
              className="opt-speed-btn"
              aria-label={"Playback speed " + speedLabel}
              title="Playback speed"
              onClick={onCycleSpeed}
            >
              {speedLabel}
            </Button>
            <PlaybackButton
              label={chimes ? "Chimes on" : "Chimes off"}
              title="Milestone chimes"
              pressed={chimes}
              className="opt-chime-btn"
              onClick={onToggleChimes}
              path={
                <path
                  d={
                    "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" +
                    (chimes ? "" : "M2 2l20 20")
                  }
                />
              }
            />
          </div>
        </div>
      )}
    </Panel>
  );
}

function PlaybackButton({
  label,
  title,
  pressed,
  disabled,
  className,
  onClick,
  path,
}: {
  label: string;
  title: string;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
  onClick: () => void;
  path: ReactNode;
}) {
  return (
    <IconButton
      type="button"
      variant="secondary"
      className={className}
      label={label}
      aria-pressed={pressed}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      <StrokeIcon>{path}</StrokeIcon>
    </IconButton>
  );
}
