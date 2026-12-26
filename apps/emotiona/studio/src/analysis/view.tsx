import { Panel, panelClassName } from "@slotbench/ui/panel";
import { Chip } from "@slotbench/ui/chip";
import { Button, IconButton } from "@slotbench/ui/button";
import { InspectorTabs } from "../stage-kit/inspector-tabs";
import { TabPanel as SegmentedPanel } from "@slotbench/ui/tabs";
import { useCallback, useId, useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useDisplayFormatters } from "../preferences/format";
import { usePreference } from "../preferences/store";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import { signal, useStudioValue, type StudioDraft } from "../model/draft";
import { bucketColor } from "../model/bucket-color";
import { ChevronDownIcon, PlaytestIcon, StrokeIcon } from "../stage-kit/icons";
import { EventInspector } from "./breakdown-view/event-inspector";
import type { GenerationReport } from "../runs/report";
import { analyzeView } from "../model/analyze-view";
import type { AnalyzeView } from "../model/analyze-view";
import { StageInspector, useStageInspector } from "../stage-kit/inspector-slot";
import type { StageAction } from "../model/registry";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import type { LinesDraft } from "../model/lines-draft";
import { formatWagerModeBadge } from "../model/wager-modes";
import {
  fraction,
  sum,
  type AllocationFraction,
} from "../round-contract/allocation-fraction";
import { emitTourEvent } from "../stage-kit/signals";
import { useAnalyzeViewSubtitle } from "../model/analyze-actions";
import { NaturalFooter, naturalReason } from "./natural-reason";
import {
  BreakdownInspector,
  BreakdownView,
  breakdownViews,
  type BreakdownInspectorState,
  type BreakdownSelectionState,
} from "./breakdown-view";
import {
  CompareRunsInspector,
  type CompareRunsInspectorState,
} from "./compare-runs";
import type { Analysis } from "./evidence";
import {
  ParameterSweepInspector,
  type ParameterSweepInspectorState,
} from "./parameter-sweep";
import type { SampleSelection } from "./sampling";
import {
  ConvergenceInspector,
  SamplingView,
  SampleRunDetails,
  SessionReplayInspector,
  type ConvergenceInspectorState,
  type SessionReplayState,
} from "./sampling-view";
import {
  approximate,
  rangesForWager,
  scientific,
  wager,
  type ReturnSummary,
  type ScientificNumber,
} from "./report";
import "./analysis.css";
import "./results.css";

const groups = [
  { title: "Results", views: ["Overview", "Distribution", "Sessions"] },
  {
    title: "Breakdowns",
    views: breakdownViews,
  },
  {
    title: "Experiments",
    views: ["Convergence", "Compare Runs", "Parameter Sweep"],
  },
];

const rangeTitles = [
  "No win",
  "Partial return",
  "1× to <5×",
  "5× to <20×",
  "20× to <100×",
  "100× and up",
] as const;

function rangeTitleFor(wagerCost: bigint, index: number): string {
  if (wagerCost === wager) {
    return rangeTitles[index] ?? "";
  }
  const costTitles = [
    "No win",
    "Partial return (<1× cost)",
    "1× to <5× cost",
    "5× to <20× cost",
    "20× to <100× cost",
    "100× cost and up",
  ];
  return costTitles[index] ?? rangesForWager(wagerCost)[index]?.label ?? "";
}

const metrics = [
  { key: "probability", label: "Chance", description: "Chance" },
  { key: "rtp", label: "RTP", description: "RTP contribution" },
  { key: "varianceShare", label: "Variance", description: "Variance share" },
] as const;

type Metric = (typeof metrics)[number]["key"];
const sampleViews = ["Sessions", "Convergence"] as const;
type View = AnalyzeView;

const navTourIds: Readonly<Record<AnalyzeView, string>> = {
  Overview: "analyze-nav-overview",
  Distribution: "analyze-nav-distribution",
  Sessions: "analyze-nav-sessions",
  "Symbols & Lines": "analyze-nav-symbols-lines",
  Features: "analyze-nav-features",
  "Pool Diversity": "analyze-nav-pool-diversity",
  Convergence: "analyze-nav-convergence",
  "Compare Runs": "analyze-nav-compare-runs",
  "Parameter Sweep": "analyze-nav-parameter-sweep",
};
type Experiments = { compare: ReactNode; sweep: ReactNode };
type Source = {
  readonly label: "Natural" | "Planned" | "Final";
  readonly summary: ReturnSummary;
};

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const compactNumber = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
});
const significant = new Intl.NumberFormat(undefined, {
  maximumSignificantDigits: 3,
});

function display({ coefficient, exponent }: ScientificNumber, scale = 1) {
  if (!coefficient) return "0";
  const scaledExponent = exponent + (scale === 100 ? 2 : 0);
  return scaledExponent < -4 || scaledExponent >= 21
    ? `${significant.format(coefficient)}e${scaledExponent}`
    : number.format(coefficient * 10 ** scaledExponent);
}

function displayCompact(
  { coefficient, exponent }: ScientificNumber,
  scale = 1,
) {
  if (!coefficient) return "0";
  const scaledExponent = exponent + (scale === 100 ? 2 : 0);
  return scaledExponent < -2 || scaledExponent >= 21
    ? `${significant.format(coefficient)}e${scaledExponent}`
    : compactNumber.format(coefficient * 10 ** scaledExponent);
}

function ratio(
  value: AllocationFraction | null | undefined,
  scale = 100,
  suffix = "%",
  exactTitle = true,
) {
  return value ? (
    <span
      title={
        exactTitle
          ? `${value.numerator}/${value.denominator}${scale === 100 ? " × 100" : ""}`
          : undefined
      }
    >
      {display(scientific(value), scale)}
      {suffix}
    </span>
  ) : (
    "—"
  );
}

function ratioCompact(
  value: AllocationFraction | null | undefined,
  scale = 100,
  suffix = "%",
) {
  return value ? `${displayCompact(scientific(value), scale)}${suffix}` : "—";
}

function exactPayout(value: bigint | null | undefined) {
  if (value == null) return "—";
  const decimals = (value % wager)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/u, "");
  return `${(value / wager).toLocaleString()}${decimals ? `.${decimals}` : ""}×`;
}

/**
 * Payout labels for presentation. Standard multiplier display keeps the exact
 * grouped `1×` text; other display preferences use the shared formatter.
 */
function usePayoutText() {
  const { display, formatPayout } = useDisplayFormatters();
  return useCallback(
    (value: bigint | null | undefined) =>
      display.unitMode === "multiplier" && display.precision === "standard"
        ? exactPayout(value)
        : value == null
          ? "—"
          : formatPayout(value),
    [display.precision, display.unitMode, formatPayout],
  );
}

/** KPI ratio readout: exact scientific text under Standard, 4 decimals under High. */
function useKpiRatio() {
  const { display, formatFractionPercent } = useDisplayFormatters();
  return (value: AllocationFraction | null | undefined) =>
    display.precision === "high" && value ? (
      <span title={`${value.numerator}/${value.denominator} × 100`}>
        {formatFractionPercent(value)}
      </span>
    ) : (
      ratio(value)
    );
}

