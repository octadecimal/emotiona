import { useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import type { SavedReelDraft } from "../../games/reel-draft";
import { draftForecast, draftRunSpec } from "../draft/draft";
import { sameSymbolValue } from "../../symbols/results";
import { ReelDraftEditor } from "../draft/reel-draft-editor";
import type { AppliedReelDraft } from "../draft/reel-draft-editor";
import type { SubmittedReelRun } from "./run";
import type { ReelWorkspaceClient } from "./service";
import { useReelRequest } from "../draft/use-reel-request";
import { useReelOperation } from "./use-reel-operation";

export function ReelTargets({
  initial,
  modelSelector,
  headingRef,
  starter,
  recovery,
  client,
  onSave,
  onGenerated,
}: {
  initial: SavedReelDraft;
  modelSelector: ReactNode;
  headingRef: Ref<HTMLHeadingElement>;
  starter: boolean;
  recovery: boolean;
  client: ReelWorkspaceClient;
  onSave: (draft: SavedReelDraft) => boolean;
  onGenerated: (run: SubmittedReelRun, draft: SavedReelDraft) => void;
}) {
  const [openingDraft] = useState(initial);
  const [attempt, retry] = useState(0);
  const [application, setApplication] = useState<AppliedReelDraft>();
  const current = useRef(openingDraft);
  const [unfinished, setUnfinished] = useState(Boolean(openingDraft.editor));
  const [saveFailed, setSaveFailed] = useState(false);
  const operation = useReelOperation();
  const opening = useReelRequest(String(attempt), (signal) =>
    client.draft.forecast(draftForecast(openingDraft.applied), signal),
  );
  const baseline = opening.status === "ready" ? opening.value : undefined;

  function save(next: SavedReelDraft) {
    current.current = next;
    setSaveFailed(!onSave(next));
  }

  return (
    <section className="reel-targets">
      <h2 ref={headingRef} tabIndex={-1}>
        Targets
      </h2>
      <fieldset disabled={operation.busy}>{modelSelector}</fieldset>
      {starter && <h3>5×3 Lines starter</h3>}
      {recovery && (
        <p>
          Keep the draw budget and choose a different start seed to retry this
          run.
        </p>
      )}
      {!baseline && opening.status !== "error" && (
        <p role="status">Loading reel forecast…</p>
      )}
      {opening.status === "error" && (
        <div className="saved-work-notice">
          <p role="alert">{opening.message}</p>
          <button type="button" onClick={() => retry(attempt + 1)}>
            Retry forecast
          </button>
        </div>
      )}
      {baseline && (
        <fieldset className="reel-targets-editor" disabled={operation.busy}>
          <ReelDraftEditor
            embedded
            initial={openingDraft.applied}
            initialEditor={openingDraft.editor ?? openingDraft.applied}
            initialForecast={baseline}
            client={client.draft}
            onDraftChange={(editor) => {
              const pending = !sameSymbolValue(editor, current.current.applied);
              setUnfinished(pending);
              const next = {
                ...current.current,
                editor: pending ? editor : null,
              };
              if (!sameSymbolValue(next, current.current)) save(next);
            }}
            onApply={(applied) => {
              save({ applied: applied.draft, editor: null, modified: true });
              setApplication(applied);
              setUnfinished(false);
            }}
          />
        </fieldset>
      )}
      {saveFailed && (
        <button
          className="button button-secondary"
          type="button"
          onClick={() => save(current.current)}
        >
          Retry saving draft
        </button>
      )}
      {baseline && (
        <div className="reel-workspace-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={unfinished || saveFailed || operation.busy}
            onClick={() => {
              const draft = current.current;
              void operation.perform(async (signal) => {
                const submitted = await client.generate(
                  draftRunSpec(draft.applied),
                  signal,
                  application?.plan,
                );
                signal.throwIfAborted();
                onGenerated(submitted, draft);
              });
            }}
          >
            Generate
          </button>
          {unfinished && <p>Apply draft changes before generating.</p>}
          {operation.busy && <p role="status">Generating reel run…</p>}
          {operation.error && <p role="alert">{operation.error}</p>}
        </div>
      )}
    </section>
  );
}
