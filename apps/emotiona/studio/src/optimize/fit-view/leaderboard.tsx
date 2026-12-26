import { panelClassName } from "@slotbench/ui/panel";
import { Chip } from "@slotbench/ui/chip";
import type { ReactNode } from "react";
import { emitTourEvent } from "../../stage-kit/signals";
import { metricsToHitPct, metricsToRtpPct } from "../evolution-timeline";
import type { EvolutionFrame } from "../evolution-timeline";
import { fitEditCount, geneticCandidateMetrics } from "../../fit/fit-ranking";
import type { FitMetrics } from "../../fit/fit-service";
import type { KpiPercents } from "../fit-kpi";
import type { GeneticConfigInput } from "../../fit/fit-settings";
import {
  rankCode,
  fractionNumber,
  policyDiagnostics,
  countGeneticEdits,
  holdoutRtpCi,
  holdoutHitCi,
} from "./policy";
import type {
  FitSession,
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

  activePresetLabel,
  isVerifiedGenetic,
  selectedGeneticRow,
  unlocked,
  targetRtpPct,
  targetHitPct,
  leaderboardBaseline,
  latticeBaselineLoss,
  geneticBaselineLoss,
  children,
}: {
  children: ReactNode;
  actions: FitSession;
  openInspector: () => void;
  setInspectorMode: (mode: InspectorMode) => void;
  kpi: KpiPercents;
  isLattice: boolean;
  activeReport: LatticeReportState | undefined;
  activeGeneticReport: GeneticReportState | undefined;
  activeFrame: EvolutionFrame | undefined;
  geneticConfig: GeneticConfigInput;

  activePresetLabel: string;
  isVerifiedGenetic: boolean;
  unlocked: number;
  targetRtpPct: number | null;
  targetHitPct: number;
  selectedGeneticRow: GeneticReportState["ranking"][number] | undefined;
  leaderboardBaseline: FitMetrics | null;
  latticeBaselineLoss: number;
  geneticBaselineLoss: number;
}) {
  const baseline = isLattice
    ? activeReport?.comparison.report.baseline
    : leaderboardBaseline;
  const baselineLoss = isLattice ? latticeBaselineLoss : geneticBaselineLoss;
  const rows = activeReport
    ? activeReport.ranking.map(({ candidate, loss }) => ({
        id: candidate.snapshotHash,
        selected: activeReport.selected === candidate,
        name: "Candidate " + candidate.iteration,
        found: "T" + candidate.iteration,
        metrics: candidate.metrics,
        edits: fitEditCount(
          candidate,
          activeReport.comparison.scoring.usesVariants,
        ),
        loss: fractionNumber(loss),
        select: () => actions.select(candidate),
      }))
    : (activeGeneticReport?.ranking ?? []).map(({ candidate, loss }, i) => ({
        id: candidate.snapshotHash,
        selected: activeGeneticReport?.selected === candidate,
        name: "Champion " + rankCode(i),
        found: "G" + candidate.firstGeneration,
        metrics: geneticCandidateMetrics(candidate),
        edits: candidate.editCount,
        loss: fractionNumber(loss),
        select: () => actions.selectGenetic(candidate),
      }));
  const selected = rows.find((row) => row.selected) ?? rows[0];
  const maxLoss = Math.max(baselineLoss, ...rows.map((row) => row.loss));
  const live = !isLattice && !activeGeneticReport && activeFrame;
  const figures = [
    [
      "Natural RTP",
      selected
        ? kpi.rtp(metricsToRtpPct(selected.metrics))
        : live
          ? kpi.rtp(live.bestRtpPct)
          : "—",
      baseline ? "was " + kpi.rtp(metricsToRtpPct(baseline)) : "",
      targetRtpPct === null ? "" : "target " + kpi.rtp(targetRtpPct),
    ],
    [
      "Natural hit rate",
      selected
        ? kpi.hit(metricsToHitPct(selected.metrics))
        : live
          ? kpi.hit(live.bestHitPct)
          : "—",
      baseline ? "was " + kpi.hit(metricsToHitPct(baseline)) : "",
      "target " + kpi.hit(targetHitPct),
    ],
    [
      "Loss",
      selected
        ? selected.loss.toFixed(3)
        : live
          ? live.bestLoss.toFixed(3)
          : "—",
      baseline ? "was " + baselineLoss.toFixed(3) : "",
    ],
    [
      "Edits",
      selected?.edits ?? (live ? countGeneticEdits(live.bestEdits) : "—"),
      isLattice ? "in scope" : "of " + unlocked + " adjustable",
    ],
  ] as const;
  return (
    <>
      <div className={panelClassName({ className: "opt-figures" })}>
        {figures.map(([label, value, detail, target]) => (
          <div key={label}>
            <div className="ui-label">{label}</div>
            <div className="ui-figure">{value}</div>
            <div className="ui-label">{detail}</div>
            {target && (
              <div className={"ui-label " + (detail ? "opt-target" : "")}>
                {target}
              </div>
            )}
          </div>
        ))}
      </div>
      {children}
      <section
        className="opt-candidates"
        aria-label={isLattice ? "Ranked trials" : "Top champions"}
        data-tour="optimize-candidates"
      >
        <div className={panelClassName({ className: "opt-champ-table" })}>
          <div className="opt-champ-row opt-champ-hdr ui-label">
            <span>Candidate</span>
            <span>Found</span>
            <span>Natural RTP</span>
            <span>Hit rate</span>
            <span>Edits</span>
            <span>Loss</span>
            <span />
          </div>
          {rows.map((row, i) => {
            const rtp = kpi.rtp(metricsToRtpPct(row.metrics));
            const hit = kpi.hit(metricsToHitPct(row.metrics));
            return (
              <button
                type="button"
                key={row.id}
                className="opt-champ-row studio-fit-row-trigger"
                data-rank={i + 1}
                data-selected={row.selected || undefined}
                aria-pressed={row.selected}
                onClick={() => {
                  row.select();
                  emitTourEvent({ type: "optimize:candidate" });
                  setInspectorMode("candidate");
                  openInspector();
                }}
              >
                <span className="opt-rank-id">
                  <Chip>{rankCode(i)}</Chip>
                  <span>
                    {row.name}{" "}
                    <span className="ui-label opt-phone-detail">
                      {rtp} RTP · {hit} hits · {row.edits} edits
                    </span>
                  </span>
                </span>
                <span className="opt-muted">{row.found}</span>
                <span>{rtp}</span>
                <span>{hit}</span>
                <span>{row.edits || "—"}</span>
                <b>{row.loss.toFixed(3)}</b>
                <span className="opt-loss-bar">
                  <i
                    style={{
                      width: (maxLoss ? (row.loss / maxLoss) * 100 : 0) + "%",
                    }}
                  />
                </span>
                <span aria-hidden="true" className="opt-phone-detail">
                  ›
                </span>
              </button>
            );
          })}
          {baseline && (
            <div className="opt-champ-row">
              <span className="opt-rank-id">
                <Chip>0</Chip>
                <span>
                  Baseline
                  <span className="ui-label opt-phone-detail">
                    {kpi.rtp(metricsToRtpPct(baseline))} RTP ·{" "}
                    {kpi.hit(metricsToHitPct(baseline))} hits
                  </span>
                </span>
              </span>
              <span className="opt-muted">current draft</span>
              <span>{kpi.rtp(metricsToRtpPct(baseline))}</span>
              <span>{kpi.hit(metricsToHitPct(baseline))}</span>
              <span>—</span>
              <b>{baselineLoss.toFixed(3)}</b>
              <span className="opt-loss-bar">
                <i
                  style={{
                    width: (maxLoss ? (baselineLoss / maxLoss) * 100 : 0) + "%",
                  }}
                />
              </span>
            </div>
          )}
          {!baseline && !rows.length && (
            <p className="opt-empty">
              Run a search to compare candidates with the current draft.
            </p>
          )}
          <div className="opt-panel-foot">
            <span>{activePresetLabel}</span>
            {isLattice ? (
              <>
                <span>Breadth-first neighborhood · local 1–2 step changes</span>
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
                    <span
                      className="opt-foot-good"
                      title="Holdout verification on independent rounds"
                    >
                      ✓ Verified on{" "}
                      {(
                        activeGeneticReport?.comparison.report.holdoutRounds ??
                        geneticConfig.holdoutRounds
                      ).toLocaleString("en-US")}{" "}
                      independent rounds
                      {eligibleNote ? ` (${eligibleNote})` : ""}
                    </span>
                    <span className="opt-muted">
                      {diag.length > 0
                        ? `${diag.map((p) => p.label).join(" · ")} · `
                        : ""}
                      {rtpCi ? `±${rtpCi.halfPp.toFixed(1)}pp RTP · ` : ""}±
                      {hitCi.halfPp.toFixed(1)}pp hit
                    </span>
                  </>
                );
              })()
            ) : activeGeneticReport &&
              activeGeneticReport.ranking.length === 0 ? (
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
                        : holdoutBase?.excluded &&
                            holdoutBase.eligibleRounds === 0
                          ? `Excluded ${holdoutBase.excluded.toLocaleString("en-US")} · no pool-eligible rounds`
                          : "No candidates passed verification"}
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
                  Top {geneticConfig.holdoutTopK} finalists will verify on{" "}
                  {(
                    geneticConfig.targetStop?.confirmRounds ??
                    geneticConfig.holdoutRounds
                  ).toLocaleString("en-US")}{" "}
                  independent rounds before Apply
                </span>
                <span className="opt-muted">Training preview</span>
              </>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
