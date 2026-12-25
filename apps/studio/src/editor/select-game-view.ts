import { gameView } from "../model/lines-game-view";
import type { GameView } from "../model/lines-game-view";
import type { LinesDraft } from "../model/lines-draft";
import { effectiveModeId, resolveModeDraft } from "../model/mode-overrides";
import { findOnReel, reelViewing, selectedStop } from "../model/reel-viewing";
import type { EditorProps } from "../model/registry";
import { paySelection } from "./paytable";

/**
 * Opens a Game section and turns the selection into what that section inspects,
 * such as a reel stop into its symbol.
 */
export function selectGameView(
  draft: EditorProps<LinesDraft>["draft"],
  next: GameView,
) {
  const viewing = gameView(draft);
  if (viewing.get() === next || draft.pending.get()) return;
  const selection = draft.selection.get();
  const { value } = draft.revision.get();
  const active = resolveModeDraft(
    value,
    effectiveModeId(value, draft.mode.get()),
  ).draft;
  const position = selectedStop(active, selection);
  const symbolId = position
    ? active.strips[position.reel]?.[position.stop]
    : selection?.kind === "symbol"
      ? selection.id
      : paySelection(selection)?.symbolId;

  reelViewing(draft).tool.set(null);
  if (
    symbolId &&
    next !== "Paylines" &&
    next !== "Win Rules" &&
    next !== "Features" &&
    next !== "Theme"
  ) {
    const symbol = { kind: "symbol", id: symbolId };
    if (next === "Reels") {
      draft.select(findOnReel(draft, symbolId) ?? symbol);
    } else if (selection?.kind !== "symbol") {
      draft.select(symbol);
    }
  }
  viewing.set(next);
}
