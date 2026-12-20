import { useCallback, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  interpolateSwarmPoints,
  metricsToHitPct,
  metricsToRtpPct,
} from "../evolution-timeline";
import type { EvolutionFrame, EvolutionTimeline } from "../evolution-timeline";
import type {
  FitReport,
  GeneticOrigin,
  GeneticTargetStop,
} from "../../fit/fit-service";
import { fractionNumber } from "./policy";
import type { LatticeReportState } from "./policy";

function originTagClass(origin: GeneticOrigin, isVerifiedLeader: boolean) {
  if (isVerifiedLeader) return "holdout";
  return origin;
}

function originTagLabel(origin: GeneticOrigin, isVerifiedLeader: boolean) {
  if (isVerifiedLeader) return "Holdout ✓";
  if (origin === "elite") return "Elite";
  if (origin === "crossover") return "Crossover";
  if (origin === "mutation") return "Mutated";
  if (origin === "immigrant") return "Immigrant";
  if (origin === "seeded") return "Seeded";
  return "Baseline";
}

function originDotColor(origin: GeneticOrigin) {
  if (origin === "elite") return "var(--color-bucket-5)";
  if (origin === "crossover") return "#60d3ee";
  if (origin === "mutation" || origin === "immigrant") return "#b79cf9";
  return "#a5b6cc";
}

interface SwarmPointDisplay {
  readonly id: string;
  readonly rtpPct: number;
  readonly hitPct: number;
  readonly prevRtpPct?: number | undefined;
  readonly prevHitPct?: number | undefined;
  readonly loss: number;
  readonly origin: GeneticOrigin;
  readonly isLeader: boolean;
  readonly title: string;
  readonly ariaLabel: string;
  readonly tagClass: string;
  readonly tagLabel: string;
  readonly color: string;
}

