import { memo, useState } from "react";
import type { CSSProperties } from "react";
import { useStudioSelector, useStudioValue } from "./draft";
import { symbolReferences } from "./lines-draft";
import type { LinesDraft, LinesSymbol } from "./lines-draft";
import type { EditorProps } from "./registry";
import "./symbols.css";

export function SymbolGlyph({ symbol }: { symbol: LinesSymbol }) {
  return (
    <span
      className="studio-symbol-glyph"
      style={{ "--symbol-ink": symbol.color } as CSSProperties}
      aria-hidden="true"
    >
      {symbol.icon}
    </span>
  );
}

export function useSelectedSymbol(draft: EditorProps<LinesDraft>["draft"]) {
  const id = useStudioSelector(draft.selection, (selection) =>
    selection?.kind === "symbol" ? selection.id : undefined,
  );
  return useStudioSelector(draft.revision, ({ value }) =>
    value.symbols.find((symbol) => symbol.id === id),
  );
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
    (selection) => selection?.id === symbol.id,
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

type LibraryView = "Symbols" | "Reel references" | "Paytable references";

export function SymbolsLibrary({ draft, inspect }: EditorProps<LinesDraft>) {
  const { symbols, awards, strips, lines } = useStudioSelector(
    draft.revision,
    ({ value }) => value,
  );
  const [view, setView] = useState<LibraryView>("Symbols");
  const selected = useSelectedSymbol(draft);
  const activeView = selected ? view : "Symbols";
  const maxWeight = Math.max(1, ...symbols.map(({ weight }) => weight.value));
  const enabled = symbols.filter(({ enabled }) => enabled);

  return (
    <div className="studio-symbol-library">
      <div
        className="studio-preview-actions"
        role="group"
        aria-label="Symbol views"
      >
        <button
          type="button"
          aria-pressed={activeView === "Symbols"}
          onClick={() => setView("Symbols")}
        >
          Symbols
        </button>
        {selected && (
          <>
            <button
              type="button"
              aria-pressed={activeView === "Reel references"}
              onClick={() => setView("Reel references")}
            >
              Reel references
            </button>
            <button
              type="button"
              aria-pressed={activeView === "Paytable references"}
              onClick={() => setView("Paytable references")}
            >
              Paytable references
            </button>
          </>
        )}
      </div>
      {activeView === "Symbols" || !selected ? (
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
          {activeView === "Reel references" ? (
            <ReelReferences draft={draft} selected={selected} />
          ) : (
            <AwardReferences
              awards={awards.filter(({ symbolId }) => symbolId === selected.id)}
            />
          )}
        </div>
      )}
      <p className="studio-symbol-note">
        5×3 cyclic Lines · {strips.length} reels · {lines.length} paylines
      </p>
    </div>
  );
}

function ReelReferences({
  draft,
  selected,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  selected: LinesSymbol;
}) {
  const { value } = useStudioValue(draft.revision);
  const { stops } = symbolReferences(value, selected.id);
  return (
    <dl className="studio-symbol-references">
      {stops.map((positions, index) => (
        <div key={index}>
          <dt>Reel {index + 1}</dt>
          <dd>
            {positions.length} of {value.strips[index]?.length} stops
            {positions.length ? ` · Positions ${positions.join(", ")}` : ""}
          </dd>
        </div>
      ))}
    </dl>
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
  return (
    <>
      <p className="studio-symbol-note">
        First three stops on each cyclic reel.
      </p>
      <div className="studio-symbol-window">
        {[0, 1, 2].flatMap((row) =>
          value.strips.map((reel, column) => {
            const id = reel[row % reel.length];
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
