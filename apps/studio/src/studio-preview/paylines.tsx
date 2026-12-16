import { useState } from "react";
import { signal, useStudioValue } from "./draft";
import { activeLines, maxDraftLines, possibleLines } from "./lines-draft";
import type { DraftLine, LinesDraft } from "./lines-draft";
import { PathBoard, PathOverlay, pathPositions } from "./path-board";
import {
  generatePaths,
  newPathId,
  pathCoverage,
  pathPreset,
  unusedPath,
} from "./path-set";
import { reelViewing, wrap } from "./reel-viewing";
import type { EditorProps } from "./registry";
import { SymbolGlyph } from "./symbol-glyph";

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

function replacePaths(
  draft: Draft,
  label: string,
  lines: readonly DraftLine[],
) {
  draft.edit(label, (value) => ({ ...value, lines }));
}

function heatStyle(count: number, max: number) {
  return {
    backgroundColor: `rgb(51 192 163 / ${0.06 + (0.5 * count) / Math.max(1, max)})`,
  };
}

export function PathInspector({ draft }: { draft: Draft }) {
  const { value } = useStudioValue(draft.revision);
  const [count, setCount] = useState("20");
  const coverage = pathCoverage(value.lines);
  const max = Math.max(...coverage);
  return (
    <div className="studio-path-inspector">
      <h3>Line coverage</h3>
      <p>Enabled lines through each position.</p>
      <div
        className="studio-path-heat"
        role="group"
        aria-label="Enabled line coverage"
      >
        {coverage.map((number, index) => (
          <span
            key={index}
            style={heatStyle(number, max)}
            aria-label={`Reel ${(index % 5) + 1}, row ${Math.floor(index / 5) + 1}: ${number}`}
          >
            {number}
          </span>
        ))}
      </div>
      <p>
        Min {Math.min(...coverage)} · Max {max}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const requested = Number(count);
          if (
            !Number.isInteger(requested) ||
            requested < 1 ||
            requested > possibleLines
          )
            return;
          replacePaths(
            draft,
            "Generate distinct lines",
            generatePaths(requested),
          );
        }}
      >
        <h3>Generate a set</h3>
        <label>
          Unique lines
          <input
            type="number"
            min={1}
            max={possibleLines}
            step={1}
            required
            value={count}
            onChange={(event) => setCount(event.currentTarget.value)}
          />
        </label>
        <button type="submit">Generate lines</button>
        <p>
          Replaces this set and favors even coverage and shorter steps. Undo
          restores the previous set.
        </p>
      </form>
    </div>
  );
}

