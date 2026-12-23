import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { requireGenerationOwner } from "../runs/client";
import { formatRunLabel } from "../runs/run-label";
import { useGenerationSelection } from "../runs/selection";
import type { SavedGenerationRun } from "../runs/selection";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import { RoundInspectorPortal, type RoundInspector } from "./round-inspector";
import { decimalText, multiplier } from "../model/live-mix-display";
import type { LinesAllocationLedger } from "../model/lines-allocation";
import {
  quotient,
  type AllocationFraction,
} from "../round-contract/allocation-fraction";
import { RoundBreakdown } from "./round-breakdown";
import {
  isFreeSpinsAuthoring,
  loadRoundEvidence,
  maxRoundEvidenceSteps,
  targetSeeds,
} from "./round-evidence";
import { exampleAuthoring } from "./round-partition-example";
import {
  compositions,
  equalRoundWeights,
  matchesRound,
  mixConstraints,
  partitionRounds,
  payoutScopeLabel,
  reconcileRoundTargets,
} from "../model/round-partitions";
import { maxAssistedSeeds, retainedRoundSeeds } from "./round-run-evidence";
import type {
  RoundTargetConstraint,
  TargetRound,
} from "../model/round-partitions";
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

function ExampleTrials({
  rounds,
  check,
  checked,
}: {
  rounds: readonly TargetRound[];
  check: ReactNode;
  checked: boolean;
}) {
  const initial = () => ({
    rounds,
    checked,
    trials: [evaluate(rounds, [], undefined, undefined, checked)],
    index: 0,
  });
  const [history, setHistory] = useState(initial);
  if (history.rounds !== rounds || history.checked !== checked)
    setHistory(initial());
  const trial = history.trials[history.index];
  if (!trial) throw new Error("Missing target calculation.");
  const apply = (requests: readonly TargetRequest[]) => {
    setHistory(({ trials, index }) => ({
      rounds,
      checked,
      trials: [
        ...trials.slice(Math.max(0, index - 31), index + 1),
        evaluate(rounds, requests, undefined, trials[index], checked),
      ],
      index: Math.min(index + 1, 32),
    }));
  };
  const move = (by: number) =>
    setHistory((state) => ({ ...state, index: state.index + by }));
  return (
    <RoundTargets
      rounds={rounds}
      trial={trial}
      apply={apply}
      check={check}
      active={rounds.length > 0}
      actions={
        rounds.length > 0 && (
          <div className="studio-round-actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => apply([rareVisitExample])}
            >
              Try 1 in 150
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={history.index === 0}
              onClick={() => move(-1)}
            >
              Undo round targets
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={history.index === history.trials.length - 1}
              onClick={() => move(1)}
            >
              Redo round targets
            </button>
          </div>
        )
      }
    />
  );
}

function ActiveTargets({
  rounds,
  applied,
  active,
  checked = false,
  check,
  evidenceDetails,
  inspector,
  featureName,
}: {
  rounds: readonly TargetRound[];
  applied: AppliedTargets;
  active: boolean;
  checked?: boolean;
  check?: ReactNode;
  evidenceDetails?: ReactNode;
  inspector?: RoundInspector | undefined;
  featureName: string;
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
      check={check}
      evidenceDetails={evidenceDetails}
      inspector={inspector}
      featureName={featureName}
    />
  );
}

