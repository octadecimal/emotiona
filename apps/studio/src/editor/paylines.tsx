import { useState, type CSSProperties } from "react";
import { isActive } from "../round-contract/topology";
import { signal, useStudioValue } from "../model/draft";
import { StageInspector } from "../stage-kit/inspector-slot";
import {
  activeLines,
  draftDimensions,
  maxComposedLines,
} from "../model/lines-draft";
import type { DraftLine, LinesDraft } from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import { ModeInheritanceBar } from "../stage-kit/mode-inheritance-bar";
import {
  editModeSection,
  effectiveModeId,
  linesMode,
  modeEditLabel,
  resolveModeDraft,
} from "../model/mode-overrides";
import type { ResolvedModeDraft } from "../model/mode-overrides";
import { PathBoard, PathOverlay, pathPositions } from "./path-board";
import {
  generatePaths,
  maxLineSetCount,
  mirrorPath,
  newPathId,
  pathCoverage,
  pathPreset,
  possiblePathCount,
  unusedPath,
} from "../model/path-set";
import { reelViewing, wrap } from "../model/reel-viewing";
import type { EditorProps } from "../model/registry";
import { emitTourEvent } from "../stage-kit/signals";
import { SymbolGlyph } from "../stage-kit/symbol-glyph";

type Draft = EditorProps<LinesDraft>["draft"];
const lenses = ["Selected", "All", "Coverage"] as const;
type Lens = (typeof lenses)[number];

function createPathView() {
  return { selected: signal("valley"), lens: signal<Lens>("Selected") };
}

const views = new WeakMap<Draft, ReturnType<typeof createPathView>>();

function pathView(draft: Draft) {
  const existing = views.get(draft);
  if (existing) return existing;
  const view = createPathView();
  views.set(draft, view);
  return view;
}

function sameRows(a: readonly number[], b: readonly number[]) {
  return a.length === b.length && a.every((row, reel) => row === b[reel]);
}

function replacePaths(
  draft: Draft,
  modeId: string,
  label: string,
  lines: readonly DraftLine[],
) {
  draft.edit(
    modeEditLabel(draft.revision.get().value, modeId, label),
    (value) =>
      editModeSection(value, modeId, "lines", (modeDraft) => ({
        ...modeDraft,
        lines,
      })),
  );
}

function heatStyle(count: number, max: number) {
  return {
    backgroundColor: `rgb(51 192 163 / ${0.06 + (0.56 * count) / Math.max(1, max)})`,
  };
}