export function Paylines({
  draft,
  testRules,
}: {
  draft: Draft;
  testRules: () => void;
}) {
  const { value } = useStudioValue(draft.revision);
  const centers = useStudioValue(reelViewing(draft).centers);
  const independent = value.source === "independent";
  const view = pathView(draft);
  const selectedId = useStudioValue(view.selected);
  const lens = useStudioValue(view.lens);
  const [error, setError] = useState("");
  const selected =
    value.lines.find((line) => line.id === selectedId) ?? value.lines[0];
  const enabled = activeLines(value.lines);
  const coverage = pathCoverage(value.lines);
  const max = Math.max(...coverage);
  const availablePath = unusedPath(value.lines);
  const canAdd = value.lines.length < maxDraftLines;
  const selectedIndex = selected ? value.lines.indexOf(selected) + 1 : 0;
  const matching =
    selected &&
    enabled.find(
      (line) =>
        line.id !== selected.id &&
        line.rows.every((row, reel) => row === selected.rows[reel]),
    );

  function change(label: string, lines: readonly DraftLine[]) {
    try {
      replacePaths(draft, label, lines);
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

  return (
    <section
      className="studio-preview-card studio-paths"
      aria-label="Payline editor"
    >
      <header className="studio-path-heading">
        <div>
          <h2>{selected ? `Line ${selectedIndex}` : "Paylines"}</h2>
          {selected && (
            <small>{selected.enabled === false ? "Disabled" : "Enabled"}</small>
          )}
        </div>
        <div
          className="studio-preview-actions"
          role="group"
          aria-label="Path overlay"
        >
          {lenses.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={lens === name}
              onClick={() => view.lens.set(name)}
            >
              {name}
            </button>
          ))}
        </div>
      </header>
      <PathBoard
        label="Payline positions"
        overlay={
          lens !== "Coverage" && (
            <PathOverlay
              lines={
                lens === "All"
                  ? enabled
                      .filter((line) => line !== selected)
                      .map(({ rows }) => pathPositions(rows))
                  : []
              }
              {...(selected && { selected: pathPositions(selected.rows) })}
            />
          )
        }
        cell={(reel, row, index) => {
          const strip = independent ? undefined : value.strips[reel];
          const id =
            strip?.[wrap((centers[reel] ?? 1) + row - 1, strip.length)];
          const symbol = value.symbols.find((symbol) => symbol.id === id);
          const count = coverage[index] ?? 0;
          return (
            <button
              key={index}
              type="button"
              disabled={!selected}
              aria-pressed={selected?.rows[reel] === row}
              aria-label={`Reel ${reel + 1}, row ${row + 1}${lens === "Coverage" ? `, ${count} enabled paths` : ""}`}
              style={lens === "Coverage" ? heatStyle(count, max) : undefined}
              onClick={() => {
                if (!selected || selected.rows[reel] === row) return;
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
                count
              ) : symbol ? (
                <SymbolGlyph symbol={symbol} />
              ) : (
                <span aria-hidden="true">·</span>
              )}
            </button>
          );
        }}
      />
      <p>
        {lens === "Coverage"
          ? "Counts include enabled lines."
          : "Select one position per reel to redraw the path."}
        {independent && " Each position draws an independent cell."}
      </p>
      {matching && (
        <p className="studio-path-warning">
          Same path as enabled line {value.lines.indexOf(matching) + 1}. Change
          this path before enabling it.
        </p>
      )}
      {error && (
        <p className="studio-path-warning" role="alert">
          {error}
        </p>
      )}
      <div className="studio-path-heading">
        <h3>Base lines</h3>
        <small>
          {enabled.length} / {value.lines.length} enabled · {possibleLines}{" "}
          possible
        </small>
      </div>
      <div className="studio-preview-actions studio-path-tools">
        <select
          aria-label="Load preset"
          value=""
          onChange={(event) => {
            const count = Number(event.currentTarget.value);
            if (count === 5 || count === 10 || count === 20)
              change(`Load ${count}-line preset`, pathPreset(count));
          }}
        >
          <option value="" disabled>
            Load preset…
          </option>
          {[5, 10, 20].map((count) => (
            <option key={count} value={count}>
              {count} lines
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!canAdd || !availablePath}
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
              disabled={!canAdd}
              onClick={() => add(selected.rows, true)}
            >
              Duplicate
            </button>
            <button
              type="button"
              onClick={() => {
                const rows = selected.rows.map((row) => 2 - row);
                if (rows.some((row, index) => row !== selected.rows[index]))
                  update({ ...selected, rows }, "Mirror line");
              }}
            >
              Mirror ↕
            </button>
            <button
              type="button"
              onClick={() =>
                update(
                  { ...selected, enabled: selected.enabled === false },
                  selected.enabled === false ? "Enable line" : "Disable line",
                )
              }
            >
              {selected.enabled === false ? "Enable" : "Disable"}
            </button>
            <button
              type="button"
              onClick={() =>
                change(
                  "Remove line",
                  value.lines.filter((line) => line !== selected),
                )
              }
            >
              Remove line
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
            aria-label={`Line ${index + 1} ${line.enabled === false ? "disabled" : "enabled"}`}
            onClick={() => {
              view.selected.set(line.id);
              setError("");
            }}
          >
            {index + 1}
            <PathOverlay lines={[]} selected={pathPositions(line.rows)} mini />
          </button>
        ))}
      </div>
      <button className="studio-path-primary" type="button" onClick={testRules}>
        Test in Win Rules →
      </button>
    </section>
  );
}
