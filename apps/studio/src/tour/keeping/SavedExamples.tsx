import { useId, useState } from "react";
import { count } from "../../overview/format";
import { privateCopyExample, savedExamples } from "./saved-examples";
import type { ExampleRun } from "./saved-examples";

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

export function OpenGameExample({ showRestored }: { showRestored: boolean }) {
  const [showGames, setShowGames] = useState(false);
  const [restored, setRestored] = useState(showRestored);
  const [run, setRun] = useState<ExampleRun>();
  const list = useId();
  const { owner, draft, ownerRuns } = savedExamples;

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
        <button
          className="button button-secondary"
          type="button"
          aria-expanded={showGames}
          aria-controls={list}
          onClick={() => setShowGames(!showGames)}
        >
          Open game
        </button>
        <div id={list} hidden={!showGames}>
          <p className="keeping-facts">My games</p>
          <button
            className="button button-secondary"
            type="button"
            onClick={() => {
              setRestored(true);
              setRun(undefined);
            }}
          >
            {owner.title} · Private
          </button>
        </div>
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
}: {
  showSettings: boolean;
  showCopy: boolean;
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

  return (
    <div className="keeping-perspectives">
      {!showCopy && (
        <div className="keeping-panel">
          <h3>Signed-in owner example</h3>
          <button
            className="button button-secondary"
            type="button"
            aria-expanded={settings}
            aria-controls={settingsPanel}
            onClick={() => setSettings(!settings)}
          >
            Game Settings
          </button>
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
          data-keeping-target="reader-copy"
          onClick={() => {
            if (run) setCopy(privateCopyExample(run));
          }}
        >
          Copy run
        </button>
        {copy && (
          <div className="keeping-restored" role="status">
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
