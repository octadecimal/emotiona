import { panelClassName } from "@slotbench/ui/panel";
import type { AllocationFraction } from "../../round-contract/allocation-fraction";
import { scientific } from "../report";
import { compact, precise, shareFraction } from "./grouping";
import type { Inspect, LineGroup } from "./grouping";
import type { LinesSymbol, LinesDraft } from "../../model/lines-draft";
import { SymbolGlyph } from "../../stage-kit/symbol-glyph";
import type { RecordedEvent } from "../breakdown";
import { defaultDimensions } from "../../round-contract/composed";
import type { GridDimensions } from "../../round-contract/composed";
import { draftDimensions } from "../../model/grid-dimensions";
import { isActive } from "../../round-contract/topology";
import type { CSSProperties, ReactNode } from "react";
import { approximate } from "../report";
import { createContext, useContext, useState } from "react";
import { ErrorState } from "@slotbench/ui/error-state";
import { EmptyState } from "@slotbench/ui/empty-state";
import { StrokeIcon } from "../../stage-kit/icons";
import { StatusIcon } from "@slotbench/ui/status";
import type { StatusValue } from "@slotbench/ui/status";

const RevealExact = createContext(false);

export function BreakdownError({
  title,
  description,
  error,
  retry,
}: {
  title: string;
  description: string;
  error: string;
  retry: () => void;
}) {
  return (
    <ErrorState
      className="breakdown-panel"
      title={title}
      description={description}
      details={error}
      onRetry={retry}
    />
  );
}

export function BreakdownNotice({
  status = "attention",
  children,
}: {
  status?: StatusValue;
  children: ReactNode;
}) {
  return (
    <div role="status" className="breakdown-notice">
      <StatusIcon status={status} />
      <div>{children}</div>
    </div>
  );
}

export function Share({
  part,
  total,
}: {
  part: AllocationFraction;
  total: AllocationFraction;
}) {
  const share = shareFraction(part, total);
  return share ? <Exact value={share} /> : "—";
}

export function Bar({ width, color }: { width: number; color: string }) {
  return (
    <span className="breakdown-bar" aria-hidden="true">
      <i
        style={{
          width: Math.min(100, Math.max(0, width)) + "%",
          background: color,
        }}
      />
    </span>
  );
}

export function Swatch({ color }: { color: string }) {
  return (
    <i
      className="breakdown-swatch"
      style={{ background: color }}
      aria-hidden="true"
    />
  );
}

export function Stack({
  segments,
  selected,
}: {
  segments: readonly { label: string; weight: number; color: string }[];
  selected?: number;
}) {
  return (
    <div className="breakdown-stack" aria-hidden="true">
      {segments.map(
        ({ label, weight, color }, i) =>
          weight > 0 && (
            <i
              key={i}
              title={label}
              style={{ flex: weight, background: color }}
              data-selected={i === selected || undefined}
            />
          ),
      )}
    </div>
  );
}

