import { memo, useState } from "react";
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
import { ModeInheritanceBar } from "./mode-inheritance-bar";
import { effectiveModeId, resolveModeDraft } from "./mode-overrides";
import type { EditorProps } from "./registry";
import { emitTourEvent } from "../tour-v1/signals";
import { SymbolGlyph } from "./symbol-glyph";
import "./symbols.css";

const gameTabSlugs: Record<GameView, string> = {
  Overview: "overview",
  Symbols: "symbols",
  Reels: "reels",
  Paytable: "paytable",
  Paylines: "paylines",
  "Win Rules": "win-rules",
  Features: "features",
};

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
  const description = `${symbol.tier}${symbol.enabled ? "" : ", disabled"}, weight ${symbol.weight.value}, clustering ${symbol.clustering.value}%, 5 hits ${pay ? `${pay}×` : "none"}`;
  return (
    <button
      type="button"
      className="studio-symbol-row"
      data-tour={`symbol-row-${symbol.id}`}
      aria-pressed={selected}
      aria-label={symbol.name}
      aria-description={description}
      disabled={pending}
      onClick={() => inspect({ kind: "symbol", id: symbol.id })}
    >
      <span className="studio-symbol-pair">
        <SymbolGlyph symbol={symbol} />
        <span>
          {symbol.name}
          <small>
            {symbol.tier}
            {symbol.enabled ? "" : " · Disabled"}
          </small>
        </span>
      </span>
      <span>
        {symbol.weight.value}
        <span className="studio-symbol-meter" aria-hidden="true">
          <span
            style={{
              width: `${(100 * symbol.weight.value) / maxWeight}%`,
              background: symbol.color,
            }}
          />
        </span>
      </span>
      <span>
        {symbol.clustering.value}%
        <span className="studio-symbol-meter" aria-hidden="true">
          <span style={{ width: `${symbol.clustering.value}%` }} />
        </span>
      </span>
      <span>{pay ? `${pay}×` : "—"}</span>
    </button>
  );
});

function seededUnit(seed: number, salt: number): number {
  let state =
    (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^
      Math.imul(salt + 1, 0xc2b2ae35)) >>>
    0;
  state = Math.imul(state ^ (state >>> 15), state | 1) >>> 0;
  state ^= state + Math.imul(state ^ (state >>> 7), state | 61);
  return ((state ^ (state >>> 14)) >>> 0) / 4_294_967_296;
}

function overviewGridSymbols(
  draftValue: LinesDraft,
  centers: readonly number[],
  shuffleSeed: number,
): readonly (readonly (LinesSymbol | undefined)[])[] {
  const byId = new Map(draftValue.symbols.map((symbol) => [symbol.id, symbol]));
  const columns = draftValue.strips.length;
  if (draftValue.source === "independent") {
    const weighted = cellWeightRows(draftValue)
      .map(([id, weight]) => ({ symbol: byId.get(id), weight }))
      .filter(
        (entry): entry is { symbol: LinesSymbol; weight: number } =>
          entry.symbol !== undefined &&
          entry.symbol.enabled &&
          entry.weight > 0,
      );
    const pool =
      weighted.length > 0
        ? weighted
        : draftValue.symbols
            .filter((symbol) => symbol.enabled)
            .map((symbol) => ({
              symbol,
              weight: Math.max(1, symbol.weight.value),
            }));
    const total = pool.reduce((sum, entry) => sum + entry.weight, 0);
    return [0, 1, 2].map((row) =>
      Array.from({ length: columns }, (_, col) => {
        if (pool.length === 0 || total <= 0) return undefined;
        let cursor =
          seededUnit(shuffleSeed + 1, col * 97 + row * 13 + 7) * total;
        for (const entry of pool) {
          cursor -= entry.weight;
          if (cursor < 0) return entry.symbol;
        }
        return pool[pool.length - 1]?.symbol;
      }),
    );
  }
  const offsets = draftValue.strips.map((strip, col) => {
    const center = centers[col] ?? 1;
    if (shuffleSeed === 0 || strip.length <= 1) return center;
    const step =
      shuffleSeed +
      Math.floor(seededUnit(shuffleSeed, col * 31 + 17) * strip.length);
    return wrap(center + step, strip.length);
  });
  return [0, 1, 2].map((row) =>
    draftValue.strips.map((strip, col) => {
      const id = strip[wrap((offsets[col] ?? 1) + row - 1, strip.length)];
      return id ? byId.get(id) : undefined;
    }),
  );
}

