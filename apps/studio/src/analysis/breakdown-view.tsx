import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { generationMessage } from "../generation/client";
import { families } from "../generation/diversity";
import {
  defaultDimensions,
  type GridDimensions,
} from "../round-contract/composed";
import { resolveLines } from "../round-contract/resolution";
import { isActive, type Layout } from "../round-contract/topology";
import { draftDimensions } from "../studio-preview/grid-dimensions";
import {
  linesAuthoringJson,
  type LinesDraft,
  type LinesSymbol,
} from "../studio-preview/lines-draft";
import { useStageInspector } from "../studio-preview/inspector-slot";
import { SymbolGlyph } from "../studio-preview/symbol-glyph";
import {
  fraction,
  sum,
  type AllocationFraction,
} from "../targets/allocation-fraction";
import { multiplier } from "../targets/live-mix-display";
import {
  loadBreakdown,
  loadComparison,
  readRecordedRound,
  type Breakdown,
  type RecordedEvent,
} from "./breakdown";
import type { Analysis } from "./evidence";
import { approximate, ranges, rangesForWager, scientific } from "./report";
import type { SampleSelection } from "./sampling";

export const breakdownViews = [
  "Symbols & Lines",
  "Features",
  "Pool Diversity",
] as const;
export type BreakdownName = (typeof breakdownViews)[number];
type Inspect = (event: RecordedEvent) => void;

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const compact = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
type Result<T> = { data: T } | { error: string };

const paletteFallback = [
  "#68e5ca",
  "#b29bf8",
  "#f8bf75",
  "#77c5fa",
  "#f87894",
  "#f4dc74",
] as const;

const modeColors = ["#68e5ca", "#b29bf8", "#f8bf75", "#77c5fa"] as const;

const rangeTitles = [
  "No win",
  "Partial return",
  "1× to <5×",
  "5× to <20×",
  "20× to <100×",
  "100× and up",
] as const;

const defaultLineRows: Readonly<Record<string, readonly number[]>> = {
  middle: [1, 1, 1, 1, 1],
  top: [0, 0, 0, 0, 0],
  bottom: [2, 2, 2, 2, 2],
  valley: [0, 1, 2, 1, 0],
  peak: [2, 1, 0, 1, 2],
};

const zeroFraction: AllocationFraction = { numerator: 0n, denominator: 1n };

function colorAt(index: number): string {
  return paletteFallback[index % paletteFallback.length] ?? "#68e5ca";
}

function modeColorAt(index: number): string {
  return modeColors[index % modeColors.length] ?? "#68e5ca";
}

function subtractFraction(
  a: AllocationFraction,
  b: AllocationFraction,
): AllocationFraction {
  const num = a.numerator * b.denominator - b.numerator * a.denominator;
  if (num <= 0n) return zeroFraction;
  return fraction(num, a.denominator * b.denominator);
}

function shareFraction(
  part: AllocationFraction,
  total: AllocationFraction,
): AllocationFraction | null {
  if (total.numerator <= 0n) return null;
  return fraction(
    part.numerator * total.denominator,
    part.denominator * total.numerator,
  );
}

function matchSymbol(key: string, draft?: LinesDraft): LinesSymbol | undefined {
  if (!draft) return undefined;
  const lower = key.toLowerCase();
  return draft.symbols.find(
    (symbol) =>
      symbol.id === key ||
      symbol.id.toLowerCase() === lower ||
      symbol.name.toLowerCase() === lower,
  );
}

function fallbackLineRows(
  lineId: string,
  dimensions: GridDimensions,
  layout?: Layout,
): readonly number[] | null {
  const key = lineId.toLowerCase();
  let rows: readonly number[] | null = null;
  if (dimensions.reels === 5 && dimensions.rows === 3) {
    rows = defaultLineRows[key] ?? null;
  } else if (key === "top") {
    rows = Array.from({ length: dimensions.reels }, () => 0);
  } else if (key === "middle") {
    const mid = Math.floor(dimensions.rows / 2);
    rows = Array.from({ length: dimensions.reels }, () => mid);
  } else if (key === "bottom") {
    rows = Array.from({ length: dimensions.reels }, () => dimensions.rows - 1);
  }
  if (!rows) return null;
  if (layout && rows.some((row, col) => !isActive(layout, [col, row]))) {
    return null;
  }
  return rows;
}

function matchLineRows(
  lineId: string,
  draft?: LinesDraft,
  dimensions?: GridDimensions,
): readonly number[] | null {
  const dims =
    dimensions ?? (draft ? draftDimensions(draft) : defaultDimensions);
  const fromDraft = draft?.lines.find((line) => line.id === lineId)?.rows;
  if (fromDraft && fromDraft.length === dims.reels) return fromDraft;
  return fallbackLineRows(lineId, dims, draft?.winRules?.layout);
}

type SymbolGroup = {
  readonly key: string;
  readonly label: string;
  readonly symbol: LinesSymbol | undefined;
  readonly color: string;
  readonly rtp: AllocationFraction;
  readonly approxRtp: number;
  readonly awards: readonly Breakdown["awards"][number][];
};

type LineGroup = {
  readonly id: string;
  readonly label: string;
  readonly rows: readonly number[] | null;
  readonly rtp: AllocationFraction;
  readonly approxRtp: number;
  readonly awards: readonly Breakdown["awards"][number][];
};

function formatRuleLabel(rule: string | null): string | null {
  if (rule === null) return null;
  if (rule === "full-grid-bonus") return "Full-grid bonus";
  if (rule === "carry-lock") return "Carried locked coins";
  return rule;
}

function isHoldSpinFeature(
  feature: Breakdown["features"][number],
  report: Breakdown,
  draft?: LinesDraft,
): boolean {
  const leaf = feature.path.at(-1);
  if (
    feature.resetsPerRound.numerator > 0n ||
    feature.resets.length > 0 ||
    leaf === "hold-spin" ||
    (draft?.holdSpin !== undefined && draft.holdSpin.modeId === leaf)
  ) {
    return true;
  }
  const pathKey = JSON.stringify(feature.path);
  return report.awards.some(
    (award) =>
      JSON.stringify(award.mode) === pathKey &&
      (award.rule === "full-grid-bonus" || award.rule === "carry-lock"),
  );
}

function summarizeHoldSpinAwards(
  featurePath: readonly string[],
  report: Breakdown,
  draft?: LinesDraft,
): {
  readonly fullGridBonusRtp: AllocationFraction;
  readonly lockedCoinsRtp: AllocationFraction;
} {
  const pathKey = JSON.stringify(featurePath);
  const lockActionIds = new Set<string>(["carry-lock", "lock-coins"]);
  const hsModeId = draft?.holdSpin?.modeId;
  if (hsModeId) {
    const ge = draft?.modeOverrides?.[hsModeId]?.gridEffects;
    for (const action of ge?.actions ?? []) {
      if (action.kind === "lock") lockActionIds.add(action.id);
    }
  }
  let fullGridBonusRtp = zeroFraction;
  let lockedCoinsRtp = zeroFraction;
  for (const award of report.awards) {
    if (JSON.stringify(award.mode) !== pathKey) continue;
    if (award.rule === "full-grid-bonus") {
      fullGridBonusRtp = sum(fullGridBonusRtp, award.rtp);
    } else if (
      award.rule !== null &&
      award.line === null &&
      (lockActionIds.has(award.rule) || award.rule.startsWith("lock"))
    ) {
      lockedCoinsRtp = sum(lockedCoinsRtp, award.rtp);
    }
  }
  return { fullGridBonusRtp, lockedCoinsRtp };
}

