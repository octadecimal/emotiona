import { count, percent, points, times } from "../overview/format";
import type { PayoutDraft, PayoutDraftView } from "./payout-draft";
import { bucketColors, oddsText } from "./payout-editor-values";
import { BUCKETS } from "./payout-projections";
import { PAYOUTS } from "./service";
import { bucketLabels } from "./targets-sheet";

export function contributionPoints(view: PayoutDraftView) {
  const retained = view.projection.retained;
  return BUCKETS.map((bucket) =>
    retained && retained.count > 0
      ? (100 * retained.counts[bucket] * PAYOUTS[bucket]) / retained.count
      : null,
  );
}

function contributionRing(contributions: readonly (number | null)[]) {
  const total = contributions.reduce<number>(
    (sum, value) => sum + (value ?? 0),
    0,
  );
  if (total === 0) return undefined;
  const high = contributions
    .slice(6)
    .reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const stops: string[] = [];
  let start = 0;
  for (const bucket of [1, 2, 3, 4, 5, 6] as const) {
    const share =
      (100 * (bucket === 6 ? high : (contributions[bucket] ?? 0))) / total;
    if (share === 0) continue;
    const end = start + share;
    const gap = Math.min(0.48, share / 5);
    stops.push(
      `${bucketColors[bucket]} ${start}% ${end - gap}%`,
      `var(--color-line) ${end - gap}% ${end}%`,
    );
    start = end;
  }
  return `conic-gradient(${stops.join(", ")})`;
}

export function drawEstimate(view: PayoutDraftView) {
  const estimate = view.projection.supply.estimatedDraws;
  return estimate === null ? "Unavailable" : count(BigInt(estimate));
}

export function PayoutEditorSummary({
  draft,
  view,
  contributions,
  headingId,
}: {
  draft: PayoutDraft;
  view: PayoutDraftView;
  contributions: readonly (number | null)[];
  headingId: string;
}) {
  const { retained, supply, candidateRtpPercent } = view.projection;
  const retainedRtp = retained?.rtpPercent ?? null;
  const target = draft.opening.rtpPercent;
  const delta = retainedRtp === null ? null : retainedRtp - target;
  const plannedMiss = retained !== null && retained.misses.length > 0;
  const invalidTotals = view.issues.length > 0;
  const limiting = supply.limitingBucket;
  const quota = limiting === null ? undefined : view.quotas?.[limiting];
  const summary = [
    ["Expected candidate RTP", percent(candidateRtpPercent)],
    ["Retained hit rate", percent(retained?.hitPercent ?? null)],
    ["Volatility (σ)", times(retained?.sigma ?? null)],
    ["Estimated draws", drawEstimate(view)],
  ];

  return (
    <aside className="payout-card payout-summary" aria-labelledby={headingId}>
      <div className="payout-card-heading">
        <h2 id={headingId}>Planned return</h2>
        <span>If all quotas fill</span>
      </div>
      <div>
        <div
          className="payout-ring"
          style={{ backgroundImage: contributionRing(contributions) }}
        >
          <div>
            <strong>{percent(retainedRtp)}</strong>
            <span>Retained RTP</span>
          </div>
        </div>
        <p
          className={
            plannedMiss ? "payout-target payout-warning" : "payout-target"
          }
        >
          {invalidTotals
            ? "Provisional · check payout fields"
            : delta === null
              ? "Retained RTP unavailable"
              : Math.abs(delta) < 0.005
                ? `On RTP target · ${percent(target)}`
                : `${delta > 0 ? "+" : "−"}${points(Math.abs(delta))} vs ${percent(target)} target`}
        </p>
      </div>
      <div>
        <dl className="payout-summary-metrics">
          {summary.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="payout-estimate-note">
          {supply.status === "estimated" &&
          limiting !== null &&
          quota !== undefined ? (
            <>
              <strong>{bucketLabels[limiting]}</strong> is the limiting bucket.{" "}
              {count(Number(quota))} ÷ {oddsText(view.odds[limiting])}% ≈{" "}
              {drawEstimate(view)} draws.
              {BigInt(supply.estimatedDraws) > draft.opening.budget && (
                <strong className="payout-warning">
                  {" "}
                  Above the {count(draft.opening.budget)}-draw budget.
                </strong>
              )}
            </>
          ) : supply.status === "unsupplied" || supply.status === "overflow" ? (
            <>
              The {bucketLabels[supply.limitingBucket]} bucket{" "}
              {supply.status === "unsupplied"
                ? "has a quota but no draw odds."
                : "needs more draws than Studio can estimate."}
            </>
          ) : (
            "Complete the odds and quotas to see the estimate."
          )}
        </div>
        {plannedMiss && retained && (
          <p className="payout-warning payout-estimate-note">
            Projected targets missed:{" "}
            {retained.misses
              .map(
                (miss) =>
                  ({
                    rtp: "RTP",
                    hitRate: "hit rate",
                    volatility: "volatility",
                  })[miss],
              )
              .join(", ")}
            .
          </p>
        )}
      </div>
      <details className="payout-definition">
        <summary>How the math works</summary>
        <p>
          Expected candidate RTP weights payouts by draw odds. Retained RTP
          weights them by quota share. The ring shows each bucket’s retained RTP
          contribution, with 20× and higher grouped together.
        </p>
        <p>
          The draw estimate rounds up the largest quota divided by its
          probability. It levels off once a different bucket needs more draws.
          Actual draws vary.
        </p>
      </details>
    </aside>
  );
}