function valueText(
  metric: Metric,
  value: AllocationFraction | null | undefined,
  exactTitle = true,
) {
  return ratio(value, 100, metric === "rtp" ? " pp" : "%", exactTitle);
}

function MetricDescription({
  id,
  source,
  metric,
  value,
}: {
  id: string;
  source: string;
  metric: Metric;
  value: AllocationFraction | null | undefined;
}) {
  const description = metrics.find(({ key }) => key === metric)?.description;
  const formatted = value
    ? `${display(scientific(value), 100)}${metric === "rtp" ? " pp" : "%"}`
    : "unavailable";
  return (
    <span
      className="analysis-visually-hidden"
      id={id}
    >{`${source} ${description}, ${formatted}`}</span>
  );
}

function Definition({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function MetricSwitch({
  metric,
  setMetric,
}: {
  metric: Metric;
  setMetric: (metric: Metric) => void;
}) {
  return (
    <div
      className="analysis-metric-switch"
      role="group"
      aria-label="Distribution metric"
      data-tour="analyze-metric-switch"
    >
      {metrics.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          aria-label={label}
          aria-pressed={metric === key}
          onClick={() => {
            if (key !== metric) {
              setMetric(key);
              emitTourEvent({ type: "analyze:metric" });
            }
          }}
        >
          {key === "varianceShare" ? (
            <>
              <span className="result-variance-label">Variance</span>
              <span className="result-variance-short" aria-hidden="true">
                Var.
              </span>
            </>
          ) : (
            label
          )}
        </button>
      ))}
    </div>
  );
}

function NavIcon({ name }: { name: string }) {
  const paths: Readonly<Record<string, string>> = {
    Overview: "M3 3h7v8H3zM14 3h7v5h-7zM3 15h7v6H3zM14 12h7v9h-7z",
    Distribution: "M3 20h18M5 16v-4M10 16V5M15 16V8M20 16v-2",
    Sessions: "M3 12a9 9 0 1 0 3-7L3 8m0-5v5h5m4-1v5l4 2",
    "Symbols & Lines":
      "M2 8l5-5h10l5 5-10 13ZM2 8h20M9 8l3 13 3-13M9 8l3-5 3 5",
    Features:
      "M12 3v4m-7 7v-3h14v3M12 7v4M2 15h6v6H2zM16 15h6v6h-6zM9 2h6v5H9z",
    "Pool Diversity": "M12 2l10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5",
    Convergence: "M2 3l6 7 4-2 4 3h6M2 21l6-7 4 2 4-3h6",
    "Compare Runs": "M3 5h14v14H3zM8 2h13v14M7 15v-4M12 15V8",
    "Parameter Sweep": "M3 18h18M3 12h18M3 6h18M8 4v4M16 10v4M10 16v4",
  };
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] ?? "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z"} />
    </svg>
  );
}

