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

function difference(a: AllocationFraction, b: AllocationFraction) {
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
  return `${numerator < 0n ? "−" : "+"}${change} pp`;
}

type Verified = Awaited<ReturnType<typeof readComparison>>;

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
  return (
    <>
      {compatible ? (
        <p role="status">
          Payout units, execution versions and limit policy align.
        </p>
      ) : (
        <div role="status">
          <p>Incompatible comparison. Differences are withheld.</p>
          <ul>
            {match.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      )}
      <p>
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
      <table>
        <thead>
          <tr>
            <th scope="col">Metric</th>
            <th scope="col">Baseline</th>
            <th scope="col">Other run</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map(({ name, left, right, delta }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{percent(left ?? null)}</td>
              <td>{percent(right ?? null)}</td>
              <td>
                {compatible && delta && left && right
                  ? difference(left, right)
                  : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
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
    </>
  );
}

function ComparisonRequest({
  owner,
  baseline,
  other,
}: {
  owner: string;
  baseline: SavedGenerationRun;
  other: SavedGenerationRun;
}) {
  const [state, setState] = useState<
    { runs: readonly [Verified, Verified] } | { issue: string } | null
  >(null);
  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    void Promise.all([
      readComparison(owner, baseline, signal),
      readComparison(owner, other, signal),
    ]).then(
      (runs) => {
        if (!signal.aborted) setState({ runs });
      },
      (error: unknown) => {
        if (!signal.aborted) setState({ issue: generationMessage(error) });
      },
    );
    return () => request.abort();
  }, [owner, baseline, other]);
  if (!state) return <p role="status">Verifying both runs…</p>;
  if ("issue" in state) return <p role="alert">{state.issue}</p>;
  return <Comparison baseline={state.runs[0]} compared={state.runs[1]} />;
}

export function CompareRuns({
  baseline,
}: {
  baseline: SavedGenerationRun | null;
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
  return (
    <section
      className="studio-preview-card experiment-card"
      aria-label="Compare Runs"
    >
      <h2>Compare Runs</h2>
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
            <button type="submit" disabled={!other}>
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
            />
          )}
        </>
      )}
    </section>
  );
}
