import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { Ref } from "react";
import { count, percent, shareLabel, times } from "../overview/format";
import { CrossModelComparison } from "../symbols/compare/cross-model-comparison";
import { isSymbolComparisonRun } from "../symbols/compare/cross-model-service";
import type {
  ComparisonRun,
  CrossModelRequest,
} from "../symbols/compare/cross-model-service";
import type {
  CompareRunInput,
  Metrics,
  MetricsDelta,
  Run,
  RunComparison,
} from "../targets/service";
import { bucketLabels } from "../targets/targets-sheet";
import type { ReelWorkspaceRun, WorkspaceRun } from "../workspace";
import { ReelComparison } from "../reels/workspace/compare-view";
import type { HistoryRun } from "../reels/workspace/comparison";
import type { ReelWorkspaceClient } from "../reels/workspace/service";
import { loadedChoice } from "../games/run-catalog";
import type { RunChoice } from "../games/run-catalog";
import { TablePanel } from "./table-panel";
import "./compare.css";

const signedInteger = new Intl.NumberFormat("en-US", {
  signDisplay: "exceptZero",
});
const signedDecimal = new Intl.NumberFormat("en-US", {
  signDisplay: "exceptZero",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const overlapRate = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

const signedCount = (value: number) => signedInteger.format(value);
const delta = (value: number | null, unit: string) =>
  value === null ? "Unavailable" : `${signedDecimal.format(value)}${unit}`;

type RunEntry = ComparisonRun | ReelWorkspaceRun;

interface CompareProps {
  readonly active: RunEntry;
  readonly runs: readonly RunEntry[];
  readonly focusOnMount?: boolean;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly catalog?: readonly RunChoice[] | undefined;
  readonly loadRun?:
    ((id: string, signal: AbortSignal) => Promise<RunEntry | null>) | undefined;
  readonly reelClient?: ReelWorkspaceClient;
  readonly gameTitle?: string;
  readonly crossModelRequest: CrossModelRequest;
  readonly request: (
    active: CompareRunInput,
    baseline: CompareRunInput,
    results: { readonly active: Run; readonly baseline: Run },
    signal: AbortSignal,
  ) => Promise<RunComparison>;
}

function label(
  { ordinal, budget, swapCount, sourceRunId, variant, symbol, reel }: RunChoice,
  showModel: boolean,
  source = false,
): string {
  const labels = [`Run ${ordinal}`];
  if (showModel)
    labels.push(reel ? "Reel strips" : symbol ? "Symbols" : "Fixed payouts");
  labels.push(budget === null ? "Unavailable" : `${count(budget)} draws`);
  if (swapCount) labels.push("Edited");
  if (source) labels.push("Source run");
  else if (variant ?? sourceRunId !== undefined)
    labels.push(
      reel ? "Strip variant" : symbol ? "Symbol variant" : "Odds variant",
    );
  return labels.join(" · ");
}

export function Compare({
  active,
  runs,
  request,
  catalog,
  loadRun,
  crossModelRequest,
  reelClient,
  gameTitle = "",
  focusOnMount = true,
  headingRef,
}: CompareProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useId();
  const hint = useId();
  const [selected, setSelected] = useState<string>();
  const loaded = new Map(runs.map((run) => [run.id, run]));
  const choices =
    catalog ??
    runs.flatMap((run, index) =>
      run.gameId === active.gameId ? [loadedChoice(run, index + 1)] : [],
    );
  const alternatives = choices.filter(({ id, budget }) => {
    if (id === active.id || budget === null) return false;
    const run = loaded.get(id);
    return run ? run.gameId === active.gameId : Boolean(loadRun);
  });
  const source = alternatives.find(({ id }) => id === active.sourceRunId);
  const baseline = alternatives.find(({ id }) => id === selected) ?? source;
  const activeChoice = choices.find(({ id }) => id === active.id);
  const baselineId = baseline?.id;
  const baselineRun = baselineId ? loaded.get(baselineId) : undefined;
  const showModel =
    "model" in active ||
    alternatives.some(({ reel, symbol }) => reel || symbol);
  const activeLabel = label(activeChoice ?? loadedChoice(active, 1), showModel);
  const reelPair =
    baselineRun &&
    (("model" in active && active.model === "Reel strips") ||
      ("model" in baselineRun && baselineRun.model === "Reel strips"));
  const [failed, setFailed] = useState<{
    readonly id: string;
    readonly message: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  const hydrate = useEffectEvent((id: string, signal: AbortSignal) =>
    loadRun?.(id, signal),
  );
  useEffect(() => {
    if (!baselineId || baselineRun) return;
    const abort = new AbortController();
    queueMicrotask(() => {
      if (abort.signal.aborted) return;
      void hydrate(baselineId, abort.signal)?.then(
        (run) => {
          if (
            !abort.signal.aborted &&
            (run?.id !== baselineId || run.gameId !== active.gameId)
          )
            setFailed({
              id: baselineId,
              message: "This baseline run is unavailable.",
            });
        },
        (error: unknown) => {
          if (!abort.signal.aborted)
            setFailed({
              id: baselineId,
              message:
                error instanceof Error
                  ? error.message
                  : "Could not restore the baseline.",
            });
        },
      );
    });
    return () => abort.abort();
  }, [active.gameId, baselineId, baselineRun, attempt]);

  useEffect(() => {
    if (focusOnMount) heading.current?.focus();
  }, [focusOnMount]);

  if (alternatives.length === 0) return null;

  return (
    <section className="compare-view" aria-labelledby={title}>
      <header className="compare-panel compare-header">
        <div>
          <h2 id={title} tabIndex={-1} ref={headingRef ?? heading}>
            Compare runs
          </h2>
          <p>
            <span>Active run</span> {activeLabel}
          </p>
          <p className="compare-direction">Change = active − baseline</p>
        </div>
        <label className="compare-picker">
          <span>Baseline run</span>
          <select
            value={baselineId ?? ""}
            aria-describedby={baseline ? undefined : hint}
            onChange={(event) => {
              setFailed(undefined);
              setSelected(event.currentTarget.value);
            }}
          >
            {!source && (
              <option value="" disabled>
                Choose a baseline
              </option>
            )}
            {alternatives.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {label(choice, showModel, choice.id === active.sourceRunId)}
              </option>
            ))}
          </select>
        </label>
      </header>
      {baselineRun ? (
        reelPair && reelClient ? (
          <ReelComparison
            active={asHistoryRun(active, activeLabel, gameTitle)}
            baseline={asHistoryRun(
              baselineRun,
              baseline ? label(baseline, showModel) : baselineRun.id,
              gameTitle,
            )}
            client={reelClient}
          />
        ) : !("model" in active && active.model === "Reel strips") &&
          !("model" in baselineRun && baselineRun.model === "Reel strips") ? (
          <SelectedComparison
            key={JSON.stringify([
              active.id,
              active.edit?.fingerprint ?? "",
              baselineRun.id,
              baselineRun.edit?.fingerprint ?? "",
            ])}
            active={active}
            baseline={baselineRun}
            request={request}
            crossModelRequest={crossModelRequest}
          />
        ) : null
      ) : baseline ? (
        failed?.id === baseline.id ? (
          <div className="compare-panel compare-error">
            <p role="alert">{failed.message}</p>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setFailed(undefined);
                setAttempt((value) => value + 1);
              }}
            >
              Retry restore
            </button>
          </div>
        ) : (
          <p role="status" className="compare-panel">
            Restoring baseline…
          </p>
        )
      ) : (
        <p className="compare-panel" id={hint}>
          Choose another run from this game to start comparing.
        </p>
      )}
    </section>
  );
}

