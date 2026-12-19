import { maximumReturnLabels } from "../../round-contract/maximum-return";
import { multiplier } from "../../model/live-mix-display";
import { metricsToHitPct, metricsToRtpPct } from "../evolution-timeline";
import { buyBonusSharedFeatureNotice } from "../../fit/fit-candidate";
import { modeLabel } from "../../model/mode-overrides";
import {
  fitEditCount,
  fitGoals,
  fitHit as hit,
  fitRtp as rtp,
  geneticCandidateMetrics,
} from "../../fit/fit-ranking";
import type { FitLosses, FitWeights } from "../../fit/fit-ranking";
import { useKpiPercents } from "../fit-kpi";
import type { LinesDraft } from "../../model/lines-draft";
import { activeWagerMode } from "../../model/wager-modes";
import {
  goalPalette,
  percent,
  shortHash,
  fractionNumber,
  hitInterval,
  policyDiagnostics,
  holdoutRtpCi,
  holdoutHitCi,
} from "./policy";
import type { LatticeReportState, GeneticReportState } from "./policy";
import { CandidateDiffList } from "./candidate-diff";

export function GeneticCandidateInspector({
  draft,
  rankLabel,
  reportState,
  selectedRow,
  weights,
  applying,
  canApply,
  onApply,
  onBack,
}: {
  draft: LinesDraft;
  rankLabel: string;
  reportState: GeneticReportState;
  selectedRow: GeneticReportState["ranking"][number];
  weights: FitWeights;
  applying: boolean;
  canApply: boolean;
  onApply: () => void;
  onBack: () => void;
}) {
  const kpi = useKpiPercents();
  const cand = selectedRow.candidate;
  const metrics = geneticCandidateMetrics(cand);
  const baseMetrics =
    reportState.comparison.report.baseline ??
    reportState.comparison.report.baselineTraining;
  const verified = reportState.comparison.report.holdoutVerified;
  const rtpCi = holdoutRtpCi(cand.holdoutConfidence);
  const hitCi = holdoutHitCi(cand.holdoutConfidence, metrics);
  const totalLoss = fractionNumber(selectedRow.loss);
  const policy =
    reportState.comparison.report.maximumReturnPolicy ??
    draft.maximumReturnPolicy;
  const diagnostics = policyDiagnostics(metrics);
  const requiredPayout =
    reportState.comparison.settings.constraints?.requiredPayouts[0];
  const eligibleRatio =
    metrics.eligibleRounds !== undefined &&
    metrics.eligibleRounds < metrics.rounds
      ? `${metrics.eligibleRounds.toLocaleString("en-US")}/${metrics.rounds.toLocaleString("en-US")} eligible`
      : undefined;

  return (
    <>
      <div className="opt-cand-hero">
        <div className="opt-cand-hero-top">
          <strong>
            Champion {rankLabel} ·{" "}
            {verified
              ? "Holdout verified"
              : `Gen ${cand.firstGeneration} (training)`}
          </strong>
          <span className="opt-hash-pill">
            {reportState.preview
              ? `${shortHash(cand.snapshotHash)} ✓`
              : "Verifying…"}
          </span>
        </div>
        <small className="opt-muted">
          {verified
            ? `${reportState.comparison.report.holdoutRounds.toLocaleString("en-US")} fresh holdout rounds · canonical hash verified`
            : `${reportState.comparison.report.trainingRounds} shared training rounds`}
        </small>
        {(policy || diagnostics.length > 0) && (
          <div className="opt-policy-row">
            {policy && (
              <span className="opt-policy-pill">
                {maximumReturnLabels[policy.kind]}
              </span>
            )}
            {diagnostics.map((pill) => (
              <span
                key={pill.key}
                className={`opt-policy-pill is-${pill.tone}`}
              >
                {pill.label}
              </span>
            ))}
            {Boolean(
              metrics.overLimit && metrics.overLimit > 0 && metrics.maxPayout,
            ) && (
              <span className="opt-policy-pill">
                Max {multiplier(BigInt(metrics.maxPayout ?? "0"))}
              </span>
            )}
          </div>
        )}
        {requiredPayout !== undefined && (
          <small className="opt-gold">
            Required payout · {multiplier(BigInt(requiredPayout))} must appear
            in the sample.
          </small>
        )}
        <div className="opt-cand-stats">
          <div className="opt-cand-stat">
            <span>{verified ? "Holdout RTP (95% CI)" : "Training RTP"}</span>
            <b className="opt-green">
              {baseMetrics
                ? `${kpi.oneDecimal(metricsToRtpPct(baseMetrics))} → `
                : ""}
              {kpi.oneDecimal(metricsToRtpPct(metrics))}
            </b>
            <small>
              {rtpCi
                ? `${rtpCi.range} (±${rtpCi.halfPp.toFixed(1)}pp)`
                : eligibleRatio
                  ? `${eligibleRatio} rounds`
                  : `${metrics.rounds.toLocaleString("en-US")} rounds`}
            </small>
          </div>
          <div className="opt-cand-stat">
            <span>{verified ? "Holdout Hit (95% CI)" : "Training Hit"}</span>
            <b className="opt-cyan">
              {baseMetrics
                ? `${kpi.oneDecimal(metricsToHitPct(baseMetrics))} → `
                : ""}
              {kpi.oneDecimal(metricsToHitPct(metrics))}
            </b>
            <small>
              {hitCi.range} (±{hitCi.halfPp.toFixed(1)}pp)
            </small>
          </div>
        </div>
      </div>

      {reportState.problem && (
        <p className="opt-disclosure-note" role="alert">
          {reportState.problem}
        </p>
      )}

      <div
        className="opt-rail-sec"
        role="region"
        aria-label="Candidate changes"
      >
        <h3>
          Verified parameter diff{" "}
          <span className="opt-green">
            {cand.editCount} {cand.editCount === 1 ? "edit" : "edits"}
          </span>
        </h3>
        <CandidateDiffList
          original={draft}
          preview={reportState.preview}
          geneticEdits={cand.edits}
        />
      </div>

      <div className="opt-rail-sec">
        <h3>
          Priority loss ·{" "}
          <span className="opt-green">{totalLoss.toFixed(3)}</span>
        </h3>
        <LossBreakdownBars losses={selectedRow.losses} weights={weights} />
      </div>

      {(() => {
        const sharedModes = buyBonusSharedFeatureNotice(draft, cand.edits);
        const activeWager = activeWagerMode(draft);
        if (!sharedModes || activeWager?.kind !== "buy-bonus") return null;
        return (
          <p
            className="opt-disclosure-note"
            role="note"
            data-shared-feature-notice="true"
          >
            Shared feature mechanics: applying these edits also updates{" "}
            {modeLabel(draft, activeWager.featureModeId)} used by{" "}
            {sharedModes.join(", ")}.
          </p>
        );
      })()}

      <div style={{ display: "grid", gap: "6px" }}>
        <button
          type="button"
          className="studio-preview-primary"
          data-tour="optimize-apply"
          style={{ width: "100%", minHeight: "34px" }}
          disabled={!canApply}
          onClick={onApply}
        >
          {applying
            ? "Applying…"
            : reportState.preview
              ? `Apply Champion ${rankLabel}`
              : "Verifying canonical hash…"}
        </button>
        <button
          type="button"
          className="studio-preview-outline"
          style={{ width: "100%" }}
          onClick={onBack}
        >
          Edit search tuning
        </button>
      </div>
    </>
  );
}

