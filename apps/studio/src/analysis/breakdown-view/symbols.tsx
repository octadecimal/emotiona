import type { Breakdown } from "../breakdown";
import type { LinesDraft } from "../../model/lines-draft";
import {
  groupSymbols,
  groupLines,
  zeroFraction,
  shareFraction,
  compact,
  matchSymbol,
  colorAt,
  formatRuleLabel,
  modeColorAt,
} from "./grouping";
import type { BreakdownSelectionState, Inspect } from "./grouping";
import { useState } from "react";
import { draftDimensions } from "../../model/grid-dimensions";
import { defaultDimensions } from "../../round-contract/composed";
import { sum } from "../../round-contract/allocation-fraction";
import { approximate } from "../report";
import { SymbolBadge, Exact, PaylineHeatmap, EventButtons } from "./parts";

export function Symbols({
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
