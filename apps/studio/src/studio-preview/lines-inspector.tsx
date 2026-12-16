import { TargetInspector } from "../targets/live-mix-inspector";
import { useStudioValue } from "./draft";
import { gameView } from "./lines-game-view";
import type { LinesDraft } from "./lines-draft";
import { ScenarioInspector } from "./lines-scenario";
import { PathInspector } from "./paylines";
import type { EditorProps } from "./registry";
import { SymbolInspector } from "./symbol-inspector";

export function LinesInspector(props: EditorProps<LinesDraft>) {
  const { draft, stage, available } = props;
  const pending = useStudioValue(draft.pending);
  const view = useStudioValue(gameView(draft));
  const pendingStage = pending ? draft.pendingEditor() : undefined;
  const targetsAvailable = available.includes("targets");
  const gameAvailable = available.includes("game");
  const targetPending = pendingStage === "targets";
  const gamePending = pendingStage === "game";
  const targets = stage === "targets";
  return (
    <>
      {(targetsAvailable || targetPending) && (
        <div hidden={!targetsAvailable || !targets || gamePending}>
          <TargetInspector {...props} />
        </div>
      )}
      {(gameAvailable || gamePending) && (
        <div hidden={!gameAvailable || targets || targetPending}>
          {view === "Paylines" ? (
            <PathInspector draft={draft} />
          ) : view === "Win Rules" ? (
            <ScenarioInspector draft={draft} />
          ) : (
            <SymbolInspector {...props} />
          )}
        </div>
      )}
      {!stage && !pending && <p>Inspector is unavailable in this preview.</p>}
    </>
  );
}
