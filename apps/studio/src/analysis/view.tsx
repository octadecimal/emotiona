import { useId, useState } from "react";
import type { ReactNode } from "react";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import { sum, type AllocationFraction } from "../targets/allocation-fraction";
import {
  BreakdownView,
  breakdownViews,
  type BreakdownName,
} from "./breakdown-view";
import type { Analysis } from "./evidence";
import type { SampleSelection } from "./sampling";
import { SamplingView } from "./sampling-view";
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
const metrics = [
  { key: "probability", label: "Chance" },
  { key: "rtp", label: "RTP contribution" },
  { key: "varianceShare", label: "Variance share" },
] as const;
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
  readonly label: string;
  readonly summary: ReturnSummary | null;
};

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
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
  const label = metrics.find(({ key }) => key === metric)?.label;
  const formatted = value
    ? `${display(scientific(value), 100)}${metric === "rtp" ? " pp" : "%"}`
    : "unavailable";
  return (
    <span
      className="analysis-visually-hidden"
      id={id}
    >{`${source} ${label}, ${formatted}`}</span>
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

function Overview({
  analysis,
  sources,
}: {
  analysis: Analysis;
  sources: readonly Source[];
}) {
  const { final, cap, natural, maximumReturn } = analysis;
  const uncapped =
    maximumReturn?.policy.kind === "natural-limit" ||
    maximumReturn?.policy.kind === "pool-exclusion";
  return (
    <>
      <dl className="analysis-kpis">
        <Definition name={final.mean ? "Final RTP" : "Assigned RTP"}>
          {ratio(final.rtp)}
        </Definition>
        <Definition name={final.mean ? "Hit rate" : "Assigned hit probability"}>
          {ratio(final.hit)}
        </Definition>
        <Definition name="Standard deviation">
          {final.standardDeviation === null
            ? "—"
            : `${display(final.standardDeviation)}×`}
        </Definition>
      </dl>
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
                  {ranges.slice(-3).map(({ label }, offset) => {
                    const tail = summary.ranges
                      .slice(offset + 3)
                      .map((range) => range.probability)
                      .reduce(sum);
                    return (
                      <Definition
                        key={label}
                        name={`At least ${label.split(/[–+]/u)[0] ?? ""}${label.includes("–") ? "×" : ""}`}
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
          — indicates an undefined or unavailable value. Percentiles use the
          first return at or above the cumulative probability shown.
        </p>
      </details>
    </>
  );
}

function Explorer({
  sources,
  view,
  metric,
  setMetric,
  selected,
  chooseRange,
  selectedPayout,
  choosePayout,
}: {
  sources: readonly Source[];
  view: ResultView;
  metric: Metric;
  setMetric: (metric: Metric) => void;
  selected: number;
  chooseRange: (index: number) => void;
  selectedPayout: bigint | null;
  choosePayout: (payout: bigint) => void;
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
      aria-labelledby="analysis-ranges"
    >
      <div className="analysis-toolbar">
        <h2 id="analysis-ranges">Payout ranges</h2>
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
      </div>
      <div className="analysis-legend" aria-hidden="true">
        <span>
          <b style={{ background: "#a18aff" }} />
          Natural
        </span>
        <span>
          <b style={{ background: "#f9c67e" }} />
          Planned
        </span>
        <span>
          <b style={{ background: "#68e5ca" }} />
          Final
        </span>
      </div>
      <div className="analysis-bars-chart" aria-hidden="true">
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
          return (
            <div
              key={label}
              className={`analysis-bar-col${index === selected ? " active" : ""}`}
              onClick={() => chooseRange(index)}
            >
              <strong>{valueText(metric, finalVal, false)}</strong>
              <div className="analysis-bar-pair">
                <i
                  style={{
                    height: `${Math.max(0, Math.min(100, natPct))}%`,
                    background: "#a18aff",
                  }}
                />
                <i
                  style={{
                    height: `${Math.max(0, Math.min(100, finPct))}%`,
                    background: "#68e5ca",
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
            </div>
          );
        })}
      </div>
      <div className="analysis-comparison analysis-columns">
        <span>Return</span>
        {sources.map(({ label }) => (
          <span key={label} data-source={label}>
            {label}
          </span>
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
              .map(({ label }) => `${descriptionId}-${index}-${label}`)
              .join(" ")}
            onClick={() => chooseRange(index)}
          >
            <b>{label}</b>
            {sources.map(({ summary, label }) => {
              const value = summary?.ranges[index]?.[metric];
              return (
                <span
                  key={label}
                  className="analysis-bar-cell"
                  data-source={label}
                >
                  <i
                    aria-hidden="true"
                    style={{
                      width:
                        value && max > 0
                          ? `${(100 * approximate(value)) / max}%`
                          : 0,
                    }}
                  />
                  <MetricDescription
                    id={`${descriptionId}-${index}-${label}`}
                    source={label}
                    metric={metric}
                    value={value}
                  />
                  {valueText(metric, value)}
                </span>
              );
            })}
          </button>
          {view === "Distribution" && index === selected && (
            <div
              className="analysis-exacts"
              role="group"
              aria-label={`Exact returns in ${label}`}
            >
              {keys.length ? (
                keys.map((key) => (
                  <button
                    key={key.toString()}
                    className="analysis-comparison"
                    type="button"
                    aria-pressed={key === selectedPayout}
                    aria-label={`Inspect ${payout(key)} return`}
                    aria-describedby={sources
                      .map(
                        ({ label }) => `${descriptionId}-exact-${key}-${label}`,
                      )
                      .join(" ")}
                    onClick={() => choosePayout(key)}
                  >
                    <b>{payout(key)}</b>
                    {exacts.map((rows, index) => {
                      const from = sources[index];
                      if (!from) return null;
                      const summary = from?.summary;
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
                        <span key={from.label}>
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
                <p>No represented returns in this range.</p>
              )}
            </div>
          )}
        </div>
      ))}
      <p>
        Ranges include the lower edge and exclude the upper edge. Zero has its
        own row.
      </p>
    </section>
  );
}

function Inspector({
  sources,
  selected,
  selectedPayout,
}: {
  sources: readonly Source[];
  selected: number;
  selectedPayout: bigint | null;
}) {
  return (
    <aside
      className="studio-preview-card analysis-inspector"
      aria-label="Range inspector"
    >
      <h2>Range inspector</h2>
      <p>
        {selectedPayout === null
          ? ranges[selected]?.label
          : payout(selectedPayout)}{" "}
        per paid round
      </p>
      {sources.map(({ label, summary }) => {
        const range = summary?.ranges[selected];
        const row =
          selectedPayout === null
            ? range
            : range?.returns.find((row) => row.payout === selectedPayout);
        return (
          <section key={label}>
            <h3>{label}</h3>
            <dl>
              <Definition name="Chance">{ratio(row?.probability)}</Definition>
              <Definition name="Mean award">
                {ratio(row?.mean, 1, "×")}
              </Definition>
              <Definition name="RTP contribution">
                {ratio(row?.rtp, 100, " pp")}
              </Definition>
              <Definition name="Variance share">
                {ratio(row?.varianceShare)}
              </Definition>
            </dl>
          </section>
        );
      })}
    </aside>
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
  const [view, setView] = useState<View>("Overview");
  const [metric, setMetric] = useState<Metric>("rtp");
  const [selected, setSelected] = useState(0);
  const [selectedPayout, setSelectedPayout] = useState<bigint | null>(null);
  const [breakdownPayout, setBreakdownPayout] = useState("");
  const enabledViews = new Set<View>(["Overview", "Distribution"]);
  if (selection && analysis) {
    for (const name of sampleViews) enabledViews.add(name);
    for (const name of breakdownViews) enabledViews.add(name);
  }
  if (experiments) {
    enabledViews.add("Compare Runs");
    enabledViews.add("Parameter Sweep");
  }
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
      />
    ));
  const showResults = view === "Overview" || view === "Distribution";
  if (!showResults || !analysis) {
    return (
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
        {showResults && empty}
      </div>
    );
  }
  const { natural, final } = analysis;
  const sources = [
    {
      label: "Natural",
      summary: natural.method === "enumerated" ? natural.summary : null,
    },
    { label: "Planned", summary: analysis.planned },
    { label: "Final", summary: final },
  ];
  return (
    <div className="analysis-layout">
      {navigation}
      {experimentPanels}
      {samplingPanels}
      <div className="analysis-main">
        <section className="studio-preview-card analysis-evidence">
          <h2>{view}</h2>
          <p className="analysis-run-id">
            Run <code>{runId}</code>
          </p>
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
          {final.missing.numerator > 0n && (
            <p role="status">
              Provisional pool. Final chances and RTP show assigned mass.
              Full-pool moments and percentiles are unavailable.
            </p>
          )}
          {analysis.shortfalls > 0 && (
            <p>
              {analysis.shortfalls} diversity{" "}
              {analysis.shortfalls === 1 ? "shortfall" : "shortfalls"}
            </p>
          )}
        </section>
        {view === "Overview" && (
          <Overview analysis={analysis} sources={sources} />
        )}
        <Explorer
          sources={sources}
          view={view}
          metric={metric}
          setMetric={setMetric}
          selected={selected}
          chooseRange={(index) => {
            setSelected(index);
            setSelectedPayout(null);
          }}
          selectedPayout={selectedPayout}
          choosePayout={setSelectedPayout}
        />
      </div>
      <Inspector
        sources={sources}
        selected={selected}
        selectedPayout={selectedPayout}
      />
    </div>
  );
}
