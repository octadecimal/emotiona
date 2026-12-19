import { memo, useMemo } from "react";
import type { CSSProperties } from "react";
import { isActive } from "../round-contract/topology";
import type { Layout } from "../round-contract/topology";
import type { LinesSymbol } from "../studio-preview/lines-draft";
import { SymbolGlyph } from "../studio-preview/symbol-glyph";
import { useDisplayFormatters } from "../preferences/format";
import {
  type DraftAnteBetMode,
  type DraftBuyBonusMode,
} from "../studio-preview/wager-modes";
import {
  wagerMicros,
  type AmountTone,
  type CabinetGrid,
  type CabinetPayline,
  type OutcomeChip,
} from "./choreography";

export type PlaytestSpeed = 1 | 2 | 0;
export type CabinetMode = "base" | "feature" | "cascade" | "hold-spin";

export interface CabinetFrameState {
  readonly mode: CabinetMode;
  readonly grid: CabinetGrid;
  readonly gridKey: number;
  readonly winCells: ReadonlySet<string>;
  readonly winLines: readonly CabinetPayline[];
  readonly heldCells: ReadonlySet<string>;
  readonly featureHeldCells: ReadonlySet<string>;
  readonly lockedValues: ReadonlyMap<string, bigint>;
  readonly changedCells: ReadonlySet<string>;
  readonly nearMissCols: readonly number[];
  readonly dropping: boolean;
  readonly isTrigger: boolean;
  readonly hudBadge: string;
  readonly hudBadgeTone: "mint" | "feature" | "cascade" | "hold-spin";
  readonly hudText: string;
  readonly hudMetaLabel: string;
  readonly hudMetaValue: string;
  readonly showSkipFeature: boolean;
  readonly amountText: string;
  readonly amountTone: AmountTone;
  readonly outcomeSub: string;
  readonly chips: readonly OutcomeChip[];
  readonly canInspectLatest: boolean;
}

export interface AutoSpinStopRules {
  readonly stopOnFeature: boolean;
  readonly stopOnBig: boolean;
  readonly stopOnZero: boolean;
}

export interface CabinetWagerDeckProps {
  readonly anteMode?: DraftAnteBetMode | undefined;
  readonly anteActive: boolean;
  readonly buyModes: readonly DraftBuyBonusMode[];
  readonly spinCostText: string;
  readonly lockedLabel?: string | undefined;
  readonly controlsDisabled: boolean;
  readonly disabledReason?: string | undefined;
  readonly onToggleAnte?: (() => void) | undefined;
  readonly onBuyBonus?: ((mode: DraftBuyBonusMode) => void) | undefined;
}

export interface LiveMathCabinetProps {
  readonly frame: CabinetFrameState;
  readonly symbols: readonly LinesSymbol[];
  readonly layout?: Layout | undefined;
  readonly speed: PlaytestSpeed;
  readonly spinDisabled: boolean;
  readonly autoDisabled: boolean;
  readonly spinning: boolean;
  readonly autoRemaining: number;
  readonly stopRules: AutoSpinStopRules;
  readonly wagerDeck?: CabinetWagerDeckProps | undefined;
  readonly onSpin: () => void;
  readonly onSkipFeature: () => void;
  readonly onStartAuto: (count: number) => void;
  readonly onStopAuto: () => void;
  readonly onToggleStopRule: (key: keyof AutoSpinStopRules) => void;
  readonly onInspectLatest?: (() => void) | undefined;
}

const autoPresets = [10, 25, 50] as const;

function buildPaylinePath(line: CabinetPayline): string {
  return line.points
    .map(([col, row], idx) => {
      const x = 50 + col * 100;
      const y = 50 + row * 100;
      return `${idx === 0 ? "M" : "L"}${x} ${y}`;
    })
    .join(" ");
}

