import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  defaultDimensions,
  type GridDimensions,
} from "../round-contract/composed";
import "./paths.css";

export type Position = readonly [reel: number, row: number];

type OverlayMetrics = {
  width: number;
  height: number;
  columnGap: number;
  rowGap: number;
};

function fallbackMetrics(dimensions: GridDimensions): OverlayMetrics {
  return {
    width: dimensions.reels * 100,
    height: dimensions.rows * 100,
    columnGap: 0,
    rowGap: 0,
  };
}

function cellCenter(
  reel: number,
  row: number,
  { width, height, columnGap, rowGap }: OverlayMetrics,
  dimensions: GridDimensions,
): readonly [x: number, y: number] {
  const xStep = (width + columnGap) / dimensions.reels;
  const yStep = (height + rowGap) / dimensions.rows;
  return [
    (reel + 0.5) * xStep - columnGap / 2,
    (row + 0.5) * yStep - rowGap / 2,
  ];
}

function formatPoints(
  positions: readonly Position[],
  metrics: OverlayMetrics,
  dimensions: GridDimensions,
) {
  return positions
    .map(([reel, row]) => {
      const [x, y] = cellCenter(reel, row, metrics, dimensions);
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
  dimensions = defaultDimensions,
}: {
  lines: readonly (readonly Position[])[];
  selected?: readonly Position[];
  mini?: boolean;
  connectSelected?: boolean;
  traceKey?: string;
  dimensions?: GridDimensions;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [measured, setMeasured] = useState<OverlayMetrics>();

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
      setMeasured((current) =>
        current &&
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
  }, [mini, dimensions.reels, dimensions.rows]);

  const activeMetrics = mini
    ? fallbackMetrics(dimensions)
    : (measured ?? fallbackMetrics(dimensions));
  const dotRadius = dimensions.reels >= 6 || dimensions.rows >= 5 ? 5 : 7;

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
          points={formatPoints(positions, activeMetrics, dimensions)}
        />
      ))}
      {selected && (
        <g data-selected="true">
          {connectSelected && (
            <polyline
              key={traceKey}
              className={mini ? "studio-path-mini-line" : "studio-path-trace"}
              pathLength={mini ? undefined : 1}
              points={formatPoints(selected, activeMetrics, dimensions)}
            />
          )}
          {!mini &&
            selected.map(([reel, row]) => {
              const [cx, cy] = cellCenter(reel, row, activeMetrics, dimensions);
              return (
                <circle
                  key={reel * dimensions.rows + row}
                  cx={cx}
                  cy={cy}
                  r={dotRadius}
                />
              );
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
  dimensions = defaultDimensions,
}: {
  label: string;
  cell: (reel: number, row: number, index: number) => ReactNode;
  overlay?: ReactNode;
  tourTarget?: string;
  dimensions?: GridDimensions;
}) {
  const dense = dimensions.reels >= 6 || dimensions.rows >= 5;
  const style = {
    "--grid-reels": dimensions.reels,
    "--grid-rows": dimensions.rows,
  } as CSSProperties;

  return (
    <div
      className="studio-path-board"
      style={style}
      data-dense={dense ? "true" : undefined}
      role="group"
      aria-label={label}
      data-tour={tourTarget}
    >
      {Array.from({ length: dimensions.reels * dimensions.rows }, (_, index) =>
        cell(
          index % dimensions.reels,
          Math.floor(index / dimensions.reels),
          index,
        ),
      )}
      {overlay}
    </div>
  );
}