function groupSymbols(report: Breakdown, draft?: LinesDraft): SymbolGroup[] {
  const map = new Map<
    string,
    { rtp: AllocationFraction; awards: Breakdown["awards"][number][] }
  >();
  for (const award of report.awards) {
    const key = award.symbol ?? formatRuleLabel(award.rule) ?? "Other";
    const entry = map.get(key);
    if (entry) {
      entry.rtp = sum(entry.rtp, award.rtp);
      entry.awards.push(award);
    } else {
      map.set(key, { rtp: award.rtp, awards: [award] });
    }
  }
  return [...map.entries()]
    .map(([key, { rtp, awards }], index) => {
      const symbol = matchSymbol(key, draft);
      return {
        key,
        label: symbol?.name ?? key,
        symbol,
        color: symbol?.color ?? colorAt(index),
        rtp,
        approxRtp: approximate(rtp) * 100,
        awards,
      };
    })
    .sort((a, b) => b.approxRtp - a.approxRtp);
}

function groupLines(
  report: Breakdown,
  draft?: LinesDraft,
  dimensions?: GridDimensions,
): LineGroup[] {
  const dims =
    dimensions ?? (draft ? draftDimensions(draft) : defaultDimensions);
  const map = new Map<
    string,
    { rtp: AllocationFraction; awards: Breakdown["awards"][number][] }
  >();
  for (const award of report.awards) {
    if (!award.line) continue;
    const entry = map.get(award.line);
    if (entry) {
      entry.rtp = sum(entry.rtp, award.rtp);
      entry.awards.push(award);
    } else {
      map.set(award.line, { rtp: award.rtp, awards: [award] });
    }
  }
  return [...map.entries()]
    .map(([id, { rtp, awards }]) => ({
      id,
      label: id,
      rows: matchLineRows(id, draft, dims),
      rtp,
      approxRtp: approximate(rtp) * 100,
      awards,
    }))
    .sort((a, b) => b.approxRtp - a.approxRtp);
}

function rangeIndexFor(payout: bigint): number {
  let index = 0;
  for (let i = 0; i < ranges.length; i += 1) {
    const range = ranges[i];
    if (range && payout >= range.lower) index = i;
  }
  return index;
}

function rangeSeedCounts(analysis: Analysis): number[] {
  const counts = ranges.map(() => 0);
  for (const outcome of analysis.outcomesByOrdinal.values()) {
    const index = rangeIndexFor(outcome.payout);
    counts[index] = (counts[index] ?? 0) + 1;
  }
  return counts;
}

export type BreakdownSelectionState = {
  readonly dimension: "symbols" | "paylines";
  readonly selectedSymbol: string | null;
  readonly selectedLine: string | null;
  readonly selectedFeature: number;
  readonly selectedPoolRange: number;
  readonly reference: RecordedEvent | undefined;
};

export type BreakdownInspectorState = {
  readonly view: BreakdownName;
  readonly payout: string;
  readonly report: Breakdown | undefined;
  readonly selection: BreakdownSelectionState;
};

