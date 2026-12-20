import { memo, useState, type CSSProperties } from "react";
import { isActive, isFullLayout } from "../round-contract/topology";
import { useStudioSelector, useStudioValue } from "../model/draft";
import { gameView, gameViews } from "../model/lines-game-view";
import type { GameView } from "../model/lines-game-view";
import {
  findOnReel,
  reelViewing,
  selectedStop,
  wrap,
} from "../model/reel-viewing";
import { ReelsEditor } from "./reels-editor";
import { cellWeightRows } from "../model/reel-source";
import {
  activeLines,
  draftActiveCellCount,
  draftDimensions,
} from "../model/lines-draft";
import type { LinesDraft, LinesSymbol } from "../model/lines-draft";
import { Paytable, paySelection } from "./paytable";
import { Paylines } from "./paylines";
import { FeatureEditor } from "./feature-editor";
import { LinesScenario } from "./lines-scenario";
import { ModeInheritanceBar } from "../stage-kit/mode-inheritance-bar";
import { effectiveModeId, resolveModeDraft } from "../model/mode-overrides";
import type { EditorProps } from "../model/registry";
import { emitTourEvent } from "../stage-kit/signals";
import { ChevronDownIcon } from "../stage-kit/icons";
import { GameLogo, SymbolGlyph } from "../stage-kit/symbol-glyph";
import { themePresetLabels, themeKitCssVars } from "../model/theme-kit";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import { ThemeKitPanel } from "./theme-kit-panel";
import { symbolPaySummary } from "./symbol-pays";
import "./symbols.css";

const gameTabSlugs: Record<GameView, string> = {
  Overview: "overview",
  Symbols: "symbols",
  Reels: "reels",
  Paytable: "paytable",
  Paylines: "paylines",
  "Win Rules": "win-rules",
  Features: "features",
  Theme: "theme",
};

const symbolRuleLabels = {
  line: "Lines",
  ways: "Ways",
  scatter: "Scatter",
  count: "Symbol count",
  cluster: "Clusters",
  pattern: "Patterns",
} as const;

