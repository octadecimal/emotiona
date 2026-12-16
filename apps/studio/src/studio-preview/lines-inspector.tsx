import { TargetInspector } from "../targets/live-mix-inspector";
import { useStudioValue } from "./draft";
import type { LinesDraft } from "./lines-draft";
import type { EditorProps } from "./registry";
import { SymbolInspector } from "./symbol-inspector";

export function LinesInspector(props: EditorProps<LinesDraft>) {
  const { draft, stage, available } = props;
  const pending = useStudioValue(draft.pending);
  const targets = stage === "targets";
  const targetPending = pending && draft.pendingEditor() === "targets";
  return (
    <>
      <div hidden={!targets || (pending && !targetPending)}>
        <TargetInspector {...props} />
      </div>
      <div hidden={!available.includes("game") || targets || targetPending}>
        <SymbolInspector {...props} />
      </div>
      {pending && targets && !targetPending && (
        <p>Return to Game to finish the symbol edit.</p>
      )}
      {!targets && targetPending && (
        <p>Return to Targets to correct the unapplied target edit.</p>
      )}
      {!stage && !pending && <p>Inspector is unavailable in this preview.</p>}
    </>
  );
}
