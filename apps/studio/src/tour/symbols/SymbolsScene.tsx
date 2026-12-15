import { useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Ref } from "react";
import type { SubmittedSymbolRun } from "../../symbols/client";
import { CrossModelComparison } from "../../symbols/compare/cross-model-comparison";
import { symbolArt } from "../../symbols/editor/authoring";
import {
  ExampleGrid,
  ForecastPanel,
  payoutLabel,
} from "../../symbols/editor/forecast-panel";
import { sandboxProjection } from "../../symbols/editor/sandbox-projection";
import { SymbolEditor } from "../../symbols/editor/symbol-editor";
import type { SymbolDraft } from "../../symbols/draft";
import { SymbolSeedInspection } from "../../symbols/symbol-buckets";
import "../../compare/compare.css";
import { symbolCards } from "./cards";
import {
  applyStudyAction,
  cherryWeight,
  studyChoice,
  studyInput,
} from "./exercise-study";
import type { Stage } from "./exercise-study";
import type { SceneCard, TourScene } from "../scene";
import type { SymbolCardId } from "./cards";
import {
  examples,
  fixedComparison,
  studyClient,
  studyComparison,
  studyDraft,
  studyForecast,
  studyPlan,
  variantPlan,
  weightChange,
} from "./study";
import { exampleSeed, sourceSpec } from "./study-inputs";
import "./scene.css";

const ignore = () => undefined;

function Configuration({ sandbox }: { sandbox: boolean }) {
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
      {sandbox && (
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
      )}
    </section>
  );
}

function Rules({ draft }: { draft: SymbolDraft }) {
  const mode = draft.mode === "lines" ? "lines" : "any-pays";
  return (
    <div data-symbol-tour-target={mode}>
      <ExampleGrid
        forecast={{ ...studyForecast, example: examples[mode] }}
        draft={draft}
      />
    </div>
  );
}

