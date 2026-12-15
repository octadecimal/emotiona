import { useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Ref } from "react";
import { CrossModelComparison } from "../../symbols/compare/cross-model-comparison";
import { symbolArt } from "../../symbols/editor/authoring";
import {
  ExampleGrid,
  ForecastPanel,
  payoutLabel,
} from "../../symbols/editor/forecast-panel";
import { sandboxProjection } from "../../symbols/editor/sandbox-projection";
import { SymbolEditor } from "../../symbols/editor/symbol-editor";
import { SymbolSeedInspection } from "../../symbols/symbol-buckets";
import "../../compare/compare.css";
import { symbolCards } from "./cards";
import { completeSymbolsExercise } from "./SymbolsExercise";
import type { TourScene } from "../scene";
import type { SymbolCardId } from "./cards";
import {
  examples,
  fixedComparison,
  source,
  sourceComparison,
  studyClient,
  studyComparison,
  studyDraft,
  studyForecast,
  studyPlan,
  variantPlan,
  variantComparison,
  weightChange,
} from "./study";
import { exampleSeed, sourceSpec } from "./study-inputs";
import "./scene.css";

const ignore = () => undefined;

function Configuration() {
  const [draft, setDraft] = useState(studyDraft);
  const [open, setOpen] = useState(false);
  const { columns, rows, rules, symbols } = sourceSpec.model;
  return (
    <section
      className="symbol-card"
      data-symbol-tour-target="configure"
      aria-label="Configure symbols"
    >
      <h3>Configure symbols</h3>
      <p>
        {columns} columns × {rows} rows · {rules.paths.length} lines
      </p>
      <table className="symbols-tour-table">
        <thead>
          <tr>
            <th scope="col">Symbol</th>
            <th scope="col">Weight</th>
            <th scope="col">Award for 3</th>
          </tr>
        </thead>
        <tbody>
          {symbols.map(({ id, name, art, weight, tiers }) => (
            <tr key={id}>
              <th scope="row">
                <span aria-hidden="true">{symbolArt(art)} </span>
                {name}
              </th>
              <td>{weight}</td>
              <td>{(tiers[0]?.award ?? 0) / 100}× per line</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details
        className="symbols-tour-editor"
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>Explore editor controls</summary>
        {open && (
          <>
            <p>Edits reset when you leave this card.</p>
            <SymbolEditor
              draft={draft}
              onChange={setDraft}
              onApply={ignore}
              onCancel={() => setDraft(studyDraft)}
              projection={sandboxProjection}
              sandbox
            />
          </>
        )}
      </details>
    </section>
  );
}

function Rules({ mode }: { mode: keyof typeof examples }) {
  return (
    <div data-symbol-tour-target={mode}>
      <ExampleGrid
        forecast={{ ...studyForecast, example: examples[mode] }}
        draft={{ ...studyDraft, mode }}
      />
    </div>
  );
}

function Forecast() {
  return (
    <div
      className="symbol-card symbols-tour-forecast"
      data-symbol-tour-target="forecast"
    >
      <ForecastPanel
        forecast={studyForecast}
        fresh
        baseline={undefined}
        plan={studyPlan}
        initialPlan={undefined}
        draft={studyDraft}
        added={[]}
        removed={[]}
        duplicate={false}
        onReconcile={ignore}
        onQuotaMode={ignore}
        onCount={ignore}
        onUndoSlider={ignore}
        onSettle={ignore}
      />
    </div>
  );
}

function GeneratedSeed() {
  const bucket = source.drawKeyIndices[exampleSeed - source.spec.seed];
  const key = bucket === undefined ? undefined : source.run.keys[bucket];
  if (!key) throw new Error("The tour seed must be part of its source run.");
  return (
    <div className="symbol-card" data-symbol-tour-target="seed">
      <SymbolSeedInspection
        seed={exampleSeed}
        payout={payoutLabel(key)}
        disposition={
          source.shuffledSeedIds.includes(exampleSeed)
            ? "Retained in the current pool."
            : "Discarded from the pool."
        }
        submitted={source}
        client={studyClient}
      />
    </div>
  );
}

function GeneratedRun() {
  return (
    <section
      className="symbol-card"
      data-symbol-tour-target="source-run"
      aria-label="Generated Lines run"
    >
      <h3>Generated Lines run</h3>
      <p>
        {source.run.retained.count} of {source.spec.poolSize} kept in{" "}
        {source.spec.budget} draws
      </p>
      <p>Kept seed {exampleSeed.toLocaleString("en-US")}</p>
    </section>
  );
}

function VariantForecast() {
  return (
    <section
      className="symbol-card"
      data-symbol-tour-target="variant-forecast"
      aria-label="Variant forecast"
    >
      <h3>Variant forecast</h3>
      <p>Cherry weight {weightChange.variant}</p>
      <dl>
        <div className="symbol-estimated-draws">
          <dt>Estimated draws</dt>
          <dd>
            {variantPlan.estimatedDraws} ·{" "}
            {payoutLabel(variantPlan.limitingKey)} limiting
          </dd>
        </div>
      </dl>
      <ul aria-label="Unchanged payout quotas">
        {variantPlan.counts.map(({ key, count }) => (
          <li key={key}>
            {payoutLabel(key)} · {count} planned
          </li>
        ))}
      </ul>
    </section>
  );
}

function Comparison({ fixed }: { fixed: boolean }) {
  const baseline = fixed ? fixedComparison : sourceComparison;
  const title = fixed
    ? "Variant vs. fixed payouts"
    : "Variant vs. source Symbols";
  return (
    <section
      className="compare-view"
      data-symbol-tour-target={fixed ? "compare-fixed" : "compare-symbols"}
      data-tour-active-run-id={variantComparison.id}
      data-tour-baseline-run-id={baseline.id}
      aria-label={title}
    >
      <div className="symbol-card">
        <h3>{title}</h3>
        {!fixed && (
          <>
            <p>
              Cherry weight {weightChange.source} → {weightChange.variant} ·
              Same payout quotas
            </p>
            <p>
              Estimated draws {studyPlan.estimatedDraws} →{" "}
              {variantComparison.submitted.run.plan.estimatedDraws}
            </p>
          </>
        )}
      </div>
      <CrossModelComparison
        active={variantComparison}
        baseline={baseline}
        request={studyComparison}
      />
    </section>
  );
}

type View = {
  readonly id: SymbolCardId;
  readonly targetIndex: number;
  readonly revision: number;
};

function SceneView({ id, targetIndex }: Omit<View, "revision">) {
  switch (id) {
    case "symbols-configure":
      return <Configuration />;
    case "symbols-rules":
      return <Rules mode={targetIndex === 0 ? "lines" : "any-pays"} />;
    case "symbols-forecast":
      return targetIndex === 0 ? <Forecast /> : <GeneratedRun />;
    case "symbols-weight":
      return targetIndex === 0 ? <GeneratedSeed /> : <VariantForecast />;
    case "symbols-compare":
      return <Comparison fixed={targetIndex === 1} />;
  }
}

function waitForTarget(
  root: () => HTMLElement | null,
  selector: string,
  signal: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    let frame = 0;
    const deadline = performance.now() + 5_000;
    function cleanUp() {
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", abort);
    }
    function fail(reason: Error) {
      cleanUp();
      reject(reason);
    }
    function abort() {
      fail(
        signal.reason instanceof Error
          ? signal.reason
          : new DOMException("Preparation cancelled.", "AbortError"),
      );
    }
    function check() {
      const view = root();
      const element = view?.querySelector<HTMLElement>(selector);
      if (
        element &&
        element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility === "visible"
      ) {
        cleanUp();
        resolve();
        return;
      }
      const error = view?.querySelector('[role="alert"]');
      if (error?.textContent) {
        fail(new Error(error.textContent));
        return;
      }
      if (performance.now() >= deadline) {
        fail(new Error("The Symbols example did not open in time."));
        return;
      }
      frame = requestAnimationFrame(check);
    }
    signal.addEventListener("abort", abort, { once: true });
    check();
  });
}

export function SymbolsScene({ ref }: { ref: Ref<TourScene<SymbolCardId>> }) {
  const root = useRef<HTMLElement>(null);
  const pending = useRef<AbortController>(null);
  const revision = useRef(0);
  const [view, setView] = useState<View | null>(null);

  useLayoutEffect(() => () => pending.current?.abort(), []);
  useImperativeHandle(
    ref,
    () => ({
      root: () => root.current,
      async prepare(id, targetIndex, signal, _retrying, outcome) {
        signal.throwIfAborted();
        const cardIndex = symbolCards.findIndex((card) => card.id === id);
        const card = symbolCards[cardIndex];
        const target = card?.targets[targetIndex];
        if (!target) throw new Error(`Unknown Symbols tour target for ${id}.`);
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        const operation = AbortSignal.any([signal, controller.signal]);
        const revisionId = ++revision.current;
        const followingCard = symbolCards[cardIndex + 1];
        const requested =
          outcome && card && targetIndex + 1 < card.targets.length
            ? { id, targetIndex: targetIndex + 1, revision: revisionId }
            : outcome && followingCard
              ? { id: followingCard.id, targetIndex: 0, revision: revisionId }
              : { id, targetIndex, revision: revisionId };
        setView((current) => (operation.aborted ? current : requested));
        try {
          await waitForTarget(
            () =>
              root.current?.querySelector(
                `[data-symbol-tour-view="${requested.revision}"]`,
              ) ?? null,
            target,
            operation,
          );
          operation.throwIfAborted();
        } catch (reason) {
          if (operation.aborted) {
            setView((current) => (current === requested ? null : current));
          }
          throw reason;
        } finally {
          if (pending.current === controller) pending.current = null;
        }
      },
      skip: completeSymbolsExercise,
      exit() {
        pending.current?.abort();
        setView(null);
      },
    }),
    [],
  );

  return (
    <section
      className="symbol-editor symbols-tour-scene"
      ref={root}
      aria-label="Midnight Valley Symbols sample"
    >
      {view && (
        <div key={view.revision} data-symbol-tour-view={view.revision}>
          <SceneView {...view} />
        </div>
      )}
    </section>
  );
}
