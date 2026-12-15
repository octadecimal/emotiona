import type { SearchGeneration } from "../targets/service";

const percentage = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

export function FitnessChart({
  history,
  maxGeneration,
}: {
  history: readonly SearchGeneration[];
  maxGeneration: number;
}) {
  const baseline = history[0]?.candidate.score ?? 0;
  const floor = Math.max(0, (Math.floor(baseline * 10) - 1) / 10);
  const points = history.map(({ generation, candidate }) => ({
    x: (generation / maxGeneration) * 100,
    y:
      100 *
      (1 - Math.max(0, Math.min(1, (candidate.score - floor) / (1 - floor)))),
  }));
  const last = points.at(-1);
  return (
    <figure className="optimize-chart">
      <figcaption>
        <span aria-hidden="true" /> Best supply efficiency by generation
      </figcaption>
      <div className="optimize-chart-body" aria-hidden="true">
        <div className="optimize-axis-y">
          <span>100%</span>
          <span>{percentage.format((1 + floor) / 2)}</span>
          <span>{percentage.format(floor)}</span>
        </div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <path
            className="optimize-gridlines"
            d="M 0 0 H 100 M 0 50 H 100 M 0 100 H 100"
            vectorEffect="non-scaling-stroke"
          />
          <polyline
            className="optimize-fitness-line"
            points={points.map(({ x, y }) => `${x},${y}`).join(" ")}
            vectorEffect="non-scaling-stroke"
          />
          {last && (
            <path
              className="optimize-fitness-line"
              d={`M ${last.x} ${last.y} h .001`}
              strokeLinecap="round"
              strokeWidth="7"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <div className="optimize-axis-x">
          <span>0</span>
          <span>Generation {maxGeneration}</span>
        </div>
      </div>
    </figure>
  );
}
