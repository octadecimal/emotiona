import {
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FormEvent, ReactNode, Ref } from "react";
import type { SessionGame } from "../session";
import {
  captureEditor,
  createFixedDraft,
  inspectEditor,
} from "../games/fixed-draft";
import type { FixedDraft, FixedTargets } from "../games/fixed-draft";
import {
  beginPayoutPlan,
  createPayoutDraft,
  finishPayoutPlan,
  freezeSpec,
  inspectPayoutDraft,
} from "./payout-draft";
import type { PayoutDraft } from "./payout-draft";
import { PayoutDialog } from "./payout-dialog";
import type { PayoutEditPhase } from "./payout-dialog";
import { bucketLabels } from "./payout-labels";
import { payoutChanges } from "./payout-review";
import { useTargetsPlan } from "./use-targets-plan";
import {
  createServiceClient,
  InvalidResponseError,
  MAX_COUNT,
  MAX_SEED,
  parseRunSpec,
  PAYOUTS,
  RunSpecError,
  serializeRunSpec,
  ServiceError,
  ServiceNetworkError,
  VOLATILITIES,
} from "./service";
import type { Run, RunSpec, ServiceTransport } from "./service";
import "./targets.css";

export interface TargetsSheetProps {
  readonly game: SessionGame;
  readonly initialSpec: RunSpec;
  readonly submittedSpec?: RunSpec;
  readonly transport: ServiceTransport;
  readonly onGenerated: (spec: RunSpec, run: Run) => void;
  readonly embedded?: boolean;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly focusField?: "budget" | "poolSize" | undefined;
  readonly plannedPayoutDraft?: Ref<() => PayoutDraft | null> | undefined;
  readonly modelSelector?: ReactNode;
  readonly sessionDraft?: FixedTargetsDraft | undefined;
  readonly onSessionDraftChange?:
    ((draft: FixedTargetsDraft) => void) | undefined;
  readonly savedDraft?: FixedDraft | undefined;
  readonly symbolsSupported?: boolean | undefined;
  readonly onDraftChange?:
    ((draft: FixedDraft, flush?: boolean) => void) | undefined;
  readonly onDraftFlush?: (() => void) | undefined;
  readonly active?: boolean | undefined;
}

export { bucketLabels } from "./payout-labels";

const numberFields = [
  { key: "rtpPercent", label: "RTP (%)", min: 0, max: 15_000, step: "any" },
  { key: "hitPercent", label: "Hit rate (%)", min: 0, max: 100, step: "any" },
  {
    key: "poolSize",
    label: "Retained pool size",
    min: 1,
    max: MAX_COUNT,
    step: 1,
  },
  { key: "budget", label: "Candidate budget", min: 0, max: MAX_COUNT, step: 1 },
  { key: "seed", label: "Starting seed", min: 0, max: MAX_SEED, step: 1 },
] as const;

type Draft = FixedTargets;

export interface FixedTargetsDraft {
  readonly fields: Draft;
  readonly fittedBaseline: readonly number[] | null;
  readonly derived: Readonly<{ odds: boolean; quotas: boolean }>;
}

interface Issue {
  readonly message: string;
  readonly path: string | null;
  readonly retryable: boolean;
}

const wholeNumber = new Intl.NumberFormat("en-US");
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

function initialDraft(spec: RunSpec): Draft {
  return createFixedDraft(spec).targets;
}

function draftNumber(value: string): number {
  return value.trim() === "" ? Number.NaN : Number(value);
}

function issueFrom(error: unknown): Issue {
  if (error instanceof RunSpecError) {
    return { message: error.message, path: error.path, retryable: false };
  }
  if (error instanceof ServiceError) {
    return {
      message: error.message,
      path: error.details.path,
      retryable:
        error.details.code === "internal_error" ||
        error.details.code === "service_busy",
    };
  }
  if (error instanceof ServiceNetworkError) {
    return { message: error.message, path: null, retryable: true };
  }
  if (error instanceof InvalidResponseError) {
    return {
      message:
        "The calculation service sent an invalid response. Retry, or report the issue if it persists.",
      path: null,
      retryable: true,
    };
  }
  return {
    message: "The calculation failed. Please retry.",
    path: null,
    retryable: true,
  };
}

