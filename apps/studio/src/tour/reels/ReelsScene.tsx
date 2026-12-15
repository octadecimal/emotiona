import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Ref } from "react";
import { createPortal } from "react-dom";
import { ForecastCard } from "../../reels/draft/forecast-view";
import { applyReelEdit } from "../../reels/editor/reel-edits";
import type { ReelEdit, ReelStrips } from "../../reels/editor/reel-edits";
import { ReelEditor } from "../../reels/editor/reel-editor";
import { ReelComparison } from "../../reels/workspace/compare-view";
import { SeedDetail } from "../../reels/workspace/seed-detail";
import { symbolArt } from "../../symbols/editor/authoring";
import { sameSymbolValue } from "../../symbols/results";
import { waitForTarget } from "../scene";
import type { TourAttempt, TourScene } from "../scene";
import { FixedAction } from "../fixed-practice";
import { reelCards } from "./cards";
import type { ReelCardId } from "./cards";
import {
  generateSource,
  generateVariant,
  originalForecast,
  reorderedForecast,
  searchSource,
  studyClient,
} from "./study";
import {
  exampleSeed,
  originalStrips,
  reorderedStrips,
  sourceSpec,
} from "./study-inputs";
import "./scene.css";

const symbols = sourceSpec.model.symbols.map(({ id, name, art }, index) => ({
  id,
  label: name,
  art: symbolArt(art),
  tone: index === 0 ? ("mint" as const) : ("rose" as const),
}));

export type ReelControlsHost = {
  element: HTMLDivElement;
  attempt: TourAttempt;
};

export function ReelExerciseHost({
  attempt,
  setHost,
}: {
  attempt: TourAttempt;
  setHost: (host: ReelControlsHost | null) => void;
}) {
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      setHost(element ? { element, attempt } : null);
    },
    [attempt, setHost],
  );
  return <div ref={ref} />;
}

const reorderOutcome = "Reel 1 now reads Cherry, Cherry, Lemon, Lemon.";
const thirdStop = { reel: 0, index: 2 };

function ReorderControls({
  selected,
  moved,
  selectStop,
  moveUp,
}: {
  selected: boolean;
  moved: boolean;
  selectStop: () => void;
  moveUp: () => void;
}) {
  const move = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (selected && !moved) move.current?.focus({ preventScroll: true });
  }, [selected, moved]);
  return (
    <div className="tour-extra reel-tour-actions">
      <button
        className="button button-secondary"
        type="button"
        data-tour-focus=""
        aria-pressed={selected}
        disabled={moved}
        onClick={selectStop}
      >
        Stop 2, Cherry
      </button>
      <button
        ref={move}
        className="button button-primary"
        type="button"
        disabled={!selected || moved}
        onClick={moveUp}
      >
        Move up
      </button>
    </div>
  );
}

function Reorder({
  controlsHost,
  restored,
}: {
  controlsHost: ReelControlsHost | null;
  restored: boolean;
}) {
  const [strips, setStrips] = useState<ReelStrips>(() =>
    restored ? reorderedStrips : originalStrips,
  );
  const moved = strips !== originalStrips;
  const attempt = controlsHost?.attempt;
  function edit(change: ReelEdit) {
    if (!attempt || attempt.signal.aborted || moved) return;
    if (
      change.type !== "move" ||
      change.reel !== thirdStop.reel ||
      change.index !== thirdStop.index ||
      change.to !== thirdStop.index - 1
    ) {
      return;
    }
    const next = applyReelEdit(strips, sourceSpec.model.rows, change);
    if (!sameSymbolValue(next, reorderedStrips)) {
      attempt.fail(
        new Error("The move must group the cherries on Reel 1 only."),
      );
      return;
    }
    setStrips(next);
    attempt.complete(reorderOutcome);
  }
  return (
    <section data-reel-tour-target="reorder">
      <h3>Reel strips editor</h3>
      <ReelEditor
        heading="Ordered strips"
        showToolbar={false}
        rows={sourceSpec.model.rows}
        strips={strips}
        symbols={symbols}
        onEdit={edit}
        additionalControls={({ selection, selectStop, moveUp }) =>
          controlsHost &&
          attempt &&
          !restored &&
          createPortal(
            <ReorderControls
              selected={
                selection.reel === thirdStop.reel &&
                selection.index === thirdStop.index
              }
              moved={moved}
              selectStop={() => {
                if (!attempt.signal.aborted) selectStop(thirdStop);
              }}
              moveUp={() => {
                if (!attempt.signal.aborted) moveUp();
              }}
            />,
            controlsHost.element,
          )
        }
      />
    </section>
  );
}

