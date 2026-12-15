import { useId, useLayoutEffect, useRef, useState } from "react";
import type { DragEvent, KeyboardEvent, ReactNode, RefObject } from "react";
import { wrapStop } from "./reel-edits";
import type { ReelEdit, ReelStrips } from "./reel-edits";
import "./reel-editor.css";

export interface ReelSymbol {
  id: string;
  label: string;
  tone?: "mint" | "rose";
  art?: string;
}

interface ReelEditorProps {
  /** Proposed strips can temporarily be shorter than the visible window. */
  strips: ReelStrips;
  rows: number;
  symbols: readonly ReelSymbol[];
  onEdit: (edit: ReelEdit) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  heading?: string;
  showToolbar?: boolean;
  highlightedRows?: readonly (number | null)[];
  previewDetails?: (tops: readonly number[]) => ReactNode;
  /** Exposes editor actions without moving focus out of alternative controls. */
  additionalControls?: (controls: {
    selection: StopPosition;
    selectStop: (position: StopPosition) => void;
    moveUp: () => void;
  }) => ReactNode;
}

interface StopPosition {
  reel: number;
  index: number;
}

const percent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 2,
});

export function ReelEditor({
  strips,
  rows,
  symbols,
  onEdit,
  onUndo,
  onRedo,
  heading = "Reel strips",
  showToolbar = true,
  highlightedRows,
  previewDetails,
  additionalControls,
}: ReelEditorProps) {
  const id = useId();
  const [selection, setSelection] = useState<StopPosition>({
    reel: 0,
    index: 0,
  });
  const [tops, setTops] = useState<Readonly<Record<number, number>>>({});
  const [paletteId, setPaletteId] = useState<string>();
  const [notice, setNotice] = useState({ sequence: 0, text: "" });
  const activeStop = useRef<HTMLButtonElement>(null);
  const previewPanel = useRef<HTMLElement>(null);
  const focusStop = useRef(false);
  const dragSource = useRef<StopPosition>(null);
  const reel = Math.min(selection.reel, strips.length - 1);
  const selectedStrip = strips[reel];
  const index = Math.min(selection.index, (selectedStrip?.length ?? 0) - 1);
  const current = selectedStrip?.[index];
  const symbolById = new Map(symbols.map((symbol) => [symbol.id, symbol]));
  const palette = paletteId && symbolById.has(paletteId) ? paletteId : current;
  const label = (symbol: string) => symbolById.get(symbol)?.label ?? symbol;
  const windows = strips.map((strip, reelIndex) => {
    const top = wrapStop(tops[reelIndex] ?? 0, strip.length);
    return Array.from({ length: rows }, (_, row) =>
      wrapStop(top + row, strip.length),
    );
  });

  useLayoutEffect(() => {
    if (!focusStop.current) return;
    focusStop.current = false;
    const button = activeStop.current;
    const list = button?.closest("ol");
    if (!button || !list) return;
    button.focus({ preventScroll: true });
    const bounds = button.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    if (bounds.top < viewport.top + 4) {
      list.scrollTop += bounds.top - viewport.top - 4;
    } else if (bounds.bottom > viewport.bottom - 4) {
      list.scrollTop += bounds.bottom - viewport.bottom + 4;
    }
    const preview = previewPanel.current;
    const visible = button.getBoundingClientRect();
    const previewBottom =
      preview && getComputedStyle(preview).position === "sticky"
        ? preview.getBoundingClientRect().bottom
        : 0;
    if (visible.height > 0 && visible.top < previewBottom + 6) {
      window.scrollBy({
        top: visible.top - previewBottom - 6,
        behavior: "instant",
      });
    } else if (visible.bottom > window.innerHeight - 6) {
      window.scrollBy({
        top: visible.bottom - window.innerHeight + 6,
        behavior: "instant",
      });
    }
  }, [selection, strips]);

  function activate(position: StopPosition, focus = true) {
    focusStop.current = focus;
    setSelection(position);
    setPaletteId(undefined);
  }

  function announce(text: string) {
    setNotice(({ sequence }) => ({ sequence: sequence + 1, text }));
  }

  function edit(change: ReelEdit, focus = true) {
    const strip = strips[change.reel];
    const previous = strip?.[change.index];
    if (!strip || previous === undefined) return;

    let target = change.index;
    let message: string;
    switch (change.type) {
      case "move":
        target = change.to;
        message = `Moved ${label(previous)} from stop ${change.index} to stop ${target}`;
        break;
      case "insert":
        target += 1;
        message = `Inserted ${label(change.symbol)} at stop ${target}`;
        break;
      case "replace":
        message = `Replaced ${label(previous)} with ${label(change.symbol)} at stop ${target}`;
        break;
      case "delete":
        target = Math.min(target, strip.length - 2);
        message = `Deleted ${label(previous)} at stop ${change.index}`;
        if ((tops[change.reel] ?? 0) >= strip.length - 1) {
          setTops({ ...tops, [change.reel]: 0 });
        }
        break;
    }
    onEdit(change);
    activate({ reel: change.reel, index: target }, focus);
    announce(`${message} on reel ${change.reel + 1}.`);
  }

  function moveUp(focus = true) {
    if (index > 0) edit({ type: "move", reel, index, to: index - 1 }, focus);
  }

  function navigate(
    event: KeyboardEvent<HTMLButtonElement>,
    reelIndex: number,
    stop: number,
    length: number,
  ) {
    const destinations: Readonly<Record<string, number>> = {
      ArrowUp: Math.max(0, stop - 1),
      ArrowDown: Math.min(length - 1, stop + 1),
      Home: 0,
      End: length - 1,
    };
    const next = destinations[event.key];
    if (next === undefined) return;
    event.preventDefault();
    activate({ reel: reelIndex, index: next });
  }

  function drop(
    event: DragEvent<HTMLButtonElement>,
    reelIndex: number,
    stop: number,
  ) {
    const source = dragSource.current;
    dragSource.current = null;
    if (source?.reel !== reelIndex || source.index === stop) return;
    event.preventDefault();
    edit({ type: "move", reel: reelIndex, index: source.index, to: stop });
  }

  function restore(action: () => void, message: string) {
    action();
    activate({ reel, index });
    announce(message);
  }

  return (
    <section
      className="reel-editor"
      data-rows={rows}
      aria-label={showToolbar ? undefined : heading}
      aria-labelledby={showToolbar ? `${id}-title` : undefined}
    >
      {showToolbar && (
        <header className="reel-toolbar">
          <h1 id={`${id}-title`}>{heading}</h1>
          <div className="reel-actions">
            <button
              type="button"
              disabled={!onUndo}
              onClick={() => {
                if (onUndo) restore(onUndo, "Undid the reel edit.");
              }}
            >
              Undo
            </button>
            <button
              type="button"
              disabled={!onRedo}
              onClick={() => {
                if (onRedo) restore(onRedo, "Redid the reel edit.");
              }}
            >
              Redo
            </button>
          </div>
        </header>
      )}

      <ReelPreview
        strips={strips}
        rows={rows}
        windows={windows}
        selection={{ reel, index }}
        symbols={symbolById}
        onSelect={activate}
        panel={previewPanel}
        highlightedRows={highlightedRows}
        details={previewDetails?.(windows.map(([top]) => top ?? 0))}
      />
      <label className="reel-selector">
        Edit reel
        <select
          value={reel + 1}
          onChange={(event) => {
            setSelection({
              reel: Number(event.currentTarget.value) - 1,
              index: 0,
            });
            setPaletteId(undefined);
          }}
        >
          {strips.map((_, reelIndex) => (
            <option key={reelIndex} value={reelIndex + 1}>
              Reel {reelIndex + 1}
            </option>
          ))}
        </select>
      </label>

      <div className="reel-tracks">
        {strips.map((strip, reelIndex) => {
          const window = windows[reelIndex] ?? [];
          const top = window[0] ?? 0;
          const last = window.at(-1) ?? top;
          const title = `${id}-reel-${reelIndex}`;
          const windowId = `${title}-window`;
          return (
            <section
              className="reel-card reel-strip"
              aria-labelledby={title}
              data-active={reel === reelIndex}
              data-short={strip.length < rows}
              key={reelIndex}
            >
              <h2 id={title}>Reel {reelIndex + 1}</h2>
              <div className="reel-window">
                <span id={windowId}>
                  Window {top} → {last}
                </span>
                <div className="reel-actions">
                  <button
                    type="button"
                    aria-label="Previous window stop"
                    onClick={() =>
                      setTops({
                        ...tops,
                        [reelIndex]: wrapStop(top - 1, strip.length),
                      })
                    }
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label="Next window stop"
                    onClick={() =>
                      setTops({
                        ...tops,
                        [reelIndex]: wrapStop(top + 1, strip.length),
                      })
                    }
                  >
                    +
                  </button>
                </div>
              </div>
              <ol
                className="reel-stop-list"
                role="list"
                aria-label="Ordered stops"
              >
                {strip.map((symbol, stop) => {
                  const active = reel === reelIndex && index === stop;
                  const inWindow = window.includes(stop);
                  return (
                    <li key={stop}>
                      <button
                        type="button"
                        className="reel-stop"
                        data-window={inWindow}
                        aria-label={`Stop ${stop}, ${label(symbol)}`}
                        aria-pressed={active}
                        aria-describedby={inWindow ? windowId : undefined}
                        ref={active ? activeStop : undefined}
                        tabIndex={
                          active || (reel !== reelIndex && stop === 0) ? 0 : -1
                        }
                        onClick={() =>
                          activate({ reel: reelIndex, index: stop })
                        }
                        onKeyDown={(event) =>
                          navigate(event, reelIndex, stop, strip.length)
                        }
                        draggable
                        onDragStart={(event) => {
                          dragSource.current = { reel: reelIndex, index: stop };
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData(
                            "text/plain",
                            label(symbol),
                          );
                        }}
                        onDragOver={(event) => {
                          if (dragSource.current?.reel === reelIndex) {
                            event.preventDefault();
                            event.dataTransfer.dropEffect = "move";
                          }
                        }}
                        onDragEnd={() => {
                          dragSource.current = null;
                        }}
                        onDrop={(event) => drop(event, reelIndex, stop)}
                      >
                        <span className="reel-index">{stop}</span>
                        <span
                          className="reel-tile"
                          data-tone={symbolById.get(symbol)?.tone}
                        >
                          {symbolById.get(symbol)?.art && (
                            <span aria-hidden="true">
                              {symbolById.get(symbol)?.art}{" "}
                            </span>
                          )}
                          {label(symbol)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
              <p className="reel-seam">Wrap {strip.length - 1} → 0</p>
              <ul className="reel-counts">
                {symbols.map((symbol) => {
                  const count = strip.filter(
                    (stop) => stop === symbol.id,
                  ).length;
                  return (
                    <li key={symbol.id}>
                      {symbol.label} {count} ·{" "}
                      {percent.format(count / strip.length)}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      {current !== undefined && selectedStrip && (
        <section
          className="reel-card reel-inspector"
          aria-labelledby={`${id}-active`}
        >
          <div className="reel-inspector-heading">
            <h2 id={`${id}-active`}>Selected stop</h2>
            <p>
              Reel {reel + 1} · Stop {index}{" "}
              <span
                className="reel-tile"
                data-tone={symbolById.get(current)?.tone}
              >
                {label(current)}
              </span>
            </p>
          </div>
          <div className="reel-actions reel-moves">
            <button
              type="button"
              disabled={index === 0}
              onClick={() => moveUp()}
            >
              Move up
            </button>
            <button
              type="button"
              disabled={index === selectedStrip.length - 1}
              onClick={() => edit({ type: "move", reel, index, to: index + 1 })}
            >
              Move down
            </button>
          </div>
          <div
            className="reel-palette reel-actions"
            role="group"
            aria-label="Symbol palette"
          >
            <span>Symbol palette</span>
            {symbols.map((symbol) => (
              <button
                type="button"
                key={symbol.id}
                className="reel-tile"
                data-tone={symbol.tone}
                aria-pressed={symbol.id === palette}
                onClick={() => setPaletteId(symbol.id)}
              >
                {symbol.art && <span aria-hidden="true">{symbol.art} </span>}
                {symbol.label}
              </button>
            ))}
          </div>
          <div className="reel-actions">
            <button
              type="button"
              disabled={palette === undefined || selectedStrip.length >= 256}
              onClick={() => {
                if (palette !== undefined)
                  edit({ type: "insert", reel, index, symbol: palette });
              }}
            >
              Insert after
            </button>
            <button
              type="button"
              disabled={palette === undefined || palette === current}
              onClick={() => {
                if (palette !== undefined)
                  edit({ type: "replace", reel, index, symbol: palette });
              }}
            >
              Replace
            </button>
            <button
              type="button"
              disabled={selectedStrip.length <= rows}
              onClick={() => edit({ type: "delete", reel, index })}
            >
              Delete
            </button>
          </div>
        </section>
      )}
      <p className="reel-sr-only" role="status">
        <span key={notice.sequence}>{notice.text}</span>
      </p>
      {additionalControls?.({
        selection: { reel, index },
        selectStop: (position) => {
          if (strips[position.reel]?.[position.index] !== undefined)
            activate(position, false);
        },
        moveUp: () => moveUp(false),
      })}
    </section>
  );
}

function ReelPreview({
  strips,
  rows,
  windows,
  selection,
  symbols,
  onSelect,
  panel,
  highlightedRows,
  details,
}: {
  strips: ReelStrips;
  rows: number;
  windows: readonly (readonly number[])[];
  selection: StopPosition;
  symbols: ReadonlyMap<string, ReelSymbol>;
  onSelect: (position: StopPosition) => void;
  panel: RefObject<HTMLElement | null>;
  highlightedRows: readonly (number | null)[] | undefined;
  details: ReactNode;
}) {
  return (
    <section className="reel-card reel-preview" ref={panel}>
      <table>
        <caption>Visible grid</caption>
        <thead>
          <tr>
            <th aria-hidden="true" />
            {windows.map((_, reelIndex) => (
              <th scope="col" key={reelIndex}>
                Reel {reelIndex + 1}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, row) => (
            <tr key={row}>
              <th scope="row">{row + 1}</th>
              {windows.map((window, reelIndex) => {
                const stop = window[row];
                const symbol =
                  stop === undefined ? undefined : strips[reelIndex]?.[stop];
                const display =
                  symbol === undefined ? undefined : symbols.get(symbol);
                const label = display?.label ?? symbol;
                return (
                  <td key={reelIndex}>
                    {stop !== undefined && label !== undefined && (
                      <button
                        type="button"
                        className="reel-cell"
                        data-tone={display?.tone}
                        data-highlight={highlightedRows?.[reelIndex] === row}
                        title={label}
                        aria-label={`Row ${row + 1}, reel ${reelIndex + 1}, stop ${stop}, ${label}`}
                        aria-pressed={
                          selection.reel === reelIndex &&
                          selection.index === stop
                        }
                        onClick={() =>
                          onSelect({ reel: reelIndex, index: stop })
                        }
                      >
                        {label}
                      </button>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {details}
    </section>
  );
}