function RoundTargets({
  rounds,
  trial,
  apply,
  ledger,
  active,
  check,
  evidenceDetails,
  actions,
  inspector,
  featureName = "Free Spins",
}: {
  rounds: readonly TargetRound[];
  trial: Trial;
  apply: (requests: readonly TargetRequest[]) => void;
  ledger?: LinesAllocationLedger;
  active: boolean;
  check?: ReactNode;
  evidenceDetails?: ReactNode;
  actions?: ReactNode;
  inspector?: RoundInspector | undefined;
  featureName?: string;
}) {
  const title = useId();
  const checkTitle = useId();
  const [exampleAdd, setExampleAdd] = useState(false);
  const optionalLedger = ledger ? { ledger } : {};
  const full = trial.requests.length >= maxRoundTargets;
  const { payouts } = partitionRounds(rounds, trial.weights, ledger?.wager);
  const aboveCap = ledger
    ? rounds.filter(({ base, bonus }) => base + bonus > ledger.cap).length
    : 0;
  const requestIndex =
    inspector?.selected?.kind === "round-request"
      ? trial.requests.findIndex(
          (request, index) =>
            requestKey(request, index) === inspector.selected?.id,
        )
      : -1;
  const request = trial.requests[requestIndex];
  const adding = inspector
    ? inspector.selected?.kind === "round-add"
    : exampleAdd;
  const controls = active && adding && (
    <>
      <div>
        <h3 className="ui-heading">New round target</h3>
        {ledger && (
          <p className="ui-label">Counts together with the planned mix</p>
        )}
      </div>
      <RoundTargetControls
        payouts={payouts}
        {...optionalLedger}
        disabled={full || Boolean(inspector?.disabled)}
        featureName={featureName}
        onAdd={(entry) => {
          if (full || inspector?.disabled) return;
          apply([...trial.requests, entry]);
          if (inspector)
            inspector.inspect({
              kind: "round-request",
              id: requestKey(entry, trial.requests.length),
            });
          else setExampleAdd(false);
        }}
      />
    </>
  );

  function remove(index: number) {
    apply(trial.requests.filter((_, position) => index !== position));
    if (inspector) inspector.inspect({ kind: "feature-target", id: "feature" });
  }

  const inspectedRow = request && roundTargetRow(request, featureName);
  const inspectedScope = request?.constraints[0]?.scope;
  return (
    <>
      <section
        className="ui-panel studio-round-targets"
        aria-labelledby={title}
      >
        <div className="studio-payout-panel-head">
          <h2 className="ui-heading" id={title}>
            Round targets
          </h2>
          <span className="ui-chip">
            {trial.requests.length} of {maxRoundTargets}
          </span>
          {actions}
          {active && (
            <button
              type="button"
              className="button button-secondary studio-round-add"
              disabled={full || Boolean(inspector?.disabled)}
              onClick={() =>
                inspector
                  ? inspector.inspect({ kind: "round-add", id: "new" })
                  : setExampleAdd(!exampleAdd)
              }
            >
              <span aria-hidden="true">+</span> Add target
            </button>
          )}
        </div>
        {full && (
          <p className="studio-round-note">Remove a target to add another.</p>
        )}
        {trial.requests.length > 0 ? (
          <>
            <div
              className="studio-round-request-row studio-round-request-head ui-label"
              aria-hidden="true"
            >
              <span>Target</span>
              <span>Applies to</span>
              <span>Value</span>
            </div>
            <ul
              className="studio-round-requests"
              aria-label="Applied round targets"
            >
              {trial.requests.map((item, index) => {
                const id = requestKey(item, index);
                const { label, scope, value, featureTarget } = roundTargetRow(
                  item,
                  featureName,
                );
                return (
                  <li key={id}>
                    {inspector ? (
                      <button
                        type="button"
                        className="studio-round-request-row"
                        aria-pressed={requestIndex === index}
                        onClick={() =>
                          inspector.inspect(
                            featureTarget
                              ? { kind: "feature-target", id: "feature" }
                              : { kind: "round-request", id },
                          )
                        }
                      >
                        <span>{label}</span>
                        <span className="ui-label">{scope}</span>
                        <span>{value}</span>
                      </button>
                    ) : (
                      <>
                        <span>{label}</span>
                        <button
                          type="button"
                          className="button button-secondary"
                          aria-label={"Remove target " + (index + 1)}
                          onClick={() => remove(index)}
                        >
                          Remove
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="studio-round-note">
            None yet. A feature target shows here too, beside any other target
            for complete rounds.
          </p>
        )}
        {inspector ? (
          <RoundInspectorPortal draft={inspector.draft}>
            {controls}
            {inspectedRow && (
              <>
                <h3 className="ui-heading">{inspectedRow.label}</h3>
                <p className="ui-label">
                  Round target {requestIndex + 1} of {trial.requests.length}
                </p>
                <dl className="studio-round-target-facts">
                  <div>
                    <dt>Target scope</dt>
                    <dd>
                      {inspectedRow.details
                        ? inspectedRow.scope
                        : roundConstraintScope(
                            inspectedScope,
                            featureName,
                            true,
                          )}
                    </dd>
                  </div>
                  {inspectedRow.value && (
                    <div>
                      <dt>Target value</dt>
                      <dd>{inspectedRow.value}</dd>
                    </div>
                  )}
                  {inspectedRow.details?.map(
                    ({ label, scope, value }, index) => (
                      <div key={index}>
                        <dt>{label}</dt>
                        <dd>
                          {scope} · {value}
                        </dd>
                      </div>
                    ),
                  )}
                </dl>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => remove(requestIndex)}
                  disabled={inspector.disabled}
                >
                  Remove target
                </button>
                <p className="ui-label">
                  To change a target, remove it and add it again.
                </p>
              </>
            )}
            {inspector.selected?.kind === "round-request" && !request && (
              <p className="ui-label">Select a round target to inspect it.</p>
            )}
          </RoundInspectorPortal>
        ) : (
          controls && <div className="studio-round-inspector">{controls}</div>
        )}
      </section>
      {check && (
        <section
          className="ui-panel studio-round-check"
          aria-labelledby={checkTitle}
        >
          <div className="studio-payout-panel-head">
            <h2 className="ui-heading" id={checkTitle}>
              Round check
            </h2>
            <span
              className={`ui-chip studio-round-chip ${trial.status === "feasible" ? "studio-round-fit" : trial.status === "pending" || trial.status === "evidence" ? "" : "studio-round-warning"}`}
            >
              {trial.status === "feasible"
                ? `Adds up exactly on ${rounds.length} seeds`
                : trial.status === "pending"
                  ? "Not checked"
                  : `${rounds.length} seeds · ${trial.basis === "previous" ? "last feasible weights" : "equal weight"}`}
            </span>
          </div>
          <div className="studio-round-check-body">
            {check}
            {trial.status !== "pending" && (
              <div className="studio-round-status" role="status">
                {aboveCap > 0 && (
                  <p>
                    {aboveCap}{" "}
                    {aboveCap === 1 ? "round exceeds" : "rounds exceed"} the
                    planned payout range.
                  </p>
                )}
                <p>{statusText[trial.status]}</p>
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
            )}
            {rounds.length > 0 && aboveCap === 0 && (
              <RoundBreakdown
                rounds={rounds}
                weights={trial.weights}
                {...optionalLedger}
                featureName={featureName}
                inspector={inspector}
              />
            )}
          </div>
          {evidenceDetails}
        </section>
      )}
    </>
  );
}

type RoundTargetDisplay = ReturnType<typeof roundConstraintRow> & {
  featureTarget?: boolean;
  details?: readonly ReturnType<typeof roundConstraintRow>[];
};

function roundTargetRow(
  request: TargetRequest,
  name: string,
): RoundTargetDisplay {
  const visits = request.constraints.find(
    (c) => !c.scope && c.metric === "visits" && c.relation === "=",
  )?.value;
  const bonus = request.constraints.find(
    (c) => !c.scope && c.metric === "bonus" && c.relation === "=",
  )?.value;
  if (visits?.numerator && bonus && request.constraints.length === 2) {
    return {
      featureTarget: true,
      label: `${name === "All features" ? "Feature" : name} entry and average`,
      scope: "All paid rounds",
      value: `1 in ${decimalText(quotient({ numerator: 1n, denominator: 1n }, visits), 1n, 4)} · ${decimalText(quotient(bonus, visits))}×`,
    };
  }
  const [first] = request.constraints;
  if (first && request.constraints.length === 1) {
    return roundConstraintRow(first, name);
  }
  return {
    label: request.label.replaceAll("Free Spins", name),
    scope: request.constraints.every(({ scope }) => !scope)
      ? "All paid rounds"
      : "Selected rounds",
    value: "",
    details: request.constraints.map((constraint) =>
      roundConstraintRow(constraint, name, true),
    ),
  };
}

function roundConstraintRow(
  { scope, metric, relation, value }: RoundTargetConstraint,
  featureName: string,
  includeFullPattern = false,
) {
  const label = {
    chance: "Round chance (%)",
    payout: "Round RTP points",
    base: "Base RTP points",
    bonus: `${featureName} RTP points`,
    visits: `${featureName} entry chance (%)`,
    extensions: "Extensions per paid round",
    secondMoment: "Payout second moment (wager²)",
  }[metric];
  const comparison = { "=": "exactly", ">=": "at least", "<=": "at most" }[
    relation
  ];
  const pct = metric === "chance" || metric === "visits";
  const scale =
    pct || metric === "payout" || metric === "base" || metric === "bonus"
      ? 100n
      : 1n;
  return {
    label,
    scope: roundConstraintScope(scope, featureName, includeFullPattern),
    value: `${comparison} ${decimalText(value, scale)}${pct ? "%" : ""}`,
  };
}

function roundConstraintScope(
  scope: RoundTargetConstraint["scope"],
  featureName: string,
  includeFullPattern: boolean,
) {
  if (!scope) return "All paid rounds";
  const { lower, upper, composition, pattern } = scope;
  const payout =
    lower === undefined
      ? upper === undefined
        ? undefined
        : `${multiplier(upper)} or less`
      : upper === undefined
        ? `${multiplier(lower)} or more`
        : lower === upper
          ? `${multiplier(lower)} payout`
          : `${multiplier(lower)}–${multiplier(upper)}`;
  return (
    [
      payout,
      composition &&
        compositions[composition].replaceAll("Free Spins", featureName),
      pattern &&
        `Pattern ${includeFullPattern ? pattern : pattern.slice(0, 8)}`,
    ]
      .filter(Boolean)
      .join(" · ") || "All paid rounds"
  );
}

function requestKey(request: TargetRequest, index: number) {
  return `${index}:${request.label}`;
}

function EvidencePanel({
  authoring,
  applied,
  selected,
  inspector,
  featureName = "Free Spins",
}: {
  authoring: string;
  applied?: AppliedTargets;
  selected?: { owner: string; run: SavedGenerationRun };
  inspector?: RoundInspector;
  featureName?: string;
}) {
  const [evidence, setEvidence] = useState<{
    value: Evidence;
    source?: {
      id: string;
      count: number;
      eligibleCount: number;
      omittedScopes: readonly string[];
    };
  }>();
  const phone = usePhoneLayout();
  const [seedsText, setSeedsText] = useState(applied ? "" : "0, 3, 6");
  const [limitText, setLimitText] = useState<string>();
  const [lastSeeds, setLastSeeds] = useState("");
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
      if (!controller.signal.aborted) {
        setLastSeeds(
          run
            ? seeds.map((seed) => seed.slice(0, 12) + "…").join(", ")
            : seedsText,
        );
        setEvidence({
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
        });
      }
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
  const form = (
    <form
      className="studio-round-form studio-round-replay"
      onChange={clearEvidence}
      onSubmit={(event) => void replay(event)}
    >
      <label>
        Seeds
        <input
          name="seeds"
          required
          maxLength={2080}
          value={seedsText}
          onChange={({ currentTarget }) => setSeedsText(currentTarget.value)}
        />
      </label>
      <label>
        Step limit
        <input
          name="step-limit"
          type="number"
          min={1}
          max={maxStepLimit}
          value={limitText ?? maxStepLimit}
          onChange={({ currentTarget }) => setLimitText(currentTarget.value)}
          required
        />
      </label>
      <p>
        Enter up to 32 decimal or full hexadecimal seeds, separated by spaces or
        commas.
      </p>
      <div className="studio-preview-actions">
        <button
          className="button button-secondary"
          disabled={pending || Boolean(inspector?.disabled)}
        >
          Replay seeds
        </button>
        {selected && (
          <button
            className="button button-secondary"
            disabled={pending || Boolean(inspector?.disabled)}
            formNoValidate
            value="retained"
          >
            Use run seeds
          </button>
        )}
      </div>
      {applied && (
        <p>
          {selected
            ? `Selected run ${formatRunLabel(selected.run)}. Replay up to ${maxAssistedSeeds} retained seeds across its payout buckets.`
            : "Open a saved result in Generate to use its retained seeds."}
        </p>
      )}
    </form>
  );
  const check = (
    <>
      {phone && inspector ? (
        <>
          <div className="studio-round-seed-summary">
            <div>
              <span className="ui-label">Seeds</span>
              <strong title={lastSeeds}>
                {(value ? lastSeeds : seedsText) || "None entered"}
              </strong>
            </div>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => inspector.inspect({ kind: "round-seeds", id: "" })}
            >
              {seedsText || lastSeeds ? "Edit seeds" : "Enter seeds"}
            </button>
          </div>
          {inspector.selected?.kind === "round-seeds" && (
            <RoundInspectorPortal draft={inspector.draft}>
              <h3 className="ui-heading">Seeds to replay</h3>
              {form}
              {pending && <p role="status">Replaying complete rounds…</p>}
              {error && (
                <p role="alert" className="studio-round-error">
                  {error}
                </p>
              )}
            </RoundInspectorPortal>
          )}
        </>
      ) : (
        form
      )}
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
    </>
  );
  const evidenceDetails = (
    <>
      {value && (
        <div
          className="studio-round-status studio-round-evidence-summary"
          role="status"
        >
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
    </>
  );
  return applied ? (
    <ActiveTargets
      rounds={value?.rounds ?? noRounds}
      applied={applied}
      active
      checked={Boolean(value)}
      check={check}
      evidenceDetails={evidenceDetails}
      featureName={featureName}
      inspector={inspector}
    />
  ) : (
    <ExampleTrials
      rounds={value?.rounds ?? noRounds}
      check={
        <>
          {check}
          {evidenceDetails}
        </>
      }
      checked={Boolean(value)}
    />
  );
}

export function FreeSpinsRoundExample() {
  return (
    <div className="studio-round-partitions">
      <p>
        A sample game with real seeded replays, separate from your planned mix.
      </p>
      <EvidencePanel authoring={exampleAuthoring} />
    </div>
  );
}

export function RoundPartitionView({
  authoring,
  applied,
  revisionKey,
  featureName,
  draft,
  inspect,
  disabled,
}: {
  authoring: string;
  applied: AppliedTargets;
  revisionKey: string;
  featureName: string;
  draft: StudioDraft<LinesDraft>;
  inspect: RoundInspector["inspect"];
  disabled: boolean;
}) {
  const active = isFreeSpinsAuthoring(authoring);
  const selection = useGenerationSelection();
  const selected = selection?.current
    ? { owner: selection.owner, run: selection.current }
    : undefined;
  const inspector = {
    draft,
    inspect,
    selected: useStudioValue(draft.selection),
    disabled,
  };
  if (!active && !applied.requests.length) return null;
  return (
    <div className="studio-round-partitions">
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
          inspector={inspector}
          featureName={featureName}
          {...(selected ? { selected } : {})}
        />
      ) : (
        <ActiveTargets
          rounds={noRounds}
          applied={applied}
          active={false}
          inspector={inspector}
          featureName={featureName}
        />
      )}
    </div>
  );
}
