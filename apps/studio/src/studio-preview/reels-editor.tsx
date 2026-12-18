import { useRef, useState } from "react";
import { useStudioValue } from "./draft";
import { StageInspector } from "./inspector-slot";
import { editStops, stopId } from "./reel-edits";
import { ReelFrequencyControls } from "./reel-frequency-controls";
import { ReelsStageInspector } from "./reel-inspector";
import { cellWeightRows, decodeReelSource } from "./reel-source";
import type { ReelSource } from "./reel-source";
import { reelViewing, selectedStop, stopSelection, wrap } from "./reel-viewing";
import type { LinesDraft, ReelStop } from "./lines-draft";
import type { EditorProps } from "./registry";
import { emitTourEvent } from "../tour-v1/signals";
import { SymbolGlyph } from "./symbol-glyph";
import "./reels.css";

const rows = [-3, -2, -1, 0, 1, 2, 3];
const windowRows = ["top", "middle", "bottom"];
const dragStep = 24;

export function ReelsEditor(props: EditorProps<LinesDraft>) {
  const { draft, inspect } = props;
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
  const symbols = new Map(value.symbols.map((symbol) => [symbol.id, symbol]));
  const locked = new Set(value.lockedStops?.map(stopId));
  const selected = selection?.kind === "reel-stop" ? selection.id : undefined;
  const position = selectedStop(value, selection);
  const matchingSymbol = position
    ? value.strips[position.reel]?.[position.stop]
    : selection?.kind === "symbol"
      ? selection.id
      : undefined;
  const source: ReelSource = value.source ?? "cyclic";
  const [sourceSetupRevision, setSourceSetupRevision] = useState<number>();
  const settingUpIndependent = sourceSetupRevision === id;

  function changeSource(rawSource: string) {
    const nextSource = decodeReelSource(rawSource);
    if (
      nextSource === "independent" &&
      !cellWeightRows(value).some(([, weight]) => weight > 0)
    ) {
      setSourceSetupRevision(id);
      return;
    }
    draft.edit("Change draw source", (current) => ({
      ...current,
      source: nextSource,
    }));
    if (
      nextSource === "independent" &&
      draft.selection.get()?.kind === "reel-stop"
    )
      draft.select(null);
  }

  function selectReelHeader(column: number) {
    if (draft.pending.get()) return;
    setProblem(undefined);
    view.tool.set(null);
    view.activeReel.set(column);
    if (selection?.kind === "reel-stop") {
      draft.select(
        matchingSymbol ? { kind: "symbol", id: matchingSymbol } : null,
      );
    }
    emitTourEvent({ type: "reels:inspect" });
  }

  function choose(stopPosition: ReelStop, row: number) {
    if (draft.pending.get()) return;
    if (tool) {
      try {
        const labels = {
          swap: "Swap reel stops",
          move: "Move reel stop",
          copy: "Copy reel stop",
        };
        draft.edit(labels[tool.action], (current) =>
          editStops(current, tool.action, tool.from, stopPosition),
        );
        view.tool.set(null);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        setProblem({ tool, message: error.message });
        return;
      }
    }
    setProblem(undefined);
    view.activeReel.set(stopPosition.reel);
    view.shift(stopPosition.reel, row);
    inspect(stopSelection(stopPosition));
  }

  return (
    <>
      <StageInspector title="Inspector">
        <ReelsStageInspector
          {...props}
          reel={reel}
          position={position}
          settingUpIndependent={settingUpIndependent}
          onChangeSource={changeSource}
        />
      </StageInspector>
      <section
        className="studio-preview-card studio-reels"
        aria-label="Reels"
        data-tour="reels-workspace"
      >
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
            <div className="studio-reels-header">
              <h2>Reel strips</h2>
              <div
                className="studio-reels-mode"
                role="group"
                aria-label="Scroll mode"
              >
                <button
                  type="button"
                  className={!linked ? "studio-preview-soft" : undefined}
                  aria-pressed={!linked}
                  onClick={() => view.linked.set(false)}
                >
                  One reel
                </button>
                <button
                  type="button"
                  className={linked ? "studio-preview-soft" : undefined}
                  aria-pressed={linked}
                  onClick={() => view.linked.set(true)}
                >
                  Move together
                </button>
              </div>
            </div>

            <div
              className="studio-reel-bank"
              role="group"
              aria-label="Reel bank"
              data-tour="reels-bank"
            >
              {value.strips.map((strip, column) => (
                <div className="studio-reel-column" key={column}>
                  <button
                    type="button"
                    className="studio-reel-heading"
                    data-tour={`reels-header-${column}`}
                    aria-label={`Reel ${column + 1}, ${strip.length} stops`}
                    aria-pressed={column === reel}
                    onClick={() => selectReelHeader(column)}
                  >
                    R{column + 1}
                    <small>{strip.length} stops</small>
                  </button>
                  {rows.map((row) => {
                    const stop = wrap(
                      (centers[column] ?? 1) + row,
                      strip.length,
                    );
                    const key = stopId({ reel: column, stop });
                    const symbolId = strip[stop];
                    const symbol =
                      symbolId === undefined
                        ? undefined
                        : symbols.get(symbolId);
                    if (!symbol) return null;
                    const visible = windowRows[row + 1];
                    const isLocked = locked.has(key);
                    return (
                      <button
                        className="studio-reel-stop"
                        key={row}
                        type="button"
                        data-tour="reels-stop"
                        aria-label={`Reel ${column + 1}, stop ${stop + 1}, ${symbol.name}${visible ? `, visible ${visible}` : strip.length < rows.length ? `, offset ${row}` : ""}${stop === 0 ? ", wrap" : ""}${isLocked ? ", locked" : ""}`}
                        aria-pressed={selected === key}
                        data-visible={Boolean(visible)}
                        data-current={column === reel}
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
                          {stop + 1}
                        </span>
                        {isLocked && (
                          <span
                            className="studio-reel-stop-lock"
                            aria-hidden="true"
                          >
                            ◆
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="studio-reel-scrubber" data-tour="reels-scrubber">
              <div className="studio-reel-controls">
                <button
                  type="button"
                  className="studio-preview-outline"
                  aria-label="Previous center stop"
                  onClick={() => {
                    view.shift(reel, -1);
                    emitTourEvent({ type: "reels:scrub" });
                  }}
                >
                  ↑
                </button>
                <small className="studio-reel-center-label">
                  R{reel + 1} · Center stop <b>{center + 1}</b> / {length}
                </small>
                <button
                  type="button"
                  className="studio-preview-outline"
                  aria-label="Next center stop"
                  onClick={() => {
                    view.shift(reel, 1);
                    emitTourEvent({ type: "reels:scrub" });
                  }}
                >
                  ↓
                </button>
              </div>
              <input
                className="studio-reel-slider"
                aria-label="Center stop"
                type="range"
                min={1}
                max={length}
                value={center + 1}
                disabled={length === 1}
                onChange={(event) => {
                  const delta = event.currentTarget.valueAsNumber - center - 1;
                  view.shift(reel, delta);
                  if (delta !== 0) emitTourEvent({ type: "reels:scrub" });
                }}
              />
            </div>
            {tool ? (
              <div className="studio-preview-actions">
                <p role="status">
                  {tool.action === "copy"
                    ? "Choose a destination stop on any reel."
                    : `Choose a second stop on reel ${tool.from.reel + 1} to ${tool.action}.`}
                  {tool.action === "move" &&
                    " Move follows strip order. Moving between stop 1 and the last stop shifts the whole strip."}
                </p>
                <button
                  type="button"
                  className="studio-preview-outline"
                  onClick={() => view.tool.set(null)}
                >
                  Cancel {tool.action}
                </button>
              </div>
            ) : (
              <div className="studio-reel-note-row">
                <p className="studio-symbol-note">
                  <span className="studio-reel-seam-key" aria-hidden="true">
                    ━
                  </span>{" "}
                  Start of strip ·{" "}
                  {linked
                    ? "Each reel advances by the same number of stops."
                    : "Select a reel header to move it independently."}
                </p>
                <button
                  type="button"
                  className="studio-reel-drag"
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown")
                      return;
                    event.preventDefault();
                    view.shift(reel, event.key === "ArrowUp" ? -1 : 1);
                    emitTourEvent({ type: "reels:scrub" });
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
                    const delta = steps - current.steps;
                    view.shift(reel, delta);
                    if (delta !== 0) emitTourEvent({ type: "reels:scrub" });
                    current.steps = steps;
                  }}
                  onLostPointerCapture={() => {
                    drag.current = null;
                  }}
                >
                  Drag to scroll
                </button>
              </div>
            )}
            {tool && problem?.tool === tool && (
              <p role="alert">{problem.message}</p>
            )}
          </>
        )}
      </section>
    </>
  );
}
