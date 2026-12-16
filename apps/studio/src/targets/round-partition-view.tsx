import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import type {
  AllocationFraction,
  LinesAllocationLedger,
} from "./lines-allocation";
import { RoundBreakdown } from "./round-breakdown";
import {
  isFreeSpinsAuthoring,
  loadRoundEvidence,
  targetSeeds,
} from "./round-evidence";
import { exampleAuthoring } from "./round-partition-example";
import {
  equalRoundWeights,
  mixConstraints,
  partitionRounds,
  reconcileRoundTargets,
} from "./round-partitions";
import type { TargetRound } from "./round-partitions";
import { rareVisitExample, RoundTargetControls } from "./round-target-controls";
import { maxRoundTargets } from "./round-target-intent";
import type { TargetRequest } from "./round-target-intent";
import "./round-partition-view.css";

type Evidence = Awaited<ReturnType<typeof loadRoundEvidence>>;
const noRounds: readonly TargetRound[] = [];

interface AppliedTargets {
  ledger: LinesAllocationLedger;
  requests: readonly TargetRequest[];
  change: (requests: readonly TargetRequest[]) => void;
}

interface Trial {
  requests: readonly TargetRequest[];
  status:
    | "pending"
    | "evidence"
    | "feasible"
    | "infeasible"
    | "limit"
    | "unallocated";
  weights: readonly AllocationFraction[];
  basis: "evidence" | "reconciled" | "previous";
}

function evaluate(
  rounds: readonly TargetRound[],
  requests: readonly TargetRequest[],
  ledger: LinesAllocationLedger | undefined,
  previous?: Trial,
): Trial {
  if (rounds.length === 0)
    return { requests, status: "pending", weights: [], basis: "evidence" };
  const weights = previous?.weights ?? equalRoundWeights(rounds);
  const basis =
    previous?.basis === "reconciled" || previous?.basis === "previous"
      ? "previous"
      : "evidence";
  if (ledger?.unresolved.numerator)
    return { requests, status: "unallocated", weights, basis };
  if (!ledger && requests.length === 0)
    return {
      requests,
      status: "evidence",
      weights: equalRoundWeights(rounds),
      basis: "evidence",
    };
  const result = reconcileRoundTargets(rounds, [
    ...(ledger ? mixConstraints(ledger) : []),
    ...requests.flatMap(({ constraints }) => constraints),
  ]);
  return result.kind === "feasible"
    ? {
        requests,
        status: "feasible",
        weights: result.weights,
        basis: "reconciled",
      }
    : { requests, status: result.kind, weights, basis };
}

const statusText = {
  pending: "Replay seeds to check the current targets.",
  evidence: "Each complete seed has equal weight in this evidence view.",
  feasible:
    "All requested probabilities and contributions reconcile exactly on these seeds.",
  infeasible:
    "No allocation on these complete seeds satisfies the targets together. Review the targets or replay more seeds.",
  limit:
    "The joint calculation reached its work limit. Try fewer targets or seeds.",
  unallocated:
    "Resolve the unallocated probability in the planned mix before checking its partitions.",
};

function ExampleTrials({ rounds }: { rounds: readonly TargetRound[] }) {
  const [history, setHistory] = useState(() => ({
    trials: [evaluate(rounds, [], undefined)],
    index: 0,
  }));
  const trial = history.trials[history.index];
  if (!trial) throw new Error("Missing target calculation.");
  const apply = (requests: readonly TargetRequest[]) => {
    setHistory(({ trials, index }) => ({
      trials: [
        ...trials.slice(Math.max(0, index - 31), index + 1),
        evaluate(rounds, requests, undefined, trials[index]),
      ],
      index: Math.min(index + 1, 32),
    }));
  };
  const move = (by: number) =>
    setHistory((state) => ({ ...state, index: state.index + by }));
  return (
    <>
      <div className="studio-preview-actions">
        <button type="button" onClick={() => apply([rareVisitExample])}>
          Try 1 in 150
        </button>
        <button
          type="button"
          disabled={history.index === 0}
          onClick={() => move(-1)}
        >
          Undo round targets
        </button>
        <button
          type="button"
          disabled={history.index === history.trials.length - 1}
          onClick={() => move(1)}
        >
          Redo round targets
        </button>
      </div>
      <RoundTargets rounds={rounds} trial={trial} apply={apply} />
    </>
  );
}

function ActiveTargets({
  rounds,
  applied,
  active,
}: {
  rounds: readonly TargetRound[];
  applied: AppliedTargets;
  active: boolean;
}) {
  const { ledger, requests, change } = applied;
  const trial = useMemo(
    () => evaluate(rounds, requests, ledger),
    [rounds, requests, ledger],
  );
  return (
    <RoundTargets
      rounds={rounds}
      trial={trial}
      apply={change}
      ledger={ledger}
      active={active}
    />
  );
}

