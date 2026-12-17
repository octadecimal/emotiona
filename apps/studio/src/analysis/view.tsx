import { useId, useState } from "react";
import type { ReactNode } from "react";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import {
  StageInspector,
  useStageInspector,
} from "../studio-preview/inspector-slot";
import {
  fraction,
  sum,
  type AllocationFraction,
} from "../targets/allocation-fraction";
import {
  BreakdownView,
  breakdownViews,
  type BreakdownName,
} from "./breakdown-view";
import type { Analysis } from "./evidence";
import type { SampleSelection } from "./sampling";
import {
  SamplingView,
  SessionReplayInspector,
  type SessionReplayState,
} from "./sampling-view";
import {
  approximate,
  ranges,
  scientific,
  wager,
  type ReturnSummary,
  type ScientificNumber,
} from "./report";
import "./analysis.css";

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

const metrics = [
  { key: "probability", label: "Chance", description: "Chance" },
  { key: "rtp", label: "RTP", description: "RTP contribution" },
  { key: "varianceShare", label: "Variance", description: "Variance share" },
] as const;

const sourceColors = {
  Natural: "#ab97f8",
  Planned: "#ffcb82",
  Final: "#68e5ca",
} as const;

type Metric = (typeof metrics)[number]["key"];
type ResultView = "Overview" | "Distribution";
const sampleViews = ["Sessions", "Convergence"] as const;
type View =
  | ResultView
  | BreakdownName
  | (typeof sampleViews)[number]
  | "Compare Runs"
  | "Parameter Sweep";
