import type {
  BreakdownName,
  BreakdownSelectionState,
  BreakdownInspectorState,
  Result,
  Inspect,
} from "./breakdown-view/grouping";
import type { Analysis } from "./evidence";
import type { SampleSelection } from "./sampling";
import type { LinesDraft } from "../model/lines-draft";
import { useStageInspector } from "../stage-kit/inspector-slot";
import { useState, useEffect } from "react";
import { loadBreakdown } from "./breakdown";
import type { Breakdown } from "./breakdown";
import { generationMessage } from "../runs/client";
import { multiplier } from "../model/live-mix-display";
import { Exact } from "./breakdown-view/parts";
import { Symbols } from "./breakdown-view/symbols";
import { Features } from "./breakdown-view/features";
import { Diversity } from "./breakdown-view/comparison";

export { breakdownViews } from "./breakdown-view/grouping";
export type {
  BreakdownName,
  BreakdownSelectionState,
  BreakdownInspectorState,
} from "./breakdown-view/grouping";
export { BreakdownInspector } from "./breakdown-view/inspector";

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
