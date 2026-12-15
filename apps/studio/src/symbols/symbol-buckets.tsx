import { useEffect, useId, useState } from "react";
import { BucketInspector } from "../buckets/buckets";
import { count } from "../overview/format";
import type { ComponentProps } from "react";
import type { Swap } from "../targets/service";
import type { SubmittedSymbolRun, SymbolClient } from "./client";
import type { SymbolDetail } from "./edits";
import { RetryCalculation } from "./editor/retry-calculation";
import { SymbolServiceError } from "./errors";
import type { symbolPlayback } from "./live-run";
import "./symbol-buckets.css";

const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

type SymbolBucketProps = Pick<
  ComponentProps<typeof BucketInspector>,
  | "edit"
  | "swaps"
  | "view"
  | "headingRef"
  | "readOnly"
  | "onChange"
  | "onReplay"
  | "onSwaps"
> & {
  readonly submitted: SubmittedSymbolRun;
  readonly playback: ReturnType<typeof symbolPlayback>;
  readonly client: SymbolClient;
};

export function SymbolBuckets({
  submitted,
  playback,
  client,
  ...props
}: SymbolBucketProps) {
  const { spec, run, drawKeyIndices, shuffledSeedIds } = submitted;
  return (
    <BucketInspector
      {...props}
      exact
      retryAfter={(failure) =>
        failure instanceof SymbolServiceError ? failure.retryAfterSeconds : null
      }
      data={{
        seed: spec.seed,
        budget: spec.budget,
        drawBuckets: drawKeyIndices,
        shuffledSeeds: shuffledSeedIds,
        candidates: run.candidates,
        retained: run.retained,
        quotas: playback.quotas,
        labels: playback.exactPayouts.labels,
        payouts: playback.payouts,
      }}
      renderInspection={(seed, retained) => {
        const index = drawKeyIndices[seed - spec.seed]!;
        return (
          <SymbolSeedInspection
            key={seed}
            seed={seed}
            submitted={submitted}
            client={client}
            disposition={symbolSeedDisposition(
              seed,
              retained,
              props.swaps,
              playback,
              index,
            )}
            payout={playback.exactPayouts.labels[index]!}
          />
        );
      }}
      requestSwaps={(history, signal) =>
        client.swap(submitted, history, signal)
      }
    />
  );
}

export function symbolSeedDisposition(
  seed: number,
  retained: boolean,
  swaps: readonly Swap[],
  playback: ReturnType<typeof symbolPlayback>,
  index: number,
) {
  if (retained) return "Retained in the current pool.";
  if (swaps.some(({ retainedSeed }) => retainedSeed === seed)) {
    return "Discarded by a swap from the retained pool.";
  }
  if (playback.exactPayouts.unseen[index]) {
    return "Discarded because this exact return was unseen in the forecast and has no quota.";
  }
  return playback.quotas[index] === 0
    ? "Discarded because this exact return has no quota."
    : "Discarded because the quota for this exact return was already full.";
}

export function SymbolSeedInspection({
  seed,
  submitted,
  client,
  disposition,
  payout,
}: {
  readonly seed: number;
  readonly submitted: SubmittedSymbolRun;
  readonly client: SymbolClient;
  readonly disposition: string;
  readonly payout: string;
}) {
  const heading = useId();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<
    | { readonly detail: SymbolDetail }
    | { readonly message: string; readonly retryAt: number }
  >();
  useEffect(() => {
    const controller = new AbortController();
    void client.detail(submitted, seed, controller.signal).then(
      (detail) => {
        if (!controller.signal.aborted) setResult({ detail });
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        const seconds =
          failure instanceof SymbolServiceError
            ? failure.retryAfterSeconds
            : null;
        setResult({
          message:
            failure instanceof Error
              ? failure.message
              : "Could not inspect this seed.",
          retryAt: Date.now() + (seconds ?? 0) * 1_000,
        });
      },
    );
    return () => controller.abort();
  }, [attempt, client, seed, submitted]);
  const detail = result && "detail" in result ? result.detail : undefined;
  const { model } = submitted.spec;
  const names = new Map(model.symbols.map(({ id, name }) => [id, name]));
  const matched = new Set(
    detail?.awards.flatMap(({ cells }) =>
      cells.map(([row, column]) => row * model.columns + column),
    ),
  );
  return (
    <section className="symbol-seed-inspection" aria-labelledby={heading}>
      <h4 id={heading}>
        Seed {count(seed)} · {payout}
      </h4>
      <p>{disposition}</p>
      {result === undefined && <p role="status">Loading the symbol grid…</p>}
      {result && "message" in result && (
        <>
          <p role="alert">{result.message}</p>
          <RetryCalculation
            at={result.retryAt}
            onRetry={() => {
              setResult(undefined);
              setAttempt((previous) => previous + 1);
            }}
          >
            Retry inspection
          </RetryCalculation>
        </>
      )}
      {detail && (
        <>
          <div
            className="symbol-seed-grid-scroll"
            role="region"
            aria-label="Draw grid"
            tabIndex={0}
          >
            <table
              className="symbol-seed-grid"
              style={{ minWidth: model.columns * 60 }}
            >
              <caption className="sr-only">Draw grid</caption>
              <tbody role="rowgroup">
                {Array.from({ length: model.rows }, (_, row) => (
                  <tr key={row} role="row">
                    {detail.cells
                      .slice(row * model.columns, (row + 1) * model.columns)
                      .map((id, column) => {
                        const winning = matched.has(
                          row * model.columns + column,
                        );
                        return (
                          <td
                            key={column}
                            role="cell"
                            data-match={winning || undefined}
                          >
                            {names.get(id)}
                            {winning && (
                              <span className="sr-only"> (winning cell)</span>
                            )}
                          </td>
                        );
                      })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Exact return <strong>{payout}</strong> across {detail.stakes}{" "}
            {detail.stakes === 1 ? "stake" : "stakes"}.
          </p>
          {detail.awards.length === 0 ? (
            <p>No symbols met a paying threshold.</p>
          ) : (
            <ul aria-label="Winning components">
              {detail.awards.map((award) => (
                <li key={award.path ?? award.symbolId}>
                  <strong>{names.get(award.symbolId)}</strong>
                  {" · "}
                  {award.path === undefined
                    ? "Any Pays"
                    : `Path ${award.path + 1} from the ${award.edge}`}
                  {" · "}
                  {award.count} matched, threshold {award.tierCount}
                  {" · "}
                  {amount.format(award.award / 100)}{" "}
                  {award.award <= 100 ? "stake" : "stakes"}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