function GameOverview({
  draft,
  inspect,
  openPlaytest,
}: Pick<EditorProps<LinesDraft>, "draft" | "inspect" | "openPlaytest">) {
  const draftValue = useStudioSelector(draft.revision, ({ value }) => value);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(
    draftValue,
    effectiveModeId(draftValue, storedMode),
  );
  const centers = useStudioValue(reelViewing(draft).centers);
  const selection = useStudioValue(draft.selection);
  const pending = useStudioValue(draft.pending);
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const selectedSymbolId =
    selection?.kind === "symbol" ? selection.id : undefined;
  const rows = overviewGridSymbols(resolved.draft, centers, shuffleSeed);
  const lineCount = activeLines(resolved.draft.lines).length;

  return (
    <div className="studio-preview-card" data-tour="overview-card">
      <ModeInheritanceBar
        draft={draft}
        resolved={resolved}
        section="overview"
      />
      <div className="studio-symbol-section-title">
        <h2>Game overview</h2>
        <small>
          {resolved.draft.strips.length} × 3 · {lineCount}{" "}
          {lineCount === 1 ? "line" : "lines"}
        </small>
      </div>
      <div
        className="studio-overview-grid"
        role="group"
        aria-label="Game overview grid"
        data-tour="overview-grid"
      >
        {rows.flatMap((rowSymbols, row) =>
          rowSymbols.map((symbol, col) => {
            if (!symbol) return null;
            const selected = selectedSymbolId === symbol.id;
            return (
              <button
                key={`${col}:${row}`}
                type="button"
                className="studio-overview-tile"
                aria-pressed={selected}
                aria-label={`${symbol.name}, reel ${col + 1}, row ${row + 1}`}
                disabled={pending}
                onClick={() => inspect({ kind: "symbol", id: symbol.id })}
              >
                <SymbolGlyph symbol={symbol} />
              </button>
            );
          }),
        )}
      </div>
      <div className="studio-overview-footer">
        <span className="studio-overview-hint">
          Select a symbol to inspect it
        </span>
        <div className="studio-preview-actions">
          {openPlaytest && (
            <button
              type="button"
              className="studio-preview-outline"
              disabled={pending}
              onClick={() =>
                openPlaytest({ fromStage: "game", source: "natural-draft" })
              }
            >
              ▶ Playtest
            </button>
          )}
          <button
            type="button"
            className="studio-preview-soft"
            data-tour="overview-shuffle"
            onClick={() => {
              setShuffleSeed((seed) => seed + 1);
              emitTourEvent({ type: "overview:shuffle" });
            }}
          >
            Shuffle grid
          </button>
        </div>
      </div>
    </div>
  );
}

export function SymbolsLibrary(props: EditorProps<LinesDraft>) {
  const { draft, inspect } = props;
  const draftValue = useStudioSelector(draft.revision, ({ value }) => value);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(
    draftValue,
    effectiveModeId(draftValue, storedMode),
  );
  const { symbols, awards, strips, lines, source } = resolved.draft;
  const viewing = gameView(draft);
  const view = useStudioValue(viewing);
  const pending = useStudioValue(draft.pending);
  const maxWeight = Math.max(1, ...symbols.map(({ weight }) => weight.value));
  const enabled = symbols.filter(({ enabled }) => enabled);
  const totalEnabledWeight = enabled.reduce(
    (sum, { weight }) => sum + weight.value,
    0,
  );

  function open(next: GameView) {
    if (view === next || draft.pending.get()) return;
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
            data-tour={`game-tab-${gameTabSlugs[name]}`}
            aria-pressed={view === name}
            disabled={pending}
            onClick={() => open(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {view === "Overview" ? (
        <GameOverview
          draft={draft}
          inspect={inspect}
          {...(props.openPlaytest ? { openPlaytest: props.openPlaytest } : {})}
        />
      ) : view === "Reels" ? (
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
        <div className="studio-preview-card" data-tour="symbols-card">
          <div className="studio-symbol-section-title">
            <h2>Symbol library</h2>
            <small>
              {symbols.length} {symbols.length === 1 ? "symbol" : "symbols"}
            </small>
          </div>
          <div className="studio-symbol-mix" aria-hidden="true">
            {enabled.map(({ id, name, color, weight }) => (
              <span
                key={id}
                title={
                  totalEnabledWeight > 0
                    ? `${name} ${((100 * weight.value) / totalEnabledWeight).toFixed(1)}%`
                    : name
                }
                style={{ background: color, flex: weight.value }}
              />
            ))}
          </div>
          <div
            className="studio-symbol-list"
            role="group"
            aria-label="Symbol library"
            data-tour="symbols-list"
          >
            <div
              className="studio-symbol-row studio-symbol-header"
              aria-hidden="true"
            >
              <span>Symbol</span>
              <span>Weight</span>
              <span>Clustering</span>
              <span>5 hits</span>
            </div>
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
          </div>
          <p className="studio-symbol-note">
            Weights set relative frequency. Clustering changes the order of
            stops.
            {resolved.isChild
              ? " Symbols are shared across all game modes."
              : ""}
          </p>
        </div>
      )}
      <p className="studio-symbol-note">
        5×3 {source === "independent" ? "independent" : "cyclic"} Lines ·{" "}
        {strips.length} reels · {activeLines(lines).length} enabled paylines
        {resolved.isChild ? ` · ${resolved.modeLabel}` : ""}
      </p>
    </div>
  );
}

export function LinesPreview({ draft, inspect }: EditorProps<LinesDraft>) {
  const { value } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(value, effectiveModeId(value, storedMode));
  const active = resolved.draft;
  const centers = useStudioValue(reelViewing(draft).centers);
  if (active.source === "independent") {
    const weights = cellWeightRows(active);
    const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
    return (
      <>
        <p className="studio-symbol-note">
          Natural odds per independent cell
          {resolved.isChild ? ` · ${resolved.modeLabel}` : ""}
        </p>
        <ul>
          {weights
            .filter(([, weight]) => weight > 0)
            .map(([id, weight]) => (
              <li key={id}>
                {active.symbols.find((symbol) => symbol.id === id)?.name} ·{" "}
                {((100 * weight) / total).toFixed(2)}%
              </li>
            ))}
        </ul>
      </>
    );
  }
  return (
    <>
      <p className="studio-symbol-note">
        Visible stops on each cyclic reel
        {resolved.isChild ? ` · ${resolved.modeLabel}` : ""}.
      </p>
      <div className="studio-symbol-window">
        {[0, 1, 2].flatMap((row) =>
          active.strips.map((reel, column) => {
            const id =
              reel[wrap((centers[column] ?? 1) + row - 1, reel.length)];
            const symbol = active.symbols.find((item) => item.id === id);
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
