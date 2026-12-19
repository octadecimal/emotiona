import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { requireGenerationOwner } from "../runs/client";
import { useGenerationSelection } from "../runs/selection";
import type { SavedGenerationRun } from "../runs/selection";
import { multiplier } from "../model/live-mix-display";
import type { LinesAllocationLedger } from "../model/lines-allocation";
import type { AllocationFraction } from "../round-contract/allocation-fraction";
import { RoundBreakdown } from "./round-breakdown";
import {
  isFreeSpinsAuthoring,
  loadRoundEvidence,
  maxRoundEvidenceSteps,
  targetSeeds,
} from "./round-evidence";
import { exampleAuthoring } from "./round-partition-example";
import {
  equalRoundWeights,
  matchesRound,
  mixConstraints,
  partitionRounds,
  payoutScopeLabel,
  reconcileRoundTargets,
} from "../model/round-partitions";
import { maxAssistedSeeds, retainedRoundSeeds } from "./round-run-evidence";
import type { TargetRound } from "../model/round-partitions";
import { rareVisitExample, RoundTargetControls } from "./round-target-controls";
import { maxRoundTargets } from "../model/round-target-intent";
import type { TargetRequest } from "../model/round-target-intent";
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
    | "missing"
    | "payout-conflict"
    | "above-cap"
    | "infeasible"
    | "limit"
    | "unallocated";
  weights: readonly AllocationFraction[];
  basis: "evidence" | "reconciled" | "previous";
  missing?: readonly string[];
}

function evaluate(
  rounds: readonly TargetRound[],
  requests: readonly TargetRequest[],
  ledger: LinesAllocationLedger | undefined,
  previous?: Trial,
  checked = false,
): Trial {
  if (rounds.length === 0 && !checked)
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
  const payoutConstraints = ledger ? mixConstraints(ledger) : [];
  if (ledger && rounds.some(({ base, bonus }) => base + bonus > ledger.cap))
    return { requests, status: "above-cap", weights, basis };
  const missing = payoutConstraints.flatMap(({ scope, metric, value }) => {
    if (
      metric !== "chance" ||
      !value.numerator ||
      rounds.some((round) => matchesRound(round, scope))
    )
      return [];
    const label = payoutScopeLabel(scope);
    return label ? [label] : [];
  });
  if (missing.length)
    return { requests, status: "missing", weights, basis, missing };
  const wagerCost = ledger?.wager;
  const result = reconcileRoundTargets(
    rounds,
    [
      ...payoutConstraints,
      ...requests.flatMap(({ constraints }) => constraints),
    ],
    wagerCost,
  );
  const payoutStatus =
    result.kind === "infeasible" && ledger
      ? requests.length
        ? reconcileRoundTargets(rounds, payoutConstraints, wagerCost).kind
        : "infeasible"
      : "feasible";
  return result.kind === "feasible"
    ? {
        requests,
        status: "feasible",
        weights: result.weights,
        basis: "reconciled",
      }
    : {
        requests,
        weights,
        basis,
        status:
          payoutStatus === "infeasible"
            ? "payout-conflict"
            : payoutStatus === "limit"
              ? "limit"
              : result.kind,
      };
}

