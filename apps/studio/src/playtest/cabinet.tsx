import { memo, useMemo } from "react";
import type { CSSProperties } from "react";
import {
  cellKey,
  cellMotionClasses,
  cellStyleVars,
  type CellMotion,
} from "../grid-motion";
import { isActive } from "../round-contract/topology";
import type { Layout } from "../round-contract/topology";
import type { LinesSymbol } from "../studio-preview/lines-draft";
import { GameLogo, SymbolGlyph } from "../studio-preview/symbol-glyph";
import type { VisualThemeKit } from "../studio-preview/theme-kit";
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
import { cabinetGeometry, type MotionBeatKind } from "./motion";

export type PlaytestSpeed = 1 | 2 | 0;
export type CabinetMode = "base" | "feature" | "cascade" | "hold-spin";

export interface CabinetFrameState {
  readonly mode: CabinetMode;
  readonly grid: CabinetGrid;
  readonly gridKey: number;
  readonly layout?: Layout | undefined;
  readonly winCells: ReadonlySet<string>;
  readonly winLines: readonly CabinetPayline[];
  readonly heldCells: ReadonlySet<string>;
  readonly featureHeldCells: ReadonlySet<string>;
  readonly lockedValues: ReadonlyMap<string, bigint>;
  readonly changedCells: ReadonlySet<string>;
  readonly nearMissCols: readonly number[];
  readonly cellMotions?: ReadonlyMap<string, CellMotion> | undefined;
  readonly motionBeat?: MotionBeatKind | undefined;
  readonly motionLabel?: string | undefined;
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
  readonly themeKit?: VisualThemeKit | undefined;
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

const ReelCell = memo(function ReelCell({
  position,
  symbolId,
  symbol,
  inactive,
  winning,
  trigger,
  dimmed,
  featureHeld,
  spinHeld,
  lockedCoinText,
  changed,
  motion,
}: {
  readonly position: string;
  readonly symbolId: string | null;
  readonly symbol: LinesSymbol | undefined;
  readonly inactive: boolean;
  readonly winning: boolean;
  readonly trigger: boolean;
  readonly dimmed: boolean;
  readonly featureHeld: boolean;
  readonly spinHeld: boolean;
  readonly lockedCoinText: string | undefined;
  readonly changed: boolean;
  readonly motion: CellMotion | undefined;
}) {
  const held = spinHeld || featureHeld;
  const barrier = inactive || held || motion?.kind === "barrier";
  const kind = motion?.kind ?? (barrier ? "barrier" : "stay");
  if (inactive) {
    return (
      <div
        className="pt-cell is-inactive gm-layer-barrier"
        data-cell={position}
        data-pos={position}
        data-inactive="true"
        data-motion-kind={kind}
        aria-hidden="true"
      />
    );
  }

  const classes = ["pt-cell"];
  if (barrier) classes.push("gm-layer-barrier");
  else if (kind === "clear" || kind === "collect")
    classes.push("gm-layer-clear");
  else classes.push(winning ? "gm-layer-win" : "gm-layer-tile");
  if (winning) classes.push(trigger ? "is-trigger" : "is-win");
  if (lockedCoinText !== undefined) classes.push("is-locked-coin");
  else if (featureHeld) classes.push("is-feature-held");
  else if (spinHeld && !winning) classes.push("is-held");
  else if (dimmed) classes.push("is-dimmed");
  if (motion && kind !== "barrier") classes.push(...cellMotionClasses(motion));

  return (
    <div
      className={classes.join(" ")}
      style={motion ? cellStyleVars(motion) : undefined}
      data-cell={position}
      data-pos={position}
      data-motion-kind={kind}
      data-symbol={symbolId ?? ""}
      data-empty={symbolId === null ? "true" : undefined}
      data-held={held ? "true" : undefined}
      data-hold-scope={featureHeld ? "feature" : spinHeld ? "spin" : undefined}
      data-locked-value={lockedCoinText}
      data-changed={changed ? "true" : undefined}
    >
      {lockedCoinText !== undefined ? (
        <span className="pt-cell-tag locked-coin">{lockedCoinText}</span>
      ) : featureHeld ? (
        <span className="pt-cell-tag feature-held">STICKY</span>
      ) : spinHeld ? (
        <span className="pt-cell-tag held">HELD</span>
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
});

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
  cellMotions,
  motionBeat = "idle",
  isTrigger,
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
  readonly cellMotions?: CabinetFrameState["cellMotions"];
  readonly motionBeat?: MotionBeatKind | undefined;
  readonly isTrigger: boolean;
}) {
  const { formatPayout } = useDisplayFormatters();
  const hasWin = winCells.size > 0;
  const nearMissSet = useMemo(() => new Set(nearMissCols), [nearMissCols]);
  const {
    reels,
    rows,
    dense,
    layout: applicableLayout,
  } = cabinetGeometry(grid, layout);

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
        data-dropping={
          motionBeat === "initial" || motionBeat === "drop" ? "true" : "false"
        }
        data-motion-beat={motionBeat}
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
              <div className="pt-reel-track">
                {Array.from({ length: rows }, (_, row) => {
                  const position = cellKey(col, row);
                  const symbolId = column?.[row] ?? null;
                  const isWin = winCells.has(position);
                  const lockedCoin = lockedValues.get(position);
                  const isFeatureHeld =
                    featureHeldCells.has(position) || lockedCoin !== undefined;
                  const isHeld = heldCells.has(position) || isFeatureHeld;
                  const isSpinHeld = isHeld && !isFeatureHeld;
                  const isChanged = changedCells.has(position);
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
                  const symbol =
                    symbolId !== null ? symbolById.get(symbolId) : undefined;
                  const lockedCoinText =
                    lockedCoin !== undefined
                      ? formatPayout(lockedCoin)
                      : undefined;

                  const motion = cellMotions?.get(position);
                  const animated = motion && motion.durationMs > 0;

                  return (
                    <ReelCell
                      key={animated ? `${position}-${gridKey}` : position}
                      position={position}
                      symbolId={symbolId}
                      symbol={symbol}
                      inactive={inactive}
                      winning={isWin}
                      trigger={isWin && isTrigger}
                      dimmed={hasWin && !isWin && !isHeld}
                      featureHeld={isFeatureHeld}
                      spinHeld={isSpinHeld}
                      lockedCoinText={lockedCoinText}
                      changed={isChanged}
                      motion={motion?.kind === "stay" ? undefined : motion}
                    />
                  );
                })}
              </div>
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
  themeKit,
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
      {themeKit?.logoAssetId && (
        <GameLogo assetId={themeKit.logoAssetId} className="pt-cabinet-logo" />
      )}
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
        layout={frame.layout ?? layout}
        symbolById={symbolById}
        winCells={frame.winCells}
        winLines={frame.winLines}
        heldCells={frame.heldCells}
        featureHeldCells={frame.featureHeldCells}
        lockedValues={frame.lockedValues}
        changedCells={frame.changedCells}
        nearMissCols={frame.nearMissCols}
        cellMotions={frame.cellMotions}
        motionBeat={frame.motionBeat}
        isTrigger={frame.isTrigger}
      />

      <div className="pt-outcome-strip" aria-live="polite">
        <div className="pt-outcome-top">
          <div className="pt-outcome-payout">
            <span className={amountClass}>{frame.amountText}</span>
            <span className="pt-outcome-sub" title={frame.outcomeSub}>
              {frame.outcomeSub}
            </span>
          </div>
          {frame.motionLabel ? (
            <span
              className="pt-beat-pill"
              data-beat={frame.motionBeat ?? "idle"}
            >
              <span className="pt-beat-dot" aria-hidden="true" />
              {frame.motionLabel}
            </span>
          ) : null}
          {onInspectLatest && (frame.canInspectLatest || !frame.motionBeat) && (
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
