import type { ReactNode } from "react";
import "./paths.css";

export type Position = readonly [reel: number, row: number];

export function pathPositions(rows: readonly number[]): Position[] {
  return rows.map((row, reel) => [reel, row]);
}

export function PathOverlay({
  lines,
  selected,
  mini = false,
  connectSelected = true,
  traceKey,
}: {
  lines: readonly (readonly Position[])[];
  selected?: readonly Position[];
  mini?: boolean;
  connectSelected?: boolean;
  traceKey?: string;
}) {
  return (
    <svg aria-hidden="true" viewBox="0 0 500 300" preserveAspectRatio="none">
      {lines.map((positions, index) => (
        <polyline
          key={index}
          className="studio-path-muted"
          points={positions
            .map(([reel, row]) => `${50 + 100 * reel},${50 + 100 * row}`)
            .join(" ")}
        />
      ))}
      {selected && (
        <g data-selected="true">
          {connectSelected && (
            <polyline
              key={traceKey}
              className={mini ? "studio-path-mini-line" : "studio-path-trace"}
              pathLength={mini ? undefined : 1}
              points={selected
                .map(([reel, row]) => `${50 + 100 * reel},${50 + 100 * row}`)
                .join(" ")}
            />
          )}
          {!mini &&
            selected.map(([reel, row]) => (
              <circle
                key={reel * 3 + row}
                cx={50 + 100 * reel}
                cy={50 + 100 * row}
                r="7"
              />
            ))}
        </g>
      )}
    </svg>
  );
}

export function PathBoard({
  label,
  cell,
  overlay,
  tourTarget,
}: {
  label: string;
  cell: (reel: number, row: number, index: number) => ReactNode;
  overlay?: ReactNode;
  tourTarget?: string;
}) {
  return (
    <div
      className="studio-path-board"
      role="group"
      aria-label={label}
      data-tour={tourTarget}
    >
      {Array.from({ length: 15 }, (_, index) =>
        cell(index % 5, Math.floor(index / 5), index),
      )}
      {overlay}
    </div>
  );
}