const statusText = {
  pending: "Replay seeds to check the current targets.",
  evidence: "Each complete seed has equal weight in this evidence view.",
  feasible:
    "These probabilities and contributions reconcile exactly on these seeds. Showing one possible allocation.",
  missing: "Missing payout coverage in the replayed seeds.",
  "payout-conflict":
    "These payouts cannot satisfy the planned mix on the available seeds, even before feature and pattern targets.",
  "above-cap":
    "The replayed evidence includes payouts above the planned cap. Reconcile the payout ranges before assigning weights.",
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
        <button
          type="button"
          className="studio-preview-soft"
          onClick={() => apply([rareVisitExample])}
        >
          Try 1 in 150
        </button>
        <button
          type="button"
          className="studio-preview-outline"
          disabled={history.index === 0}
          onClick={() => move(-1)}
        >
          Undo round targets
        </button>
        <button
          type="button"
          className="studio-preview-outline"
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
  checked = false,
}: {
  rounds: readonly TargetRound[];
  applied: AppliedTargets;
  active: boolean;
  checked?: boolean;
}) {
  const { ledger, requests, change } = applied;
  const trial = useMemo(
    () => evaluate(rounds, requests, ledger, undefined, checked),
    [rounds, requests, ledger, checked],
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
  const { payouts } = partitionRounds(rounds, trial.weights, ledger?.wager);
  const aboveCap = ledger
    ? rounds.filter(({ base, bonus }) => base + bonus > ledger.cap).length
    : 0;
  return (
    <>
      <div className="studio-round-status" role="status">
        {aboveCap > 0 && (
          <p>
            {aboveCap} {aboveCap === 1 ? "round exceeds" : "rounds exceed"} the
            planned payout range.
          </p>
        )}
        <p>
          {active
            ? statusText[trial.status]
            : "Enable Free Spins to replay the current targets."}
        </p>
        {trial.missing && (
          <ul>
            {trial.missing.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        )}
        {trial.basis === "previous" && (
          <p>Showing the last feasible weights.</p>
        )}
        {trial.basis === "evidence" &&
          rounds.length > 0 &&
          trial.status !== "evidence" && (
            <p>Showing equal-weight seed evidence.</p>
          )}
      </div>
      {rounds.length > 0 && aboveCap === 0 && (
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
                className="studio-preview-outline"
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
  selected,
}: {
  authoring: string;
  applied?: AppliedTargets;
  selected?: { owner: string; run: SavedGenerationRun };
}) {
  const [evidence, setEvidence] = useState<{
    revision: number;
    value: Evidence;
    source?: {
      id: string;
      count: number;
      eligibleCount: number;
      omittedScopes: readonly string[];
    };
  }>();
  const maxStepLimit = useMemo(
    () => maxRoundEvidenceSteps(authoring),
    [authoring],
  );
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  function clearEvidence() {
    request.current?.abort();
    setEvidence(undefined);
    setPending(false);
    setError("");
  }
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
    setEvidence(undefined);
    try {
      const stepLimit = Number(fields.get("step-limit"));
      if (
        !Number.isInteger(stepLimit) ||
        stepLimit < 1 ||
        stepLimit > maxStepLimit
      )
        throw new Error(`Enter a step limit from 1 to ${maxStepLimit}.`);
      const assisted =
        event.nativeEvent instanceof SubmitEvent &&
        event.nativeEvent.submitter instanceof HTMLButtonElement &&
        event.nativeEvent.submitter.value === "retained";
      const run =
        assisted && selected && applied
          ? await retainedRoundSeeds(
              selected.run,
              selected.owner,
              applied.ledger,
              authoring,
              controller.signal,
            )
          : undefined;
      if (run && !run.seeds.length)
        throw new Error(
          "The selected run has no retained seeds for positive payout targets in this mix.",
        );
      const seedInput = fields.get("seeds");
      const seeds = run
        ? run.seeds.map(({ seed }) => seed)
        : targetSeeds(typeof seedInput === "string" ? seedInput : "");
      const value = await loadRoundEvidence(
        authoring,
        seeds,
        applied?.ledger.cap ?? null,
        stepLimit,
        controller.signal,
        run && {
          snapshotId: run.snapshotId,
          payouts: new Map(run.seeds.map(({ seed, payout }) => [seed, payout])),
        },
      );
      if (run && selected)
        await requireGenerationOwner(selected.owner, controller.signal);
      if (!controller.signal.aborted)
        setEvidence((previous) => ({
          revision: (previous?.revision ?? 0) + 1,
          value,
          ...(run && selected
            ? {
                source: {
                  id: selected.run.id,
                  count: seeds.length,
                  eligibleCount: run.eligibleCount,
                  omittedScopes: run.omittedScopes,
                },
              }
            : {}),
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
        onChange={clearEvidence}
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
            max={maxStepLimit}
            defaultValue={maxStepLimit}
            required
          />
        </label>
        <p>
          Enter up to 32 decimal or full hexadecimal seeds, separated by spaces
          or commas.
        </p>
        <div className="studio-preview-actions">
          <button className="studio-preview-soft" disabled={pending}>
            Replay seeds
          </button>
          {selected && (
            <button
              className="studio-preview-outline"
              disabled={pending}
              formNoValidate
              value="retained"
            >
              Replay selected run seeds
            </button>
          )}
        </div>
        {applied && (
          <p>
            {selected
              ? `Selected run ${selected.run.id.slice(0, 8)}. Replay up to ${maxAssistedSeeds} retained seeds across its payout buckets.`
              : "Open a saved result in Generate to use its retained seeds."}
          </p>
        )}
      </form>
      {pending && (
        <p className="studio-round-status" role="status">
          Replaying complete rounds…
        </p>
      )}
      {error && (
        <p className="studio-round-error" role="alert">
          {error}
        </p>
      )}
      {value && (
        <div className="studio-round-status" role="status">
          <p>
            {value.rounds.length} complete{" "}
            {value.rounds.length === 1 ? "round" : "rounds"}.{" "}
            {value.interrupted.length} interrupted and excluded.
          </p>
          <p>
            Showing replays at a {value.stepLimit.toLocaleString("en-US")}-step
            limit.
          </p>
          {value.oversized.length > 0 && (
            <p>
              {value.oversized.length} oversized replays exceeded the response
              limit and were excluded.
            </p>
          )}
          {value.excluded.length > 0 && (
            <p>
              {value.excluded.length}{" "}
              {value.excluded.length === 1
                ? "round excluded"
                : "rounds excluded"}{" "}
              by the maximum return policy. Largest excluded raw award{" "}
              {multiplier(
                value.excluded.reduce(
                  (largest, { rawAward }) =>
                    rawAward > largest ? rawAward : largest,
                  0n,
                ),
              )}
              .
            </p>
          )}
          {evidence?.source && (
            <p>
              Replayed {evidence.source.count} of{" "}
              {evidence.source.eligibleCount} relevant retained seeds from run{" "}
              {evidence.source.id.slice(0, 8)}.
            </p>
          )}
          {evidence?.source && evidence.source.omittedScopes.length > 0 && (
            <>
              <p>
                The {maxAssistedSeeds}-seed limit left these payout targets out
                of the replay. The retained pool has matching seeds.
              </p>
              <ul>
                {evidence.source.omittedScopes.map((scope) => (
                  <li key={scope}>{scope}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {applied ? (
        <ActiveTargets
          key={evidence?.revision}
          rounds={value?.rounds ?? noRounds}
          applied={applied}
          active
          checked={Boolean(value)}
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
  const selection = useGenerationSelection();
  const selected = selection?.current
    ? { owner: selection.owner, run: selection.current }
    : undefined;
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
              key={
                revisionKey +
                (selected
                  ? [
                      selected.owner,
                      selected.run.id,
                      selected.run.inputDigest,
                      selected.run.resultDigest,
                    ].join("/")
                  : "")
              }
              authoring={authoring}
              applied={applied}
              {...(selected ? { selected } : {})}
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