function Forecast() {
  return (
    <div className="reel-tour-forecasts" data-reel-tour-target="forecast">
      <ForecastCard
        title="Before reorder"
        snapshot={{
          identity: "original",
          source: "Alternating",
          forecast: originalForecast,
        }}
        pending=""
      />
      <ForecastCard
        title="After reorder"
        snapshot={{
          identity: "reordered",
          source: "Grouped",
          forecast: reorderedForecast,
        }}
        pending=""
      />
    </div>
  );
}

type Entry = Awaited<ReturnType<typeof generateSource>>;
type Search = Awaited<ReturnType<typeof searchSource>>;
type Study = { source?: Entry; search?: Search; variant?: Entry };
type View =
  | { id: "reels-reorder"; restored: boolean }
  | { id: "reels-forecast" }
  | { id: "reels-seed-open"; source: Entry }
  | { id: "reels-seed"; source: Entry }
  | { id: "reels-optimize"; search: Search | undefined }
  | { id: "reels-prediction"; search: Search }
  | { id: "reels-compare"; source: Entry; variant: Entry };

async function getSource(study: Study, signal: AbortSignal) {
  signal.throwIfAborted();
  if (study.source) return study.source;
  const source = await generateSource(signal);
  signal.throwIfAborted();
  study.source = source;
  return source;
}

function prediction(study: Study) {
  if (!study.search) throw new Error("Optimize the source arrangement first.");
  return study.search;
}

async function perform(id: ReelCardId, study: Study, signal: AbortSignal) {
  signal.throwIfAborted();
  switch (id) {
    case "reels-reorder":
      return reorderOutcome;
    case "reels-seed-open": {
      const source = await getSource(study, signal);
      if (!source.submitted.shuffledSeedIds.includes(exampleSeed))
        throw new Error("The source run is missing the sample seed.");
      const detail = await studyClient.detail(
        source.submitted,
        exampleSeed,
        signal,
      );
      if (
        detail.key !== "1/1" ||
        detail.stops[1] !== 3 ||
        source.submitted.spec.model.strips[1]?.length !== 4 ||
        source.submitted.spec.model.rows !== 2
      ) {
        throw new Error("The seed did not show the expected win and wrap.");
      }
      return "Seed 48,365 opened from the grouped source run.";
    }
    case "reels-optimize": {
      if (!study.search) {
        const result = await searchSource(signal);
        signal.throwIfAborted();
        study.search = result;
      }
      return "Found a swap with a faster estimated fill.";
    }
    case "reels-prediction": {
      const source = await getSource(study, signal);
      if (!study.variant) {
        const result = await generateVariant(
          source,
          prediction(study).selected.spec,
          signal,
        );
        signal.throwIfAborted();
        study.variant = result;
      }
      return "Generated the variant from the grouped source run.";
    }
    default:
      throw new Error("This reel step does not have an exercise.");
  }
}

async function prepareView(
  id: ReelCardId,
  study: Study,
  signal: AbortSignal,
  restored: boolean,
): Promise<View> {
  switch (id) {
    case "reels-reorder":
      return { id, restored };
    case "reels-forecast":
      return { id };
    case "reels-seed-open":
    case "reels-seed":
      return { id, source: await getSource(study, signal) };
    case "reels-optimize":
      return { id, search: restored ? prediction(study) : undefined };
    case "reels-prediction":
      return { id, search: prediction(study) };
    case "reels-compare":
      if (!study.source || study.variant?.sourceRunId !== study.source.id)
        throw new Error("Generate the variant from this source run first.");
      return { id, source: study.source, variant: study.variant };
  }
}

function SearchPrediction({ search }: { search: Search }) {
  const swap = search.trials[search.selected.index]?.swap;
  const estimate = search.finalists.find(
    ({ index }) => index === search.selected.index,
  )?.estimate;
  if (!swap || !estimate)
    throw new Error("The sample needs an improved arrangement.");
  return (
    <>
      <p>
        Swap stops {swap.from} and {swap.to} on Reel {swap.reel + 1}
      </p>
      <dl className="reel-draft-metrics">
        <div>
          <dt>Source estimate</dt>
          <dd>{search.source.estimate.estimatedDraws} draws</dd>
        </div>
        <div>
          <dt>Variant estimate</dt>
          <dd>{estimate.estimatedDraws} draws</dd>
        </div>
      </dl>
    </>
  );
}

