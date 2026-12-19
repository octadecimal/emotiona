import { useRef, useState, type CSSProperties } from "react";
import { isActive } from "../round-contract/topology";
import { useStudioValue } from "../model/draft";
import { StageInspector } from "../stage-kit/inspector-slot";
import { editStops, stopId } from "../model/reel-edits";
import { ReelFrequencyControls } from "./reel-frequency-controls";
import { ReelsStageInspector } from "./reel-inspector";
import { cellWeightRows, decodeReelSource } from "../model/reel-source";
import type { ReelSource } from "../model/reel-source";
import {
  reelViewing,
  selectedStop,
  stopSelection,
  wrap,
} from "../model/reel-viewing";
import { draftDimensions, reelHeightFor } from "../model/lines-draft";
import type { LinesDraft, ReelStop } from "../model/lines-draft";
import { ModeInheritanceBar } from "../stage-kit/mode-inheritance-bar";
import {
  editModeSection,
  effectiveModeId,
  modeEditLabel,
  resolveModeDraft,
} from "../model/mode-overrides";
import type { EditorProps } from "../model/registry";
import { emitTourEvent } from "../stage-kit/signals";
import { SymbolGlyph } from "../stage-kit/symbol-glyph";
import "./reels.css";

const windowRows = ["top", "middle", "bottom"];
const dragStep = 24;

function visibleRowLabel(visibleIndex: number, visibleRows: number): string {
  if (visibleRows === 3) {
    return windowRows[visibleIndex] ?? `row ${visibleIndex + 1}`;
  }
  return `row ${visibleIndex + 1}`;
}

