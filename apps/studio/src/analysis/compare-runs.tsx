import { useEffect, useState } from "react";
import { generationMessage } from "../generation/client";
import {
  useGenerationSelection,
  type SavedGenerationRun,
} from "../generation/selection";
import type { AllocationFraction } from "../targets/allocation-fraction";
import { decimalText, multiplier, percent } from "../targets/live-mix-display";
import { compatibility, comparisonIdentity } from "./comparison";
import { readAnalysisRun } from "./read-run";
import { approximate, ranges } from "./report";

const rangeTitles = [
  "No win",
  "Partial return",
  "1× to <5×",
  "5× to <20×",
  "20× to <100×",
  "100× and up",
] as const;

type SignedDelta = {
  readonly text: string;
  readonly sign: "pos" | "neg" | "zero";
};

function signedDifference(
  a: AllocationFraction,
  b: AllocationFraction,
): SignedDelta {
  const numerator = b.numerator * a.denominator - a.numerator * b.denominator;
  const unsigned = numerator < 0n ? -numerator : numerator;
  const change = decimalText(
    {
      numerator: unsigned,
      denominator: a.denominator * b.denominator,
    },
    100n,
    6,
  );
  const sign = numerator > 0n ? "pos" : numerator < 0n ? "neg" : "zero";
  return {
    text: `${numerator < 0n ? "−" : "+"}${change} pp`,
    sign,
  };
}

type Verified = Awaited<ReturnType<typeof readComparison>>;

export type CompareRunsInspectorState = {
  readonly baseline: Verified;
  readonly compared: Verified;
};

async function readComparison(
  owner: string,
  run: SavedGenerationRun,
  signal: AbortSignal,
) {
  const { analysis, input } = await readAnalysisRun(run, owner, signal, true);
  return { run, analysis, identity: comparisonIdentity(input.data) };
}

function RunDetails({
  label,
  evidence,
}: {
  label: string;
  evidence: Verified;
}) {
  const { run, identity, analysis } = evidence;
  return (
    <section>
      <h3>{label}</h3>
      <dl>
        <dt>Run ID</dt>
        <dd>
          <code>{run.id}</code>
        </dd>
        <dt>Math snapshot</dt>
        <dd>
          <code>{identity.math}</code>
        </dd>
        <dt>Allocation plan</dt>
        <dd>
          <code>{identity.plan}</code>
        </dd>
        <dt>Named revision</dt>
        <dd>{identity.revision ?? "Draft snapshot"}</dd>
        <dt>Execution</dt>
        <dd>
          {identity.execution ? (
            <>
              {identity.execution.base.mode} ·{" "}
              {identity.execution.base.reelModel} · evaluator{" "}
              {identity.execution.base.evaluator} · stream{" "}
              {identity.execution.base.stream}
              {identity.execution.winRules !== null &&
                ` · Win Rules ${identity.execution.winRules}`}
              {identity.execution.freeSpins &&
                ` · Free Spins ${identity.execution.freeSpins.version} · ${identity.execution.freeSpins.math.reelModel} · feature evaluator ${identity.execution.freeSpins.math.evaluator} · feature stream ${identity.execution.freeSpins.math.stream}`}
            </>
          ) : (
            "Unknown"
          )}
        </dd>
        <dt>Maximum return policy</dt>
        <dd>{identity.limitPolicy ?? "Unknown"}</dd>
        <dt>Payout cap</dt>
        <dd>{multiplier(analysis.cap)} the paid-round wager</dd>
        <dt>Search evidence</dt>
        <dd>
          {analysis.searched}/{identity.budget} seeds searched ·{" "}
          {analysis.retained} retained
        </dd>
        <dt>Natural method</dt>
        <dd>
          {analysis.natural.method === "enumerated"
            ? `Exact enumeration · ${analysis.natural.combinations.toLocaleString()} possibilities`
            : "Unavailable"}
        </dd>
      </dl>
    </section>
  );
}

