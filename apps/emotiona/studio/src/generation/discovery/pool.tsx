import { Button } from "@slotbench/ui/button";
import { useState } from "react";
import { maximumReturnLabels } from "../../round-contract/maximum-return";
import { multiplier } from "../../model/live-mix-display";
import type { GenerationReport } from "../../runs/report";
import { pageSize, percent } from "./format";

export function PoolSummary({ report }: { report: GenerationReport }) {
  const evidence = report.maximumReturn;
  const totalBuckets = report.groups.reduce(
    (sum, group) => sum + group.buckets.length,
    0,
  );
  const saturatedBuckets = report.groups.reduce(
    (sum, group) => sum + group.saturatedCount,
    0,
  );
  return (
    <dl className="studio-mix-kpis generation-metrics">
      <div>
        <dt>Retained seeds</dt>
        <dd>{report.retained.toLocaleString()}</dd>
      </div>
      {report.retentionPolicy === "per-bucket" && (
        <>
          <div>
            <dt>Retained limit</dt>
            <dd>{report.maxRetained.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Saturated buckets</dt>
            <dd>
              {saturatedBuckets.toLocaleString()} /{" "}
              {totalBuckets.toLocaleString()}
            </dd>
          </div>
        </>
      )}
      {report.unclassifiedAttempts > 0 && (
        <div>
          <dt>Unclassified attempts</dt>
          <dd>{report.unclassifiedAttempts.toLocaleString()}</dd>
        </div>
      )}
      <div>
        <dt>Assigned RTP</dt>
        <dd>{percent.format(report.assignedRtp)}%</dd>
      </div>
      <div>
        <dt>Missing probability</dt>
        <dd>{percent.format(report.missingProbability)}%</dd>
      </div>
      <div>
        <dt>Missing payouts</dt>
        <dd>{report.missingKeys}</dd>
      </div>
      <div>
        <dt>Diversity shortfalls</dt>
        <dd>{report.shortfalls.length}</dd>
      </div>
      {evidence && (
        <>
          <div>
            <dt>Maximum return policy</dt>
            <dd>{maximumReturnLabels[evidence.policy.kind]}</dd>
          </div>
          <div>
            <dt>Observed raw maximum</dt>
            <dd>
              {evidence.rawMaximum === null
                ? "—"
                : multiplier(evidence.rawMaximum)}
            </dd>
          </div>
          <div>
            <dt>Observed credited maximum</dt>
            <dd>
              {evidence.creditedMaximum === null
                ? "—"
                : multiplier(evidence.creditedMaximum)}
            </dd>
          </div>
          <div>
            <dt>At or above threshold</dt>
            <dd>{evidence.atOrAboveLimit.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Clipped rounds</dt>
            <dd>{evidence.clipped.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Excluded rounds</dt>
            <dd>{evidence.excluded.toLocaleString()}</dd>
          </div>
        </>
      )}
    </dl>
  );
}

export function Pages({
  page,
  count,
  onPage,
}: {
  page: number;
  count: number;
  onPage: (page: number) => void;
}) {
  if (count <= 1) return null;
  return (
    <div className="studio-preview-actions generation-actions">
      <Button
        type="button"
        variant="secondary"
        wrap
        onClick={() => onPage(page - 1)}
        disabled={page === 0}
      >
        Previous
      </Button>
      <span>
        {page + 1} / {count}
      </span>
      <Button
        type="button"
        variant="secondary"
        wrap
        onClick={() => onPage(page + 1)}
        disabled={page + 1 >= count}
      >
        Next
      </Button>
    </div>
  );
}

export function ExactOutcomes({
  group,
  shade,
  weightedPayouts,
  dirtyPayout,
  onInspectPayout,
}: {
  group: GenerationReport["groups"][number];
  shade: string;
  weightedPayouts?: ReadonlySet<string> | undefined;
  dirtyPayout?: string | null | undefined;
  onInspectPayout?: ((groupId: string, payout: bigint) => void) | undefined;
}) {
  const [page, setPage] = useState(0);
  const start = page * pageSize;
  const subLabel =
    group.retentionCap !== undefined
      ? "Seeds retained / retention cap"
      : group.minimum > 0
        ? "Replay count / seed quota"
        : "Seeds retained";

  return (
    <div className="generation-inspect-section">
      <h4>Exact payouts</h4>
      <p className="generation-inspect-sub">{subLabel}</p>
      <ul className="generation-exact-list">
        {group.buckets
          .slice(start, start + pageSize)
          .map(
            ({ payout, probability, diversity, retentionCap, saturated }) => {
              const payoutKey = payout.toString();
              const denominator =
                retentionCap !== undefined && retentionCap > 0
                  ? retentionCap
                  : group.minimum > 0
                    ? group.minimum
                    : Math.max(1, group.retained);
              const fillPct = Math.min(
                100,
                Math.max(0, (diversity.distinctSeeds / denominator) * 100),
              );
              const canInspect =
                Boolean(onInspectPayout) && diversity.distinctSeeds > 0;
              const isDirty = dirtyPayout === payoutKey;
              const isWeighted = weightedPayouts?.has(payoutKey) ?? false;
              return (
                <li key={payoutKey}>
                  <button
                    type="button"
                    className="generation-wpayout"
                    disabled={!canInspect}
                    onClick={() => {
                      if (canInspect && onInspectPayout) {
                        onInspectPayout(group.id, payout);
                      }
                    }}
                  >
                    <span className="generation-wtop">
                      <b>
                        {multiplier(payout)}
                        {saturated && (
                          <>
                            {" "}
                            <span className="generation-saturated-badge">
                              Saturated
                            </span>
                          </>
                        )}
                      </b>
                      <span className="generation-wcount">
                        {diversity.distinctSeeds.toLocaleString()}
                        {retentionCap !== undefined
                          ? ` / ${retentionCap.toLocaleString()} cap`
                          : group.minimum > 0
                            ? ` / ${group.minimum.toLocaleString()}`
                            : ""}
                      </span>
                      {canInspect && (
                        <span
                          className="generation-wchevron"
                          aria-hidden="true"
                        >
                          ›
                        </span>
                      )}
                    </span>
                    <span
                      className="generation-mini generation-wpayout-bar"
                      aria-hidden="true"
                    >
                      <i style={{ width: `${fillPct}%`, background: shade }} />
                    </span>
                    {isDirty ? (
                      <small className="generation-gold">Unsaved mix</small>
                    ) : isWeighted ? (
                      <small className="generation-green">Weighted</small>
                    ) : null}
                    <small className="generation-exact-meta">
                      {percent.format(probability)}% chance ·{" "}
                      {diversity.grids.toLocaleString()} grids ·{" "}
                      {diversity.patterns.toLocaleString()} patterns ·{" "}
                      {diversity.experiences.toLocaleString()} experiences
                    </small>
                  </button>
                </li>
              );
            },
          )}
      </ul>
      <small className="generation-whint">
        {onInspectPayout
          ? "Select a payout to edit its pattern weights."
          : "Select a saved result to edit pattern weights."}
      </small>
      <Pages
        page={page}
        count={Math.ceil(group.buckets.length / pageSize)}
        onPage={setPage}
      />
    </div>
  );
}
