import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Buckets, initialBucketView, selectBucket } from "./buckets/buckets";
import type { BucketView } from "./buckets/buckets";
import { Compare } from "./compare/compare";
import { Landscape } from "./landscape";
import { Optimize } from "./optimize/optimize";
import { ORIGINAL_THRESHOLDS } from "./optimize/study";
import { liveOverview } from "./overview/live-run";
import { Overview } from "./overview/overview";
import type { OverviewEdit } from "./overview/types";
import { Playback } from "./playback";
import type { PlaybackRun, PlaybackShortage } from "./playback";
import type { SessionGame } from "./session";
import { createServiceClient, parseRunSpec, PAYOUTS } from "./targets/service";
import type {
  Run,
  RunSpec,
  ServiceTransport,
  Swap,
  SwapResult,
} from "./targets/service";
import { bucketLabels, TargetsSheet } from "./targets/targets-sheet";
import { PageHeading } from "./views";
import "./workspace-run-nav.css";

export interface WorkspaceRunActions {
  readonly openBucket?: (runId: string, bucketId: number) => void;
  readonly startExperiment?: (sourceRunId: string) => void;
}

export interface WorkspaceRun {
  readonly id: string;
  readonly gameId: string;
  readonly sourceRunId?: string;
  readonly spec: RunSpec;
  readonly result: Run;
  readonly playback: PlaybackRun;
  readonly swaps?: readonly Swap[];
  readonly edit?: SwapResult;
}

interface Editor {
  readonly spec: RunSpec;
  readonly shortage?: PlaybackShortage;
  readonly focusField?: OverviewEdit["field"] | undefined;
}

const runViews = ["Overview", "Playback", "Buckets", "Compare"] as const;

const initialSpec = parseRunSpec({
  seed: 48_291,
  budget: 500_000,
  poolSize: 100_000,
  rtpPercent: 96,
  hitPercent: 30,
  volatility: "medium",
  quotas: { mode: "fitted" },
  thresholds: ORIGINAL_THRESHOLDS,
});

const send: ServiceTransport = (path, body, signal) =>
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal,
  });

const count = new Intl.NumberFormat("en-US");
const service = createServiceClient(send);
const noSwaps: readonly Swap[] = [];

function canExperiment(run: WorkspaceRun): boolean {
  return run.spec.budget >= run.spec.poolSize && (run.swaps?.length ?? 0) === 0;
}

function shortageFor({
  spec,
  result,
}: WorkspaceRun): PlaybackShortage | undefined {
  const missing = spec.poolSize - result.retained.count;
  if (missing === 0) return undefined;
  return {
    missing,
    deficits: result.plan.quotas.flatMap((quota, bucket) => {
      const remaining = quota - result.retained.counts[bucket]!;
      return remaining > 0 ? [{ bucket, missing: remaining }] : [];
    }),
  };
}