export function symbolsSubtitle(draft: EditorProps<LinesDraft>["draft"]) {
  const value = draft.revision.get().value;
  const {
    draft: active,
    isChild,
    modeLabel,
  } = resolveModeDraft(value, effectiveModeId(value, draft.mode.get()));
  const { reels, rows } = draftDimensions(active);
  const kinds = new Set(
    active.winRules?.rules.map(({ kind }) => kind) ?? (["line"] as const),
  );
  const [kind] = kinds;
  const rules =
    kinds.size === 1 && kind ? symbolRuleLabels[kind] : "Mixed win rules";
  const totalWeight = active.symbols.reduce(
    (total, symbol) => total + (symbol.enabled ? symbol.weight.value : 0),
    0,
  );
  const count = active.symbols.length;
  const mode = isChild ? ` · ${modeLabel}` : "";
  return `${count} ${count === 1 ? "symbol" : "symbols"} · ${totalWeight} total weight · ${reels}×${rows} ${rules}${mode}`;
}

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
  const description = `${symbol.tier}${symbol.enabled ? "" : ", disabled"}, weight ${symbol.weight.value}, clustering ${symbol.clustering.value}%, ${pay ?? "No pays"}`;
  return (
    <tr className="studio-symbol-row" data-selected={selected || undefined}>
      <td className="studio-symbol-name">
        <button
          type="button"
          className="button studio-symbol-pair"
          data-tour={`symbol-row-${symbol.id}`}
          aria-pressed={selected}
          aria-label={symbol.name}
          aria-description={description}
          disabled={pending}
          onClick={() => inspect({ kind: "symbol", id: symbol.id })}
        >
          <span className="studio-symbol-tile">
            <SymbolGlyph symbol={symbol} />
          </span>
          <span className="studio-symbol-name-text">
            {symbol.name}
            <small className="studio-symbol-mobile">
              {symbol.tier} · {symbol.clustering.value}% clustering
              {symbol.enabled ? "" : " · Disabled"}
            </small>
          </span>
        </button>
      </td>
      <td className="studio-symbol-tier">
        {symbol.tier}
        {symbol.enabled ? "" : " · Disabled"}
      </td>
      <td className="studio-symbol-weight">
        {symbol.weight.value}
        <small className="studio-symbol-mobile">
          {pay && pay !== "See pays" ? `pays ${pay}` : (pay ?? "No pays")}
        </small>
      </td>
      <td className="studio-symbol-meter-cell" aria-hidden="true">
        <span className="studio-symbol-meter" aria-hidden="true">
          <span
            style={{
              width: `${(100 * symbol.weight.value) / maxWeight}%`,
              background: symbol.color,
            }}
          />
        </span>
      </td>
      <td className="studio-symbol-clustering">{symbol.clustering.value}%</td>
      <td className="studio-symbol-pay">{pay ?? "—"}</td>
    </tr>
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
  const dimensions = draftDimensions(draftValue);
  const layout = draftValue.winRules?.layout;
  const byId = new Map(draftValue.symbols.map((symbol) => [symbol.id, symbol]));
  const rowIndices = Array.from({ length: dimensions.rows }, (_, row) => row);
  const centerRow = Math.floor((dimensions.rows - 1) / 2);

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
    return rowIndices.map((row) =>
      Array.from({ length: dimensions.reels }, (_, col) => {
        if (layout && !isActive(layout, [col, row])) return undefined;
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
  return rowIndices.map((row) =>
    Array.from({ length: dimensions.reels }, (_, col) => {
      if (layout && !isActive(layout, [col, row])) return undefined;
      const strip = draftValue.strips[col];
      if (!strip || strip.length === 0) return undefined;
      const id =
        strip[wrap((offsets[col] ?? 1) + row - centerRow, strip.length)];
      return id ? byId.get(id) : undefined;
    }),
  );
}

export function OverviewSummary({
  draft,
  phone = false,
}: Pick<EditorProps<LinesDraft>, "draft"> & { phone?: boolean }) {
  const { value } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const pending = useStudioValue(draft.pending);
  const { draft: game } = resolveModeDraft(
    value,
    effectiveModeId(value, storedMode),
  );
  const stops = game.strips.map(({ length }) => length);
  const features = [
    value.freeSpins && "Free Spins",
    value.holdSpin && "Hold & Spin",
    value.gridEffects && "Grid effects",
  ].filter(Boolean);
  const rules = game.winRules?.rules.length ?? 1;
  const rows = [
    [
      "Symbols",
      `${game.symbols.length} · weight ${game.symbols.reduce((sum, symbol) => sum + (symbol.enabled ? symbol.weight.value : 0), 0)}`,
    ],
    [
      "Reels",
      game.source === "independent"
        ? "Independent cells"
        : new Set(stops).size === 1
          ? `${stops.length} × ${stops[0]} stops, cyclic`
          : `${stops.join(" · ")} stops, cyclic`,
    ],
    ["Paytable", `${game.awards.length} awards`],
    [
      "Paylines",
      `${activeLines(game.lines).length} of ${game.lines.length} on`,
    ],
    [
      "Win Rules",
      `${rules} ${rules === 1 ? "rule" : "rules"} · ${game.winRules?.between === "highest" ? "highest award" : game.winRules?.between === "priority" ? "by priority" : "awards added"}`,
    ],
    ["Features", features.join(", ") || "None"],
    ["Theme", themePresetLabels[value.themeKit?.presetId ?? "studio-slate"]],
  ] as const;

  return (
    <section
      className={
        phone
          ? "ui-panel studio-overview-summary studio-overview-summary-phone"
          : "studio-overview-summary"
      }
    >
      <h2 className="ui-heading">Game summary</h2>
      {!phone && <p>Select a symbol in the grid to edit it.</p>}
      {rows.map(([view, detail]) => (
        <button
          key={view}
          type="button"
          className="studio-game-detail-row"
          disabled={pending}
          onClick={() => selectGameView(draft, view)}
        >
          <span>{view === "Win Rules" ? "Win rules" : view}</span>
          <b>{detail}</b>
          <span aria-hidden="true">›</span>
        </button>
      ))}
    </section>
  );
}

function GameOverview({
  draft,
  inspect,
  openWinRules,
}: Pick<EditorProps<LinesDraft>, "draft" | "inspect"> & {
  openWinRules: () => void;
}) {
  const draftValue = useStudioSelector(draft.revision, ({ value }) => value);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(
    draftValue,
    effectiveModeId(draftValue, storedMode),
  );
  const centers = useStudioValue(reelViewing(draft).centers);
  const selection = useStudioValue(draft.selection);
  const pending = useStudioValue(draft.pending);
  const phone = usePhoneLayout();
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const selectedSymbolId =
    selection?.kind === "symbol" ? selection.id : undefined;
  const dimensions = draftDimensions(resolved.draft);
  const layout = resolved.draft.winRules?.layout;
  const hasCustomLayout =
    layout !== undefined && !isFullLayout(layout, dimensions);
  const activeCount = draftActiveCellCount(resolved.draft);
  const rows = overviewGridSymbols(resolved.draft, centers, shuffleSeed);
  const lineCount = activeLines(resolved.draft.lines).length;
  const dense = dimensions.reels >= 6 || dimensions.rows >= 5;
  const gridStyle = {
    "--grid-reels": dimensions.reels,
    "--grid-rows": dimensions.rows,
  } as CSSProperties;

  const { themeKit } = draftValue;

  const selectionCount = rows
    .flat()
    .filter(
      (symbol) => symbol?.id === selectedSymbolId && symbol !== undefined,
    ).length;
  const selectedName = resolved.draft.symbols.find(
    ({ id }) => id === selectedSymbolId,
  )?.name;

  return (
    <div className="studio-game-section">
      <ModeInheritanceBar
        draft={draft}
        resolved={resolved}
        section="overview"
      />
      <div
        className="ui-panel studio-overview-card"
        data-tour="overview-card"
        data-theme-preset={themeKit?.presetId}
        data-symbol-frame={themeKit?.symbolFrame}
        data-has-logo={Boolean(themeKit?.logoAssetId)}
        style={themeKitCssVars(themeKit)}
      >
        <div className="studio-game-panel-heading">
          <h2 className="ui-heading" aria-label="Game overview">
            Reels at rest
          </h2>
          <span className="studio-game-spacer" />
          <small>
            {lineCount} {lineCount === 1 ? "line" : "lines"}
          </small>
          <button
            type="button"
            className="button button-secondary studio-overview-grid-size"
            disabled={pending}
            aria-label={`Grid dimensions ${dimensions.reels}×${dimensions.rows}, open Win Rules`}
            onClick={openWinRules}
          >
            {dimensions.reels}×{dimensions.rows}
            {hasCustomLayout ? ` (${activeCount} cells)` : ""}
            <ChevronDownIcon className="studio-overview-grid-chevron" />
          </button>
        </div>
        <div className="studio-game-panel-body">
          {themeKit?.logoAssetId && (
            <div className="studio-overview-masthead">
              <GameLogo assetId={themeKit.logoAssetId} />
            </div>
          )}
          <div
            className="studio-overview-grid"
            style={gridStyle}
            data-dense={dense ? "true" : undefined}
            role="group"
            aria-label="Game overview grid"
            data-tour="overview-grid"
          >
            {rows.flatMap((rowSymbols, row) =>
              rowSymbols.map((symbol, col) => {
                if (layout && !isActive(layout, [col, row])) {
                  return (
                    <span
                      key={`${col}:${row}`}
                      className="studio-overview-tile-inactive"
                      role="img"
                      aria-label={`Inactive reel ${col + 1}, row ${row + 1}`}
                    />
                  );
                }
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
              {selectedName && selectionCount
                ? `${selectedName} shows in ${selectionCount} ${selectionCount === 1 ? "place" : "places"}`
                : "Select a symbol to inspect it"}
            </span>
            <button
              type="button"
              className="button button-secondary"
              data-tour="overview-shuffle"
              onClick={() => {
                setShuffleSeed((seed) => seed + 1);
                emitTourEvent({ type: "overview:shuffle" });
              }}
            >
              <span aria-hidden="true">↻</span>{" "}
              {phone ? "Shuffle" : "Shuffle grid"}
            </button>
          </div>
        </div>
      </div>
      {phone && <OverviewSummary draft={draft} phone />}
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
  const { symbols, strips, lines, source, winRules } = resolved.draft;
  const linePaysOnly =
    winRules?.rules.every(({ kind }) => kind === "line") ?? true;
  const dimensions = draftDimensions(resolved.draft);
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
    selectGameView(draft, next);
  }

  return (
    <div className="studio-symbol-library">
      {!props.shellSections && (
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
      )}
      {view === "Overview" ? (
        <GameOverview
          draft={draft}
          inspect={inspect}
          openWinRules={() => open("Win Rules")}
        />
      ) : view === "Reels" ? (
        <ReelsEditor {...props} />
      ) : view === "Paytable" ? (
        <Paytable {...props} />
      ) : view === "Paylines" ? (
        <Paylines draft={draft} testRules={() => open("Win Rules")} />
      ) : view === "Features" ? (
        <FeatureEditor draft={draft} />
      ) : view === "Theme" ? (
        <ThemeKitPanel draft={draft} />
      ) : view === "Win Rules" ? (
        <LinesScenario
          draft={draft}
          editLines={() => open("Paylines")}
          openPaytable={() => open("Paytable")}
        />
      ) : (
        <section className="studio-symbol-catalog" data-tour="symbols-card">
          <header className="studio-symbol-catalog-header">
            <div className="studio-symbol-section-title">
              <h2 className="ui-heading">Symbol library</h2>
              <small className="studio-symbol-share-label">
                {source === "independent"
                  ? "Share of weight"
                  : "Share of reel stops"}
              </small>
              <small className="studio-symbol-mobile">
                {symbols.length} {symbols.length === 1 ? "symbol" : "symbols"} ·
                weight {totalEnabledWeight}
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
          </header>
          <div
            className="studio-symbol-list"
            role="group"
            aria-label="Symbol library"
            data-tour="symbols-list"
          >
            <table className="studio-symbol-table" aria-label="Symbol library">
              <thead>
                <tr>
                  <th scope="col">Symbol</th>
                  <th scope="col">Tier</th>
                  <th scope="col">Weight</th>
                  <th aria-hidden="true" />
                  <th scope="col">Clustering</th>
                  <th scope="col">
                    {linePaysOnly ? `${dimensions.reels} of a kind` : "Pays"}
                  </th>
                </tr>
              </thead>
              <tbody>
                {symbols.map((symbol) => (
                  <SymbolRow
                    key={symbol.id}
                    symbol={symbol}
                    maxWeight={maxWeight}
                    pay={symbolPaySummary(
                      resolved.draft,
                      symbol.id,
                      dimensions.reels,
                    )}
                    draft={draft}
                    inspect={inspect}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <p className="studio-symbol-catalog-note ui-label">
            Weights set relative frequency. Clustering changes the order of
            stops. Select a row to edit it in the inspector.
            {resolved.isChild
              ? " Symbols are shared across all game modes."
              : ""}
          </p>
        </section>
      )}
      {(view === "Reels" || view === "Paytable" || view === "Features") && (
        <p className="studio-symbol-note">
          {dimensions.reels}×{dimensions.rows}{" "}
          {source === "independent" ? "independent" : "cyclic"} Lines ·{" "}
          {strips.length} {strips.length === 1 ? "reel" : "reels"} ·{" "}
          {activeLines(lines).length} enabled paylines
          {resolved.isChild ? ` · ${resolved.modeLabel}` : ""}
        </p>
      )}
    </div>
  );
}

export function LinesPreview({ draft, inspect }: EditorProps<LinesDraft>) {
  const { value } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(value, effectiveModeId(value, storedMode));
  const active = resolved.draft;
  const centers = useStudioValue(reelViewing(draft).centers);
  const dimensions = draftDimensions(active);
  const layout = active.winRules?.layout;
  const centerRow = Math.floor((dimensions.rows - 1) / 2);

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
  const rowIndices = Array.from({ length: dimensions.rows }, (_, row) => row);
  return (
    <>
      <p className="studio-symbol-note">
        Visible stops on each cyclic reel
        {resolved.isChild ? ` · ${resolved.modeLabel}` : ""}.
      </p>
      <div
        className="studio-symbol-window"
        style={{ "--grid-reels": dimensions.reels } as CSSProperties}
      >
        {rowIndices.flatMap((row) =>
          active.strips.map((reel, column) => {
            if (layout && !isActive(layout, [column, row])) {
              return (
                <span
                  key={`${column}:${row}`}
                  className="studio-symbol-window-inactive"
                  aria-hidden="true"
                />
              );
            }
            const id =
              reel[wrap((centers[column] ?? 1) + row - centerRow, reel.length)];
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
