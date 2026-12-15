import { useId } from "react";
import { Landscape } from "../landscape";
import { Contribution } from "./contribution";
import { Convergence } from "./convergence";
import { Distribution } from "./distribution";
import { count, percent, share, shareLabel, times } from "./format";
import type { OverviewProps, OverviewRun } from "./types";
import "./overview.css";

function Status({ passed }: { passed: boolean }) {
  return (
    <span className="overview-status" data-passed={passed}>
      {passed ? "✓ Targets met" : "◇ Targets unmet"}
    </span>
  );
}

const metricIcons = {
  rtp: "M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0m4 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0m5 0h.01",
  hit: "M12 12m-7 0a7 7 0 1 0 14 0a7 7 0 1 0-14 0m7-9v4m0 10v4m-9-9h4m10 0h4",
  volatility: "M2 12h5l3-8 4 16 3-8h5",
  retained: "m12 3 10 5-10 5L2 8Zm10 9-10 5-10-5m20 4-10 5-10-5",
};

function Metrics({ run }: { run: OverviewRun }) {
  const { candidates, retained, targets } = run;
  const metrics = [
    {
      icon: "rtp",
      title: "Retained RTP",
      value: percent(retained.rtpPercent),
      first: `Candidate ${percent(candidates.rtpPercent)}`,
      second: `Target ${percent(targets.rtpPercent)}`,
    },
    {
      icon: "hit",
      title: "Hit rate",
      value: percent(retained.hitPercent),
      first: `Candidate ${percent(candidates.hitPercent)}`,
      second: `Target ${percent(targets.hitPercent)}`,
    },
    {
      icon: "volatility",
      title: "Volatility (σ)",
      value: times(retained.volatility),
      first: `Candidate ${times(candidates.volatility)}`,
      second: `Target ${targets.volatilityProfile}`,
    },
    {
      icon: "retained",
      title: "Retained seeds",
      value: count(retained.count),
      first: `Kept share ${shareLabel(share(retained.count, candidates.count))}`,
      second: `${count(candidates.count)} candidates`,
    },
  ] as const;
  return (
    <div className="overview-metrics">
      {metrics.map((metric) => (
        <section className="overview-panel overview-metric" key={metric.icon}>
          <h2>
            <svg
              viewBox="0 0 24 24"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
              strokeLinecap="round"
              aria-hidden="true"
              className={`overview-icon-${metric.icon}`}
            >
              <path d={metricIcons[metric.icon]} />
            </svg>
            {metric.title}
          </h2>
          <p className="overview-metric-value">{metric.value}</p>
          <p>{metric.first}</p>
          <p className="overview-caption">{metric.second}</p>
        </section>
      ))}
    </div>
  );
}