function SceneView({
  view,
  controlsHost,
  run,
}: {
  view: View;
  controlsHost: ReelControlsHost | null;
  run: (id: ReelCardId, signal: AbortSignal) => Promise<string>;
}) {
  function action(label: string, pendingLabel: string) {
    if (!controlsHost) return null;
    return createPortal(
      <FixedAction
        attempt={controlsHost.attempt}
        label={label}
        pendingLabel={pendingLabel}
        run={(signal) => run(view.id, signal)}
      />,
      controlsHost.element,
    );
  }

  switch (view.id) {
    case "reels-reorder":
      return <Reorder controlsHost={controlsHost} restored={view.restored} />;
    case "reels-forecast":
      return <Forecast />;
    case "reels-seed-open":
      return (
        <section className="reel-draft-card" data-reel-tour-target="seed-open">
          <h3>{view.source.label}</h3>
          <p>Grouped strips · Retained seed 48,365</p>
          {action("Open seed 48,365", "Opening seed…")}
        </section>
      );
    case "reels-seed":
      return (
        <div data-reel-tour-target="seed">
          <SeedDetail
            entry={view.source}
            seed={exampleSeed}
            client={studyClient}
            busy={false}
            onSwap={undefined}
          />
        </div>
      );
    case "reels-optimize":
      return (
        <section className="reel-draft-card" data-reel-tour-target="optimize">
          <h3>Grouped source arrangement</h3>
          {view.search ? (
            <SearchPrediction search={view.search} />
          ) : (
            <p>Planned wins: {sourceSpec.poolSize}</p>
          )}
          {action("Optimize strip order", "Searching swaps…")}
        </section>
      );
    case "reels-prediction":
      return (
        <section className="reel-draft-card" data-reel-tour-target="prediction">
          <h3>Optimize strip order</h3>
          <SearchPrediction search={view.search} />
          {action("Generate variant", "Generating variant…")}
        </section>
      );
    case "reels-compare":
      return (
        <section
          className="reel-workspace-card"
          data-reel-tour-target="compare"
          data-source-run-id={view.source.id}
          data-variant-source-run-id={view.variant.sourceRunId}
        >
          <h3>Optimized variant vs. source run</h3>
          <ReelComparison
            active={view.variant}
            baseline={view.source}
            client={studyClient}
            summary
          />
        </section>
      );
  }
}

export function ReelsScene({
  ref,
  controlsHost,
}: {
  ref: Ref<TourScene<ReelCardId>>;
  controlsHost: ReelControlsHost | null;
}) {
  const root = useRef<HTMLElement>(null);
  const pending = useRef<AbortController>(null);
  const revision = useRef(0);
  const study = useRef<Study>({});
  const run = useCallback(
    (id: ReelCardId, signal: AbortSignal) => perform(id, study.current, signal),
    [],
  );
  const [entry, setEntry] = useState<{ revision: number; view: View } | null>(
    null,
  );

  useLayoutEffect(() => () => pending.current?.abort(), []);
  useImperativeHandle(
    ref,
    () => ({
      root: () => root.current,
      async prepare(id, targetIndex, signal, _retrying, outcome) {
        signal.throwIfAborted();
        const target = reelCards.find((card) => card.id === id)?.targets[
          targetIndex
        ];
        if (!target) throw new Error("This reel example is unavailable.");
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        const lifetime = AbortSignal.any([controller.signal, signal]);
        const key = ++revision.current;
        const view = await prepareView(
          id,
          study.current,
          lifetime,
          outcome !== undefined,
        );
        lifetime.throwIfAborted();
        setEntry((current) =>
          lifetime.aborted ? current : { revision: key, view },
        );
        await waitForTarget(
          () =>
            root.current
              ?.querySelector('[data-reel-tour-view="' + key + '"]')
              ?.querySelector(target) ?? null,
          lifetime,
        );
        lifetime.throwIfAborted();
      },
      skip(id, _targetIndex, signal) {
        return perform(id, study.current, signal);
      },
      exit() {
        pending.current?.abort();
        pending.current = null;
        setEntry(null);
      },
    }),
    [],
  );

  return (
    <section
      ref={root}
      className="reel-tour-scene reel-draft"
      aria-label="Midnight Valley Reel strips sample"
    >
      {entry && (
        <div key={entry.revision} data-reel-tour-view={entry.revision}>
          <SceneView view={entry.view} controlsHost={controlsHost} run={run} />
        </div>
      )}
    </section>
  );
}
