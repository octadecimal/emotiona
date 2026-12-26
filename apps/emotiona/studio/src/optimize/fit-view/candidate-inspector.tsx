import { Button } from "@slotbench/ui/button";
import { Chip } from "@slotbench/ui/chip";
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
  unlocked,
  presetLabel,
  onBack,
}: {
  draft: LinesDraft;
  rankLabel: string;
  reportState: GeneticReportState;
  selectedRow: GeneticReportState["ranking"][number];
  weights: FitWeights;
  unlocked: number;
  presetLabel: string;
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
        <CandidateHeroHead
          code={rankLabel}
          name={"Champion " + rankLabel}
          sub={`${cand.editCount} of ${unlocked} adjustable values change`}
          chip={
            verified
              ? {
                  text: "✓ Verified",
                  title: `Verified on ${reportState.comparison.report.holdoutRounds.toLocaleString("en-US")} independent holdout rounds`,
                }
              : undefined
          }
        />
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
            <span title="Holdout RTP with 95% confidence interval">
              {verified ? "Verified RTP" : "Training RTP"}
            </span>
            <b>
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
            <span title="Holdout hit rate with 95% confidence interval">
              {verified ? "Verified hit rate" : "Training hit rate"}
            </span>
            <b>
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
        <p className="opt-disclosure-note opt-problem" role="alert">
          {reportState.problem}
        </p>
      )}

      <div
        className="opt-rail-sec"
        role="region"
        aria-label="Candidate changes"
      >
        <CandidateDiffList
          original={draft}
          preview={reportState.preview}
          geneticEdits={cand.edits}
        />
      </div>

      <div className="opt-rail-sec">
        <div className="opt-rail-sec-head">
          <h3 className="ui-eyebrow">Priority loss</h3>
          <span className="opt-rail-sec-count">{totalLoss.toFixed(3)}</span>
        </div>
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

      <CandidateDetails
        hash={reportState.preview ? cand.snapshotHash : undefined}
        rows={[
          [
            "Verification",
            verified
              ? `${reportState.comparison.report.holdoutRounds.toLocaleString("en-US")} independent rounds`
              : "Training preview",
          ],
          [
            "Training",
            `${reportState.comparison.report.trainingRounds.toLocaleString("en-US")} rounds · found Gen ${cand.firstGeneration}`,
          ],
          ["Strategy", `Evolve (genetic) · ${presetLabel}`],
        ]}
      />

      <div>
        <Button
          type="button"
          variant="secondary"
          style={{ width: "100%" }}
          onClick={onBack}
        >
          Edit search tuning
        </Button>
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
  onBack,
}: {
  draft: LinesDraft;
  rankLabel: string;
  reportState: LatticeReportState;
  selectedRow: LatticeReportState["ranking"][number];
  weights: FitWeights;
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
        <CandidateHeroHead
          code={rankLabel}
          name={"Candidate " + rankLabel}
          sub={`${editCount} edits in this trial`}
        />
        {requiredPayout !== undefined && (
          <small className="opt-gold">
            Required payout · {multiplier(BigInt(requiredPayout))} must appear
            in the sample.
          </small>
        )}
        <div className="opt-cand-stats">
          <div className="opt-cand-stat">
            <span>Natural RTP</span>
            <b>
              {baseMetrics ? `${percent(rtp(baseMetrics))} → ` : ""}
              {percent(rtp(cand.metrics))}
            </b>
            <small>{reportState.comparison.report.rounds} rounds</small>
          </div>
          <div className="opt-cand-stat">
            <span title="Natural hit rate with 95% confidence interval">
              Natural hit rate
            </span>
            <b>
              {baseMetrics ? `${percent(hit(baseMetrics))} → ` : ""}
              {percent(hit(cand.metrics))}
            </b>
            <small>{hitCi.range}</small>
          </div>
        </div>
      </div>

      {reportState.problem && (
        <p className="opt-disclosure-note opt-problem" role="alert">
          {reportState.problem}
        </p>
      )}

      <div
        className="opt-rail-sec"
        role="region"
        aria-label="Candidate changes"
      >
        <CandidateDiffList
          original={draft}
          preview={reportState.preview}
          latticeCandidate={cand}
          latticeVariants={reportState.comparison.settings.variants}
        />
      </div>

      <div className="opt-rail-sec">
        <div className="opt-rail-sec-head">
          <h3 className="ui-eyebrow">Priority loss</h3>
          <span className="opt-rail-sec-count">{totalLoss.toFixed(3)}</span>
        </div>
        <LossBreakdownBars losses={selectedRow.losses} weights={weights} />
      </div>

      <CandidateDetails
        hash={reportState.preview ? cand.snapshotHash : undefined}
        rows={[
          [
            "Shared rounds",
            `${reportState.comparison.report.rounds.toLocaleString("en-US")} · ${reportState.comparison.report.method}`,
          ],
          ["Strategy", `Step search · trial ${cand.iteration}`],
        ]}
      />

      <div>
        <Button
          type="button"
          variant="secondary"
          style={{ width: "100%" }}
          onClick={onBack}
        >
          Edit search tuning
        </Button>
      </div>
    </>
  );
}

function CandidateHeroHead({
  code,
  name,
  sub,
  chip,
}: {
  code: string;
  name: string;
  sub: string;
  chip?: { text: string; title: string } | undefined;
}) {
  return (
    <div className="opt-cand-hero-head">
      <span className="opt-cand-hero-badge">{code}</span>
      <div>
        <div className="opt-cand-hero-title">
          <h2 className="ui-heading">{name}</h2>
          {chip && (
            <Chip variant="good" title={chip.title}>
              {chip.text}
            </Chip>
          )}
        </div>
        <div className="opt-cand-hero-sub">{sub}</div>
      </div>
    </div>
  );
}

function CandidateDetails({
  hash,
  rows,
}: {
  hash: string | undefined;
  rows: readonly (readonly [string, string])[];
}) {
  return (
    <details className="opt-knobs-details">
      <summary>Details</summary>
      <dl className="opt-details-dl">
        <div>
          <dt>Canonical hash</dt>
          <dd className="ui-mono" title={hash}>
            {hash ? `${shortHash(hash)} ✓` : "Verifying…"}
          </dd>
        </div>
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </details>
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