type DraftValidation =
  { spec: RunSpec; issue: null } | { spec: null; issue: Issue };

function validateDraft(draft: Draft): DraftValidation {
  try {
    return {
      spec: freezeSpec(
        parseRunSpec({
          rtpPercent: draftNumber(draft.rtpPercent),
          hitPercent: draftNumber(draft.hitPercent),
          poolSize: draftNumber(draft.poolSize),
          budget: draftNumber(draft.budget),
          seed: draftNumber(draft.seed),
          volatility: draft.volatility,
          quotas:
            draft.mode === "fitted"
              ? { mode: "fitted" }
              : { mode: "fixed", counts: draft.counts.map(draftNumber) },
          thresholds: draft.thresholds,
        }),
      ),
      issue: null,
    };
  } catch (error) {
    return { spec: null, issue: issueFrom(error) };
  }
}

type Client = ReturnType<typeof createServiceClient>;
type Generation = { key: string; client: Client } & (
  { status: "running" } | { status: "failed"; issue: Issue }
);

function containsPath(issue: Issue | null, path: string): boolean {
  return issue?.path === path || (issue?.path?.startsWith(`${path}/`) ?? false);
}

function keepLabel(keepPercent: number | null | undefined): string {
  if (keepPercent === undefined) return "—";
  return keepPercent === null
    ? "Unavailable"
    : `${decimal.format(keepPercent)}%`;
}

/** A game ID owns one draft. A new ID starts from the host's current initial spec. */
export function TargetsSheet(props: TargetsSheetProps) {
  return <TargetsEditor key={props.game.id} {...props} />;
}

