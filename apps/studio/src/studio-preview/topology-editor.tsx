import {
  activeCells,
  candidateLimit,
  fullLayout,
  isActive,
  topologyKinds,
  topologyWork,
} from "../round-contract/topology";
import type { Cell, Layout } from "../round-contract/topology";
import type { WinRules } from "../round-contract/win-rules";
import { activeLines } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { PathBoard } from "./path-board";

function sameCell(a: Cell, b: Cell) {
  return a[0] === b[0] && a[1] === b[1];
}

export function LayoutFields({
  layout,
  change,
}: {
  layout: Layout;
  change: (layout: Layout) => void;
}) {
  return (
    <fieldset>
      <legend>Active layout</legend>
      <p>
        Five reels, one to three rows each. Select a cell to toggle it. Keep at
        least one active cell on every reel.
      </p>
      <div className="studio-layout-heights">
        {layout.heights.map((height, reel) => (
          <label key={reel}>
            Reel {reel + 1} rows
            <select
              value={height}
              onChange={(event) => {
                const rows = Number(event.currentTarget.value);
                const heights = layout.heights.map((height, index) =>
                  index === reel ? rows : height,
                );
                const inactive = layout.inactive.filter(
                  ([col, row]) => col !== reel || row < rows,
                );
                const next = { heights, inactive };
                change(
                  activeCells(next).some(([col]) => col === reel)
                    ? next
                    : {
                        heights,
                        inactive: inactive.filter(
                          ([col, row]) => col !== reel || row !== 0,
                        ),
                      },
                );
              }}
            >
              {[1, 2, 3].map((rows) => (
                <option key={rows}>{rows}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <PathBoard
        label="Edit active cells"
        cell={(reel, row, index) => {
          const height = layout.heights[reel] ?? 0;
          if (row >= height) return <span key={index} />;
          const cell: Cell = [reel, row];
          const active = isActive(layout, cell);
          const last =
            layout.inactive.filter(([col]) => col === reel).length ===
            height - 1;
          return (
            <button
              key={index}
              type="button"
              aria-label={`Layout reel ${reel + 1}, row ${row + 1}`}
              aria-pressed={active}
              disabled={active && last}
              onClick={() =>
                change({
                  ...layout,
                  inactive: active
                    ? [...layout.inactive, cell]
                    : layout.inactive.filter((hole) => !sameCell(hole, cell)),
                })
              }
            >
              {active ? "On" : "Off"}
            </button>
          );
        }}
      />
    </fieldset>
  );
}

export function PatternFields({
  layout,
  patterns,
  change,
}: {
  layout: Layout;
  patterns: Cell[][];
  change: (patterns: Cell[][]) => void;
}) {
  return (
    <fieldset>
      <legend>Pattern cells</legend>
      <p>
        Choose a set of active cells for each pattern. Its size must match a
        grid award count.
      </p>
      {patterns.map((cells, pattern) => (
        <fieldset key={pattern}>
          <legend>Pattern {pattern + 1}</legend>
          {cells.some((cell) => !isActive(layout, cell)) && (
            <button
              type="button"
              onClick={() =>
                change(
                  patterns.map((entry, index) =>
                    index === pattern
                      ? entry.filter((cell) => isActive(layout, cell))
                      : entry,
                  ),
                )
              }
            >
              Remove inactive cells
            </button>
          )}
          <PathBoard
            label={`Edit pattern ${pattern + 1}`}
            cell={(reel, row, index) => {
              const cell: Cell = [reel, row];
              if (!isActive(layout, cell)) return <span key={index} />;
              const selected = cells.some((position) =>
                sameCell(position, cell),
              );
              return (
                <button
                  key={index}
                  type="button"
                  aria-label={`Pattern ${pattern + 1} reel ${reel + 1}, row ${row + 1}`}
                  aria-pressed={selected}
                  onClick={() =>
                    change(
                      patterns.map((entry, index) =>
                        index !== pattern
                          ? entry
                          : selected
                            ? entry.filter(
                                (position) => !sameCell(position, cell),
                              )
                            : [...entry, cell],
                      ),
                    )
                  }
                >
                  {selected ? "✓" : "·"}
                </button>
              );
            }}
          />
          {patterns.length > 1 && (
            <button
              type="button"
              onClick={() =>
                change(patterns.filter((_, index) => index !== pattern))
              }
            >
              Remove pattern {pattern + 1}
            </button>
          )}
        </fieldset>
      ))}
      <button
        type="button"
        disabled={patterns.length >= 32}
        onClick={() => change([...patterns, []])}
      >
        Add pattern
      </button>
    </fieldset>
  );
}

export function CandidateBudget({
  value,
  settings,
}: {
  value: LinesDraft;
  settings: WinRules;
}) {
  const layout = settings.layout ?? fullLayout;
  const lines = activeLines(value.lines).length;
  const work = settings.rules.reduce((total, rule) => {
    if (topologyKinds.some((kind) => kind === rule.kind))
      return total + topologyWork(layout, rule);
    if (rule.kind !== "line")
      return total + rule.awards.length * rule.symbols.length;
    const qualifying = value.awards.filter(
      ({ symbolId, count }) =>
        count >= rule.minimum &&
        (rule.symbols.length === 0 || rule.symbols.includes(symbolId)),
    ).length;
    return total + qualifying * lines * (rule.direction === "both" ? 2 : 1);
  }, 0);
  return (
    <p className={work > candidateLimit ? "studio-path-warning" : undefined}>
      Candidate budget ·{" "}
      {Number.isFinite(work) ? work.toLocaleString("en-US") : "—"} /{" "}
      {candidateLimit.toLocaleString("en-US")}. Oversized rules cannot be
      applied.
    </p>
  );
}
