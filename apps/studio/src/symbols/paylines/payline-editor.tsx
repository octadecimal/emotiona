import { useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  affectedTierIds,
  availableTemplates,
  dimensionIssue,
  isGridRow,
  nextAvailablePath,
  validatePaylines,
} from "./payline-draft";
import type {
  GridDimensions,
  PaylineAction,
  PaylineBounds,
  PaylineDirection,
  PaylineDraft,
  PaylineMode,
} from "./payline-draft";
import "./paylines.css";

export interface PaylineEditorProps {
  readonly draft: PaylineDraft;
  readonly bounds: PaylineBounds;
  readonly canUndo?: boolean;
  readonly onAction: (action: PaylineAction) => void;
  readonly onUndo?: () => void;
  readonly showResize?: boolean;
}

const directions: Record<PaylineDirection, string> = {
  "left-to-right": "Left to right →",
  "right-to-left": "Right to left ←",
  both: "Both ↔",
};
const listFormat = new Intl.ListFormat("en", { type: "conjunction" });
const gridGap = 6;
const minCellWidth = 44;

function sizeMessage(
  issue: NonNullable<ReturnType<typeof dimensionIssue>>,
  bounds: PaylineBounds,
) {
  switch (issue) {
    case "whole-dimensions":
      return "Enter positive whole numbers for Columns and Rows.";
    case "dimension-limit":
      return `Use at most ${bounds.maxColumns} columns and ${bounds.maxRows} rows.`;
    case "cell-limit":
      return `Use a grid with at most ${bounds.maxCells} cells.`;
    case "lines-minimum":
      return "Lines needs at least 3 columns. Resize to repair the grid.";
    case "any-pays-minimum":
      return "Any Pays needs at least 3 cells.";
  }
}

function PathDrawing({
  path,
  dimensions: { columns, rows },
  width,
  height,
  gap,
}: {
  path: readonly (number | null)[];
  dimensions: GridDimensions;
  width: number;
  height: number;
  gap: number;
}) {
  if (width <= 0 || height <= 0) return null;
  const xStep = (width + gap) / columns;
  const yStep = (height + gap) / rows;
  const segments: string[][] = [];
  let run: string[] = [];
  for (let column = 0; column < columns; column++) {
    const row = path[column];
    if (isGridRow(row, rows)) {
      run.push(
        `${(column + 0.5) * xStep - gap / 2},${(row + 0.5) * yStep - gap / 2}`,
      );
    } else if (run.length) {
      segments.push(run);
      run = [];
    }
  }
  if (run.length) segments.push(run);

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={`0 0 ${width} ${height}`}
    >
      {segments.map((segment) => {
        const start = segment[0];
        if (segment.length > 1)
          return <polyline key={start} points={segment.join(" ")} />;
        const [x, y] = start?.split(",") ?? [];
        return <circle key={start} cx={x} cy={y} r="1.8" />;
      })}
    </svg>
  );
}