export function CompareRunsInspector({
  state,
  onOpenSweep,
}: {
  state: CompareRunsInspectorState | null;
  onOpenSweep: () => void;
}) {
  if (!state) {
    return (
      <div className="analysis-inspector-body">
        <h2>Configuration diff</h2>
        <p>
          Select another saved generation run and compare it against your
          baseline to inspect configuration and RTP changes.
        </p>
        <button
          type="button"
          className="studio-preview-soft studio-preview-full"
          onClick={onOpenSweep}
        >
          Open Parameter Sweep
        </button>
      </div>
    );
  }
  const { baseline, compared } = state;
  const match = compatibility(
    baseline.identity,
    compared.identity,
    baseline.analysis,
    compared.analysis,
  );
  return (
    <div className="analysis-inspector-body">
      <h2>Configuration diff</h2>
      <p>
        Run {baseline.run.id.slice(0, 8)} → Run {compared.run.id.slice(0, 8)}
      </p>
      <div className="analysis-kv-list">
        <div className="analysis-kv-row">
          <span>Math snapshot</span>
          <strong>{match.sameMath ? "Same" : "Changed"}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>Allocation plan</span>
          <strong>{match.samePlan ? "Same" : "Changed"}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>Search inputs</span>
          <strong>{match.sameSearch ? "Same" : "Changed"}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>Payout cap</span>
          <strong>
            {multiplier(baseline.analysis.cap)} →{" "}
            {multiplier(compared.analysis.cap)}
          </strong>
        </div>
        <div className="analysis-kv-row">
          <span>Limit policy</span>
          <strong>
            {baseline.identity.limitPolicy === compared.identity.limitPolicy
              ? (baseline.identity.limitPolicy ?? "Unknown")
              : "Changed"}
          </strong>
        </div>
      </div>
      <p className="analysis-hint">
        Several settings can differ between saved runs. Use Parameter Sweep to
        isolate one award change at a time.
      </p>
      <button
        type="button"
        className="studio-preview-soft studio-preview-full"
        onClick={onOpenSweep}
      >
        Sweep an award
      </button>
    </div>
  );
}

