import { useStudioSelector, useStudioValue } from "./draft";
import { fitSession } from "./fit-session";
import {
  fitArrangementHelp,
  fitBlockReason,
  fitCountScope,
} from "./fit-settings";
import { isLocked, toggleStopLock } from "./reel-edits";
import {
  countStops,
  reelConstraints,
  setReelConstraints,
} from "./reel-constraints";
import type { StopEdit } from "./reel-edits";
import { findOnReel, reelViewing, selectedStop } from "./reel-viewing";
import type { LinesDraft, ReelStop } from "./lines-draft";
import type { EditorProps } from "./registry";
import { SymbolGlyph } from "./symbol-glyph";

export function ReelInspector({
  draft,
  inspect,
  openStage,
  available,
  position,
}: EditorProps<LinesDraft> & { position: ReelStop }) {
  const { id, value } = useStudioValue(draft.revision);
  const pending = useStudioValue(draft.pending);
  const fit = fitSession(draft);
  const searching = useStudioSelector(
    fit.state,
    (state) => state.kind === "running",
  );
  const symbolId = value.strips[position.reel]?.[position.stop];
  const symbol = value.symbols.find((item) => item.id === symbolId);
  if (!symbol) return null;
  const locked = isLocked(value, position);
  const rules = reelConstraints(value, position.reel);
  const countLocked = rules.counts.some(
    ({ symbolId }) => symbolId === symbol.id,
  );
  const strip = value.strips[position.reel] ?? [];
  const count = countStops(strip, symbol.id);
  const view = reelViewing(draft);
  const showFit =
    available.includes("optimize") && value.source !== "independent";
  const fitBlocked = fitBlockReason(value);
  const scope = { kind: "reel", reel: position.reel } as const;
  const fitExcluded = fitCountScope(value, scope).excluded.length > 0;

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
      <p>
        {symbol.name} share on reel {position.reel + 1} · {count}/{strip.length}{" "}
        ({((100 * count) / strip.length).toFixed(2)}%)
        {countLocked && " · Count locked"}
      </p>
      <div className="studio-preview-actions">
        {showFit && (
          <button
            type="button"
            disabled={
              pending || Boolean(fitBlocked) || (fitExcluded && !searching)
            }
            onClick={() => {
              fit.setScope(scope);
              openStage("optimize");
            }}
          >
            {searching ? "View active search" : "Fit this reel"}
          </button>
        )}
        {showFit && !searching && (
          <button
            type="button"
            disabled={pending || Boolean(fitBlocked)}
            onClick={() => {
              fit.setScope({ kind: "arrangement", reel: position.reel });
              openStage("optimize");
            }}
          >
            Fit arrangement
          </button>
        )}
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
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (draft.pending.get()) return;
            draft.edit(
              countLocked ? "Unlock symbol count" : "Lock symbol count",
              (current) =>
                setReelConstraints(current, {
                  ...rules,
                  counts: countLocked
                    ? rules.counts.filter(
                        ({ symbolId }) => symbolId !== symbol.id,
                      )
                    : [...rules.counts, { symbolId: symbol.id, count }],
                }),
            );
          }}
        >
          {countLocked ? "Unlock count" : "Lock count"}
        </button>
      </div>
      {showFit && fitBlocked && (
        <p className="studio-symbol-note">{fitBlocked}</p>
      )}
      {showFit && !fitBlocked && fitExcluded && (
        <p className="studio-symbol-note">
          This reel has applied arrangement limits. {fitArrangementHelp}
        </p>
      )}
    </div>
  );
}

export function useSelectedStop(draft: EditorProps<LinesDraft>["draft"]) {
  const selection = useStudioValue(draft.selection);
  const { value } = useStudioValue(draft.revision);
  return selectedStop(value, selection);
}