function asHistoryRun(
  run: RunEntry,
  label: string,
  gameTitle: string,
): HistoryRun {
  const presentation = { label, gameTitle };
  if (!("model" in run))
    return {
      ...run,
      ...presentation,
      apiVersion: 1,
      run: run.result,
      ...(run.edit && { editedSeeds: run.edit.shuffledSeeds }),
    };
  if (run.model === "Symbols")
    return {
      ...run,
      ...presentation,
      apiVersion: 2,
      ...(run.edit && { editedSeeds: run.edit.shuffledSeeds }),
    };
  return { ...run, ...presentation, apiVersion: 3 };
}

function SelectedComparison({
  active,
  baseline,
  request,
  crossModelRequest,
}: Pick<CompareProps, "request" | "crossModelRequest"> & {
  active: ComparisonRun;
  baseline: ComparisonRun;
}) {
  return isSymbolComparisonRun(active) || isSymbolComparisonRun(baseline) ? (
    <CrossModelComparison
      active={active}
      baseline={baseline}
      request={crossModelRequest}
    />
  ) : (
    <ComparisonResult active={active} baseline={baseline} request={request} />
  );
}

type ResultState =
  | { readonly status: "pending" }
  | { readonly status: "ready"; readonly result: RunComparison }
  | { readonly status: "failed"; readonly message: string };