function TargetsEditor({
  game,
  initialSpec,
  submittedSpec = initialSpec,
  transport,
  onGenerated,
  embedded = false,
  headingRef,
  focusField,
  plannedPayoutDraft,
  modelSelector,
  sessionDraft,
  onSessionDraftChange,
  savedDraft,
  symbolsSupported,
  onDraftChange,
  onDraftFlush,
  active = true,
}: TargetsSheetProps) {
  const id = useId();
  const [draft, setDraft] = useState(
    () =>
      savedDraft?.targets ?? sessionDraft?.fields ?? initialDraft(initialSpec),
  );
  const [interruptedEditor, setInterruptedEditor] = useState(() =>
    savedDraft ? inspectEditor(savedDraft) : null,
  );
  const [generation, setGeneration] = useState<Generation | null>(null);
  const [editor, setEditor] = useState<{
    draft: PayoutDraft;
    phase: PayoutEditPhase;
    fittedBaseline: readonly number[] | null;
  } | null>(null);
  const [derived, setDerived] = useState(
    () => sessionDraft?.derived ?? { odds: false, quotas: false },
  );
  const [fittedBaseline, setFittedBaseline] = useState<
    readonly number[] | null
  >(sessionDraft?.fittedBaseline ?? null);
  const client = useMemo(() => createServiceClient(transport), [transport]);
  const configure = useRef<HTMLButtonElement>(null);
  const activeRun = useRef<AbortController | null>(null);
  const focusedInput = useRef<HTMLInputElement>(null);
  const generated = useRef(onGenerated);
  useLayoutEffect(() => {
    focusedInput.current?.focus();
  }, [focusField]);
  useLayoutEffect(() => {
    onSessionDraftChange?.({ fields: draft, fittedBaseline, derived });
  }, [onSessionDraftChange, draft, fittedBaseline, derived]);
  const validation = useMemo(() => validateDraft(draft), [draft]);
  const spec = validation.spec;
  const pendingTargets = useMemo(
    () => spec && { spec, key: serializeRunSpec(spec) },
    [spec],
  );
  const submittedKey = useMemo(
    () => serializeRunSpec(submittedSpec),
    [submittedSpec],
  );
  const editorDraft = editor?.draft ?? null;
  const pendingEditor = useMemo(
    () => editorDraft && beginPayoutPlan(editorDraft),
    [editorDraft],
  );
  const request = active
    ? editor
      ? (pendingEditor?.request ?? null)
      : pendingTargets
    : null;
  const planning = useTargetsPlan(request, client, editor?.phase ?? "settled");
  const outcome = planning.outcome;
  const projectedEditor =
    pendingEditor && outcome
      ? finishPayoutPlan(pendingEditor.draft, pendingEditor.request, outcome)
      : editorDraft;
  const plan = !editor && outcome && "plan" in outcome ? outcome.plan : null;
  const planIssue =
    outcome && "error" in outcome ? issueFrom(outcome.error) : null;
  const currentGeneration =
    generation?.key === pendingTargets?.key && generation?.client === client
      ? generation
      : null;
  const generationIssue =
    currentGeneration?.status === "failed" ? currentGeneration.issue : null;
  const issue = validation.issue ?? planIssue ?? generationIssue;
  const generating = currentGeneration?.status === "running";
  const belowPool = spec !== null && spec.budget < spec.poolSize;

  function payoutDraft(spec: RunSpec): PayoutDraft {
    return {
      ...createPayoutDraft(spec),
      fittedCounts:
        spec.quotas.mode === "fitted" ? (plan?.quotas ?? null) : null,
      targetSigma: plan?.targetSigma ?? null,
    };
  }

  useImperativeHandle(
    plannedPayoutDraft,
    () => () =>
      spec && plan && planning.isCurrent() ? payoutDraft(spec) : null,
  );

  useLayoutEffect(() => {
    generated.current = onGenerated;
  }, [onGenerated]);

  useLayoutEffect(
    () => () => {
      activeRun.current?.abort();
    },
    [client, active],
  );

  useLayoutEffect(() => {
    if (!active) setGeneration(null);
  }, [active]);

  function clearGeneration() {
    activeRun.current?.abort();
    setGeneration(null);
  }

  function persist(targets: Draft, payout: PayoutDraft | null, flush = false) {
    onDraftChange?.(captureEditor(targets, payout), flush);
  }

  function edit(next: Draft) {
    if (interruptedEditor) return;
    const { spec: preview } = validateDraft(next);
    const key = preview ? serializeRunSpec(preview) : null;
    planning.invalidate(key);
    if (key !== pendingTargets?.key) clearGeneration();
    setDraft(next);
    persist(next, editor?.draft ?? null);
  }

  function saveFittedBaseline(counts: readonly number[]) {
    if (submittedSpec.quotas.mode === "fitted") setFittedBaseline(counts);
  }

  function changeMode(mode: Draft["mode"]) {
    if (draft.mode === mode || (mode === "fixed" && !plan)) return;
    if (mode === "fixed" && plan) {
      saveFittedBaseline(plan.quotas);
      edit({ ...draft, mode, counts: plan.quotas.map(String) });
    } else {
      edit({ ...draft, mode });
    }
    setDerived((previous) => ({ ...previous, quotas: false }));
  }

  function openPayoutEditor() {
    const opening = interruptedEditor ?? (spec ? payoutDraft(spec) : null);
    if (!opening) return;
    setEditor({
      draft: opening,
      phase: "settled",
      fittedBaseline,
    });
    setInterruptedEditor(null);
    persist(draft, opening, true);
  }

  function editPayouts(next: PayoutDraft, phase: PayoutEditPhase) {
    if (!editor) return;
    const { spec: preview } = inspectPayoutDraft(next);
    planning.invalidate(preview ? serializeRunSpec(preview) : null);
    // A drag snapshot can predate the current plan's fitted counts.
    setEditor({
      draft: {
        ...next,
        planning: editorDraft?.planning ?? next.planning,
        fittedCounts: projectedEditor?.fittedCounts ?? next.fittedCounts,
        targetSigma: projectedEditor?.targetSigma ?? next.targetSigma,
      },
      phase,
      fittedBaseline:
        projectedEditor?.quotas === null && next.quotas !== null
          ? projectedEditor.fittedCounts
          : editor.fittedBaseline,
    });
    persist(draft, next, phase === "settled");
  }

  function closePayoutEditor(apply: boolean) {
    if (!editor || !projectedEditor) return;
    const view = inspectPayoutDraft(projectedEditor);
    let targets = draft;
    if (apply) {
      if (!view.spec) return;
      const next = view.spec;
      if (serializeRunSpec(next) !== pendingTargets?.key) {
        clearGeneration();
        targets = initialDraft(next);
        setDraft(targets);
        setFittedBaseline(editor.fittedBaseline);
        const opening = projectedEditor.opening;
        setDerived((previous) => ({
          odds:
            next.thresholds[0] === opening.thresholds[0]
              ? previous.odds
              : view.oddsBalance === "auto",
          quotas:
            next.quotas.mode === "fixed"
              ? view.quotaBalance === "auto" &&
                (view.quotaZeroAdjustment !== null || previous.quotas)
              : false,
        }));
      }
    } else {
      planning.invalidate(pendingTargets?.key ?? null);
    }
    setEditor(null);
    persist(targets, null, true);
  }

  function discard() {
    planning.invalidate(null, true);
    clearGeneration();
    const next = initialDraft(submittedSpec);
    setDraft(next);
    setInterruptedEditor(null);
    persist(next, null, true);
    setDerived({ odds: false, quotas: false });
  }

  function retryPlan() {
    planning.invalidate(null, true);
  }

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !active ||
      interruptedEditor !== null ||
      !pendingTargets ||
      !plan ||
      !planning.isCurrent() ||
      generating ||
      (activeRun.current && !activeRun.current.signal.aborted)
    )
      return;
    const { spec, key } = pendingTargets;
    const controller = new AbortController();
    activeRun.current = controller;
    setGeneration({ key, client, status: "running" });
    void client.generate(spec, controller.signal).then(
      (run) => {
        if (controller.signal.aborted) return;
        activeRun.current = null;
        if (
          run.plan.estimatedDraws !== plan.estimatedDraws ||
          run.plan.limitingBucket !== plan.limitingBucket ||
          run.plan.keepPercent !== plan.keepPercent ||
          run.plan.targetSigma !== plan.targetSigma ||
          run.plan.quotas.some(
            (count, index) => count !== plan.quotas[index],
          ) ||
          run.plan.rtpContributionPoints.some(
            (points, index) => points !== plan.rtpContributionPoints[index],
          )
        ) {
          setGeneration({
            key,
            client,
            status: "failed",
            issue: issueFrom(
              new InvalidResponseError(
                "The generated plan differs from the preview.",
              ),
            ),
          });
          return;
        }
        setGeneration(null);
        generated.current(spec, run);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        activeRun.current = null;
        setGeneration({
          key,
          client,
          status: "failed",
          issue: issueFrom(error),
        });
      },
    );
  }

  function fieldError(path: string) {
    const invalid = containsPath(issue, path);
    return {
      "aria-invalid": invalid || undefined,
      "aria-describedby": invalid ? `${id}-issue` : undefined,
    };
  }

  const quotaTotal = draft.counts.reduce(
    (sum, count) => sum + draftNumber(count),
    0,
  );
  const displayedPool = draftNumber(draft.poolSize);
  const changes = payoutChanges(submittedSpec, draft, fittedBaseline, derived);
  const hasChanges = pendingTargets?.key !== submittedKey;

  return (
    <section
      className={`targets-sheet${embedded ? " targets-embedded" : ""}`}
      aria-labelledby={`${id}-title`}
    >
      <div className="targets-heading">
        {embedded ? (
          <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1}>
            Targets
          </h2>
        ) : (
          <div>
            <h1 id={`${id}-title`}>Targets</h1>
            <div className="targets-game">
              <span>{game.name}</span>
              {game.kind === "example" && (
                <span className="example-badge">Example</span>
              )}
            </div>
          </div>
        )}
        <p className="targets-session" id={`${id}-session`}>
          {onDraftChange
            ? symbolsSupported
              ? "Drafts save automatically. Only you can see unfinished work."
              : "Fixed-payout drafts save automatically. Only you can see unfinished work. Symbol drafts and runs are session only."
            : "Your game and runs live in this session. Reloading or closing this page clears your work."}
        </p>
      </div>
      {modelSelector}
      <form
        className="targets-form"
        noValidate
        onSubmit={generate}
        onBlur={onDraftFlush}
      >
        <section
          className="targets-panel targets-input-panel"
          aria-labelledby={`${id}-settings`}
        >
          <h2 id={`${id}-settings`}>Run settings</h2>
          <div className="targets-fields">
            {numberFields.slice(0, 2).map(renderField)}
            <label>
              <span>Volatility (σ) profile</span>
              <select
                value={draft.volatility}
                disabled={interruptedEditor !== null}
                {...fieldError("/volatility")}
                onChange={(event) => {
                  const volatility = event.currentTarget.value;
                  edit({ ...draft, volatility });
                }}
              >
                {VOLATILITIES.map((value) => (
                  <option value={value} key={value}>
                    {value[0]?.toUpperCase()}
                    {value.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            {numberFields.slice(2).map(renderField)}
          </div>
          <dl className="targets-summaries">
            <div>
              <dt>Keep fraction</dt>
              <dd>{keepLabel(plan?.keepPercent)}</dd>
            </div>
            <div>
              <dt>Limiting bucket</dt>
              <dd>{plan ? bucketLabels[plan.limitingBucket] : "—"}</dd>
            </div>
            <div>
              <dt>Estimated draws</dt>
              <dd>
                {plan ? wholeNumber.format(BigInt(plan.estimatedDraws)) : "—"}
              </dd>
            </div>
          </dl>
          {belowPool && (
            <p className="targets-guidance" role="status">
              Raise the candidate budget or reduce the pool size. The budget is
              below the pool size, and each draw can add at most one retained
              seed.
            </p>
          )}
          {issue && (
            <div className="targets-issue">
              <p id={`${id}-issue`} role="alert">
                {issue.message}
              </p>
              {!editor && planIssue?.retryable && (
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={retryPlan}
                  data-tour-action="retry-plan"
                >
                  Retry plan
                </button>
              )}
            </div>
          )}
        </section>

        <section
          className="targets-panel targets-mix-panel"
          aria-labelledby={`${id}-mix`}
        >
          <div className="targets-mix-header" data-tour="planned-mix">
            <h2 id={`${id}-mix`}>Planned payout mix</h2>
            <div className="targets-mix-actions">
              <button
                type="button"
                className="button button-secondary"
                ref={configure}
                disabled={(!spec && !interruptedEditor) || generating}
                aria-haspopup="dialog"
                onClick={openPayoutEditor}
              >
                {interruptedEditor
                  ? "Resume payout edits"
                  : "Configure payouts"}
              </button>
              {(hasChanges || interruptedEditor) && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={discard}
                >
                  Discard changes
                </button>
              )}
            </div>
            <fieldset
              className="targets-mode"
              disabled={interruptedEditor !== null}
            >
              <legend className="sr-only">Quota mode</legend>
              <label>
                <input
                  type="radio"
                  name={`${id}-mode`}
                  checked={draft.mode === "fitted"}
                  onChange={() => changeMode("fitted")}
                />
                <span>Fitted</span>
              </label>
              <label>
                <input
                  type="radio"
                  name={`${id}-mode`}
                  checked={draft.mode === "fixed"}
                  disabled={draft.mode === "fitted" && !plan}
                  onChange={() => changeMode("fixed")}
                />
                <span>Explicit</span>
              </label>
            </fieldset>
          </div>
          {changes.length > 0 && (
            <div className="targets-payout-review">
              <h3>Pending payout changes</h3>
              <ul>
                {changes.map((change) => (
                  <li key={change}>{change}</li>
                ))}
              </ul>
            </div>
          )}
          <table className="targets-table" aria-labelledby={`${id}-mix`}>
            <thead>
              <tr>
                <th scope="col">Bucket</th>
                <th scope="col">Payout</th>
                <th scope="col">Count</th>
                <th scope="col">RTP (pp)</th>
              </tr>
            </thead>
            <tbody>
              {PAYOUTS.map((payout, index) => (
                <tr key={payout}>
                  <th scope="row">{bucketLabels[index]}</th>
                  <td>{payout}×</td>
                  <td>
                    {draft.mode === "fixed" ? (
                      <input
                        type="number"
                        disabled={interruptedEditor !== null}
                        inputMode="numeric"
                        min={0}
                        max={MAX_COUNT}
                        step={1}
                        aria-label={`${bucketLabels[index] ?? ""} quota`}
                        {...fieldError("/quotas/counts")}
                        value={draft.counts[index]}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          edit({
                            ...draft,
                            counts: draft.counts.map((count, position) =>
                              position === index ? value : count,
                            ),
                          });
                          if (index === 0)
                            setDerived((previous) => ({
                              ...previous,
                              quotas: false,
                            }));
                        }}
                      />
                    ) : plan ? (
                      wholeNumber.format(plan.quotas[index] ?? 0)
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    {plan
                      ? decimal.format(plan.rtpContributionPoints[index] ?? 0)
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="targets-footer">
            <div className="targets-status" role="status">
              {planning.pending
                ? "Updating plan…"
                : draft.mode === "fixed"
                  ? `${Number.isFinite(quotaTotal) ? wholeNumber.format(quotaTotal) : "—"} of ${Number.isFinite(displayedPool) ? wholeNumber.format(displayedPool) : "—"} seeds`
                  : plan
                    ? `${wholeNumber.format(spec?.poolSize ?? 0)} planned seeds`
                    : "Plan unavailable"}
            </div>
            <button
              className="button button-primary targets-generate"
              disabled={
                !plan ||
                generating ||
                interruptedEditor !== null ||
                generationIssue?.retryable === false
              }
              type="submit"
              data-tour-action="generate"
              aria-describedby={`${id}-session`}
            >
              {generating
                ? "Generating…"
                : generationIssue?.retryable
                  ? "Retry generation"
                  : "Generate"}
            </button>
          </div>
        </section>
      </form>
      {active && projectedEditor && (
        <PayoutDialog
          draft={projectedEditor}
          pending={planning.pending}
          failure={planIssue?.message}
          retry={planIssue?.retryable ?? false}
          trigger={configure}
          onChange={editPayouts}
          onCancel={() => closePayoutEditor(false)}
          onApply={() => closePayoutEditor(true)}
          onRetry={retryPlan}
        />
      )}
    </section>
  );

  function renderField({
    key,
    label,
    min,
    max,
    step,
  }: (typeof numberFields)[number]) {
    return (
      <label key={key} data-tour={key === "budget" ? "budget" : undefined}>
        <span>{label}</span>
        <input
          type="number"
          disabled={interruptedEditor !== null}
          ref={key === focusField ? focusedInput : undefined}
          inputMode={step === 1 ? "numeric" : "decimal"}
          min={min}
          max={max}
          step={step}
          value={draft[key]}
          {...fieldError(`/${key}`)}
          onChange={(event) => {
            const value = event.currentTarget.value;
            edit({ ...draft, [key]: value });
          }}
        />
      </label>
    );
  }
}
