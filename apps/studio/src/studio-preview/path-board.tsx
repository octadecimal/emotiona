import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import "./paths.css";

export type Position = readonly [reel: number, row: number];

type OverlayMetrics = {
  width: number;
  height: number;
  columnGap: number;
  rowGap: number;
};

const FALLBACK_METRICS: OverlayMetrics = {
  width: 500,
  height: 300,
  columnGap: 0,
  rowGap: 0,
};

function cellCenter(
  reel: number,
  row: number,
  { width, height, columnGap, rowGap }: OverlayMetrics,
): readonly [x: number, y: number] {
  const xStep = (width + columnGap) / 5;
  const yStep = (height + rowGap) / 3;
  return [
    (reel + 0.5) * xStep - columnGap / 2,
    (row + 0.5) * yStep - rowGap / 2,
  ];
}

function formatPoints(positions: readonly Position[], metrics: OverlayMetrics) {
  return positions
    .map(([reel, row]) => {
      const [x, y] = cellCenter(reel, row, metrics);
      return `${x},${y}`;
    })
    .join(" ");
}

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
  const svgRef = useRef<SVGSVGElement>(null);
  const [metrics, setMetrics] = useState<OverlayMetrics>(FALLBACK_METRICS);

  useLayoutEffect(() => {
    if (mini) return;
    const svg = svgRef.current;
    if (!svg) return;

    const measure = () => {
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const parent = svg.parentElement;
      const style = parent ? getComputedStyle(parent) : undefined;
      const columnGap = Number.parseFloat(style?.columnGap ?? "") || 0;
      const rowGap = Number.parseFloat(style?.rowGap ?? "") || 0;
      setMetrics((current) =>
        current.width === rect.width &&
        current.height === rect.height &&
        current.columnGap === columnGap &&
        current.rowGap === rowGap
          ? current
          : {
              width: rect.width,
              height: rect.height,
              columnGap,
              rowGap,
            },
      );
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [mini]);

  const activeMetrics = mini ? FALLBACK_METRICS : metrics;

  return (
    <svg
      ref={mini ? undefined : svgRef}
      aria-hidden="true"
      viewBox={`0 0 ${activeMetrics.width} ${activeMetrics.height}`}
      preserveAspectRatio={mini ? "none" : undefined}
    >
      {lines.map((positions, index) => (
        <polyline
          key={index}
          className="studio-path-muted"
          points={formatPoints(positions, activeMetrics)}
        />
      ))}
      {selected && (
        <g data-selected="true">
          {connectSelected && (
            <polyline
              key={traceKey}
              className={mini ? "studio-path-mini-line" : "studio-path-trace"}
              pathLength={mini ? undefined : 1}
              points={formatPoints(selected, activeMetrics)}
            />
          )}
          {!mini &&
            selected.map(([reel, row]) => {
              const [cx, cy] = cellCenter(reel, row, activeMetrics);
              return <circle key={reel * 3 + row} cx={cx} cy={cy} r="7" />;
            })}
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
