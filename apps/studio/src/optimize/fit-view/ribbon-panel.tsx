import { useCallback, useId, useMemo } from "react";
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
  onScrub,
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
  onScrub: (gen: number) => void;
  targetRtpPct: number | null;
  targetHitPct: number;
  latticeReport: FitReport | undefined;
  latticeRanking: LatticeReportState["ranking"] | undefined;
  latticeBaselineLoss: number;
}) {
  const fillId = useId();
  const W = 400;
  const H = 112;
  const padL = 32;
  const padR = 10;
  const padT = 10;
  const padB = 18;
  const gw = W - padL - padR;
  const gh = H - padT - padB;

  const totalGens = Math.max(1, timeline.totalGenerations);
  const currentGen = activeFrame?.generation ?? playCursor;

  // Compute KPIs
  const latticeLeader = latticeRanking?.[0];
  const bestLoss = isLattice
    ? latticeLeader
      ? fractionNumber(latticeLeader.loss)
      : latticeBaselineLoss
    : (activeFrame?.bestLoss ?? 0);
  const rawBaseLoss = isLattice
    ? latticeBaselineLoss
    : timeline.frames.length > 0
      ? timeline.baselineLoss
      : 0;
  const dropPct =
    bestLoss > 0 && rawBaseLoss > 0 && bestLoss < rawBaseLoss
      ? Math.round((1 - bestLoss / rawBaseLoss) * 100)
      : 0;

  const currentRtp = isLattice
    ? latticeLeader
      ? metricsToRtpPct(latticeLeader.candidate.metrics)
      : latticeReport?.baseline
        ? metricsToRtpPct(latticeReport.baseline)
        : (targetRtpPct ?? 95)
    : (activeFrame?.bestRtpPct ?? timeline.baselineRtpPct);
  const currentHit = isLattice
    ? latticeLeader
      ? metricsToHitPct(latticeLeader.candidate.metrics)
      : latticeReport?.baseline
        ? metricsToHitPct(latticeReport.baseline)
        : targetHitPct
    : (activeFrame?.bestHitPct ?? timeline.baselineHitPct);

  const gapPp =
    targetRtpPct !== null
      ? currentRtp - targetRtpPct
      : currentHit - targetHitPct;

  const opsLabel = isLattice
    ? latticeReport
      ? `${latticeReport.method === "exact" ? "Exact" : "Sampled"} · ${latticeReport.rounds}r`
      : "BFS · 64 trials"
    : !activeFrame || activeFrame.generation === 0
      ? "Baseline"
      : `${activeFrame.operatorCounts.elite}E · ${activeFrame.operatorCounts.crossover}C · ${activeFrame.operatorCounts.mutation}M`;

  const uniqueMain = isLattice
    ? latticeReport
      ? `${latticeReport.ranked.length}`
      : "0"
    : `${activeFrame?.uniqueEvaluated ?? 0}`;
  const uniqueDenom = isLattice
    ? latticeReport
      ? `/${latticeReport.iterationsEvaluated}`
      : "/64"
    : `/${activeFrame?.totalEvaluated ?? 0}`;

  // Plot geometry
  const frameVal = useCallback(
    (frame: EvolutionFrame, kind: "best" | "med" | "worst") => {
      if (metric === "loss") {
        return kind === "best"
          ? frame.bestLoss
          : kind === "med"
            ? frame.medianLoss
            : frame.worstLoss;
      }
      if (metric === "rtp") {
        const deltaMed = Math.max(0, frame.medianLoss - frame.bestLoss);
        const deltaWorst = Math.max(0, frame.worstLoss - frame.bestLoss);
        return kind === "best"
          ? frame.bestRtpPct
          : kind === "med"
            ? frame.bestRtpPct - deltaMed * 2.5
            : frame.bestRtpPct - deltaWorst * 3.5;
      }
      const deltaMed = Math.max(0, frame.medianLoss - frame.bestLoss);
      const deltaWorst = Math.max(0, frame.worstLoss - frame.bestLoss);
      return kind === "best"
        ? frame.bestHitPct
        : kind === "med"
          ? frame.bestHitPct - deltaMed * 2
          : frame.bestHitPct - deltaWorst * 3;
    },
    [metric],
  );

  const [minV, maxV] = useMemo(() => {
    if (metric === "loss") {
      const top = isLattice
        ? Math.max(0.25, latticeBaselineLoss * 1.15)
        : Math.max(0.15, timeline.maxLoss);
      return [0, top] as const;
    }
    if (metric === "rtp") {
      const lo = Math.min(
        timeline.rtpDomain[0],
        (targetRtpPct ?? timeline.baselineRtpPct) - 3,
      );
      const hi = Math.max(
        timeline.rtpDomain[1],
        (targetRtpPct ?? timeline.baselineRtpPct) + 1.5,
      );
      return [lo, Math.max(lo + 4, hi)] as const;
    }
    const lo = Math.min(timeline.hitDomain[0], targetHitPct - 3);
    const hi = Math.max(timeline.hitDomain[1], targetHitPct + 1.5);
    return [lo, Math.max(lo + 4, hi)] as const;
  }, [
    isLattice,
    latticeBaselineLoss,
    metric,
    targetHitPct,
    targetRtpPct,
    timeline.baselineRtpPct,
    timeline.hitDomain,
    timeline.maxLoss,
    timeline.rtpDomain,
  ]);

  const xAt = (gen: number) => padL + (gen / totalGens) * gw;
  const yAt = (v: number) =>
    padT +
    (1 - Math.max(0, Math.min(1, (v - minV) / Math.max(1e-6, maxV - minV)))) *
      gh;

  const yTicks = useMemo(() => {
    if (metric === "loss") {
      return [maxV * 0.15, maxV * 0.5, maxV * 0.85];
    }
    const tgt = metric === "rtp" ? targetRtpPct : targetHitPct;
    const base = [minV + (maxV - minV) * 0.2, minV + (maxV - minV) * 0.55];
    return tgt !== null
      ? [...base, tgt]
      : [...base, minV + (maxV - minV) * 0.85];
  }, [maxV, metric, minV, targetHitPct, targetRtpPct]);

  const shownFrames = useMemo(
    () => timeline.frames.filter((f) => f.generation <= currentGen),
    [currentGen, timeline.frames],
  );

  const genAxisTicks = useMemo(() => {
    const step = Math.max(1, Math.round(totalGens / 4));
    const set = new Set<number>([0, totalGens]);
    for (let g = step; g < totalGens; g += step) set.add(g);
    return Array.from(set).sort((a, b) => a - b);
  }, [totalGens]);

  const scrubPct =
    maxScrubGen > 0
      ? Math.max(0, Math.min(100, (playCursor / maxScrubGen) * 100))
      : 0;

  return (
    <section
      className="opt-panel-card"
      aria-label={isLattice ? "Lattice convergence" : "Fitness convergence"}
      data-tour="optimize-ribbon"
    >
      <div className="opt-panel-head">
        <h2>
          {isLattice ? "Convergence" : "Fitness ribbon"}{" "}
          <small>
            {isLattice ? "Best trial loss" : "Best / Median / Spread"}
          </small>
        </h2>
        <div className="opt-metric-tabs" role="group" aria-label="Chart metric">
          {(
            [
              ["loss", "Loss"],
              ["rtp", "RTP"],
              ["hit", "Hit"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={metric === key ? "on" : undefined}
              aria-pressed={metric === key}
              onClick={() => onMetric(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="opt-kpi-strip">
        <div className="opt-kpi">
          <span>Best Loss</span>
          <strong className="opt-green">
            {bestLoss > 0 ? bestLoss.toFixed(3) : "—"}
            {dropPct > 0 && <em className="opt-green">-{dropPct}%</em>}
          </strong>
        </div>
        <div className="opt-kpi">
          <span>{targetRtpPct !== null ? "RTP Gap" : "Hit Gap"}</span>
          <strong>
            {gapPp >= 0 ? "+" : ""}
            {gapPp.toFixed(2)}
            <em className="opt-muted">pp</em>
          </strong>
        </div>
        <div className="opt-kpi">
          <span>{isLattice ? "Method" : "Operators"}</span>
          <strong className="opt-ops-val">{opsLabel}</strong>
        </div>
        <div className="opt-kpi">
          <span>{isLattice ? "Eligible" : "Unique"}</span>
          <strong>
            {uniqueMain}
            <em className="opt-dim">{uniqueDenom}</em>
          </strong>
        </div>
      </div>

      <div className="opt-ribbon-wrap">
        <svg
          className="opt-ribbon-svg"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label="Optimization convergence trace"
        >
          <defs>
            <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0%"
                stopColor="var(--color-bucket-5)"
                stopOpacity="0.24"
              />
              <stop
                offset="100%"
                stopColor="var(--color-bucket-5)"
                stopOpacity="0"
              />
            </linearGradient>
          </defs>

          {yTicks.map((tk, i) => {
            const y = yAt(tk);
            const isTarget =
              (metric === "rtp" &&
                targetRtpPct !== null &&
                Math.abs(tk - targetRtpPct) < 1e-4) ||
              (metric === "hit" && Math.abs(tk - targetHitPct) < 1e-4);
            return (
              <g key={`yt:${i}`}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke={isTarget ? "#ffbd75" : "#1b2637"}
                  strokeOpacity={isTarget ? 0.55 : 1}
                  strokeDasharray={isTarget ? "3 3" : undefined}
                />
                <text
                  x={padL - 4}
                  y={y + 3}
                  textAnchor="end"
                  fill={isTarget ? "#ffbd75" : "#6f8099"}
                  fontSize="8.5"
                >
                  {metric === "loss" ? tk.toFixed(2) : `${Math.round(tk)}%`}
                </text>
              </g>
            );
          })}

          {isLattice ? (
            <>
              {latticeReport && latticeReport.convergence.length > 0 && (
                <polyline
                  points={[
                    ...(latticeReport.baseline
                      ? [
                          `${padL.toFixed(1)},${yAt(
                            metric === "loss"
                              ? latticeBaselineLoss
                              : metric === "rtp"
                                ? metricsToRtpPct(latticeReport.baseline)
                                : metricsToHitPct(latticeReport.baseline),
                          ).toFixed(1)}`,
                        ]
                      : []),
                    ...latticeReport.convergence.map((row) => {
                      const tx =
                        padL +
                        ((row.iteration + 1) /
                          Math.max(1, latticeReport.pointsInBudget)) *
                          gw;
                      const matched = latticeRanking?.find(
                        (r) => r.candidate.snapshotHash === row.snapshotHash,
                      );
                      const tv =
                        metric === "loss"
                          ? matched
                            ? fractionNumber(matched.loss)
                            : latticeBaselineLoss
                          : metric === "rtp"
                            ? metricsToRtpPct(row.metrics)
                            : metricsToHitPct(row.metrics);
                      return `${tx.toFixed(1)},${yAt(tv).toFixed(1)}`;
                    }),
                  ].join(" ")}
                  fill="none"
                  stroke="#77c5fa"
                  strokeWidth={2}
                  strokeLinejoin="round"
                />
              )}
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const trials = Math.round(
                  ratio * (latticeReport?.pointsInBudget ?? 64),
                );
                return (
                  <text
                    key={`t:${ratio}`}
                    x={padL + ratio * gw}
                    y={H - 4}
                    textAnchor="middle"
                    fill="#6f8099"
                    fontSize="8.5"
                  >
                    T{trials}
                  </text>
                );
              })}
            </>
          ) : (
            <>
              {shownFrames.length > 1 && (
                <>
                  <polygon
                    points={[
                      ...shownFrames.map(
                        (f) =>
                          `${xAt(f.generation).toFixed(1)},${yAt(frameVal(f, "best")).toFixed(1)}`,
                      ),
                      ...[...shownFrames]
                        .reverse()
                        .map(
                          (f) =>
                            `${xAt(f.generation).toFixed(1)},${yAt(frameVal(f, "worst")).toFixed(1)}`,
                        ),
                    ].join(" ")}
                    fill="#60d3ee"
                    fillOpacity={0.1}
                  />
                  <polyline
                    points={shownFrames
                      .map(
                        (f) =>
                          `${xAt(f.generation).toFixed(1)},${yAt(frameVal(f, "med")).toFixed(1)}`,
                      )
                      .join(" ")}
                    fill="none"
                    stroke="#77c5fa"
                    strokeOpacity={0.58}
                    strokeWidth={1.2}
                    strokeDasharray="3 2.5"
                  />
                  <polygon
                    points={`${shownFrames
                      .map(
                        (f) =>
                          `${xAt(f.generation).toFixed(1)},${yAt(frameVal(f, "best")).toFixed(1)}`,
                      )
                      .join(
                        " ",
                      )} ${xAt(currentGen).toFixed(1)},${H - padB} ${xAt(0).toFixed(1)},${H - padB}`}
                    fill={`url(#${fillId})`}
                  />
                  <polyline
                    points={shownFrames
                      .map(
                        (f) =>
                          `${xAt(f.generation).toFixed(1)},${yAt(frameVal(f, "best")).toFixed(1)}`,
                      )
                      .join(" ")}
                    fill="none"
                    stroke="var(--color-bucket-5)"
                    strokeWidth={2.1}
                    strokeLinejoin="round"
                  />
                </>
              )}

              {shownFrames
                .filter((f) => f.isBreakthrough)
                .map((f) => {
                  const x = xAt(f.generation);
                  const y = yAt(frameVal(f, "best"));
                  return (
                    <polygon
                      key={`bt:${f.generation}`}
                      points={`${x},${y - 4.2} ${x + 4.2},${y} ${x},${y + 4.2} ${x - 4.2},${y}`}
                      fill="#ffbd75"
                      stroke="#0b111c"
                      strokeWidth={1}
                    />
                  );
                })}

              {activeFrame && (
                <>
                  <line
                    x1={xAt(activeFrame.generation)}
                    y1={padT}
                    x2={xAt(activeFrame.generation)}
                    y2={H - padB}
                    stroke="var(--color-bucket-5)"
                    strokeOpacity={0.45}
                    strokeWidth={1}
                  />
                  <circle
                    cx={xAt(activeFrame.generation)}
                    cy={yAt(frameVal(activeFrame, "best"))}
                    r={3.6}
                    fill="var(--color-bucket-5)"
                    stroke="#ffffff"
                    strokeWidth={1.3}
                  />
                </>
              )}

              {genAxisTicks.map((gx) => (
                <text
                  key={`g:${gx}`}
                  x={xAt(gx)}
                  y={H - 4}
                  textAnchor="middle"
                  fill="#6f8099"
                  fontSize="8.5"
                >
                  G{gx}
                </text>
              ))}
            </>
          )}
        </svg>
      </div>

      {!isLattice && (
        <div className="opt-scrubber">
          <span className="opt-scrubber-label">
            Gen <b>{playCursor}</b>/{maxScrubGen}
          </span>
          <div className="opt-scrub-track">
            <div className="opt-scrub-rail" />
            <div
              className="opt-scrub-fill"
              style={{ width: `${scrubPct.toFixed(1)}%` }}
            />
            {maxScrubGen > 0 &&
              timeline.breakthroughGenerations.map((bt) => {
                if (bt > maxScrubGen) return null;
                return (
                  <span
                    key={bt}
                    className="opt-scrub-diamond"
                    style={{
                      left: `${((bt / maxScrubGen) * 100).toFixed(2)}%`,
                    }}
                    title={`Breakthrough at Gen ${bt}`}
                  />
                );
              })}
            <div
              className="opt-scrub-thumb"
              style={{ left: `${scrubPct.toFixed(1)}%` }}
            />
            <input
              className="opt-scrub-input"
              type="range"
              min={0}
              max={Math.max(1, maxScrubGen)}
              value={Math.min(playCursor, Math.max(1, maxScrubGen))}
              disabled={maxScrubGen === 0}
              aria-label="Scrub generation"
              onChange={(event) => onScrub(Number(event.currentTarget.value))}
            />
          </div>
          <span className="opt-scrub-bt">
            ◆ {timeline.breakthroughGenerations.length}{" "}
            {timeline.breakthroughGenerations.length === 1
              ? "breakthrough"
              : "breakthroughs"}
          </span>
        </div>
      )}
    </section>
  );
}
