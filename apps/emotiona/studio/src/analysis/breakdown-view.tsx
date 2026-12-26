import type {
  BreakdownName,
  BreakdownSelectionState,
  BreakdownInspectorState,
  Result,
} from "./breakdown-view/grouping";
import type { Analysis } from "./evidence";
import type { SampleSelection } from "./sampling";
import type { LinesDraft } from "../model/lines-draft";
import { Skeleton } from "@slotbench/ui/skeleton";
import { useStageInspector } from "../stage-kit/inspector-slot";
import { useState, useEffect } from "react";
import { loadBreakdown } from "./breakdown";
import type { Breakdown } from "./breakdown";
import { generationMessage } from "../runs/client";
import { multiplier } from "../model/live-mix-display";
import {
  BreakdownError,
  BreakdownNotice,
  BreakdownTabs,
  Exact,
  PanelFooter,
  PanelHeading,
} from "./breakdown-view/parts";
import { Symbols } from "./breakdown-view/symbols";
import { Features } from "./breakdown-view/features";
import { Diversity } from "./breakdown-view/comparison";
import "./breakdowns.css";

export { breakdownViews } from "./breakdown-view/grouping";
export type {
  BreakdownName,
  BreakdownSelectionState,
  BreakdownInspectorState,
} from "./breakdown-view/grouping";
export { BreakdownInspector } from "./breakdown-view/inspector";

const attribution = [
  { id: "symbols", label: "Symbols", tour: "analyze-breakdown-symbols-tab" },
  { id: "paylines", label: "Paylines", tour: "analyze-breakdown-paylines-tab" },
  { id: "awards", label: "Awards" },
] as const;

const diversity = [
  { id: "ranges", label: "Ranges" },
  { id: "experiences", label: "Experiences" },
  { id: "natural", label: "Natural play" },
] as const;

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
    analysis: Analysis;
    payout: string;
    attempt: number;
    result: Result<Breakdown>;
  }>();
  const state =
    report?.analysis === analysis &&
    report.payout === payout &&
    report.attempt === attempt
      ? report.result
      : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadBreakdown({ owner, run }, analysis, payout, signal).then(
      (data) => {
        if (!signal.aborted)
          setReport({ analysis, payout, attempt, result: { data } });
      },
      (error: unknown) => {
        if (!signal.aborted)
          setReport({
            analysis,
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

  const selectItem = (item: Partial<BreakdownSelectionState>, open = false) => {
    onBreakdownSelectionChange({
      ...breakdownSelection,
      ...item,
      inspectorTab: "details",
      reference: undefined,
    });
    if (open) openInspector();
  };
  const changePayout = (next: string) => {
    selectItem({});
    selectPayout(next);
  };
  const options = analysis.planned.ranges.flatMap((range) => range.returns);
  const incomplete = analysis.final.missing.numerator > 0n;
  const payoutLabel = payout ? multiplier(BigInt(payout)) : undefined;
  // Every view's last panel ends with this line.
  const coverage = (
    <p>
      Figures count all paid rounds. Final pool, exact assigned weights:{" "}
      <Exact value={analysis.final.coverage} /> of probability represented,{" "}
      <Exact value={analysis.final.missing} /> missing.
    </p>
  );

  return (
    <section
      className="analysis-main analysis-breakdown"
      aria-label={view}
      data-tour={
        view === "Symbols & Lines" && report && "data" in report.result
          ? "analyze-breakdown-symbols"
          : undefined
      }
    >
      <div className="breakdown-setup">
        <label className="breakdown-payout">
          <small>Payout</small>
          <select
            aria-label="Breakdown payout"
            value={payout}
            onChange={(event) => changePayout(event.currentTarget.value)}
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
        <small className="breakdown-seed-count">
          {data
            ? data.seeds.toLocaleString() +
              (data.seeds === 1 ? " retained seed" : " retained seeds")
            : !state && "Reading recorded rounds…"}
        </small>
        {view === "Symbols & Lines" && (
          <BreakdownTabs
            label="Attribution dimension"
            value={breakdownSelection.dimension}
            options={attribution}
            select={(dimension) => selectItem({ dimension })}
          />
        )}
        {view === "Pool Diversity" && (
          <BreakdownTabs
            label="Pool diversity views"
            value={breakdownSelection.poolView ?? "ranges"}
            options={diversity}
            select={(poolView) => selectItem({ poolView })}
          />
        )}
      </div>

      {incomplete && (
        <BreakdownNotice>
          <strong>Provisional pool. Some planned payouts have no seed.</strong>{" "}
          <Exact value={analysis.final.coverage} /> of probability is
          represented and <Exact value={analysis.final.missing} /> is missing.
          {view === "Features" &&
            " Feature figures cover examined rounds only."}
        </BreakdownNotice>
      )}
      {data && data.unexamined.numerator > 0n && (
        <BreakdownNotice>
          <strong>
            <Exact value={data.unexamined} /> of paid-round probability passed
            the event work limit.
          </strong>{" "}
          Those rounds still count in the seed, grid and pattern totals.
          {view === "Features" &&
            " Feature figures cover examined rounds only."}
        </BreakdownNotice>
      )}

      {!state && (
        <div className="breakdown-panel">
          <PanelHeading
            title={view === "Symbols & Lines" ? "RTP by symbol" : view}
          />
          <Skeleton
            rows={6}
            key={payout + "/" + attempt}
            label="Reading recorded rounds…"
          />
          <PanelFooter>{coverage}</PanelFooter>
        </div>
      )}
      {state && "error" in state && (
        <BreakdownError
          title="Could not read this breakdown"
          description="Your run and draft are unchanged."
          error={state.error}
          retry={() => setAttempt((n) => n + 1)}
        />
      )}

      {data && view === "Symbols & Lines" && (
        <Symbols
          key={payout}
          report={data}
          coverage={coverage}
          draft={draft}
          selection={breakdownSelection}
          payout={payout}
          showAll={() => changePayout("")}
          select={(item) => selectItem(item, true)}
        />
      )}
      {data && view === "Features" && (
        <Features
          report={data}
          coverage={coverage}
          draft={draft}
          selectedFeature={breakdownSelection.selectedFeature}
          payoutLabel={payoutLabel}
          plannedRtp={payout === "" ? analysis.planned.rtp : undefined}
          showAll={() => changePayout("")}
          onSelectFeature={(selectedFeature) =>
            selectItem({ selectedFeature }, true)
          }
        />
      )}
      {data && view === "Pool Diversity" && (
        <Diversity
          key={payout}
          report={data}
          coverage={coverage}
          analysis={analysis}
          selection={{ owner, run }}
          payout={payout}
          selected={breakdownSelection}
          onSelectRange={(selectedPoolRange) =>
            selectItem({ selectedPoolRange }, true)
          }
          onSelectExperience={(selectedExperience) =>
            selectItem({ selectedExperience }, true)
          }
          draft={draft}
        />
      )}
    </section>
  );
}