function PaylinesStageInspector({
  draft,
  resolved,
  selectedIndex,
  canRemove,
  onRemoveSelected,
  testRules,
}: {
  draft: Draft;
  resolved?: ResolvedModeDraft;
  selectedIndex?: number;
  canRemove?: boolean;
  onRemoveSelected?: () => void;
  testRules?: () => void;
}) {
  const { value: rootValue } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const activeResolved =
    resolved ??
    resolveModeDraft(rootValue, effectiveModeId(rootValue, storedMode));
  const value = activeResolved.draft;
  const readOnly = activeResolved.isChild && activeResolved.inherited.lines;
  const dimensions = draftDimensions(value);
  const layout = value.winRules?.layout;
  const maxGeneratable = maxLineSetCount(dimensions, layout);
  const [count, setCount] = useState("20");
  const [generateError, setGenerateError] = useState("");
  const coverage = pathCoverage(value.lines, dimensions);
  const activeCoverage = layout
    ? coverage.filter((_, index) =>
        isActive(layout, [
          index % dimensions.reels,
          Math.floor(index / dimensions.reels),
        ]),
      )
    : coverage;
  const min = activeCoverage.length > 0 ? Math.min(...activeCoverage) : 0;
  const max = activeCoverage.length > 0 ? Math.max(...activeCoverage) : 0;
  return (
    <div className="studio-path-inspector">
      <h2>Line coverage</h2>
      <p>Enabled lines through each position</p>
      <div
        className="studio-path-heat"
        style={{ "--grid-reels": dimensions.reels } as CSSProperties}
        role="group"
        aria-label="Enabled line coverage"
      >
        {coverage.map((number, index) => {
          const reel = index % dimensions.reels;
          const row = Math.floor(index / dimensions.reels);
          const inactive =
            layout !== undefined && !isActive(layout, [reel, row]);
          return (
            <span
              key={index}
              className={inactive ? "studio-path-heat-inactive" : undefined}
              style={inactive ? undefined : heatStyle(number, max)}
              aria-label={`Reel ${reel + 1}, row ${row + 1}: ${inactive ? "inactive" : number}`}
            >
              {inactive ? "—" : number}
            </span>
          );
        })}
      </div>
      <div className="studio-path-row">
        <small>Min {min}</small>
        <small>Max {max}</small>
      </div>
      {testRules && (
        <div className="studio-preview-line">
          <h3>Used by</h3>
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            onClick={testRules}
          >
            Line wins ↗
          </button>
          <p>Ways and scatters use the grid directly.</p>
        </div>
      )}
      <div className="studio-preview-line">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (readOnly) return;
            const requested = Number(count);
            if (
              !Number.isInteger(requested) ||
              requested < 1 ||
              requested > maxGeneratable
            )
              return;
            try {
              replacePaths(
                draft,
                activeResolved.modeId,
                "Generate distinct lines",
                generatePaths(requested, dimensions, layout),
              );
              setGenerateError("");
            } catch (error) {
              setGenerateError(
                error instanceof Error
                  ? error.message
                  : "Could not generate the requested lines.",
              );
            }
          }}
        >
          <h3>Generate a set</h3>
          <label>
            Unique lines
            <input
              type="number"
              min={1}
              max={maxGeneratable}
              step={1}
              required
              disabled={readOnly}
              value={count}
              onChange={(event) => {
                setCount(event.currentTarget.value);
                setGenerateError("");
              }}
            />
          </label>
          <button
            type="submit"
            className="studio-preview-outline studio-preview-full"
            disabled={readOnly}
          >
            Generate lines
          </button>
          {generateError && (
            <p role="alert" className="studio-path-warning">
              {generateError}
            </p>
          )}
          <p>
            {readOnly
              ? `Inherited from Base game. Override ${activeResolved.modeLabel} paylines to edit.`
              : "Replaces this set. Favors even coverage and shorter steps. Undo restores the previous set."}
          </p>
        </form>
      </div>
      {canRemove && selectedIndex !== undefined && onRemoveSelected && (
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          disabled={readOnly}
          onClick={onRemoveSelected}
        >
          Remove line {selectedIndex}
        </button>
      )}
    </div>
  );
}

export function PathInspector({ draft }: { draft: Draft }) {
  const view = useStudioValue(gameView(draft));
  if (view === "Paylines") return null;
  return <PaylinesStageInspector draft={draft} />;
}

