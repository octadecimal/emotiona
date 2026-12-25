import { TargetInspector } from "../targets/live-mix-inspector";
import { useStudioValue } from "../model/draft";
import { gameView } from "../model/lines-game-view";
import type { LinesDraft } from "../model/lines-draft";
import { paySelection } from "../editor/paytable";
import { PaytableInspector } from "../editor/paytable-inspector";
import { ReelInspector, useSelectedStop } from "../editor/reel-inspector";
import type { EditorProps } from "../model/registry";
import { SymbolDetails } from "../editor/symbol-inspector";
import { GameSummary } from "../editor/game-summary";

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
    return stage ? (
      <GameSummary {...props} />
    ) : (
      <p>Inspector is unavailable in this preview.</p>
    );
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
          {view === "Theme" ||
          view === "Paylines" ||
          view === "Win Rules" ? null : view === "Overview" ? (
            selection?.kind === "symbol" ? (
              <SymbolDetails {...props} />
            ) : (
              <GameSummary {...props} />
            )
          ) : award ? (
            <PaytableInspector draft={draft} {...award} />
          ) : position ? (
            <ReelInspector {...props} position={position} />
          ) : selection?.kind === "symbol" ? (
            <SymbolDetails {...props} />
          ) : (
            <GameSummary {...props} />
          )}
        </div>
      )}
      {!stage && !pending && <p>Inspector is unavailable in this preview.</p>}
    </>
  );
}
