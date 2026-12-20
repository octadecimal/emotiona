import { linesAuthoringJson } from "../../model/lines-draft";
import type { LinesDraft } from "../../model/lines-draft";
import type { Layout } from "../../round-contract/topology";
import { useState, useEffect } from "react";
import { resolveLines } from "../../round-contract/resolution";
import {
  groupLines,
  groupSymbols,
  shareFraction,
  zeroFraction,
  subtractFraction,
  isHoldSpinFeature,
  summarizeHoldSpinAwards,
  rangeSeedCounts,
  rangeTitles,
  compact,
} from "./grouping";
import type { BreakdownInspectorState } from "./grouping";
import type { Analysis } from "../evidence";
import type { SampleSelection } from "../sampling";
import { EventInspector } from "./event-inspector";
import { Exact, SymbolBadge } from "./parts";
import { approximate, ranges, rangesForWager } from "../report";
import { sum } from "../../round-contract/allocation-fraction";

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
