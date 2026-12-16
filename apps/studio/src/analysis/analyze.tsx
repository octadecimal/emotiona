import { useEffect, useState } from "react";
import { reportUnauthenticated } from "../auth/client";
import {
  jobIdPattern,
  readGenerationInput,
  readGenerationResult,
  requireGenerationOwner,
} from "../generation/client";
import {
  readRunDraft,
  type RunDraftIdentity,
} from "../generation/draft-identity";
import { DraftNotice } from "../generation/draft-notice";
import {
  useGenerationSelection,
  type SavedGenerationRun,
} from "../generation/selection";
import type { LinesDraft } from "../studio-preview/lines-draft";
import type { EditorProps } from "../studio-preview/registry";
import { decodeAnalysis, type Analysis } from "./evidence";
import { AnalysisReport } from "./view";

async function readNaturalEvidence(
  id: string,
  signal: AbortSignal,
): Promise<unknown> {
  if (!jobIdPattern.test(id)) throw new Error("Invalid generation result ID.");
  const response = await fetch(`/api/generation/jobs/${id}/analysis`, {
    signal,
  });
  if (response.status === 401 && !signal.aborted) reportUnauthenticated();
  if (!response.ok)
    throw new Error("The selected run evidence is unavailable.");
  return response.json();
}

function SelectedAnalysis({
  draft,
  run,
  owner,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  run: SavedGenerationRun;
  owner: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    | { analysis: Analysis; frozen: RunDraftIdentity | null }
    | { issue: string }
    | null
  >(null);
  const { id, inputDigest, resultDigest } = run;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void requireGenerationOwner(owner, signal)
      .then(() =>
        Promise.all([
          readGenerationInput(id, signal),
          readGenerationResult(id, signal),
          readNaturalEvidence(id, signal),
        ]),
      )
      .then(async ([input, result, natural]) => {
        await requireGenerationOwner(owner, signal);
        if (!signal.aborted) {
          setState({
            analysis: decodeAnalysis(
              { inputDigest, resultDigest },
              input,
              result,
              natural,
            ),
            frozen: readRunDraft(input.data),
          });
        }
      })
      .catch((error: unknown) => {
        if (!signal.aborted) {
          setState({
            issue:
              error instanceof Error
                ? error.message
                : "Could not load the selected generation evidence.",
          });
        }
      });
    return () => controller.abort();
  }, [id, inputDigest, resultDigest, owner, attempt]);
  if (state === null) return <p role="status">Loading generation evidence…</p>;
  if ("issue" in state)
    return (
      <div className="studio-preview-card">
        <p role="alert">{state.issue}</p>
        <button
          type="button"
          onClick={() => {
            setState(null);
            setAttempt((value) => value + 1);
          }}
        >
          Retry analysis
        </button>
      </div>
    );
  return (
    <>
      <DraftNotice draft={draft} frozen={state.frozen} />
      <AnalysisReport
        analysis={state.analysis}
        runId={id}
        selection={{ owner, run }}
      />
    </>
  );
}

export function Analyze({
  draft,
  available,
  openStage,
}: EditorProps<LinesDraft>) {
  const selection = useGenerationSelection();
  const run = selection?.current;
  return selection && run ? (
    <SelectedAnalysis
      key={`${selection.owner}/${run.id}/${run.inputDigest}/${run.resultDigest}`}
      owner={selection.owner}
      draft={draft}
      run={run}
    />
  ) : (
    <section className="studio-preview-card">
      <h2>Choose a generation result</h2>
      <p>
        Open a saved result in Generate to inspect its complete rounds and
        weighted returns.
      </p>
      {available.includes("generate") && (
        <button type="button" onClick={() => openStage("generate")}>
          Open Generate
        </button>
      )}
    </section>
  );
}
