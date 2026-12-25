type SweepChartPoint = {
  readonly index: number;
  readonly label: string;
  readonly value: number;
  readonly halfWidth: number;
};

export function SweepChart({
  label,
  points,
  count,
  selected,
  center,
  target,
  finalMatchesTarget,
  unit,
  onSelect,
}: {
  label: string;
  points: readonly SweepChartPoint[];
  count: number;
  selected: number;
  center: number;
  target: number | undefined;
  finalMatchesTarget: boolean;
  unit: "%" | "×";
  onSelect: (index: number) => void;
}) {
  if (!points.length) return null;
  const values = points.flatMap(({ value, halfWidth }) => [
    value - halfWidth,
    value + halfWidth,
  ]);
  if (target !== undefined) values.push(target);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = (max - min) / 2 || 1;
  const low = min - step / 2;
  const high = max + step / 2;
  const x = (index: number) => ((index + 0.5) / count) * 100;
  const y = (value: number) => ((high - value) / (high - low)) * 100;
  const position = (point: SweepChartPoint, offset = 0) =>
    `${x(point.index)},${y(point.value + offset)}`;
  const ticks =
    target === undefined
      ? [min, (min + max) / 2, max]
      : [min, (min + target) / 2];

  return (
    <div
      className="sweep-chart"
      data-dense={count > 5}
      role="group"
      aria-label={label}
    >
      {ticks
        .filter(
          (tick, index) => ticks.indexOf(tick) === index && tick !== target,
        )
        .map((tick) => (
          <div
            className="sweep-chart-gridline"
            key={tick}
            style={{ top: `${y(tick)}%` }}
          >
            <span>
              {Number(tick.toFixed(2))}
              {unit}
            </span>
          </div>
        ))}
      {target !== undefined && (
        <div className="sweep-chart-target" style={{ top: `${y(target)}%` }}>
          <span>{Number(target.toFixed(2))}%</span>
          <b>
            {finalMatchesTarget ? "Target and final RTP" : "Target RTP"}{" "}
            {target.toFixed(2)}%
          </b>
        </div>
      )}
      <div
        className="sweep-chart-selection"
        style={{ left: `${x(selected)}%`, width: `${80 / count}%` }}
      />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {points.some(({ halfWidth }) => halfWidth > 0) && (
          <polygon
            className="sweep-chart-band"
            points={[
              ...points.map((point) => position(point, point.halfWidth)),
              ...points
                .map((point) => position(point, -point.halfWidth))
                .reverse(),
            ].join(" ")}
          />
        )}
        <polyline
          points={points.map((point) => position(point)).join(" ")}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {points.map(({ index, label: valueLabel, value, halfWidth }) => (
        <div key={index}>
          <button
            type="button"
            className="sweep-chart-dot"
            data-current={index === center}
            aria-label={`Inspect ${valueLabel}`}
            aria-pressed={index === selected}
            title={`${valueLabel} · ${value.toFixed(2)}${unit}${halfWidth ? ` ± ${halfWidth.toFixed(2)} pp (95% CI)` : ""}`}
            style={{
              left: `${x(index)}%`,
              top: `${y(value)}%`,
              width: `${Math.min(100 / count, 18)}%`,
            }}
            onClick={() => onSelect(index)}
          />
          <span
            className="sweep-chart-value"
            style={{ left: `${x(index)}%`, maxWidth: `${100 / count}%` }}
          >
            {valueLabel}
            {index === center && <span> current</span>}
          </span>
        </div>
      ))}
    </div>
  );
}
