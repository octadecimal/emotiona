import { memo, useState } from "react";
import { useStudioSelector, useStudioValue } from "./draft";
import { findOnReel, reelViewing, selectedStop, wrap } from "./reel-viewing";
import { ReelsEditor } from "./reels-editor";
import type { LinesDraft, LinesSymbol } from "./lines-draft";
import type { EditorProps } from "./registry";
import { SymbolGlyph } from "./symbol-glyph";
import "./symbols.css";

export function useSelectedSymbol(draft: EditorProps<LinesDraft>["draft"]) {
  const selection = useStudioValue(draft.selection);
  return useStudioSelector(draft.revision, ({ value }) => {
    const position = selectedStop(value, selection);
    const id = position
      ? value.strips[position.reel]?.[position.stop]
      : selection?.kind === "symbol"
        ? selection.id
        : undefined;
    return value.symbols.find((symbol) => symbol.id === id);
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

type LibraryView = "Symbols" | "Reels" | "Paytable references";

export function SymbolsLibrary(props: EditorProps<LinesDraft>) {
  const { draft, inspect } = props;
  const { symbols, awards, strips, lines } = useStudioSelector(
    draft.revision,
    ({ value }) => value,
  );
  const [view, setView] = useState<LibraryView>("Symbols");
  const selected = useSelectedSymbol(draft);
  const pending = useStudioValue(draft.pending);
  const activeView =
    view === "Paytable references" && !selected ? "Symbols" : view;
  const maxWeight = Math.max(1, ...symbols.map(({ weight }) => weight.value));
  const enabled = symbols.filter(({ enabled }) => enabled);

  function open(next: LibraryView) {
    if (view === next) return;
    const selection = draft.selection.get();
    reelViewing(draft).tool.set(null);
    if (next === "Reels" && selection?.kind === "symbol") {
      const stop = findOnReel(draft, selection.id);
      if (stop) draft.select(stop);
    } else if (view === "Reels" && selection?.kind === "reel-stop") {
      draft.select(selected ? { kind: "symbol", id: selected.id } : null);
    }
    setView(next);
  }

  return (
    <div className="studio-symbol-library">
      <div
        className="studio-preview-actions"
        role="group"
        aria-label="Game views"
      >
        <button
          type="button"
          aria-pressed={activeView === "Symbols"}
          onClick={() => open("Symbols")}
        >
          Symbols
        </button>
        <button
          type="button"
          aria-pressed={activeView === "Reels"}
          disabled={pending}
          onClick={() => open("Reels")}
        >
          Reels
        </button>
        {selected && (
          <button
            type="button"
            aria-pressed={activeView === "Paytable references"}
            onClick={() => open("Paytable references")}
          >
            Paytable references
          </button>
        )}
      </div>
      {activeView === "Reels" ? (
        <ReelsEditor {...props} />
      ) : activeView === "Symbols" || !selected ? (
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
            Select a symbol to edit it in the Inspector. Weights and clustering
            guide a future fit. Current odds come from the reel strips.
          </p>
        </div>
      ) : (
        <div className="studio-preview-card">
          <div className="studio-symbol-section-title">
            <h2>{activeView}</h2>
            <small>
              <SymbolGlyph symbol={selected} /> {selected.name}
            </small>
          </div>
          <AwardReferences
            awards={awards.filter(({ symbolId }) => symbolId === selected.id)}
          />
        </div>
      )}
      <p className="studio-symbol-note">
        5×3 cyclic Lines · {strips.length} reels · {lines.length} paylines
      </p>
    </div>
  );
}

function AwardReferences({ awards }: { awards: LinesDraft["awards"] }) {
  return (
    <>
      <p className="studio-symbol-note">
        Awards in multiples of the total wager.
      </p>
      {awards.length ? (
        <dl className="studio-symbol-references">
          {awards.map(({ count, multiplier }) => (
            <div key={count}>
              <dt>{count} matches</dt>
              <dd>{multiplier}×</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p>No awards reference this symbol.</p>
      )}
    </>
  );
}

export function LinesPreview({ draft, inspect }: EditorProps<LinesDraft>) {
  const { value } = useStudioValue(draft.revision);
  const centers = useStudioValue(reelViewing(draft).centers);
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
