import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { count } from "../../overview/format";
import { privateCopyExample, savedExamples } from "./saved-examples";
import type { ExampleRun } from "./saved-examples";
import type { KeepingControls } from "./KeepingScene";

function runLabel(run: ExampleRun) {
  return `Run ${run.ordinal} · ${run.kind === "pool" ? "Pool" : "Diagnostic"}`;
}

function RunPicker({
  runs,
  runId,
  onSelect,
}: {
  runs: readonly ExampleRun[];
  runId: string;
  onSelect: (run: ExampleRun) => void;
}) {
  return (
    <label className="keeping-run-picker">
      <span>Run</span>
      <select
        value={runId}
        onChange={(event) => {
          const selected = runs.find(
            (run) => run.runId === event.currentTarget.value,
          );
          if (selected) onSelect(selected);
        }}
      >
        {!runId && (
          <option value="" disabled>
            Select a run
          </option>
        )}
        {runs.map((run) => (
          <option value={run.runId} key={run.runId}>
            {runLabel(run)}
          </option>
        ))}
      </select>
    </label>
  );
}

function RunResult({ run }: { run: ExampleRun }) {
  return (
    <p className="keeping-facts">
      {count(run.summary.retained)} of {count(run.summary.poolSize)} kept ·{" "}
      {count(run.summary.drawBudget)} draws
    </p>
  );
}

export function OpenGameExample({
  showRestored,
  controls,
}: {
  showRestored: boolean;
  controls?: KeepingControls | null | undefined;
}) {
  const [showGames, setShowGames] = useState(false);
  const [restored, setRestored] = useState(showRestored);
  const [run, setRun] = useState<ExampleRun>();
  const list = useId();
  const privateGame = useRef<HTMLButtonElement>(null);
  const { owner, draft, ownerRuns } = savedExamples;

  useLayoutEffect(() => {
    if (controls && showGames) privateGame.current?.focus();
  }, [controls, showGames]);

  const chooser = (
    <>
      <button
        className="button button-secondary"
        type="button"
        aria-expanded={showGames}
        aria-controls={list}
        data-tour-focus={controls ? "" : undefined}
        onClick={() => setShowGames(!showGames)}
      >
        Open game
      </button>
      <div id={list} hidden={!showGames}>
        <p className="keeping-facts">My games</p>
        <button
          className="button button-secondary"
          type="button"
          ref={privateGame}
          onClick={() => {
            setRestored(true);
            setRun(undefined);
            controls?.attempt.complete(
              "The owner’s private draft was restored.",
            );
          }}
        >
          {owner.title} · Private
        </button>
      </div>
    </>
  );

  return (
    <div className="keeping-perspectives">
      {!showRestored && (
        <div className="keeping-panel">
          <h3>Signed-out example</h3>
          <p>Sign in to reopen a personal game.</p>
        </div>
      )}
      <div className="keeping-panel">
        <h3>Signed-in owner example</h3>
        {controls === undefined
          ? chooser
          : controls && !controls.attempt.outcome
            ? createPortal(
                <div className="keeping-replay-controls">{chooser}</div>,
                controls.host,
              )
            : null}
        {restored && (
          <div
            className="keeping-restored"
            data-keeping-target="restored-draft"
          >
            <div role="status">
              <h4>Targets draft restored</h4>
              <p className="keeping-facts">
                Candidate budget {count(Number(draft.targets.budget))} · target
                RTP {draft.targets.rtpPercent}%
              </p>
              <p>
                A personal draft is autosaved and private. This temporary
                Midnight Valley workspace clears when you return.
              </p>
            </div>
            <RunPicker
              runs={ownerRuns.runs}
              runId={run?.runId ?? ""}
              onSelect={setRun}
            />
            {run && <RunResult run={run} />}
          </div>
        )}
      </div>
    </div>
  );
}

export function ShareGameExample({
  showSettings,
  showCopy,
  controls,
}: {
  showSettings: boolean;
  showCopy: boolean;
  controls?: KeepingControls | null | undefined;
}) {
  const { publicOwner, reader, readerRuns } = savedExamples;
  const initial = readerRuns.runs.find(
    (item) => item.runId === reader.readerRunId,
  );
  const [settings, setSettings] = useState(showSettings);
  const [run, setRun] = useState(initial);
  const [copy, setCopy] = useState(() =>
    showCopy && initial ? privateCopyExample(initial) : undefined,
  );
  const settingsPanel = useId();
  const settingsButton = (
    <button
      className="button button-secondary"
      type="button"
      aria-expanded={settings}
      aria-controls={settingsPanel}
      data-tour-focus={controls ? "" : undefined}
      onClick={() => {
        setSettings(!settings);
        if (!settings)
          controls?.attempt.complete(
            "Game Settings shows Public for this example.",
          );
      }}
    >
      Game Settings
    </button>
  );

  return (
    <div className="keeping-perspectives">
      {!showCopy && (
        <div className="keeping-panel">
          <h3>Signed-in owner example</h3>
          {controls === undefined
            ? settingsButton
            : controls && !controls.attempt.outcome
              ? createPortal(
                  <div className="keeping-replay-controls">
                    {settingsButton}
                  </div>,
                  controls.host,
                )
              : null}
          <div
            id={settingsPanel}
            hidden={!settings}
            data-keeping-target="sharing-audience"
          >
            <h4>Who can open this game?</h4>
            <p className="keeping-facts">
              <span className="keeping-audience">{publicOwner.visibility}</span>{" "}
              · Confirmed audience
            </p>
            <p>
              Choose Public for signed-in members, or Private for access only by
              the owner.
            </p>
          </div>
        </div>
      )}
      <div className="keeping-panel">
        <h3>Signed-in public reader example</h3>
        <p className="keeping-facts">Completed runs · View only</p>
        <RunPicker
          runs={readerRuns.runs}
          runId={run?.runId ?? ""}
          onSelect={(selected) => {
            setRun(selected);
            setCopy(undefined);
          }}
        />
        {run && <RunResult run={run} />}
        <button
          className="button button-secondary"
          type="button"
          data-keeping-target={showCopy ? undefined : "reader-copy"}
          onClick={() => {
            if (run) setCopy(privateCopyExample(run));
          }}
        >
          Copy run
        </button>
        {copy && (
          <div
            className="keeping-restored"
            role="status"
            data-keeping-target={showCopy ? "reader-copy" : undefined}
          >
            <h4>Private copy example</h4>
            <p className="keeping-facts">
              {copy.game.title} · {copy.history.runs.length} run · owned by{" "}
              {copy.game.owner}
            </p>
            <p>
              In Studio, the copy has its own game and run settings. Changes to
              the copy leave the original intact.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
