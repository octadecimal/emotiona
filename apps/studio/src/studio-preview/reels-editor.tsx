import { useRef, useState } from "react";
import { useStudioValue } from "./draft";
import { editStops, stopId } from "./reel-edits";
import { ReelFrequencyControls } from "./reel-frequency-controls";
import { ReelLengthControls } from "./reel-length-controls";
import { cellWeightRows, decodeReelSource } from "./reel-source";
import { reelViewing, selectedStop, stopSelection, wrap } from "./reel-viewing";
import type { LinesDraft, ReelStop } from "./lines-draft";
import type { EditorProps } from "./registry";
import { SymbolGlyph } from "./symbol-glyph";
import "./reels.css";

const rows = [-3, -2, -1, 0, 1, 2, 3];
const windowRows = ["top", "middle", "bottom"];
const dragStep = 24;

export function ReelsEditor({ draft, inspect }: EditorProps<LinesDraft>) {
  const { value, id } = useStudioValue(draft.revision);
  const selection = useStudioValue(draft.selection);
  const pending = useStudioValue(draft.pending);
  const view = reelViewing(draft);
  const reel = useStudioValue(view.activeReel);
  const linked = useStudioValue(view.linked);
  const centers = useStudioValue(view.centers);
  const armedTool = useStudioValue(view.tool);
  const tool = armedTool?.revision === id ? armedTool : null;
  const [problem, setProblem] = useState<{
    tool: typeof tool;
    message: string;
  }>();
  const drag = useRef<{ pointer: number; y: number; steps: number } | null>(
    null,
  );
  const lengths = value.strips.map((strip) => strip.length);
  const length = lengths[reel] ?? 1;
  const center = wrap(centers[reel] ?? 1, length);
  const equalLengths = lengths.every((count) => count === length);
  const symbols = new Map(value.symbols.map((symbol) => [symbol.id, symbol]));
  const locked = new Set(value.lockedStops?.map(stopId));
  const selected = selection?.kind === "reel-stop" ? selection.id : undefined;
  const position = selectedStop(value, selection);
  const matchingSymbol = position
    ? value.strips[position.reel]?.[position.stop]
    : selection?.kind === "symbol"
      ? selection.id
      : undefined;
  const source = value.source ?? "cyclic";
  const [sourceSetupRevision, setSourceSetupRevision] = useState<number>();
  const settingUpIndependent = sourceSetupRevision === id;

  function choose(position: ReelStop, row: number) {
    if (draft.pending.get()) return;
    if (tool) {
      try {
        const labels = {
          swap: "Swap reel stops",
          move: "Move reel stop",
          copy: "Copy reel stop",
        };
        draft.edit(labels[tool.action], (current) =>
          editStops(current, tool.action, tool.from, position),
        );
        view.tool.set(null);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        setProblem({ tool, message: error.message });
        return;
      }
    }
    setProblem(undefined);
    view.activeReel.set(position.reel);
    view.shift(position.reel, row);
    inspect(stopSelection(position));
  }

  return (
    <section className="studio-preview-card studio-reels" aria-label="Reels">
      <label className="studio-reel-field studio-reel-source">
        Draw source
        <select
          value={source}
          disabled={pending || settingUpIndependent}
          onChange={(event) => {
            const source = decodeReelSource(event.target.value);
            if (
              source === "independent" &&
              !cellWeightRows(value).some(([, weight]) => weight > 0)
            ) {
              setSourceSetupRevision(id);
              return;
            }
            draft.edit("Change draw source", (current) => ({
              ...current,
              source,
            }));
            if (
              source === "independent" &&
              draft.selection.get()?.kind === "reel-stop"
            )
              draft.select(null);
          }}
        >
          <option value="cyclic">Cyclic reel strips</option>
          <option value="independent">Independent cells</option>
        </select>
      </label>
      {settingUpIndependent && (
        <div className="studio-reel-lengths">
          <ReelFrequencyControls
            key={id}
            draft={draft}
            value={value}
            pending={pending}
            reel={reel}
            onCloseSourceSetup={() => setSourceSetupRevision(undefined)}
          />
        </div>
      )}
      {source === "independent" ? (
        <div className="studio-reel-lengths">
          <ReelFrequencyControls
            key={id}
            draft={draft}
            value={value}
            pending={pending}
            reel={reel}
          />
        </div>
      ) : (
        <>
          <div className="studio-reels-title">
            <h2>Reel strips</h2>
            <small>
              {lengths.length} reels
              {equalLengths ? ` · ${length} stops each` : ""}
            </small>
          </div>

          <div className="studio-reel-bank" role="group" aria-label="Reel bank">
            {value.strips.map((strip, column) => (
              <div className="studio-reel-column" key={column}>
                <button
                  type="button"
                  aria-label={`Reel ${column + 1}, ${strip.length} stops`}
                  aria-pressed={column === reel}
                  onClick={() => view.activeReel.set(column)}
                >
                  R{column + 1}
                  <small>{strip.length} stops</small>
                </button>
                {rows.map((row) => {
                  const stop = wrap((centers[column] ?? 1) + row, strip.length);
                  const key = stopId({ reel: column, stop });
                  const symbolId = strip[stop];
                  const symbol =
                    symbolId === undefined ? undefined : symbols.get(symbolId);
                  if (!symbol) return null;
                  const visible = windowRows[row + 1];
                  const isLocked = locked.has(key);
                  return (
                    <button
                      className="studio-reel-stop"
                      key={row}
                      type="button"
                      aria-label={`Reel ${column + 1}, stop ${stop + 1}, ${symbol.name}${visible ? `, visible ${visible}` : strip.length < rows.length ? `, offset ${row}` : ""}${stop === 0 ? ", wrap" : ""}${isLocked ? ", locked" : ""}`}
                      aria-pressed={selected === key}
                      data-visible={Boolean(visible)}
                      data-wrap={stop === 0}
                      data-match={matchingSymbol === symbol.id}
                      disabled={pending}
                      onClick={() => choose({ reel: column, stop }, row)}
                    >
                      <SymbolGlyph symbol={symbol} />
                      <span
                        className="studio-reel-stop-number"
                        aria-hidden="true"
                      >
                        {stop === 0 && "↻ "}
                        {stop + 1}
                        {isLocked && " ◆"}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="studio-reel-controls">
            <button
              type="button"
              aria-label="Previous center stop"
              onClick={() => view.shift(reel, -1)}
            >
              ↑
            </button>
            <label>
              Center stop{" "}
              <span>
                {center + 1} / {length}
              </span>
              <input
                aria-label="Center stop"
                type="range"
                min={1}
                max={length}
                value={center + 1}
                disabled={length === 1}
                onChange={(event) =>
                  view.shift(
                    reel,
                    event.currentTarget.valueAsNumber - center - 1,
                  )
                }
              />
            </label>
            <button
              type="button"
              aria-label="Next center stop"
              onClick={() => view.shift(reel, 1)}
            >
              ↓
            </button>
          </div>
          <div className="studio-preview-actions">
            <button
              type="button"
              aria-pressed={linked}
              onClick={() => view.linked.set(!linked)}
            >
              Link reels
            </button>
            <button
              type="button"
              className="studio-reel-drag"
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown")
                  return;
                event.preventDefault();
                view.shift(reel, event.key === "ArrowUp" ? -1 : 1);
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = {
                  pointer: event.pointerId,
                  y: event.clientY,
                  steps: 0,
                };
              }}
              onPointerMove={(event) => {
                const current = drag.current;
                if (current?.pointer !== event.pointerId) return;
                const steps = Math.trunc(
                  (current.y - event.clientY) / dragStep,
                );
                view.shift(reel, steps - current.steps);
                current.steps = steps;
              }}
              onLostPointerCapture={() => {
                drag.current = null;
              }}
            >
              Drag to scroll
            </button>
          </div>
          <ReelLengthControls
            draft={draft}
            value={value}
            reel={reel}
            pending={pending}
            revision={id}
          />
          <details className="studio-reel-lengths">
            <summary>Weights and arrangement</summary>
            <ReelFrequencyControls
              key={`${id}:${reel}`}
              draft={draft}
              value={value}
              pending={pending}
              reel={reel}
            />
          </details>
          {tool ? (
            <div className="studio-preview-actions">
              <p role="status">
                {tool.action === "copy"
                  ? "Choose a destination stop on any reel."
                  : `Choose a second stop on reel ${tool.from.reel + 1} to ${tool.action}.`}
                {tool.action === "move" &&
                  " Move follows strip order. Moving between stop 1 and the last stop shifts the whole strip."}
              </p>
              <button type="button" onClick={() => view.tool.set(null)}>
                Cancel {tool.action}
              </button>
            </div>
          ) : (
            <p className="studio-symbol-note">
              Bright rows show the visible window. Select a stop to center it.
            </p>
          )}
          {tool && problem?.tool === tool && (
            <p role="alert">{problem.message}</p>
          )}
        </>
      )}
    </section>
  );
}