export function Workspace({
  game,
  actions,
}: {
  game: SessionGame;
  actions: WorkspaceRunActions | undefined;
}) {
  const [runs, setRuns] = useState<readonly WorkspaceRun[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>({ spec: initialSpec });
  const [experiment, setExperiment] = useState(false);
  const [selectedView, setView] =
    useState<(typeof runViews)[number]>("Playback");
  const [bucketViews, setBucketViews] = useState<
    Readonly<Record<string, BucketView>>
  >({});
  const [replay, setReplay] = useState<{ draw: number; revision: number }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const bucketHeading = useRef<HTMLHeadingElement>(null);
  const recoveryHeading = useRef<HTMLHeadingElement>(null);
  const overviewTab = useRef<HTMLButtonElement>(null);
  const restoreOverviewFocus = useRef(false);
  const activeRun = runs.find(({ id }) => id === activeId);
  const visibleRun = editor ? null : activeRun;
  const canCompare =
    visibleRun &&
    runs.some(
      (run) => run.id !== visibleRun.id && run.gameId === visibleRun.gameId,
    );
  const view =
    selectedView === "Compare" && !canCompare ? "Playback" : selectedView;
  const currentRun = useRef<WorkspaceRun | null | undefined>(null);

  useLayoutEffect(() => {
    currentRun.current = experiment ? null : visibleRun;
    return () => {
      currentRun.current = null;
    };
  }, [visibleRun, experiment]);

  useEffect(() => {
    if (!activeId || editor?.focusField || experiment) return;
    if (restoreOverviewFocus.current) {
      restoreOverviewFocus.current = false;
      overviewTab.current?.focus();
      return;
    }
    if (!editor && (view === "Overview" || view === "Compare")) return;
    const target =
      !editor && view === "Buckets"
        ? bucketHeading.current
        : (recoveryHeading.current ?? heading.current);
    target?.focus();
  }, [activeId, editor, experiment, view]);

  function openEditor(
    entry: WorkspaceRun,
    shortage = shortageFor(entry),
    focusField?: Editor["focusField"],
  ) {
    setExperiment(false);
    setEditor(
      shortage
        ? { spec: entry.spec, shortage, focusField }
        : { spec: entry.spec, focusField },
    );
  }

  function tightenBudget({ spec }: WorkspaceRun) {
    const budget =
      spec.budget === 500_000 && spec.poolSize === 100_000
        ? 110_000
        : spec.budget;
    setEditor({ spec: { ...spec, budget }, focusField: "budget" });
  }

  function generated(spec: RunSpec, result: Run, sourceRunId?: string) {
    const entry: WorkspaceRun = {
      id: crypto.randomUUID(),
      gameId: game.id,
      ...(sourceRunId === undefined ? {} : { sourceRunId }),
      spec,
      result,
      playback: {
        bucketIndices: result.drawBuckets,
        quotas: result.plan.quotas,
        payouts: PAYOUTS,
        bucketLabels,
        startingSeed: spec.seed,
        targetRtp: spec.rtpPercent,
      },
    };
    setRuns((previous) => [...previous, entry]);
    setView("Playback");
    showRun(entry);
  }

  function showRun(entry: WorkspaceRun) {
    if (entry.id !== activeId || editor) setReplay(undefined);
    setActiveId(entry.id);
    setEditor(null);
    setExperiment(false);
  }

  function updateBucketView(
    runId: string,
    change: (view: BucketView) => BucketView,
  ) {
    setBucketViews((previous) => ({
      ...previous,
      [runId]: change(previous[runId] ?? initialBucketView),
    }));
  }

  function openBucket(runId: string, index: number) {
    if (
      runId !== currentRun.current?.id ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= bucketLabels.length
    )
      return;
    if (actions?.openBucket) {
      actions.openBucket(runId, index);
      return;
    }
    updateBucketView(runId, (previous) => selectBucket(previous, index));
    setView("Buckets");
  }

  function runExperiment(sourceRunId: string) {
    const source = currentRun.current;
    if (experiment || sourceRunId !== source?.id || !canExperiment(source))
      return;
    if (actions?.startExperiment) actions.startExperiment(source.id);
    else setExperiment(true);
  }

  const experimentAction =
    visibleRun && !experiment && canExperiment(visibleRun)
      ? runExperiment
      : undefined;
  const overview = useMemo(
    () =>
      view === "Overview" && visibleRun && !experiment
        ? liveOverview(visibleRun.id, visibleRun.spec, visibleRun.result)
        : null,
    [view, visibleRun, experiment],
  );

  return (
    <main className="studio-container workspace">
      <section className="landscape-frame workspace-frame">
        <Landscape />
        <div className="workspace-identity">
          <div className="workspace-title">
            <div className="workspace-game-title">
              <PageHeading>{game.name}</PageHeading>
              {game.kind === "example" && (
                <span className="example-badge">Example</span>
              )}
            </div>
            {activeRun && (
              <div className="workspace-run-actions">
                <label className="workspace-run-picker">
                  <span className="sr-only">Run</span>
                  <select
                    value={visibleRun?.id ?? ""}
                    onChange={(event) => {
                      const run = runs.find(
                        ({ id }) => id === event.currentTarget.value,
                      );
                      if (run) showRun(run);
                    }}
                  >
                    {editor && (
                      <option value="" disabled>
                        Select a run
                      </option>
                    )}
                    {runs.map(({ id, spec, swaps }, index) => (
                      <option value={id} key={id}>
                        {game.kind === "example" ? "Example · " : ""}
                        Run {index + 1}
                        {(swaps?.length ?? 0) > 0 ? " · Edited" : ""}
                        {" · "}
                        {count.format(spec.budget)} draws
                      </option>
                    ))}
                  </select>
                </label>
                {visibleRun && (
                  <>
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() => openEditor(visibleRun)}
                    >
                      Edit targets
                    </button>
                    {view === "Playback" && experimentAction && (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => experimentAction(visibleRun.id)}
                      >
                        Start experiment
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          <p>
            {visibleRun
              ? `Seed ${count.format(visibleRun.spec.seed)} · ${visibleRun.spec.quotas.mode === "fixed" ? "Explicit quotas" : "Fitted quotas"}`
              : game.kind === "example"
                ? "Payout quota case study"
                : "Personal game"}
          </p>
        </div>
      </section>

      {visibleRun && !experiment && (
        <nav aria-label="Run views" className="workspace-run-nav">
          {runViews
            .filter((item) => item !== "Compare" || canCompare)
            .map((item) => (
              <button
                key={item}
                type="button"
                ref={item === "Overview" ? overviewTab : undefined}
                aria-current={view === item ? "page" : undefined}
                onClick={() => setView(item)}
              >
                {item}
              </button>
            ))}
        </nav>
      )}
      {editor && (
        <>
          {editor.shortage && (
            <section
              className="workspace-shortage"
              aria-labelledby="workspace-shortage-title"
            >
              <h2
                id="workspace-shortage-title"
                ref={recoveryHeading}
                tabIndex={-1}
              >
                {count.format(editor.shortage.missing)}{" "}
                {editor.shortage.missing === 1 ? "seed" : "seeds"} missing from
                this run
              </h2>
              <ul aria-label="Bucket deficits">
                {editor.shortage.deficits.map(({ bucket, missing }) => (
                  <li key={bucket}>
                    {bucketLabels[bucket]} needs {count.format(missing)} more
                  </li>
                ))}
              </ul>
            </section>
          )}
          <TargetsSheet
            game={game}
            initialSpec={editor.spec}
            transport={send}
            onGenerated={generated}
            embedded
            headingRef={heading}
            focusField={editor.focusField}
          />
        </>
      )}
      {visibleRun && experiment && (
        <Optimize
          key={visibleRun.id}
          spec={visibleRun.spec}
          result={visibleRun.result}
          transport={send}
          onBack={() => {
            restoreOverviewFocus.current = view === "Overview";
            setExperiment(false);
          }}
          onGenerated={(spec, result) => generated(spec, result, visibleRun.id)}
        />
      )}
      {visibleRun && overview && (
        <Overview
          embedded
          run={overview.run}
          history={overview.history}
          onSelectBucket={({ runId, bucketId }) =>
            openBucket(runId, Number(bucketId))
          }
          onRequestEdit={({ field }) =>
            openEditor(visibleRun, undefined, field)
          }
          onStartExperiment={experimentAction}
          onTightenBudget={
            visibleRun.spec.budget > visibleRun.spec.poolSize
              ? () => tightenBudget(visibleRun)
              : undefined
          }
        />
      )}
      {visibleRun && view === "Compare" && !experiment && (
        <Compare
          key={visibleRun.id}
          active={visibleRun}
          runs={runs}
          request={service.compare}
        />
      )}
      {visibleRun && view !== "Overview" && !experiment && (
        <>
          <div hidden={view !== "Playback"}>
            <Playback
              key={`${visibleRun.id}:${replay?.revision ?? 0}`}
              run={visibleRun.playback}
              headingRef={heading}
              initialDraw={replay?.draw}
              visible={view === "Playback"}
              edited={(visibleRun.swaps?.length ?? 0) > 0}
              recoveryLabel="Review shortfall and edit targets"
              onRecover={(shortage) => openEditor(visibleRun, shortage)}
              onOpenBucket={(bucket) => openBucket(visibleRun.id, bucket)}
            />
          </div>
          {view === "Buckets" && (
            <Buckets
              key={visibleRun.id}
              spec={visibleRun.spec}
              original={visibleRun.result}
              swaps={visibleRun.swaps ?? noSwaps}
              edit={visibleRun.edit}
              headingRef={bucketHeading}
              view={bucketViews[visibleRun.id] ?? initialBucketView}
              onChange={(change) => updateBucketView(visibleRun.id, change)}
              onReplay={(draw) => {
                setReplay((previous) => ({
                  draw,
                  revision: (previous?.revision ?? 0) + 1,
                }));
                setView("Playback");
              }}
              requestSwaps={(swaps, signal) =>
                service.swap(visibleRun.spec, visibleRun.result, swaps, signal)
              }
              onSwaps={(swaps, edit) => {
                if (visibleRun !== currentRun.current) return;
                setRuns((previous) =>
                  previous.map((entry) =>
                    entry === visibleRun ? { ...entry, swaps, edit } : entry,
                  ),
                );
              }}
            />
          )}
        </>
      )}
    </main>
  );
}