function Shortfall({
  run,
  onRequestEdit,
  onStartExperiment,
}: {
  run: OverviewRun;
  onRequestEdit: OverviewProps["onRequestEdit"];
  onStartExperiment: OverviewProps["onStartExperiment"];
}) {
  const heading = useId();
  const missing = Math.max(0, run.poolSize - run.retained.count);
  const deficits = run.buckets.filter(
    (bucket) => bucket.retainedCount < bucket.quota,
  );
  if (missing === 0 && deficits.length === 0) return null;
  const belowPoolSize = run.budget < run.poolSize;
  const startExperiment = belowPoolSize ? undefined : onStartExperiment;
  const bucketLabel = `${count(deficits.length)} ${deficits.length === 1 ? "bucket" : "buckets"}`;

  return (
    <section
      className="overview-panel overview-shortfall"
      aria-labelledby={heading}
    >
      <h2 id={heading}>
        {missing > 0
          ? `${count(missing)} ${missing === 1 ? "seed" : "seeds"} short across ${bucketLabel}`
          : `Quotas missed in ${bucketLabel}`}
      </h2>
      {belowPoolSize ? (
        <p>
          The {count(run.budget)}-draw budget is smaller than the{" "}
          {count(run.poolSize)}-seed pool. Each draw supplies at most one seed.
          Changing the odds cannot fill this pool.
        </p>
      ) : (
        <p>The available draws could not supply every payout quota.</p>
      )}
      {(onRequestEdit || startExperiment) && (
        <div className="overview-recovery">
          {onRequestEdit && (
            <>
              <button
                type="button"
                className="button button-primary"
                onClick={() =>
                  onRequestEdit({ runId: run.id, field: "budget" })
                }
              >
                Increase budget
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() =>
                  onRequestEdit({ runId: run.id, field: "poolSize" })
                }
              >
                Reduce pool size
              </button>
            </>
          )}
          {startExperiment && (
            <button
              type="button"
              className="button button-secondary"
              onClick={(event) => startExperiment(run.id, event.currentTarget)}
              data-tour-action="experiment"
            >
              Start experiment
            </button>
          )}
        </div>
      )}
      <ul
        className="overview-deficits"
        aria-label="Seeds missing by payout range"
      >
        {deficits.map((bucket) => (
          <li key={bucket.id}>
            {bucket.label}:{" "}
            <strong>{count(bucket.quota - bucket.retainedCount)}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Verification({ run, passed }: { run: OverviewRun; passed: boolean }) {
  const heading = useId();
  const { checks, retained, targets } = run;
  const quotas = run.exactReturns ?? run.buckets;
  const bucketsMet = quotas.filter(
    (bucket) => bucket.retainedCount === bucket.quota,
  ).length;
  const rows = [
    {
      label: "Return to player",
      observed: percent(retained.rtpPercent),
      target: `${percent(targets.rtpPercent)} ±0.10 pp`,
      passed: checks.rtp,
    },
    {
      label: "Hit rate",
      observed: percent(retained.hitPercent),
      target: `${percent(targets.hitPercent)} ±0.10 pp`,
      passed: checks.hitRate,
    },
    {
      label: "Volatility (σ)",
      observed: times(retained.volatility),
      target: `${times(targets.volatility)} ±0.05×`,
      passed: checks.volatility,
    },
    {
      label: "Retained count",
      observed: count(retained.count),
      target: `${count(run.poolSize)} exact`,
      passed: checks.poolSize,
    },
    {
      label: "Bucket quotas",
      observed: `${count(bucketsMet)} of ${count(quotas.length)}`,
      target: "All quotas exact",
      passed: checks.quotas,
    },
  ];
  return (
    <section
      className="overview-panel overview-verification"
      aria-labelledby={heading}
    >
      <div className="overview-panel-title">
        <h2 id={heading}>Verification</h2>
        <Status passed={passed} />
      </div>
      <table className="overview-table overview-checks">
        <thead>
          <tr>
            <th scope="col">Check</th>
            <th scope="col">Observed</th>
            <th scope="col">Verdict</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">
                {row.label}
                <small>{row.target}</small>
              </th>
              <td>{row.observed}</td>
              <td className="overview-verdict" data-passed={row.passed}>
                {row.passed ? "✓ Pass" : "Outside target"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="overview-fill">
        <div>
          <dt>Estimated draws to fill</dt>
          <dd>
            {run.estimatedDraws === null
              ? "Unavailable"
              : count(run.estimatedDraws)}
          </dd>
        </div>
        <div>
          <dt>Actual draw at last fill</dt>
          <dd>
            {run.lastFillAt === null ? "Never filled" : count(run.lastFillAt)}
          </dd>
        </div>
      </dl>
    </section>
  );
}

export function Overview(props: OverviewProps) {
  const {
    run,
    history,
    onSelectBucket,
    onRequestEdit,
    onStartExperiment,
    onTightenBudget,
  } = props;
  const passed = Object.values(run.checks).every(Boolean);

  return (
    <div className={props.embedded ? "overview overview-embedded" : "overview"}>
      {props.embedded ? (
        <div className="overview-summary">
          <h2 ref={props.headingRef} tabIndex={-1}>
            Overview
          </h2>
          <Status passed={passed} />
          {passed && onTightenBudget && (
            <button
              type="button"
              className="button button-primary"
              onClick={onTightenBudget}
            >
              Tighten budget
            </button>
          )}
        </div>
      ) : (
        <section className="landscape-frame overview-hero">
          <Landscape />
          <div className="overview-game">
            <h1>{props.gameName}</h1>
            {props.example && <span className="example-badge">Example</span>}
            <Status passed={passed} />
          </div>
          <ul className="overview-run-meta">
            <li>{run.label}</li>
            <li>Seed {count(run.seed)}</li>
            <li>{run.quotaMode}</li>
          </ul>
        </section>
      )}
      <Metrics run={run} />
      {!props.embedded && (
        <p className="overview-run-id">
          Run ID <strong>{run.id}</strong>
        </p>
      )}
      <Shortfall
        run={run}
        onRequestEdit={onRequestEdit}
        onStartExperiment={onStartExperiment}
      />
      <div className="overview-panels">
        <Distribution
          run={run}
          onBucket={
            onSelectBucket &&
            ((bucket) => onSelectBucket({ runId: run.id, bucketId: bucket.id }))
          }
        />
        <Contribution run={run} />
        <Convergence history={history} />
        <Verification run={run} passed={passed} />
      </div>
    </div>
  );
}
