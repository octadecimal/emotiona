import { useStudioValue } from "./draft";
import { isLocked, toggleStopLock } from "./reel-edits";
import type { StopEdit } from "./reel-edits";
import { findOnReel, reelViewing, selectedStop } from "./reel-viewing";
import type { LinesDraft, ReelStop } from "./lines-draft";
import type { EditorProps } from "./registry";
import { SymbolGlyph } from "./symbol-glyph";

export function ReelInspector({
  draft,
  inspect,
  position,
}: EditorProps<LinesDraft> & { position: ReelStop }) {
  const { id, value } = useStudioValue(draft.revision);
  const pending = useStudioValue(draft.pending);
  const symbolId = value.strips[position.reel]?.[position.stop];
  const symbol = value.symbols.find((item) => item.id === symbolId);
  if (!symbol) return null;
  const locked = isLocked(value, position);
  const view = reelViewing(draft);

  function arm(action: StopEdit) {
    if (!draft.pending.get())
      view.tool.set({ action, from: position, revision: id });
  }

  return (
    <div className="studio-reel-inspector">
      <h3 className="studio-symbol-heading">
        <SymbolGlyph symbol={symbol} /> {symbol.name}
      </h3>
      <p>
        Reel {position.reel + 1} · Stop {position.stop + 1}
        {locked && " · Locked"}
      </p>
      <dl
        className="studio-reel-counts"
        aria-label={`${symbol.name} stops per reel`}
      >
        {value.strips.map((reel, index) => (
          <div key={index}>
            <dt>R{index + 1}</dt>
            <dd>
              {reel.filter((id) => id === symbol.id).length} / {reel.length}
            </dd>
          </div>
        ))}
      </dl>
      <div className="studio-preview-actions">
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (draft.pending.get()) return;
            view.tool.set(null);
            const next = findOnReel(draft, symbol.id);
            if (next) inspect(next);
          }}
        >
          Next {symbol.name}
        </button>
        <button
          type="button"
          disabled={pending || locked}
          onClick={() => arm("swap")}
        >
          Swap this stop
        </button>
        <button
          type="button"
          disabled={pending || locked}
          onClick={() => arm("move")}
        >
          Move this stop
        </button>
        <button type="button" disabled={pending} onClick={() => arm("copy")}>
          Copy this stop
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (draft.pending.get()) return;
            view.tool.set(null);
            draft.edit(
              locked ? "Unlock reel stop" : "Lock reel stop",
              (current) => toggleStopLock(current, position),
            );
          }}
        >
          {locked ? "Unlock stop" : "Lock stop"}
        </button>
      </div>
    </div>
  );
}

export function useSelectedStop(draft: EditorProps<LinesDraft>["draft"]) {
  const selection = useStudioValue(draft.selection);
  const { value } = useStudioValue(draft.revision);
  return selectedStop(value, selection);
}
