import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { RunDock } from "../../workspace-run-dock";
import { openReelDraft } from "../draft/draft";
import type { RawReelDraft } from "../draft/draft";
import { ReelDraftEditor } from "../draft/reel-draft-editor";
import type { AppliedReelDraft } from "../draft/reel-draft-editor";
import { REEL_BUNDLE_BYTES } from "../draft/wire";
import type { ReelSwap } from "../draft/wire";
import type { SwapResult } from "../../targets/service";
import { modelNames } from "./comparison";
import type { HistoryRun } from "./comparison";
import { Overview, Playback, Buckets, Checks } from "./views";
import { Compare } from "./compare-view";
import { SeedDetail } from "./seed-detail";
import type { ReelWorkspaceClient } from "./service";
import "./workspace.css";

const views = ["Overview", "Playback", "Buckets", "Checks", "Compare"] as const;
type View = (typeof views)[number];
type ReelEntry = Extract<HistoryRun, { apiVersion: 3 }>;

export interface ReelWorkspaceProps {
  readonly game: { readonly id: string; readonly title: string };
  readonly initial: AppliedReelDraft;
  readonly initialEditor?: RawReelDraft | null;
  readonly initialHistory?: readonly HistoryRun[];
  readonly client: ReelWorkspaceClient;
}