export function BreakdownTabs<T extends string>({
  label,
  value,
  options,
  select,
}: {
  label: string;
  value: T;
  options: readonly { id: T; label: string; tour?: string }[];
  select: (value: T) => void;
}) {
  return (
    <div className="breakdown-tabs" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.id}
          data-tour={option.tour}
          aria-pressed={value === option.id}
          onClick={() => select(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A panel's notes, as its last part. */
export function PanelFooter({ children }: { children: ReactNode }) {
  return <div className={panelClassName({ part: "footer" })}>{children}</div>;
}

export function InfoButton({
  label,
  title,
  expanded,
  onToggle,
}: {
  label: string;
  title?: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="breakdown-info"
      title={title}
      aria-expanded={expanded}
      aria-label={label}
      onClick={onToggle}
    >
      <StrokeIcon size={14}>
        <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.6v.4" />
      </StrokeIcon>
    </button>
  );
}

export function PanelHeading({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="breakdown-panel-heading">
      <h2>{title}</h2>
      {detail && <small>{detail}</small>}
      {children}
    </header>
  );
}

export function RowHead({ labels }: { labels: readonly string[] }) {
  return (
    <div className="breakdown-row breakdown-row-head" aria-hidden="true">
      {labels.map((label) => (
        <span key={label}>{label}</span>
      ))}
    </div>
  );
}

export function RowName({
  title,
  detail,
  icon,
  id,
}: {
  title: ReactNode;
  detail?: ReactNode;
  icon?: ReactNode;
  id?: string;
}) {
  return (
    <span className="breakdown-row-name" title={id}>
      {icon}
      <span>
        <strong>{title}</strong>
        {detail && <small className="breakdown-phone-detail">{detail}</small>}
      </span>
    </span>
  );
}

export function DataRow({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="breakdown-row"
      aria-pressed={selected}
      onClick={onSelect}
    >
      {children}
    </button>
  );
}

export function Facts({
  items,
  figures = false,
}: {
  items: readonly { label: string; value: ReactNode; detail?: ReactNode }[];
  figures?: boolean;
}) {
  return (
    <dl
      className={figures ? "breakdown-figures" : "breakdown-facts"}
      data-count={items.length}
    >
      {items.map(({ label, value, detail }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <RevealExact.Provider value>{value}</RevealExact.Provider>
            {detail && <small>{detail}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function EmptyBreakdown({
  title,
  children,
  action,
  showIcon = false,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  showIcon?: boolean;
}) {
  return (
    <EmptyState
      className="breakdown-empty"
      title={
        <span role="heading" aria-level={3}>
          {title}
        </span>
      }
      description={children}
      actions={action}
      icon={
        showIcon ? (
          <StrokeIcon size={21}>
            <path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5" />
          </StrokeIcon>
        ) : undefined
      }
    />
  );
}

export function RtpBar({
  value,
  max,
  color,
}: {
  value: AllocationFraction;
  max: number;
  color: string;
}) {
  return (
    <Bar width={max > 0 ? (100 * approximate(value)) / max : 0} color={color} />
  );
}

export function LineMark({
  rows,
  rowCount,
}: {
  rows: readonly number[];
  rowCount: number;
}) {
  const dots = rows.flatMap((_, reel) =>
    Array.from({ length: rowCount }, (_, row) => (
      <circle
        key={reel + "/" + row}
        cx={5 + reel * 10}
        cy={5 + row * 10}
        r={1.6}
        fill="var(--color-line-strong)"
      />
    )),
  );
  return (
    <svg
      className="breakdown-line-mark"
      viewBox={["0", "0", rows.length * 10, rowCount * 10].join(" ")}
      aria-hidden="true"
    >
      {dots}
      <polyline
        points={rows
          .map((row, reel) => [5 + reel * 10, 5 + row * 10].join(","))
          .join(" ")}
        fill="none"
        stroke="var(--color-secondary)"
        strokeWidth="2.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Exact({
  value,
  unit = "%",
  digits = 2,
}: {
  value: AllocationFraction;
  unit?: "%" | " pp" | "";
  digits?: 2 | 4;
}) {
  const { coefficient, exponent } = scientific(value);
  const scale = exponent + (unit ? 2 : 0);
  const text = (digits === 4 ? precise : compact).format(
    coefficient * 10 ** scale,
  );
  const reveal = useContext(RevealExact);
  const [expanded, setExpanded] = useState(false);
  const fraction = value.numerator + "/" + value.denominator;
  const display = text + (unit === "%" ? "%" : "");
  const roundsToZero =
    value.numerator !== 0n &&
    text === (digits === 4 ? precise : compact).format(0);
  return reveal ? (
    <span className="breakdown-exact">
      {display}
      {roundsToZero && <sup aria-hidden="true">*</sup>}
      <InfoButton
        label={
          display +
          (roundsToZero ? ", rounded from a nonzero value" : "") +
          ", exact fraction"
        }
        title={fraction}
        expanded={expanded}
        onToggle={() => setExpanded((shown) => !shown)}
      />
      {expanded && (
        <small>
          Exact fraction <bdi>{fraction}</bdi>
        </small>
      )}
    </span>
  ) : (
    <span title={fraction} aria-description={"Exact fraction " + fraction}>
      {display}
      {roundsToZero && <sup aria-hidden="true">*</sup>}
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
      style={{ color }}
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
          className="breakdown-event-row"
          aria-label={`Inspect ${name} event ${event.sequence + 1} in seed ${event.ordinal}`}
          onClick={() => inspect(event)}
        >
          <strong>Seed {event.ordinal}</strong>
          <small>Event {event.sequence + 1}</small>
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
        const intensity = 0.06 + (0.34 * value) / maxCell;
        const sym = sampleGrid[index];
        return (
          <div
            key={index}
            className={`analysis-linegrid-cell${onPath ? " on" : ""}`}
            style={{
              background:
                value > 0
                  ? `color-mix(in srgb, var(--color-secondary) ${(intensity * 100).toFixed(1)}%, transparent)`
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
            stroke="var(--color-foreground)"
            strokeWidth="2"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
    </div>
  );
}