type Experiments = { compare: ReactNode; sweep: ReactNode };
type Source = {
  readonly label: keyof typeof sourceColors;
  readonly summary: ReturnSummary | null;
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

function payout(value: bigint | null | undefined) {
  if (value == null) return "—";
  const decimals = (value % wager)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/u, "");
  return `${(value / wager).toLocaleString()}${decimals ? `.${decimals}` : ""}×`;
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
    >
      {metrics.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          aria-pressed={metric === key}
          onClick={() => setMetric(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function InsightCallout({
  final,
  selected,
}: {
  final: ReturnSummary;
  selected: number;
}) {
  const range = final.ranges[selected];
  const title = rangeTitles[selected] ?? ranges[selected]?.label ?? "";
  if (!range) return null;
  return (
    <p className="analysis-call">
      <strong>{title}</strong> accounts for{" "}
      {ratioCompact(range.probability, 100, "%")} of rounds,{" "}
      {ratioCompact(range.rtp, 100, "")} RTP points
      {range.varianceShare
        ? ` and ${ratioCompact(range.varianceShare, 100, "%")} of variance.`
        : "."}
    </p>
  );
}

function NavIcon({ name }: { name: string }) {
  const paths: Record<string, ReactNode> = {
    Overview: (
      <>
        <rect x="2" y="2" width="5" height="5" rx="1" />
        <rect x="9" y="2" width="5" height="5" rx="1" />
        <rect x="2" y="9" width="5" height="5" rx="1" />
        <rect x="9" y="9" width="5" height="5" rx="1" />
      </>
    ),
    Distribution: <path d="M3 13V8M8 13V4M13 13V6" />,
    Sessions: (
      <>
        <circle cx="8" cy="8" r="5.5" />
        <path d="M8 5v3.5l2.5 1.5" />
      </>
    ),
    "Symbols & Lines": <path d="M3 6l2.5-3h5L13 6l-5 7.5L3 6zM3 6h10" />,
    Features: (
      <>
        <rect x="5" y="2" width="6" height="3" rx="1" />
        <rect x="2" y="11" width="5" height="3" rx="1" />
        <rect x="9" y="11" width="5" height="3" rx="1" />
        <path d="M8 5v3M4.5 8h7M4.5 8v3M11.5 8v3" />
      </>
    ),
    "Pool Diversity": (
      <path d="M2 5.5L8 2.5l6 3-6 3-6-3zm0 3.5l6 3 6-3m-12 3l6 3 6-3" />
    ),
    Convergence: <path d="M2 4c4 0 5 4 12 4M2 12c4 0 5-4 12-4" />,
    "Compare Runs": (
      <>
        <rect x="2.5" y="3" width="4.5" height="10" rx="1" />
        <rect x="9" y="3" width="4.5" height="10" rx="1" />
      </>
    ),
    "Parameter Sweep": <path d="M2 5h12M2 11h12M6 3v4M10 9v4" />,
  };
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? <circle cx="8" cy="8" r="4" />}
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
    <nav className="analysis-navigation" aria-label="Analysis views">
      {groups.map((group) => (
        <div key={group.title} className="analysis-nav-group">
          <h2>{group.title}</h2>
          <ul>
            {group.views.map((name) => (
              <li key={name}>
                {enabledViews.has(name) ? (
                  <button
                    type="button"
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
  switch (natural.method) {
    case "enumerated":
      return (
        <p>
          Natural · Exact enumeration of {natural.combinations.toLocaleString()}{" "}
          possibilities. Sampling confidence does not apply.
        </p>
      );
    case "unavailable":
      return (
        <p>
          Natural · Unknown. {natural.combinations.toLocaleString()}{" "}
          possibilities exceed the enumeration limit of{" "}
          {natural.limit.toLocaleString()}. Search observations do not estimate
          natural odds.
        </p>
      );
    case "unsupported":
      return (
        <p>
          Natural · Unknown. Complete-round enumeration is unavailable for this
          game’s evaluator.
        </p>
      );
  }
}

function CompactHeader({
  view,
  runId,
  analysis,
}: {
  view: ResultView;
  runId: string | undefined;
  analysis: Analysis;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const { final, natural } = analysis;
  const provisional = final.missing.numerator > 0n;
  const shortRun = runId ? `Run ${runId.slice(0, 8)}` : null;
  const statusTag = [
    provisional ? "Provisional pool" : "Completed pool",
    shortRun,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <div className="analysis-header">
        <h2 className="analysis-header-title">{view}</h2>
        <div className="analysis-header-meta">
          <span className="analysis-run-tag">{statusTag}</span>
          <button
            type="button"
            className="analysis-details-toggle"
            aria-expanded={showDetails}
            onClick={() => setShowDetails((open) => !open)}
          >
            Run details
          </button>
        </div>
      </div>
      {provisional && (
        <p role="status" className="analysis-provisional-status">
          Provisional pool. Final chances and RTP show assigned mass. Full-pool
          moments and percentiles are unavailable.
        </p>
      )}
      {showDetails && (
        <section
          className="studio-preview-card analysis-provenance"
          aria-label="Run details"
        >
          {runId && (
            <p className="analysis-run-id">
              Run <code>{runId}</code>
            </p>
          )}
          <NaturalMethod natural={natural} />
          <p>
            Planned · Exact frozen allocation. Final · Exact weight of
            replayable complete rounds.
          </p>
          <p>
            Probability represented {ratio(final.coverage)} · Missing{" "}
            {ratio(final.missing)} · {analysis.retained.toLocaleString()}{" "}
            retained from {analysis.searched.toLocaleString()} searched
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
      )}
    </>
  );
}

function OverviewKpis({ final }: { final: ReturnSummary }) {
  return (
    <dl className="analysis-kpis">
      <Definition name={final.mean ? "Final RTP" : "Assigned RTP"}>
        {ratio(final.rtp)}
      </Definition>
      <Definition name={final.mean ? "Hit rate" : "Assigned hit probability"}>
        {ratio(final.hit)}
      </Definition>
      <Definition name="Std. deviation">
        {final.standardDeviation === null
          ? "—"
          : `${display(final.standardDeviation)}×`}
      </Definition>
    </dl>
  );
}

function PayoutRangesChart({
  sources,
  final,
  metric,
  setMetric,
  selected,
  chooseRange,
}: {
  sources: readonly Source[];
  final: ReturnSummary;
  metric: Metric;
  setMetric: (metric: Metric) => void;
  selected: number;
  chooseRange: (index: number) => void;
}) {
  const descriptionId = useId();
  const max = Math.max(
    0,
    ...sources.flatMap(
      ({ summary }) =>
        summary?.ranges.map((range) => {
          const value = range[metric];
          return value ? approximate(value) : 0;
        }) ?? [],
    ),
  );

  return (
    <section
      className="studio-preview-card analysis-explorer"
      aria-labelledby="analysis-ranges"
    >
      <div className="analysis-toolbar">
        <h2 id="analysis-ranges">Payout ranges</h2>
        <MetricSwitch metric={metric} setMetric={setMetric} />
      </div>
      <div className="analysis-legend" aria-hidden="true">
        {sources.map(({ label }) => (
          <span key={label}>
            <b style={{ background: sourceColors[label] }} />
            {label}
          </span>
        ))}
      </div>
      <div className="analysis-bars-chart">
        {ranges.map(({ label }, index) => {
          const naturalVal = sources[0]?.summary?.ranges[index]?.[metric];
          const plannedVal = sources[1]?.summary?.ranges[index]?.[metric];
          const finalVal = sources[2]?.summary?.ranges[index]?.[metric];
          const natPct =
            naturalVal && max > 0 ? (100 * approximate(naturalVal)) / max : 0;
          const planPct =
            plannedVal && max > 0 ? (100 * approximate(plannedVal)) / max : 0;
          const finPct =
            finalVal && max > 0 ? (100 * approximate(finalVal)) / max : 0;
          const fullTitle = rangeTitles[index] ?? label;
          return (
            <button
              key={label}
              type="button"
              className={`analysis-bar-col${index === selected ? " active" : ""}`}
              aria-pressed={index === selected}
              aria-label={`Payout range ${label}`}
              aria-describedby={sources
                .map(({ label: src }) => `${descriptionId}-${index}-${src}`)
                .join(" ")}
              title={`${fullTitle} · ${metrics.find(({ key }) => key === metric)?.label ?? ""}`}
              onClick={() => chooseRange(index)}
            >
              <strong>
                {ratioCompact(finalVal, 100, metric === "rtp" ? "%" : "%")}
              </strong>
              <div className="analysis-bar-pair" aria-hidden="true">
                {naturalVal && (
                  <i
                    style={{
                      height: `${Math.max(0, Math.min(100, natPct))}%`,
                      minHeight: natPct > 0 ? "1px" : "0",
                      background: sourceColors.Natural,
                    }}
                  />
                )}
                <i
                  style={{
                    height: `${Math.max(0, Math.min(100, finPct))}%`,
                    minHeight: finPct > 0 ? "1px" : "0",
                    background: sourceColors.Final,
                  }}
                />
                {plannedVal && (
                  <em
                    style={{
                      bottom: `${Math.max(0, Math.min(100, planPct))}%`,
                    }}
                  />
                )}
              </div>
              <span>{label}</span>
              {sources.map(({ summary, label: src }) => (
                <MetricDescription
                  key={src}
                  id={`${descriptionId}-${index}-${src}`}
                  source={src}
                  metric={metric}
                  value={summary?.ranges[index]?.[metric]}
                />
              ))}
            </button>
          );
        })}
      </div>
      <p className="analysis-hint">
        Labels show final values. The gold marker shows the plan.
      </p>
      <InsightCallout final={final} selected={selected} />
    </section>
  );
}

function NaturalToFinalCard({ sources }: { sources: readonly Source[] }) {
  const rows: readonly {
    label: string;
    render: (summary: ReturnSummary | null) => ReactNode;
  }[] = [
    { label: "RTP", render: (summary) => ratio(summary?.rtp) },
    {
      label: "Any hit",
      render: (summary) => ratio(summary?.mean && summary.hit),
    },
    {
      label: "Profit",
      render: (summary) => ratio(summary?.mean && summary.profit),
    },
    {
      label: "Std. dev.",
      render: (summary) =>
        summary && summary.standardDeviation !== null
          ? `${display(summary.standardDeviation)}×`
          : "—",
    },
  ];
  return (
    <section className="studio-preview-card analysis-subcard">
      <h2>Natural to final</h2>
      <div className="analysis-table-block">
        <div className="analysis-comparison analysis-columns">
          <span>Metric</span>
          {sources.map(({ label }) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        {rows.map(({ label, render }) => (
          <div key={label} className="analysis-comparison">
            <span>{label}</span>
            {sources.map(({ label: src, summary }) => (
              <span key={src} data-source={src}>
                {render(summary)}
              </span>
            ))}
          </div>
        ))}
      </div>
      <p className="analysis-hint">
        A hit pays above zero. Profit requires more than 1×.
      </p>
    </section>
  );
}

function RoundStatisticsDetails({
  analysis,
  sources,
}: {
  analysis: Analysis;
  sources: readonly Source[];
}) {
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
            {summary ? (
              <dl>
                <Definition name="Expectation">
                  {ratio(summary.mean, 1, "×")}
                </Definition>
                <Definition name="Hit (>0×)">
                  {ratio(summary.mean && summary.hit)}
                </Definition>
                <Definition name="Profit (>1×)">
                  {ratio(summary.mean && summary.profit)}
                </Definition>
                <Definition name="Break-even (=1×)">
                  {ratio(summary.mean && summary.breakEven)}
                </Definition>
                <Definition name="Partial return (0–1×)">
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
                {ranges.slice(-3).map(({ label: rangeLabel }, offset) => {
                  const tail = summary.ranges
                    .slice(offset + 3)
                    .map((range) => range.probability)
                    .reduce(sum);
                  return (
                    <Definition
                      key={rangeLabel}
                      name={`At least ${rangeLabel.split(/[–+]/u)[0] ?? ""}${rangeLabel.includes("–") ? "×" : ""}`}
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
            ) : (
              <p>Unavailable</p>
            )}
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

function ExactPayoutsTable({
  sources,
  final,
  metric,
  setMetric,
  selected,
  chooseRange,
  selectedPayout,
  choosePayout,
}: {
  sources: readonly Source[];
  final: ReturnSummary;
  metric: Metric;
  setMetric: (metric: Metric) => void;
  selected: number;
  chooseRange: (index: number) => void;
  selectedPayout: bigint | null;
  choosePayout: (payout: bigint) => void;
}) {
  const descriptionId = useId();
  const exacts = sources.map(
    ({ summary }) =>
      new Map(
        summary?.ranges[selected]?.returns.map((row) => [row.payout, row]),
      ),
  );
  const keys = [...new Set(exacts.flatMap((rows) => [...rows.keys()]))].sort(
    (a, b) => (a < b ? -1 : a > b ? 1 : 0),
  );

  return (
    <section
      className="studio-preview-card analysis-explorer"
      aria-labelledby="analysis-exact-payouts"
    >
      <div className="analysis-toolbar">
        <h2 id="analysis-exact-payouts">Exact payouts</h2>
        <MetricSwitch metric={metric} setMetric={setMetric} />
      </div>
      <p>Select a range to expand its payout values.</p>
      <div className="analysis-table-block">
        <div className="analysis-comparison analysis-columns">
          <span>Return</span>
          {sources.map(({ label }) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        {ranges.map(({ label }, index) => (
          <div key={label}>
            <button
              className="analysis-comparison analysis-range"
              type="button"
              aria-pressed={index === selected}
              aria-label={`Payout range ${label}`}
              aria-describedby={sources
                .map(({ label: src }) => `${descriptionId}-${index}-${src}`)
                .join(" ")}
              onClick={() => chooseRange(index)}
            >
              <span>
                {index === selected ? "−" : "+"} {label}
              </span>
              {sources.map(({ summary, label: src }) => {
                const value = summary?.ranges[index]?.[metric];
                return (
                  <span key={src} data-source={src}>
                    <MetricDescription
                      id={`${descriptionId}-${index}-${src}`}
                      source={src}
                      metric={metric}
                      value={value}
                    />
                    {valueText(metric, value)}
                  </span>
                );
              })}
            </button>
            {index === selected && (
              <div
                className="analysis-exacts"
                role="group"
                aria-label={`Exact returns in ${label}`}
              >
                {keys.length ? (
                  keys.map((key) => (
                    <button
                      key={key.toString()}
                      className="analysis-comparison analysis-exact-row"
                      type="button"
                      aria-pressed={key === selectedPayout}
                      aria-label={`Inspect ${payout(key)} return`}
                      aria-describedby={sources
                        .map(
                          ({ label: src }) =>
                            `${descriptionId}-exact-${key}-${src}`,
                        )
                        .join(" ")}
                      onClick={() => choosePayout(key)}
                    >
                      <span>↳ {payout(key)}</span>
                      {exacts.map((rows, sourceIndex) => {
                        const from = sources[sourceIndex];
                        if (!from) return null;
                        const summary = from.summary;
                        const row = rows.get(key);
                        const zero = { numerator: 0n, denominator: 1n };
                        const absent =
                          summary &&
                          (metric !== "varianceShare" ||
                            summary.variance?.numerator)
                            ? zero
                            : null;
                        const value = row ? row[metric] : absent;
                        return (
                          <span key={from.label} data-source={from.label}>
                            <MetricDescription
                              id={`${descriptionId}-exact-${key}-${from.label}`}
                              source={from.label}
                              metric={metric}
                              value={value}
                            />
                            {valueText(metric, value, false)}
                          </span>
                        );
                      })}
                    </button>
                  ))
                ) : (
                  <p className="analysis-empty-range">
                    No represented returns in this range.
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      <InsightCallout final={final} selected={selected} />
      <p className="analysis-hint">
        Intervals include the lower edge and exclude the upper edge. Zero has
        its own row.
      </p>
    </section>
  );
}

function RangeInspectorBody({
  sources,
  final,
  selected,
  selectedPayout,
  selectPayout,
  view,
  onToggleView,
}: {
  sources: readonly Source[];
  final: ReturnSummary;
  selected: number;
  selectedPayout: bigint | null;
  selectPayout: (payout: bigint) => void;
  view: View;
  onToggleView: () => void;
}) {
  const rangeLabel = ranges[selected]?.label ?? "";
  const rangeTitle = rangeTitles[selected] ?? rangeLabel;
  const finalRange = final.ranges[selected];
  const finalReturns = finalRange?.returns ?? [];
  const finalExact =
    selectedPayout === null
      ? null
      : (finalReturns.find((row) => row.payout === selectedPayout) ?? null);

  const oneIn =
    finalExact && finalExact.probability.numerator > 0n
      ? Math.max(1, Math.round(1 / approximate(finalExact.probability)))
      : null;

  const comparisonRows: readonly {
    label: string;
    title?: string;
    render: (summary: ReturnSummary | null) => ReactNode;
  }[] = [
    {
      label: "Chance",
      render: (summary) => {
        const range = summary?.ranges[selected];
        const row =
          selectedPayout === null
            ? range
            : range?.returns.find((item) => item.payout === selectedPayout);
        return row?.probability ? (
          <span
            title={`${row.probability.numerator}/${row.probability.denominator} × 100`}
          >
            {ratioCompact(row.probability, 100, "%")}
          </span>
        ) : (
          "—"
        );
      },
    },
    {
      label: "Mean",
      render: (summary) => {
        const range = summary?.ranges[selected];
        const row =
          selectedPayout === null
            ? range
            : range?.returns.find((item) => item.payout === selectedPayout);
        return row?.mean ? (
          <span title={`${row.mean.numerator}/${row.mean.denominator}`}>
            {ratioCompact(row.mean, 1, "×")}
          </span>
        ) : (
          "—"
        );
      },
    },
    {
      label: "RTP",
      render: (summary) => {
        const range = summary?.ranges[selected];
        const row =
          selectedPayout === null
            ? range
            : range?.returns.find((item) => item.payout === selectedPayout);
        return row?.rtp ? (
          <span title={`${row.rtp.numerator}/${row.rtp.denominator} × 100`}>
            {ratioCompact(row.rtp, 100, " pp")}
          </span>
        ) : (
          "—"
        );
      },
    },
    {
      label: "Var.",
      title: "Variance share",
      render: (summary) => {
        const range = summary?.ranges[selected];
        const row =
          selectedPayout === null
            ? range
            : range?.returns.find((item) => item.payout === selectedPayout);
        return row?.varianceShare ? (
          <span
            title={`${row.varianceShare.numerator}/${row.varianceShare.denominator} × 100`}
          >
            {ratioCompact(row.varianceShare, 100, "%")}
          </span>
        ) : (
          "—"
        );
      },
    },
  ];

  return (
    <div className="analysis-inspector-body">
      <h2>{rangeTitle}</h2>
      <p>
        {selectedPayout === null
          ? `${rangeLabel} per paid round`
          : `${payout(selectedPayout)} per paid round`}{" "}
        · Final pool
      </p>
      <div className="analysis-kv-list">
        <div className="analysis-kv-row">
          <span>Chance</span>
          <strong>{ratio(finalRange?.probability)}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>Mean award</span>
          <strong>
            {finalRange?.mean ? (
              <span
                title={`${finalRange.mean.numerator}/${finalRange.mean.denominator}`}
              >
                {ratioCompact(finalRange.mean, 1, "×")}
              </span>
            ) : (
              "—"
            )}
          </strong>
        </div>
      </div>

      <div className="studio-preview-line">
        <h3>Exact payouts</h3>
        <p>Share of range probability</p>
        {finalReturns.length > 0 ? (
          <div className="analysis-exact-cards">
            {finalReturns.map((row) => {
              const rangeProb = finalRange?.probability;
              const share =
                rangeProb && rangeProb.numerator > 0n
                  ? fraction(
                      row.probability.numerator * rangeProb.denominator,
                      row.probability.denominator * rangeProb.numerator,
                    )
                  : null;
              const widthPct = share
                ? Math.max(0, Math.min(100, approximate(share) * 100))
                : 0;
              return (
                <button
                  key={row.payout.toString()}
                  type="button"
                  className="analysis-exact-card"
                  aria-pressed={row.payout === selectedPayout}
                  onClick={() => selectPayout(row.payout)}
                >
                  <div className="analysis-kv-row">
                    <span>{payout(row.payout)}</span>
                    <strong>{ratioCompact(share, 100, "%")}</strong>
                  </div>
                  <div className="analysis-mini" aria-hidden="true">
                    <i style={{ width: `${widthPct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="analysis-hint">No final payouts in this range.</p>
        )}
      </div>

      {selectedPayout !== null && (
        <div className="studio-preview-line">
          <h3>{payout(selectedPayout)} award</h3>
          <p>
            {oneIn !== null
              ? `About 1 in ${oneIn.toLocaleString()} rounds`
              : "Not present in final pool"}
          </p>
          <div className="analysis-kv-list">
            <div className="analysis-kv-row">
              <span>RTP points</span>
              <strong>{ratio(finalExact?.rtp, 100, " pp")}</strong>
            </div>
            <div className="analysis-kv-row">
              <span>Variance share</span>
              <strong>{ratio(finalExact?.varianceShare)}</strong>
            </div>
          </div>
        </div>
      )}

      <div className="studio-preview-line">
        <h3>Natural to final</h3>
        <div className="analysis-table-block">
          <div className="analysis-comparison analysis-columns analysis-inspector-matrix">
            <span>Metric</span>
            <span>Nat.</span>
            <span>Plan</span>
            <span>Fin.</span>
          </div>
          {comparisonRows.map(({ label, title, render }) => (
            <div
              key={label}
              className="analysis-comparison analysis-inspector-matrix"
            >
              <span title={title}>{label}</span>
              {sources.map(({ label: src, summary }) => (
                <span key={src} data-source={src}>
                  {render(summary)}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>

      <button
        type="button"
        className="studio-preview-outline studio-preview-full"
        onClick={onToggleView}
      >
        {view === "Distribution" ? "Overview" : "All payouts →"}
      </button>
      <p className="analysis-hint">
        Exact rational values from the selected run’s frozen evidence.
      </p>
    </div>
  );
}

export function AnalysisReport({
  analysis,
  runId,
  selection,
  experiments,
  empty,
}: {
  analysis?: Analysis;
  runId?: string;
  selection?: SampleSelection;
  experiments?: Experiments;
  empty?: ReactNode;
}) {
  const { openInspector } = useStageInspector();
  const [view, setView] = useState<View>("Overview");
  const [metric, setMetric] = useState<Metric>("rtp");
  const [selected, setSelected] = useState(0);
  const [selectedPayout, setSelectedPayout] = useState<bigint | null>(null);
  const [breakdownPayout, setBreakdownPayout] = useState("");
  const [sessionState, setSessionState] = useState<SessionReplayState | null>(
    null,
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

  const sources: readonly Source[] | null = analysis
    ? [
        {
          label: "Natural",
          summary:
            analysis.natural.method === "enumerated"
              ? analysis.natural.summary
              : null,
        },
        { label: "Planned", summary: analysis.planned },
        { label: "Final", summary: analysis.final },
      ]
    : null;

  const inspectorTitle =
    view === "Sessions" ? "Session replay" : "Range inspector";

  const inspectorContent =
    !analysis || !sources ? (
      <div className="analysis-inspector-body">
        <h2>Range inspector</h2>
        <p>
          Choose a generation result to inspect its payout ranges and session
          replays.
        </p>
      </div>
    ) : view === "Sessions" ? (
      <SessionReplayInspector state={sessionState} />
    ) : (
      <RangeInspectorBody
        sources={sources}
        final={analysis.final}
        selected={selected}
        selectedPayout={selectedPayout}
        selectPayout={setSelectedPayout}
        view={view}
        onToggleView={() =>
          setView((current) =>
            current === "Distribution" ? "Overview" : "Distribution",
          )
        }
      />
    );

  const navigation = (
    <Navigation view={view} select={setView} enabledViews={enabledViews} />
  );
  const experimentPanels = experiments && (
    <>
      {view === "Compare Runs" && (
        <div className="experiment-panel">{experiments.compare}</div>
      )}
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
        {...(name === "Sessions"
          ? {
              sessionState,
              onSessionStateChange: setSessionState,
            }
          : {})}
      />
    ));
  const showResults = view === "Overview" || view === "Distribution";

  const chooseRange = (index: number) => {
    setSelected(index);
    setSelectedPayout(null);
    openInspector();
  };

  const choosePayout = (value: bigint) => {
    setSelectedPayout(value);
    openInspector();
  };

  return (
    <>
      <StageInspector title={inspectorTitle}>{inspectorContent}</StageInspector>
      <div className="analysis-layout">
        {navigation}
        {experimentPanels}
        {samplingPanels}
        {selection &&
          analysis &&
          (view === "Symbols & Lines" ||
            view === "Features" ||
            view === "Pool Diversity") && (
            <BreakdownView
              view={view}
              analysis={analysis}
              selection={selection}
              payout={breakdownPayout}
              selectPayout={setBreakdownPayout}
            />
          )}
        {showResults && !analysis && empty}
        {showResults && analysis && sources && (
          <div className="analysis-main">
            <CompactHeader view={view} runId={runId} analysis={analysis} />
            {view === "Overview" ? (
              <>
                <OverviewKpis final={analysis.final} />
                <PayoutRangesChart
                  sources={sources}
                  final={analysis.final}
                  metric={metric}
                  setMetric={setMetric}
                  selected={selected}
                  chooseRange={chooseRange}
                />
                <NaturalToFinalCard sources={sources} />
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
              />
            )}
          </div>
        )}
      </div>
    </>
  );
}
