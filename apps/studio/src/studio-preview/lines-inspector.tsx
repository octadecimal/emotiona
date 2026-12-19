import { TargetInspector } from "../targets/live-mix-inspector";
import { useStudioValue } from "./draft";
import { gameView } from "./lines-game-view";
import type { LinesDraft } from "./lines-draft";
import { ScenarioInspector } from "./lines-scenario";
import { PathInspector } from "./paylines";
import { paySelection } from "./paytable";
import { PaytableInspector } from "./paytable-inspector";
import { ReelInspector, useSelectedStop } from "./reel-inspector";
import type { EditorProps } from "./registry";
import { SymbolDetails } from "./symbol-inspector";
import { ThemeKitInspector } from "./theme-kit-inspector";

export function LinesInspector(props: EditorProps<LinesDraft>) {
  const { draft, stage, available } = props;
  const pending = useStudioValue(draft.pending);
  const view = useStudioValue(gameView(draft));
  const selection = useStudioValue(draft.selection);
  const award = paySelection(selection);
  const position = useSelectedStop(draft);
  const pendingStage = pending ? draft.pendingEditor() : undefined;
  const targetsAvailable = available.includes("targets");
  const gameAvailable = available.includes("game");
  const targetPending = pendingStage === "targets";
  const gamePending = pendingStage === "game";
  const isTargets = stage === "targets";
  const isGame = stage === "game";

  if (!isGame && !isTargets && !gamePending && !targetPending) {
    return stage ? null : <p>Inspector is unavailable in this preview.</p>;
  }

  return (
    <>
      {(targetsAvailable || targetPending) && (isTargets || targetPending) && (
        <div hidden={!targetsAvailable || !isTargets || gamePending}>
          <TargetInspector {...props} />
        </div>
      )}
      {(gameAvailable || gamePending) && (isGame || gamePending) && (
        <div hidden={!gameAvailable || !isGame || targetPending}>
          {view === "Theme" ? (
            <ThemeKitInspector draft={draft} />
          ) : view === "Paylines" ? (
            <PathInspector draft={draft} />
          ) : view === "Win Rules" ? (
            <ScenarioInspector draft={draft} />
          ) : award ? (
            <PaytableInspector draft={draft} {...award} />
          ) : position ? (
            <ReelInspector {...props} position={position} />
          ) : (
            <SymbolDetails {...props} />
          )}
        </div>
      )}
      {!stage && !pending && <p>Inspector is unavailable in this preview.</p>}
    </>
  );
}
