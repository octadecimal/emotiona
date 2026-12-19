import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Ref } from "react";
import { useReducedMotion } from "../../preferences/motion";
import type { SymbolClient, SubmittedSymbolRun } from "../client";
import type { SymbolPlan, SymbolRunSpec } from "../types";
import { payoutLabel } from "../editor/forecast-panel";
import { RetryCalculation } from "../editor/retry-calculation";
import { calculationFailure, useProjection } from "../editor/use-projection";
import { requireContract } from "../errors";
import { parseFraction } from "../exact";
import { modelWithWeights, planSupplyScore } from "./contract";
import type { SymbolSearchEstimate, SymbolSearchResult } from "./types";
import "../../optimize/optimize.css";
import "./symbol-search.css";

const count = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 3,
});

interface SymbolSearchProps {
  readonly client: SymbolClient;
  readonly spec: SymbolRunSpec;
  readonly plan: SymbolPlan;
  readonly retainedCount: number;
  readonly active: boolean;
  readonly onBack?: () => void;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly onGenerated: (variant: SubmittedSymbolRun) => void;
}

export function SymbolSearch({
  client,
  spec,
  plan,
  retainedCount,
  active,
  onBack,
  headingRef,
  onGenerated,
}: SymbolSearchProps) {
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const missing = spec.poolSize - retainedCount;
  const search = useProjection(
    "search",
    spec,
    (signal) => client.search(spec, plan, signal),
    false,
  );

  useLayoutEffect(() => {
    if (!headingRef) heading.current?.focus();
  }, [headingRef]);

  return (
    <section className="optimize-view symbol-search" aria-labelledby={title}>
      <div className="optimize-panel optimize-intro">
        <div className="optimize-intro-heading">
          <h2 id={title} ref={headingRef ?? heading} tabIndex={-1}>
            Search symbol frequencies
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
          {missing > 0 && (
            <>
              <strong>
                {count.format(missing)} {missing === 1 ? "seed" : "seeds"}{" "}
                missing.
              </strong>{" "}
            </>
          )}
          Test whether changing symbol weights can fill the same quotas in fewer
          draws.
        </p>
        <p className="optimize-fixed">
          {count.format(spec.budget)} draw budget ·{" "}
          {count.format(spec.poolSize)} retained target · Seed{" "}
          {count.format(spec.seed)} · {spec.rtpMicros / 1_000_000}% RTP ·{" "}
          {spec.hitMicros / 1_000_000}% hits · <span>{spec.volatility}</span>{" "}
          volatility
        </p>
        <p>
          Only symbol weights change. The grid, rules, awards, seed, budget,
          pool size, targets, payout quotas and target σ stay fixed.
        </p>
        <details className="optimize-method">
          <summary>How the search works</summary>
          <p>
            The search raises or lowers one weight at a time by about 10%. Each
            candidate is ranked by the payout expected to take the most draws to
            fill. The best three supported trials are rechecked using the
            ordinary forecast.
          </p>
          <p>
            Exact forecasts enumerate outcomes. For estimated forecasts,
            competing trials share a 25,000-grid sample stream and finalists use
            the ordinary 100,000-grid forecast. An estimate can differ from
            actual fill.
          </p>
        </details>
        {search.pending && <p role="status">Searching symbol weights…</p>}
        {search.error && (
          <p className="optimize-error" role="alert">
            {search.error}
          </p>
        )}
        {search.retryAt !== undefined && (
          <RetryCalculation
            key={search.retryAt}
            at={search.retryAt}
            onRetry={search.retry}
          >
            Retry search
          </RetryCalculation>
        )}
      </div>
      {search.value && (
        <SearchSteps
          active={active}
          client={client}
          spec={spec}
          targetVariance={plan.targetVariance}
          result={search.value}
          onGenerated={onGenerated}
        />
      )}
    </section>
  );
}

