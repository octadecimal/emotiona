import type { AllocationFraction } from "../../round-contract/allocation-fraction";
import { scientific } from "../report";
import { number, compact } from "./grouping";
import type { Inspect, LineGroup } from "./grouping";
import type { LinesSymbol, LinesDraft } from "../../model/lines-draft";
import { SymbolGlyph } from "../../stage-kit/symbol-glyph";
import type { RecordedEvent } from "../breakdown";
import { defaultDimensions } from "../../round-contract/composed";
import type { GridDimensions } from "../../round-contract/composed";
import { draftDimensions } from "../../model/grid-dimensions";
import { isActive } from "../../round-contract/topology";
import type { CSSProperties } from "react";

export function Exact({
  value,
  unit = "%",
}: {
  value: AllocationFraction;
  unit?: "%" | " pp" | "";
}) {
  const { coefficient, exponent } = scientific(value);
  const scale = exponent + (unit ? 2 : 0);
  const text =
    coefficient && (scale < -4 || scale > 20)
      ? `${coefficient.toFixed(2)}e${scale}`
      : number.format(coefficient * 10 ** scale);
  return (
    <span title={`${value.numerator}/${value.denominator}`}>
      {text}
      {unit}
    </span>
  );
}

export function SymbolBadge({
  symbol,
  label,
  color,
  large = false,
}: {
  symbol: LinesSymbol | undefined;
  label: string;
  color: string;
  large?: boolean;
}) {
  if (symbol) {
    return (
      <span
        className={
          large
            ? "analysis-symbol-icon analysis-symbol-icon-lg"
            : "analysis-symbol-icon"
        }
      >
        <SymbolGlyph symbol={symbol} />
      </span>
    );
  }
  return (
    <span
      className={
        large
          ? "analysis-symbol-fallback analysis-symbol-fallback-lg"
          : "analysis-symbol-fallback"
      }
      style={{ background: color }}
      aria-hidden="true"
    >
      {label.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function EventButtons({
  events,
  name,
  inspect,
}: {
  events: readonly RecordedEvent[];
  name: string;
  inspect: Inspect;
}) {
  if (!events.length) return null;
  return (
    <div className="analysis-event-actions">
      {events.map((event) => (
        <button
          key={`${event.ordinal}/${event.sequence}`}
          type="button"
          className="studio-preview-outline analysis-small-btn"
          aria-label={`Inspect ${name} event ${event.sequence + 1} in seed ${event.ordinal}`}
          onClick={() => inspect(event)}
        >
          Seed {event.ordinal} · event {event.sequence + 1}
        </button>
      ))}
    </div>
  );
}

export function PaylineHeatmap({
  lines,
  selectedLine,
  draft,
  dimensions,
}: {
  lines: readonly LineGroup[];
  selectedLine: LineGroup | undefined;
  draft: LinesDraft | undefined;
  dimensions?: GridDimensions;
}) {
  const dims =
    dimensions ?? (draft ? draftDimensions(draft) : defaultDimensions);
  const { reels, rows } = dims;
  const totalCells = reels * rows;
  const layout = draft?.winRules?.layout;
  const dense = reels >= 6 || rows >= 5;
  const cells = Array.from({ length: totalCells }, () => 0);
  for (const line of lines) {
    const lineRows = line.rows;
    if (!lineRows) continue;
    for (let col = 0; col < reels; col += 1) {
      const rowIndex: number | undefined = lineRows[col];
      if (rowIndex !== undefined && rowIndex >= 0 && rowIndex < rows) {
        if (layout && !isActive(layout, [col, rowIndex])) continue;
        const index = rowIndex * reels + col;
        cells[index] = (cells[index] ?? 0) + line.approxRtp;
      }
    }
  }
  const maxCell = Math.max(0.0001, ...cells);
  const selectedRows = selectedLine?.rows ?? null;
  const polylinePoints =
    selectedRows && selectedRows.length === reels
      ? selectedRows
          .map((row, col) => `${50 + 100 * col},${50 + row * 100}`)
          .join(" ")
      : null;
  const sampleGrid = draft?.symbols.length
    ? Array.from({ length: totalCells }, (_, index) => {
        const col = index % reels;
        const row = Math.floor(index / reels);
        if (layout && !isActive(layout, [col, row])) return undefined;
        const strip = draft.strips[col];
        const symId = strip?.[row % Math.max(1, strip.length)];
        return draft.symbols.find((item) => item.id === symId);
      })
    : [];

  return (
    <div
      className="analysis-linegrid"
      data-dense={dense ? "true" : undefined}
      style={
        {
          "--grid-reels": reels,
          "--grid-rows": rows,
        } as CSSProperties
      }
      role="img"
      aria-label={`${reels} by ${rows} payline contribution heatmap`}
    >
      {cells.map((value, index) => {
        const col = index % reels;
        const row = Math.floor(index / reels);
        const inactive = layout !== undefined && !isActive(layout, [col, row]);
        if (inactive) {
          return (
            <div
              key={index}
              className="analysis-linegrid-cell is-inactive"
              data-inactive="true"
              title={`Reel ${col + 1}, row ${row + 1}: inactive`}
            />
          );
        }
        const onPath = selectedRows ? selectedRows[col] === row : false;
        const intensity = 0.06 + (0.56 * value) / maxCell;
        const sym = sampleGrid[index];
        return (
          <div
            key={index}
            className={`analysis-linegrid-cell${onPath ? " on" : ""}`}
            style={{
              background:
                value > 0
                  ? `rgba(51, 192, 163, ${intensity.toFixed(3)})`
                  : undefined,
            }}
            title={`Reel ${col + 1}, row ${row + 1}: ${compact.format(value)} pp`}
          >
            {value > 0 ? (
              <span className="analysis-heat-val">{compact.format(value)}</span>
            ) : sym ? (
              <span className="analysis-linegrid-sym">
                <SymbolGlyph symbol={sym} />
              </span>
            ) : (
              <span className="analysis-heat-val analysis-heat-zero">0</span>
            )}
          </div>
        );
      })}
      {selectedRows && polylinePoints && (
        <svg
          className="analysis-linegrid-svg"
          viewBox={`0 0 ${reels * 100} ${rows * 100}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polyline
            points={polylinePoints}
            fill="none"
            stroke="#78f3d6"
            strokeWidth="3.5"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
    </div>
  );
}
