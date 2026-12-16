import { memo } from "react";
import { useStudioSelector, useStudioValue } from "./draft";
import { gameView, gameViews } from "./lines-game-view";
import type { GameView } from "./lines-game-view";
import { findOnReel, reelViewing, selectedStop, wrap } from "./reel-viewing";
import { ReelsEditor } from "./reels-editor";
import { cellWeightRows } from "./reel-source";
import type { LinesDraft, LinesSymbol } from "./lines-draft";
import { Paytable, paySelection } from "./paytable";
import { Paylines } from "./paylines";
import { FeatureEditor } from "./feature-editor";
import { LinesScenario } from "./lines-scenario";
import { activeLines } from "./lines-draft";
import type { EditorProps } from "./registry";
import { SymbolGlyph } from "./symbol-glyph";
import "./symbols.css";

export function useSelectedSymbol(draft: EditorProps<LinesDraft>["draft"]) {
  const selection = useStudioValue(draft.selection);
  return useStudioSelector(draft.revision, ({ value }) => {
    if (selection?.kind === "symbol")
      return value.symbols.find((symbol) => symbol.id === selection.id);
  });
}

const SymbolRow = memo(function SymbolRow({
  symbol,
  pay,
  maxWeight,
  draft,
  inspect,
}: Pick<EditorProps<LinesDraft>, "draft" | "inspect"> & {
  symbol: LinesSymbol;
  pay: string | undefined;
  maxWeight: number;
}) {
  const selected = useStudioSelector(
    draft.selection,
    (selection) => selection?.kind === "symbol" && selection.id === symbol.id,
  );
  const pending = useStudioValue(draft.pending);
  return (
    <tr
      data-selected={selected}
      onClick={() => {
        if (!pending) inspect({ kind: "symbol", id: symbol.id });
      }}
    >
      <th scope="row">
        <button
          type="button"
          aria-pressed={selected}
          aria-label={symbol.name}
          disabled={pending}
          onClick={(event) => {
            event.stopPropagation();
            inspect({ kind: "symbol", id: symbol.id });
          }}
        >
          <SymbolGlyph symbol={symbol} />
          <span>
            {symbol.name}
            <small>
              {symbol.tier}
              {symbol.enabled ? "" : " · Disabled"}
            </small>
          </span>
        </button>
      </th>
      <td>
        {symbol.weight.value}
        <div className="studio-symbol-meter" aria-hidden="true">
          <span
            style={{
              width: `${(100 * symbol.weight.value) / maxWeight}%`,
              background: symbol.color,
            }}
          />
        </div>
      </td>
      <td>
        {symbol.clustering.value}%
        <div className="studio-symbol-meter" aria-hidden="true">
          <span style={{ width: `${symbol.clustering.value}%` }} />
        </div>
      </td>
      <td>{pay ? `${pay}×` : "—"}</td>
    </tr>
  );
});

export function SymbolsLibrary(props: EditorProps<LinesDraft>) {
  const { draft, inspect } = props;
  const { symbols, awards, strips, lines, source } = useStudioSelector(
    draft.revision,
    ({ value }) => value,
  );
  const viewing = gameView(draft);
  const view = useStudioValue(viewing);
  const pending = useStudioValue(draft.pending);
  const maxWeight = Math.max(1, ...symbols.map(({ weight }) => weight.value));
  const enabled = symbols.filter(({ enabled }) => enabled);

  function open(next: GameView) {
    if (view === next || draft.pending.get()) return;
    const selection = draft.selection.get();
    const { value } = draft.revision.get();
    const position = selectedStop(value, selection);
    const symbolId = position
      ? value.strips[position.reel]?.[position.stop]
      : selection?.kind === "symbol"
        ? selection.id
        : paySelection(selection)?.symbolId;

    reelViewing(draft).tool.set(null);
    if (
      symbolId &&
      next !== "Paylines" &&
      next !== "Win Rules" &&
      next !== "Features"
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

  return (
    <div className="studio-symbol-library">
      <div
        className="studio-preview-actions studio-preview-ghost studio-preview-tabs"
        role="group"
        aria-label="Game views"
      >
        {gameViews.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={view === name}
            disabled={pending}
            onClick={() => open(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {view === "Reels" ? (
        <ReelsEditor {...props} />
      ) : view === "Paytable" ? (
        <Paytable {...props} />
      ) : view === "Paylines" ? (
        <Paylines draft={draft} testRules={() => open("Win Rules")} />
      ) : view === "Features" ? (
        <FeatureEditor draft={draft} />
      ) : view === "Win Rules" ? (
        <LinesScenario
          draft={draft}
          editLines={() => open("Paylines")}
          openPaytable={() => open("Paytable")}
        />
      ) : (
        <div className="studio-preview-card">
          <div className="studio-symbol-section-title">
            <h2>Symbol library</h2>
            <small>{symbols.length} symbols</small>
          </div>
          <div className="studio-symbol-mix" aria-hidden="true">
            {enabled.map(({ id, color, weight }) => (
              <span
                key={id}
                style={{ background: color, flex: weight.value }}
              />
            ))}
          </div>
          <table className="studio-symbol-table" aria-label="Symbol library">
            <thead>
              <tr>
                <th scope="col">Symbol</th>
                <th scope="col">Weight</th>
                <th scope="col">Clustering</th>
                <th scope="col">5 hits</th>
              </tr>
            </thead>
            <tbody>
              {symbols.map((symbol) => (
                <SymbolRow
                  key={symbol.id}
                  symbol={symbol}
                  maxWeight={maxWeight}
                  pay={
                    awards.find(
                      ({ symbolId, count }) =>
                        symbolId === symbol.id && count === 5,
                    )?.multiplier
                  }
                  draft={draft}
                  inspect={inspect}
                />
              ))}
            </tbody>
          </table>
          <p className="studio-symbol-note">
            Select a symbol to edit it in the Inspector. Reels shows the active
            draw source and its current frequencies.
          </p>
        </div>
      )}
      <p className="studio-symbol-note">
        5×3 {source === "independent" ? "independent" : "cyclic"} Lines ·{" "}
        {strips.length} reels · {activeLines(lines).length} enabled paylines
      </p>
    </div>
  );
}

export function LinesPreview({ draft, inspect }: EditorProps<LinesDraft>) {
  const { value } = useStudioValue(draft.revision);
  const centers = useStudioValue(reelViewing(draft).centers);
  if (value.source === "independent") {
    const weights = cellWeightRows(value);
    const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
    return (
      <>
        <p className="studio-symbol-note">Natural odds per independent cell</p>
        <ul>
          {weights
            .filter(([, weight]) => weight > 0)
            .map(([id, weight]) => (
              <li key={id}>
                {value.symbols.find((symbol) => symbol.id === id)?.name} ·{" "}
                {((100 * weight) / total).toFixed(2)}%
              </li>
            ))}
        </ul>
      </>
    );
  }
  return (
    <>
      <p className="studio-symbol-note">Visible stops on each cyclic reel.</p>
      <div className="studio-symbol-window">
        {[0, 1, 2].flatMap((row) =>
          value.strips.map((reel, column) => {
            const id =
              reel[wrap((centers[column] ?? 1) + row - 1, reel.length)];
            const symbol = value.symbols.find((item) => item.id === id);
            if (!symbol) return null;
            return (
              <button
                key={`${column}:${row}`}
                type="button"
                aria-label={`Inspect ${symbol.name}`}
                onClick={() => inspect({ kind: "symbol", id: symbol.id })}
              >
                <SymbolGlyph symbol={symbol} />
              </button>
            );
          }),
        )}
      </div>
    </>
  );
}