export function SwarmPanel({
  isLattice,
  timeline,
  activeFrame,
  blend,
  reducedMotion,
  targetRtpPct,
  targetHitPct,
  isVerified,
  totalRejections,
  latticeReport,
  latticeRanking,
  reachableCeilingHitPct,
  targetStop,
}: {
  isLattice: boolean;
  timeline: EvolutionTimeline;
  activeFrame: EvolutionFrame | undefined;
  blend: number;
  reducedMotion: boolean;
  targetRtpPct: number | null;
  targetHitPct: number;
  isVerified: boolean;
  totalRejections: number;
  latticeReport: FitReport | undefined;
  latticeRanking: LatticeReportState["ranking"] | undefined;
  reachableCeilingHitPct: number | null;
  targetStop?: GeneticTargetStop | undefined;
}) {
  const [focusedDotIdx, setFocusedDotIdx] = useState(0);
  const dotRefs = useRef<(SVGGElement | null)[]>([]);

  const points: readonly SwarmPointDisplay[] = useMemo(() => {
    if (isLattice) {
      if (!latticeReport) {
        return [
          {
            id: "base",
            rtpPct: timeline.baselineRtpPct,
            hitPct: timeline.baselineHitPct,
            loss: timeline.baselineLoss,
            origin: "baseline",
            isLeader: false,
            title: "Current Draft",
            ariaLabel: `Baseline draft, ${timeline.baselineRtpPct.toFixed(2)}% RTP, ${timeline.baselineHitPct.toFixed(1)}% hit`,
            tagClass: "baseline",
            tagLabel: "Baseline",
            color: "#a5b6cc",
          },
        ];
      }
      const list: SwarmPointDisplay[] = [];
      if (latticeReport.baseline) {
        const bRtp = metricsToRtpPct(latticeReport.baseline);
        const bHit = metricsToHitPct(latticeReport.baseline);
        list.push({
          id: "base",
          rtpPct: bRtp,
          hitPct: bHit,
          loss: 0,
          origin: "baseline",
          isLeader: false,
          title: "Current Draft",
          ariaLabel: `Baseline, ${bRtp.toFixed(2)}% RTP, ${bHit.toFixed(1)}% hit`,
          tagClass: "baseline",
          tagLabel: "Baseline",
          color: "#a5b6cc",
        });
      }
      const leaderHash = latticeRanking?.[0]?.candidate.snapshotHash;
      const lossByHash = new Map(
        (latticeRanking ?? []).map((row) => [
          row.candidate.snapshotHash,
          fractionNumber(row.loss),
        ]),
      );
      for (const cand of latticeReport.ranked.slice(0, 32)) {
        const cRtp = metricsToRtpPct(cand.metrics);
        const cHit = metricsToHitPct(cand.metrics);
        const cLoss = lossByHash.get(cand.snapshotHash) ?? 0;
        const isLeader = cand.snapshotHash === leaderHash;
        list.push({
          id: `${cand.iteration}:${cand.snapshotHash}`,
          rtpPct: cRtp,
          hitPct: cHit,
          loss: cLoss,
          origin: isLeader ? "elite" : "crossover",
          isLeader,
          title: `Trial ${cand.iteration}`,
          ariaLabel: `Trial ${cand.iteration}, ${cRtp.toFixed(2)}% RTP, ${cHit.toFixed(1)}% hit, loss ${cLoss.toFixed(3)}`,
          tagClass: isLeader ? "elite" : "crossover",
          tagLabel: isLeader ? "Best trial" : "Trial",
          color: isLeader ? "var(--color-bucket-5)" : "#60d3ee",
        });
      }
      return list;
    }

    if (!activeFrame || activeFrame.population.length === 0) {
      return [
        {
          id: "base",
          rtpPct: timeline.baselineRtpPct,
          hitPct: timeline.baselineHitPct,
          loss: timeline.baselineLoss,
          origin: "baseline",
          isLeader: false,
          title: "Current Draft",
          ariaLabel: `Baseline draft, ${timeline.baselineRtpPct.toFixed(2)}% RTP, ${timeline.baselineHitPct.toFixed(1)}% hit`,
          tagClass: "baseline",
          tagLabel: "Baseline",
          color: "#a5b6cc",
        },
      ];
    }

    const interpolated = interpolateSwarmPoints(
      activeFrame,
      blend,
      reducedMotion,
    );
    return interpolated.map((pt, idx) => {
      const verifiedLeader = isVerified && pt.isLeader;
      return {
        id: `${activeFrame.generation}:${idx}:${pt.snapshotHash}`,
        rtpPct: pt.rtpPct,
        hitPct: pt.hitPct,
        prevRtpPct: pt.prevRtpPct,
        prevHitPct: pt.prevHitPct,
        loss: pt.loss,
        origin: pt.origin,
        isLeader: pt.isLeader,
        title: pt.isLeader
          ? verifiedLeader
            ? "Champion A"
            : `Gen ${activeFrame.generation} Leader`
          : pt.origin === "baseline"
            ? "Current Draft"
            : `Genome #${idx + 1}`,
        ariaLabel: `Genome ${idx + 1} (${pt.origin}), ${pt.rtpPct.toFixed(2)}% RTP, ${pt.hitPct.toFixed(1)}% hit, loss ${pt.loss.toFixed(3)}`,
        tagClass: originTagClass(pt.origin, verifiedLeader),
        tagLabel: originTagLabel(pt.origin, verifiedLeader),
        color: originDotColor(pt.origin),
      };
    });
  }, [
    activeFrame,
    blend,
    isLattice,
    isVerified,
    latticeRanking,
    latticeReport,
    reducedMotion,
    timeline.baselineHitPct,
    timeline.baselineLoss,
    timeline.baselineRtpPct,
  ]);

  const safeIdx = Math.min(focusedDotIdx, Math.max(0, points.length - 1));
  const activePoint = points[safeIdx] ?? points[0];

  // Outlier-resistant Swarm axes: in Genetic mode trust timeline percentile bounds;
  // in Lattice mode span Target, Baseline, and evaluated Lattice points cleanly.
  const [rtpLo, rtpHi, hitLo, hitHi] = useMemo(() => {
    if (!isLattice) {
      return [
        timeline.rtpDomain[0],
        timeline.rtpDomain[1],
        timeline.hitDomain[0],
        timeline.hitDomain[1],
      ] as const;
    }
    const anchorRtp = targetRtpPct ?? 95;
    let minR = anchorRtp - 4;
    let maxR = anchorRtp + 4;
    let minH = targetHitPct - 4;
    let maxH = targetHitPct + 4;
    if (latticeReport) {
      for (const p of points) {
        if (p.rtpPct < minR) minR = p.rtpPct;
        if (p.rtpPct > maxR) maxR = p.rtpPct;
        if (p.hitPct < minH) minH = p.hitPct;
        if (p.hitPct > maxH) maxH = p.hitPct;
      }
    }
    const rSpan = Math.max(8, maxR - minR);
    const hSpan = Math.max(8, maxH - minH);
    const loR = Math.max(0, Math.floor((minR - rSpan * 0.1) / 2) * 2);
    const hiR = Math.ceil((maxR + rSpan * 0.1) / 2) * 2;
    const loH = Math.max(0, Math.floor((minH - hSpan * 0.1) / 2) * 2);
    const hiH = Math.min(100, Math.ceil((maxH + hSpan * 0.1) / 2) * 2);
    return [loR, Math.max(loR + 6, hiR), loH, Math.max(loH + 6, hiH)] as const;
  }, [
    isLattice,
    latticeReport,
    points,
    targetHitPct,
    targetRtpPct,
    timeline.hitDomain,
    timeline.rtpDomain,
  ]);

  const sx = useCallback(
    (v: number) =>
      40 +
      ((Math.max(rtpLo, Math.min(rtpHi, v)) - rtpLo) /
        Math.max(1, rtpHi - rtpLo)) *
        402,
    [rtpLo, rtpHi],
  );
  const sy = useCallback(
    (v: number) =>
      172 -
      ((Math.max(hitLo, Math.min(hitHi, v)) - hitLo) /
        Math.max(1, hitHi - hitLo)) *
        150,
    [hitLo, hitHi],
  );

  // Place interior ticks with generous margins away from `RTP →` and top tip overlay
  const rtpTicks = useMemo(
    () =>
      [0.12, 0.34, 0.56, 0.78].map((f) =>
        Math.round(rtpLo + (rtpHi - rtpLo) * f),
      ),
    [rtpLo, rtpHi],
  );

  const hitTicks = useMemo(
    () =>
      [0.14, 0.4, 0.66, 0.88].map((f) =>
        Math.round(hitLo + (hitHi - hitLo) * f),
      ),
    [hitLo, hitHi],
  );

  const tx = sx(targetRtpPct ?? timeline.baselineRtpPct);
  const ty = sy(targetHitPct);
  const bx = sx(
    isLattice && latticeReport?.baseline
      ? metricsToRtpPct(latticeReport.baseline)
      : timeline.baselineRtpPct,
  );
  const by = sy(
    isLattice && latticeReport?.baseline
      ? metricsToHitPct(latticeReport.baseline)
      : timeline.baselineHitPct,
  );

  const championPathPoints = useMemo(() => {
    if (isLattice || !activeFrame || activeFrame.generation <= 0) return "";
    return timeline.frames
      .filter((f) => f.generation <= activeFrame.generation)
      .map(
        (f) => `${sx(f.bestRtpPct).toFixed(1)},${sy(f.bestHitPct).toFixed(1)}`,
      )
      .join(" ");
  }, [activeFrame, isLattice, sx, sy, timeline.frames]);

  const handleDotKeyDown = (
    event: KeyboardEvent<SVGGElement>,
    index: number,
  ) => {
    if (points.length === 0) return;
    let next: number | undefined;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = (index + 1) % points.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = (index - 1 + points.length) % points.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = points.length - 1;
    }
    if (next === undefined) return;
    event.preventDefault();
    setFocusedDotIdx(next);
    dotRefs.current[next]?.focus();
  };

  const subtitle = isLattice
    ? latticeReport
      ? `${latticeReport.iterationsEvaluated} / ${latticeReport.pointsInBudget} deterministic trials`
      : "Deterministic lattice neighborhood"
    : !activeFrame || activeFrame.generation === 0
      ? "Baseline vs Target"
      : `${activeFrame.population.length} genomes · Gen ${activeFrame.generation}${
          activeFrame.rejectedCount > 0
            ? ` · ${activeFrame.rejectedCount} blocked`
            : totalRejections > 0
              ? ` · ${totalRejections} blocked total`
              : ""
        }`;

  return (
    <section
      className="opt-panel-card"
      aria-label={isLattice ? "Trial space" : "Population swarm"}
      data-tour="optimize-swarm"
    >
      <div className="opt-panel-head">
        <h2>
          {isLattice ? "Trial space" : "Population swarm"}{" "}
          <small>{subtitle}</small>
        </h2>
        <div className="opt-legend-row">
          {isLattice ? (
            <>
              <span className="opt-lg">
                <i style={{ background: "var(--color-bucket-5)" }} />
                Best
              </span>
              <span className="opt-lg">
                <i style={{ background: "#60d3ee" }} />
                Trial
              </span>
            </>
          ) : (
            <>
              <span className="opt-lg">
                <i style={{ background: "var(--color-bucket-5)" }} />
                Elite
              </span>
              <span className="opt-lg">
                <i style={{ background: "#60d3ee" }} />
                Cross
              </span>
              <span className="opt-lg">
                <i style={{ background: "#b79cf9" }} />
                Mutate
              </span>
            </>
          )}
        </div>
      </div>
      <div className="opt-swarm-wrap">
        {activePoint && (
          <div className="opt-swarm-tip">
            <span className={`opt-tag ${activePoint.tagClass}`}>
              {activePoint.tagLabel}
            </span>
            <b>{activePoint.title}</b>
            <span>
              {activePoint.rtpPct.toFixed(2)}% RTP ·{" "}
              {activePoint.hitPct.toFixed(1)}% Hit
              {activePoint.loss > 0
                ? ` · Loss ${activePoint.loss.toFixed(3)}`
                : ""}
            </span>
          </div>
        )}
        <svg
          className="opt-swarm-svg"
          viewBox="0 0 460 196"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={
            isLattice
              ? "Lattice trial space plotting RTP versus hit rate"
              : "Population swarm plotting RTP versus hit rate"
          }
        >
          {rtpTicks.map((tick) => {
            const x = sx(tick);
            return (
              <g key={`r:${tick}`}>
                <line
                  x1={x}
                  y1={14}
                  x2={x}
                  y2={174}
                  stroke="#1b2637"
                  strokeWidth={1}
                />
                <text
                  x={x}
                  y={189}
                  textAnchor="middle"
                  fill="#6f8099"
                  fontSize="9.5"
                >
                  {tick}%
                </text>
              </g>
            );
          })}
          {hitTicks.map((tick) => {
            const y = sy(tick);
            return (
              <g key={`h:${tick}`}>
                <line
                  x1={36}
                  y1={y}
                  x2={446}
                  y2={y}
                  stroke="#1b2637"
                  strokeWidth={1}
                />
                <text
                  x={31}
                  y={y + 3}
                  textAnchor="end"
                  fill="#6f8099"
                  fontSize="9.5"
                >
                  {tick}%
                </text>
              </g>
            );
          })}
          <text x={444} y={189} textAnchor="end" fill="#7d8aa0" fontSize="9">
            RTP →
          </text>
          <text
            x={12}
            y={170}
            fill="#7d8aa0"
            fontSize="8.5"
            transform="rotate(-90 12 170)"
          >
            Hit Rate ↑
          </text>

          {reachableCeilingHitPct !== null && (
            <g>
              <rect
                x={36}
                y={14}
                width={410}
                height={Math.max(0, sy(reachableCeilingHitPct) - 14)}
                fill="#ffbd75"
                fillOpacity={0.04}
              />
              <line
                x1={36}
                y1={sy(reachableCeilingHitPct)}
                x2={446}
                y2={sy(reachableCeilingHitPct)}
                stroke="#ffbd75"
                strokeOpacity={0.55}
                strokeDasharray="4 3"
              />
              <text
                x={442}
                y={Math.max(24, sy(reachableCeilingHitPct) - 5)}
                textAnchor="end"
                fill="#ffbd75"
                fontSize="9"
              >
                Scope ceiling ≈ {reachableCeilingHitPct.toFixed(1)}% hit (base
                strips locked)
              </text>
            </g>
          )}

          {/* Target tolerance zone (Until target mode) */}
          {!isLattice && targetStop && (
            <g className="opt-target-zone" aria-hidden="true">
              {(() => {
                const hasRtpTol =
                  targetStop.rtpTolerancePpm !== undefined &&
                  targetRtpPct !== null;
                const hasHitTol = targetStop.hitTolerancePpm !== undefined;
                const rtpTolPct = (targetStop.rtpTolerancePpm ?? 0) / 10_000;
                const hitTolPct = (targetStop.hitTolerancePpm ?? 0) / 10_000;
                const rawX1 = hasRtpTol ? sx(targetRtpPct - rtpTolPct) : 46;
                const rawX2 = hasRtpTol ? sx(targetRtpPct + rtpTolPct) : 446;
                const rawY1 = hasHitTol ? sy(targetHitPct + hitTolPct) : 14;
                const rawY2 = hasHitTol ? sy(targetHitPct - hitTolPct) : 174;
                const w = hasRtpTol
                  ? Math.max(10, rawX2 - rawX1)
                  : rawX2 - rawX1;
                const h = hasHitTol
                  ? Math.max(10, rawY2 - rawY1)
                  : rawY2 - rawY1;
                const x = hasRtpTol
                  ? Math.max(46, Math.min(446 - w, tx - w / 2))
                  : 46;
                const y = hasHitTol
                  ? Math.max(14, Math.min(174 - h, ty - h / 2))
                  : 14;
                return (
                  <rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    rx={3}
                    fill="var(--color-bucket-5)"
                    fillOpacity={0.1}
                    stroke="var(--color-bucket-5)"
                    strokeOpacity={0.62}
                    strokeWidth={1.1}
                    strokeDasharray="3 2"
                  />
                );
              })()}
            </g>
          )}

          {/* Target crosshair & rings */}
          <g>
            <circle
              cx={tx}
              cy={ty}
              r={54}
              fill="none"
              stroke="#ffbd75"
              strokeOpacity={0.11}
              strokeDasharray="3 3"
            />
            <circle
              cx={tx}
              cy={ty}
              r={28}
              fill="none"
              stroke="#ffbd75"
              strokeOpacity={0.2}
              strokeDasharray="2 2"
            />
            <line
              x1={tx - 11}
              y1={ty}
              x2={tx + 11}
              y2={ty}
              stroke="#ffbd75"
              strokeWidth={1.3}
              strokeOpacity={0.85}
            />
            <line
              x1={tx}
              y1={ty - 11}
              x2={tx}
              y2={ty + 11}
              stroke="#ffbd75"
              strokeWidth={1.3}
              strokeOpacity={0.85}
            />
            <circle
              cx={tx}
              cy={ty}
              r={4.5}
              fill="none"
              stroke="#ffbd75"
              strokeWidth={1.5}
            />
            <text
              x={Math.min(410, tx + 9)}
              y={Math.max(24, ty - 9)}
              fill="#ffbd75"
              fontSize="9.5"
              fontWeight="650"
            >
              Target
            </text>
          </g>

          {/* Baseline marker */}
          <g>
            <circle
              cx={bx}
              cy={by}
              r={4.5}
              fill="#182233"
              stroke="#899bb4"
              strokeWidth={1.4}
              strokeDasharray="2 1.5"
            />
            <text x={bx + 7} y={by + 11} fill="#899bb4" fontSize="9">
              Baseline
            </text>
          </g>

          {/* Champion path */}
          {championPathPoints && (
            <polyline
              points={championPathPoints}
              fill="none"
              stroke="var(--color-bucket-5)"
              strokeOpacity={0.42}
              strokeWidth={1.5}
              strokeDasharray="3 2"
            />
          )}

          {/* Parent-child lineage lines */}
          {!isLattice &&
            activeFrame &&
            activeFrame.generation > 0 &&
            points.map((pt) => {
              if (pt.prevRtpPct === undefined || pt.prevHitPct === undefined)
                return null;
              return (
                <line
                  key={`line:${pt.id}`}
                  x1={sx(pt.prevRtpPct).toFixed(1)}
                  y1={sy(pt.prevHitPct).toFixed(1)}
                  x2={sx(pt.rtpPct).toFixed(1)}
                  y2={sy(pt.hitPct).toFixed(1)}
                  stroke={pt.color}
                  strokeOpacity={pt.origin === "elite" ? 0.32 : 0.14}
                  strokeWidth={1}
                />
              );
            })}

          {/* Interactive population dots with roving tabindex */}
          {points.map((pt, idx) => {
            const x = sx(pt.rtpPct);
            const y = sy(pt.hitPct);
            const r = pt.isLeader ? 5.5 : pt.origin === "elite" ? 4.3 : 3.5;
            return (
              <g
                key={pt.id}
                ref={(el) => {
                  dotRefs.current[idx] = el;
                }}
                className="opt-swarm-dot"
                role="button"
                tabIndex={idx === safeIdx ? 0 : -1}
                aria-label={pt.ariaLabel}
                onMouseEnter={() => setFocusedDotIdx(idx)}
                onFocus={() => setFocusedDotIdx(idx)}
                onClick={() => setFocusedDotIdx(idx)}
                onKeyDown={(event) => handleDotKeyDown(event, idx)}
              >
                {pt.isLeader && (
                  <circle
                    cx={x}
                    cy={y}
                    r={11}
                    fill="var(--color-bucket-5)"
                    fillOpacity={0.14}
                  />
                )}
                <circle
                  className="opt-hit-ring"
                  cx={x}
                  cy={y}
                  r={r + 4}
                  fill="transparent"
                  stroke="transparent"
                />
                <circle
                  cx={x}
                  cy={y}
                  r={r}
                  fill={pt.color}
                  fillOpacity={pt.isLeader ? 1 : 0.82}
                  stroke={pt.isLeader ? "#ffffff" : undefined}
                  strokeWidth={pt.isLeader ? 1.6 : undefined}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}
