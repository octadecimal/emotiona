import { useState } from "react";
import {
  maxComposedCells,
  maxComposedReels,
  maxComposedRows,
  type GridDimensions,
} from "../round-contract/composed";
import { awardUnits } from "../round-contract/resolution-exact";
import {
  activeCells,
  adjacencies,
  fullLayoutFor,
  isFullLayout,
  topologyKinds,
} from "../round-contract/topology";
import type { Layout } from "../round-contract/topology";
import {
  betweenModes,
  classicRuleKinds,
  classicWinRules,
  choice,
  directions,
  multiplierScopes,
  ruleKinds,
  stackingModes,
  withinModes,
} from "../round-contract/win-rules";
import type { WinRules } from "../round-contract/win-rules";
import { formatAmount } from "../round-player/frame";
import { signal, useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import {
  draftActiveCellCount,
  draftDimensions,
  isDefaultDimensions,
  resizeDraftDimensions,
  sameDimensions,
} from "../model/lines-draft";
import type { LinesDraft, LinesSymbol } from "../model/lines-draft";
import {
  editModeSection,
  linesMode,
  modeEditLabel,
} from "../model/mode-overrides";
import type { ResolvedModeDraft } from "../model/mode-overrides";
import {
  CandidateBudget,
  LayoutFields,
  PatternFields,
} from "./topology-editor";

type Rule = WinRules["rules"][number];

export const gridDimensionPresets: readonly GridDimensions[] = [
  { reels: 3, rows: 3 },
  { reels: 5, rows: 3 },
  { reels: 5, rows: 4 },
  { reels: 6, rows: 4 },
  { reels: 6, rows: 5 },
  { reels: 7, rows: 7 },
];

export const winRuleLabels: Record<string, string> = {
  sum: "Sum",
  highest: "Highest",
  priority: "First paying rule by priority",
  "additive-bonus": "Add bonuses above 1×",
  product: "Multiply",
  line: "Line",
  scatter: "Scatter · at least the award count",
  count: "Count · exactly the award count",
  ways: "Consecutive reel ways",
  pattern: "Custom patterns",
  cluster: "Connected clusters",
  orthogonal: "Edges only",
  diagonal: "Edges and corners",
  "left-to-right": "Left to right",
  "right-to-left": "Right to left",
  both: "Both directions",
  "highest-per-path": "Highest per path or symbol",
  match: "Used in the win",
  substitution: "Used as a substitute",
  grid: "Anywhere on the grid",
};

const labels = winRuleLabels;

function newRule(
  id: string,
  kind: Rule["kind"],
  symbol = "",
  maxCount = 5,
): Rule {
  const defaultCount = Math.max(1, Math.min(3, maxCount));
  return {
    id,
    kind,
    direction: "left-to-right",
    minimum: kind === "line" ? 1 : defaultCount,
    priority: 0,
    exclusive: false,
    overlap: true,
    within: "highest-per-path",
    symbols: kind === "line" || !symbol ? [] : [symbol],
    awards: kind === "line" ? [] : [{ count: defaultCount, amount: "5" }],
    ...(kind === "cluster" && { adjacency: "orthogonal" as const }),
    ...(kind === "pattern" && { patterns: [[]] }),
  };
}

const buffers = new WeakMap<
  StudioDraft<LinesDraft>,
  ReturnType<typeof signal<WinRules | undefined>>
>();

export function winRulesBuffer(draft: StudioDraft<LinesDraft>) {
  const existing = buffers.get(draft);
  if (existing) return existing;
  const buffer = signal<WinRules | undefined>(undefined);
  // Reset any stale buffered win rules whenever the draft revision changes (e.g., Undo/Redo).
  draft.revision.subscribe(() => {
    if (buffer.get() !== undefined) {
      buffer.set(undefined);
      draft.setPending(false);
    }
  });
  buffers.set(draft, buffer);
  return buffer;
}

export function editableWinRules(
  committed: WinRules | undefined,
  pending: WinRules | undefined,
): WinRules {
  if (pending) return pending;
  if (!committed) return classicWinRules;
  return {
    ...committed,
    rules: committed.rules.map((rule) => ({
      ...rule,
      awards: rule.awards.map((award) => ({
        ...award,
        amount: formatAmount(BigInt(award.amount)).slice(0, -1),
      })),
    })),
  };
}

export function commitWinRules(
  draft: StudioDraft<LinesDraft>,
  label: string,
  settings: WinRules,
  modeId: string = linesMode.id,
) {
  const rulesBody: Omit<WinRules, "layout"> = {
    between: settings.between,
    stack: settings.stack,
    wilds: settings.wilds,
    multipliers: settings.multipliers,
    rules: settings.rules.map((rule) => ({
      ...rule,
      awards: rule.awards.map((award) => ({
        ...award,
        amount: awardUnits([award.amount], "exact"),
      })),
    })),
  };
  draft.edit(
    modeEditLabel(draft.revision.get().value, modeId, label),
    (current) => {
      if (modeId !== linesMode.id) {
        return editModeSection(current, modeId, "winRules", (modeDraft) => ({
          ...modeDraft,
          winRules: rulesBody,
        }));
      }
      const dimensions = draftDimensions(current);
      const nextLayout =
        settings.layout && !isFullLayout(settings.layout, dimensions)
          ? settings.layout
          : undefined;
      const prevLayout = current.winRules?.layout;
      const layoutChanged =
        JSON.stringify(nextLayout) !== JSON.stringify(prevLayout);

      if (layoutChanged) {
        const withPrevLayout: WinRules =
          prevLayout !== undefined
            ? { ...rulesBody, layout: prevLayout }
            : rulesBody;
        const withNextRules = {
          ...current,
          winRules: withPrevLayout,
        };
        delete withNextRules.autoFreeSpinsWinRules;
        delete withNextRules.autoHoldSpinWinRules;
        delete withNextRules.autoGridEffectsWinRules;
        return resizeDraftDimensions(
          withNextRules,
          dimensions,
          nextLayout ?? fullLayoutFor(dimensions),
        );
      }

      const winRules: WinRules =
        nextLayout !== undefined
          ? { ...rulesBody, layout: nextLayout }
          : rulesBody;
      const next = { ...current, winRules };
      delete next.autoFreeSpinsWinRules;
      delete next.autoHoldSpinWinRules;
      delete next.autoGridEffectsWinRules;
      return next;
    },
  );
}

function Mode<const T extends string>({
  label,
  options,
  value,
  change,
}: {
  label: string;
  options: readonly T[];
  value: T;
  change: (value: T) => void;
}) {
  return (
    <label>
      {label}
      <select
        value={value}
        onChange={(event) => change(choice(event.currentTarget.value, options))}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {labels[option]}
          </option>
        ))}
      </select>
    </label>
  );
}

