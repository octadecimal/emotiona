import * as Dialog from "@radix-ui/react-dialog";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import { sendStudioRequest } from "../service-transport";
import { createSymbolClient, prepareSymbolPlan } from "../symbols";
import type { SubmittedSymbolRun, SymbolDraft } from "../symbols";
import { ExactReturns } from "../symbols/exact-returns";
import {
  editorForecastFromService,
  editorPlanFromService,
  SymbolEditor,
} from "../symbols/editor";
import type { SymbolEditorApplied } from "../symbols/editor";
import { payoutLabel, percent } from "../symbols/editor/forecast-panel";
import { RetryCalculation } from "../symbols/editor/retry-calculation";
import {
  calculationFailure,
  useProjection,
} from "../symbols/editor/use-projection";
import { MAX_COUNT, MAX_SEED, VOLATILITIES } from "./service";
import { sameSymbolValue } from "../symbols/results";
import "./targets.css";

const fields = [
  ["rtp", "/rtpMicros", "RTP (%)", 0, 15_000, "any"],
  ["hitRate", "/hitMicros", "Hit rate (%)", 0, 100, "any"],
  ["poolSize", "/poolSize", "Retained pool size", 1, MAX_COUNT, 1],
  ["budget", "/budget", "Candidate budget", 0, MAX_COUNT, 1],
  ["seed", "/seed", "Starting seed", 0, MAX_SEED, 1],
] as const;
const count = new Intl.NumberFormat("en-US");

interface SymbolTargetsProps {
  initialDraft: SymbolDraft;
  submittedDraft: SymbolDraft;
  pendingEditor?: SymbolDraft | null;
  durable?: boolean;
  starter: boolean;
  modelSelector: ReactNode;
  onDraftChange: (
    draft: SymbolDraft,
    editor: SymbolDraft | null,
    flush?: boolean,
  ) => void;
  onDraftFlush?: (() => void) | undefined;
  onGenerated: (result: SubmittedSymbolRun, draft: SymbolDraft) => void;
  headingRef: Ref<HTMLHeadingElement>;
  focusField?: "budget" | "poolSize" | undefined;
  active?: boolean;
}

