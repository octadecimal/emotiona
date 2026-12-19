import {
  isCellActive,
  type GridDimensions,
  type GridLayout,
  type GridMatrix,
  type GridPosition,
} from "@emotiona/consumer";
import {
  formatWagerMultiplier,
  symbolBadgeText,
  symbolPaletteIndex,
} from "./format";

export interface GridCabinetProps {
  readonly dimensions: GridDimensions;
  readonly layout: GridLayout | undefined;
  readonly grid: GridMatrix | undefined;
  readonly winningCellKeys?: ReadonlySet<string> | undefined;
  readonly spinHeld?: ReadonlySet<string> | undefined;
  readonly featureHeld?: ReadonlySet<string> | undefined;
  readonly lockedValues?: ReadonlyMap<string, bigint> | undefined;
  readonly changedPositions?: readonly GridPosition[] | undefined;
  readonly compact?: boolean | undefined;
  readonly ariaLabel?: string | undefined;
}

export function GridCabinet({
  dimensions,
  layout,
  grid,
  winningCellKeys,
  spinHeld,
  featureHeld,
  lockedValues,
  changedPositions,
  compact = false,
  ariaLabel = "Slot grid",
}: GridCabinetProps) {
  const changedKeys = new Set<string>();
  if (changedPositions) {
    for (const [reel, row] of changedPositions) {
      changedKeys.add(`${reel},${row}`);
    }
  }

  const rows: number[] = [];
  for (let row = 0; row < dimensions.rows; row += 1) {
    rows.push(row);
  }
  const reels: number[] = [];
  for (let reel = 0; reel < dimensions.reels; reel += 1) {
    reels.push(reel);
  }

  return (
    <div
      className={`verifier-grid-cabinet${compact ? " is-compact" : ""}`}
      role="region"
      aria-label={ariaLabel}
      data-reels={dimensions.reels}
      data-rows={dimensions.rows}
    >
      <div
        className="verifier-grid-matrix"
        style={{
          gridTemplateColumns: `repeat(${dimensions.reels}, minmax(0, 1fr))`,
        }}
      >
        {rows.map((row) =>
          reels.map((reel) => {
            const key = `${reel},${row}`;
            const active = isCellActive(layout, dimensions, reel, row);
            const symbol = active ? (grid?.[reel]?.[row] ?? null) : null;
            const isWin = active && (winningCellKeys?.has(key) ?? false);
            const isFeatureHeld = active && (featureHeld?.has(key) ?? false);
            const isSpinHeld = active && (spinHeld?.has(key) ?? false);
            const isChanged = active && changedKeys.has(key);
            const lockedValue = active ? lockedValues?.get(key) : undefined;
            const palette =
              symbol !== null ? symbolPaletteIndex(symbol) : undefined;

            return (
              <div
                key={key}
                className={[
                  "verifier-grid-cell",
                  active ? "is-active" : "is-inactive",
                  isWin ? "is-win" : "",
                  isFeatureHeld
                    ? "is-feature-held"
                    : isSpinHeld
                      ? "is-spin-held"
                      : "",
                  isChanged ? "is-changed" : "",
                  palette !== undefined ? `verifier-sym-${palette}` : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                data-pos={key}
                data-active={active ? "true" : "false"}
                title={
                  active
                    ? `Reel ${reel + 1}, Row ${row + 1}${symbol ? `: ${symbol}` : ": empty"}${lockedValue !== undefined ? ` · Locked ${formatWagerMultiplier(lockedValue)}` : ""}`
                    : `Reel ${reel + 1}, Row ${row + 1}: inactive`
                }
              >
                {active ? (
                  <>
                    <span className="verifier-cell-symbol">
                      {symbol !== null ? symbolBadgeText(symbol) : "—"}
                    </span>
                    {symbol !== null && symbol.length > 4 && (
                      <span className="verifier-cell-id">{symbol}</span>
                    )}
                    {lockedValue !== undefined && (
                      <span className="verifier-cell-coin">
                        {formatWagerMultiplier(lockedValue)}
                      </span>
                    )}
                    {(isFeatureHeld || isSpinHeld) && (
                      <span className="verifier-cell-hold">
                        {isFeatureHeld ? "HOLD" : "SPIN"}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="verifier-cell-masked" aria-hidden="true">
                    ·
                  </span>
                )}
              </div>
            );
          }),
        )}
      </div>
    </div>
  );
}
