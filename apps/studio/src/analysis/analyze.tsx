import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { readRunDraft, type RunDraftIdentity } from "../runs/draft-identity";
import { DraftNotice } from "../runs/draft-notice";
import {
  useGenerationSelection,
  type SavedGenerationRun,
} from "../runs/selection";
import { useStudioValue } from "../model/draft";
import { StageInspector } from "../stage-kit/inspector-slot";
import { analyzeView } from "../model/analyze-view";
import type { LinesDraft } from "../model/lines-draft";
import type { EditorProps } from "../model/registry";
import { useTourHost } from "../stage-kit/signals";
import { CompareRuns, type CompareRunsInspectorState } from "./compare-runs";
import type { Analysis } from "./evidence";
import {
  ParameterSweep,
  type ParameterSweepInspectorState,
} from "./parameter-sweep";
import { readAnalysisRun } from "./read-run";
import { AnalysisReport } from "./view";
import "./experiments.css";

function SelectedAnalysis({
  run,
  owner,
  draft,
  empty,
  onPlaytest,
  shellSections,
}: {
  run: SavedGenerationRun | null;
  owner: string;
  draft: EditorProps<LinesDraft>["draft"];
  empty: ReactNode;
  onPlaytest?: (() => void) | undefined;
  shellSections?: boolean | undefined;
}) {
  const revision = useStudioValue(draft.revision);
  const [compareState, setCompareState] =
    useState<CompareRunsInspectorState | null>(null);
  const [sweepState, setSweepState] =
    useState<ParameterSweepInspectorState | null>(null);
  const handleCompareState = useCallback(
    (next: CompareRunsInspectorState | null) => {
      setCompareState(next);
    },
    [],
  );
  const handleSweepState = useCallback((next: ParameterSweepInspectorState) => {
    setSweepState(next);
  }, []);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    run: SavedGenerationRun;
    attempt: number;
    data:
      | { analysis: Analysis; frozen: RunDraftIdentity | null }
      | { issue: string };
  }>();
  const state =
    loaded && loaded.run === run && loaded.attempt === attempt
      ? loaded.data
      : null;
  useEffect(() => {
    if (!run) return;
    const controller = new AbortController();
    const { signal } = controller;
    void readAnalysisRun(run, owner, signal)
      .then(({ analysis, input }) => {
        if (!signal.aborted) {
          setLoaded({
            run,
            attempt,
            data: { analysis, frozen: readRunDraft(input.data) },
          });
        }
      })
      .catch((error: unknown) => {
        if (!signal.aborted) {
          setLoaded({
            run,
            attempt,
            data: {
              issue:
                error instanceof Error
                  ? error.message
                  : "Could not load the selected generation evidence.",
            },
          });
        }
      });
    return () => controller.abort();
  }, [run, owner, attempt]);
  const waiting =
    run &&
    (state && "issue" in state ? (
      <div className="studio-preview-card">
        <p role="alert">{state.issue}</p>
        <button
          type="button"
          className="studio-preview-outline"
          onClick={() => setAttempt((value) => value + 1)}
        >
          Retry analysis
        </button>
      </div>
    ) : (
      <p role="status">Loading generation evidence…</p>
    ));
  const current = state && "analysis" in state ? state : null;
  return (
    <>
      {current && <DraftNotice draft={draft} frozen={current.frozen} />}
      <AnalysisReport
        {...(run &&
          current && {
            analysis: current.analysis,
            runId: run.id,
            selection: { owner, run },
          })}
        draft={revision.value}
        studioDraft={draft}
        compareState={compareState}
        sweepState={sweepState}
        empty={run ? waiting : empty}
        {...(onPlaytest ? { onPlaytest } : {})}
        {...(shellSections ? { shellSections } : {})}
        experiments={{
          compare: (
            <CompareRuns
              baseline={run}
              onInspectorStateChange={handleCompareState}
            />
          ),
          sweep: (
            <ParameterSweep
              owner={owner}
              draft={draft}
              onInspectorStateChange={handleSweepState}
            />
          ),
        }}
      />
    </>
  );
}

export function Analyze({
  available,
  openStage,
  openPlaytest,
  draft,
  shellSections,
}: EditorProps<LinesDraft>) {
  const selection = useGenerationSelection();
  const tourHost = useTourHost();
  const run = selection?.current ?? null;
  const settled = selection?.settled ?? true;
  const runKey = selection
    ? run
      ? `${selection.owner}/${run.id}/${run.inputDigest}/${run.resultDigest}`
      : selection.owner
    : null;
  const previousRunKey = useRef<string | null>(settled ? runKey : null);
  useLayoutEffect(() => {
    if (!settled) return;
    if (
      !tourHost?.active &&
      previousRunKey.current !== null &&
      runKey !== null &&
      previousRunKey.current !== runKey
    ) {
      analyzeView(draft).set(run ? "Overview" : "Parameter Sweep");
    }
    previousRunKey.current = runKey;
  }, [draft, run, runKey, settled, tourHost?.active]);
  const empty = (
    <section className="studio-preview-card">
      <h2>Choose a generation result</h2>
      <p>
        Open a saved result in Generate to inspect its complete rounds and
        weighted returns.
      </p>
      {available.includes("generate") && (
        <button
          type="button"
          className="studio-preview-soft"
          onClick={() => openStage("generate")}
        >
          Open Generate
        </button>
      )}
    </section>
  );
  if (!selection) {
    return (
      <>
        {empty}
        <StageInspector width="narrow" title="Range inspector">
          <p className="analysis-inspector-empty">
            Choose a generation result to inspect its payout ranges and session
            replays.
          </p>
        </StageInspector>
      </>
    );
  }
  return (
    <>
      <SelectedAnalysis
        key={runKey ?? selection.owner}
        owner={selection.owner}
        run={run}
        draft={draft}
        empty={empty}
        onPlaytest={
          openPlaytest
            ? () => openPlaytest({ fromStage: "analyze" })
            : undefined
        }
        {...(shellSections ? { shellSections } : {})}
      />
      {run && available.includes("export") && (
        <div className="studio-preview-actions studio-preview-next">
          <button
            type="button"
            className="studio-preview-primary"
            onClick={() => openStage("export")}
          >
            Review selected run for export
          </button>
        </div>
      )}
    </>
  );
}
