import { useEffect, useMemo, useRef, useState } from "react";
import { Landscape } from "./landscape";
import { liveOverview } from "./overview/live-run";
import { Overview } from "./overview/overview";
import type { OverviewEdit } from "./overview/types";
import { Playback } from "./playback";
import type { PlaybackRun, PlaybackShortage } from "./playback";
import type { SessionGame } from "./session";
import { parseRunSpec, PAYOUTS } from "./targets/service";
import type { Run, RunSpec, ServiceTransport } from "./targets/service";
import { bucketLabels, TargetsSheet } from "./targets/targets-sheet";
import { PageHeading } from "./views";
import "./workspace-run-nav.css";

export interface WorkspaceRunActions {
  readonly openBucket?: (runId: string, bucketId: number) => void;
  readonly startExperiment?: (sourceRunId: string) => void;
}

interface WorkspaceRun {
  readonly id: string;
  readonly spec: RunSpec;
  readonly result: Run;
  readonly playback: PlaybackRun;
}

interface Editor {
  readonly spec: RunSpec;
  readonly shortage?: PlaybackShortage;
  readonly focusField?: OverviewEdit["field"] | undefined;
}

const runViews = ["Overview", "Playback"] as const;

const initialSpec = parseRunSpec({
  seed: 48_291,
  budget: 500_000,
  poolSize: 100_000,
  rtpPercent: 96,
  hitPercent: 30,
  volatility: "medium",
  quotas: { mode: "fitted" },
  thresholds: [0.776, 0.87, 0.931, 0.969, 0.986, 0.995, 0.9986, 0.9997, 1],
});

const send: ServiceTransport = (path, body, signal) =>
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal,
  });

const count = new Intl.NumberFormat("en-US");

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
  const [activeRun, setActiveRun] = useState<WorkspaceRun | null>(null);
  const [view, setView] = useState<(typeof runViews)[number]>("Playback");
  const [editor, setEditor] = useState<Editor | null>({ spec: initialSpec });
  const heading = useRef<HTMLHeadingElement>(null);
  const recoveryHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (activeRun && !editor?.focusField)
      (recoveryHeading.current ?? heading.current)?.focus();
  }, [activeRun, editor]);

  function openEditor(
    entry: WorkspaceRun,
    shortage = shortageFor(entry),
    focusField?: Editor["focusField"],
  ) {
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

  function generated(spec: RunSpec, result: Run) {
    const entry: WorkspaceRun = {
      id: crypto.randomUUID(),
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
    setActiveRun(entry);
    setEditor(null);
  }

  const visibleRun = editor ? null : activeRun;
  const { openBucket, startExperiment } = actions ?? {};
  const runExperiment =
    visibleRun && visibleRun.spec.budget >= visibleRun.spec.poolSize
      ? startExperiment
      : undefined;
  const overview = useMemo(
    () =>
      view === "Overview" && visibleRun
        ? liveOverview(visibleRun.id, visibleRun.spec, visibleRun.result)
        : null,
    [view, visibleRun],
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
                    {runs.map(({ id, spec }, index) => (
                      <option value={id} key={id}>
                        {game.kind === "example" ? "Example · " : ""}
                        Run {index + 1} · {count.format(spec.budget)} draws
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
                    {view === "Playback" && runExperiment && (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => runExperiment(visibleRun.id)}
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

      {visibleRun && (
        <nav aria-label="Run views" className="workspace-run-nav">
          {runViews.map((item) => (
            <button
              key={item}
              type="button"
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
      {visibleRun && overview && (
        <Overview
          embedded
          run={overview.run}
          history={overview.history}
          onSelectBucket={
            openBucket &&
            (({ runId, bucketId }) => openBucket(runId, Number(bucketId)))
          }
          onRequestEdit={({ field }) =>
            openEditor(visibleRun, undefined, field)
          }
          onStartExperiment={runExperiment}
          onTightenBudget={
            visibleRun.spec.budget > visibleRun.spec.poolSize
              ? () => tightenBudget(visibleRun)
              : undefined
          }
        />
      )}
      {visibleRun && view === "Playback" && (
        <Playback
          key={visibleRun.id}
          run={visibleRun.playback}
          headingRef={heading}
          recoveryLabel="Review shortfall and edit targets"
          onRecover={(shortage) => openEditor(visibleRun, shortage)}
          onOpenBucket={
            openBucket && ((bucket) => openBucket(visibleRun.id, bucket))
          }
        />
      )}
    </main>
  );
}
