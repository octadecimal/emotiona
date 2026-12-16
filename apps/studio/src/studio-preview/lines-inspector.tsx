import { TargetInspector } from "../targets/live-mix-inspector";
import { useStudioValue } from "./draft";
import type { LinesDraft } from "./lines-draft";
import type { EditorProps } from "./registry";
import { SymbolInspector } from "./symbol-inspector";

export function LinesInspector(props: EditorProps<LinesDraft>) {
  const { draft, stage, available } = props;
  const pending = useStudioValue(draft.pending);
  const pendingStage = pending ? draft.pendingEditor() : undefined;
  const targetsAvailable = available.includes("targets");
  const gameAvailable = available.includes("game");
  const targetPending = pendingStage === "targets";
  const symbolPending = pendingStage === "game";
  const withdrawn = pendingStage && !available.includes(pendingStage);
  const targets = stage === "targets";
  return (
    <>
      {(targetsAvailable || targetPending) && (
        <div hidden={!targetsAvailable || !targets || symbolPending}>
          <TargetInspector {...props} />
        </div>
      )}
      {(gameAvailable || symbolPending) && (
        <div hidden={!gameAvailable || targets || targetPending}>
          <SymbolInspector {...props} />
        </div>
      )}
      {withdrawn ? (
        <div role="status">
          <p>
            {targetPending ? "Targets is" : "Game is"} unavailable. Discard the
            unapplied input to continue with the last valid draft.
          </p>
          <button
            type="button"
            onClick={() => {
              draft.finishEdit();
              draft.setPending(false);
            }}
          >
            Discard unapplied {targetPending ? "target" : "symbol"} input
          </button>
        </div>
      ) : pendingStage && stage !== pendingStage ? (
        <p>
          Return to {targetPending ? "Targets" : "Game"} to finish the unapplied
          edit.
        </p>
      ) : null}
      {!stage && !pending && <p>Inspector is unavailable in this preview.</p>}
    </>
  );
}