function RoundTargets({
  rounds,
  trial,
  apply,
  ledger,
  active = true,
}: {
  rounds: readonly TargetRound[];
  trial: Trial;
  apply: (requests: readonly TargetRequest[]) => void;
  ledger?: LinesAllocationLedger;
  active?: boolean;
}) {
  const optionalLedger = ledger ? { ledger } : {};
  const full = trial.requests.length >= maxRoundTargets;
  const { payouts } = partitionRounds(rounds, trial.weights);
  return (
    <>
      <div role="status">
        <p>
          {active
            ? statusText[trial.status]
            : "Enable Free Spins to replay the current targets."}
        </p>
        {trial.basis === "previous" && (
          <p>Showing the last feasible weights.</p>
        )}
        {trial.basis === "evidence" &&
          rounds.length > 0 &&
          trial.status !== "evidence" && (
            <p>Showing equal-weight seed evidence.</p>
          )}
      </div>
      {rounds.length > 0 && (
        <RoundBreakdown
          rounds={rounds}
          weights={trial.weights}
          {...optionalLedger}
        />
      )}
      <details className="studio-round-branch">
        <summary>
          Joint round targets
          {trial.requests.length ? " · " + trial.requests.length : ""}
        </summary>
        {ledger && (
          <p>
            Every calculation includes the current planned payout chances and
            known range contributions.
          </p>
        )}
        <ul className="studio-round-requests">
          {trial.requests.map(({ label }, index) => (
            <li key={index}>
              <span>{label}</span>
              <button
                type="button"
                aria-label={"Remove target " + (index + 1)}
                onClick={() =>
                  apply(
                    trial.requests.filter((_, position) => index !== position),
                  )
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
        {full && (
          <p>
            Remove a target to add another. This check accepts up to 16
            requests.
          </p>
        )}
        {active && (
          <RoundTargetControls
            payouts={payouts}
            {...optionalLedger}
            disabled={full}
            onAdd={(request) => apply([...trial.requests, request])}
          />
        )}
      </details>
    </>
  );
}

function EvidencePanel({
  authoring,
  applied,
}: {
  authoring: string;
  applied?: AppliedTargets;
}) {
  const [evidence, setEvidence] = useState<{
    revision: number;
    value: Evidence;
  }>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      setPending(false);
    },
    [],
  );

  async function replay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setError("");
    setPending(true);
    try {
      const seedInput = fields.get("seeds");
      const seeds = targetSeeds(typeof seedInput === "string" ? seedInput : "");
      const stepLimit = Number(fields.get("step-limit"));
      const value = await loadRoundEvidence(
        authoring,
        seeds,
        applied?.ledger.cap ?? null,
        stepLimit,
        controller.signal,
      );
      if (!controller.signal.aborted)
        setEvidence((previous) => ({
          revision: (previous?.revision ?? 0) + 1,
          value,
        }));
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          error instanceof Error
            ? error.message
            : "Round evidence could not be loaded.",
        );
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const value = evidence?.value;
  return (
    <>
      <form
        className="studio-round-form"
        onSubmit={(event) => void replay(event)}
      >
        <label>
          Seeds
          <input
            name="seeds"
            required
            maxLength={2080}
            defaultValue={applied ? "" : "0, 3, 6"}
          />
        </label>
        <label>
          Step limit
          <input
            name="step-limit"
            type="number"
            min={1}
            max={4096}
            defaultValue={4096}
            required
          />
        </label>
        <p>
          Enter up to 32 decimal or full hexadecimal seeds, separated by spaces
          or commas.
        </p>
        <div className="studio-preview-actions">
          <button disabled={pending}>Replay seeds</button>
        </div>
      </form>
      {pending && <p role="status">Replaying complete rounds…</p>}
      {error && <p role="alert">{error}</p>}
      {value && (
        <p role="status">
          {value.rounds.length} complete{" "}
          {value.rounds.length === 1 ? "round" : "rounds"}.{" "}
          {value.interrupted.length} interrupted and excluded.
        </p>
      )}
      {applied ? (
        <ActiveTargets
          key={evidence?.revision}
          rounds={value?.rounds ?? noRounds}
          applied={applied}
          active
        />
      ) : (
        value &&
        value.rounds.length > 0 && (
          <ExampleTrials key={evidence.revision} rounds={value.rounds} />
        )
      )}
    </>
  );
}

export function RoundPartitionView({
  authoring,
  applied,
  revisionKey,
}: {
  authoring: string;
  applied: AppliedTargets;
  revisionKey: string;
}) {
  const title = useId();
  const active = isFreeSpinsAuthoring(authoring);
  return (
    <section
      className="studio-preview-card studio-round-partitions"
      aria-labelledby={title}
    >
      <h2 id={title}>Complete-round partitions</h2>
      {(active || applied.requests.length > 0) && (
        <details>
          <summary>Current game's round targets</summary>
          <p>
            Applied targets are part of the planned mix. Replay seeds from this
            game to check how their round weights reconcile.
          </p>
          {active ? (
            <EvidencePanel
              key={revisionKey}
              authoring={authoring}
              applied={applied}
            />
          ) : (
            <ActiveTargets rounds={noRounds} applied={applied} active={false} />
          )}
        </details>
      )}
      <details>
        <summary>Free Spins example</summary>
        <p>
          Explore a synthetic game with real seeded replays. These trials are
          separate from the current planned mix.
        </p>
        <EvidencePanel authoring={exampleAuthoring} />
      </details>
    </section>
  );
}