export function SymbolTargets({
  initialDraft,
  submittedDraft,
  pendingEditor,
  durable,
  starter,
  modelSelector,
  onDraftChange,
  onDraftFlush,
  onGenerated,
  headingRef,
  focusField,
  active = true,
}: SymbolTargetsProps) {
  const id = useId();
  const [draft, setDraft] = useState(initialDraft);
  const [editor, setEditor] = useState<{
    id: number;
    draft: SymbolDraft;
  } | null>(() => (pendingEditor ? { id: 0, draft: pendingEditor } : null));
  const editId = useRef(0);
  const [applied, setApplied] = useState<SymbolEditorApplied | null>(null);
  const [generating, setGenerating] = useState(false);
  const [failure, setFailure] =
    useState<ReturnType<typeof calculationFailure>>();
  const [revision, setRevision] = useState(0);
  const activeRun = useRef<AbortController | null>(null);
  const focusInput = useRef<HTMLInputElement>(null);
  const configure = useRef<HTMLButtonElement>(null);
  const refitButton = useRef<HTMLButtonElement>(null);
  const focusAfterRefit = useRef(false);
  const client = useMemo(() => createSymbolClient(sendStudioRequest), []);
  const projection = useMemo(
    () => ({
      forecast: async (
        request: Parameters<typeof client.forecast>[0],
        signal: AbortSignal,
      ) =>
        editorForecastFromService(
          (await client.forecast(request, signal)).forecast,
        ),
      plan: async (
        spec: Parameters<typeof client.plan>[0],
        _forecast: unknown,
        signal: AbortSignal,
      ) => editorPlanFromService(await client.plan(spec, signal)),
    }),
    [client],
  );
  // The outer numeric fields use HTML's decimal point notation. The editor
  // shares it so dormant raw tiers and pending run settings round-trip.
  const validation = useMemo(() => prepareSymbolPlan(draft), [draft]);
  const spec = validation.valid ? validation.value : null;
  const appliedPlan =
    applied?.draft === draft &&
    spec &&
    sameSymbolValue(applied.plan.submission?.spec, spec)
      ? applied.plan
      : null;
  const planning = useProjection(
    active && spec && editor === null && !appliedPlan
      ? JSON.stringify([revision, spec])
      : null,
    client,
    async (signal) => {
      if (!spec) throw new Error("Complete the run settings first.");
      return editorPlanFromService(await client.plan(spec, signal));
    },
    true,
  );
  const plan = appliedPlan ?? planning.value;
  const submission = plan?.submission;
  const forecast = useMemo(
    () => submission && editorForecastFromService(submission.plan.forecast),
    [submission],
  );
  const plannedRows = useMemo(
    () =>
      plan?.counts
        .map(({ key, count: quota }) => ({
          label: payoutLabel(key),
          quota,
          retainedCount: 0,
        }))
        .sort((a, b) => Number(b.quota > 0) - Number(a.quota > 0)),
    [plan],
  );
  const issue =
    (!validation.valid ? validation.issue.message : null) ??
    planning.error ??
    failure?.message;
  const path =
    (!validation.valid ? validation.issue.path : null) ??
    planning.path ??
    failure?.path;
  const belowPool = spec !== null && spec.budget < spec.poolSize;
  const hasChanges = JSON.stringify(draft) !== JSON.stringify(submittedDraft);
  const frozen = Boolean(draft.originalVariant);

  useLayoutEffect(() => {
    if (focusField || focusAfterRefit.current) {
      (frozen ? refitButton.current : focusInput.current)?.focus();
      focusAfterRefit.current = false;
    }
  }, [focusField, frozen]);

  useLayoutEffect(() => {
    if (!active) setGenerating(false);
  }, [active]);

  useLayoutEffect(
    () => () => {
      activeRun.current?.abort();
      activeRun.current = null;
    },
    [client, active],
  );

  function update(next: SymbolDraft, forcePlan = false) {
    activeRun.current?.abort();
    activeRun.current = null;
    setGenerating(false);
    setFailure(undefined);
    setDraft(next);
    onDraftChange(next, null, forcePlan || editor !== null);
    if (forcePlan) {
      setApplied(null);
      setRevision((previous) => previous + 1);
    }
  }

  function openEditor(
    next: { id: number; draft: SymbolDraft } | null,
    flush?: boolean,
  ) {
    setEditor(next);
    onDraftChange(draft, next?.draft ?? null, flush);
  }

  function generate() {
    if (
      !active ||
      !submission ||
      editor ||
      planning.pending ||
      activeRun.current ||
      (failure && Date.now() < failure.retryAt)
    )
      return;
    const controller = new AbortController();
    activeRun.current = controller;
    setFailure(undefined);
    setGenerating(true);
    void client.generate(submission, controller.signal).then(
      (result) => {
        if (activeRun.current !== controller) return;
        activeRun.current = null;
        setGenerating(false);
        onGenerated(result, draft);
      },
      (error: unknown) => {
        if (activeRun.current !== controller) return;
        activeRun.current = null;
        setGenerating(false);
        setFailure(calculationFailure(error));
      },
    );
  }

  function refit() {
    const { originalVariant, ...editable } = draft;
    if (!originalVariant) return;
    focusAfterRefit.current = true;
    update({ ...editable, quotas: { mode: "fitted" } }, true);
  }

  return (
    <section
      className="targets-sheet targets-embedded"
      aria-labelledby={id + "-title"}
    >
      <div className="targets-heading">
        <h2 id={id + "-title"} ref={headingRef} tabIndex={-1}>
          Targets
        </h2>
        <p className="targets-session" id={id + "-session"}>
          {durable
            ? "Symbol drafts and completed runs save to this game."
            : "Symbol drafts and runs live in this tab. Reloading or closing the tab clears them."}
        </p>
      </div>
      {modelSelector}
      <form
        className="targets-form"
        noValidate
        onBlur={onDraftFlush}
        onPointerUp={onDraftFlush}
        onSubmit={(event) => {
          event.preventDefault();
          if (!failure) generate();
        }}
      >
        <section
          className="targets-panel targets-input-panel"
          aria-labelledby={id + "-settings"}
        >
          <h2 id={id + "-settings"}>Run settings</h2>
          {frozen ? (
            <div className="targets-guidance">
              <p>
                This variant keeps the source payout quotas and target σ. Edit
                and refit to calculate new quotas and target σ from this draft.
              </p>
              <button
                ref={refitButton}
                type="button"
                className="button button-secondary"
                onClick={refit}
              >
                Edit and refit
              </button>
            </div>
          ) : (
            submittedDraft.originalVariant && (
              <p className="targets-guidance" role="status">
                This draft is using a new fit. Its quotas and target σ can
                change as you edit.
              </p>
            )
          )}
          <div className="targets-fields">
            {fields.map(([key, pointer, label, min, max, step]) => (
              <label key={key}>
                <span>{label}</span>
                <input
                  ref={
                    (focusField ?? "budget") === key ? focusInput : undefined
                  }
                  type="number"
                  disabled={frozen}
                  min={min}
                  max={max}
                  step={step}
                  inputMode={step === "any" ? "decimal" : "numeric"}
                  value={draft[key]}
                  aria-invalid={path === pointer || undefined}
                  aria-describedby={
                    path === pointer ? id + "-issue" : undefined
                  }
                  onChange={(event) =>
                    update({ ...draft, [key]: event.currentTarget.value })
                  }
                />
              </label>
            ))}
            <label>
              <span>Volatility (σ) profile</span>
              <select
                disabled={frozen}
                value={draft.volatility}
                onChange={({ currentTarget: { value } }) => {
                  const volatility = VOLATILITIES.find(
                    (entry) => entry === value,
                  );
                  if (volatility) update({ ...draft, volatility });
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
          </div>
          {belowPool && (
            <p className="targets-guidance" role="status">
              Raise the candidate budget or reduce the pool size. Each draw can
              add at most one retained seed.
            </p>
          )}
          {issue && (
            <div className="targets-issue">
              <p id={id + "-issue"} role="alert">
                {issue}
              </p>
              {planning.retryAt !== undefined && (
                <RetryCalculation
                  key={planning.retryAt}
                  at={planning.retryAt}
                  onRetry={planning.retry}
                >
                  Retry plan
                </RetryCalculation>
              )}
              {failure && (
                <RetryCalculation
                  key={failure.retryAt}
                  at={failure.retryAt}
                  onRetry={generate}
                >
                  Retry generation
                </RetryCalculation>
              )}
            </div>
          )}
        </section>

        <section
          className="targets-panel targets-mix-panel"
          aria-labelledby={id + "-mix"}
        >
          <div className="targets-mix-header">
            <h2 id={id + "-mix"}>Symbol payout plan</h2>
            <div className="targets-mix-actions">
              <button
                ref={configure}
                type="button"
                className="button button-secondary"
                aria-haspopup="dialog"
                disabled={generating || frozen}
                onClick={() =>
                  openEditor({ id: ++editId.current, draft }, true)
                }
              >
                Configure symbols
              </button>
              {hasChanges && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => update(submittedDraft, true)}
                >
                  Discard changes
                </button>
              )}
            </div>
          </div>
          <p className="targets-symbol-summary">
            {starter && <strong>Symbol starter</strong>}
            {starter && " · "}
            {draft.mode === "lines" ? "Lines" : "Any Pays"} ·{" "}
            {draft.paylines.dimensions.columns}×{draft.paylines.dimensions.rows}{" "}
            · {draft.symbols.length} symbols · {draft.quotas.mode} counts
          </p>
          {forecast && plan && (
            <>
              <p>
                <strong>{plan.label}</strong> ·{" "}
                {forecast.method.replace(/^Estimated · /u, "")}
              </p>
              <p className="targets-session">{forecast.uncertainty}</p>
              <dl className="targets-summaries">
                <div>
                  <dt>Planned RTP</dt>
                  <dd>{percent(plan.projectedRtp)}</dd>
                </div>
                <div>
                  <dt>Planned hits</dt>
                  <dd>{percent(plan.projectedHits)}</dd>
                </div>
                <div>
                  <dt>Planned σ</dt>
                  <dd>
                    {plan.projectedSigma === null
                      ? "—"
                      : plan.projectedSigma.toFixed(2) + "×"}
                  </dd>
                </div>
                <div>
                  <dt>{forecast.candidateRtpLabel}</dt>
                  <dd>{percent(forecast.candidateRtp)}</dd>
                </div>
                <div>
                  <dt>Limiting payout</dt>
                  <dd>{payoutLabel(plan.limitingKey)}</dd>
                </div>
                <div>
                  <dt>Estimated draws</dt>
                  <dd>{count.format(BigInt(plan.estimatedDraws))}</dd>
                </div>
              </dl>
              {plannedRows && (
                <ExactReturns
                  rows={plannedRows}
                  title="Exact planned quotas"
                  planned
                />
              )}
              {submission &&
                !Object.values(submission.plan.projectedChecks).every(
                  Boolean,
                ) && (
                  <p className="targets-guidance">
                    One or more targets are outside the projected tolerances.
                  </p>
                )}
              {spec && BigInt(plan.estimatedDraws) > spec.budget && (
                <p className="targets-guidance">
                  Estimated draws exceed the candidate budget.
                </p>
              )}
            </>
          )}
          <div className="targets-footer targets-symbol-footer">
            <div className="targets-status" role="status">
              {generating ? "Generating…" : planning.pending ? "Planning…" : ""}
            </div>
            <button
              type="submit"
              className="button button-primary targets-generate"
              aria-describedby={id + "-session"}
              disabled={
                !submission ||
                planning.pending ||
                generating ||
                editor !== null ||
                Boolean(failure)
              }
            >
              Generate
            </button>
          </div>
        </section>
      </form>
      {active && editor && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) openEditor(null, true);
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="dialog-overlay" />
            <Dialog.Content
              className="targets-symbol-dialog"
              aria-describedby={undefined}
              onBlur={onDraftFlush}
              onPointerUp={onDraftFlush}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                configure.current?.focus({ preventScroll: true });
              }}
              onEscapeKeyDown={(event) => {
                if (
                  event.target instanceof Element &&
                  event.target.closest(".symbol-slider, dialog[open]")
                )
                  event.preventDefault();
              }}
            >
              <Dialog.Title className="sr-only">Configure symbols</Dialog.Title>
              <SymbolEditor
                key={editor.id}
                draft={editor.draft}
                separator="."
                projection={projection}
                onChange={(next) => openEditor({ ...editor, draft: next })}
                onApply={(result) => {
                  update(result.draft);
                  setApplied(result);
                  setEditor(null);
                }}
                onCancel={() => openEditor(null, true)}
              />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </section>
  );
}