function Forecast({ draft }: { draft: SymbolDraft }) {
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
        draft={draft}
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

function GeneratedSeed({ run, seed, draft }: Extract<Stage, { kind: "seed" }>) {
  const bucket = run.drawKeyIndices[seed - run.spec.seed];
  const key = bucket === undefined ? undefined : run.run.keys[bucket];
  if (!key) throw new Error("The tour seed must be part of its source run.");
  return (
    <div className="symbol-card" data-symbol-tour-target="seed">
      <p>Cherry weight {cherryWeight(draft)}</p>
      <SymbolSeedInspection
        seed={seed}
        payout={payoutLabel(key)}
        disposition={
          run.shuffledSeedIds.includes(seed)
            ? "Retained in the current pool."
            : "Discarded from the pool."
        }
        submitted={run}
        client={studyClient}
      />
    </div>
  );
}

function GeneratedRun({ run }: { run: SubmittedSymbolRun }) {
  return (
    <section
      className="symbol-card"
      data-symbol-tour-target="source-run"
      aria-label="Generated Lines run"
    >
      <h3>Generated Lines run</h3>
      <p>
        {run.run.retained.count} of {run.spec.poolSize} kept in{" "}
        {run.spec.budget} draws
      </p>
      <p>Kept seed {exampleSeed.toLocaleString("en-US")}</p>
    </section>
  );
}

function VariantForecast({ draft }: { draft: SymbolDraft }) {
  return (
    <section
      className="symbol-card"
      data-symbol-tour-target="variant-forecast"
      aria-label="Variant forecast"
    >
      <h3>Variant forecast</h3>
      <p>Cherry weight {cherryWeight(draft)}</p>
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

function Comparison({ active, baseline }: Extract<Stage, { kind: "compare" }>) {
  const fixed = baseline.id === fixedComparison.id;
  const title = fixed
    ? "Variant vs. fixed payouts"
    : "Variant vs. source Symbols";
  return (
    <section
      className="compare-view"
      data-symbol-tour-target={fixed ? "compare-fixed" : "compare-symbols"}
      data-tour-active-run-id={active.id}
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
              {active.submitted.run.plan.estimatedDraws}
            </p>
          </>
        )}
      </div>
      <CrossModelComparison
        active={active}
        baseline={baseline}
        request={studyComparison}
      />
    </section>
  );
}

type View = {
  readonly stage: Stage;
  readonly revision: number;
};

function SceneView({ stage, sandbox }: { stage: Stage; sandbox: boolean }) {
  switch (stage.kind) {
    case "configure":
      return <Configuration sandbox={sandbox} />;
    case "rules":
      return <Rules draft={stage.draft} />;
    case "forecast":
      return <Forecast draft={stage.draft} />;
    case "generated":
      return <GeneratedRun run={stage.run} />;
    case "seed":
      return <GeneratedSeed {...stage} />;
    case "variant-forecast":
      return <VariantForecast draft={stage.draft} />;
    case "compare":
      return <Comparison {...stage} />;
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

const cards: readonly SceneCard<SymbolCardId>[] = symbolCards;
const prompts = cards.flatMap((card) =>
  card.targets.map((target, index) => ({
    id: card.id,
    index,
    target,
    exercise: card.details?.[index]?.exercise === true,
  })),
);

function promptPosition(id: SymbolCardId, index: number) {
  const position = prompts.findIndex(
    (prompt) => prompt.id === id && prompt.index === index,
  );
  if (position < 0) throw new Error("Unknown Symbols prompt.");
  return position;
}

export interface SymbolsSceneHandle extends TourScene<SymbolCardId> {
  choice: () => ReturnType<typeof studyChoice>;
  exercise: (
    id: SymbolCardId,
    index: number,
    signal: AbortSignal,
    value?: string,
  ) => Promise<string>;
}

export function SymbolsScene({
  ref,
  sandbox = false,
}: {
  ref: Ref<SymbolsSceneHandle>;
  sandbox?: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  const pending = useRef<AbortController>(null);
  const active = useRef<{
    position: number;
    signal: AbortSignal;
    stage: Stage;
    ready: boolean;
  }>(null);
  const inputs = useRef(new Map<number, Stage>());
  const revision = useRef(0);
  const [view, setView] = useState<View | null>(null);

  useLayoutEffect(() => () => pending.current?.abort(), []);
  useImperativeHandle(
    ref,
    () => ({
      root: () => root.current,
      choice: () =>
        active.current?.ready && !active.current.signal.aborted
          ? studyChoice(active.current.stage)
          : undefined,
      async exercise(id, index, signal, value) {
        const position = promptPosition(id, index);
        signal.throwIfAborted();
        const current = active.current;
        if (
          !prompts[position]?.exercise ||
          !current?.ready ||
          current?.position !== position ||
          current.signal !== signal
        )
          throw new Error("The Symbols exercise is no longer active.");
        const result = await applyStudyAction(current.stage, signal, value);
        signal.throwIfAborted();
        if (active.current !== current)
          throw new Error("The Symbols exercise is no longer active.");
        inputs.current.set(position + 1, result.stage);
        active.current = { ...current, stage: result.stage, ready: false };
        setView({ stage: result.stage, revision: ++revision.current });
        return result.message;
      },
      async prepare(id, index, signal, retrying, outcome) {
        signal.throwIfAborted();
        const position = promptPosition(id, index);
        const prompt = prompts[position]!;
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        const operation = AbortSignal.any([signal, controller.signal]);
        if (retrying) {
          for (const later of inputs.current.keys()) {
            if (later > position) inputs.current.delete(later);
          }
        }
        const initial = inputs.current.get(position) ?? studyInput(id, index);
        try {
          const stage =
            outcome === undefined
              ? initial
              : (inputs.current.get(position + 1) ??
                (await applyStudyAction(initial, operation)).stage);
          operation.throwIfAborted();
          const requested = { stage, revision: ++revision.current };
          const promptView = { position, signal, stage, ready: false };
          active.current = promptView;
          setView((current) => (operation.aborted ? current : requested));
          await waitForTarget(
            () =>
              root.current?.querySelector(
                `[data-symbol-tour-view="${requested.revision}"]`,
              ) ?? null,
            prompt.target,
            operation,
          );
          operation.throwIfAborted();
          if (active.current === promptView && outcome === undefined)
            active.current = { ...promptView, ready: true };
        } catch (reason) {
          if (active.current?.signal === signal) {
            active.current = null;
            setView(null);
          }
          throw reason;
        } finally {
          if (pending.current === controller) pending.current = null;
        }
      },
      async skip(id, index, signal) {
        const position = promptPosition(id, index);
        if (!prompts[position]?.exercise)
          throw new Error("Unknown Symbols exercise.");
        const result = await applyStudyAction(
          inputs.current.get(position) ?? studyInput(id, index),
          signal,
        );
        signal.throwIfAborted();
        inputs.current.set(position + 1, result.stage);
        return result.message;
      },
      exit() {
        pending.current?.abort();
        active.current = null;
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
          <SceneView stage={view.stage} sandbox={sandbox} />
        </div>
      )}
    </section>
  );
}