function Whole({
  label,
  value,
  min,
  max,
  change,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  change: (value: number) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        value={Number.isFinite(value) ? value : ""}
        min={min}
        max={max}
        onChange={(event) => change(event.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

function Toggle({
  label,
  checked,
  change,
}: {
  label: string;
  checked: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <label>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => change(event.currentTarget.checked)}
      />{" "}
      {label}
    </label>
  );
}

function Symbols({
  label,
  symbols,
  selected,
  change,
}: {
  label: string;
  symbols: readonly LinesSymbol[];
  selected: readonly string[];
  change: (next: string[]) => void;
}) {
  return (
    <fieldset className="studio-win-symbols">
      <legend>{label}</legend>
      {symbols.map(({ id, name }) => (
        <Toggle
          key={id}
          label={name}
          checked={selected.includes(id)}
          change={(enabled) =>
            change(
              enabled
                ? [...selected, id]
                : selected.filter((symbol) => symbol !== id),
            )
          }
        />
      ))}
    </fieldset>
  );
}

function RuleFields({
  rule,
  symbols,
  dimensions,
  layout,
  allowTopologyRules,
  change,
}: {
  rule: Rule;
  symbols: readonly LinesSymbol[];
  dimensions: GridDimensions;
  layout: Layout | undefined;
  allowTopologyRules: boolean;
  change: (patch: Partial<Rule> | ((current: Rule) => Rule)) => void;
}) {
  const line = rule.kind === "line";
  const ways = rule.kind === "ways";
  const effectiveLayout = layout ?? fullLayoutFor(dimensions);
  const activeCount = activeCells(effectiveLayout).length;
  const maxCount = line || ways ? dimensions.reels : activeCount;
  const isTopologyRule = topologyKinds.some((kind) => kind === rule.kind);
  const availableKinds =
    layout || allowTopologyRules || isTopologyRule
      ? ruleKinds
      : classicRuleKinds;

  return (
    <>
      <div className="studio-win-fields">
        <Mode
          label="Match type"
          options={availableKinds}
          value={rule.kind}
          change={(kind) => {
            const nextMax =
              kind === "line" || kind === "ways"
                ? dimensions.reels
                : activeCount;
            change(() => ({
              ...newRule(rule.id, kind, symbols[0]?.id, nextMax),
              priority: rule.priority,
            }));
          }}
        />
        {(line || ways) && (
          <Mode
            label="Direction"
            options={directions}
            value={rule.direction}
            change={(direction) => change({ direction })}
          />
        )}
        {rule.kind === "cluster" && rule.adjacency && (
          <Mode
            label="Cluster adjacency"
            options={adjacencies}
            value={rule.adjacency}
            change={(adjacency) => change({ adjacency })}
          />
        )}
        <Whole
          label="Minimum matches"
          min={1}
          max={maxCount}
          value={rule.minimum}
          change={(minimum) => change({ minimum })}
        />
        <Whole
          label="Priority"
          min={0}
          max={65535}
          value={rule.priority}
          change={(priority) => change({ priority })}
        />
        <Mode
          label="Within this rule"
          options={withinModes}
          value={rule.within}
          change={(within) => change({ within })}
        />
      </div>
      {ways && (
        <p>
          Check each distinct combination on consecutive reels from the selected
          edge, at the longest qualifying award count.
          {!rule.overlap &&
            " Ways that reuse a paying cell are rejected. Allow shared positions to let those ways pay together."}
        </p>
      )}
      {rule.kind === "cluster" && (
        <p>
          Pay each connected group at its exact size. Inactive cells break
          connections.
        </p>
      )}
      <div className="studio-win-options">
        <Toggle
          label="Allow shared positions"
          checked={rule.overlap}
          change={(overlap) => change({ overlap })}
        />
        <Toggle
          label="Exclusive across rules"
          checked={rule.exclusive}
          change={(exclusive) => change({ exclusive })}
        />
      </div>
      {rule.kind === "pattern" && rule.patterns && (
        <PatternFields
          dimensions={dimensions}
          layout={effectiveLayout}
          patterns={rule.patterns}
          change={(patterns) => change({ patterns })}
        />
      )}
      {rule.within === "sum" && (
        <p>
          {line
            ? "Sum adds distinct prefixes and wild substitutes. Allow shared positions to pay wins that use the same cells."
            : ways
              ? "Sum adds every qualifying way, including distinct wild substitutions."
              : rule.kind === "scatter"
                ? "Allow shared positions to add every qualifying scatter threshold."
                : "Sum adds the awards for all qualifying exact counts."}
        </p>
      )}
      <Symbols
        label={
          line ? "Qualifying symbols (empty means all)" : "Qualifying symbols"
        }
        symbols={symbols}
        selected={rule.symbols}
        change={(value) => change({ symbols: value })}
      />
      {!line && (
        <fieldset className="studio-win-awards">
          <legend>Grid awards</legend>
          {rule.awards.map((award, index) => {
            const update = (patch: Partial<typeof award>) =>
              change({
                awards: rule.awards.map((entry, offset) =>
                  offset === index ? { ...entry, ...patch } : entry,
                ),
              });
            return (
              <div className="studio-win-fields" key={index}>
                <Whole
                  label="Award count"
                  value={award.count}
                  min={rule.minimum}
                  max={maxCount}
                  change={(count) => update({ count })}
                />
                <label>
                  Award (×)
                  <input
                    inputMode="decimal"
                    value={award.amount}
                    onChange={(event) =>
                      update({ amount: event.currentTarget.value })
                    }
                  />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    change({
                      awards: rule.awards.filter(
                        (_, offset) => offset !== index,
                      ),
                    })
                  }
                >
                  Remove award
                </button>
              </div>
            );
          })}
          <button
            type="button"
            disabled={rule.awards.length >= maxCount}
            onClick={() => {
              const count = Array.from(
                { length: maxCount },
                (_, index) => index + 1,
              ).find(
                (count) =>
                  count >= rule.minimum &&
                  !rule.awards.some((award) => award.count === count),
              );
              if (count !== undefined)
                change({ awards: [...rule.awards, { count, amount: "5" }] });
            }}
          >
            Add grid award
          </button>
        </fieldset>
      )}
    </>
  );
}

function SymbolEffects({
  symbols,
  settings,
  change,
}: {
  symbols: readonly LinesSymbol[];
  settings: WinRules;
  change: (next: WinRules) => void;
}) {
  const [selected, setSelected] = useState("");
  const symbolId = symbols.some(({ id }) => id === selected)
    ? selected
    : symbols[0]?.id;
  if (!symbolId) return null;
  const wild = settings.wilds.find((entry) => entry.symbolId === symbolId);
  const bonus = settings.multipliers.find(
    (entry) => entry.symbolId === symbolId,
  );
  const otherWilds = settings.wilds.filter(
    (entry) => entry.symbolId !== symbolId,
  );
  const otherBonuses = settings.multipliers.filter(
    (entry) => entry.symbolId !== symbolId,
  );
  return (
    <fieldset>
      <legend>Symbol behavior</legend>
      <label>
        Symbol
        <select
          value={symbolId}
          onChange={(event) => setSelected(event.currentTarget.value)}
        >
          {symbols.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="studio-win-options">
        <Toggle
          label="Wild substitute"
          checked={wild !== undefined}
          change={(enabled) =>
            change({
              ...settings,
              wilds: enabled
                ? [...otherWilds, { symbolId, ownPay: false, excludes: [] }]
                : otherWilds,
            })
          }
        />
        <Toggle
          label="Award multiplier"
          checked={bonus !== undefined}
          change={(enabled) =>
            change({
              ...settings,
              multipliers: enabled
                ? [...otherBonuses, { symbolId, factor: 2, scope: "match" }]
                : otherBonuses,
            })
          }
        />
      </div>
      {wild && (
        <>
          <Toggle
            label="Pays as itself"
            checked={wild.ownPay}
            change={(ownPay) =>
              change({
                ...settings,
                wilds: [...otherWilds, { ...wild, ownPay }],
              })
            }
          />
          <Symbols
            label="Cannot substitute for"
            symbols={symbols.filter(({ id }) => id !== symbolId)}
            selected={wild.excludes}
            change={(excludes) =>
              change({
                ...settings,
                wilds: [...otherWilds, { ...wild, excludes }],
              })
            }
          />
        </>
      )}
      {bonus && (
        <div className="studio-win-fields">
          <Whole
            label="Multiplier (×)"
            value={bonus.factor}
            min={2}
            max={16}
            change={(factor) =>
              change({
                ...settings,
                multipliers: [...otherBonuses, { ...bonus, factor }],
              })
            }
          />
          <Mode
            label="Multiplier scope"
            options={multiplierScopes}
            value={bonus.scope}
            change={(scope) =>
              change({
                ...settings,
                multipliers: [...otherBonuses, { ...bonus, scope }],
              })
            }
          />
        </div>
      )}
    </fieldset>
  );
}

function GridDimensionsPanel({
  draft,
  dimensions,
  activeCellCount,
  hasCustomLayout,
  isChild,
  hasPendingWinRules,
  draftPending,
}: {
  draft: StudioDraft<LinesDraft>;
  dimensions: GridDimensions;
  activeCellCount: number;
  hasCustomLayout: boolean;
  isChild: boolean;
  hasPendingWinRules: boolean;
  draftPending: boolean;
}) {
  const [resizeError, setResizeError] = useState("");
  const [reelsText, setReelsText] = useState(String(dimensions.reels));
  const [rowsText, setRowsText] = useState(String(dimensions.rows));
  const [syncedReels, setSyncedReels] = useState(dimensions.reels);
  const [syncedRows, setSyncedRows] = useState(dimensions.rows);
  if (syncedReels !== dimensions.reels) {
    setSyncedReels(dimensions.reels);
    setReelsText(String(dimensions.reels));
  }
  if (syncedRows !== dimensions.rows) {
    setSyncedRows(dimensions.rows);
    setRowsText(String(dimensions.rows));
  }
  const controlsDisabled = isChild || hasPendingWinRules || draftPending;

  function commitResize(nextDimensions: GridDimensions): boolean {
    if (controlsDisabled || sameDimensions(dimensions, nextDimensions))
      return false;
    const clamped: GridDimensions = {
      reels: Math.max(
        1,
        Math.min(maxComposedReels, Math.trunc(nextDimensions.reels)),
      ),
      rows: Math.max(
        1,
        Math.min(maxComposedRows, Math.trunc(nextDimensions.rows)),
      ),
    };
    if (sameDimensions(dimensions, clamped)) return false;
    try {
      draft.edit(`Resize grid to ${clamped.reels}×${clamped.rows}`, (current) =>
        resizeDraftDimensions(current, clamped),
      );
      setResizeError("");
      return true;
    } catch (error) {
      setResizeError(
        error instanceof Error
          ? error.message
          : "Could not resize grid dimensions.",
      );
      return false;
    }
  }

  function commitDimensionText(axis: "reels" | "rows", raw: string) {
    const trimmed = raw.trim();
    const max = axis === "reels" ? maxComposedReels : maxComposedRows;
    const current = dimensions[axis];
    const setText = axis === "reels" ? setReelsText : setRowsText;
    if (!/^-?\d+$/u.test(trimmed)) {
      setText(String(current));
      return;
    }
    const clamped = Math.max(1, Math.min(max, Number(trimmed)));
    setText(String(clamped));
    if (clamped !== current) {
      const ok = commitResize(
        axis === "reels"
          ? { ...dimensions, reels: clamped }
          : { ...dimensions, rows: clamped },
      );
      if (!ok) setText(String(current));
    }
  }

  return (
    <section
      className="studio-grid-dimensions"
      aria-label="Grid dimensions"
      data-tour="grid-dimensions"
    >
      <div className="studio-grid-dimensions-head">
        <h3>Grid Dimensions</h3>
        <span
          className="studio-grid-cell-badge"
          aria-label={`${activeCellCount} of ${maxComposedCells} active cells`}
        >
          {activeCellCount} / {maxComposedCells} cells
          {hasCustomLayout ? " · custom layout" : ""}
        </span>
      </div>
      {isChild && (
        <p className="studio-symbol-note">
          Grid dimensions and active layout are game-wide. Switch to Base game
          to resize or edit the layout.
        </p>
      )}
      {!isChild && hasPendingWinRules && (
        <p className="studio-path-warning" role="status">
          Apply or cancel pending win rule changes before resizing.
        </p>
      )}
      <div
        className="studio-grid-presets"
        role="group"
        aria-label="Grid dimension presets"
      >
        {gridDimensionPresets.map((preset) => {
          const active = sameDimensions(dimensions, preset);
          const label = `${preset.reels}×${preset.rows}`;
          return (
            <button
              key={label}
              type="button"
              className={
                active ? "studio-preview-soft" : "studio-preview-outline"
              }
              aria-pressed={active}
              disabled={controlsDisabled}
              onClick={() => commitResize(preset)}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="studio-grid-steppers">
        <div className="studio-grid-stepper">
          <label htmlFor="studio-grid-reels">Reels</label>
          <div className="studio-grid-stepper-controls">
            <button
              type="button"
              className="studio-preview-outline"
              aria-label="Decrease reels"
              disabled={controlsDisabled || dimensions.reels <= 1}
              onClick={() =>
                commitResize({ ...dimensions, reels: dimensions.reels - 1 })
              }
            >
              −
            </button>
            <input
              id="studio-grid-reels"
              type="number"
              min={1}
              max={maxComposedReels}
              step={1}
              value={reelsText}
              disabled={controlsDisabled}
              onChange={(event) => {
                const raw = event.currentTarget.value;
                setReelsText(raw);
                if (/^\d+$/u.test(raw)) {
                  const parsed = Number(raw);
                  if (parsed >= 1 && parsed <= maxComposedReels) {
                    commitResize({ ...dimensions, reels: parsed });
                  }
                }
              }}
              onBlur={() => commitDimensionText("reels", reelsText)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitDimensionText("reels", reelsText);
                }
              }}
            />
            <button
              type="button"
              className="studio-preview-outline"
              aria-label="Increase reels"
              disabled={
                controlsDisabled || dimensions.reels >= maxComposedReels
              }
              onClick={() =>
                commitResize({ ...dimensions, reels: dimensions.reels + 1 })
              }
            >
              +
            </button>
          </div>
        </div>
        <div className="studio-grid-stepper">
          <label htmlFor="studio-grid-rows">Rows</label>
          <div className="studio-grid-stepper-controls">
            <button
              type="button"
              className="studio-preview-outline"
              aria-label="Decrease rows"
              disabled={controlsDisabled || dimensions.rows <= 1}
              onClick={() =>
                commitResize({ ...dimensions, rows: dimensions.rows - 1 })
              }
            >
              −
            </button>
            <input
              id="studio-grid-rows"
              type="number"
              min={1}
              max={maxComposedRows}
              step={1}
              value={rowsText}
              disabled={controlsDisabled}
              onChange={(event) => {
                const raw = event.currentTarget.value;
                setRowsText(raw);
                if (/^\d+$/u.test(raw)) {
                  const parsed = Number(raw);
                  if (parsed >= 1 && parsed <= maxComposedRows) {
                    commitResize({ ...dimensions, rows: parsed });
                  }
                }
              }}
              onBlur={() => commitDimensionText("rows", rowsText)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitDimensionText("rows", rowsText);
                }
              }}
            />
            <button
              type="button"
              className="studio-preview-outline"
              aria-label="Increase rows"
              disabled={controlsDisabled || dimensions.rows >= maxComposedRows}
              onClick={() =>
                commitResize({ ...dimensions, rows: dimensions.rows + 1 })
              }
            >
              +
            </button>
          </div>
        </div>
      </div>
      {resizeError && (
        <p role="alert" className="studio-path-warning">
          {resizeError}
        </p>
      )}
    </section>
  );
}

export function WinRulesEditor({
  draft,
  value,
  resolved,
}: {
  draft: StudioDraft<LinesDraft>;
  value: LinesDraft;
  resolved?: ResolvedModeDraft;
}) {
  const modeId = resolved?.modeId ?? linesMode.id;
  const isChild = resolved?.isChild ?? false;
  const readOnly = isChild && Boolean(resolved?.inherited.winRules);
  const buffer = winRulesBuffer(draft);
  const pending = useStudioValue(buffer);
  const draftPending = useStudioValue(draft.pending);
  const committed = value.winRules;
  const dimensions = draftDimensions(value);
  const settings = editableWinRules(committed, readOnly ? undefined : pending);
  const [error, setError] = useState("");
  const symbols = value.symbols.filter(({ enabled }) => enabled);
  const hasPendingWinRules = !isChild && pending !== undefined;
  const activeCellCount = hasPendingWinRules
    ? settings.layout
      ? activeCells(settings.layout).length
      : dimensions.reels * dimensions.rows
    : draftActiveCellCount(value);
  const hasCustomLayout = hasPendingWinRules
    ? settings.layout !== undefined &&
      !isFullLayout(settings.layout, dimensions)
    : value.winRules?.layout !== undefined &&
      !isFullLayout(value.winRules.layout, dimensions);
  const isClassic5x3 = isDefaultDimensions(dimensions);
  const allowTopologyRules =
    !isClassic5x3 ||
    value.freeSpins !== undefined ||
    value.holdSpin !== undefined ||
    value.gridEffects !== undefined;
  const showCandidateBudget =
    settings.layout !== undefined ||
    !isClassic5x3 ||
    settings.rules.some(({ kind }) =>
      topologyKinds.some((topology) => topology === kind),
    );

  function change(next: WinRules) {
    if (readOnly) return;
    buffer.set(next);
    draft.setPending(true, "game", () => buffer.set(undefined));
    setError("");
  }

  function reset() {
    buffer.set(undefined);
    if (pending) draft.setPending(false);
    setError("");
  }

  function apply() {
    if (readOnly) return;
    try {
      commitWinRules(draft, "Apply win rules", settings, modeId);
      reset();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Check the rule settings.",
      );
    }
  }

  return (
    <>
      <GridDimensionsPanel
        draft={draft}
        dimensions={dimensions}
        activeCellCount={activeCellCount}
        hasCustomLayout={hasCustomLayout}
        isChild={isChild}
        hasPendingWinRules={hasPendingWinRules}
        draftPending={draftPending}
      />
      <details className="studio-win-editor">
        <summary>Configure win rules</summary>
        <fieldset disabled={readOnly} className="studio-win-fieldset">
          {isChild ? (
            <p className="studio-symbol-note">
              {readOnly
                ? `Inherited from Base game. Override ${resolved?.modeLabel ?? modeId} win rules to edit.`
                : "Grid layout is shared across all modes. Switch to Base game to edit the layout."}
            </p>
          ) : settings.layout ? (
            <>
              <LayoutFields
                dimensions={dimensions}
                layout={settings.layout}
                change={(layout) => change({ ...settings, layout })}
              />
              <button
                type="button"
                onClick={() => {
                  const classic = { ...settings };
                  delete classic.layout;
                  change(classic);
                }}
              >
                {isClassic5x3
                  ? "Use classic 5×3 layout"
                  : `Use full ${dimensions.reels}×${dimensions.rows} layout`}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() =>
                change({ ...settings, layout: fullLayoutFor(dimensions) })
              }
            >
              Enable custom layout
            </button>
          )}
          {showCandidateBudget && (
            <CandidateBudget
              value={value}
              settings={settings}
              dimensions={dimensions}
            />
          )}
          <div className="studio-win-fields">
            <Mode
              label="Between rules"
              options={betweenModes}
              value={settings.between}
              change={(between) => change({ ...settings, between })}
            />
            <Mode
              label="Stack multipliers"
              options={stackingModes}
              value={settings.stack}
              change={(stack) => change({ ...settings, stack })}
            />
          </div>
          <SymbolEffects
            symbols={symbols}
            settings={settings}
            change={change}
          />
          {settings.rules.map((rule) => (
            <details key={rule.id} className="studio-win-rule">
              <summary>
                {rule.id} · {labels[rule.kind]}
              </summary>
              <RuleFields
                rule={rule}
                symbols={symbols}
                dimensions={dimensions}
                layout={settings.layout}
                allowTopologyRules={allowTopologyRules}
                change={(patch) =>
                  change({
                    ...settings,
                    rules: settings.rules.map((entry) =>
                      entry.id === rule.id
                        ? typeof patch === "function"
                          ? patch(entry)
                          : { ...entry, ...patch }
                        : entry,
                    ),
                  })
                }
              />
              <button
                type="button"
                disabled={settings.rules.length <= 1}
                onClick={() =>
                  change({
                    ...settings,
                    rules: settings.rules.filter(({ id }) => id !== rule.id),
                  })
                }
              >
                Remove rule
              </button>
            </details>
          ))}
          <div className="studio-preview-actions">
            <button
              type="button"
              disabled={settings.rules.length >= 8}
              onClick={() => {
                const id = Array.from(
                  { length: 8 },
                  (_, index) => "rule-" + (index + 1),
                ).find((id) => !settings.rules.some((rule) => rule.id === id));
                if (id)
                  change({
                    ...settings,
                    rules: [
                      ...settings.rules,
                      newRule(id, "scatter", symbols[0]?.id, activeCellCount),
                    ],
                  });
              }}
            >
              Add rule
            </button>
            <button
              type="button"
              disabled={!pending && committed !== undefined}
              onClick={apply}
            >
              Apply win rules
            </button>
            {pending && (
              <button type="button" onClick={reset}>
                Discard rule edits
              </button>
            )}
            {!isChild &&
              isClassic5x3 &&
              committed &&
              !value.freeSpins &&
              !value.holdSpin &&
              !value.gridEffects && (
                <button
                  type="button"
                  onClick={() => {
                    draft.edit("Restore classic line wins", (current) => ({
                      ...current,
                      winRules: undefined,
                    }));
                    reset();
                  }}
                >
                  Restore classic line wins
                </button>
              )}
          </div>
          {error && (
            <p role="alert" className="studio-path-warning">
              {error}
            </p>
          )}
        </fieldset>
      </details>
    </>
  );
}