function Navigation({
  view,
  select,
  enabledViews,
}: {
  view: View;
  select: (view: View) => void;
  enabledViews: ReadonlySet<string>;
}) {
  return (
    <nav aria-label="Analysis views">
      {groups.map((group) => (
        <div key={group.title}>
          <h2>{group.title}</h2>
          <ul>
            {group.views.map((name) => (
              <li key={name}>
                {enabledViews.has(name) ? (
                  <button
                    type="button"
                    data-tour={navTourIds[name as AnalyzeView]}
                    aria-current={view === name ? "page" : undefined}
                    onClick={() => select(name as View)}
                  >
                    <NavIcon name={name} />
                    <span>{name}</span>
                  </button>
                ) : (
                  <button type="button" disabled>
                    <NavIcon name={name} />
                    <span>{name}</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function NaturalMethod({ natural }: { natural: Analysis["natural"] }) {
  return natural.method === "enumerated" ? (
    <p>
      Natural · Exact enumeration of {natural.combinations.toLocaleString()}{" "}
      possibilities. Sampling confidence does not apply.
    </p>
  ) : (
    <p>Natural · Unknown. {naturalReason(natural)}</p>
  );
}

function RunDetails({
  analysis,
  runId,
}: {
  analysis: Analysis;
  runId: string | undefined;
}) {
  const { final, natural } = analysis;
  return (
    <section className="analysis-provenance" aria-label="Run details">
      {runId && (
        <p className="analysis-run-id">
          Run <code>{runId}</code>
        </p>
      )}
      {analysis.wagerMode && <p>{formatWagerModeBadge(analysis.wagerMode)}</p>}
      <NaturalMethod natural={natural} />
      <p>
        Planned · Exact frozen allocation. Final · Exact weight of replayable
        complete rounds.
      </p>
      <p>
        Probability represented {ratio(final.coverage)} · Missing{" "}
        {ratio(final.missing)}
        {" · "}
        {analysis.retained.toLocaleString()} retained from{" "}
        {analysis.searched.toLocaleString()} searched
        {analysis.unclassifiedAttempts > 0 &&
          ` · ${analysis.unclassifiedAttempts.toLocaleString()} unclassified`}
      </p>
      {analysis.shortfalls > 0 && (
        <p>
          {analysis.shortfalls} diversity{" "}
          {analysis.shortfalls === 1 ? "shortfall" : "shortfalls"}
        </p>
      )}
    </section>
  );
}

function OverviewKpis({ analysis }: { analysis: Analysis }) {
  const { final, planned, natural } = analysis;
  // Without natural odds the small lines compare with the plan instead.
  const [name, compared] =
    natural.method === "enumerated"
      ? ["natural", natural.summary]
      : ["planned", planned];
  const kpiRatio = useKpiRatio();
  const { display: preferences, formatMultiplierMetric } =
    useDisplayFormatters();
  function deviation(summary: ReturnSummary | null) {
    const value = summary?.standardDeviation;
    if (!value) return "—";
    return preferences.precision === "high"
      ? formatMultiplierMetric(value.coefficient * 10 ** value.exponent)
      : `${display(value)}×`;
  }
  return (
    <dl
      className={panelClassName({ className: "analysis-kpis result-kpis" })}
      data-tour="analyze-overview"
    >
      <Definition name={final.mean ? "Final RTP" : "Assigned RTP"}>
        {kpiRatio(final.rtp)}
        <small>planned {ratioCompact(planned.rtp)}</small>
      </Definition>
      <Definition name={final.mean ? "Hit rate" : "Assigned hit probability"}>
        {kpiRatio(final.hit)}
        <small>
          {name} {ratioCompact(compared.hit)}
        </small>
      </Definition>
      <Definition name="Std. deviation">
        <span>{deviation(final)}</span>
        <small>
          {name} {deviation(compared)}
        </small>
      </Definition>
      <Definition name="Retained seeds">
        {analysis.retained.toLocaleString()}
        <small>of {analysis.searched.toLocaleString()} drawn</small>
      </Definition>
    </dl>
  );
}

type ChartPoint = {
  key: string;
  rangeIndex: number;
  label: string;
  name: string;
  values: readonly (AllocationFraction | null | undefined)[];
  active: boolean;
  activate: () => void;
};

const legendOrder = ["Natural", "Final", "Planned"] as const;

function ChartLegend({
  sources,
  logarithmic,
}: {
  sources: readonly Source[];
  logarithmic: boolean;
}) {
  return (
    <div className="result-legend" aria-label="Series legend">
      {legendOrder
        .filter((name) => sources.some(({ label }) => label === name))
        .map((name) => (
          <span key={name}>
            <i data-series={name} />
            {name}
          </span>
        ))}
      <span>
        {logarithmic
          ? "Log scale"
          : "Bars take each range’s colour from Targets."}
      </span>
    </div>
  );
}

function chartScale(points: readonly ChartPoint[], logarithmic: boolean) {
  let max = logarithmic ? 2 : 0;
  let min = Math.log10(0.5);
  const amount = (value: AllocationFraction) => {
    if (!logarithmic) return 100 * approximate(value);
    if (!value.numerator) return -Infinity;
    const { coefficient, exponent } = scientific(value);
    return Math.log10(coefficient) + exponent + 2;
  };
  for (const point of points) {
    for (const value of point.values) {
      if (!value?.numerator) continue;
      const plotted = amount(value);
      max = Math.max(max, plotted);
      min = Math.min(min, plotted - 0.15);
    }
  }
  if (logarithmic) {
    max = Math.ceil(max);
    const step = Math.max(1, Math.ceil((max - min) / 4));
    const ticks = [];
    for (let exponent = max; exponent >= min; exponent -= step) {
      ticks.unshift({
        at: (100 * (exponent - min)) / (max - min),
        value:
          exponent < -2 || exponent > 4
            ? `1e${exponent}`
            : String(10 ** exponent),
      });
    }
    return {
      ticks,
      height: (value: AllocationFraction) =>
        value.numerator
          ? Math.max(1, (100 * (amount(value) - min)) / (max - min))
          : 0,
    };
  }
  const ideal = (max || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(ideal));
  const step =
    ([1, 2, 5, 10].find((factor) => factor * power >= ideal) ?? 10) * power;
  const top = Math.ceil((max || 1) / step) * step;
  const ticks = Array.from(
    { length: Math.round(top / step) + 1 },
    (_, index) => ({
      at: (100 * index * step) / top,
      value: compactNumber.format(index * step),
    }),
  );
  return {
    ticks,
    height: (value: AllocationFraction) => (100 * amount(value)) / top,
  };
}

function ResultsChart({
  points,
  sources,
  metric,
  logarithmic = false,
}: {
  points: readonly ChartPoint[];
  sources: readonly Source[];
  metric: Metric;
  logarithmic?: boolean;
}) {
  const id = useId();
  const { ticks, height } = chartScale(points, logarithmic);
  const unit = metric === "rtp" ? " pp" : "%";
  return (
    <div className="result-chart-body">
      <div
        className="result-chart"
        data-log={logarithmic}
        role="group"
        aria-label={logarithmic ? "Exact payouts chart" : "Payout ranges chart"}
      >
        <div className="result-chart-axis" aria-hidden="true">
          {ticks.map(({ at, value }) => (
            <span key={value} style={{ bottom: `${at}%` }}>
              {value}
              {unit}
            </span>
          ))}
        </div>
        <div className="result-chart-viewport">
          <div className="result-chart-points">
            <div className="result-chart-grid" aria-hidden="true">
              {ticks.map(({ at, value }) => (
                <i key={value} style={{ bottom: `${at}%` }} />
              ))}
            </div>
            {points.map(
              (
                { key, label, name, rangeIndex, values, active, activate },
                index,
              ) => (
                <button
                  key={key}
                  type="button"
                  className="result-chart-point"
                  data-tour={
                    logarithmic ? undefined : `analyze-range-${rangeIndex}`
                  }
                  aria-pressed={active}
                  aria-label={name}
                  aria-describedby={sources
                    .map(({ label }) => `${id}-${index}-${label}`)
                    .join(" ")}
                  onClick={activate}
                  style={
                    {
                      "--result-shade": bucketColor(rangeIndex),
                    } as CSSProperties
                  }
                >
                  <span className="result-chart-bars" aria-hidden="true">
                    {sources.map(({ label: series }, i) => {
                      const value = values[i];
                      if (!value || (logarithmic && value.numerator === 0n))
                        return null;
                      const size = `${height(value)}%`;
                      return (
                        <i
                          key={series}
                          data-series={series}
                          style={
                            series === "Planned"
                              ? { bottom: size }
                              : { height: size }
                          }
                        />
                      );
                    })}
                  </span>
                  <span className="result-chart-label">
                    <span className="result-chart-label-full">{label}</span>
                    {logarithmic && (
                      <span
                        className="result-chart-label-short"
                        aria-hidden="true"
                      >
                        {label.replace("×", "")}
                      </span>
                    )}
                    {!logarithmic && (
                      <small>{ratioCompact(values.at(-1), 100, unit)}</small>
                    )}
                  </span>
                  {sources.map(({ label: series }, i) => (
                    <MetricDescription
                      key={series}
                      id={`${id}-${index}-${series}`}
                      source={series}
                      metric={metric}
                      value={values[i]}
                    />
                  ))}
                </button>
              ),
            )}
          </div>
        </div>
      </div>
      <ChartLegend sources={sources} logarithmic={logarithmic} />
    </div>
  );
}

function PayoutRangesChart({
  sources,
  final,
  metric,
  setMetric,
  selected,
  chooseRange,
  natural,
}: {
  sources: readonly Source[];
  final: ReturnSummary;
  metric: Metric;
  setMetric: (metric: Metric) => void;
  selected: number;
  chooseRange: (index: number) => void;
  natural: Analysis["natural"];
}) {
  const points = rangesForWager(final.wager).map(({ label }, index) => ({
    key: label,
    rangeIndex: index,
    label,
    name: `Payout range ${label}`,
    values: sources.map(({ summary }) => summary?.ranges[index]?.[metric]),
    active: index === selected,
    activate: () => chooseRange(index),
  }));
  return (
    <Panel className="result-card" aria-labelledby="analysis-ranges">
      <div className="result-card-header">
        <h2 id="analysis-ranges">Payout ranges</h2>
        <MetricSwitch metric={metric} setMetric={setMetric} />
      </div>
      <ResultsChart points={points} sources={sources} metric={metric} />
      <NaturalFooter natural={natural} />
    </Panel>
  );
}

function signedDelta(value: number, suffix: string) {
  if (value === 0) return "0";
  return `${value > 0 ? "+" : "−"}${display(scientificNumber(Math.abs(value)))}${suffix}`;
}

function scientificNumber(value: number): ScientificNumber {
  if (!value) return { coefficient: 0, exponent: 0 };
  const exponent = Math.floor(Math.log10(value));
  return { coefficient: value / 10 ** exponent, exponent };
}

function NaturalToFinalCard({
  sources,
  final,
  planned,
}: {
  sources: readonly Source[];
  final: ReturnSummary;
  planned: ReturnSummary;
}) {
  const payout = usePayoutText();
  const delta = (key: "rtp" | "hit" | "profit") => {
    if (!final.mean && key !== "rtp") return "—";
    const left = final[key];
    const right = planned[key];
    const n =
      left.numerator * right.denominator - right.numerator * left.denominator;
    const text = ratioCompact(
      {
        numerator: n < 0n ? -n : n,
        denominator: left.denominator * right.denominator,
      },
      100,
      " pp",
    );
    return n === 0n ? "0" : `${n < 0n ? "−" : "+"}${text}`;
  };
  const from = sources[0]?.label ?? "Planned";
  const spread = (summary: ReturnSummary) => summary.standardDeviation;
  const spreadValue = ({ coefficient, exponent }: ScientificNumber) =>
    coefficient * 10 ** exponent;
  const finalSpread = spread(final);
  const plannedSpread = spread(planned);
  const rows = [
    {
      label: "RTP",
      render: (summary: ReturnSummary) => ratio(summary.rtp),
      delta: delta("rtp"),
    },
    {
      label: "Hit rate",
      render: (summary: ReturnSummary) => ratio(summary.mean && summary.hit),
      delta: delta("hit"),
    },
    {
      label: `Profit (over ${payout(final.wager)})`,
      render: (summary: ReturnSummary) => ratio(summary.mean && summary.profit),
      delta: delta("profit"),
    },
    {
      label: "Std deviation",
      render: (summary: ReturnSummary) => {
        const value = spread(summary);
        return value ? `${display(value)}×` : "—";
      },
      delta:
        finalSpread && plannedSpread
          ? signedDelta(
              spreadValue(finalSpread) - spreadValue(plannedSpread),
              "×",
            )
          : "—",
    },
  ];
  return (
    <Panel className="result-card" aria-labelledby="analysis-n2f">
      <div className="result-card-header">
        <h2 id="analysis-n2f">{from} to final</h2>
        {final.missing.numerator === 0n && (
          <Chip variant="good">
            <StrokeIcon>
              <path d="m5 12 4.5 4.5L19 7.5" />
            </StrokeIcon>
            Final matches plan
          </Chip>
        )}
        <span className="result-n2f-phone">{from.toLowerCase()} → final</span>
      </div>
      <table
        className="result-table result-n2f"
        data-natural={from === "Natural" || undefined}
      >
        <thead>
          <tr>
            <th scope="col">Metric</th>
            {sources.map(({ label }) => (
              <th key={label} scope="col" data-series={label}>
                {label}
              </th>
            ))}
            <th scope="col" className="result-delta">
              Final − planned
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, render, delta }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {sources.map(({ label, summary }) => (
                <td key={label} data-series={label}>
                  <span className="result-n2f-value">
                    {label === "Final" && (
                      <span className="result-n2f-arrow" aria-hidden="true">
                        →
                      </span>
                    )}
                    {render(summary)}
                  </span>
                </td>
              ))}
              <td className="result-delta">{delta}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function RoundStatisticsDetails({
  analysis,
  sources,
}: {
  analysis: Analysis;
  sources: readonly Source[];
}) {
  const payout = usePayoutText();
  const { cap, natural, maximumReturn } = analysis;
  const uncapped =
    maximumReturn?.policy.kind === "natural-limit" ||
    maximumReturn?.policy.kind === "pool-exclusion";
  return (
    <details className="studio-preview-card analysis-math">
      <summary>Round statistics and limits</summary>
      <div className="analysis-source-stats">
        {sources.map(({ label, summary }) => (
          <section key={label}>
            <h3>{label}</h3>
            <dl>
              <Definition name="Expectation">
                {ratio(summary.mean, 1, "×")}
              </Definition>
              <Definition name="Hit (>0×)">
                {ratio(summary.mean && summary.hit)}
              </Definition>
              <Definition name={`Profit (>${payout(summary.wager)})`}>
                {ratio(summary.mean && summary.profit)}
              </Definition>
              <Definition name={`Break-even (=${payout(summary.wager)})`}>
                {ratio(summary.mean && summary.breakEven)}
              </Definition>
              <Definition name={`Partial return (0–${payout(summary.wager)})`}>
                {ratio(summary.mean && summary.partialReturn)}
              </Definition>
              <Definition name="Variance (wager²)">
                {ratio(summary.variance, 1, "")}
              </Definition>
              <Definition name="Std. deviation (wager)">
                {summary.standardDeviation === null
                  ? "—"
                  : `${display(summary.standardDeviation)}×`}
              </Definition>
              <Definition name="Coefficient of variation">
                {summary.coefficientOfVariation === null
                  ? "—"
                  : display(summary.coefficientOfVariation)}
              </Definition>
              <Definition name="Skew">
                {summary.skew === null ? "—" : display(summary.skew)}
              </Definition>
              {summary.quantiles?.map((quantile, index) => (
                <Definition
                  key={index}
                  name={["P50", "P95", "P99"][index] ?? ""}
                >
                  {payout(quantile)}
                </Definition>
              )) ?? <Definition name="P50 / P95 / P99">—</Definition>}
              {rangesForWager(summary.wager)
                .slice(-3)
                .map(({ label: rangeLabel }, offset) => {
                  const tail = summary.ranges
                    .slice(offset + 3)
                    .map((range) => range.probability)
                    .reduce(sum);
                  const suffix = summary.wager === wager ? "" : " cost";
                  return (
                    <Definition
                      key={rangeLabel}
                      name={`At least ${rangeLabel.split(/[–+]/u)[0] ?? ""}${rangeLabel.includes("–") ? "×" : ""}${suffix}`}
                    >
                      {ratio(summary.mean && tail)}
                    </Definition>
                  );
                })}
              <Definition
                name={
                  label === "Final"
                    ? "Observed maximum"
                    : label === "Natural"
                      ? uncapped
                        ? "Reachable maximum"
                        : "Reachable capped maximum"
                      : "Highest allocated return"
                }
              >
                {payout(summary.maximum)}
              </Definition>
              <Definition
                name={
                  maximumReturn
                    ? "Probability at threshold"
                    : summary.mean
                      ? "Cap frequency"
                      : "Assigned cap probability"
                }
              >
                {ratio(summary.capFrequency)}
              </Definition>
            </dl>
          </section>
        ))}
      </div>
      <dl>
        <Definition
          name={maximumReturn ? "Configured threshold" : "Configured cap"}
        >
          {payout(cap)}
        </Definition>
        <Definition name="Provable uncapped maximum">
          {natural.method === "enumerated" && natural.uncappedMaximum !== null
            ? payout(natural.uncappedMaximum)
            : "Unknown"}
        </Definition>
        {maximumReturn && (
          <>
            <Definition name="Maximum return policy">
              {maximumReturnLabels[maximumReturn.policy.kind]}
            </Definition>
            <Definition name="Observed raw maximum">
              {payout(maximumReturn.rawMaximum)}
            </Definition>
            <Definition name="Observed credited maximum">
              {payout(maximumReturn.creditedMaximum)}
            </Definition>
            <Definition name="Search rounds at or above threshold">
              {maximumReturn.atOrAboveLimit.toLocaleString()}
            </Definition>
            <Definition name="Clipped search rounds">
              {maximumReturn.clipped.toLocaleString()}
            </Definition>
            <Definition name="Excluded search rounds">
              {maximumReturn.excluded.toLocaleString()}
            </Definition>
          </>
        )}
      </dl>
      <p>
        — indicates an undefined or unavailable value. Percentiles use the first
        return at or above the cumulative probability shown.
      </p>
    </details>
  );
}

const noMass = { numerator: 0n, denominator: 1n };

function ExactPayoutsTable({
  sources,
  final,
  metric,
  setMetric,
  selected,
  chooseRange,
  selectedPayout,
  choosePayout,
  controlsInFrame,
  natural,
}: {
  natural: Analysis["natural"];
  sources: readonly Source[];
  final: ReturnSummary;
  metric: Metric;
  setMetric: (metric: Metric) => void;
  selected: number;
  chooseRange: (index: number) => void;
  selectedPayout: bigint | null;
  choosePayout: (index: number, payout: bigint) => void;
  controlsInFrame: boolean;
}) {
  const phone = usePhoneLayout();
  const payout = usePayoutText();
  const multiplier = usePreference(
    (preference) => preference.display.unitMode === "multiplier",
  );
  const descriptionId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [phoneExpanded, setPhoneExpanded] = useState<number | null>(selected);
  const groups = useMemo(
    () =>
      rangesForWager(final.wager).map(({ label }, index) => {
        const exacts = sources.map(
          ({ summary }) =>
            new Map(
              summary?.ranges[index]?.returns.map((row) => [row.payout, row]),
            ),
        );
        const keys = [
          ...new Set(exacts.flatMap((rows) => [...rows.keys()])),
        ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        return { label, exacts, keys };
      }),
    [final.wager, sources],
  );
  const chooseExact = (index: number, key: bigint) => {
    setCollapsed(false);
    setPhoneExpanded(index);
    choosePayout(index, key);
  };
  const points = groups.flatMap(({ exacts, keys }, index) =>
    keys.map((key) => ({
      key: key.toString(),
      rangeIndex: index,
      label: payout(key),
      name: `${payout(key)} payout`,
      values: exacts.map((rows, sourceIndex) => {
        const row = rows.get(key);
        if (row) return row[metric];
        const summary = sources[sourceIndex]?.summary;
        return summary &&
          (metric !== "varianceShare" || summary.variance?.numerator)
          ? noMass
          : null;
      }),
      active: selectedPayout === key,
      activate: () => chooseExact(index, key),
    })),
  );
  const byKey = new Map(points.map((point) => [point.key, point]));
  return (
    <>
      <Panel
        className="result-card result-distribution"
        aria-labelledby="analysis-exact-payouts"
        data-tour="analyze-distribution-chart"
      >
        <div className="result-card-header">
          <h2 id="analysis-exact-payouts">Exact payouts</h2>
          <span className="result-payout-count">
            {points.length.toLocaleString()} distinct payouts
          </span>
          <span className="result-payout-unit">
            {multiplier
              ? final.wager === wager
                ? "payout × wager"
                : "payout × base wager"
              : "payout amount"}
          </span>
          {!controlsInFrame && (
            <MetricSwitch metric={metric} setMetric={setMetric} />
          )}
        </div>
        <ResultsChart
          points={points}
          sources={sources}
          metric={metric}
          logarithmic
        />
        <NaturalFooter natural={natural} />
      </Panel>
      <Panel className="result-card result-payout-card">
        <table
          className="result-table result-payout-table"
          data-natural={natural.method === "enumerated" || undefined}
          aria-label="Exact payout distribution"
        >
          <thead>
            <tr>
              <th scope="col">Payout</th>
              {sources.map(({ label }) => (
                <th scope="col" key={label} data-series={label}>
                  {label}
                </th>
              ))}
              <th scope="col" className="result-count">
                Exact payouts
              </th>
            </tr>
          </thead>
          {groups.map(({ label, keys }, index) => {
            const expanded = phone
              ? index === phoneExpanded
              : index === selected && !collapsed;
            const values = sources.map(
              ({ summary }) => summary?.ranges[index]?.[metric],
            );
            const cells = (id: string, seriesValues: ChartPoint["values"]) =>
              sources.map(({ label: series }, i) => (
                <td key={series} data-series={series}>
                  <MetricDescription
                    id={`${id}-${series}`}
                    source={series}
                    metric={metric}
                    value={seriesValues[i]}
                  />
                  {valueText(metric, seriesValues[i])}
                </td>
              ));
            const rangeId = `${descriptionId}-range-${index}`;
            return (
              <tbody key={label} aria-label={`Exact returns in ${label}`}>
                <tr>
                  <th scope="row">
                    <div className="result-range-row-controls">
                      {phone && keys.length > 0 && (
                        <IconButton
                          type="button"
                          className="result-range-disclosure"
                          label={`${expanded ? "Collapse" : "Expand"} exact payouts in ${label}`}
                          aria-expanded={expanded}

                          onClick={() =>
                            setPhoneExpanded(expanded ? null : index)
                          }
                        >
                          <ChevronDownIcon />
                        </IconButton>
                      )}
                      <button
                        type="button"
                        className="result-row-button"
                        aria-expanded={phone ? undefined : expanded}
                        aria-label={`Payout range ${label}`}
                        aria-describedby={sources
                          .map(({ label }) => `${rangeId}-${label}`)
                          .join(" ")}
                        onClick={() => {
                          if (phone) chooseRange(index);
                          else if (expanded) setCollapsed(true);
                          else {
                            setCollapsed(false);
                            chooseRange(index);
                          }
                        }}
                      >
                        {!phone && <ChevronDownIcon />}
                        <i
                          className="result-swatch"
                          style={{ background: bucketColor(index) }}
                        />
                        {rangeTitleFor(final.wager, index)}
                      </button>
                    </div>
                  </th>
                  {cells(rangeId, values)}
                  <td className="result-count">
                    {keys.length.toLocaleString()}
                  </td>
                </tr>
                {expanded &&
                  keys.map((key) => {
                    const point = byKey.get(key.toString());
                    if (!point) return null;
                    const exactId = `${descriptionId}-exact-${key}`;
                    return (
                      <tr
                        key={point.key}
                        className="result-payout-row"
                        data-selected={point.active}
                      >
                        <th scope="row">
                          <button
                            type="button"
                            className="result-row-button"
                            aria-pressed={point.active}
                            aria-label={`Inspect ${payout(key)} return`}
                            aria-describedby={sources
                              .map(({ label }) => `${exactId}-${label}`)
                              .join(" ")}
                            onClick={point.activate}
                          >
                            {point.label}
                          </button>
                        </th>
                        {cells(exactId, point.values)}
                        <td className="result-count" />
                      </tr>
                    );
                  })}
                {expanded && keys.length === 0 && (
                  <tr className="result-payout-row">
                    <th scope="row">No represented returns</th>
                    <td colSpan={sources.length + 1} />
                  </tr>
                )}
              </tbody>
            );
          })}
        </table>
      </Panel>
    </>
  );
}

function RangeInspectorBody({
  sources,
  analysis,
  selected,
  selectedPayout,
  metric,
  view,
  onToggleView,
  selection,
  report,
  runId,
}: {
  sources: readonly Source[];
  analysis: Analysis;
  selected: number;
  selectedPayout: bigint | null;
  metric: Metric;
  view: View;
  onToggleView: () => void;
  selection: SampleSelection | undefined;
  report: GenerationReport | null | undefined;
  runId: string | undefined;
}) {
  const payout = usePayoutText();
  const tabsId = useId();
  const [tab, setTab] = useState<"details" | "run">("details");
  const [replay, setReplay] = useState<number | null>(null);
  const { final } = analysis;
  const bounds = useMemo(() => rangesForWager(final.wager), [final.wager]);
  const rangeLabel = bounds[selected]?.label ?? "";
  const rangeTitle = rangeTitleFor(final.wager, selected);
  const range = final.ranges[selected];
  const exact = range?.returns.find((row) => row.payout === selectedPayout);
  const retained = useMemo(() => {
    const lower = bounds[selected]?.lower ?? 0n;
    const upper = bounds[selected + 1]?.lower;
    return [...analysis.outcomesByOrdinal]
      .filter(([, row]) =>
        selectedPayout === null
          ? row.payout >= lower && (upper === undefined || row.payout < upper)
          : row.payout === selectedPayout,
      )
      .sort(([a, left], [b, right]) => {
        const difference =
          left.probability.numerator * right.probability.denominator -
          right.probability.numerator * left.probability.denominator;
        return difference === 0n ? a - b : difference > 0n ? -1 : 1;
      });
  }, [analysis, selected, selectedPayout, bounds]);
  const heaviest = retained.slice(0, 3);
  const replayable = retained.find(([, row]) => row.traceHash);
  const share = (weight: AllocationFraction | undefined) =>
    weight && range?.probability.numerator
      ? fraction(
          weight.numerator * range.probability.denominator,
          weight.denominator * range.probability.numerator,
        )
      : undefined;
  const largestShare = share(heaviest[0]?.[1].probability);
  const latest =
    selectedPayout === null
      ? []
      : (report?.groups.flatMap(({ buckets }) =>
          buckets.flatMap(
            ({ latestKept }) =>
              latestKept?.filter(
                (row) => row.payout === selectedPayout && row.split,
              ) ?? [],
          ),
        ) ?? []);
  const splits = new Map<
    string,
    { base: bigint; feature: bigint; count: number }
  >();
  for (const { split } of latest) {
    if (!split) continue;
    const key = split.base.toString();
    const group = splits.get(key);
    if (group) group.count++;
    else splits.set(key, { ...split, count: 1 });
  }
  return (
    <div className="analysis-inspector-body result-inspector">
      <InspectorTabs
        ariaLabel="Run inspector views"
        tabsId={tabsId}
        value={tab}
        onChange={setTab}
        options={[
          {
            value: "details",
            label: selectedPayout === null ? "Range" : "Payout",
          },
          { value: "run", label: "Run details" },
        ]}
      />
      <SegmentedPanel tabsId={tabsId} name="details" active={tab === "details"}>
        <>
          <div className="result-inspector-title">
            <i
              className="result-swatch"
              style={{ background: bucketColor(selected) }}
            />
            <div>
              <h2>
                {selectedPayout === null
                  ? rangeTitle
                  : `Exactly ${payout(selectedPayout)}`}
              </h2>
              <p>
                {selectedPayout === null
                  ? `${rangeLabel} per paid round · Range ${selected + 1} of ${bounds.length}`
                  : `${payout(selectedPayout)} per paid round · In ${rangeTitle}`}
                {" · "}
                {retained.length.toLocaleString()} retained{" "}
                {selectedPayout === null ? "seeds" : "rounds"}
              </p>
            </div>
          </div>
          <dl
            className="result-inspector-series"
            aria-label={metrics.find(({ key }) => key === metric)?.description}
          >
            {sources.map(({ label, summary }) => {
              const group = summary?.ranges[selected];
              const row =
                selectedPayout === null
                  ? group
                  : group?.returns.find(
                      (value) => value.payout === selectedPayout,
                    );
              const value = row
                ? row[metric]
                : summary &&
                    (metric !== "varianceShare" || summary.variance?.numerator)
                  ? noMass
                  : null;
              return (
                <Definition key={label} name={label}>
                  <span
                    title={
                      value
                        ? `${value.numerator}/${value.denominator} × 100`
                        : undefined
                    }
                  >
                    {ratioCompact(value, 100, metric === "rtp" ? " pp" : "%")}
                  </span>
                </Definition>
              );
            })}
          </dl>
          {selectedPayout === null ? (
            <>
              <dl className="result-inspector-facts">
                <Definition name="RTP contribution">
                  {valueText("rtp", range?.rtp)}
                </Definition>
                <Definition name="Average pay">
                  {ratio(range?.mean, 1, "×")}
                </Definition>
                <Definition name="Distinct payouts">
                  {range?.returns.length.toLocaleString() ?? "—"}
                </Definition>
                <Definition name="Largest weight">
                  {largestShare
                    ? `${ratioCompact(largestShare)} of range`
                    : "—"}
                </Definition>
              </dl>
              <h3>Heaviest rounds in this range</h3>
              {heaviest.length ? (
                <ul className="result-inspector-list result-inspector-rounds">
                  {heaviest.map(([ordinal, round]) => (
                    <li key={ordinal}>
                      <span>#{ordinal}</span>
                      <small>
                        weight {ratioCompact(share(round.probability))}
                      </small>
                      <strong>{payout(round.payout)}</strong>
                      {selection &&
                        round.traceHash &&
                        ordinal !== replayable?.[0] && (
                          <IconButton
                            type="button"
                            label={`Replay #${ordinal}`}

                            onClick={() => setReplay(ordinal)}
                          >
                            <PlaytestIcon />
                          </IconButton>
                        )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No retained rounds in this range.</p>
              )}
            </>
          ) : (
            <>
              <h3>How rounds earn it</h3>
              {splits.size ? (
                <>
                  {latest.length < retained.length && (
                    <p>
                      Latest {latest.length} of{" "}
                      {retained.length.toLocaleString()} retained rounds
                    </p>
                  )}
                  <ul className="result-inspector-list">
                    {[...splits.values()].map(({ base, feature, count }) => (
                      <li key={base.toString()}>
                        <span>
                          {feature
                            ? `Base ${payout(base)} · Features +${payout(feature)}`
                            : `Base game ${payout(base)}`}
                        </span>
                        <small>
                          {count} {count === 1 ? "round" : "rounds"}
                        </small>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p>
                  {retained.length
                    ? "Award splits are unavailable for this result."
                    : "Not present in the final pool."}
                </p>
              )}
              <dl className="result-inspector-facts">
                <Definition name="Weight per round">
                  {retained.length && retained[0] && retained.at(-1)
                    ? ratioCompact(retained[0][1].probability) ===
                      ratioCompact(retained.at(-1)?.[1].probability)
                      ? ratioCompact(retained[0][1].probability)
                      : `${ratioCompact(retained.at(-1)?.[1].probability)}–${ratioCompact(retained[0][1].probability)}`
                    : "—"}
                </Definition>
                <Definition name="Odds">
                  {exact?.probability.numerator
                    ? `1 in ${compactNumber.format(1 / approximate(exact.probability))}`
                    : "—"}
                </Definition>
              </dl>
            </>
          )}
          {selection && replayable && (
            <Button
              type="button"
              variant="secondary"
              className="result-replay"
              onClick={() => setReplay(replayable[0])}
            >
              <PlaytestIcon />
              {selectedPayout === null
                ? `Replay #${replayable[0]}`
                : `Replay a ${payout(selectedPayout)} round`}
            </Button>
          )}
          {selection && replay !== null && (
            <EventInspector
              key={replay}
              analysis={analysis}
              selection={selection}
              reference={{ ordinal: replay, sequence: 0 }}
              onClose={() => setReplay(null)}
            />
          )}
          <Button
            type="button"
            variant="secondary"
            className="result-replay"
            onClick={onToggleView}
          >
            {view === "Distribution" ? "Overview" : "All payouts →"}
          </Button>
        </>
      </SegmentedPanel>
      <SegmentedPanel tabsId={tabsId} name="run" active={tab === "run"}>
        <RunDetails analysis={analysis} runId={runId} />
      </SegmentedPanel>
    </div>
  );
}

function SampleInspector({
  title,
  state,
  analysis,
  runId,
  children,
}: {
  title: string;
  state: SessionReplayState | ConvergenceInspectorState | null;
  analysis: Analysis;
  runId: string | undefined;
  children: ReactNode;
}) {
  const tabsId = useId();
  const [tab, setTab] = useState<"details" | "run">("details");
  return (
    <div className="sample-inspector">
      <InspectorTabs
        ariaLabel="Sample inspector"
        tabsId={tabsId}
        value={tab}
        onChange={setTab}
        options={[
          { value: "details", label: title },
          { value: "run", label: "Run details" },
        ]}
      />
      <SegmentedPanel tabsId={tabsId} name="details" active={tab === "details"}>
        {children}
      </SegmentedPanel>
      <SegmentedPanel tabsId={tabsId} name="run" active={tab === "run"}>
        <div className="analysis-inspector-body">
          <SampleRunDetails state={state} />
          <RunDetails analysis={analysis} runId={runId} />
        </div>
      </SegmentedPanel>
    </div>
  );
}

export function AnalysisReport({
  analysis,
  runId,
  selection,
  report,
  phoneControls,
  draft,
  studioDraft,
  experiments,
  compareState,
  compareInspection,
  sweepState,
  empty,
  review,
  shellSections,
}: {
  analysis?: Analysis;
  runId?: string;
  selection?: SampleSelection;
  report?: GenerationReport | null | undefined;
  phoneControls?: ReactNode;
  draft?: LinesDraft;
  studioDraft?: StudioDraft<unknown>;
  experiments?: Experiments;
  compareState?: CompareRunsInspectorState | null;
  compareInspection?: number;
  sweepState?: ParameterSweepInspectorState | null;
  empty?: ReactNode;
  review?: StageAction | undefined;
  shellSections?: boolean | undefined;
}) {
  const { openInspector } = useStageInspector();
  const [fallbackViewSignal] = useState(() => signal<View>("Overview"));
  const activeViewSignal = studioDraft
    ? analyzeView(studioDraft)
    : fallbackViewSignal;
  const view = useStudioValue(activeViewSignal);
  const setView = useCallback(
    (next: View | ((current: View) => View)) => {
      activeViewSignal.set(
        typeof next === "function" ? next(activeViewSignal.get()) : next,
      );
    },
    [activeViewSignal],
  );
  const [sampleInspection, setSampleInspection] = useState(0);
  const [metric, setMetric] = useState<Metric>("probability");
  const [selected, setSelected] = useState(0);
  const [selectedPayout, setSelectedPayout] = useState<bigint | null>(null);
  const [breakdownPayout, setBreakdownPayout] = useState("");
  const [breakdownSelection, setBreakdownSelection] =
    useState<BreakdownSelectionState>({
      dimension: "symbols",
      selectedSymbol: null,
      selectedLine: null,
      selectedFeature: null,
      selectedPoolRange: 0,
      reference: undefined,
    });
  const [breakdownInspector, setBreakdownInspector] =
    useState<BreakdownInspectorState | null>(null);
  const [sessionState, setSessionState] = useState<SessionReplayState | null>(
    null,
  );
  const [convergenceState, setConvergenceState] =
    useState<ConvergenceInspectorState | null>(null);

  const handleBreakdownInspector = useCallback(
    (next: BreakdownInspectorState) => {
      setBreakdownInspector(next);
    },
    [],
  );

  const enabledViews = new Set<View>(["Overview", "Distribution"]);
  if (selection && analysis) {
    for (const name of sampleViews) enabledViews.add(name);
    for (const name of breakdownViews) enabledViews.add(name);
  }
  if (experiments) {
    enabledViews.add("Compare Runs");
    enabledViews.add("Parameter Sweep");
  }

  const sources: readonly Source[] | null = useMemo(
    () =>
      analysis
        ? [
            // A run without natural odds has no Natural series anywhere.
            ...(analysis.natural.method === "enumerated"
              ? [
                  {
                    label: "Natural" as const,
                    summary: analysis.natural.summary,
                  },
                ]
              : []),
            { label: "Planned", summary: analysis.planned },
            { label: "Final", summary: analysis.final },
          ]
        : null,
    [analysis],
  );

  useAnalyzeViewSubtitle(
    studioDraft,
    "Overview",
    analysis && analysis.natural.method !== "enumerated"
      ? "The retained pool against your plan."
      : undefined,
  );

  const isBreakdownView =
    view === "Symbols & Lines" ||
    view === "Features" ||
    view === "Pool Diversity";

  const inspectorTitle =
    view === "Sessions"
      ? "Session replay"
      : view === "Convergence" ||
          view === "Compare Runs" ||
          view === "Parameter Sweep" ||
          isBreakdownView
        ? view
        : "Range inspector";

  const inspectorContent =
    view === "Compare Runs" ? (
      <CompareRunsInspector
        key={compareInspection}
        state={compareState ?? null}
        onOpenSweep={() => setView("Parameter Sweep")}
      />
    ) : view === "Parameter Sweep" ? (
      <ParameterSweepInspector
        state={sweepState ?? null}
        draft={draft}
        onOpenCompare={() => setView("Compare Runs")}
      />
    ) : !analysis || !sources ? (
      <div className="analysis-inspector-body">
        <h2>Range inspector</h2>
        <p>
          Choose a generation result to inspect its payout ranges and session
          replays.
        </p>
      </div>
    ) : view === "Sessions" ? (
      <SampleInspector
        key={`Sessions-${sampleInspection}`}
        title="Session"
        state={sessionState}
        analysis={analysis}
        runId={runId}
      >
        <SessionReplayInspector state={sessionState} analysis={analysis} />
      </SampleInspector>
    ) : view === "Convergence" ? (
      <SampleInspector
        key={`Convergence-${sampleInspection}`}
        title="Checkpoint"
        state={convergenceState}
        analysis={analysis}
        runId={runId}
      >
        <ConvergenceInspector
          state={convergenceState}
          analysis={analysis}
          onOpenOverview={() => setView("Overview")}
        />
      </SampleInspector>
    ) : isBreakdownView && selection ? (
      <BreakdownInspector
        state={breakdownInspector?.view === view ? breakdownInspector : null}
        analysis={analysis}
        selection={selection}
        draft={draft}
        runDetails={<RunDetails analysis={analysis} runId={runId} />}
        onDimensionChange={(dimension) =>
          setBreakdownSelection((current) => ({
            ...current,
            dimension,
            inspectorTab: "details",
            reference: undefined,
          }))
        }
        onSelectTab={(inspectorTab) =>
          setBreakdownSelection((current) => ({
            ...current,
            inspectorTab,
            inspectorView: view,
            reference:
              current.inspectorView === view ? current.reference : undefined,
          }))
        }
        inspect={(reference) =>
          setBreakdownSelection((current) => ({
            ...current,
            reference,
            inspectorTab: "event",
            inspectorView: view,
          }))
        }
        onClearEvent={() =>
          setBreakdownSelection((current) => ({
            ...current,
            reference: undefined,
          }))
        }
        onOpenCompare={() => setView("Compare Runs")}
        onInspectPayouts={(rangeIndex) => {
          setSelected(rangeIndex);
          setSelectedPayout(null);
          setView("Distribution");
        }}
      />
    ) : (
      <RangeInspectorBody
        key={`${selected}-${selectedPayout}`}
        sources={sources}
        analysis={analysis}
        selection={selection}
        report={report}
        runId={runId}
        metric={metric}
        selected={selected}
        selectedPayout={selectedPayout}
        view={view}
        onToggleView={() =>
          setView((current) =>
            current === "Distribution" ? "Overview" : "Distribution",
          )
        }
      />
    );

  const navigation = shellSections ? null : (
    <Navigation view={view} select={setView} enabledViews={enabledViews} />
  );
  const experimentPanels = experiments && (
    <>
      <div className="experiment-panel" hidden={view !== "Compare Runs"}>
        {experiments.compare}
      </div>
      <div className="experiment-panel" hidden={view !== "Parameter Sweep"}>
        {experiments.sweep}
      </div>
    </>
  );
  const samplingPanels =
    selection &&
    analysis &&
    sampleViews.map((name) => (
      <SamplingView
        key={name}
        selection={selection}
        analysis={analysis}
        view={name}
        hidden={view !== name}
        onInspectResult={() => setSampleInspection((value) => value + 1)}
        studioDraft={shellSections ? studioDraft : undefined}
        review={review}
        {...(name === "Sessions"
          ? {
              sessionState,
              onSessionStateChange: setSessionState,
            }
          : {
              convergenceState,
              onConvergenceStateChange: setConvergenceState,
            })}
      />
    ));
  const showResults = view === "Overview" || view === "Distribution";
  const isExperimentView =
    view === "Compare Runs" || view === "Parameter Sweep";

  const chooseRange = (index: number) => {
    setSelected(index);
    setSelectedPayout(null);
    openInspector();
  };

  const choosePayout = (index: number, value: bigint) => {
    setSelected(index);
    setSelectedPayout(value);
    openInspector();
  };

  return (
    <>
      <StageInspector width="narrow" title={inspectorTitle}>
        {inspectorContent}
      </StageInspector>
      <div className="analysis-layout">
        {navigation}
        {experimentPanels}
        {samplingPanels}
        {selection && analysis && isBreakdownView && (
          <BreakdownView
            view={view}
            analysis={analysis}
            selection={selection}
            draft={draft}
            payout={breakdownPayout}
            selectPayout={setBreakdownPayout}
            breakdownSelection={breakdownSelection}
            onBreakdownSelectionChange={setBreakdownSelection}
            onInspectorStateChange={handleBreakdownInspector}
          />
        )}
        {!isExperimentView && !analysis && (
          <div className="analysis-main">{empty}</div>
        )}
        {showResults && analysis && sources && (
          <div className="analysis-main analysis-results">
            {phoneControls && (
              <div className="result-phone-controls">
                {phoneControls}
                {view === "Distribution" && (
                  <MetricSwitch metric={metric} setMetric={setMetric} />
                )}
              </div>
            )}
            {analysis.final.missing.numerator > 0n && (
              <p role="status" className="analysis-provisional-status">
                Provisional pool. Final chances and RTP show assigned mass.
                Full-pool moments and percentiles are unavailable.
              </p>
            )}
            {analysis.wagerMode && (
              <div>
                <Chip>{formatWagerModeBadge(analysis.wagerMode)}</Chip>
              </div>
            )}
            {!shellSections && (
              <details
                className={panelClassName({ className: "analysis-math" })}
              >
                <summary role="button">Run details</summary>
                <RunDetails analysis={analysis} runId={runId} />
              </details>
            )}
            {view === "Overview" ? (
              <>
                <OverviewKpis analysis={analysis} />
                <div
                  className="analysis-overview-panels"
                  data-tour="analyze-overview-panels"
                >
                  <PayoutRangesChart
                    sources={sources}
                    final={analysis.final}
                    metric={metric}
                    setMetric={setMetric}
                    selected={selected}
                    chooseRange={chooseRange}
                    natural={analysis.natural}
                  />
                  <NaturalToFinalCard
                    sources={sources}
                    final={analysis.final}
                    planned={analysis.planned}
                  />
                </div>
                <RoundStatisticsDetails analysis={analysis} sources={sources} />
              </>
            ) : (
              <ExactPayoutsTable
                sources={sources}
                final={analysis.final}
                metric={metric}
                setMetric={setMetric}
                selected={selected}
                chooseRange={chooseRange}
                selectedPayout={selectedPayout}
                choosePayout={choosePayout}
                controlsInFrame={Boolean(phoneControls)}
                natural={analysis.natural}
              />
            )}
          </div>
        )}
      </div>
    </>
  );
}
