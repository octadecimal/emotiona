import { useLayoutEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { REEL_MODEL } from "../../games/client";
import type { AppendRun } from "../../games/client";
import { percent } from "../draft/forecast-view";
import type { ReelRunSpec, ReelSwap } from "../draft/wire";
import type {
  ArrangementRequest,
  ArrangementResult,
  ArrangementSwap,
  SearchEstimate,
  SearchStep,
} from "./types";
import "../draft/reel-draft.css";
import "./arrangement-search.css";

export interface ArrangementSource {
  readonly runId: string;
  readonly label: string;
  readonly spec: ReelRunSpec;
  readonly swaps: readonly ReelSwap[];
}

export type ArrangementVariant = Extract<
  AppendRun,
  { readonly model: "reels"; readonly origin: "variant" }
>;

export interface ArrangementSearchProps {
  readonly source: ArrangementSource;
  readonly search: (
    request: ArrangementRequest,
    signal: AbortSignal,
  ) => Promise<ArrangementResult>;
  readonly onGenerate: (
    append: ArrangementVariant,
    signal: AbortSignal,
  ) => Promise<void>;
}

const number = new Intl.NumberFormat();
const asCount = (value: string | number) => number.format(BigInt(value));

function swapLabel({ reel, from, to }: ArrangementSwap) {
  return `Reel ${reel + 1}, stops ${from + 1} and ${to + 1}`;
}

function SupplyDetails({ estimate }: { estimate: SearchEstimate }) {
  return (
    <>
      <dl className="arrangement-facts">
        <div>
          <dt>Limiting return</dt>
          <dd>{estimate.limitingKey ?? "Unavailable"}</dd>
        </div>
        <div>
          <dt>Limiting ratio</dt>
          <dd>{estimate.limitingRatio ?? "Unavailable"}</dd>
        </div>
        <div>
          <dt>Estimated draws</dt>
          <dd>
            {estimate.estimatedDraws === null
              ? "Unavailable"
              : asCount(estimate.estimatedDraws)}
          </dd>
        </div>
        <div>
          <dt>Estimated fill</dt>
          <dd>{asCount(estimate.estimatedFill)}</dd>
        </div>
      </dl>
      <details>
        <summary>Funded returns</summary>
        <ul className="arrangement-supply">
          {estimate.supply.map(({ key, mass, support }) => (
            <li key={key}>
              {key} · {asCount(mass)} of {asCount(estimate.denominator)} ·{" "}
              {support}
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

function OrdinaryStep({ label, step }: { label: string; step: SearchStep }) {
  const { forecast, estimate } = step;
  return (
    <article className="reel-draft-card">
      <h3>{label}</h3>
      <p>
        {forecast.method === "exact"
          ? "Exact joint forecast"
          : `Estimated joint forecast · ${asCount(forecast.sampleSize)} grids`}
        {" · "}Exact expected RTP {percent(forecast.expectedRtp)}
      </p>
      <SupplyDetails estimate={estimate} />
    </article>
  );
}

function SearchEvidence({
  result,
  action,
}: {
  result: ArrangementResult;
  action: ReactNode;
}) {
  const id = useId();
  const contender = result.finalists[0];
  const selected = result.trials[result.selected.index]?.swap;
  return (
    <>
      <section className="reel-draft-card" aria-labelledby={id + "-ordinary"}>
        <h2 id={id + "-ordinary"}>Ordinary forecast evidence</h2>
        <div className="arrangement-steps">
          <OrdinaryStep label="Source" step={result.source} />
          {contender && (
            <OrdinaryStep
              label={`Contender · Trial ${contender.index}`}
              step={contender}
            />
          )}
        </div>
        <p>
          {selected
            ? `Selected swap · ${swapLabel(selected)}`
            : "The source remains selected. No rechecked arrangement improved its limiting ratio."}
        </p>
        {action}
      </section>
      <section className="reel-draft-card" aria-labelledby={id + "-trials"}>
        <h2 id={id + "-trials"}>Trial evidence</h2>
        <p>Each arrangement used the same 4,096 stop vectors.</p>
        <div className="arrangement-steps">
          {result.trials.map(({ index, swap, estimate }) => (
            <details key={index} className="reel-draft-card">
              <summary>
                {swap
                  ? `Trial ${index} · ${swapLabel(swap)}`
                  : "Trial 0 · Source"}
              </summary>
              <SupplyDetails estimate={estimate} />
            </details>
          ))}
        </div>
      </section>
    </>
  );
}

type State =
  | { phase: "idle" | "searching" | "canceled" }
  | { phase: "error"; message: string }
  | {
      phase: "result" | "generating" | "generated";
      value: ArrangementResult;
      variantId: string;
      message?: string;
    };

export function ArrangementSearch(props: ArrangementSearchProps) {
  const { source } = props;
  return (
    <SearchForSource
      key={source.runId + JSON.stringify(source.swaps)}
      {...props}
    />
  );
}

function SearchForSource({
  source,
  search,
  onGenerate,
}: ArrangementSearchProps) {
  const id = useId();
  const searchButton = useRef<HTMLButtonElement>(null);
  const current = useRef<AbortController | null>(null);
  const [originals, setOriginals] = useState(false);
  const [state, setState] = useState<State>({ phase: "idle" });
  const { spec } = source;
  const edited = source.swaps.length > 0;
  const feasible = spec.budget >= spec.poolSize;
  const busy = state.phase === "searching" || state.phase === "generating";
  const canSearch = feasible && (!edited || originals) && !busy;

  useLayoutEffect(() => () => current.current?.abort(), []);

  async function start() {
    if (!canSearch || current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setState({ phase: "searching" });
    try {
      const value = await search({ spec, swaps: [] }, controller.signal);
      if (!controller.signal.aborted) {
        setState({ phase: "result", value, variantId: crypto.randomUUID() });
      }
    } catch (error) {
      if (!controller.signal.aborted)
        setState({
          phase: "error",
          message:
            error instanceof Error
              ? error.message
              : "Arrangement search failed.",
        });
    } finally {
      if (current.current === controller) current.current = null;
    }
  }

  function cancel() {
    current.current?.abort();
    current.current = null;
    setState({ phase: "canceled" });
    searchButton.current?.focus();
  }

  async function generate() {
    if (
      current.current ||
      state.phase !== "result" ||
      state.value.selected.index === 0
    )
      return;
    const { value, variantId } = state;
    const controller = new AbortController();
    current.current = controller;
    setState({ phase: "generating", value, variantId });
    try {
      await onGenerate(
        {
          type: "appendRun",
          model: REEL_MODEL,
          origin: "variant",
          runId: variantId,
          sourceRunId: source.runId,
          spec: value.selected.spec,
        },
        controller.signal,
      );
      if (!controller.signal.aborted)
        setState({ phase: "generated", value, variantId });
    } catch (error) {
      if (!controller.signal.aborted)
        setState({
          phase: "result",
          value,
          variantId,
          message:
            error instanceof Error
              ? error.message
              : "Variant generation failed.",
        });
    }
  }

  return (
    <div className="arrangement-search">
      <section className="reel-draft-card" aria-labelledby={id + "-source"}>
        <h2 id={id + "-source"}>Source run</h2>
        <h3>{source.label}</h3>
        <dl className="arrangement-facts">
          <div>
            <dt>Rules</dt>
            <dd>
              {spec.model.rules.mode === "any" ? "Any Pays" : "Lines"} ·{" "}
              {spec.model.columns}×{spec.model.rows}
            </dd>
          </div>
          <div>
            <dt>Start seed</dt>
            <dd>{asCount(spec.seed)}</dd>
          </div>
          <div>
            <dt>Draw budget</dt>
            <dd>{asCount(spec.budget)}</dd>
          </div>
          <div>
            <dt>Pool size</dt>
            <dd>{asCount(spec.poolSize)}</dd>
          </div>
          <div>
            <dt>Quota mode</dt>
            <dd>
              {spec.fitBasis
                ? "Frozen original fit"
                : spec.quotas.mode === "fitted"
                  ? "Fitted"
                  : "Explicit"}
            </dd>
          </div>
        </dl>
        {edited && (
          <>
            <p>
              {source.swaps.length} retained-seed{" "}
              {source.swaps.length === 1 ? "edit" : "edits"}
            </p>
            <label className="arrangement-originals">
              <input
                type="checkbox"
                checked={originals}
                disabled={busy}
                onChange={(event) => {
                  setOriginals(event.currentTarget.checked);
                  setState({ phase: "idle" });
                }}
              />
              Use original inputs
            </label>
            <p>The edited run stays in history with its retained-seed edits.</p>
          </>
        )}
        {!feasible && (
          <p>The draw budget must cover the pool size to search.</p>
        )}
        <div className="reel-draft-actions">
          <button
            type="button"
            ref={searchButton}
            className="reel-draft-primary"
            disabled={!feasible || (edited && !originals)}
            aria-disabled={!canSearch}
            onClick={() => void start()}
          >
            Search arrangement
          </button>
          {state.phase === "searching" && (
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          )}
        </div>
        <p role="status">
          {state.phase === "searching" && "Searching arrangement…"}
          {state.phase === "canceled" && "Search canceled."}
          {state.phase === "result" && "Search complete."}
          {state.phase === "generating" && "Generating variant…"}
          {state.phase === "generated" && "Variant generated."}
        </p>
        {"message" in state && state.message && (
          <p role="alert">{state.message}</p>
        )}
      </section>
      {"value" in state && (
        <SearchEvidence
          result={state.value}
          action={
            state.value.selected.index !== 0 && (
              <div className="reel-draft-actions">
                <button
                  type="button"
                  className="reel-draft-primary"
                  disabled={state.phase !== "result"}
                  onClick={() => void generate()}
                >
                  Generate variant
                </button>
              </div>
            )
          }
        />
      )}
    </div>
  );
}
