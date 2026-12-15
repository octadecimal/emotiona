import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FormEvent, Ref } from "react";
import type { SessionGame } from "../session";
import {
  createServiceClient,
  InvalidResponseError,
  MAX_COUNT,
  MAX_SEED,
  parseRunSpec,
  PAYOUTS,
  RunSpecError,
  ServiceError,
  ServiceNetworkError,
  VOLATILITIES,
} from "./service";
import type { Plan, Run, RunSpec, ServiceTransport } from "./service";
import "./targets.css";

export interface TargetsSheetProps {
  readonly game: SessionGame;
  readonly initialSpec: RunSpec;
  readonly transport: ServiceTransport;
  readonly onGenerated: (spec: RunSpec, run: Run) => void;
  readonly embedded?: boolean;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly focusField?: "budget" | "poolSize" | undefined;
}

export const bucketLabels = [
  "0×",
  "<1×",
  "1–2×",
  "2–5×",
  "5–10×",
  "10–20×",
  "20–50×",
  "50–100×",
  "100×+",
] as const;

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

type NumberField = (typeof numberFields)[number]["key"];
type Draft = Record<NumberField, string> & {
  readonly volatility: string;
  readonly mode: RunSpec["quotas"]["mode"];
  readonly counts: readonly string[];
};

interface Issue {
  readonly message: string;
  readonly path: string | null;
  readonly retryable: boolean;
}

const wholeNumber = new Intl.NumberFormat("en-US");
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

function initialDraft(spec: RunSpec): Draft {
  return {
    rtpPercent: String(spec.rtpPercent),
    hitPercent: String(spec.hitPercent),
    poolSize: String(spec.poolSize),
    budget: String(spec.budget),
    seed: String(spec.seed),
    volatility: spec.volatility,
    mode: spec.quotas.mode,
    counts:
      spec.quotas.mode === "fixed"
        ? spec.quotas.counts.map(String)
        : PAYOUTS.map(() => "0"),
  };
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

function validateDraft(
  draft: Draft,
  thresholds: RunSpec["thresholds"],
): DraftValidation {
  try {
    return {
      spec: parseRunSpec({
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
        thresholds,
      }),
      issue: null,
    };
  } catch (error) {
    return { spec: null, issue: issueFrom(error) };
  }
}

type Client = ReturnType<typeof createServiceClient>;
type PlanResult = { spec: RunSpec; client: Client } & (
  { status: "ready"; plan: Plan } | { status: "failed"; issue: Issue }
);

type Generation = { spec: RunSpec; client: Client } & (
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
  transport,
  onGenerated,
  embedded = false,
  headingRef,
  focusField,
}: TargetsSheetProps) {
  const id = useId();
  const [draft, setDraft] = useState(() => initialDraft(initialSpec));
  const [thresholds] = useState(() => initialSpec.thresholds);
  const [result, setResult] = useState<PlanResult | null>(null);
  const [generation, setGeneration] = useState<Generation | null>(null);
  const [retry, setRetry] = useState(0);
  const client = useMemo(() => createServiceClient(transport), [transport]);
  const activePlan = useRef<AbortController | null>(null);
  const activeRun = useRef<AbortController | null>(null);
  const focusedInput = useRef<HTMLInputElement>(null);
  const generated = useRef(onGenerated);
  useLayoutEffect(() => {
    focusedInput.current?.focus();
  }, [focusField]);
  const validation = useMemo(
    () => validateDraft(draft, thresholds),
    [draft, thresholds],
  );
  const spec = validation.spec;
  const currentPlan =
    result?.spec === spec && result.client === client ? result : null;
  const currentGeneration =
    generation?.spec === spec && generation.client === client
      ? generation
      : null;
  const plan = currentPlan?.status === "ready" ? currentPlan.plan : null;
  const planIssue = currentPlan?.status === "failed" ? currentPlan.issue : null;
  const generationIssue =
    currentGeneration?.status === "failed" ? currentGeneration.issue : null;
  const issue = validation.issue ?? planIssue ?? generationIssue;
  const planning = spec !== null && currentPlan === null;
  const generating = currentGeneration?.status === "running";
  const belowPool = spec !== null && spec.budget < spec.poolSize;

  useLayoutEffect(() => {
    generated.current = onGenerated;
  }, [onGenerated]);

  useLayoutEffect(
    () => () => {
      activePlan.current?.abort();
      activeRun.current?.abort();
    },
    [client],
  );

  useEffect(() => {
    if (!spec) return;
    const controller = new AbortController();
    activePlan.current = controller;
    void client.plan(spec, controller.signal).then(
      (planned) => {
        if (!controller.signal.aborted)
          setResult({ spec, client, status: "ready", plan: planned });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            spec,
            client,
            status: "failed",
            issue: issueFrom(error),
          });
      },
    );
    return () => controller.abort();
  }, [client, spec, retry]);

  function edit(update: (previous: Draft) => Draft) {
    activePlan.current?.abort();
    activeRun.current?.abort();
    setDraft(update);
    setGeneration(null);
  }

  function changeMode(mode: Draft["mode"]) {
    if (draft.mode === mode) return;
    edit((previous) => ({
      ...previous,
      mode,
      counts:
        mode === "fixed" && plan ? plan.quotas.map(String) : previous.counts,
    }));
  }

  function retryPlan() {
    setResult(null);
    setRetry((previous) => previous + 1);
  }

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !spec ||
      !plan ||
      generating ||
      (activeRun.current && !activeRun.current.signal.aborted)
    )
      return;
    const controller = new AbortController();
    activeRun.current = controller;
    setGeneration({ spec, client, status: "running" });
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
            spec,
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
          spec,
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
          Your game and runs live in this session. Reloading or closing this
          page clears your work.
        </p>
      </div>
      <form className="targets-form" noValidate onSubmit={generate}>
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
                {...fieldError("/volatility")}
                onChange={(event) => {
                  const volatility = event.currentTarget.value;
                  edit((previous) => ({ ...previous, volatility }));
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
              {planIssue?.retryable && (
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={retryPlan}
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
          <div className="targets-mix-header">
            <h2 id={`${id}-mix`}>Planned payout mix</h2>
            <fieldset className="targets-mode">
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
                  onChange={() => changeMode("fixed")}
                />
                <span>Explicit</span>
              </label>
            </fieldset>
          </div>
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
                        inputMode="numeric"
                        min={0}
                        max={MAX_COUNT}
                        step={1}
                        aria-label={`${bucketLabels[index] ?? ""} quota`}
                        {...fieldError("/quotas/counts")}
                        value={draft.counts[index]}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          edit((previous) => ({
                            ...previous,
                            counts: previous.counts.map((count, position) =>
                              position === index ? value : count,
                            ),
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
              {planning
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
                !plan || generating || generationIssue?.retryable === false
              }
              type="submit"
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
      <label key={key}>
        <span>{label}</span>
        <input
          type="number"
          ref={key === focusField ? focusedInput : undefined}
          inputMode={step === 1 ? "numeric" : "decimal"}
          min={min}
          max={max}
          step={step}
          value={draft[key]}
          {...fieldError(`/${key}`)}
          onChange={(event) => {
            const value = event.currentTarget.value;
            edit((previous) => ({ ...previous, [key]: value }));
          }}
        />
      </label>
    );
  }
}