function ComparisonResult({
  active,
  baseline,
  request,
}: {
  active: WorkspaceRun;
  baseline: WorkspaceRun;
  request: CompareProps["request"];
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ResultState>({ status: "pending" });

  useEffect(() => {
    const controller = new AbortController();
    const input = ({ gameId, spec, swaps }: WorkspaceRun) => ({
      gameId,
      spec,
      swaps: swaps ?? [],
    });
    async function load() {
      try {
        const result = await request(
          input(active),
          input(baseline),
          { active: active.result, baseline: baseline.result },
          controller.signal,
        );
        if (!controller.signal.aborted) setState({ status: "ready", result });
      } catch (error) {
        if (!controller.signal.aborted)
          setState({
            status: "failed",
            message:
              error instanceof Error
                ? error.message
                : "The comparison failed. Try again.",
          });
      }
    }
    // Strict Mode's initial effect cleanup can abort before the request starts.
    queueMicrotask(() => {
      if (!controller.signal.aborted) void load();
    });
    return () => controller.abort();
  }, [active, baseline, request, attempt]);

  if (state.status === "pending")
    return (
      <p role="status" className="compare-panel">
        Comparing runs…
      </p>
    );
  if (state.status === "failed")
    return (
      <div className="compare-panel compare-error">
        <p role="alert">{state.message}</p>
        <button
          type="button"
          className="button button-secondary"
          data-tour-action="retry-compare"
          onClick={() => {
            setState({ status: "pending" });
            setAttempt(attempt + 1);
          }}
        >
          Retry comparison
        </button>
      </div>
    );

  const { result } = state;
  return (
    <>
      <div className="compare-summary" role="group" aria-label="Key results">
        <FillSummary name="Active" supply={result.active} />
        <FillSummary name="Baseline" supply={result.baseline} />
        <dl className="compare-panel compare-stat compare-retained">
          <dt>Shared retained seeds</dt>
          <dd className="compare-stat-value">
            {result.sharedSeedPercent === null
              ? "Unavailable"
              : `${overlapRate.format(result.sharedSeedPercent)}%`}
          </dd>
          <dd>
            {count(result.sharedSeedCount)} of{" "}
            {count(active.result.retained.count)} active retained seeds
          </dd>
        </dl>
        <dl className="compare-panel compare-stat compare-candidates">
          <dt>Candidate RTP change</dt>
          <dd className="compare-stat-value">
            {delta(result.candidates.rtpPp, " pp")}
          </dd>
          <dd>
            {percent(baseline.result.candidates.rtpPercent)} →{" "}
            {percent(active.result.candidates.rtpPercent)}
          </dd>
        </dl>
      </div>
      <div className="compare-pair">
        <MetricsTable
          title="Candidates"
          active={active.result.candidates}
          baseline={baseline.result.candidates}
          change={result.candidates}
        />
        <MetricsTable
          title="Retained"
          active={active.result.retained}
          baseline={baseline.result.retained}
          change={result.retained}
        />
      </div>
      <InputComparison active={active} baseline={baseline} />
      <div className="compare-pair">
        <TablePanel
          title="Generator odds"
          columns={["Bucket", "Active", "Baseline", "Change"]}
          rows={bucketLabels.map((bucket, index) => {
            const probability = (run: WorkspaceRun) =>
              100 *
              (run.spec.thresholds[index]! -
                (run.spec.thresholds[index - 1] ?? 0));
            const current = probability(active);
            const previous = probability(baseline);
            return [
              bucket,
              shareLabel(current),
              shareLabel(previous),
              delta(current - previous, " pp"),
            ];
          })}
        />
        <TablePanel
          title="Quotas and supply"
          columns={[
            "Bucket",
            "Active quota",
            "Baseline quota",
            "Active supply",
            "Baseline supply",
          ]}
          description="Supply is the number of candidates above (+) or below (−) each run’s own quota."
          rows={bucketLabels.map((bucket, index) => [
            bucket,
            count(active.result.plan.quotas[index]!),
            count(baseline.result.plan.quotas[index]!),
            signedCount(result.active.candidateSupply[index]!),
            signedCount(result.baseline.candidateSupply[index]!),
          ])}
        />
      </div>
    </>
  );
}

function FillSummary({
  name,
  supply,
}: {
  name: string;
  supply: RunComparison["active"];
}) {
  return (
    <dl className="compare-panel compare-stat">
      <dt>{name} observed fill</dt>
      <dd
        className={`compare-stat-value ${supply.shortage ? "compare-shortage" : "compare-retained"}`}
      >
        {supply.lastFillAt === null
          ? "Never filled"
          : `Draw ${count(supply.lastFillAt)}`}
      </dd>
      <dd>
        {supply.shortage === 0
          ? "All quotas filled"
          : `${count(supply.shortage)} ${supply.shortage === 1 ? "seed" : "seeds"} short`}
      </dd>
      <dd className="compare-estimate">
        Estimated draws <strong>{count(BigInt(supply.estimatedDraws))}</strong>
      </dd>
    </dl>
  );
}

function MetricsTable({
  title,
  active,
  baseline,
  change,
}: {
  title: "Candidates" | "Retained";
  active: Metrics;
  baseline: Metrics;
  change: MetricsDelta;
}) {
  return (
    <TablePanel
      title={title}
      columns={["Metric", "Active", "Baseline", "Change"]}
      className={
        title === "Candidates" ? "compare-candidates" : "compare-retained"
      }
      rows={[
        [
          "Count",
          count(active.count),
          count(baseline.count),
          signedCount(change.count),
        ],
        [
          "RTP",
          percent(active.rtpPercent),
          percent(baseline.rtpPercent),
          delta(change.rtpPp, " pp"),
        ],
        [
          "Hit rate",
          percent(active.hitPercent),
          percent(baseline.hitPercent),
          delta(change.hitPp, " pp"),
        ],
        [
          "Volatility (σ)",
          times(active.sigma),
          times(baseline.sigma),
          delta(change.sigma, "×"),
        ],
      ]}
    />
  );
}

function InputComparison({
  active,
  baseline,
}: {
  active: WorkspaceRun;
  baseline: WorkspaceRun;
}) {
  const current = active.spec;
  const previous = baseline.spec;
  const descriptions: readonly [string, string, string][] = [
    ["Starting seed", count(current.seed), count(previous.seed)],
    ["Candidate budget", count(current.budget), count(previous.budget)],
    ["Retained pool size", count(current.poolSize), count(previous.poolSize)],
    ["Target RTP", `${current.rtpPercent}%`, `${previous.rtpPercent}%`],
    ["Target hit rate", `${current.hitPercent}%`, `${previous.hitPercent}%`],
    [
      "Volatility profile",
      profile(current.volatility),
      profile(previous.volatility),
    ],
    [
      "Quota method",
      current.quotas.mode === "fixed" ? "Explicit" : "Fitted",
      previous.quotas.mode === "fixed" ? "Explicit" : "Fitted",
    ],
  ];
  const changed = descriptions.filter(
    ([, value, baselineValue]) => value !== baselineValue,
  );
  return changed.length ? (
    <TablePanel
      title="Changed settings"
      columns={["Setting", "Active", "Baseline"]}
      rows={changed}
    />
  ) : null;
}

function profile(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