function Exact({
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

function SymbolBadge({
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

function EventButtons({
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

function PaylineHeatmap({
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

function Symbols({
  report,
  draft,
  selection,
  onSelectSymbol,
  onSelectLine,
  onDimensionChange,
  inspect,
}: {
  report: Breakdown;
  draft: LinesDraft | undefined;
  selection: BreakdownSelectionState;
  onSelectSymbol: (key: string) => void;
  onSelectLine: (id: string) => void;
  onDimensionChange: (dimension: "symbols" | "paylines") => void;
  inspect: Inspect;
}) {
  const [limit, setLimit] = useState(12);
  const dimensions = draft ? draftDimensions(draft) : defaultDimensions;
  const symbolGroups = groupSymbols(report, draft);
  const lineGroups = groupLines(report, draft, dimensions);
  const activeSymbol =
    symbolGroups.find((group) => group.key === selection.selectedSymbol) ??
    symbolGroups[0];
  const activeLine =
    lineGroups.find((group) => group.id === selection.selectedLine) ??
    lineGroups[0];
  const maxSymbolRtp = Math.max(
    0.0001,
    ...symbolGroups.map((group) => group.approxRtp),
  );
  const totalLineRtp = lineGroups.reduce(
    (acc, group) => sum(acc, group.rtp),
    zeroFraction,
  );
  const maxLineRtp = Math.max(
    0.0001,
    ...lineGroups.map((group) => group.approxRtp),
  );
  const unexaminedApprox = approximate(report.unexaminedRtp) * 100;

  return (
    <>
      <section
        className="studio-preview-card"
        data-tour="analyze-breakdown-symbols"
      >
        <div className="analysis-toolbar">
          <h3>Award attribution</h3>
          <div
            className="analysis-metric-switch"
            role="group"
            aria-label="Attribution dimension"
          >
            <button
              type="button"
              aria-pressed={selection.dimension === "symbols"}
              onClick={() => onDimensionChange("symbols")}
            >
              Symbols
            </button>
            <button
              type="button"
              data-tour="analyze-breakdown-paylines-tab"
              aria-pressed={selection.dimension === "paylines"}
              onClick={() => onDimensionChange("paylines")}
            >
              Paylines
            </button>
          </div>
        </div>

        {selection.dimension === "symbols" ? (
          <>
            <p>All modes · one paying symbol per award.</p>
            {(symbolGroups.length > 0 || unexaminedApprox > 0) && (
              <div className="analysis-stack" aria-hidden="true">
                {symbolGroups.map((group) => (
                  <i
                    key={group.key}
                    style={{
                      flex: Math.max(group.approxRtp, 0.0001),
                      background: group.color,
                    }}
                  />
                ))}
                {unexaminedApprox > 0 && (
                  <i
                    style={{
                      flex: unexaminedApprox,
                      background: "#4a5c74",
                    }}
                  />
                )}
              </div>
            )}
            <div className="analysis-table-block">
              <div className="analysis-arow analysis-arow-labels">
                <span>Symbol</span>
                <span>Contribution</span>
                <span>Share</span>
                <span>RTP pts</span>
              </div>
              {symbolGroups.map((group) => {
                const chosen = activeSymbol?.key === group.key;
                const share = shareFraction(group.rtp, report.creditedRtp);
                const widthPct = Math.max(
                  0,
                  Math.min(100, (100 * group.approxRtp) / maxSymbolRtp),
                );
                return (
                  <button
                    key={group.key}
                    type="button"
                    className={`analysis-arow${chosen ? " chosen" : ""}`}
                    aria-pressed={chosen}
                    onClick={() => onSelectSymbol(group.key)}
                  >
                    <span className="analysis-arow-name">
                      <SymbolBadge
                        symbol={group.symbol}
                        label={group.label}
                        color={group.color}
                      />
                      <span>{group.label}</span>
                    </span>
                    <span className="analysis-mini" aria-hidden="true">
                      <i
                        style={{
                          width: `${widthPct}%`,
                          background: group.color,
                        }}
                      />
                    </span>
                    <span>
                      {share ? <Exact value={share} unit="%" /> : "—"}
                    </span>
                    <span>
                      <Exact value={group.rtp} unit=" pp" />
                    </span>
                  </button>
                );
              })}
              {report.unexamined.numerator > 0n && (
                <div className="analysis-arow analysis-arow-summary">
                  <span>Credits awaiting classification</span>
                  <span />
                  <span />
                  <strong>
                    <Exact value={report.unexaminedRtp} unit=" pp" />
                  </strong>
                </div>
              )}
              <div className="analysis-arow analysis-arow-summary">
                <span>Total credited RTP</span>
                <span />
                <span />
                <strong>
                  <Exact value={report.creditedRtp} unit=" pp" />
                </strong>
              </div>
            </div>
            {activeSymbol && (
              <div className="analysis-call">
                <strong>{activeSymbol.label}</strong> accounts for{" "}
                {(() => {
                  const share = shareFraction(
                    activeSymbol.rtp,
                    report.creditedRtp,
                  );
                  return share ? <Exact value={share} unit="%" /> : "0%";
                })()}{" "}
                of credited RTP (<Exact value={activeSymbol.rtp} unit=" pp" />
                ).
              </div>
            )}
            <p className="analysis-hint">
              Each credit is assigned once to its winning symbol, line or rule,
              and mode. Contribution points add to total credited RTP.
            </p>
          </>
        ) : (
          <>
            <p>
              Line awards · <Exact value={totalLineRtp} unit=" pp" /> across{" "}
              {lineGroups.length} {lineGroups.length === 1 ? "line" : "lines"}.
            </p>
            {lineGroups.length > 0 ? (
              <>
                <div className="analysis-score">
                  {lineGroups.map((line) => {
                    const chosen = activeLine?.id === line.id;
                    const alpha = Math.min(
                      0.78,
                      0.08 + (0.65 * line.approxRtp) / maxLineRtp,
                    );
                    return (
                      <button
                        key={line.id}
                        type="button"
                        className={chosen ? "chosen" : undefined}
                        aria-pressed={chosen}
                        style={{
                          background: `rgba(46, 180, 158, ${alpha.toFixed(3)})`,
                        }}
                        onClick={() => onSelectLine(line.id)}
                      >
                        <small>{line.label}</small>
                        {compact.format(line.approxRtp)}
                      </button>
                    );
                  })}
                </div>
                {activeLine && (
                  <div className="studio-preview-line">
                    <div className="analysis-kv-row">
                      <strong>Line {activeLine.label}</strong>
                      <span>
                        {(() => {
                          const share = shareFraction(
                            activeLine.rtp,
                            totalLineRtp,
                          );
                          return share ? (
                            <>
                              <Exact value={share} unit="%" /> of line RTP
                            </>
                          ) : (
                            "—"
                          );
                        })()}
                      </span>
                    </div>
                    <PaylineHeatmap
                      lines={lineGroups}
                      selectedLine={activeLine}
                      draft={draft}
                      dimensions={dimensions}
                    />
                    <p className="analysis-hint">
                      {dimensions.reels}×{dimensions.rows} grid shading shows
                      accumulated RTP points through each reel position.
                    </p>
                  </div>
                )}
              </>
            ) : (
              <p>No payline-attributed awards in this selection.</p>
            )}
          </>
        )}
      </section>

      <section className="studio-preview-card">
        <h3>Exclusive RTP contributions</h3>
        <p>
          Select an event to inspect the recorded round ledger in the Inspector.
        </p>
        <div className="analysis-breakdown-list">
          {report.awards
            .slice(0, limit)
            .map(({ symbol, line, rule, mode, rtp, events }, index) => {
              const matched = symbol ? matchSymbol(symbol, draft) : undefined;
              const barColor = matched?.color ?? colorAt(index);
              const pct =
                report.creditedRtp.numerator > 0n
                  ? Math.max(
                      0,
                      Math.min(
                        100,
                        (approximate(rtp) / approximate(report.creditedRtp)) *
                          100,
                      ),
                    )
                  : 0;
              return (
                <div
                  key={JSON.stringify([mode, rule, line, symbol])}
                  className="analysis-barline"
                >
                  <div className="analysis-breakdown-heading">
                    <span className="analysis-arow-name">
                      {symbol && (
                        <SymbolBadge
                          symbol={matched}
                          label={matched?.name ?? symbol}
                          color={barColor}
                        />
                      )}
                      <b>
                        {[matched?.name ?? symbol, line, formatRuleLabel(rule)]
                          .filter(Boolean)
                          .join(" · ")}
                      </b>
                    </span>
                    <strong>
                      <Exact value={rtp} unit=" pp" />
                    </strong>
                  </div>
                  <div className="analysis-mini" aria-hidden="true">
                    <i style={{ width: `${pct}%`, background: barColor }} />
                  </div>
                  <div className="analysis-breakdown-meta">
                    <small>{mode.join(" / ")}</small>
                    <EventButtons
                      events={events}
                      name="award"
                      inspect={inspect}
                    />
                  </div>
                </div>
              );
            })}
          {report.awards.length > limit && (
            <button
              type="button"
              className="studio-preview-outline analysis-small-btn"
              onClick={() => setLimit((n) => n + 12)}
            >
              Show more awards
            </button>
          )}
        </div>
      </section>

      {report.tags.length > 0 && (
        <section className="studio-preview-card">
          <h3>Overlapping diagnostic tags</h3>
          <p>
            An award can appear under several tags. Tag values describe the
            credited awards carrying each tag.
          </p>
          <div className="analysis-breakdown-list">
            {report.tags.map(({ label, rtp, events }, index) => {
              const pct =
                report.creditedRtp.numerator > 0n
                  ? Math.max(
                      0,
                      Math.min(
                        100,
                        (approximate(rtp) / approximate(report.creditedRtp)) *
                          100,
                      ),
                    )
                  : 0;
              return (
                <div key={label} className="analysis-barline">
                  <div className="analysis-breakdown-heading">
                    <b>{label}</b>
                    <strong>
                      <Exact value={rtp} unit=" pp" />
                    </strong>
                  </div>
                  <div className="analysis-mini" aria-hidden="true">
                    <i
                      style={{
                        width: `${pct}%`,
                        background: modeColorAt(index + 1),
                      }}
                    />
                  </div>
                  <EventButtons
                    events={events}
                    name={label.toLowerCase()}
                    inspect={inspect}
                  />
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}

function Features({
  report,
  draft,
  selectedFeature,
  onSelectFeature,
  inspect,
}: {
  report: Breakdown;
  draft: LinesDraft | undefined;
  selectedFeature: number;
  onSelectFeature: (index: number) => void;
  inspect: Inspect;
}) {
  const featuresRtp = report.features.reduce(
    (total, item) => sum(total, item.rtp),
    zeroFraction,
  );
  const baseRtp = subtractFraction(report.creditedRtp, featuresRtp);
  const modes = [
    {
      label: "Base game",
      color: modeColorAt(0),
      rtp: baseRtp,
      entryText: "Every",
      visitsText: "1",
      feature: null as Breakdown["features"][number] | null,
    },
    ...report.features.map((feature, index) => ({
      label: feature.path.join(" / "),
      color: modeColorAt(index + 1),
      rtp: feature.rtp,
      entryText: null as string | null,
      visitsText: null as string | null,
      feature,
    })),
  ];
  const activeIndex = Math.min(selectedFeature, Math.max(0, modes.length - 1));
  const activeMode = modes[activeIndex] ?? modes[0];
  const maxModeRtp = Math.max(
    0.0001,
    ...modes.map((mode) => approximate(mode.rtp) * 100),
  );

  return (
    <>
      <dl className="analysis-kpis">
        <div>
          <dt>Base RTP</dt>
          <dd>
            <Exact value={baseRtp} unit=" pp" />
          </dd>
        </div>
        <div>
          <dt>Features</dt>
          <dd>
            <Exact value={featuresRtp} unit=" pp" />
          </dd>
        </div>
        <div>
          <dt>Total RTP</dt>
          <dd>
            <Exact value={report.creditedRtp} unit="%" />
          </dd>
        </div>
      </dl>

      <section
        className="studio-preview-card"
        data-tour="analyze-breakdown-features"
      >
        <h3>Feature contributions</h3>
        <p>
          Entry probability counts each paid round once. Visits count every
          entry. Retriggers extend an existing visit.
        </p>
        {(report.unexamined.numerator > 0n ||
          report.missing.numerator > 0n) && (
          <p role="status" className="analysis-provisional-status">
            Partial feature metrics. They include examined rounds only.
            {report.unexamined.numerator > 0n && (
              <>
                {" "}
                Probability awaiting inspection{" "}
                <Exact value={report.unexamined} />.
              </>
            )}
            {report.missing.numerator > 0n && (
              <>
                {" "}
                Missing probability <Exact value={report.missing} />.
              </>
            )}
          </p>
        )}

        <div className="analysis-stack" aria-hidden="true">
          {modes.map((mode) => {
            const val = approximate(mode.rtp) * 100;
            return (
              <i
                key={mode.label}
                style={{
                  flex: Math.max(val, 0.0001),
                  background: mode.color,
                }}
              />
            );
          })}
        </div>
        <div className="analysis-deep-keys" aria-hidden="true">
          {modes.map((mode) => (
            <span key={mode.label}>
              <i style={{ background: mode.color }} />
              {mode.label}
            </span>
          ))}
        </div>

        {report.features.length ? (
          <>
            <div className="studio-preview-line analysis-table-block">
              <div className="analysis-arow analysis-arow-labels">
                <span>Mode</span>
                <span>Entry rate</span>
                <span>Visits/rd</span>
                <span>RTP pts</span>
              </div>
              {modes.map((mode, index) => {
                const chosen = index === activeIndex;
                return (
                  <button
                    key={mode.label}
                    type="button"
                    className={`analysis-arow${chosen ? " chosen" : ""}`}
                    aria-pressed={chosen}
                    onClick={() => onSelectFeature(index)}
                  >
                    <span>{mode.label}</span>
                    <span>
                      {mode.feature ? (
                        <Exact value={mode.feature.entryProbability} />
                      ) : (
                        mode.entryText
                      )}
                    </span>
                    <span>
                      {mode.feature ? (
                        <Exact value={mode.feature.visitsPerRound} unit="" />
                      ) : (
                        mode.visitsText
                      )}
                    </span>
                    <span>
                      <Exact value={mode.rtp} unit=" pp" />
                    </span>
                  </button>
                );
              })}
            </div>

            {activeMode && (
              <div className="analysis-call">
                <strong>{activeMode.label}</strong> contributes{" "}
                <Exact value={activeMode.rtp} unit=" pp" />
                {(() => {
                  const share = shareFraction(
                    activeMode.rtp,
                    report.creditedRtp,
                  );
                  return share ? (
                    <>
                      {" "}
                      (<Exact value={share} unit="%" /> of credited RTP)
                    </>
                  ) : null;
                })()}
                .
              </div>
            )}

            <div className="analysis-feature-details">
              {report.features.map((feature, index) => {
                const {
                  path,
                  entryProbability,
                  visitsPerRound,
                  retriggersPerRound,
                  resetsPerRound,
                  rtp,
                  entries,
                  retriggers,
                  resets,
                } = feature;
                const color = modeColorAt(index + 1);
                const pct = Math.max(
                  0,
                  Math.min(100, ((approximate(rtp) * 100) / maxModeRtp) * 100),
                );
                const isReset = isHoldSpinFeature(feature, report, draft);
                const holdSpinAwards = isReset
                  ? summarizeHoldSpinAwards(path, report, draft)
                  : null;
                return (
                  <div
                    key={JSON.stringify(path)}
                    className="analysis-feature-block"
                  >
                    <div className="analysis-breakdown-heading">
                      <h4>{path.join(" / ")}</h4>
                      <strong>
                        <Exact value={rtp} unit=" pp" />
                      </strong>
                    </div>
                    <div className="analysis-mini" aria-hidden="true">
                      <i style={{ width: `${pct}%`, background: color }} />
                    </div>
                    <dl className="analysis-kpis analysis-kpis-4">
                      <div>
                        <dt>Entry probability</dt>
                        <dd>
                          <Exact value={entryProbability} />
                        </dd>
                      </div>
                      <div>
                        <dt>Visits per paid round</dt>
                        <dd>
                          <Exact value={visitsPerRound} unit="" />
                        </dd>
                      </div>
                      <div>
                        <dt>
                          {isReset
                            ? "Counter resets per paid round"
                            : "Retriggers per paid round"}
                        </dt>
                        <dd>
                          <Exact
                            value={
                              isReset ? resetsPerRound : retriggersPerRound
                            }
                            unit=""
                          />
                        </dd>
                      </div>
                      <div>
                        <dt>Credited inside feature</dt>
                        <dd>
                          <Exact value={rtp} unit=" pp" />
                        </dd>
                      </div>
                    </dl>
                    {holdSpinAwards &&
                      (holdSpinAwards.lockedCoinsRtp.numerator > 0n ||
                        holdSpinAwards.fullGridBonusRtp.numerator > 0n) && (
                        <dl className="analysis-kpis analysis-kpis-2">
                          <div>
                            <dt>Deferred locked coins RTP</dt>
                            <dd>
                              <Exact
                                value={holdSpinAwards.lockedCoinsRtp}
                                unit=" pp"
                              />
                            </dd>
                          </div>
                          <div>
                            <dt>Full-grid bonus RTP</dt>
                            <dd>
                              <Exact
                                value={holdSpinAwards.fullGridBonusRtp}
                                unit=" pp"
                              />
                            </dd>
                          </div>
                        </dl>
                      )}
                    <EventButtons
                      events={entries}
                      name="feature entry"
                      inspect={inspect}
                    />
                    {isReset ? (
                      <EventButtons
                        events={resets}
                        name="respin reset"
                        inspect={inspect}
                      />
                    ) : (
                      <EventButtons
                        events={retriggers}
                        name="retrigger"
                        inspect={inspect}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <p>
            {report.unexamined.numerator || report.missing.numerator
              ? "No feature entries in examined rounds."
              : "No feature entries in this selection."}
          </p>
        )}
      </section>
    </>
  );
}

function NaturalComparison({
  selection: { owner, run },
  payout,
}: {
  selection: SampleSelection;
  payout: string;
}) {
  type Comparison = Awaited<ReturnType<typeof loadComparison>>;
  const [state, setState] = useState<Result<Comparison>>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadComparison({ owner, run }, payout, signal).then(
      (data) => {
        if (!signal.aborted) setState({ data });
      },
      (error: unknown) => {
        if (!signal.aborted) setState({ error: generationMessage(error) });
      },
    );
    return () => controller.abort();
  }, [owner, run, payout]);
  if (!state) return <p role="status">Drawing independent natural rounds…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  const comparison = state.data;
  const pct = (ppm: number) => `${number.format(ppm / 10_000)}%`;
  const { repeat, matching, completed, attempted } = comparison;
  return (
    <>
      <p>
        Estimated natural composition within {multiplier(BigInt(payout))}.{" "}
        {matching.toLocaleString()} matches from {attempted.toLocaleString()}{" "}
        independent natural draws.
      </p>
      {completed < attempted && (
        <p>
          {comparison.evaluatorUnclassified} exceeded evaluator limits and{" "}
          {comparison.ledgerTruncated} exceeded replay limits. Frequencies
          describe completed matches.
        </p>
      )}
      {comparison.unallocatable > 0 && (
        <p>
          {comparison.unallocatable} natural rounds were outside the allocation
          domain.
        </p>
      )}
      {comparison.retainedTruncated > 0 && (
        <p>
          {comparison.retainedTruncated} retained ledgers exceeded the
          comparison limit. Experience fingerprints are available.
        </p>
      )}
      {matching > 0 && matching < comparison.minimumMatches && (
        <p>
          Few natural matches. Estimated frequencies can vary substantially.
        </p>
      )}
      <p>Chance that two draws show the same experience within this payout</p>
      <dl className="analysis-kpis analysis-kpis-2">
        <div>
          <dt>Natural estimate</dt>
          <dd>
            {repeat.observed === null ? "Unavailable" : pct(repeat.observed)}
          </dd>
        </div>
        <div>
          <dt>Final weighted pool</dt>
          <dd>{pct(repeat.current)}</dd>
        </div>
      </dl>
      {matching > 0 && (
        <details>
          <summary>Overlapping composition frequencies</summary>
          <div className="analysis-breakdown-list">
            {comparison.rows.map(({ family, label, observed, current }) => {
              const natPct = (observed / matching) * 100;
              const finPct = current / 10_000;
              return (
                <div
                  className="analysis-barline"
                  key={JSON.stringify([family, label])}
                >
                  <div className="analysis-breakdown-heading">
                    <span>
                      {families[family]} · {label}
                    </span>
                    <span>
                      Natural {pct((observed / matching) * 1_000_000)} · Final{" "}
                      {pct(current)}
                    </span>
                  </div>
                  <div className="analysis-mini" aria-hidden="true">
                    <i
                      style={{
                        width: `${Math.min(100, natPct)}%`,
                        background: "#ab97f8",
                      }}
                    />
                  </div>
                  <div className="analysis-mini" aria-hidden="true">
                    <i
                      style={{
                        width: `${Math.min(100, finPct)}%`,
                        background: "#68e5ca",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </>
  );
}

function ExperienceRow({
  experience,
  maxChance,
  color,
  inspect,
}: {
  experience: Breakdown["experiences"][number];
  maxChance: number;
  color: string;
  inspect: Inspect;
}) {
  const [selected, select] = useState(0);
  const event = experience.events[selected];
  if (!event) return null;
  const widthPct =
    maxChance > 0
      ? Math.max(
          0,
          Math.min(100, (approximate(experience.chance) / maxChance) * 100),
        )
      : 0;
  return (
    <div className="analysis-barline">
      <div className="analysis-breakdown-heading">
        <b>
          <code title={experience.fingerprint}>
            {experience.fingerprint.slice(0, 10)}
          </code>{" "}
          · {experience.events.length}{" "}
          {experience.events.length === 1 ? "seed" : "seeds"}
        </b>
        <strong>
          <Exact value={experience.chance} />
        </strong>
      </div>
      <div className="analysis-mini" aria-hidden="true">
        <i style={{ width: `${widthPct}%`, background: color }} />
      </div>
      <div className="analysis-breakdown-meta">
        {experience.events.length > 1 && (
          <label className="analysis-inline-select">
            Recorded seed
            <select
              value={selected}
              onChange={(change) => select(Number(change.currentTarget.value))}
            >
              {experience.events.map(({ ordinal }, i) => (
                <option key={ordinal} value={i}>
                  Seed {ordinal}
                </option>
              ))}
            </select>
          </label>
        )}
        {event.sequence === null ? (
          <p className="analysis-hint">
            Recorded event unavailable for this seed within the inspection
            budget.
          </p>
        ) : (
          <EventButtons
            events={[{ ordinal: event.ordinal, sequence: event.sequence }]}
            name="experience"
            inspect={inspect}
          />
        )}
      </div>
    </div>
  );
}

function Diversity({
  report,
  analysis,
  selection,
  payout,
  selectedRange,
  onSelectRange,
  inspect,
}: {
  report: Breakdown;
  analysis: Analysis;
  selection: SampleSelection;
  payout: string;
  selectedRange: number;
  onSelectRange: (index: number) => void;
  inspect: Inspect;
}) {
  const [limit, setLimit] = useState(8);
  const [compare, setCompare] = useState(false);
  const counts = rangeSeedCounts(analysis);
  const distinctGridPct =
    report.seeds > 0 ? (100 * report.grids) / report.seeds : 0;
  const maxExpChance = Math.max(
    0,
    ...report.experiences.map((exp) => approximate(exp.chance)),
  );

  return (
    <>
      <dl className="analysis-kpis analysis-kpis-4">
        <div>
          <dt>Distinct seeds</dt>
          <dd>{report.seeds.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Distinct grids</dt>
          <dd>{report.grids.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Distinct patterns</dt>
          <dd>{report.patterns.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Distinct experiences</dt>
          <dd>{report.experiences.length.toLocaleString()}</dd>
        </div>
      </dl>

      <section className="studio-preview-card">
        <h3>Variety within payouts</h3>
        <p>
          Choose a range to inspect how retained seeds and weight are shared.
        </p>
        <div className="analysis-formula">
          Distinct grids / seeds = {report.grids.toLocaleString()} ÷{" "}
          {report.seeds.toLocaleString()} ={" "}
          {report.seeds > 0 ? `${compact.format(distinctGridPct)}%` : "—"}
        </div>
        <div className="analysis-table-block">
          <div className="analysis-arow analysis-arow-labels">
            <span>Range</span>
            <span>Seeds</span>
            <span>Payouts</span>
            <span>Chance</span>
          </div>
          {ranges.map(({ label }, index) => {
            const range = analysis.final.ranges[index];
            const seedCount = counts[index] ?? 0;
            const payoutCount = range?.returns.length ?? 0;
            const chosen = index === selectedRange;
            return (
              <button
                key={label}
                type="button"
                className={`analysis-arow${chosen ? " chosen" : ""}`}
                aria-pressed={chosen}
                onClick={() => onSelectRange(index)}
              >
                <span>{label}</span>
                <span>{seedCount.toLocaleString()}</span>
                <span>{payoutCount || "—"}</span>
                <span>{range ? <Exact value={range.probability} /> : "—"}</span>
              </button>
            );
          })}
        </div>
        <p className="analysis-hint">
          Different seeds can reveal the same grids. Patterns track winning
          paths and positions. Experiences include recorded grids, awards, and
          round progression.
        </p>
      </section>

      {report.experiences.length > 0 && (
        <section className="studio-preview-card">
          <h3>Experience concentration</h3>
          <p>Relative assigned probability across retained experiences.</p>
          <div
            className="analysis-breakdown-list"
            aria-label="Experiences by retained seed count"
          >
            {report.experiences.slice(0, limit).map((experience, index) => (
              <ExperienceRow
                key={experience.fingerprint}
                experience={experience}
                maxChance={maxExpChance}
                color={modeColorAt(index)}
                inspect={inspect}
              />
            ))}
            {report.experiences.length > limit && (
              <button
                type="button"
                className="studio-preview-outline analysis-small-btn"
                onClick={() => setLimit((n) => n + 8)}
              >
                Show more experiences
              </button>
            )}
          </div>
        </section>
      )}

      <section className="studio-preview-card">
        <h3>Natural composition</h3>
        {payout && report.seeds > 0 ? (
          <>
            <button
              type="button"
              className={
                compare ? "studio-preview-outline" : "studio-preview-soft"
              }
              onClick={() => setCompare((shown) => !shown)}
            >
              {compare
                ? "Close natural comparison"
                : "Compare independent natural draws"}
            </button>
            {compare && (
              <NaturalComparison selection={selection} payout={payout} />
            )}
          </>
        ) : (
          <p>
            Choose an exact payout with retained seeds to compare its
            composition.
          </p>
        )}
      </section>
    </>
  );
}

type Ledger = Awaited<ReturnType<typeof readRecordedRound>>;

function EventInspector({
  selection: { owner, run },
  analysis,
  reference,
  layout,
  onClose,
}: {
  selection: SampleSelection;
  analysis: Analysis;
  reference: RecordedEvent;
  layout?: Layout;
  onClose: () => void;
}) {
  const [state, setState] = useState<Result<Ledger>>();
  const { ordinal, sequence } = reference;
  const [index, setIndex] = useState(sequence);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void readRecordedRound(
      { owner, run },
      analysis,
      { ordinal, sequence },
      signal,
    ).then(
      (data) => {
        if (!signal.aborted) setState({ data });
      },
      (error: unknown) => {
        if (!signal.aborted) setState({ error: generationMessage(error) });
      },
    );
    return () => controller.abort();
  }, [owner, run, analysis, ordinal, sequence]);
  if (!state) return <p role="status">Loading recorded round…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  const { data } = state;
  const event = data[index];
  if (!event) return null;
  const { payload } = event;
  let grid: (string | null)[][] | undefined;
  let lockedValues = new Map<string, bigint>();
  for (const frame of data.slice(0, index + 1)) {
    switch (frame.payload.kind) {
      case "feature-entered":
      case "feature-exited":
        grid = undefined;
        lockedValues = new Map();
        break;
      case "spin-started":
        grid = undefined;
        break;
      case "grid-revealed":
      case "cells-revealed":
        grid = frame.payload.columns;
        if (
          "lockedValues" in frame.payload &&
          frame.payload.lockedValues !== undefined
        ) {
          lockedValues = new Map(
            frame.payload.lockedValues.map(([pos, amt]) => [String(pos), amt]),
          );
        }
        break;
      case "grid-transformed":
        grid = frame.payload.after;
        if (frame.payload.lockedValues !== undefined) {
          lockedValues = new Map(
            frame.payload.lockedValues.map(([pos, amt]) => [String(pos), amt]),
          );
        }
        break;
    }
  }
  const name =
    payload.kind.charAt(0).toUpperCase() +
    payload.kind.slice(1).replaceAll("-", " ");
  return (
    <div className="analysis-event-inspector">
      <div className="analysis-kv-row">
        <h3>Recorded event</h3>
        <button
          type="button"
          className="studio-preview-outline analysis-small-btn"
          onClick={onClose}
        >
          Clear
        </button>
      </div>
      <p>
        Seed {ordinal} · event {index + 1} of {data.length}
      </p>
      <h4 className="analysis-event-name">{name}</h4>
      <p>{event.modePath.join(" / ")}</p>
      {grid &&
        (() => {
          const colCount = grid.length;
          const rowCount =
            grid.reduce((max, column) => Math.max(max, column.length), 0) || 3;
          const dense = colCount >= 6 || rowCount >= 5;
          const applicableLayout =
            layout !== undefined &&
            layout.heights.length === colCount &&
            layout.heights.every((height) => height >= 1 && height <= rowCount)
              ? layout
              : undefined;
          return (
            <div className="analysis-event-grid-wrap">
              <table
                className="analysis-event-grid"
                data-dense={dense ? "true" : undefined}
              >
                <caption>Recorded grid</caption>
                <tbody>
                  {Array.from({ length: rowCount }, (_, row) => (
                    <tr key={row}>
                      {grid.map((column, col) => {
                        const raw = column[row] ?? null;
                        const locked = lockedValues.get(`${col},${row}`);
                        const inactive =
                          raw === null &&
                          locked === undefined &&
                          applicableLayout !== undefined &&
                          !isActive(applicableLayout, [col, row]);
                        if (inactive) {
                          return (
                            <td
                              key={col}
                              className="is-inactive"
                              data-inactive="true"
                              aria-label="Inactive cell"
                            />
                          );
                        }
                        return (
                          <td
                            key={col}
                            data-empty={raw === null ? "true" : undefined}
                          >
                            {raw ?? "—"}
                            {locked !== undefined
                              ? ` (${multiplier(locked)})`
                              : ""}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      {payload.kind === "award-applied" && (
        <p>
          {"id" in payload && /^feat-\d+-full-grid$/u.test(payload.id)
            ? "Full-grid bonus · "
            : "id" in payload && /^feat-\d+-lock-\d+-\d+$/u.test(payload.id)
              ? "Deferred locked coin · "
              : ""}
          Requested {multiplier(payload.requested)} · Credited{" "}
          {multiplier(event.delta)}
        </p>
      )}
      {payload.kind === "variable-set" && (
        <p>
          {payload.id} · {String(payload.previous?.value ?? "—")} →{" "}
          {String(payload.value.value)}
        </p>
      )}
      {payload.kind === "grid-transformed" && (
        <p>
          {payload.action} · {payload.operation}
          {payload.lockedValues &&
            payload.lockedValues.length > 0 &&
            ` · ${payload.lockedValues.length} locked coins (${multiplier(
              payload.lockedValues.reduce((acc, [, amt]) => acc + amt, 0n),
            )})`}
          {payload.heldCells &&
            (!payload.lockedValues || payload.lockedValues.length === 0) &&
            payload.heldCells.some((c) => c.scope === "feature") &&
            ` · ${payload.heldCells.filter((c) => c.scope === "feature").length} sticky`}
          {payload.collected > 0n && ` · +${multiplier(payload.collected)}`}
        </p>
      )}
      {payload.kind === "win-rules-evaluated" &&
        payload.candidates.some(
          (c) =>
            c.disposition === "accepted" && "ways" in c && c.ways && c.ways > 1,
        ) && (
          <p>
            {payload.candidates
              .filter((c) => c.disposition === "accepted")
              .map((c) =>
                "ways" in c && c.ways && c.ways > 1
                  ? `${c.symbolId} (${c.ways} ways)`
                  : c.symbolId,
              )
              .join(", ")}
          </p>
        )}
      <p>Running total {multiplier(event.runningTotal)}</p>
      <div className="analysis-event-actions">
        <button
          type="button"
          className="studio-preview-outline analysis-small-btn"
          disabled={index === 0}
          onClick={() => setIndex(index - 1)}
        >
          Previous event
        </button>
        <button
          type="button"
          className="studio-preview-outline analysis-small-btn"
          disabled={index === data.length - 1}
          onClick={() => setIndex(index + 1)}
        >
          Next event
        </button>
      </div>
    </div>
  );
}

function useMatchingDraftLayout(
  draft: LinesDraft | undefined,
  mathHash: string,
  enabled: boolean,
): Layout | undefined {
  const draftLayout = draft?.winRules?.layout;
  const [resolved, setResolved] = useState<{
    draft: LinesDraft;
    mathHash: string | null;
  } | null>(null);
  useEffect(() => {
    if (!enabled || !draft || draftLayout === undefined) return;
    let active = true;
    void Promise.resolve()
      .then(() => resolveLines(linesAuthoringJson(draft)))
      .then(
        ({ mathHash: nextMathHash }) => {
          if (active) setResolved({ draft, mathHash: nextMathHash });
        },
        () => {
          if (active) setResolved({ draft, mathHash: null });
        },
      );
    return () => {
      active = false;
    };
  }, [enabled, draft, draftLayout]);
  if (
    !enabled ||
    !draft ||
    draftLayout === undefined ||
    resolved?.draft !== draft ||
    resolved.mathHash !== mathHash
  ) {
    return undefined;
  }
  return draftLayout;
}

export function BreakdownInspector({
  state,
  analysis,
  selection,
  draft,
  onDimensionChange,
  onClearEvent,
  onOpenCompare,
  onInspectPayouts,
}: {
  state: BreakdownInspectorState | null;
  analysis: Analysis;
  selection: SampleSelection;
  draft: LinesDraft | undefined;
  onDimensionChange: (dimension: "symbols" | "paylines") => void;
  onClearEvent: () => void;
  onOpenCompare: () => void;
  onInspectPayouts: (rangeIndex: number) => void;
}) {
  const eventLayout = useMatchingDraftLayout(
    draft,
    analysis.mathHash,
    Boolean(state?.report && state.selection.reference),
  );
  if (!state || !state.report) {
    return (
      <div className="analysis-inspector-body">
        <h2>{state?.view ?? "Breakdown"}</h2>
        <p>Choose a recorded event or breakdown item to inspect its details.</p>
      </div>
    );
  }
  const { view, report, selection: sel } = state;

  const eventSection = sel.reference ? (
    <div className="studio-preview-line">
      <EventInspector
        key={`${sel.reference.ordinal}/${sel.reference.sequence}`}
        selection={selection}
        analysis={analysis}
        reference={sel.reference}
        {...(eventLayout !== undefined && {
          layout: eventLayout,
        })}
        onClose={onClearEvent}
      />
    </div>
  ) : (
    <div className="studio-preview-line">
      <h3>Recorded event</h3>
      <p>Choose a recorded event to inspect its round.</p>
    </div>
  );

  if (view === "Symbols & Lines") {
    if (sel.dimension === "paylines") {
      const lineGroups = groupLines(report, draft);
      const activeLine =
        lineGroups.find((line) => line.id === sel.selectedLine) ??
        lineGroups[0];
      const rank = activeLine
        ? 1 +
          lineGroups.filter((line) => line.approxRtp > activeLine.approxRtp)
            .length
        : null;
      return (
        <div className="analysis-inspector-body">
          {activeLine ? (
            <>
              <h2>Line {activeLine.label}</h2>
              <p>Base payline attribution</p>
              <div className="analysis-kv-list">
                <div className="analysis-kv-row">
                  <span>RTP points</span>
                  <strong>
                    <Exact value={activeLine.rtp} unit=" pp" />
                  </strong>
                </div>
                {rank !== null && (
                  <div className="analysis-kv-row">
                    <span>Rank</span>
                    <strong>
                      {rank} of {lineGroups.length}
                    </strong>
                  </div>
                )}
              </div>
              {activeLine.rows && (
                <div className="studio-preview-line">
                  <small>Rows from reel 1 to {activeLine.rows.length}</small>
                  <div className="analysis-calc">
                    {activeLine.rows.map((row) => row + 1).join(" → ")}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <h2>Paylines</h2>
              <p>No payline-attributed awards in this selection.</p>
            </>
          )}
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            onClick={() => onDimensionChange("symbols")}
          >
            View symbols
          </button>
          {eventSection}
        </div>
      );
    }

    const symbolGroups = groupSymbols(report, draft);
    const activeSymbol =
      symbolGroups.find((group) => group.key === sel.selectedSymbol) ??
      symbolGroups[0];
    const share = activeSymbol
      ? shareFraction(activeSymbol.rtp, report.creditedRtp)
      : null;

    return (
      <div className="analysis-inspector-body">
        {activeSymbol ? (
          <>
            <div className="analysis-key">
              <SymbolBadge
                symbol={activeSymbol.symbol}
                label={activeSymbol.label}
                color={activeSymbol.color}
                large
              />
              <h2>{activeSymbol.label}</h2>
            </div>
            <div className="analysis-kv-list">
              <div className="analysis-kv-row">
                <span>RTP points</span>
                <strong>
                  <Exact value={activeSymbol.rtp} unit=" pp" />
                </strong>
              </div>
              <div className="analysis-kv-row">
                <span>Share of RTP</span>
                <strong>
                  {share ? <Exact value={share} unit="%" /> : "—"}
                </strong>
              </div>
            </div>
            {activeSymbol.awards.length > 0 && (
              <div className="studio-preview-line">
                <h3>By line &amp; rule</h3>
                <p>RTP points attributed</p>
                {activeSymbol.awards.slice(0, 6).map((award) => {
                  const subShare = shareFraction(award.rtp, activeSymbol.rtp);
                  const pct = subShare
                    ? Math.max(0, Math.min(100, approximate(subShare) * 100))
                    : 0;
                  const label =
                    [award.line, award.rule, award.mode.join(" / ")]
                      .filter(Boolean)
                      .join(" · ") || "Award";
                  return (
                    <div
                      key={JSON.stringify([
                        award.mode,
                        award.rule,
                        award.line,
                        award.symbol,
                      ])}
                    >
                      <div className="analysis-kv-row">
                        <span>{label}</span>
                        <strong>
                          <Exact value={award.rtp} unit=" pp" />
                        </strong>
                      </div>
                      <div className="analysis-mini" aria-hidden="true">
                        <i
                          style={{
                            width: `${pct}%`,
                            background: activeSymbol.color,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <>
            <h2>Symbols</h2>
            <p>No awards attributed in this selection.</p>
          </>
        )}
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={() => onDimensionChange("paylines")}
        >
          Explore line returns
        </button>
        {eventSection}
      </div>
    );
  }

  if (view === "Features") {
    const featuresRtp = report.features.reduce(
      (total, item) => sum(total, item.rtp),
      zeroFraction,
    );
    const baseRtp = subtractFraction(report.creditedRtp, featuresRtp);
    const featureIndex = sel.selectedFeature - 1;
    const selectedFeature =
      featureIndex >= 0 ? report.features[featureIndex] : undefined;
    const modeRtp = selectedFeature ? selectedFeature.rtp : baseRtp;
    const share = shareFraction(modeRtp, report.creditedRtp);

    return (
      <div className="analysis-inspector-body">
        <h2>
          {selectedFeature ? selectedFeature.path.join(" / ") : "Base game"}
        </h2>
        <p>Per paid round</p>
        <div className="analysis-kv-list">
          <div className="analysis-kv-row">
            <span>Entry rate</span>
            <strong>
              {selectedFeature ? (
                <Exact value={selectedFeature.entryProbability} />
              ) : (
                "100%"
              )}
            </strong>
          </div>
          <div className="analysis-kv-row">
            <span>Visits per round</span>
            <strong>
              {selectedFeature ? (
                <Exact value={selectedFeature.visitsPerRound} unit="" />
              ) : (
                "1"
              )}
            </strong>
          </div>
          {selectedFeature &&
            (() => {
              const isReset = isHoldSpinFeature(selectedFeature, report, draft);
              const holdSpinAwards = isReset
                ? summarizeHoldSpinAwards(selectedFeature.path, report, draft)
                : null;
              return (
                <>
                  <div className="analysis-kv-row">
                    <span>
                      {isReset
                        ? "Counter resets per round"
                        : "Retriggers per round"}
                    </span>
                    <strong>
                      <Exact
                        value={
                          isReset
                            ? selectedFeature.resetsPerRound
                            : selectedFeature.retriggersPerRound
                        }
                        unit=""
                      />
                    </strong>
                  </div>
                  {holdSpinAwards &&
                    holdSpinAwards.lockedCoinsRtp.numerator > 0n && (
                      <div className="analysis-kv-row">
                        <span>Deferred locked coins</span>
                        <strong>
                          <Exact
                            value={holdSpinAwards.lockedCoinsRtp}
                            unit=" pp"
                          />
                        </strong>
                      </div>
                    )}
                  {holdSpinAwards &&
                    holdSpinAwards.fullGridBonusRtp.numerator > 0n && (
                      <div className="analysis-kv-row">
                        <span>Full-grid bonus</span>
                        <strong>
                          <Exact
                            value={holdSpinAwards.fullGridBonusRtp}
                            unit=" pp"
                          />
                        </strong>
                      </div>
                    )}
                </>
              );
            })()}
          <div className="analysis-kv-row">
            <span>Share of RTP</span>
            <strong>{share ? <Exact value={share} unit="%" /> : "—"}</strong>
          </div>
        </div>
        <div className="analysis-formula">
          {selectedFeature ? (
            <>
              Credited inside feature ={" "}
              <Exact value={selectedFeature.rtp} unit=" pp" />
            </>
          ) : (
            <>
              Base RTP = <Exact value={baseRtp} unit=" pp" />
            </>
          )}
        </div>
        <p className="analysis-hint">
          Nested awards belong to the mode that paid them.
        </p>
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={onOpenCompare}
        >
          Compare runs
        </button>
        {eventSection}
      </div>
    );
  }

  const counts = rangeSeedCounts(analysis);
  const rangeIndex = Math.max(
    0,
    Math.min(sel.selectedPoolRange, ranges.length - 1),
  );
  const range = analysis.final.ranges[rangeIndex];
  const rangeSeeds = counts[rangeIndex] ?? 0;
  const distinctGridPct =
    report.seeds > 0 ? (100 * report.grids) / report.seeds : 0;
  const extraCopies = Math.max(0, report.seeds - report.grids);

  return (
    <div className="analysis-inspector-body">
      <h2>
        {analysis.wager === 1_000_000n
          ? (rangeTitles[rangeIndex] ?? ranges[rangeIndex]?.label ?? "Pool")
          : (rangesForWager(analysis.wager)[rangeIndex]?.label ?? "Pool")}
      </h2>
      <p>Retained seeds</p>
      <div className="analysis-kv-list">
        <div className="analysis-kv-row">
          <span>Round chance</span>
          <strong>{range ? <Exact value={range.probability} /> : "—"}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>Range seeds</span>
          <strong>{rangeSeeds.toLocaleString()}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>Distinct grids</span>
          <strong>{report.grids.toLocaleString()}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>Extra copies</span>
          <strong>{extraCopies.toLocaleString()}</strong>
        </div>
      </div>
      <div className="studio-preview-line">
        <small>Distinct grids / seeds</small>
        <div className="analysis-out">
          {report.seeds > 0 ? `${compact.format(distinctGridPct)}%` : "—"}
        </div>
        <div className="analysis-mini" aria-hidden="true">
          <i
            style={{
              width: `${Math.max(0, Math.min(100, distinctGridPct))}%`,
              background: "#68e5ca",
            }}
          />
        </div>
      </div>
      <div className="analysis-formula">
        {report.grids.toLocaleString()} ÷ {report.seeds.toLocaleString()} ={" "}
        {report.seeds > 0 ? `${compact.format(distinctGridPct)}%` : "—"}
      </div>
      <p className="analysis-hint">
        Inspect both duplication and concentration. Different seeds can carry
        very different probabilities.
      </p>
      <button
        type="button"
        className="studio-preview-outline studio-preview-full"
        onClick={() => onInspectPayouts(rangeIndex)}
      >
        Inspect payouts
      </button>
      {eventSection}
    </div>
  );
}

export function BreakdownView({
  view,
  analysis,
  selection: { owner, run },
  draft,
  payout,
  selectPayout,
  breakdownSelection,
  onBreakdownSelectionChange,
  onInspectorStateChange,
}: {
  view: BreakdownName;
  analysis: Analysis;
  selection: SampleSelection;
  draft: LinesDraft | undefined;
  payout: string;
  selectPayout: (payout: string) => void;
  breakdownSelection: BreakdownSelectionState;
  onBreakdownSelectionChange: (next: BreakdownSelectionState) => void;
  onInspectorStateChange: (state: BreakdownInspectorState) => void;
}) {
  const { openInspector } = useStageInspector();
  const [attempt, setAttempt] = useState(0);
  const [report, setReport] = useState<{
    payout: string;
    attempt: number;
    result: Result<Breakdown>;
  }>();
  const state =
    report?.payout === payout && report.attempt === attempt
      ? report.result
      : undefined;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadBreakdown({ owner, run }, analysis, payout, signal).then(
      (data) => {
        if (!signal.aborted) setReport({ payout, attempt, result: { data } });
      },
      (error: unknown) => {
        if (!signal.aborted)
          setReport({
            payout,
            attempt,
            result: { error: generationMessage(error) },
          });
      },
    );
    return () => controller.abort();
  }, [owner, run, analysis, payout, attempt]);

  const data = state && "data" in state ? state.data : undefined;

  useEffect(() => {
    onInspectorStateChange({
      view,
      payout,
      report: data,
      selection: breakdownSelection,
    });
  }, [view, payout, data, breakdownSelection, onInspectorStateChange]);

  const inspect: Inspect = (event) => {
    onBreakdownSelectionChange({
      ...breakdownSelection,
      reference: event,
    });
    openInspector();
  };

  const options = analysis.planned.ranges.flatMap((range) => range.returns);
  const incomplete = analysis.final.missing.numerator > 0n;

  return (
    <section className="analysis-main" aria-label={view}>
      <div className="analysis-header">
        <h2 className="analysis-header-title">{view}</h2>
        <div className="analysis-header-meta">
          <span className="analysis-run-tag">
            {incomplete ? "Provisional pool" : "Completed pool"} · Run{" "}
            {run.id.slice(0, 8)}
          </span>
          <label className="analysis-breakdown-filter">
            <span className="analysis-visually-hidden">Breakdown payout</span>
            <select
              aria-label="Breakdown payout"
              value={payout}
              onChange={(event) => {
                onBreakdownSelectionChange({
                  ...breakdownSelection,
                  reference: undefined,
                });
                selectPayout(event.currentTarget.value);
              }}
            >
              <option value="">All payouts</option>
              {options.map(({ payout: optionPayout }) => (
                <option
                  key={optionPayout.toString()}
                  value={optionPayout.toString()}
                >
                  {multiplier(optionPayout)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {data && data.unexamined.numerator > 0n && (
        <p role="status" className="analysis-provisional-status">
          <Exact value={data.unexamined} /> of paid-round probability exceeded
          the event work limit. Those rounds still count in the fingerprint
          totals.
        </p>
      )}

      {!state && (
        <div className="studio-preview-card">
          <p role="status">Reconciling recorded rounds…</p>
        </div>
      )}
      {state && "error" in state && (
        <div className="studio-preview-card">
          <p role="alert">{state.error}</p>
          <button
            type="button"
            className="studio-preview-outline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Retry breakdown
          </button>
        </div>
      )}

      {data && view === "Symbols & Lines" && (
        <Symbols
          key={payout}
          report={data}
          draft={draft}
          selection={breakdownSelection}
          onSelectSymbol={(key) => {
            onBreakdownSelectionChange({
              ...breakdownSelection,
              selectedSymbol: key,
            });
            openInspector();
          }}
          onSelectLine={(id) => {
            onBreakdownSelectionChange({
              ...breakdownSelection,
              selectedLine: id,
            });
            openInspector();
          }}
          onDimensionChange={(dimension) =>
            onBreakdownSelectionChange({
              ...breakdownSelection,
              dimension,
            })
          }
          inspect={inspect}
        />
      )}
      {data && view === "Features" && (
        <Features
          report={data}
          draft={draft}
          selectedFeature={breakdownSelection.selectedFeature}
          onSelectFeature={(index) => {
            onBreakdownSelectionChange({
              ...breakdownSelection,
              selectedFeature: index,
            });
            openInspector();
          }}
          inspect={inspect}
        />
      )}
      {data && view === "Pool Diversity" && (
        <Diversity
          key={payout}
          report={data}
          analysis={analysis}
          selection={{ owner, run }}
          payout={payout}
          selectedRange={breakdownSelection.selectedPoolRange}
          onSelectRange={(index) => {
            onBreakdownSelectionChange({
              ...breakdownSelection,
              selectedPoolRange: index,
            });
            openInspector();
          }}
          inspect={inspect}
        />
      )}

      {data && (
        <p className="analysis-hint">
          Final · Exact assigned weights. Probability represented{" "}
          <Exact value={data.coverage} /> · Missing{" "}
          <Exact value={data.missing} />. Probabilities and RTP contributions
          use all paid rounds as the denominator.
        </p>
      )}
    </section>
  );
}
