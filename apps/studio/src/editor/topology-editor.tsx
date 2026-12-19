import {
  defaultDimensions,
  type GridDimensions,
} from "../round-contract/composed";
import {
  activeCells,
  candidateLimit,
  fullLayoutFor,
  isActive,
  isFullLayout,
  topologyKinds,
  topologyWork,
} from "../round-contract/topology";
import type { Cell, Layout } from "../round-contract/topology";
import type { WinRules } from "../round-contract/win-rules";
import {
  activeLines,
  draftDimensions,
  isDefaultDimensions,
} from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { PathBoard } from "./path-board";

function sameCell(a: Cell, b: Cell) {
  return a[0] === b[0] && a[1] === b[1];
}

function canCollapseWays(
  settings: WinRules,
  rule: WinRules["rules"][number],
): boolean {
  if (rule.kind !== "ways" || !settings.rules.every((entry) => entry.overlap))
    return false;
  if (rule.within === "sum" || rule.within === "highest") return true;
  const qualifying = rule.symbols.filter((sym) => {
    const wild = settings.wilds.find((item) => item.symbolId === sym);
    return !wild || wild.ownPay;
  });
  if (qualifying.length <= 1 || settings.wilds.length === 0) return true;
  let sharedMask: string | undefined;
  for (const wild of settings.wilds) {
    const mask = qualifying.map((sym) => !wild.excludes.includes(sym));
    const count = mask.filter(Boolean).length;
    if (count <= 1) continue;
    if (
      wild.ownPay &&
      qualifying.includes(wild.symbolId) &&
      settings.multipliers.some(
        (entry) =>
          entry.symbolId === wild.symbolId && entry.scope === "substitution",
      )
    ) {
      return false;
    }
    const key = mask.map(Number).join("");
    if (sharedMask === undefined) sharedMask = key;
    else if (sharedMask !== key) return false;
  }
  return true;
}

export function LayoutFields({
  dimensions = defaultDimensions,
  layout,
  change,
}: {
  dimensions?: GridDimensions;
  layout: Layout;
  change: (layout: Layout) => void;
}) {
  const rowChoices = Array.from(
    { length: dimensions.rows },
    (_, index) => index + 1,
  );
  return (
    <fieldset>
      <legend>Active layout</legend>
      <p>
        {dimensions.reels} {dimensions.reels === 1 ? "reel" : "reels"}, 1 to{" "}
        {dimensions.rows} {dimensions.rows === 1 ? "row" : "rows"} each. Select
        a cell to toggle it. Keep at least one active cell on every reel.
      </p>
      <div className="studio-layout-heights">
        {layout.heights.map((height, reel) => (
          <label key={reel}>
            Reel {reel + 1} rows
            <select
              value={height}
              onChange={(event) => {
                const rows = Number(event.currentTarget.value);
                const heights = layout.heights.map((current, index) =>
                  index === reel ? rows : current,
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
              {rowChoices.map((rows) => (
                <option key={rows} value={rows}>
                  {rows}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <PathBoard
        label="Edit active cells"
        dimensions={dimensions}
        cell={(reel, row, index) => {
          const height = layout.heights[reel] ?? 0;
          if (row >= height)
            return (
              <span
                key={index}
                className="studio-inactive-cell"
                aria-hidden="true"
              />
            );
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
  dimensions = defaultDimensions,
  layout,
  patterns,
  change,
}: {
  dimensions?: GridDimensions;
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
            dimensions={dimensions}
            cell={(reel, row, index) => {
              const cell: Cell = [reel, row];
              if (!isActive(layout, cell))
                return (
                  <span
                    key={index}
                    className="studio-inactive-cell"
                    aria-hidden="true"
                  />
                );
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
  dimensions,
}: {
  value: LinesDraft;
  settings: WinRules;
  dimensions?: GridDimensions;
}) {
  const dims = dimensions ?? draftDimensions(value);
  const restrictedLayout =
    settings.layout && !isFullLayout(settings.layout, dims)
      ? settings.layout
      : undefined;
  const effectiveLayout = restrictedLayout ?? fullLayoutFor(dims);
  const hasTopologyKind = settings.rules.some(({ kind }) =>
    topologyKinds.some((topology) => topology === kind),
  );
  const usesComposed =
    !isDefaultDimensions(dims) ||
    value.freeSpins !== undefined ||
    value.holdSpin !== undefined ||
    value.gridEffects !== undefined ||
    (hasTopologyKind && restrictedLayout === undefined);
  const lines = activeLines(value.lines).length;
  const work = settings.rules.reduce((total, rule) => {
    if (topologyKinds.some((kind) => kind === rule.kind)) {
      return (
        total +
        topologyWork(
          effectiveLayout,
          rule,
          dims,
          usesComposed && canCollapseWays(settings, rule),
        )
      );
    }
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