function downloadBundle(raw: Uint8Array) {
  const url = URL.createObjectURL(
    new Blob([Uint8Array.from(raw)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "reel-run.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function ReelWorkspace({
  game,
  initial,
  initialEditor,
  initialHistory = [],
  client,
}: ReelWorkspaceProps) {
  const [applied, setApplied] = useState(initial);
  const [editor, setEditor] = useState(initialEditor ?? initial.draft);
  const [editorSession, setEditorSession] = useState(0);
  const [history, setHistory] = useState(() =>
    initialHistory.filter((entry) => entry.gameId === game.id),
  );
  const [selected, setSelected] = useState<
    Partial<Record<HistoryRun["apiVersion"], string>>
  >({});
  const [model, setModel] = useState<HistoryRun["apiVersion"]>(3);
  const [view, setView] = useState<View>("Overview");
  const [targets, setTargets] = useState(false);
  const [seed, setSeed] = useState<number>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState("");
  const request = useRef<AbortController>(null);
  const file = useRef<HTMLInputElement>(null);
  const modelHistory = history.filter(({ apiVersion }) => apiVersion === model);
  const entry =
    modelHistory.find(({ id }) => id === selected[model]) ?? modelHistory[0];
  const reel = entry?.apiVersion === 3 ? entry : undefined;

  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [],
  );

  function clearRequest() {
    request.current?.abort();
    request.current = null;
    setBusy("");
    setError("");
    setStatus("");
  }

  async function perform<T>(
    label: string,
    work: (signal: AbortSignal) => Promise<T>,
    complete: (value: T) => void,
  ) {
    clearRequest();
    const controller = new AbortController();
    request.current = controller;
    setBusy(label);
    try {
      const value = await work(controller.signal);
      if (request.current === controller) complete(value);
    } catch (failure) {
      if (request.current === controller)
        setError(
          failure instanceof Error
            ? failure.message
            : "The reel operation failed.",
        );
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy("");
      }
    }
  }

  function showEntry(next: ReelEntry) {
    setHistory((previous) => [next, ...previous]);
    setSelected((previous) => ({ ...previous, 3: next.id }));
    setModel(3);
    setView("Overview");
    setTargets(false);
    setSeed(undefined);
  }

  function generate() {
    void perform(
      "Generating reel run…",
      (signal) => client.generate(applied.spec, signal, applied.plan),
      (submitted) => {
        showEntry({
          id: crypto.randomUUID(),
          apiVersion: 3,
          label:
            "Seed " +
            submitted.spec.seed +
            " · " +
            submitted.spec.budget +
            " draws",
          gameId: game.id,
          gameTitle: game.title,
          submitted,
        });
        setStatus("Run generated.");
      },
    );
  }

  function changeModel(value: string) {
    if (value !== "1" && value !== "2" && value !== "3") return;
    clearRequest();
    setModel(value === "1" ? 1 : value === "2" ? 2 : 3);
    setTargets(false);
    setView("Overview");
    setSeed(undefined);
  }

  function editTargets(recovery?: ReelEntry) {
    clearRequest();
    setSeed(undefined);
    if (recovery) {
      setEditor(openReelDraft(recovery.submitted.spec));
      setStatus(
        "Keep the draw budget and choose a different start seed to retry this run.",
      );
    }
    setEditorSession((previous) => previous + 1);
    setTargets(true);
  }

  function updatePool(
    source: ReelEntry,
    swaps: readonly ReelSwap[],
    edit: SwapResult,
    message: string,
  ) {
    setHistory((previous) =>
      previous.map((item) =>
        item.id === source.id ? { ...source, swaps, edit } : item,
      ),
    );
    setStatus(message);
  }

  function swap(
    source: ReelEntry,
    retainedSeed: number,
    replacementSeed: number,
  ) {
    const swaps = [...(source.swaps ?? []), { retainedSeed, replacementSeed }];
    void perform(
      "Verifying seed swap…",
      (signal) => client.swap(source.submitted, swaps, signal),
      (next) => {
        updatePool(source, swaps, next, "Seed swapped.");
        setSeed(replacementSeed);
      },
    );
  }

  function undo(source: ReelEntry) {
    const swaps = source.swaps?.slice(0, -1) ?? [];
    void perform(
      "Verifying undo…",
      (signal) => client.swap(source.submitted, swaps, signal),
      (next) => {
        updatePool(source, swaps, next, "Swap undone.");
        setSeed(undefined);
      },
    );
  }

  function importBundle(event: ChangeEvent<HTMLInputElement>) {
    const selectedFile = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!selectedFile) return;
    void perform(
      "Verifying reel bundle…",
      async (signal) => {
        if (selectedFile.size > REEL_BUNDLE_BYTES)
          throw new Error("Choose a reel bundle no larger than 16 MiB.");
        return client.replay(
          new Uint8Array(await selectedFile.arrayBuffer()),
          game.id,
          signal,
        );
      },
      ({ bundle, submitted, swaps, edit }) => {
        showEntry({
          id: crypto.randomUUID(),
          apiVersion: 3,
          label: "Imported · seed " + submitted.spec.seed,
          gameId: bundle.gameId,
          gameTitle: bundle.title,
          submitted,
          swaps,
          edit,
        });
        setStatus("Replay verified.");
      },
    );
  }

  function changeView(next: View) {
    clearRequest();
    setTargets(false);
    setSeed(undefined);
    setView(next);
  }

  return (
    <div className="reel-workspace">
      <header className="studio-header">
        <div className="studio-container reel-workspace-header">
          <div>
            <h1>Reel workspace</h1>
            <p>{game.title}</p>
          </div>
          <label>
            Model
            <select
              value={model}
              onChange={(event) => changeModel(event.currentTarget.value)}
            >
              {[3, 2, 1].map((value) => (
                <option key={value} value={value}>
                  {modelNames[value as keyof typeof modelNames]}
                </option>
              ))}
            </select>
          </label>
          <div className="reel-workspace-actions">
            <button
              type="button"
              disabled={model !== 3}
              onClick={() => {
                if (targets) changeView(view);
                else editTargets();
              }}
            >
              {targets ? "Back to run" : "Targets"}
            </button>
            <button
              type="button"
              className="reel-primary"
              disabled={model !== 3 || targets || Boolean(busy)}
              onClick={generate}
            >
              Generate
            </button>
            <button
              type="button"
              disabled={!reel || Boolean(busy) || targets}
              onClick={() => {
                if (reel)
                  void perform(
                    "Exporting reel bundle…",
                    (signal) => client.export(reel, signal),
                    (raw) => {
                      downloadBundle(raw);
                      setStatus("Reel bundle downloaded.");
                    },
                  );
              }}
            >
              Export
            </button>
            <button type="button" onClick={() => file.current?.click()}>
              Import
            </button>
            <input
              ref={file}
              type="file"
              aria-label="Import reel bundle"
              accept=".json,application/json"
              onChange={importBundle}
              hidden
            />
          </div>
        </div>
      </header>
      <main className="studio-container reel-workspace-main">
        <RunDock
          current={targets ? "Targets" : view}
          runId={entry?.id ?? null}
          picker={
            <label className="reel-workspace-history">
              <span>Run history</span>
              <select
                value={entry?.id ?? ""}
                disabled={!modelHistory.length}
                onChange={(event) => {
                  const id = event.currentTarget.value;
                  setSelected((previous) => ({ ...previous, [model]: id }));
                  changeView("Overview");
                }}
              >
                {!modelHistory.length && <option value="">No runs</option>}
                {modelHistory.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          }
        >
          {views.map((name) => (
            <button
              key={name}
              type="button"
              aria-current={!targets && view === name ? "page" : undefined}
              disabled={!entry && name !== "Overview"}
              onClick={() => changeView(name)}
            >
              {name}
            </button>
          ))}
        </RunDock>
        <div aria-live="polite">{busy || status}</div>
        {error && (
          <p role="alert" className="reel-workspace-warning">
            {error}
          </p>
        )}
        {targets ? (
          <ReelDraftEditor
            key={editorSession}
            initial={applied.draft}
            initialEditor={editor}
            initialForecast={applied.forecast}
            client={client.draft}
            onDraftChange={setEditor}
            onApply={(application) => {
              clearRequest();
              setApplied(application);
              setEditor(application.draft);
              setTargets(false);
              setStatus("Targets applied. Generate to use the updated draft.");
            }}
          />
        ) : !entry ? (
          <section className="reel-workspace-card">
            <h2>Overview</h2>
            <p>
              {model === 3
                ? "Generate a run from the applied reel draft."
                : "No submitted runs for this model."}
            </p>
            {model === 3 && (
              <p>
                {applied.spec.model.columns}×{applied.spec.model.rows} ·{" "}
                {applied.spec.model.rules.mode === "lines"
                  ? "Lines"
                  : "Any Pays"}{" "}
                · Seed {applied.spec.seed} · {applied.spec.budget} draws ·{" "}
                {applied.spec.poolSize} places
              </p>
            )}
          </section>
        ) : (
          <div key={entry.id + "/" + view}>
            {view === "Overview" && (
              <Overview
                entry={entry}
                onRecover={reel ? () => editTargets(reel) : undefined}
              />
            )}
            {view === "Playback" && (
              <Playback entry={entry} onInspect={setSeed} />
            )}
            {view === "Buckets" && (
              <Buckets
                entry={entry}
                busy={Boolean(busy)}
                onInspect={setSeed}
                onUndo={undo}
              />
            )}
            {view === "Checks" && (
              <Checks
                entry={entry}
                onRecover={reel ? () => editTargets(reel) : undefined}
              />
            )}
            {view === "Compare" && (
              <Compare active={entry} history={history} client={client} />
            )}
            {reel &&
              seed !== undefined &&
              (view === "Playback" || view === "Buckets") && (
                <SeedDetail
                  key={seed}
                  entry={reel}
                  seed={seed}
                  client={client}
                  busy={Boolean(busy)}
                  onClose={() => setSeed(undefined)}
                  onSwap={view === "Buckets" ? swap : undefined}
                />
              )}
          </div>
        )}
      </main>
    </div>
  );
}
