import { useEffect, useId, useState } from "react";
import { count, percent, shareLabel, times } from "../../overview/format";
import { RetryCalculation } from "../editor/retry-calculation";
import { SymbolServiceError } from "../errors";
import { parseFraction, subtractFractions } from "../exact";
import type { Fraction } from "../exact";
import type { SymbolMetrics, SymbolRules, WeightedSymbol } from "../types";
import { PAYOUTS } from "../../targets/service";
import { TablePanel } from "../../compare/table-panel";
import { isSymbolComparisonRun } from "./cross-model-service";
import type {
  ComparisonPopulation,
  ComparisonRun,
  CrossModelRequest,
  CrossModelResult,
} from "./cross-model-service";
import "./cross-model-comparison.css";

const signed = new Intl.NumberFormat("en-US", {
  signDisplay: "exceptZero",
  maximumFractionDigits: 2,
});
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const overlap = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const columns = ["Metric", "Active", "Baseline", "Change"] as const;
const pageSize = 10;

function number({ numerator, denominator }: Fraction) {
  return Number(numerator) / Number(denominator);
}

function ratio(value: string | null) {
  return value === null ? null : number(parseFraction(value));
}

function delta(active: string | null, baseline: string | null) {
  return active === null || baseline === null
    ? null
    : number(subtractFractions(parseFraction(active), parseFraction(baseline)));
}

function change(value: number | null, unit = "") {
  return value === null ? "Unavailable" : signed.format(value) + unit;
}

type LoadState =
  | { readonly status: "pending" }
  | { readonly status: "ready"; readonly result: CrossModelResult }
  | {
      readonly status: "failed";
      readonly message: string;
      readonly retryAt: number;
    };

export function CrossModelComparison({
  active,
  baseline,
  request,
}: {
  active: ComparisonRun;
  baseline: ComparisonRun;
  request: CrossModelRequest;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>({ status: "pending" });
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      void request(active, baseline, controller.signal).then(
        (result) => {
          if (!controller.signal.aborted) setState({ status: "ready", result });
        },
        (error: unknown) => {
          if (!controller.signal.aborted) {
            const wait =
              error instanceof SymbolServiceError
                ? (error.retryAfterSeconds ?? 0)
                : 0;
            setState({
              status: "failed",
              message:
                error instanceof Error
                  ? error.message
                  : "The comparison failed. Try again.",
              retryAt: Date.now() + 1000 * wait,
            });
          }
        },
      );
    });
    return () => controller.abort();
  }, [active, baseline, request, attempt]);

  if (state.status === "pending")
    return (
      <p className="compare-panel" role="status">
        Comparing runs…
      </p>
    );
  if (state.status === "failed") {
    return (
      <div className="compare-panel compare-error">
        <p role="alert">{state.message}</p>
        <RetryCalculation
          at={state.retryAt}
          onRetry={() => {
            setState({ status: "pending" });
            setAttempt(attempt + 1);
          }}
        >
          Retry comparison
        </RetryCalculation>
      </div>
    );
  }

  const { result } = state;
  return (
    <>
      <ComparisonSummary result={result} />
      <div className="compare-pair">
        <MetricsTable
          title="Candidates"
          active={result.active.candidates}
          baseline={result.baseline.candidates}
          rtpChange={result.candidateRtpDelta}
        />
        <MetricsTable
          title="Retained"
          active={result.active.retained}
          baseline={result.baseline.retained}
          rtpChange={result.retainedRtpDelta}
        />
      </div>
      <Settings active={active} baseline={baseline} />
      <ReturnTable active={active} baseline={baseline} result={result} />
    </>
  );
}

function ComparisonSummary({ result }: { result: CrossModelResult }) {
  const shared = ratio(result.sharedPercent);
  const rate = (metrics: SymbolMetrics) => percent(ratio(metrics.rtpPercent));
  return (
    <div className="compare-summary" role="group" aria-label="Key results">
      <FillSummary title="Active" value={result.active} />
      <FillSummary title="Baseline" value={result.baseline} />
      <dl className="compare-panel compare-stat compare-retained">
        <dt>Shared retained seeds</dt>
        <dd className="compare-stat-value">
          {shared === null ? "Unavailable" : overlap.format(shared) + "%"}
        </dd>
        <dd>
          {count(result.sharedSeeds)} of {count(result.active.retained.count)}{" "}
          active retained seeds
        </dd>
        <dd className="compare-estimate">
          The same seed ID can yield different grids or returns.
        </dd>
      </dl>
      <dl className="compare-panel compare-stat compare-candidates">
        <dt>Candidate RTP change</dt>
        <dd className="compare-stat-value">
          {change(ratio(result.candidateRtpDelta), " pp")}
        </dd>
        <dd>
          {rate(result.baseline.candidates)} → {rate(result.active.candidates)}
        </dd>
      </dl>
    </div>
  );
}

