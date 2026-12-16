import { useState } from "react";
import type { ReactNode } from "react";
import { sum, type AllocationFraction } from "../targets/allocation-fraction";
import type { Analysis } from "./evidence";
import { approximate, ranges, wager, type ReturnSummary } from "./report";
import "./analysis.css";

const groups = [
  { title: "Results", views: ["Overview", "Distribution", "Sessions"] },
  {
    title: "Breakdowns",
    views: ["Symbols & Lines", "Features", "Pool Diversity"],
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
type View = "Overview" | "Distribution";
type Source = {
  readonly label: string;
  readonly summary: ReturnSummary | null;
};

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const small = new Intl.NumberFormat(undefined, {
  maximumSignificantDigits: 3,
  notation: "scientific",
});

function display(value: number) {
  return value !== 0 && Math.abs(value) < 0.0001
    ? small.format(value)
    : number.format(value);
}

function ratio(
  value: AllocationFraction | null | undefined,
  scale = 100,
  suffix = "%",
) {
  return value ? (
    <span
      title={`${value.numerator}/${value.denominator}${scale === 100 ? " × 100" : ""}`}
    >
      {display(approximate(value) * scale)}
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
) {
  return metric === "rtp" ? ratio(value, 100, " pp") : ratio(value);
}

function Definition({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Navigation({
  view,
  select,
}: {
  view: View;
  select: (view: View) => void;
}) {
  return (
    <nav className="analysis-navigation" aria-label="Analysis views">
      {groups.map((group) => (
        <div key={group.title} className="analysis-nav-group">
          <h2>{group.title}</h2>
          <ul>
            {group.views.map((name) => (
              <li key={name}>
                {name === "Overview" || name === "Distribution" ? (
                  <button
                    type="button"
                    aria-current={view === name ? "page" : undefined}
                    onClick={() => select(name)}
                  >
                    {name}
                  </button>
                ) : (
                  <button type="button" disabled>
                    {name}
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
  const { final, cap, natural } = analysis;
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
                          ? "Reachable capped maximum"
                          : "Highest allocated return"
                    }
                  >
                    {payout(summary.maximum)}
                  </Definition>
                  <Definition
                    name={
                      summary.mean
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
          <Definition name="Configured cap">{payout(cap)}</Definition>
          <Definition name="Provable uncapped maximum">
            {natural.method === "enumerated" && natural.uncappedMaximum !== null
              ? payout(natural.uncappedMaximum)
              : "Unknown"}
          </Definition>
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
  view: View;
  metric: Metric;
  setMetric: (metric: Metric) => void;
  selected: number;
  chooseRange: (index: number) => void;
  selectedPayout: bigint | null;
  choosePayout: (payout: bigint) => void;
}) {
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
        <div role="group" aria-label="Distribution metric">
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
            aria-expanded={
              view === "Distribution" ? index === selected : undefined
            }
            aria-label={`Payout range ${label}`}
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
                  {valueText(metric, value)}
                </span>
              );
            })}
          </button>
          {view === "Distribution" && index === selected && (
            <div
              className="analysis-exacts"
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
                    onClick={() => choosePayout(key)}
                  >
                    <b>{payout(key)}</b>
                    {exacts.map((rows, index) => {
                      const from = sources[index];
                      const summary = from?.summary;
                      const row = rows.get(key);
                      const zero = { numerator: 0n, denominator: 1n };
                      const absent =
                        summary &&
                        (metric !== "varianceShare" ||
                          summary.variance?.numerator)
                          ? zero
                          : null;
                      return (
                        <span key={from?.label}>
                          {valueText(metric, row ? row[metric] : absent)}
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

export function AnalysisReport({
  analysis,
  runId,
}: {
  analysis: Analysis;
  runId: string;
}) {
  const [view, setView] = useState<View>("Overview");
  const [metric, setMetric] = useState<Metric>("rtp");
  const [selected, setSelected] = useState(0);
  const [selectedPayout, setSelectedPayout] = useState<bigint | null>(null);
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
      <Navigation view={view} select={setView} />
      <div className="analysis-main">
        <section className="studio-preview-card analysis-evidence">
          <h2>{view}</h2>
          <p className="analysis-run-id">
            Run <code>{runId}</code>
          </p>
          <p>
            {natural.method === "enumerated" ? (
              <>
                Natural · Exact enumeration of{" "}
                {natural.combinations.toLocaleString()} possibilities. Sampling
                confidence does not apply.
              </>
            ) : (
              <>
                Natural · Unknown. {natural.combinations.toLocaleString()}{" "}
                possibilities exceed the enumeration limit of{" "}
                {natural.limit.toLocaleString()}. Search observations do not
                estimate natural odds.
              </>
            )}
          </p>
          <p>
            Planned · Exact frozen allocation. Final · Exact weight of
            replayable complete rounds.
          </p>
          <p>
            Probability represented {ratio(final.coverage)} · Missing{" "}
            {ratio(final.missing)} · {analysis.retained.toLocaleString()}{" "}
            retained from {analysis.searched.toLocaleString()} searched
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
