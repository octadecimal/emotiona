import { useId } from "react";
import { count, percent, shareLabel } from "./format";
import type { OverviewHistory } from "./types";

const width = 600;
const height = 180;

export function convergenceCheckpoints(
  payouts: readonly number[],
  interval: number,
  stakeUnits = 1,
) {
  let payoutTotal = 0;
  const values = new Map<number, number>();
  for (const [index, payout] of payouts.entries()) {
    payoutTotal += payout;
    const sample = index + 1;
    if (sample === 1 || sample % interval === 0 || sample === payouts.length) {
      values.set(
        sample,
        stakeUnits === 1
          ? (100 * payoutTotal) / sample
          : payoutTotal / (sample * (stakeUnits / 100)),
      );
    }
  }
  return values;
}

function ConvergenceData({ history }: { history: OverviewHistory }) {
  const caption = useId();
  const sampleCount = Math.max(
    history.candidatePayouts.length,
    history.shuffledRetainedPayouts.length,
  );
  const interval = Math.max(1, Math.ceil(sampleCount / 60));
  const candidates = convergenceCheckpoints(
    history.candidatePayouts,
    interval,
    history.stakeUnits,
  );
  const retained = convergenceCheckpoints(
    history.shuffledRetainedPayouts,
    interval,
    history.stakeUnits,
  );
  const samples = Array.from(
    new Set([...candidates.keys(), ...retained.keys()]),
  ).sort((a, b) => a - b);
  const peak = Math.max(10, ...candidates.values(), ...retained.values());
  const axisStep = 10 ** Math.floor(Math.log10(peak / 2));
  const limit = axisStep * Math.ceil(peak / axisStep);
  const plotX = (sample: number) =>
    ((sample - 1) / Math.max(1, sampleCount - 1)) * width;
  const plotY = (rtp: number) => height * (1 - rtp / limit);
  const lines = [
    { name: "Candidates", className: "overview-candidate", values: candidates },
    { name: "Retained", className: "overview-retained", values: retained },
  ];
  const ticks = [limit, 0.75 * limit, 0.5 * limit, 0.25 * limit, 0];

  return (
    <>
      <div
        className="overview-plot overview-convergence-plot"
        aria-hidden="true"
      >
        <div className="overview-gridlines">
          {ticks.map((value) => (
            <div
              className="overview-gridline"
              key={value}
              style={{ bottom: `${(100 * value) / limit}%` }}
            >
              <span>{shareLabel(value)}</span>
            </div>
          ))}
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
          {lines.map(({ name, className, values }) => (
            <g key={name} className={className}>
              <polyline
                points={Array.from(
                  values,
                  ([sample, value]) => `${plotX(sample)},${plotY(value)}`,
                ).join(" ")}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
              {Array.from(values, ([sample, value]) => (
                <path
                  key={sample}
                  d={`M ${plotX(sample)} ${plotY(value)} h 0.01`}
                  stroke="currentColor"
                  strokeWidth="4"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </g>
          ))}
        </svg>
        <div className="overview-convergence-axis">
          <span>1</span>
          <span>Samples</span>
          <span>{count(sampleCount)}</span>
        </div>
      </div>
      <details className="overview-details">
        <summary>Convergence data</summary>
        {interval > 1 && (
          <p className="overview-caption">Running RTP at plotted checkpoints</p>
        )}
        <div
          className="overview-table-scroll"
          tabIndex={0}
          role="region"
          aria-labelledby={caption}
        >
          <table className="overview-table">
            <caption id={caption} className="overview-visually-hidden">
              Convergence data
            </caption>
            <thead>
              <tr>
                <th scope="col">Samples</th>
                <th scope="col">Candidate RTP</th>
                <th scope="col">Retained RTP</th>
              </tr>
            </thead>
            <tbody>
              {samples.map((sample) => (
                <tr key={sample}>
                  <th scope="row">{count(sample)}</th>
                  <td>
                    {candidates.has(sample)
                      ? percent(candidates.get(sample) ?? null)
                      : "—"}
                  </td>
                  <td>
                    {retained.has(sample)
                      ? percent(retained.get(sample) ?? null)
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

export function Convergence({
  history,
}: {
  history: OverviewHistory | undefined;
}) {
  const heading = useId();
  const hasSamples =
    history &&
    (history.candidatePayouts.length > 0 ||
      history.shuffledRetainedPayouts.length > 0);
  return (
    <section
      className="overview-panel overview-convergence"
      aria-labelledby={heading}
    >
      <h2 id={heading}>RTP convergence</h2>
      {hasSamples ? (
        <>
          {history.description && (
            <p className="overview-caption">{history.description}</p>
          )}
          <div className="overview-legend">
            <span className="overview-key overview-line-key overview-candidate">
              Candidate draw order
            </span>
            <span className="overview-key overview-line-key overview-retained">
              Shuffled retained sampling order
            </span>
          </div>
          <ConvergenceData history={history} />
        </>
      ) : (
        <p className="overview-caption">Sampling history unavailable.</p>
      )}
    </section>
  );
}