export function Paylines({
  draft,
  testRules,
}: {
  draft: Draft;
  testRules: () => void;
}) {
  const { value: rootValue } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(
    rootValue,
    effectiveModeId(rootValue, storedMode),
  );
  const value = resolved.draft;
  const readOnly = resolved.isChild && resolved.inherited.lines;
  const dimensions = draftDimensions(value);
  const layout = value.winRules?.layout;
  const centerRow = Math.floor((dimensions.rows - 1) / 2);
  const totalPossible = possiblePathCount(dimensions, layout);
  const centers = useStudioValue(reelViewing(draft).centers);
  const independent = value.source === "independent";
  const view = pathView(draft);
  const selectedId = useStudioValue(view.selected);
  const lens = useStudioValue(view.lens);
  const [error, setError] = useState("");
  const selected =
    value.lines.find((line) => line.id === selectedId) ?? value.lines[0];
  const enabled = activeLines(value.lines);
  const coverage = pathCoverage(value.lines, dimensions);
  const max = Math.max(0, ...coverage);
  const availablePath = unusedPath(value.lines, dimensions, layout);
  const canAdd = !readOnly && value.lines.length < maxComposedLines;
  const selectedIndex = selected ? value.lines.indexOf(selected) + 1 : 0;
  const matching =
    selected &&
    enabled.find(
      (line) => line.id !== selected.id && sameRows(line.rows, selected.rows),
    );
  const duplicateIds = new Set(
    value.lines
      .filter((line) =>
        enabled.some(
          (other) => other.id !== line.id && sameRows(other.rows, line.rows),
        ),
      )
      .map((line) => line.id),
  );
  const hasEnabledDuplicates = enabled.some((line) =>
    duplicateIds.has(line.id),
  );

  function change(label: string, lines: readonly DraftLine[]) {
    if (readOnly) return false;
    try {
      replacePaths(draft, resolved.modeId, label, lines);
      setError("");
      return true;
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Could not change the paths.",
      );
      return false;
    }
  }

  function update(line: DraftLine, label: string) {
    change(
      label,
      value.lines.map((item) => (item.id === line.id ? line : item)),
    );
  }

  function add(rows: readonly number[], copy = false) {
    const id = newPathId(value.lines);
    if (
      change(copy ? "Duplicate line" : "Add line", [
        ...value.lines,
        { id, rows, enabled: !copy },
      ])
    )
      view.selected.set(id);
  }

  function removeSelected() {
    if (!selected) return;
    change(
      "Remove line",
      value.lines.filter((line) => line !== selected),
    );
  }

  return (
    <>
      <section
        className="studio-preview-card studio-paths"
        data-tour="paylines-editor"
        aria-label="Payline editor"
      >
        <ModeInheritanceBar
          draft={draft}
          resolved={resolved}
          section="lines"
          onTransition={() => setError("")}
        />
        <header className="studio-path-heading">
          <h2>
            {selected ? (
              <>
                Line {selectedIndex}{" "}
                <span
                  className={
                    selected.enabled === false
                      ? "studio-path-status studio-path-status-off"
                      : "studio-path-status studio-path-status-on"
                  }
                >
                  {selected.enabled === false ? "Off" : "● Enabled"}
                </span>
              </>
            ) : (
              "Paylines"
            )}
          </h2>
          <div
            className="studio-preview-actions studio-path-segment"
            role="group"
            aria-label="Path overlay"
          >
            {lenses.map((name) => (
              <button
                key={name}
                type="button"
                data-tour={
                  name === "All"
                    ? "paylines-overlay-toggle"
                    : name === "Coverage"
                      ? "paylines-coverage-toggle"
                      : undefined
                }
                className={lens === name ? "studio-preview-soft" : undefined}
                aria-pressed={lens === name}
                onClick={() => {
                  view.lens.set(name);
                  emitTourEvent({ type: "paylines:overlay" });
                }}
              >
                {name}
              </button>
            ))}
          </div>
        </header>
        <PathBoard
          label="Payline positions"
          tourTarget="paylines-board"
          dimensions={dimensions}
          overlay={
            lens !== "Coverage" && (
              <PathOverlay
                dimensions={dimensions}
                lines={
                  lens === "All"
                    ? enabled
                        .filter((line) => line !== selected)
                        .map(({ rows }) => pathPositions(rows))
                    : []
                }
                {...(selected && {
                  selected: pathPositions(selected.rows),
                  traceKey: `${selected.id}:${selected.rows.join("")}`,
                })}
              />
            )
          }
          cell={(reel, row, index) => {
            if (layout && !isActive(layout, [reel, row])) {
              return (
                <span
                  key={index}
                  className="studio-inactive-cell"
                  role="img"
                  aria-label={`Inactive reel ${reel + 1}, row ${row + 1}`}
                />
              );
            }
            const strip = independent ? undefined : value.strips[reel];
            const id =
              strip?.[
                wrap((centers[reel] ?? 1) + row - centerRow, strip.length)
              ];
            const symbol = value.symbols.find((symbol) => symbol.id === id);
            const count = coverage[index] ?? 0;
            const onPath = selected?.rows[reel] === row;
            return (
              <button
                key={index}
                type="button"
                disabled={readOnly || !selected}
                aria-pressed={onPath}
                data-muted={!onPath && lens !== "Coverage" ? "true" : undefined}
                aria-label={`Reel ${reel + 1}, row ${row + 1}${lens === "Coverage" ? `, ${count} enabled paths` : ""}`}
                style={lens === "Coverage" ? heatStyle(count, max) : undefined}
                onClick={() => {
                  if (readOnly || !selected || selected.rows[reel] === row)
                    return;
                  update(
                    {
                      ...selected,
                      rows: selected.rows.map((previous, index) =>
                        index === reel ? row : previous,
                      ),
                    },
                    "Move line position",
                  );
                }}
              >
                {lens === "Coverage" ? (
                  <span className="studio-path-heatval">{count}</span>
                ) : symbol ? (
                  <SymbolGlyph symbol={symbol} />
                ) : (
                  <span aria-hidden="true">·</span>
                )}
              </button>
            );
          }}
        />
        <p className="studio-path-tip">
          {lens === "Coverage"
            ? `Counts include enabled lines.${selected ? ` Select a position to move line ${selectedIndex}.` : ""}`
            : "Select a position on each reel to redraw the highlighted path."}
          {independent && " Each position draws an independent cell."}
        </p>
        {matching ? (
          <p className="studio-path-warning">
            Same path as enabled line {value.lines.indexOf(matching) + 1}.
            Change this path before enabling it.
          </p>
        ) : hasEnabledDuplicates ? (
          <p className="studio-path-warning">
            Duplicate lines are marked in amber.
          </p>
        ) : null}
        {error && (
          <p className="studio-path-warning" role="alert">
            {error}
          </p>
        )}
        <div className="studio-path-heading">
          <h3>
            {resolved.modeId === linesMode.id
              ? "Base lines"
              : `${resolved.modeLabel} lines`}
          </h3>
          <small>
            {enabled.length} / {value.lines.length} enabled ·{" "}
            {totalPossible.toLocaleString("en-US")} possible
          </small>
        </div>
        <div className="studio-preview-actions studio-path-tools">
          <select
            aria-label="Load preset"
            disabled={readOnly}
            value=""
            onChange={(event) => {
              const count = Number(event.currentTarget.value);
              if (count === 5 || count === 10 || count === 20)
                change(
                  `Load ${count}-line preset`,
                  pathPreset(count, dimensions, layout),
                );
            }}
          >
            <option value="" disabled>
              Load preset…
            </option>
            {[5, 10, 20].map((count) => (
              <option
                key={count}
                value={count}
                disabled={count > 5 && totalPossible < count}
              >
                {count} lines
              </option>
            ))}
          </select>
          <button
            type="button"
            data-tour="paylines-add-line"
            className="studio-preview-outline"
            disabled={readOnly || !canAdd || !availablePath}
            onClick={() => {
              if (availablePath) add(availablePath);
            }}
          >
            Add line
          </button>
          {selected && (
            <>
              <button
                type="button"
                className="studio-preview-outline"
                disabled={readOnly || !canAdd}
                onClick={() => add(selected.rows, true)}
              >
                Duplicate
              </button>
              <button
                type="button"
                className="studio-preview-outline"
                disabled={readOnly}
                onClick={() => {
                  const rows = mirrorPath(selected.rows, dimensions, layout);
                  if (rows.some((row, index) => row !== selected.rows[index]))
                    update({ ...selected, rows }, "Mirror line");
                }}
              >
                Mirror ↕
              </button>
              <button
                type="button"
                className="studio-preview-outline"
                disabled={readOnly}
                onClick={() => {
                  update(
                    { ...selected, enabled: selected.enabled === false },
                    selected.enabled === false ? "Enable line" : "Disable line",
                  );
                  emitTourEvent({ type: "paylines:overlay" });
                }}
              >
                {selected.enabled === false ? "Enable" : "Disable"}
              </button>
            </>
          )}
        </div>
        <div className="studio-path-list" role="group" aria-label="Base lines">
          {value.lines.map((line, index) => (
            <button
              type="button"
              key={line.id}
              aria-pressed={line === selected}
              data-disabled={line.enabled === false}
              data-duplicate={duplicateIds.has(line.id) || undefined}
              aria-label={`Line ${index + 1} ${line.enabled === false ? "disabled" : "enabled"}`}
              onClick={() => {
                view.selected.set(line.id);
                setError("");
                emitTourEvent({ type: "paylines:overlay" });
              }}
            >
              <span>{String(index + 1).padStart(2, "0")}</span>
              <PathOverlay
                dimensions={dimensions}
                lines={[]}
                selected={pathPositions(line.rows)}
                mini
              />
            </button>
          ))}
        </div>
        <button
          className="studio-preview-primary studio-preview-full studio-path-cta"
          type="button"
          onClick={testRules}
        >
          Test in Win Rules →
        </button>
      </section>
      <StageInspector title="Inspector">
        <PaylinesStageInspector
          draft={draft}
          resolved={resolved}
          selectedIndex={selectedIndex}
          canRemove={Boolean(selected && value.lines.length > 1)}
          onRemoveSelected={removeSelected}
          testRules={testRules}
        />
      </StageInspector>
    </>
  );
}