function FillSummary({
  title,
  value,
}: {
  title: string;
  value: ComparisonPopulation;
}) {
  const missing = value.deficits.reduce((sum, amount) => sum + amount, 0);
  return (
    <dl className="compare-panel compare-stat">
      <dt>{title} observed fill</dt>
      <dd
        className={`compare-stat-value ${missing ? "compare-shortage" : "compare-retained"}`}
      >
        {value.lastFillAt === null
          ? "Never filled"
          : `Draw ${count(value.lastFillAt)}`}
      </dd>
      <dd>
        {missing
          ? `${count(missing)} ${missing === 1 ? "seed" : "seeds"} short`
          : "All quotas filled"}
      </dd>
      <dd className="compare-estimate">
        Estimated draws <strong>{count(BigInt(value.estimatedDraws))}</strong>
      </dd>
    </dl>
  );
}

function MetricsTable({
  title,
  active,
  baseline,
  rtpChange,
}: {
  title: "Candidates" | "Retained";
  active: SymbolMetrics;
  baseline: SymbolMetrics;
  rtpChange: string | null;
}) {
  const sigma = (variance: string | null) => {
    const value = ratio(variance);
    return value === null ? null : Math.sqrt(value);
  };
  const currentSigma = sigma(active.variance);
  const previousSigma = sigma(baseline.variance);
  return (
    <TablePanel
      title={title}
      columns={columns}
      className={`compare-metrics ${
        title === "Candidates" ? "compare-candidates" : "compare-retained"
      }`}
      rows={[
        [
          "Count",
          count(active.count),
          count(baseline.count),
          change(active.count - baseline.count),
        ],
        [
          "RTP",
          percent(ratio(active.rtpPercent)),
          percent(ratio(baseline.rtpPercent)),
          change(ratio(rtpChange), " pp"),
        ],
        [
          "Hit rate",
          percent(ratio(active.hitPercent)),
          percent(ratio(baseline.hitPercent)),
          change(delta(active.hitPercent, baseline.hitPercent), " pp"),
        ],
        [
          "Volatility (σ)",
          times(currentSigma),
          times(previousSigma),
          change(
            currentSigma === null || previousSigma === null
              ? null
              : currentSigma - previousSigma,
            "×",
          ),
        ],
      ]}
    />
  );
}

const v1KeyIndex = new Map(
  PAYOUTS.map((payout, index) => [
    Number.isInteger(payout) ? `${payout}/1` : `${2 * payout}/2`,
    index,
  ]),
);

const supplyMetrics = [
  "Forecast odds",
  "Projected",
  "Quota",
  "Observed",
  "Retained",
  "Supply",
  "Deficit",
] as const;

function forecast(run: ComparisonRun) {
  if (!isSymbolComparisonRun(run)) {
    return (key: string) => {
      const index = v1KeyIndex.get(key);
      return index === undefined
        ? null
        : run.spec.thresholds[index]! - (run.spec.thresholds[index - 1] ?? 0);
    };
  }
  const forecast = run.submitted.run.plan.forecast;
  const probabilities = new Map(
    forecast.entries.map(({ key, mass }) => [
      key,
      Number(mass) / Number(forecast.denominator),
    ]),
  );
  return (key: string) => {
    const probability = probabilities.get(key);
    return forecast.method === "estimated" &&
      !probability &&
      !(key === "0/1" && forecast.everyGridPays)
      ? "Unseen"
      : (probability ?? null);
  };
}