function SearchSteps({
  active,
  client,
  spec,
  targetVariance,
  result,
  onGenerated,
}: Pick<SymbolSearchProps, "active" | "client" | "spec" | "onGenerated"> & {
  result: SymbolSearchResult;
  targetVariance: string;
}) {
  const supply = useId();
  const weights = useId();
  const reducedMotion = useReducedMotion();
  const steps = useMemo(
    () => [
      { index: 0, estimate: result.source },
      ...result.finalists
        .flatMap(({ index, estimate }) =>
          estimate ? [{ index, estimate }] : [],
        )
        .sort((a, b) => a.index - b.index),
    ],
    [result],
  );
  const [index, setIndex] = useState(reducedMotion ? result.selected.index : 0);
  const [playing, setPlaying] = useState(!reducedMotion && steps.length > 1);
  const [failure, setFailure] =
    useState<ReturnType<typeof calculationFailure>>();
  const [generating, setGenerating] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const selected =
    steps.find((step) => step.index === index) ?? result.selected;
  const { estimate } = selected;
  const sourceDraws = BigInt(result.source.estimatedDraws);
  const difference = sourceDraws - BigInt(estimate.estimatedDraws);

  useEffect(() => {
    if (!reducedMotion) return;
    setPlaying(false);
    setIndex(result.selected.index);
  }, [reducedMotion, result.selected.index]);

  useEffect(() => {
    if (!playing || !active) return;
    const next = steps[steps.findIndex((step) => step.index === index) + 1];
    const timer = window.setTimeout(() => {
      if (next) setIndex(next.index);
      else {
        setIndex(result.selected.index);
        setPlaying(false);
      }
    }, 750);
    return () => window.clearTimeout(timer);
  }, [active, index, playing, result.selected.index, steps]);

  useLayoutEffect(() => () => pending.current?.abort(), []);

  function choose(next: number) {
    if (pending.current) return;
    setPlaying(false);
    setIndex(next);
  }

  async function generateVariant() {
    if (playing || pending.current || (failure && Date.now() < failure.retryAt))
      return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setPlaying(false);
    setGenerating(true);
    setFailure(undefined);
    try {
      const base = result.selected.spec;
      const plan = await client.plan(
        {
          ...base,
          model: modelWithWeights(spec.model, estimate.weights),
        },
        signal,
      );
      requireContract(
        plan.plan.estimatedDraws === estimate.estimatedDraws &&
          plan.plan.limitingKey === estimate.limitingKey &&
          planSupplyScore(plan.plan) === estimate.score &&
          plan.plan.targetVariance === targetVariance,
        "/plan",
        "The variant plan differs from the selected forecast or frozen target σ.",
      );
      const variant = await client.generate(plan, signal);
      if (!signal.aborted) onGenerated(variant);
    } catch (error) {
      if (!signal.aborted) setFailure(calculationFailure(error));
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!signal.aborted) setGenerating(false);
    }
  }

  return (
    <>
      {result.selected.index === 0 && (
        <p className="optimize-panel" role="status">
          The source remains best. No rechecked weight change improved the
          supply estimate.
        </p>
      )}
      <div className="optimize-results">
        <section className="optimize-panel" aria-labelledby={supply}>
          <div className="optimize-fitness-heading">
            <h3 id={supply}>Supply fitness</h3>
            <p>
              {estimate.method === "exact"
                ? "Exact forecast"
                : "Estimated · 100,000 grids"}
            </p>
          </div>
          <dl className="optimize-metrics">
            <div>
              <dt>Estimated draws</dt>
              <dd>{count.format(BigInt(estimate.estimatedDraws))}</dd>
            </div>
            <div>
              <dt>Source estimate</dt>
              <dd>{count.format(sourceDraws)}</dd>
            </div>
            <div>
              <dt>Limiting payout</dt>
              <dd>{payoutLabel(estimate.limitingKey)}</dd>
            </div>
            <div>
              <dt>Supply efficiency</dt>
              <dd>{efficiency(estimate)}</dd>
            </div>
          </dl>
          <p>
            {result.trials.length} trials · {steps.length - 1} selectable
            alternatives
          </p>
          <label className="optimize-scrubber">
            <span>Select step</span>
            <select
              value={selected.index}
              disabled={generating}
              onChange={(event) => choose(Number(event.currentTarget.value))}
            >
              {steps.map(({ index: step }) => (
                <option key={step} value={step}>
                  {step === 0 ? "Source weights" : "Trial " + step}
                  {step === result.selected.index ? " (best)" : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="optimize-controls">
            {steps.length > 1 && (
              <button
                type="button"
                className="button button-secondary"
                disabled={generating || Boolean(failure)}
                onClick={() => {
                  if (!playing && index === steps.at(-1)?.index) setIndex(0);
                  setPlaying(!playing);
                }}
              >
                {playing ? "Pause" : "Resume"}
              </button>
            )}
            <button
              type="button"
              className="button button-quiet"
              disabled={
                generating ||
                (selected.index === result.selected.index && !playing)
              }
              onClick={() => choose(result.selected.index)}
            >
              Skip to best
            </button>
          </div>
        </section>
        <section className="optimize-panel" aria-labelledby={weights}>
          <h3 id={weights}>Symbol weights</h3>
          <table className="optimize-odds" aria-labelledby={weights}>
            <thead>
              <tr>
                <th scope="col">Symbol</th>
                <th scope="col">Source</th>
                <th scope="col">Selected</th>
                <th scope="col">Change</th>
              </tr>
            </thead>
            <tbody>
              {spec.model.symbols.map(({ id, name, weight }) => {
                const next =
                  estimate.weights.find((symbol) => symbol.id === id)?.weight ??
                  weight;
                const delta = next - weight;
                return (
                  <tr key={id}>
                    <th scope="row">{name}</th>
                    <td>{count.format(weight)}</td>
                    <td>{count.format(next)}</td>
                    <td>
                      {delta > 0
                        ? "+" + count.format(delta)
                        : count.format(delta)}
                    </td>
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
            {difference > 0n
              ? `${count.format(difference)} fewer estimated draws. `
              : difference < 0n
                ? `${count.format(-difference)} more estimated draws. `
                : "Same estimated draw count. "}
            A separate run uses these weights over the full{" "}
            {count.format(spec.budget)}-draw budget.
          </p>
          {playing && <p>Pause or select a step before generating.</p>}
          {failure && (
            <p role="alert" className="optimize-error">
              {failure.message}
            </p>
          )}
        </div>
        {failure ? (
          <RetryCalculation
            key={failure.retryAt}
            at={failure.retryAt}
            onRetry={() => void generateVariant()}
          >
            Retry generation
          </RetryCalculation>
        ) : (
          <button
            type="button"
            className="button button-primary"
            disabled={generating || playing}
            onClick={() => void generateVariant()}
          >
            {generating ? "Generating variant…" : "Generate separate variant"}
          </button>
        )}
      </footer>
    </>
  );
}

function efficiency(estimate: SymbolSearchEstimate) {
  const { numerator, denominator } = parseFraction(estimate.score);
  const rounded = (numerator * 200_000n + denominator) / (2n * denominator);
  return percent.format(Number(rounded) / 100_000);
}