const ReelGridStage = memo(function ReelGridStage({
  grid,
  gridKey,
  layout,
  symbolById,
  winCells,
  winLines,
  heldCells,
  featureHeldCells,
  lockedValues,
  changedCells,
  nearMissCols,
  dropping,
  isTrigger,
  speed,
}: {
  readonly grid: CabinetGrid;
  readonly gridKey: number;
  readonly layout?: Layout | undefined;
  readonly symbolById: ReadonlyMap<string, LinesSymbol>;
  readonly winCells: ReadonlySet<string>;
  readonly winLines: readonly CabinetPayline[];
  readonly heldCells: ReadonlySet<string>;
  readonly featureHeldCells: ReadonlySet<string>;
  readonly lockedValues: ReadonlyMap<string, bigint>;
  readonly changedCells: ReadonlySet<string>;
  readonly nearMissCols: readonly number[];
  readonly dropping: boolean;
  readonly isTrigger: boolean;
  readonly speed: PlaytestSpeed;
}) {
  const { formatPayout } = useDisplayFormatters();
  const hasWin = winCells.size > 0;
  const nearMissSet = useMemo(() => new Set(nearMissCols), [nearMissCols]);
  const staggerMs = speed === 2 ? 18 : 42;
  const reels = Math.max(1, grid.length);
  const rows = Math.max(
    1,
    grid.reduce((max, column) => Math.max(max, column.length), 0),
  );
  const dense = reels >= 6 || rows >= 5;
  const applicableLayout =
    layout !== undefined &&
    layout.heights.length === reels &&
    layout.heights.every((height) => height >= 1 && height <= rows)
      ? layout
      : undefined;

  return (
    <div
      className="pt-reel-stage"
      data-dense={dense ? "true" : undefined}
      style={
        {
          "--pt-reels": reels,
          "--pt-rows": rows,
        } as CSSProperties
      }
    >
      <div
        className="pt-reel-grid"
        role="img"
        aria-label={`${reels} by ${rows} reel grid`}
        data-dense={dense ? "true" : undefined}
        data-dropping={dropping ? "true" : "false"}
      >
        {Array.from({ length: reels }, (_, col) => {
          const column = grid[col];
          const isNearMiss = nearMissSet.has(col);
          return (
            <div
              key={col}
              className={`pt-reel-col${isNearMiss ? " is-near-miss" : ""}`}
              data-near-miss={isNearMiss ? "true" : undefined}
            >
              {Array.from({ length: rows }, (_, row) => {
                const cellKey = `${col},${row}`;
                const symbolId = column?.[row] ?? null;
                const isWin = winCells.has(cellKey);
                const lockedCoin = lockedValues.get(cellKey);
                const isFeatureHeld =
                  featureHeldCells.has(cellKey) || lockedCoin !== undefined;
                const isHeld = heldCells.has(cellKey) || isFeatureHeld;
                const isSpinHeld = isHeld && !isFeatureHeld;
                const isChanged = changedCells.has(cellKey);
                const hasCellState =
                  symbolId !== null ||
                  isWin ||
                  lockedCoin !== undefined ||
                  isHeld ||
                  isChanged;
                const inactive =
                  !hasCellState &&
                  applicableLayout !== undefined &&
                  !isActive(applicableLayout, [col, row]);
                if (inactive) {
                  return (
                    <div
                      key={`${gridKey}-${col}-${row}`}
                      className="pt-cell is-inactive"
                      data-cell={cellKey}
                      data-inactive="true"
                      aria-hidden="true"
                    />
                  );
                }

                const symbol =
                  symbolId !== null ? symbolById.get(symbolId) : undefined;
                const lockedCoinText =
                  lockedCoin !== undefined
                    ? formatPayout(lockedCoin)
                    : undefined;

                let cls = "pt-cell";
                if (dropping) cls += " is-dropping";
                if (isWin) cls += isTrigger ? " is-trigger" : " is-win";
                if (lockedCoin !== undefined) cls += " is-locked-coin";
                else if (isFeatureHeld) cls += " is-feature-held";
                else if (isSpinHeld && !isWin) cls += " is-held";
                else if (hasWin && !isWin && !isHeld) cls += " is-dimmed";
                if (isChanged) cls += " is-changed";

                return (
                  <div
                    key={`${gridKey}-${col}-${row}`}
                    className={cls}
                    style={
                      dropping
                        ? { animationDelay: `${col * staggerMs}ms` }
                        : undefined
                    }
                    data-cell={cellKey}
                    data-symbol={symbolId ?? ""}
                    data-empty={symbolId === null ? "true" : undefined}
                    data-held={isHeld ? "true" : undefined}
                    data-hold-scope={
                      isFeatureHeld
                        ? "feature"
                        : isSpinHeld
                          ? "spin"
                          : undefined
                    }
                    data-locked-value={lockedCoinText}
                    data-changed={isChanged ? "true" : undefined}
                  >
                    {lockedCoinText !== undefined ? (
                      <span className="pt-cell-tag locked-coin">
                        {lockedCoinText}
                      </span>
                    ) : isFeatureHeld ? (
                      <span className="pt-cell-tag feature-held">STICKY</span>
                    ) : isSpinHeld ? (
                      <span className="pt-cell-tag held">HELD</span>
                    ) : isChanged ? (
                      <span className="pt-cell-tag new">DROP</span>
                    ) : null}
                    {symbol ? (
                      <SymbolGlyph symbol={symbol} />
                    ) : (
                      <span className="pt-cell-empty" aria-hidden="true">
                        ·
                      </span>
                    )}
                    <span className="pt-cell-label">
                      {symbol?.name ?? symbolId ?? "Empty"}
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <svg
        className="pt-payline-svg"
        viewBox={`0 0 ${reels * 100} ${rows * 100}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {winLines.map((line, index) => (
          <path
            key={`${gridKey}-${line.id}-${index}`}
            d={buildPaylinePath(line)}
            pathLength={1}
            className="pt-payline-path"
          />
        ))}
      </svg>
    </div>
  );
});

export const LiveMathCabinet = memo(function LiveMathCabinet({
  frame,
  symbols,
  layout,
  speed,
  spinDisabled,
  autoDisabled,
  spinning,
  autoRemaining,
  stopRules,
  wagerDeck,
  onSpin,
  onSkipFeature,
  onStartAuto,
  onStopAuto,
  onToggleStopRule,
  onInspectLatest,
}: LiveMathCabinetProps) {
  const { formatPayout } = useDisplayFormatters();
  const symbolById = useMemo(
    () => new Map(symbols.map((symbol) => [symbol.id, symbol])),
    [symbols],
  );

  const cabinetClass =
    frame.mode === "hold-spin"
      ? "pt-cabinet mode-hold-spin"
      : frame.mode === "feature"
        ? "pt-cabinet mode-feature"
        : frame.mode === "cascade"
          ? "pt-cabinet mode-cascade"
          : "pt-cabinet";

  const amountClass =
    frame.amountTone === "feature"
      ? "pt-outcome-amount is-feature"
      : frame.amountTone === "big"
        ? "pt-outcome-amount is-big"
        : frame.amountTone === "hit"
          ? "pt-outcome-amount is-hit"
          : "pt-outcome-amount";

  return (
    <div
      className={cabinetClass}
      data-cabinet-mode={frame.mode}
      data-tour="playtest-cabinet"
    >
      <div className="pt-cabinet-hud">
        <div className="pt-hud-left">
          <span className={`pt-hud-badge ${frame.hudBadgeTone}`}>
            {frame.hudBadge}
          </span>
          <span className="pt-hud-text" title={frame.hudText}>
            {frame.hudText}
          </span>
        </div>
        <div className="pt-hud-right">
          <span className="pt-hud-meta">
            {frame.hudMetaLabel} <strong>{frame.hudMetaValue}</strong>
          </span>
          {frame.showSkipFeature && (
            <button
              type="button"
              className="pt-mini-icon-btn pt-hud-skip"
              onClick={onSkipFeature}
            >
              Skip feature
            </button>
          )}
        </div>
      </div>

      <ReelGridStage
        grid={frame.grid}
        gridKey={frame.gridKey}
        layout={layout}
        symbolById={symbolById}
        winCells={frame.winCells}
        winLines={frame.winLines}
        heldCells={frame.heldCells}
        featureHeldCells={frame.featureHeldCells}
        lockedValues={frame.lockedValues}
        changedCells={frame.changedCells}
        nearMissCols={frame.nearMissCols}
        dropping={frame.dropping}
        isTrigger={frame.isTrigger}
        speed={speed}
      />

      <div className="pt-outcome-strip" aria-live="polite">
        <div className="pt-outcome-top">
          <div className="pt-outcome-payout">
            <span className={amountClass}>{frame.amountText}</span>
            <span className="pt-outcome-sub" title={frame.outcomeSub}>
              {frame.outcomeSub}
            </span>
          </div>
          {onInspectLatest && (
            <button
              type="button"
              className="pt-inspect-link"
              disabled={!frame.canInspectLatest}
              onClick={onInspectLatest}
            >
              Inspect events →
            </button>
          )}
        </div>
        <div className="pt-outcome-chips">
          {frame.chips.map((chip, index) => (
            <span
              key={`${chip.text}-${index}`}
              className={`pt-win-chip${chip.tone === "win" ? "" : ` ${chip.tone}`}`}
            >
              {chip.text}
            </span>
          ))}
        </div>
      </div>

      {wagerDeck &&
        (wagerDeck.anteMode ||
          wagerDeck.buyModes.length > 0 ||
          wagerDeck.lockedLabel) && (
          <div
            className="pt-wager-deck"
            role="group"
            aria-label="Alternate wager controls"
            data-testid="playtest-wager-deck"
          >
            {wagerDeck.lockedLabel && (
              <span
                className="pt-wager-locked-badge"
                title={wagerDeck.disabledReason}
              >
                {wagerDeck.lockedLabel}
              </span>
            )}
            {wagerDeck.anteMode && (
              <button
                type="button"
                className={`pt-wager-ante-btn${wagerDeck.anteActive ? " is-active" : ""}`}
                data-testid="playtest-ante-toggle"
                aria-pressed={wagerDeck.anteActive}
                disabled={wagerDeck.controlsDisabled}
                title={
                  wagerDeck.controlsDisabled
                    ? wagerDeck.disabledReason
                    : `Toggle ${wagerDeck.anteMode.label} (${formatPayout(BigInt(wagerDeck.anteMode.cost))} per spin)`
                }
                onClick={wagerDeck.onToggleAnte}
              >
                Ante · {formatPayout(BigInt(wagerDeck.anteMode.cost))}
              </button>
            )}
            {wagerDeck.buyModes.map((mode) => (
              <button
                key={mode.id}
                type="button"
                className={`pt-wager-buy-btn${mode.featureModeId === "hold-spin" ? " is-hold-spin" : ""}`}
                data-testid={`playtest-buy-${mode.id}`}
                disabled={wagerDeck.controlsDisabled || spinning}
                title={
                  wagerDeck.controlsDisabled
                    ? wagerDeck.disabledReason
                    : `Fire one direct ${mode.label} round (${formatPayout(BigInt(mode.cost))})`
                }
                onClick={() => wagerDeck.onBuyBonus?.(mode)}
              >
                {mode.label} · {formatPayout(BigInt(mode.cost))}
              </button>
            ))}
          </div>
        )}

      <div className="pt-controls-bar">
        <button
          type="button"
          className="pt-spin-primary"
          data-tour="playtest-spin"
          disabled={spinDisabled}
          onClick={onSpin}
        >
          <span>
            {spinning
              ? `SNAP · ${wagerDeck?.spinCostText ?? formatPayout(wagerMicros)}`
              : `SPIN · ${wagerDeck?.spinCostText ?? formatPayout(wagerMicros)}`}
          </span>
          <span className="pt-kbd">Space</span>
        </button>
        <div className="pt-auto-group">
          {autoRemaining > 0 ? (
            <button
              type="button"
              className="pt-auto-btn is-stop"
              onClick={onStopAuto}
            >
              Stop ({autoRemaining})
            </button>
          ) : (
            autoPresets.map((count) => (
              <button
                key={count}
                type="button"
                className="pt-auto-btn"
                data-tour={`playtest-auto-${count}`}
                disabled={autoDisabled}
                onClick={() => onStartAuto(count)}
              >
                Auto {count}
              </button>
            ))
          )}
        </div>
        <div className="pt-stop-rules">
          <label>
            <input
              type="checkbox"
              checked={stopRules.stopOnFeature}
              onChange={() => onToggleStopRule("stopOnFeature")}
            />{" "}
            Stop on Feature
          </label>
          <label>
            <input
              type="checkbox"
              checked={stopRules.stopOnBig}
              onChange={() => onToggleStopRule("stopOnBig")}
            />{" "}
            Stop ≥ 5×
          </label>
          <label>
            <input
              type="checkbox"
              checked={stopRules.stopOnZero}
              onChange={() => onToggleStopRule("stopOnZero")}
            />{" "}
            Stop at 0× balance
          </label>
        </div>
      </div>
    </div>
  );
});
