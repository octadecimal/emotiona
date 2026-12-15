import { useId } from "react";
import type { ReactNode, Ref } from "react";
import { count, percent, times } from "../overview/format";
import { bundleKind } from "../targets/service";
import type { Run, RunSpec } from "../targets/service";
import { bucketLabels } from "../targets/targets-sheet";
import "./checks.css";

type Recovery = (field: "budget" | "poolSize") => void;

export function CheckResults({
  run,
  spec,
  headingRef,
  onRecover,
  actions,
}: {
  run: Run;
  spec: RunSpec;
  headingRef?: Ref<HTMLHeadingElement>;
  onRecover?: Recovery;
  actions?: ReactNode;
}) {
  const heading = useId();
  const { checks, retained, plan } = run;
  const passed = bundleKind(checks) === "pool";
  const matched = retained.counts.filter(
    (value, index) => value === plan.quotas[index],
  ).length;
  const missing = spec.poolSize - retained.count;
  const belowPool = spec.budget < spec.poolSize;
  const rows = [
    [
      "RTP",
      percent(retained.rtpPercent),
      percent(spec.rtpPercent),
      "±0.10 pp",
      checks.rtp,
    ],
    [
      "Hit rate",
      percent(retained.hitPercent),
      percent(spec.hitPercent),
      "±0.10 pp",
      checks.hitRate,
    ],
    [
      "Volatility",
      times(retained.sigma),
      times(plan.targetSigma),
      "±0.05×",
      checks.volatility,
    ],
    [
      "Retained count",
      count(retained.count),
      count(spec.poolSize),
      "Exact",
      checks.poolSize,
    ],
    [
      "Bucket quotas",
      `${matched} of 9 matched`,
      "9 of 9 matched",
      "Exact per bucket",
      checks.quotas,
    ],
  ] as const;

  return (
    <section className="checks-card" aria-labelledby={heading}>
      <div className="checks-header">
        <div>
          <h2 id={heading} ref={headingRef} tabIndex={-1}>
            {passed ? "Targets met" : "Pool checks failed"}
          </h2>
          <p>
            {passed
              ? "This pool passed all five checks."
              : "Diagnostic JSON preserves this run for inspection and replay."}
          </p>
        </div>
        {actions && <div className="checks-actions">{actions}</div>}
      </div>
      {missing > 0 && (
        <div className="checks-shortage">
          <strong>
            {count(missing)} {missing === 1 ? "seed" : "seeds"} missing
          </strong>
          <p>
            {belowPool
              ? `Each draw can retain at most one seed. A budget of ${count(spec.budget)} cannot fill a pool of ${count(spec.poolSize)}. Raise the budget or reduce the pool.`
              : "Some payouts ran short of their quotas. The bucket counts below show each deficit."}
          </p>
          {onRecover && (
            <div className="checks-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => onRecover("budget")}
              >
                Edit budget
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => onRecover("poolSize")}
              >
                Edit pool size
              </button>
            </div>
          )}
        </div>
      )}
      <div role="group" aria-label="Check results">
        <ul className="checks-list">
          {rows.map(([label, observed, target, tolerance, pass]) => (
            <li key={label} className="check-row">
              <strong>
                {label}
                {label === "Volatility" && <span aria-hidden="true"> (σ)</span>}
              </strong>
              <dl>
                <div>
                  <dt>Observed</dt>
                  <dd>{observed}</dd>
                </div>
                <div>
                  <dt>Target</dt>
                  <dd>{target}</dd>
                </div>
                <div>
                  <dt>Tolerance</dt>
                  <dd>{tolerance}</dd>
                </div>
              </dl>
              <span className={pass ? "check-pass" : "check-fail"}>
                {pass ? "Pass" : "Fail"}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <details className="checks-quota-details" open={missing > 0}>
        <summary>Exact bucket counts</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Bucket</th>
              <th scope="col">Retained</th>
              <th scope="col">Quota</th>
              <th scope="col">Missing</th>
            </tr>
          </thead>
          <tbody>
            {plan.quotas.map((quota, index) => {
              const actual = retained.counts[index]!;
              return (
                <tr key={index}>
                  <th scope="row">{bucketLabels[index]}</th>
                  <td>{count(actual)}</td>
                  <td>{count(quota)}</td>
                  <td>{count(quota - actual)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </details>
    </section>
  );
}