function Comparison({
  baseline,
  compared,
}: {
  baseline: Verified;
  compared: Verified;
}) {
  const { analysis: a } = baseline;
  const { analysis: b } = compared;
  const match = compatibility(baseline.identity, compared.identity, a, b);
  const exactA = a.natural.method === "enumerated" ? a.natural.summary : null;
  const exactB = b.natural.method === "enumerated" ? b.natural.summary : null;
  const compatible = match.issues.length === 0;
  const metrics = [
    {
      name: "Natural RTP",
      left: exactA?.rtp,
      right: exactB?.rtp,
      delta: match.exactNatural,
    },
    {
      name: "Natural hit rate",
      left: exactA?.hit,
      right: exactB?.hit,
      delta: match.exactNatural,
    },
    {
      name: "Planned RTP",
      left: a.planned.rtp,
      right: b.planned.rtp,
      delta: true,
    },
    {
      name: "Final assigned RTP",
      left: a.final.rtp,
      right: b.final.rtp,
      delta: match.completeFinal,
    },
    {
      name: "Final represented probability",
      left: a.final.coverage,
      right: b.final.coverage,
      delta: match.samePlan && match.sameSearch,
    },
  ];

  const rangeBars = ranges
    .map(({ label }, index) => {
      const leftFrac = a.final.ranges[index]?.rtp ?? {
        numerator: 0n,
        denominator: 1n,
      };
      const rightFrac = b.final.ranges[index]?.rtp ?? {
        numerator: 0n,
        denominator: 1n,
      };
      const leftVal = approximate(leftFrac) * 100;
      const rightVal = approximate(rightFrac) * 100;
      return {
        label: rangeTitles[index] ?? label,
        leftFrac,
        rightFrac,
        leftVal,
        rightVal,
        diff: signedDifference(leftFrac, rightFrac),
      };
    })
    .filter(({ leftVal, rightVal }) => leftVal > 0 || rightVal > 0);
  const maxRangeBar = Math.max(
    0.0001,
    ...rangeBars.flatMap(({ leftVal, rightVal }) => [leftVal, rightVal]),
  );

  return (
    <>
      {compatible ? (
        <p role="status" className="analysis-call">
          Payout units, execution versions and limit policy align.
        </p>
      ) : (
        <div role="status" className="analysis-provisional-status">
          <p>Incompatible comparison. Differences are withheld.</p>
          <ul>
            {match.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="analysis-hint">
        {match.sameMath
          ? "Same mathematical snapshot."
          : "Different mathematical snapshots."}{" "}
        {match.samePlan
          ? "Same allocation plan."
          : "Different allocation plans."}{" "}
        {match.sameSearch
          ? "Same seed prefix and budget."
          : "Different search inputs."}
      </p>
      <table className="experiment-table">
        <thead>
          <tr>
            <th scope="col">Metric</th>
            <th scope="col">Baseline</th>
            <th scope="col">Other run</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map(({ name, left, right, delta }) => {
            const signed =
              compatible && delta && left && right
                ? signedDifference(left, right)
                : null;
            return (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{percent(left ?? null)}</td>
                <td>{percent(right ?? null)}</td>
                <td>
                  {signed ? (
                    <span className={`experiment-delta-${signed.sign}`}>
                      {signed.text}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="analysis-hint">
        Natural results use complete-round enumeration when available. Planned
        and final percentages use exact allocation weights. Seed search is
        targeted, so sampling confidence intervals do not apply. Missing pool
        mass and different plans limit final RTP comparison.
      </p>
      <details>
        <summary>Run provenance</summary>
        <div className="experiment-columns">
          <RunDetails label="Baseline" evidence={baseline} />
          <RunDetails label="Other run" evidence={compared} />
        </div>
      </details>

      {rangeBars.length > 0 && (
        <div className="studio-preview-line experiment-where-changed">
          <h3>Where return changed</h3>
          <div className="analysis-deep-keys" aria-hidden="true">
            <span>
              <i style={{ background: "#ab97f8" }} />
              Baseline ({baseline.run.id.slice(0, 8)})
            </span>
            <span>
              <i style={{ background: "#68e5ca" }} />
              Other run ({compared.run.id.slice(0, 8)})
            </span>
          </div>
          {rangeBars.map(
            ({ label, leftFrac, rightFrac, leftVal, rightVal, diff }) => (
              <div key={label} className="experiment-barline">
                <div className="analysis-kv-row">
                  <span>{label}</span>
                  <strong>
                    {percent(leftFrac)} → {percent(rightFrac)}
                    {compatible && (
                      <span
                        className={`experiment-bar-delta experiment-delta-${diff.sign}`}
                      >
                        {" "}
                        ({diff.text})
                      </span>
                    )}
                  </strong>
                </div>
                <div className="analysis-mini" aria-hidden="true">
                  <i
                    style={{
                      width: `${Math.max(0, Math.min(100, (leftVal / maxRangeBar) * 100))}%`,
                      background: "#ab97f8",
                    }}
                  />
                </div>
                <div className="analysis-mini" aria-hidden="true">
                  <i
                    style={{
                      width: `${Math.max(0, Math.min(100, (rightVal / maxRangeBar) * 100))}%`,
                      background: "#68e5ca",
                    }}
                  />
                </div>
              </div>
            ),
          )}
        </div>
      )}
    </>
  );
}

function ComparisonRequest({
  owner,
  baseline,
  other,
  onLoaded,
}: {
  owner: string;
  baseline: SavedGenerationRun;
  other: SavedGenerationRun;
  onLoaded?: (state: CompareRunsInspectorState | null) => void;
}) {
  const [state, setState] = useState<
    { runs: readonly [Verified, Verified] } | { issue: string } | null
  >(null);
  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    onLoaded?.(null);
    void Promise.all([
      readComparison(owner, baseline, signal),
      readComparison(owner, other, signal),
    ]).then(
      (runs) => {
        if (!signal.aborted) {
          setState({ runs });
          onLoaded?.({ baseline: runs[0], compared: runs[1] });
        }
      },
      (error: unknown) => {
        if (!signal.aborted) {
          setState({ issue: generationMessage(error) });
          onLoaded?.(null);
        }
      },
    );
    return () => request.abort();
  }, [owner, baseline, other, onLoaded]);
  if (!state) return <p role="status">Verifying both runs…</p>;
  if ("issue" in state) return <p role="alert">{state.issue}</p>;
  return <Comparison baseline={state.runs[0]} compared={state.runs[1]} />;
}

export function CompareRuns({
  baseline,
  onInspectorStateChange,
}: {
  baseline: SavedGenerationRun | null;
  onInspectorStateChange?: (state: CompareRunsInspectorState | null) => void;
}) {
  const selection = useGenerationSelection();
  const [otherId, setOtherId] = useState("");
  const [request, setRequest] = useState<{
    run: SavedGenerationRun;
    attempt: number;
  }>();
  const choices =
    selection?.saved.filter(({ id }) => id !== baseline?.id) ?? [];
  const other = choices.find(({ id }) => id === otherId);

  useEffect(() => {
    if (!request) onInspectorStateChange?.(null);
  }, [request, onInspectorStateChange]);

  return (
    <section className="experiment-stack" aria-label="Compare Runs">
      <div className="analysis-header">
        <h2 className="analysis-header-title">Compare Runs</h2>
        {baseline && (
          <span className="analysis-run-tag">
            Baseline · Run {baseline.id.slice(0, 8)}
          </span>
        )}
      </div>
      <div className="studio-preview-card experiment-card">
        <h3>Compare saved runs</h3>
        {!baseline || !selection ? (
          <p>Choose a saved baseline in Generate.</p>
        ) : (
          <>
            <p>
              Baseline <code>{baseline.id}</code>
            </p>
            <form
              className="experiment-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (other)
                  setRequest((current) => ({
                    run: other,
                    attempt: (current?.attempt ?? 0) + 1,
                  }));
              }}
            >
              <label>
                Other run
                <select
                  value={otherId}
                  onChange={(event) => {
                    setOtherId(event.target.value);
                    setRequest(undefined);
                  }}
                >
                  <option value="">Choose a saved result</option>
                  {choices.map(({ id }) => (
                    <option key={id} value={id}>
                      {id.slice(0, 12)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                className="studio-preview-soft"
                disabled={!other}
              >
                Compare selected runs
              </button>
            </form>
            {!choices.length && (
              <p>Save another generation result to compare it here.</p>
            )}
            {request && (
              <ComparisonRequest
                key={`${baseline.id}/${baseline.inputDigest}/${baseline.resultDigest}/${request.attempt}`}
                owner={selection.owner}
                baseline={baseline}
                other={request.run}
                {...(onInspectorStateChange
                  ? { onLoaded: onInspectorStateChange }
                  : {})}
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}
