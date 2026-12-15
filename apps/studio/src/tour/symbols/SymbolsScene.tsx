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
      <p>
        Generated Lines run · {source.run.retained.count} of{" "}
        {source.spec.poolSize} kept
      </p>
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

function Comparison({ fixed }: { fixed: boolean }) {
  const baseline = fixed ? fixedComparison : sourceComparison;
  const title = fixed
    ? "Variant vs. fixed payouts"
    : "Variant vs. source Symbols";
  return (
    <section
      className="compare-view"
      data-symbol-tour-target={fixed ? "compare-fixed" : "compare-symbols"}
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

function SceneView({ id, targetIndex }: View) {
  switch (id) {
    case "symbols-configure":
      return <Configuration />;
    case "symbols-rules":
      return <Rules mode={targetIndex === 0 ? "lines" : "any-pays"} />;
    case "symbols-forecast":
      return targetIndex === 0 ? <Forecast /> : <GeneratedSeed />;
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
    const timeout = setTimeout(
      () => fail(new Error("The Symbols example did not open in time.")),
      5_000,
    );
    function cleanUp() {
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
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
      async prepare(id, targetIndex, signal) {
        signal.throwIfAborted();
        const target = symbolCards.find((card) => card.id === id)?.targets[
          targetIndex
        ];
        if (!target) throw new Error(`Unknown Symbols tour target for ${id}.`);
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        const operation = AbortSignal.any([signal, controller.signal]);
        const requested = { id, targetIndex, revision: ++revision.current };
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
