import { useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Ref } from "react";
import { createPortal } from "react-dom";
import { ForecastCard } from "../../reels/draft/forecast-view";
import { ReelEditor } from "../../reels/editor/reel-editor";
import { ReelComparison } from "../../reels/workspace/compare-view";
import { SeedDetail } from "../../reels/workspace/seed-detail";
import { symbolArt } from "../../symbols/editor/authoring";
import { waitForTarget } from "../scene";
import type { TourScene } from "../scene";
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
const ignoreEdit = () => undefined;

function Reorder({ controlsHost }: { controlsHost: HTMLDivElement | null }) {
  const [reordered, setReordered] = useState(false);
  return (
    <section data-reel-tour-target="reorder">
      <h3>Reel strips editor</h3>
      <ReelEditor
        heading="Ordered strips"
        showToolbar={false}
        rows={sourceSpec.model.rows}
        strips={reordered ? reorderedStrips : originalStrips}
        symbols={symbols}
        onEdit={ignoreEdit}
      />
      {controlsHost &&
        createPortal(
          <div className="tour-extra">
            <button
              className="button button-secondary"
              type="button"
              onClick={() => setReordered(!reordered)}
            >
              {reordered ? "Undo reorder" : "Group the cherries"}
            </button>
            <p className="sr-only" role="status">
              {reordered
                ? "Reel 1 now reads Cherry, Cherry, Lemon, Lemon."
                : "Reel 1 reads Cherry, Lemon, Cherry, Lemon."}
            </p>
          </div>,
          controlsHost,
        )}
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
type View =
  | { id: "reels-reorder" | "reels-forecast" }
  | { id: "reels-seed"; source: Entry }
  | { id: "reels-optimize"; search: Search }
  | { id: "reels-compare"; source: Entry; variant: Entry };

async function prepareView(id: ReelCardId, signal: AbortSignal): Promise<View> {
  switch (id) {
    case "reels-reorder":
    case "reels-forecast":
      return { id };
    case "reels-seed":
      return { id, source: await generateSource(signal) };
    case "reels-optimize":
      return { id, search: await searchSource(signal) };
    case "reels-compare": {
      const source = await generateSource(signal);
      const search = await searchSource(signal);
      return {
        id,
        source,
        variant: await generateVariant(source, search.selected.spec, signal),
      };
    }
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
    <section className="reel-draft-card" data-reel-tour-target="optimize">
      <h3>Optimize strip order</h3>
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
    </section>
  );
}

function SceneView({
  view,
  controlsHost,
}: {
  view: View;
  controlsHost: HTMLDivElement | null;
}) {
  switch (view.id) {
    case "reels-reorder":
      return <Reorder controlsHost={controlsHost} />;
    case "reels-forecast":
      return <Forecast />;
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
      return <SearchPrediction search={view.search} />;
    case "reels-compare":
      return (
        <section
          className="reel-workspace-card"
          data-reel-tour-target="compare"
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
  controlsHost: HTMLDivElement | null;
}) {
  const root = useRef<HTMLElement>(null);
  const pending = useRef<AbortController>(null);
  const revision = useRef(0);
  const [entry, setEntry] = useState<{ revision: number; view: View } | null>(
    null,
  );

  useLayoutEffect(() => () => pending.current?.abort(), []);
  useImperativeHandle(
    ref,
    () => ({
      root: () => root.current,
      async prepare(id, targetIndex, signal) {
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
        const view = await prepareView(id, lifetime);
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
          <SceneView view={entry.view} controlsHost={controlsHost} />
        </div>
      )}
    </section>
  );
}
