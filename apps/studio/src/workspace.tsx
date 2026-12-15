import { useEffect, useRef, useState } from "react";
import { Landscape } from "./landscape";
import { Optimize } from "./optimize/optimize";
import { ORIGINAL_THRESHOLDS } from "./optimize/study";
import { Playback } from "./playback";
import type { PlaybackRun, PlaybackShortage } from "./playback";
import type { SessionGame } from "./session";
import { parseRunSpec, PAYOUTS } from "./targets/service";
import type { Run, RunSpec, ServiceTransport } from "./targets/service";
import { bucketLabels, TargetsSheet } from "./targets/targets-sheet";
import { PageHeading } from "./views";

export interface WorkspaceRunActions {
  readonly openBucket?: (runId: string, bucketId: number) => void;
  readonly startExperiment?: (sourceRunId: string) => void;
}

interface WorkspaceRun {
  readonly id: string;
  readonly sourceRunId?: string;
  readonly swaps?: readonly {
    readonly retainedSeed: number;
    readonly replacementSeed: number;
  }[];
  readonly spec: RunSpec;
  readonly result: Run;
  readonly playback: PlaybackRun;
}

interface Editor {
  readonly spec: RunSpec;
  readonly shortage?: PlaybackShortage;
}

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
  const [activeRun, setActiveRun] = useState<WorkspaceRun | null>(null);
  const [editor, setEditor] = useState<Editor | null>({ spec: initialSpec });
  const [experiment, setExperiment] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const recoveryHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (activeRun) (recoveryHeading.current ?? heading.current)?.focus();
  }, [activeRun, editor, experiment]);

  function openEditor(entry: WorkspaceRun, shortage = shortageFor(entry)) {
    setExperiment(false);
    setEditor(shortage ? { spec: entry.spec, shortage } : { spec: entry.spec });
  }

  function generated(spec: RunSpec, result: Run, sourceRunId?: string) {
    const entry: WorkspaceRun = {
      id: crypto.randomUUID(),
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
    showRun(entry);
  }

  function showRun(entry: WorkspaceRun) {
    setActiveRun(entry);
    setEditor(null);
    setExperiment(false);
  }

  const playback = editor ? null : activeRun;
  const openBucket = actions?.openBucket;

  function startExperiment(sourceRunId: string) {
    if (playback?.id !== sourceRunId || !canExperiment(playback)) return;
    if (actions?.startExperiment) actions.startExperiment(sourceRunId);
    else setExperiment(true);
  }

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
                    value={playback?.id ?? ""}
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
                {playback && (
                  <>
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() => openEditor(playback)}
                    >
                      Edit targets
                    </button>
                    {!experiment && canExperiment(playback) && (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => startExperiment(playback.id)}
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
            {playback
              ? `Seed ${count.format(playback.spec.seed)} · ${playback.spec.quotas.mode === "fixed" ? "Explicit quotas" : "Fitted quotas"}`
              : game.kind === "example"
                ? "Payout quota case study"
                : "Personal game"}
          </p>
        </div>
      </section>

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
          />
        </>
      )}
      {playback && experiment && (
        <Optimize
          key={playback.id}
          spec={playback.spec}
          result={playback.result}
          transport={send}
          onBack={() => showRun(playback)}
          onGenerated={(spec, result) => generated(spec, result, playback.id)}
        />
      )}
      {playback && !experiment && (
        <Playback
          key={playback.id}
          run={playback.playback}
          headingRef={heading}
          recoveryLabel="Review shortfall and edit targets"
          onRecover={(shortage) => openEditor(playback, shortage)}
          onOpenBucket={
            openBucket && ((bucket) => openBucket(playback.id, bucket))
          }
        />
      )}
    </main>
  );
}