export function LatticeCandidateInspector({
  draft,
  rankLabel,
  reportState,
  selectedRow,
  weights,
  applying,
  canApply,
  onApply,
  onBack,
}: {
  draft: LinesDraft;
  rankLabel: string;
  reportState: LatticeReportState;
  selectedRow: LatticeReportState["ranking"][number];
  weights: FitWeights;
  applying: boolean;
  canApply: boolean;
  onApply: () => void;
  onBack: () => void;
}) {
  const cand = selectedRow.candidate;
  const baseMetrics = reportState.comparison.report.baseline;
  const hitCi = hitInterval(cand.metrics);
  const totalLoss = fractionNumber(selectedRow.loss);
  const editCount = fitEditCount(
    cand,
    reportState.comparison.scoring.usesVariants,
  );

  const requiredPayout =
    reportState.comparison.settings.constraints?.requiredPayouts[0];

  return (
    <>
      <div className="opt-cand-hero">
        <div className="opt-cand-hero-top">
          <strong>Candidate {cand.iteration} · Lattice</strong>
          <span className="opt-hash-pill">
            {reportState.preview
              ? `${shortHash(cand.snapshotHash)} ✓`
              : "Verifying…"}
          </span>
        </div>
        <small className="opt-muted">
          {reportState.comparison.report.rounds} shared rounds ·{" "}
          {reportState.comparison.report.method}
        </small>
        {requiredPayout !== undefined && (
          <small className="opt-gold">
            Required payout · {multiplier(BigInt(requiredPayout))} must appear
            in the sample.
          </small>
        )}
        <div className="opt-cand-stats">
          <div className="opt-cand-stat">
            <span>Natural RTP</span>
            <b className="opt-green">
              {baseMetrics ? `${percent(rtp(baseMetrics))} → ` : ""}
              {percent(rtp(cand.metrics))}
            </b>
            <small>{reportState.comparison.report.rounds} rounds</small>
          </div>
          <div className="opt-cand-stat">
            <span>Natural Hit (95% CI)</span>
            <b className="opt-cyan">
              {baseMetrics ? `${percent(hit(baseMetrics))} → ` : ""}
              {percent(hit(cand.metrics))}
            </b>
            <small>{hitCi.range}</small>
          </div>
        </div>
      </div>

      {reportState.problem && (
        <p className="opt-disclosure-note" role="alert">
          {reportState.problem}
        </p>
      )}

      <div
        className="opt-rail-sec"
        role="region"
        aria-label="Candidate changes"
      >
        <h3>
          Verified parameter diff{" "}
          <span className="opt-green">
            {editCount} {editCount === 1 ? "edit" : "edits"}
          </span>
        </h3>
        <CandidateDiffList
          original={draft}
          preview={reportState.preview}
          latticeCandidate={cand}
          latticeVariants={reportState.comparison.settings.variants}
        />
      </div>

      <div className="opt-rail-sec">
        <h3>
          Priority loss ·{" "}
          <span className="opt-green">{totalLoss.toFixed(3)}</span>
        </h3>
        <LossBreakdownBars losses={selectedRow.losses} weights={weights} />
      </div>

      <div style={{ display: "grid", gap: "6px" }}>
        <button
          type="button"
          className="studio-preview-primary"
          data-tour="optimize-apply"
          style={{ width: "100%", minHeight: "34px" }}
          disabled={!canApply}
          onClick={onApply}
        >
          {applying
            ? "Applying…"
            : reportState.preview
              ? `Apply Candidate ${rankLabel}`
              : "Verifying canonical hash…"}
        </button>
        <button
          type="button"
          className="studio-preview-outline"
          style={{ width: "100%" }}
          onClick={onBack}
        >
          Edit search tuning
        </button>
      </div>
    </>
  );
}

function LossBreakdownBars({
  losses,
  weights,
}: {
  losses: FitLosses;
  weights: FitWeights;
}) {
  return (
    <div className="opt-loss-bars">
      {fitGoals.map((goal) => {
        const lossVal = losses[goal.key];
        const numeric = lossVal === null ? 0 : fractionNumber(lossVal);
        const pct = Math.min(100, numeric * 140);
        return (
          <div key={goal.key} className="opt-lbar-row">
            <div className="opt-lbar-top">
              <span>
                {goal.label} (wt {weights[goal.key]})
              </span>
              <b>{lossVal === null ? "—" : numeric.toFixed(3)}</b>
            </div>
            <div className="opt-lbar-track">
              <i
                style={{
                  width: `${pct.toFixed(0)}%`,
                  background: goalPalette[goal.key],
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