export function PaylineResizeControls({
  dimensions,
  bounds,
  mode = "lines",
  onResize,
}: {
  dimensions: GridDimensions;
  bounds: PaylineBounds;
  mode?: PaylineMode;
  onResize: (dimensions: GridDimensions) => void;
}) {
  const hintId = useId();
  const errorId = useId();
  const [previous, setPrevious] = useState(dimensions);
  const [columns, setColumns] = useState(String(dimensions.columns));
  const [rows, setRows] = useState(String(dimensions.rows));
  const [error, setError] = useState("");
  if (
    previous.columns !== dimensions.columns ||
    previous.rows !== dimensions.rows
  ) {
    setPrevious(dimensions);
    setColumns(String(dimensions.columns));
    setRows(String(dimensions.rows));
    setError("");
  }

  function resize() {
    const next = { columns: Number(columns), rows: Number(rows) };
    const issue = dimensionIssue(next, bounds, mode);
    setError(issue ? sizeMessage(issue, bounds) : "");
    if (!issue) onResize(next);
  }

  return (
    <div
      className="payline-resize"
      role="group"
      aria-label="Grid dimensions"
      aria-describedby={hintId}
    >
      <div className="payline-tools">
        <label>
          Columns
          <input
            type="number"
            min={mode === "lines" ? 3 : 1}
            max={bounds.maxColumns}
            step={1}
            value={columns}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setColumns(event.currentTarget.value);
              setError("");
            }}
          />
        </label>
        <label>
          Rows
          <input
            type="number"
            min={1}
            max={bounds.maxRows}
            step={1}
            value={rows}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setRows(event.currentTarget.value);
              setError("");
            }}
          />
        </label>
        <button type="button" onClick={resize}>
          Resize
        </button>
      </div>
      <small id={hintId}>Anchored at top left.</small>
      {error && (
        <small id={errorId} className="payline-warning" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}

function PaylineGrid({
  dimensions,
  path,
  onRow,
}: {
  dimensions: GridDimensions;
  path: readonly (number | null)[];
  onRow: (column: number, row: number) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const { columns, rows } = dimensions;
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    function measure() {
      if (element)
        setSize({ width: element.clientWidth, height: element.clientHeight });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [columns, rows]);

  function move(
    event: KeyboardEvent<HTMLButtonElement>,
    column: number,
    row: number,
  ) {
    let next: number;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        next = (row + 1) % rows;
        break;
      case "ArrowUp":
      case "ArrowLeft":
        next = (row + rows - 1) % rows;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = rows - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const radio =
      event.currentTarget.parentElement?.querySelectorAll("button")[next];
    radio?.focus();
    onRow(column, next);
  }

  return (
    <div
      className="payline-grid-scroll"
      role="region"
      aria-label="Choose one row per column"
    >
      <div
        className="payline-grid"
        ref={grid}
        style={{
          minWidth: columns * minCellWidth + (columns - 1) * gridGap,
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          gap: gridGap,
        }}
      >
        {Array.from({ length: columns }, (_, column) => {
          const selectedRow = path[column];
          const firstTab = isGridRow(selectedRow, rows) ? selectedRow : 0;
          return (
            <div
              key={column}
              className="payline-column"
              role="radiogroup"
              aria-label={`Column ${column + 1}`}
              style={{ gap: gridGap }}
            >
              {Array.from({ length: rows }, (_, row) => (
                <button
                  key={row}
                  type="button"
                  role="radio"
                  aria-label={`Row ${row + 1}`}
                  aria-checked={row === selectedRow}
                  tabIndex={row === firstTab ? 0 : -1}
                  onClick={() => onRow(column, row)}
                  onKeyDown={(event) => move(event, column, row)}
                >
                  <span className="payline-marker" aria-hidden="true" />
                </button>
              ))}
            </div>
          );
        })}
        <PathDrawing
          path={path}
          dimensions={dimensions}
          width={width}
          height={height}
          gap={gridGap}
        />
      </div>
    </div>
  );
}

function rowLabels(
  path: readonly (number | null)[],
  { columns, rows }: GridDimensions,
) {
  return Array.from({ length: columns }, (_, column) => {
    const row = path[column];
    if (row == null) return "missing";
    const label = String(row + 1);
    return isGridRow(row, rows) ? label : `${label} out of grid`;
  });
}

function validationMessages(
  draft: PaylineDraft,
  bounds: PaylineBounds,
  selectedLine: number,
) {
  const { issues } = validatePaylines(draft, bounds);
  const messages: string[] = [];
  const missing = [];
  const otherRepairs = new Set<string>();
  for (const issue of issues) {
    switch (issue.code) {
      case "duplicate":
        messages.push(
          `Lines ${listFormat.format(issue.lineNumbers.map(String))} share a path. Choose another row or remove a duplicate.`,
        );
        break;
      case "missing":
        if (issue.lineNumber === selectedLine)
          missing.push(String(issue.column + 1));
        else otherRepairs.add(String(issue.lineNumber));
        break;
      case "row":
        if (issue.lineNumber === selectedLine) {
          messages.push(
            `Column ${issue.column + 1} has row ${issue.row + 1} outside the grid. Choose a row in the grid.`,
          );
        } else otherRepairs.add(String(issue.lineNumber));
        break;
      case "extra":
        messages.push(
          `Line ${issue.lineNumber} has extra columns. Edit a cell or replace the template to repair it.`,
        );
        break;
      case "no-lines":
        messages.push("Add a line or apply a template.");
        break;
      case "line-limit":
        messages.push(
          `Remove lines to meet the ${bounds.maxLines}-line limit.`,
        );
        break;
      default:
        messages.push(sizeMessage(issue.code, bounds));
    }
  }
  if (missing.length)
    messages.push(
      missing.length === 1
        ? `Column ${missing[0]} needs a row.`
        : `Columns ${listFormat.format(missing)} need rows.`,
    );
  if (otherRepairs.size)
    messages.push(
      `Repair missing or out-of-grid rows on ${otherRepairs.size === 1 ? "line" : "lines"} ${listFormat.format([...otherRepairs])}.`,
    );
  return messages;
}

export function PaylineEditor({
  draft,
  bounds,
  canUndo,
  onAction,
  onUndo,
  showResize = true,
}: PaylineEditorProps) {
  const headingId = useId();
  const previewId = useId();
  const warningId = useId();
  const templates = availableTemplates(draft.dimensions, bounds);
  const [preview, setPreview] = useState("");
  const template = templates.find(({ id }) => id === preview);
  const templateControl = useRef<HTMLSelectElement>(null);
  const templateDialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const thumbnail = useRef<HTMLButtonElement>(null);
  const returnToLine = useRef(false);
  const selectedIndex = draft.paths.findIndex(
    ({ id }) => id === draft.selectedId,
  );
  const selected = draft.paths[selectedIndex];
  const selectedLine = selectedIndex + 1;
  const addAvailable = nextAvailablePath(draft, bounds) !== null;
  const tierIds = affectedTierIds(draft);
  const messages = validationMessages(draft, bounds, selectedLine);

  useLayoutEffect(() => {
    if (!template) {
      if (templateDialog.current?.open) templateDialog.current.close();
    } else if (!templateDialog.current?.open) {
      templateDialog.current?.showModal();
      cancelButton.current?.focus();
    }
  }, [template]);

  useLayoutEffect(() => {
    const button = thumbnail.current;
    const container = strip.current;
    if (returnToLine.current) {
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: "nearest", inline: "nearest" });
      returnToLine.current = false;
    }
    if (!button || !container) return;
    const item = button.getBoundingClientRect();
    const list = container.getBoundingClientRect();
    if (
      item.top < list.top ||
      item.bottom > list.top + container.clientHeight
    ) {
      container.scrollTop += item.top - list.top - 4;
    }
    if (
      item.left < list.left ||
      item.right > list.left + container.clientWidth
    ) {
      container.scrollLeft += item.left - list.left - 4;
    }
  }, [draft]);

  function closeTemplate() {
    templateDialog.current?.close();
    setPreview("");
    templateControl.current?.focus();
  }

  return (
    <section className="payline-editor" aria-labelledby={headingId}>
      <header className="payline-header">
        <div>
          {showResize && <small>CONFIGURE SYMBOLS</small>}
          <h2 id={headingId}>Paylines</h2>
        </div>
        {showResize && (
          <PaylineResizeControls
            dimensions={draft.dimensions}
            bounds={bounds}
            onResize={(dimensions) =>
              onAction({ type: "resize", dimensions, mode: "lines" })
            }
          />
        )}
        <div className="payline-tools">
          <label>
            Template
            <select
              ref={templateControl}
              value={preview}
              disabled={!templates.length}
              onChange={(event) => setPreview(event.currentTarget.value)}
            >
              <option value="">
                {templates.length
                  ? "Choose a template"
                  : "No compatible templates"}
              </option>
              {templates.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Direction
            <select
              value={draft.direction}
              onChange={(event) => {
                const direction = event.currentTarget.value;
                if (
                  direction === "left-to-right" ||
                  direction === "right-to-left" ||
                  direction === "both"
                )
                  onAction({ type: "direction", direction });
              }}
            >
              {Object.entries(directions).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      <div className="payline-main">
        <div>
          <div className="payline-bar">
            <h3>
              {draft.paths.length} {draft.paths.length === 1 ? "line" : "lines"}
            </h3>
            <button
              type="button"
              disabled={!addAvailable}
              onClick={() => {
                returnToLine.current = true;
                onAction({ type: "add" });
              }}
            >
              + Line
            </button>
          </div>
          <div
            className="payline-strip"
            ref={strip}
            role="group"
            aria-label="Select a line"
          >
            {draft.paths.map((path, index) => (
              <button
                key={path.id}
                ref={path === selected ? thumbnail : undefined}
                type="button"
                aria-pressed={path === selected}
                aria-label={`Line ${index + 1}, rows ${rowLabels(path.rows, draft.dimensions).join(", ")}`}
                onClick={() => onAction({ type: "select", id: path.id })}
              >
                <PathDrawing
                  path={path.rows}
                  dimensions={draft.dimensions}
                  width={48}
                  height={24}
                  gap={0}
                />
                {index + 1}
              </button>
            ))}
          </div>
        </div>
        <div>
          {selected && (
            <>
              <div className="payline-bar">
                <h3 className="payline-selected">Line {selectedLine}</h3>
                <small>
                  Rows {rowLabels(selected.rows, draft.dimensions).join(" · ")}
                </small>
              </div>
              <PaylineGrid
                dimensions={draft.dimensions}
                path={selected.rows}
                onRow={(column, row) =>
                  onAction({ type: "set-row", column, row })
                }
              />
            </>
          )}
          <div role="status" aria-atomic="true" className="payline-status">
            <div>
              {directions[draft.direction]}
              {messages.length ? "" : " · All paths unique"}
            </div>
            {messages.length > 0 && (
              <ul className="payline-warning">
                {messages.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            )}
            {tierIds.length > 0 && (
              <p className="payline-warning">
                Affected tiers {listFormat.format([...tierIds])}. Review their
                match counts in the award editor.
              </p>
            )}
            {!addAvailable && draft.paths.length >= bounds.maxLines && (
              <p>Line limit reached. Remove a line to add another.</p>
            )}
            {!addAvailable &&
              draft.paths.length < bounds.maxLines &&
              !dimensionIssue(draft.dimensions, bounds, "lines") && (
                <p>Every possible path is already present.</p>
              )}
          </div>
          <p className="payline-caption">
            Choose a cell in each column. Shared positions are allowed.
          </p>
        </div>
      </div>
      <footer className="payline-footer">
        <div className="payline-tools">
          {onUndo && (
            <button
              type="button"
              disabled={!canUndo}
              onClick={() => {
                returnToLine.current = true;
                onUndo();
              }}
            >
              Undo
            </button>
          )}
          <button
            type="button"
            className="payline-remove"
            disabled={draft.paths.length <= 1 || !selected}
            onClick={() => {
              returnToLine.current = true;
              onAction({ type: "remove" });
            }}
          >
            Remove line
          </button>
        </div>
        <small className="payline-origin">
          <span>Origin</span> <span>{draft.origin?.label ?? "Custom"}</span>
          {draft.edited && <strong>Edited</strong>}
        </small>
      </footer>
      <dialog
        ref={templateDialog}
        className="payline-dialog"
        aria-labelledby={previewId}
        aria-describedby={warningId}
        onCancel={(event) => {
          event.preventDefault();
          closeTemplate();
        }}
      >
        {template && (
          <>
            <h3 id={previewId}>{template.label}</h3>
            <p id={warningId}>
              This will replace all {draft.paths.length}{" "}
              {draft.paths.length === 1 ? "line" : "lines"} with{" "}
              {template.paths.length}{" "}
              {template.paths.length === 1 ? "template line" : "template lines"}
              . You can undo this change.
            </p>
            <ul
              className="payline-minis"
              role="list"
              aria-label="Template paths"
            >
              {template.paths.map((path, index) => (
                <li key={path.join(",")}>
                  <PathDrawing
                    path={path}
                    dimensions={draft.dimensions}
                    width={48}
                    height={24}
                    gap={0}
                  />
                  <span aria-hidden="true">{index + 1}</span>
                  <span className="payline-visually-hidden">
                    Line {index + 1}, rows{" "}
                    {rowLabels(path, draft.dimensions).join(", ")}
                  </span>
                </li>
              ))}
            </ul>
            <div className="payline-tools payline-dialog-actions">
              <button type="button" ref={cancelButton} onClick={closeTemplate}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onAction({
                    type: "replace-template",
                    templateId: template.id,
                  });
                  closeTemplate();
                }}
              >
                Replace lines
              </button>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
