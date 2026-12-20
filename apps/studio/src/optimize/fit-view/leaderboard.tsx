import type { CSSProperties } from "react";
import { emitTourEvent } from "../../stage-kit/signals";
import { metricsToHitPct, metricsToRtpPct } from "../evolution-timeline";
import type { EvolutionFrame } from "../evolution-timeline";
import {
  fitEditCount,
  geneticCandidateMetrics,
  priorityLossBar,
} from "../../fit/fit-ranking";
import type { FitMetrics } from "../../fit/fit-service";
import type { KpiPercents } from "../fit-kpi";
import type { GeneticConfigInput } from "../../fit/fit-settings";
import {
  rankBadgeColors,
  goalPalette,
  rankCode,
  fractionNumber,
  policyDiagnostics,
  countGeneticEdits,
  holdoutRtpCi,
  holdoutHitCi,
} from "./policy";
import type {
  FitSession,
  FitSessionValue,
  LatticeReportState,
  GeneticReportState,
  InspectorMode,
} from "./policy";

export function Leaderboard({
  actions,
  openInspector,
  setInspectorMode,
  kpi,
  isLattice,
  activeReport,
  activeGeneticReport,
  activeFrame,
  geneticConfig,
  priority,
  activePresetLabel,
  isVerifiedGenetic,
  selectedGeneticRow,
  leaderboardBaseline,
  latticeBaselineLoss,
  geneticBaselineLoss,
}: {
  actions: FitSession;
  openInspector: () => void;
  setInspectorMode: (mode: InspectorMode) => void;
  kpi: KpiPercents;
  isLattice: boolean;
  activeReport: LatticeReportState | undefined;
  activeGeneticReport: GeneticReportState | undefined;
  activeFrame: EvolutionFrame | undefined;
  geneticConfig: GeneticConfigInput;
  priority: FitSessionValue<"priority">;
  activePresetLabel: string;
  isVerifiedGenetic: boolean;
  selectedGeneticRow: GeneticReportState["ranking"][number] | undefined;
  leaderboardBaseline: FitMetrics | null;
  latticeBaselineLoss: number;
  geneticBaselineLoss: number;
}) {
  return (
    <section
      className="opt-panel-card"
      aria-label={isLattice ? "Ranked trials" : "Top champions"}
      data-tour="optimize-candidates"
    >
      <div className="opt-panel-head">
        <h2>
          {isLattice ? "Ranked trials" : "Top champions"}{" "}
          <small>
            {isLattice
              ? activeReport
                ? `${activeReport.comparison.report.iterationsEvaluated} shared stop tuples`
                : "64 local trials"
              : isVerifiedGenetic
                ? `Holdout verified · ${(activeGeneticReport?.comparison.report.holdoutRounds ?? geneticConfig.holdoutRounds).toLocaleString("en-US")}r`
                : `Training ${geneticConfig.trainingRounds}r · holdout pending`}
          </small>
        </h2>
        <small className="opt-green">{activePresetLabel}</small>
      </div>

      <div className="opt-champ-table">
        <div className="opt-champ-hdr">
          <span>{isLattice ? "Trial" : "Champion"}</span>
          <span className="opt-hide-sm">{isLattice ? "Step" : "Gen"}</span>
          <span>RTP</span>
          <span>Hit</span>
          <span className="opt-hide-sm">Edits</span>
          <span style={{ textAlign: "right" }}>Loss</span>
        </div>

        {/* Baseline dashed row */}
        <div className="opt-champ-row base-row">
          <span className="opt-rank-id">
            <span
              className="opt-rank-badge"
              style={{ "--rc": "#56667c", color: "#e4ebf5" } as CSSProperties}
            >
              0
            </span>
            Baseline
          </span>
          <span className="opt-hide-sm">{isLattice ? "T0" : "G0"}</span>
          <span>
            {isLattice
              ? activeReport?.comparison.report.baseline
                ? kpi.rtp(
                    metricsToRtpPct(activeReport.comparison.report.baseline),
                  )
                : "—"
              : leaderboardBaseline
                ? kpi.rtp(metricsToRtpPct(leaderboardBaseline))
                : "—"}
          </span>
          <span>
            {isLattice
              ? activeReport?.comparison.report.baseline
                ? kpi.hit(
                    metricsToHitPct(activeReport.comparison.report.baseline),
                  )
                : "—"
              : leaderboardBaseline
                ? kpi.hit(metricsToHitPct(leaderboardBaseline))
                : "—"}
          </span>
          <span className="opt-hide-sm">0</span>
          <span className="opt-loss-cell">
            <b>
              {isLattice
                ? latticeBaselineLoss > 0
                  ? latticeBaselineLoss.toFixed(3)
                  : "—"
                : geneticBaselineLoss > 0
                  ? geneticBaselineLoss.toFixed(3)
                  : "—"}
            </b>
          </span>
        </div>

        {/* Ranked rows */}
        {isLattice
          ? activeReport?.ranking.map((row, idx) => {
              const code = rankCode(idx);
              const color =
                rankBadgeColors[idx % rankBadgeColors.length] ??
                "var(--color-bucket-5)";
              const selected = activeReport.selected === row.candidate;
              const rowLoss = fractionNumber(row.loss);
              const bar = priorityLossBar(
                row.loss,
                row.losses,
                priority.weights,
              );
              return (
                <button
                  key={row.candidate.snapshotHash}
                  type="button"
                  className={`opt-champ-row studio-fit-row-trigger${selected ? " sel" : ""}`}
                  data-rank={idx + 1}
                  aria-pressed={selected}
                  data-selected={selected ? "true" : undefined}
                  onClick={() => {
                    actions.select(row.candidate);
                    emitTourEvent({ type: "optimize:candidate" });
                    setInspectorMode("candidate");
                    openInspector();
                  }}
                >
                  <span className="opt-rank-id">
                    <span
                      className="opt-rank-badge"
                      style={{ "--rc": color } as CSSProperties}
                    >
                      {code}
                    </span>
                    Candidate {row.candidate.iteration}
                  </span>
                  <span className="opt-hide-sm opt-muted">
                    T{row.candidate.iteration}
                  </span>
                  <span className="opt-green">
                    {kpi.rtp(metricsToRtpPct(row.candidate.metrics))}
                  </span>
                  <span>{kpi.hit(metricsToHitPct(row.candidate.metrics))}</span>
                  <span className="opt-hide-sm opt-muted">
                    {fitEditCount(
                      row.candidate,
                      activeReport.comparison.scoring.usesVariants,
                    )}
                  </span>
                  <span className="opt-loss-cell">
                    <span className="opt-mini-bar" aria-hidden="true">
                      {bar.segments.map((seg) => (
                        <i
                          key={seg.key}
                          style={{
                            width: `${seg.percent.toFixed(1)}%`,
                            background: goalPalette[seg.key],
                          }}
                        />
                      ))}
                    </span>
                    <b>{rowLoss.toFixed(3)}</b>
                  </span>
                </button>
              );
            })
          : activeGeneticReport?.ranking.map((row, idx) => {
              const code = rankCode(idx);
              const color =
                rankBadgeColors[idx % rankBadgeColors.length] ??
                "var(--color-bucket-5)";
              const selected = activeGeneticReport.selected === row.candidate;
              const metrics = geneticCandidateMetrics(row.candidate);
              const rowLoss = fractionNumber(row.loss);
              const bar = priorityLossBar(
                row.loss,
                row.losses,
                priority.weights,
              );
              return (
                <button
                  key={row.candidate.snapshotHash}
                  type="button"
                  className={`opt-champ-row studio-fit-row-trigger${selected ? " sel" : ""}`}
                  data-rank={idx + 1}
                  aria-pressed={selected}
                  data-selected={selected ? "true" : undefined}
                  onClick={() => {
                    actions.selectGenetic(row.candidate);
                    emitTourEvent({ type: "optimize:candidate" });
                    setInspectorMode("candidate");
                    openInspector();
                  }}
                >
                  <span className="opt-rank-id">
                    <span
                      className="opt-rank-badge"
                      style={{ "--rc": color } as CSSProperties}
                    >
                      {code}
                    </span>
                    Champ {code}
                    {row.candidate.holdoutMetrics &&
                      activeGeneticReport &&
                      row.candidate.holdoutMetrics.rounds >
                        activeGeneticReport.comparison.report.holdoutRounds && (
                        <span
                          className="opt-deep-pill"
                          title={`Confirmed on ${row.candidate.holdoutMetrics.rounds.toLocaleString("en-US")} independent rounds`}
                        >
                          {Math.round(
                            row.candidate.holdoutMetrics.rounds / 1_000,
                          )}
                          k✓
                        </span>
                      )}
                  </span>
                  <span className="opt-hide-sm opt-muted">
                    G{row.candidate.firstGeneration}
                  </span>
                  <span className="opt-green">
                    {kpi.rtp(metricsToRtpPct(metrics))}
                  </span>
                  <span>{kpi.hit(metricsToHitPct(metrics))}</span>
                  <span className="opt-hide-sm opt-muted">
                    {row.candidate.editCount}
                  </span>
                  <span className="opt-loss-cell">
                    <span className="opt-mini-bar" aria-hidden="true">
                      {bar.segments.map((seg) => (
                        <i
                          key={seg.key}
                          style={{
                            width: `${seg.percent.toFixed(1)}%`,
                            background: goalPalette[seg.key],
                          }}
                        />
                      ))}
                    </span>
                    <b>{rowLoss.toFixed(3)}</b>
                  </span>
                </button>
              );
            })}

        {!isLattice &&
          !activeGeneticReport &&
          activeFrame &&
          activeFrame.generation > 0 && (
            <div className="opt-champ-row">
              <span className="opt-rank-id">
                <span
                  className="opt-rank-badge"
                  style={{ "--rc": "var(--color-bucket-5)" } as CSSProperties}
                >
                  A
                </span>
                Gen {activeFrame.generation} Leader
              </span>
              <span className="opt-hide-sm opt-muted">
                G{activeFrame.generation}
              </span>
              <span className="opt-green">
                {kpi.rtp(activeFrame.bestRtpPct)}
              </span>
              <span>{kpi.hit(activeFrame.bestHitPct)}</span>
              <span className="opt-hide-sm opt-muted">
                {countGeneticEdits(activeFrame.bestEdits)}
              </span>
              <span className="opt-loss-cell">
                <b>{activeFrame.bestLoss.toFixed(3)}</b>
              </span>
            </div>
          )}
      </div>

      <div className="opt-lb-foot">
        {isLattice ? (
          <>
            <span>Breadth-first lattice · local 1–2 step neighborhood</span>
            <span className="opt-muted">
              {activeReport
                ? `${activeReport.comparison.report.iterationsEvaluated} / ${activeReport.comparison.report.pointsInBudget} trials`
                : "64 trials max"}
            </span>
          </>
        ) : isVerifiedGenetic && selectedGeneticRow ? (
          (() => {
            const selectedMetrics = geneticCandidateMetrics(
              selectedGeneticRow.candidate,
            );
            const rtpCi = holdoutRtpCi(
              selectedGeneticRow.candidate.holdoutConfidence,
            );
            const hitCi = holdoutHitCi(
              selectedGeneticRow.candidate.holdoutConfidence,
              selectedMetrics,
            );
            const diag = policyDiagnostics(selectedMetrics);
            const eligibleNote =
              selectedMetrics.eligibleRounds !== undefined &&
              selectedMetrics.eligibleRounds < selectedMetrics.rounds
                ? `${selectedMetrics.eligibleRounds.toLocaleString("en-US")}/${selectedMetrics.rounds.toLocaleString("en-US")} eligible`
                : undefined;
            return (
              <>
                <span className="opt-green">
                  ✓ Ranked on{" "}
                  {(
                    activeGeneticReport?.comparison.report.holdoutRounds ??
                    geneticConfig.holdoutRounds
                  ).toLocaleString("en-US")}{" "}
                  fresh holdout rounds
                  {eligibleNote ? ` (${eligibleNote})` : ""}
                </span>
                <span className="opt-muted">
                  {diag.length > 0
                    ? `${diag.map((p) => p.label).join(" · ")} · `
                    : ""}
                  {rtpCi ? `±${rtpCi.halfPp.toFixed(1)}pp RTP · ` : ""}±
                  {hitCi.halfPp.toFixed(1)}pp Hit
                </span>
              </>
            );
          })()
        ) : activeGeneticReport && activeGeneticReport.ranking.length === 0 ? (
          (() => {
            const holdoutBase =
              activeGeneticReport.comparison.report.baselineHoldout ??
              activeGeneticReport.comparison.report.baseline;
            const diag = policyDiagnostics(holdoutBase);
            return (
              <>
                <span className="opt-gold">
                  {holdoutBase?.unclassified
                    ? `Unclassified ${holdoutBase.unclassified.toLocaleString("en-US")} · incomplete natural evidence`
                    : holdoutBase?.excluded && holdoutBase.eligibleRounds === 0
                      ? `Excluded ${holdoutBase.excluded.toLocaleString("en-US")} · no pool-eligible rounds`
                      : "No candidates verified on holdout"}
                </span>
                <span className="opt-muted">
                  {diag.length > 0
                    ? diag.map((p) => p.label).join(" · ")
                    : "Adjust scope or targets"}
                </span>
              </>
            );
          })()
        ) : (
          <>
            <span>
              Top {geneticConfig.holdoutTopK} finalists verify on{" "}
              {geneticConfig.holdoutRounds.toLocaleString("en-US")} holdout
              rounds
            </span>
            <span className="opt-muted">Apply gated on holdout</span>
          </>
        )}
      </div>
    </section>
  );
}
