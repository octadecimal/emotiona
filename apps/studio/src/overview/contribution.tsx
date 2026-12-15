import { useId } from "react";
import { percent, points, share } from "./format";
import type { OverviewRun } from "./types";

const colors = [
  "#60e4c7",
  "#5ebef2",
  "#6789fd",
  "#a18aff",
  "#ed91ce",
  "#ffbd7d",
];

function contributionGroups(run: OverviewRun) {
  if (run.exactReturns)
    return run.buckets
      .filter((bucket) => bucket.payout > 0)
      .map(({ label, retainedPayout }) => ({
        label,
        payoutTotal: retainedPayout ?? 0,
      }));
  const individual = run.buckets.filter(
    (bucket) => bucket.payout > 0 && bucket.payout < 20,
  );
  const groups = individual.map((bucket) => ({
    label: bucket.label,
    payoutTotal: bucket.payout * bucket.retainedCount,
  }));
  if (run.buckets.some((bucket) => bucket.payout >= 20)) {
    groups.push({
      label: "20×+",
      payoutTotal: run.buckets.reduce(
        (sum, bucket) =>
          sum +
          (bucket.payout >= 20 ? bucket.payout * bucket.retainedCount : 0),
        0,
      ),
    });
  }
  return groups;
}

export function Contribution({ run }: { run: OverviewRun }) {
  const heading = useId();
  const groups = contributionGroups(run);
  const payoutTotal = groups.reduce((sum, group) => sum + group.payoutTotal, 0);
  let arcStart = 0;

  return (
    <section
      className="overview-panel overview-contribution"
      aria-labelledby={heading}
    >
      <h2 id={heading}>RTP contribution</h2>
      <p className="overview-caption">Retained return by payout range</p>
      <div className="overview-ring">
        <svg viewBox="0 0 208 208" aria-hidden="true">
          <circle
            cx="104"
            cy="104"
            r="88"
            stroke="var(--color-line)"
            strokeWidth="24"
            fill="none"
          />
          {payoutTotal > 0 &&
            groups.map((group, index) => {
              const length = (100 * group.payoutTotal) / payoutTotal;
              const start = arcStart;
              arcStart += length;
              const gap = length === 100 ? 0 : Math.min(0.55, length * 0.1);
              return (
                length > 0 && (
                  <circle
                    key={group.label}
                    cx="104"
                    cy="104"
                    r="88"
                    pathLength="100"
                    fill="none"
                    stroke={colors[index % colors.length]}
                    strokeWidth="24"
                    strokeDasharray={`${length - gap} ${100 - length + gap}`}
                    strokeDashoffset={-start}
                    transform="rotate(-90 104 104)"
                  />
                )
              );
            })}
        </svg>
        <div className="overview-ring-label">
          <strong>{percent(run.retained.rtpPercent)}</strong>
          <span>Total RTP</span>
        </div>
      </div>
      <dl className="overview-contribution-key">
        {groups.map((group, index) => (
          <div key={group.label}>
            <dt>
              <span
                aria-hidden="true"
                style={{ backgroundColor: colors[index % colors.length] }}
              />
              {group.label}
            </dt>
            <dd>{points(share(group.payoutTotal, run.retained.count))}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