export function ReelsEditor(props: EditorProps<LinesDraft>) {
  const { draft, inspect } = props;
  const { value, id } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(value, effectiveModeId(value, storedMode));
  const active = resolved.draft;
  const readOnly = resolved.isChild && resolved.inherited.reels;
  const selection = useStudioValue(draft.selection);
  const pending = useStudioValue(draft.pending);
  const view = reelViewing(draft);
  const reel = useStudioValue(view.activeReel);
  const linked = useStudioValue(view.linked);
  const centers = useStudioValue(view.centers);
  const armedTool = useStudioValue(view.tool);
  const tool = !readOnly && armedTool?.revision === id ? armedTool : null;
  const [problem, setProblem] = useState<{
    tool: typeof tool;
    message: string;
  }>();
  const drag = useRef<{ pointer: number; y: number; steps: number } | null>(
    null,
  );
  const dimensions = draftDimensions(active);
  const layout = active.winRules?.layout;
  const visibleRows = dimensions.rows;
  const centerRow = Math.floor((visibleRows - 1) / 2);
  const contextRows = visibleRows >= 6 ? 1 : 2;
  const rowOffsets = Array.from(
    { length: visibleRows + contextRows * 2 },
    (_, index) => index - contextRows - centerRow,
  );
  const denseBank = dimensions.reels >= 6 || dimensions.rows >= 5;
  const bankStyle = { "--grid-reels": dimensions.reels } as CSSProperties;
  const lengths = active.strips.map((strip) => strip.length);
  const length = lengths[reel] ?? 1;
  const center = wrap(centers[reel] ?? 1, length);
  const symbols = new Map(active.symbols.map((symbol) => [symbol.id, symbol]));
  const locked = new Set(active.lockedStops?.map(stopId));
  const selected = selection?.kind === "reel-stop" ? selection.id : undefined;
  const position = selectedStop(active, selection);
  const matchingSymbol = position
    ? active.strips[position.reel]?.[position.stop]
    : selection?.kind === "symbol"
      ? selection.id
      : undefined;
  const source: ReelSource = active.source ?? "cyclic";
  const [sourceSetupRevision, setSourceSetupRevision] = useState<string>();
  const sourceSetupKey = `${resolved.modeId}:${id}`;
  const settingUpIndependent =
    !readOnly && sourceSetupRevision === sourceSetupKey;

  function changeSource(rawSource: string) {
    if (readOnly) return;
    const nextSource = decodeReelSource(rawSource);
    if (
      nextSource === "independent" &&
      !cellWeightRows(active).some(([, weight]) => weight > 0)
    ) {
      setSourceSetupRevision(sourceSetupKey);
      return;
    }
    draft.edit(
      modeEditLabel(value, resolved.modeId, "Change draw source"),
      (current) =>
        editModeSection(current, resolved.modeId, "reels", (modeDraft) => ({
          ...modeDraft,
          source: nextSource,
        })),
    );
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
        draft.edit(
          modeEditLabel(value, resolved.modeId, labels[tool.action]),
          (current) =>
            editModeSection(current, resolved.modeId, "reels", (modeDraft) =>
              editStops(modeDraft, tool.action, tool.from, stopPosition),
            ),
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
          resolved={resolved}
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
        <ModeInheritanceBar
          draft={draft}
          resolved={resolved}
          section="reels"
          onTransition={() => {
            setSourceSetupRevision(undefined);
            view.tool.set(null);
          }}
        />
        {settingUpIndependent && (
          <div className="studio-reel-lengths">
            <ReelFrequencyControls
              key={`${resolved.modeId}:${id}`}
              draft={draft}
              value={active}
              modeId={resolved.modeId}
              readOnly={readOnly}
              pending={pending}
              reel={reel}
              onCloseSourceSetup={() => setSourceSetupRevision(undefined)}
            />
          </div>
        )}
        {source === "independent" ? (
          <div className="studio-reel-lengths">
            <ReelFrequencyControls
              key={`${resolved.modeId}:${id}`}
              draft={draft}
              value={active}
              modeId={resolved.modeId}
              readOnly={readOnly}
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

            <div className="studio-reel-bank-scroll">
              <div
                className="studio-reel-bank"
                style={bankStyle}
                data-dense={denseBank ? "true" : undefined}
                role="group"
                aria-label="Reel bank"
                data-tour="reels-bank"
              >
                {active.strips.map((strip, column) => {
                  const colHeight = reelHeightFor(active, column);
                  const heightNote =
                    layout && colHeight !== visibleRows
                      ? ` · ${colHeight}r`
                      : "";
                  return (
                    <div className="studio-reel-column" key={column}>
                      <button
                        type="button"
                        className="studio-reel-heading"
                        data-tour={`reels-header-${column}`}
                        aria-label={`Reel ${column + 1}, ${strip.length} stops${layout && colHeight !== visibleRows ? `, ${colHeight} visible rows` : ""}`}
                        aria-pressed={column === reel}
                        onClick={() => selectReelHeader(column)}
                      >
                        R{column + 1}
                        <small>
                          {strip.length} stops{heightNote}
                        </small>
                      </button>
                      {rowOffsets.map((row) => {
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
                        const visibleIndex = row + centerRow;
                        const inWindow =
                          visibleIndex >= 0 && visibleIndex < visibleRows;
                        const cellActive =
                          !inWindow ||
                          !layout ||
                          isActive(layout, [column, visibleIndex]);
                        const visible = inWindow
                          ? visibleRowLabel(visibleIndex, visibleRows)
                          : undefined;
                        const isLocked = locked.has(key);
                        return (
                          <button
                            className="studio-reel-stop"
                            key={row}
                            type="button"
                            data-tour="reels-stop"
                            aria-label={`Reel ${column + 1}, stop ${stop + 1}, ${symbol.name}${visible ? `, visible ${visible}` : strip.length < rowOffsets.length ? `, offset ${row}` : ""}${inWindow && !cellActive ? ", inactive" : ""}${stop === 0 ? ", wrap" : ""}${isLocked ? ", locked" : ""}`}
                            aria-pressed={selected === key}
                            data-visible={inWindow && cellActive}
                            data-inactive={
                              inWindow && !cellActive ? "true" : undefined
                            }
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
                            {inWindow && !cellActive && (
                              <span
                                className="studio-reel-stop-inactive"
                                aria-hidden="true"
                              >
                                ×
                              </span>
                            )}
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
                  );
                })}
              </div>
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
