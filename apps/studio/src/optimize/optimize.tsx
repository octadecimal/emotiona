import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Ref } from "react";
import {
  createServiceClient,
  PAYOUTS,
  ServiceError,
  ServiceNetworkError,
} from "../targets/service";
import type {
  OddsSearch,
  Run,
  RunSpec,
  SearchSpec,
  ServiceTransport,
} from "../targets/service";
import { FitnessChart } from "./fitness-chart";
import { variantThresholds } from "./study";
import "./optimize.css";

const count = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const change = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
  signDisplay: "exceptZero",
});

type RequestState<T> =
  | { status: "pending" }
  | { status: "failed"; message: string }
  | { status: "ready"; data: T };

interface OptimizeProps {
  readonly spec: RunSpec;
  readonly result: Run;
  readonly transport: ServiceTransport;
  readonly onBack?: () => void;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly onGenerated: (spec: RunSpec, result: Run) => void;
  readonly active?: boolean;
  readonly guide?: SearchGuide | undefined;
}

interface SearchGuide {
  readonly phase: "hold" | "play" | "best";
  readonly cached: OddsSearch | null;
  readonly cache: (result: OddsSearch) => void;
}

function messageFor(error: unknown, fallback: string) {
  return error instanceof ServiceError || error instanceof ServiceNetworkError
    ? error.message
    : fallback;
}

export function Optimize({
  spec,
  result,
  transport,
  onBack,
  headingRef,
  onGenerated,
  active = true,
  guide,
}: OptimizeProps) {
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [cached] = useState(guide?.cached);
  const [request, setRequest] = useState<RequestState<OddsSearch>>(
    cached ? { status: "ready", data: cached } : { status: "pending" },
  );
  const storeSearch = useEffectEvent((result: OddsSearch) =>
    guide?.cache(result),
  );
  const [attempt, setAttempt] = useState(0);
  const quotas = result.plan.quotas;
  const missing = spec.poolSize - result.retained.count;
  const searchSpec = useMemo<SearchSpec>(
    () => ({
      ...spec,
      quotas: { mode: "fixed", counts: quotas },
    }),
    [quotas, spec],
  );

  const focusHeading = useEffectEvent(() => {
    if (!guide && active && !headingRef) heading.current?.focus();
  });
  useEffect(() => focusHeading(), []);

  useEffect(() => {
    if (cached) return;
    const controller = new AbortController();
    const { signal } = controller;
    // Let an immediate unmount (including the Strict Mode effect check) cancel
    // before contacting the service.
    queueMicrotask(() => {
      if (signal.aborted) return;
      void createServiceClient(transport)
        .search(searchSpec, signal)
        .then(
          (data) => {
            if (!signal.aborted) {
              storeSearch(data);
              setRequest({ status: "ready", data });
            }
          },
          (error: unknown) => {
            if (!signal.aborted)
              setRequest({
                status: "failed",
                message: messageFor(
                  error,
                  "The search response was invalid. Retry the experiment.",
                ),
              });
          },
        );
    });
    return () => controller.abort();
  }, [attempt, cached, searchSpec, transport]);

  return (
    <section className="optimize-view" aria-labelledby={title}>
      <div className="optimize-panel optimize-intro">
        <div className="optimize-intro-heading">
          <h2 id={title} ref={headingRef ?? heading} tabIndex={-1}>
            Test changed odds
          </h2>
          {onBack && (
            <button
              type="button"
              className="button button-secondary"
              onClick={onBack}
            >
              Back to source run
            </button>
          )}
        </div>
        <p>
          {missing > 0 ? (
            <>
              <strong>
                {count.format(missing)} {missing === 1 ? "seed" : "seeds"}{" "}
                missing.
              </strong>{" "}
              Change which payouts the generator produces to supply the fixed
              quotas.
            </>
          ) : (
            "The source run filled its quotas. Test whether changing the generator odds could fill them in fewer draws."
          )}
        </p>
        <p className="optimize-fixed">
          {count.format(spec.budget)} draw budget ·{" "}
          {count.format(spec.poolSize)} retained target · Seed{" "}
          {count.format(spec.seed)} · {spec.rtpPercent}% RTP · {spec.hitPercent}
          % hits · <span>{spec.volatility}</span> volatility
        </p>
        <details className="optimize-method">
          <summary>How the search works</summary>
          <p>
            Each generation selects the best odds from the previous one, mixes
            them and mutates some probabilities. The seed, budget, pool size,
            targets and bucket quotas stay fixed.
          </p>
          <p>
            Supply efficiency is the pool size divided by the unrounded draw
            estimate. Odds proportional to the quotas give the theoretical best
            estimate of {count.format(spec.poolSize)} draws. A better estimate
            can still produce a shortage or take more draws to fill.
          </p>
        </details>
        {request.status === "pending" && (
          <p role="status">Searching candidate odds…</p>
        )}
        {request.status === "failed" && (
          <div className="optimize-error">
            <p role="alert">{request.message}</p>
            <button
              type="button"
              className="button button-primary"
              data-tour-action="retry-search"
              onClick={() => {
                setRequest({ status: "pending" });
                setAttempt((current) => current + 1);
              }}
            >
              Retry experiment
            </button>
          </div>
        )}
      </div>
      {request.status === "ready" && (
        <SearchResults
          search={request.data}
          spec={searchSpec}
          result={result}
          transport={transport}
          onGenerated={onGenerated}
          active={active}
          guidedPhase={guide?.phase}
        />
      )}
    </section>
  );
}