function ReturnTable({
  active,
  baseline,
  result,
}: {
  active: ComparisonRun;
  baseline: ComparisonRun;
  result: CrossModelResult;
}) {
  const id = useId();
  const [page, setPage] = useState(0);
  // Keep either run's priority returns first. Within each group retain exact order.
  const priority: number[] = [];
  const remaining: number[] = [];
  result.keys.forEach((_, index) => {
    const list =
      (result.active.quotas[index] ?? 0) || (result.baseline.quotas[index] ?? 0)
        ? priority
        : remaining;
    list.push(index);
  });
  const items = priority.concat(remaining);
  const from = page * pageSize;
  const to = Math.min(items.length, from + pageSize);
  const activeOdds = forecast(active);
  const baselineOdds = forecast(baseline);
  const budget = (run: ComparisonRun) =>
    (isSymbolComparisonRun(run) ? run.submitted.spec : run.spec).budget;
  return (
    <section
      className="compare-panel compare-table-panel compare-exact"
      aria-labelledby={id}
    >
      <h3 id={id}>Exact returns and supply</h3>
      <p>
        Projected candidates use the forecast and draw budget. Candidate supply
        measures the difference from that run’s quota.
      </p>
      {(result.active.method === "estimated" ||
        result.baseline.method === "estimated") && (
        <p>
          Unseen returns were missing from the sampled forecast. Later draws can
          still include them.
        </p>
      )}
      <div
        className="compare-scroll"
        role="group"
        aria-labelledby={id}
        tabIndex={0}
      >
        <table aria-labelledby={id}>
          {items.slice(from, to).map((index) => {
            const key = result.keys[index]!;
            const label = (key.endsWith("/1") ? key.slice(0, -2) : key) + "×";
            const group = `${id}-return-${index}`;
            const activeValues = returnSupply(
              result.active,
              index,
              activeOdds(key),
              budget(active),
            );
            const baselineValues = returnSupply(
              result.baseline,
              index,
              baselineOdds(key),
              budget(baseline),
            );
            return (
              <tbody key={key} aria-label={`${label} return`}>
                <tr className="compare-return-heading">
                  <th id={group} scope="rowgroup">
                    {label}
                  </th>
                  <th id={`${group}-active`} scope="col">
                    Active
                  </th>
                  <th id={`${group}-baseline`} scope="col">
                    Baseline
                  </th>
                </tr>
                {supplyMetrics.map((metric, metricIndex) => {
                  const row = `${group}-metric-${metricIndex}`;
                  const missing = metricIndex === 0 ? "Absent" : "—";
                  return (
                    <tr key={metric}>
                      <th id={row} scope="row">
                        {metric}
                      </th>
                      <td headers={`${group} ${row} ${group}-active`}>
                        {activeValues?.[metricIndex] ?? missing}
                      </td>
                      <td headers={`${group} ${row} ${group}-baseline`}>
                        {baselineValues?.[metricIndex] ?? missing}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
        </table>
      </div>
      {items.length > pageSize && (
        <nav className="compare-return-pages" aria-label="Exact return pages">
          <button
            type="button"
            className="button button-secondary"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          <span role="status">
            {from + 1}–{to} of {count(items.length)}
          </span>
          <button
            type="button"
            className="button button-secondary"
            disabled={to === items.length}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </section>
  );
}

function returnSupply(
  value: ComparisonPopulation,
  index: number,
  odds: number | "Unseen" | null,
  budget: number,
) {
  const quota = value.quotas[index] ?? null;
  const observed = value.candidates.counts[index]!;
  if (quota === null && observed === 0 && odds === null) return undefined;
  return [
    typeof odds === "number" ? shareLabel(100 * odds) : (odds ?? "Absent"),
    typeof odds === "number" ? decimal.format(budget * odds) : (odds ?? "—"),
    quota === null ? (observed ? "0" : "—") : count(quota),
    count(observed),
    count(value.retained.counts[index]!),
    change(observed - (quota ?? 0)),
    count(value.deficits[index]!),
  ];
}

const directionNames = {
  left: "Left to right",
  right: "Right to left",
  both: "Both directions",
} as const;

function settings(run: ComparisonRun) {
  if (!isSymbolComparisonRun(run)) {
    const { spec } = run;
    return {
      spec,
      modelName: "Fixed payouts",
      rule: "Fixed payouts",
      grid: "—",
      direction: "—",
      stake: "One stake per seed",
      forecast: "Exact",
      targetRtp: spec.rtpPercent,
      targetHit: spec.hitPercent,
    };
  }
  const { spec } = run.submitted;
  const { model } = spec;
  const rules = model.rules;
  const samples = run.submitted.run.plan.forecast.sampleSize;
  return {
    spec,
    modelName: "Symbols",
    rule: rules.mode === "lines" ? "Lines" : "Any Pays",
    grid: `${model.columns} × ${model.rows}`,
    direction: rules.mode === "lines" ? directionNames[rules.direction] : "—",
    stake:
      rules.mode === "lines"
        ? `${count(rules.paths.length)} ${rules.paths.length === 1 ? "stake" : "stakes"} per seed · 1 per line`
        : "One stake per seed",
    forecast: samples ? `Estimated · ${count(samples)} sampled grids` : "Exact",
    targetRtp: spec.rtpMicros / 1_000_000,
    targetHit: spec.hitMicros / 1_000_000,
  };
}

function paylinePaths(rules: SymbolRules | undefined) {
  return rules?.mode === "lines" ? rules.paths : [];
}

function Settings({
  active,
  baseline,
}: {
  active: ComparisonRun;
  baseline: ComparisonRun;
}) {
  const a = settings(active);
  const b = settings(baseline);
  const model = (entry: ComparisonRun) =>
    isSymbolComparisonRun(entry) ? entry.submitted.spec.model : undefined;
  const activeModel = model(active);
  const baselineModel = model(baseline);
  const current = paylinePaths(activeModel?.rules);
  const previous = paylinePaths(baselineModel?.rules);
  const path = (rows: readonly number[] | undefined) =>
    rows?.map((row) => row + 1).join(" · ") ?? "—";
  const paths = Array.from(
    { length: Math.max(current.length, previous.length) },
    (_, i) => [`Line ${i + 1}`, path(current[i]), path(previous[i])],
  ).filter(([, after, before]) => after !== before);
  const differences = (setting: string, av: string, bv: string) =>
    av === bv ? [] : [[setting, av, bv]];
  const fields = ["Setting", "Active", "Baseline"];
  return (
    <>
      <TablePanel
        title="Run settings"
        columns={fields}
        rows={[
          ["Model", a.modelName, b.modelName],
          ["Rule", a.rule, b.rule],
          ["Grid", a.grid, b.grid],
          ["Direction", a.direction, b.direction],
          ["Stake", a.stake, b.stake],
          ["Forecast method", a.forecast, b.forecast],
          ...differences(
            "Starting seed",
            count(a.spec.seed),
            count(b.spec.seed),
          ),
          ...differences(
            "Candidate budget",
            count(a.spec.budget),
            count(b.spec.budget),
          ),
          ...differences(
            "Requested pool",
            count(a.spec.poolSize),
            count(b.spec.poolSize),
          ),
          ...differences("Target RTP", `${a.targetRtp}%`, `${b.targetRtp}%`),
          ...differences(
            "Target hit rate",
            `${a.targetHit}%`,
            `${b.targetHit}%`,
          ),
          ...differences(
            "Volatility profile",
            a.spec.volatility,
            b.spec.volatility,
          ),
          ...differences(
            "Quota method",
            a.spec.quotas.mode,
            b.spec.quotas.mode,
          ),
        ]}
      />
      {paths.length > 0 && (
        <TablePanel
          title="Changed paylines"
          columns={["Payline", "Active rows", "Baseline rows"]}
          collapsible
          description="Rows are numbered from the top of the grid and shown from left to right."
          rows={paths}
        />
      )}
      <SymbolDifferences
        active={activeModel?.symbols ?? []}
        baseline={baselineModel?.symbols ?? []}
      />
    </>
  );
}

function SymbolDifferences({
  active,
  baseline,
}: {
  active: readonly WeightedSymbol[];
  baseline: readonly WeightedSymbol[];
}) {
  const ids = new Set([...active, ...baseline].map(({ id }) => id));
  const sum = (symbols: readonly WeightedSymbol[]) =>
    symbols.reduce((total, entry) => total + entry.weight, 0);
  const currentTotal = sum(active);
  const previousTotal = sum(baseline);
  const weight = (symbol: WeightedSymbol | undefined, total: number) => {
    if (!symbol) return "—";
    return `${symbol.name} · ${count(symbol.weight)} · ${shareLabel((100 * symbol.weight) / total)}`;
  };
  const weights = [...ids].flatMap((id) => {
    const a = active.find((symbol) => symbol.id === id);
    const b = baseline.find((symbol) => symbol.id === id);
    if (a && b && a.weight === b.weight && currentTotal === previousTotal)
      return [];
    return [[id, weight(a, currentTotal), weight(b, previousTotal)]];
  });
  const awards = [...ids].flatMap((id) => {
    const a = active.find((symbol) => symbol.id === id);
    const b = baseline.find((symbol) => symbol.id === id);
    const counts = new Set(
      [...(a?.tiers ?? []), ...(b?.tiers ?? [])].map((tier) => tier.count),
    );
    return [...counts]
      .sort((a, b) => a - b)
      .flatMap((matches) => {
        const av = a?.tiers.find((tier) => tier.count === matches)?.award;
        const bv = b?.tiers.find((tier) => tier.count === matches)?.award;
        const format = (value: number | undefined) =>
          value === undefined ? "—" : `${decimal.format(value / 100)}×`;
        return av === bv
          ? []
          : [
              [
                `${a?.name ?? b?.name ?? id} (${id}) · ${matches} matches`,
                format(av),
                format(bv),
              ],
            ];
      });
  });
  return (
    <>
      {weights.length > 0 && (
        <TablePanel
          title="Changed symbol weights"
          columns={["Symbol ID", "Active", "Baseline"]}
          rows={weights}
          collapsible
        />
      )}
      {awards.length > 0 && (
        <TablePanel
          title="Changed awards"
          columns={["Symbol and match count", "Active", "Baseline"]}
          rows={awards}
          collapsible
        />
      )}
    </>
  );
}
