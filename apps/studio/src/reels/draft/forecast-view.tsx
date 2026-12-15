import {
  formatFraction,
  fraction,
  parseFraction,
  subtractFractions,
} from "../../symbols/exact";
import type { ReelForecast } from "./wire";

const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 6 });
const integer = new Intl.NumberFormat("en");

export function percent(exact: string): string {
  const { numerator, denominator } = parseFraction(exact);
  return `${decimal.format(Number(numerator) / Number(denominator))}%`;
}

export interface ForecastSnapshot {
  readonly identity: string;
  readonly forecast: ReelForecast;
  readonly source: string;
}

export function ForecastCard({
  title,
  snapshot,
  pending,
}: {
  title: string;
  snapshot: ForecastSnapshot | undefined;
  pending: string;
}) {
  const forecast = snapshot?.forecast;
  return (
    <section className="reel-draft-card reel-draft-forecast" aria-label={title}>
      <h3>{title}</h3>
      {snapshot && forecast ? (
        <>
          <p className="reel-draft-muted">
            {snapshot.source} ·{" "}
            {forecast.method === "exact"
              ? "Exact joint forecast"
              : `Estimated joint forecast · ${integer.format(forecast.sampleSize)} samples`}
          </p>
          <dl className="reel-draft-metrics">
            <div>
              <dt>Exact RTP</dt>
              <dd title={forecast.expectedRtp}>
                {percent(forecast.expectedRtp)}
              </dd>
            </div>
            <div>
              <dt>
                {forecast.method === "estimated"
                  ? "Estimated hit rate"
                  : "Hit rate"}
              </dt>
              <dd title={forecast.hitRate}>{percent(forecast.hitRate)}</dd>
            </div>
            {forecast.multiLineHitRate !== null && (
              <div>
                <dt>
                  {forecast.method === "estimated"
                    ? "Estimated multi-line hits"
                    : "Multi-line hits"}
                </dt>
                <dd title={forecast.multiLineHitRate}>
                  {percent(forecast.multiLineHitRate)}
                </dd>
              </div>
            )}
          </dl>
          <details>
            <summary>Payout distribution</summary>
            <div className="reel-draft-table">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Return</th>
                    <th scope="col">Mass</th>
                    <th scope="col">Probability</th>
                  </tr>
                </thead>
                <tbody>
                  {forecast.entries.map(({ key, mass, sparse }) => (
                    <tr key={key}>
                      <th scope="row">{key}×</th>
                      <td>
                        {integer.format(BigInt(mass))} /{" "}
                        {integer.format(BigInt(forecast.denominator))}
                      </td>
                      <td>
                        {percent(
                          formatFraction(
                            fraction(
                              BigInt(mass) * 100n,
                              BigInt(forecast.denominator),
                            ),
                          ),
                        )}
                        {sparse
                          ? " · Sparse"
                          : mass === "0"
                            ? forecast.method === "estimated"
                              ? " · Unseen"
                              : " · Impossible"
                            : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {forecast.unreachableTiers.length > 0 && (
            <p>
              Unreachable tiers{" "}
              {forecast.unreachableTiers
                .map(({ symbolId, count }) => `${symbolId} × ${count}`)
                .join(", ")}
              .
            </p>
          )}
        </>
      ) : (
        <p role="status">{pending}</p>
      )}
    </section>
  );
}

export function ForecastChange({
  baseline,
  current,
}: {
  baseline: ReelForecast;
  current: ReelForecast;
}) {
  const delta = (active: string, prior: string) => {
    const exact = subtractFractions(
      parseFraction(active),
      parseFraction(prior),
    );
    const { numerator, denominator } = exact;
    return `${numerator > 0n ? "+" : ""}${decimal.format(Number(numerator) / Number(denominator))} pp`;
  };
  const approximate =
    baseline.method === "estimated" || current.method === "estimated";
  return (
    <p className="reel-draft-muted">
      Change from baseline · Exact RTP{" "}
      {delta(current.expectedRtp, baseline.expectedRtp)} ·{" "}
      {approximate ? "Estimated hit rate" : "Hit rate"}{" "}
      {delta(current.hitRate, baseline.hitRate)}
      {current.multiLineHitRate !== null &&
        baseline.multiLineHitRate !== null && (
          <>
            {" "}
            · {approximate
              ? "Estimated multi-line hits"
              : "Multi-line hits"}{" "}
            {delta(current.multiLineHitRate, baseline.multiLineHitRate)}
          </>
        )}
    </p>
  );
}