function SearchResults({
  search,
  spec,
  result,
  transport,
  onGenerated,
  active,
  guidedPhase,
}: {
  search: OddsSearch;
  spec: SearchSpec;
  result: Run;
  transport: ServiceTransport;
  onGenerated: OptimizeProps["onGenerated"];
  active: boolean;
  guidedPhase: SearchGuide["phase"] | undefined;
}) {
  const fitnessTitle = useId();
  const oddsTitle = useId();
  const lastGeneration = search.selected.generation;
  const [reduced] = useState(
    () =>
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );
  const [index, setIndex] = useState(
    reduced || guidedPhase === "best" ? lastGeneration : 0,
  );
  const [playing, setPlaying] = useState(!reduced);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const request = useRef<AbortController | null>(null);
  const selected = search.generations[index] ?? search.selected;
  const { candidate } = selected;
  // While the workspace is hidden behind another page, the generation
  // interval pauses and resumes where it stopped.
  const advancing =
    active &&
    playing &&
    index < lastGeneration &&
    (guidedPhase === undefined || guidedPhase === "play");
  const atBest = index === lastGeneration;
  const originalEstimate = BigInt(result.plan.estimatedDraws);
  const estimate = BigInt(candidate.estimatedDraws);
  const savings = originalEstimate - estimate;

  useEffect(() => {
    if (!advancing) return;
    const timer = window.setInterval(() => {
      setIndex((current) => Math.min(current + 1, lastGeneration));
    }, 260);
    return () => window.clearInterval(timer);
  }, [advancing, lastGeneration]);

  useEffect(() => {
    if (guidedPhase === "best" || reduced) setIndex(lastGeneration);
    else if (guidedPhase === "hold") setIndex(0);
  }, [guidedPhase, lastGeneration, reduced]);

  useLayoutEffect(() => () => request.current?.abort(), []);

  function select(generation: number) {
    setPlaying(false);
    setIndex(generation);
    setGenerationError(null);
  }

  async function generateVariant() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPlaying(false);
    setGenerating(true);
    setGenerationError(null);
    const variant = { ...spec, thresholds: variantThresholds(spec, selected) };
    try {
      const run = await createServiceClient(transport).generate(
        variant,
        controller.signal,
      );
      if (!controller.signal.aborted) onGenerated(variant, run);
    } catch (error) {
      if (!controller.signal.aborted) {
        setGenerationError(
          messageFor(
            error,
            "The variant response was invalid. Retry generation.",
          ),
        );
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setGenerating(false);
    }
  }

  return (
    <>
      <div className="optimize-results">
        <section className="optimize-panel" aria-labelledby={fitnessTitle}>
          <div className="optimize-fitness-heading">
            <h3 id={fitnessTitle}>Supply fitness</h3>
            <p>
              Generation{" "}
              <strong>
                {index} / {lastGeneration}
              </strong>
            </p>
          </div>
          <dl className="optimize-metrics">
            <div>
              <dt>Estimated draws</dt>
              <dd>{count.format(estimate)}</dd>
            </div>
            <div>
              <dt>Original estimate</dt>
              <dd>{count.format(originalEstimate)}</dd>
            </div>
            <div>
              <dt>Supply efficiency</dt>
              <dd>{percent.format(candidate.score)}</dd>
            </div>
          </dl>
          <FitnessChart
            history={search.generations.slice(0, index + 1)}
            maxGeneration={lastGeneration}
          />
          <label className="optimize-scrubber">
            <span>Select generation</span>
            <input
              type="range"
              min={0}
              max={lastGeneration}
              value={index}
              disabled={generating}
              aria-valuetext={`Generation ${index} of ${lastGeneration}, ${count.format(estimate)} estimated draws`}
              onChange={(event) => select(event.currentTarget.valueAsNumber)}
            />
          </label>
          <div className="optimize-controls">
            {!reduced && (
              <button
                type="button"
                className="button button-secondary"
                disabled={generating}
                onClick={() => {
                  if (atBest) select(0);
                  setPlaying(!advancing);
                }}
              >
                {atBest ? "Replay search" : advancing ? "Pause" : "Resume"}
              </button>
            )}
            {(!reduced || !atBest) && (
              <button
                type="button"
                className="button button-quiet"
                disabled={generating || atBest}
                onClick={() => select(lastGeneration)}
              >
                Skip to best
              </button>
            )}
          </div>
        </section>
        <section className="optimize-panel" aria-labelledby={oddsTitle}>
          <h3 id={oddsTitle}>Candidate odds</h3>
          <table className="optimize-odds" aria-labelledby={oddsTitle}>
            <thead>
              <tr>
                <th scope="col">Payout</th>
                <th scope="col">Original</th>
                <th scope="col">Selected</th>
                <th scope="col">Change (pp)</th>
              </tr>
            </thead>
            <tbody>
              {PAYOUTS.map((payout, bucket) => {
                const original =
                  (spec.thresholds[bucket] ?? 0) -
                  (spec.thresholds[bucket - 1] ?? 0);
                const probability =
                  (candidate.thresholds[bucket] ?? 0) -
                  (candidate.thresholds[bucket - 1] ?? 0);
                const difference = 100 * (probability - original);
                return (
                  <tr key={payout}>
                    <th scope="row">{payout}×</th>
                    <td>{percent.format(original)}</td>
                    <td>{percent.format(probability)}</td>
                    <td>{change.format(difference)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>
      <footer className="optimize-panel optimize-footer">
        <div>
          <h3>Measure actual fill</h3>
          <p>
            {savings > 0n && `${count.format(savings)} fewer estimated draws. `}
            Generate a separate run with generation {index} odds over all{" "}
            {count.format(spec.budget)} draws to measure fill.
          </p>
          {generationError && (
            <p role="alert" className="optimize-error">
              {generationError}
            </p>
          )}
        </div>
        <button
          type="button"
          className="button button-primary"
          disabled={generating}
          onClick={() => void generateVariant()}
          data-tour-action="generate-variant"
        >
          {generating
            ? "Generating variant…"
            : generationError
              ? "Retry generation"
              : "Generate variant"}
        </button>
      </footer>
    </>
  );
}
