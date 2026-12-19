import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { generationMessage, isCount } from "../generation/client";
import type { SavedGenerationRun } from "../generation/selection";
import { useStudioValue } from "../studio-preview/draft";
import type { LinesDraft, LinesSymbol } from "../studio-preview/lines-draft";
import type { EditorProps } from "../studio-preview/registry";
import { SymbolGlyph } from "../studio-preview/symbol-glyph";
import { themeKitStage } from "../studio-preview/theme-kit";
import "../studio-preview/theme-kit.css";
import { useDisplayFormatters } from "../preferences/format";
import { formatWagerModeName } from "../studio-preview/wager-modes";
import { emitTourEvent } from "../tour-v1/signals";
import { readReplay } from "./client";
import type { Readiness, Replay } from "./client";

type Event = Replay["events"][number];

export type ExportRoundState = { replay: Replay } | { error: string } | null;

const eventNames = {
  "round-started": "Round started",
  "spin-started": "Spin started",
  "feature-entered": "Feature entered",
  "feature-exited": "Feature exited",
  drawn: "Random draw",
  "grid-revealed": "Grid revealed",
  "cells-revealed": "Cells revealed",
  "grid-transformed": "Grid transformed",
  "variable-set": "Variable set",
  "win-rules-evaluated": "Win rules evaluated",
  "award-applied": "Award applied",
  "round-completed": "Round completed",
} satisfies Record<Event["payload"]["kind"], string>;

export function eventName({ payload }: Event) {
  const name = eventNames[payload.kind];
  switch (payload.kind) {
    case "grid-transformed":
      return `${name} · ${payload.operation}`;
    case "variable-set":
      return `${name} · ${payload.id}`;
    case "round-completed":
      return payload.reason === "hard-cap" ? `${name} · Hard cap` : name;
    default:
      return name;
  }
}

function eventDeltaLabel(
  event: Event,
  multiplier: (micros: bigint) => string,
): string | null {
  if (event.payload.kind === "award-applied" || event.delta > 0n) {
    return `+${multiplier(event.delta)}`;
  }
  if (event.payload.kind === "round-completed") {
    return `${multiplier(event.runningTotal)} total`;
  }
  return null;
}

type Grid = (string | null)[][];

function classicPositions(
  definition: readonly unknown[],
  grid: Grid,
  id: string,
  amount: bigint,
) {
  const lines: unknown = definition[8];
  const awards: unknown = definition[9];
  if (!Array.isArray(lines) || !Array.isArray(awards)) return [];
  const line: unknown = lines.find(
    (entry: unknown) => Array.isArray(entry) && entry[0] === id,
  );
  if (!Array.isArray(line) || !Array.isArray(line[1])) return [];
  const rows: unknown[] = line[1];
  if (rows.length !== 5 || !rows.every((row) => isCount(row, 2))) return [];
  const symbol = grid[0]?.[rows[0] ?? -1];
  const prefix = rows.findIndex((row, reel) => grid[reel]?.[row] !== symbol);
  const limit = prefix === -1 ? 5 : prefix;
  const count = (awards as unknown[]).reduce<number>(
    (max, award) =>
      Array.isArray(award) &&
      award[0] === symbol &&
      isCount(award[1], limit) &&
      award[2] === amount.toString()
        ? Math.max(max, award[1])
        : max,
    0,
  );
  return rows.slice(0, count).map((row, reel) => [reel, row]);
}

function frame(review: Readiness, events: Replay["events"], event: Event) {
  let grid: Grid | undefined;
  let wins:
    Extract<Event["payload"], { kind: "win-rules-evaluated" }> | undefined;
  let lockedValues = new Map<string, bigint>();
  for (let index = 0; index <= event.sequence; index++) {
    const payload = events[index]?.payload;
    switch (payload?.kind) {
      case "spin-started":
      case "feature-entered":
        grid = undefined;
        wins = undefined;
        break;
      case "feature-exited":
        grid = undefined;
        wins = undefined;
        lockedValues = new Map();
        break;
      case "grid-revealed":
      case "cells-revealed":
        grid = payload.columns;
        if (payload.lockedValues) {
          lockedValues = new Map(
            payload.lockedValues.map(([[col, row], amount]) => [
              `${col},${row}`,
              amount,
            ]),
          );
        }
        break;
      case "grid-transformed":
        grid = payload.after;
        wins = undefined;
        if (payload.lockedValues) {
          lockedValues = new Map(
            payload.lockedValues.map(([[col, row], amount]) => [
              `${col},${row}`,
              amount,
            ]),
          );
        }
        break;
      case "win-rules-evaluated":
        wins = payload;
        break;
    }
  }
  const { payload } = event;
  const accepted = wins?.candidates.filter(
    ({ disposition }) => disposition === "accepted",
  );
  const positions =
    payload.kind === "win-rules-evaluated"
      ? accepted?.flatMap(({ positions }) => positions)
      : payload.kind === "award-applied" && grid
        ? accepted
          ? accepted.find(({ id }) => id === payload.id)?.positions
          : classicPositions(
              review.baseDefinition,
              grid,
              payload.id,
              payload.requested,
            )
        : [];
  return {
    grid,
    positions: new Set(positions?.map((position) => position.join(","))),
    lockedValues,
  };
}

const fallbackGlyphs: Record<
  string,
  { icon: string; name: string; color: string }
> = {
  cherry: { icon: "🍒", name: "Cherry", color: "#ef5372" },
  lemon: { icon: "🍋", name: "Lemon", color: "#ffdb63" },
  bell: { icon: "🔔", name: "Bell", color: "#ffcb62" },
  star: { icon: "⭐", name: "Star", color: "#b19af3" },
  diamond: { icon: "💎", name: "Diamond", color: "#55c5eb" },
  seven: { icon: "7️⃣", name: "Seven", color: "#ff7986" },
};

const syntheticSetting = {
  value: 1,
  policy: "Auto" as const,
  min: 1,
  max: 1,
};

function resolveSymbol(
  symbolId: string,
  draftSymbols: readonly LinesSymbol[],
): LinesSymbol {
  const existing = draftSymbols.find((item) => item.id === symbolId);
  if (existing) return existing;
  const fallback = fallbackGlyphs[symbolId.toLowerCase()];
  return {
    id: symbolId,
    name: fallback?.name ?? symbolId,
    icon: fallback?.icon ?? symbolId,
    color: fallback?.color ?? "#68e5ca",
    tier: "Low",
    groups: [],
    enabled: true,
    weight: syntheticSetting,
    clustering: syntheticSetting,
  };
}

export function JsonPreview({ value }: { value: unknown }) {
  return (
    <pre className="studio-export-code">{JSON.stringify(value, null, 2)}</pre>
  );
}

export function useExportRound(
  run: SavedGenerationRun,
  owner: string,
  review: Readiness,
  round: Readiness["rounds"][number] | undefined,
): ExportRoundState {
  const key = round
    ? `${owner}/${run.id}/${run.resultDigest}/${round.ordinal}`
    : null;
  const [loaded, setLoaded] = useState<{
    key: string;
    state: Exclude<ExportRoundState, null>;
  } | null>(null);

  useEffect(() => {
    if (!round || !key) return;
    const controller = new AbortController();
    void readReplay(run, owner, review, round, controller.signal).then(
      (replay) => {
        if (!controller.signal.aborted) setLoaded({ key, state: { replay } });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setLoaded({ key, state: { error: generationMessage(error) } });
      },
    );
    return () => controller.abort();
  }, [run, owner, review, round, key]);

  return key && loaded?.key === key ? loaded.state : null;
}

export function RoundFile({
  run,
  owner,
  review,
}: {
  run: SavedGenerationRun;
  owner: string;
  review: Readiness;
}) {
  const round = useExportRound(run, owner, review, review.rounds[0]);
  if (round && "error" in round) return <p role="alert">{round.error}</p>;
  if (round && "replay" in round)
    return <JsonPreview value={round.replay.raw} />;
  return (
    <p role="status" className="studio-export-hint">
      {review.rounds.length
        ? "Replaying sample retained round…"
        : "No retained rounds."}
    </p>
  );
}

function ReplayGrid({
  draft,
  grid,
  positions,
  lockedValues,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  grid: Grid | undefined;
  positions: ReadonlySet<string>;
  lockedValues: ReadonlyMap<string, bigint>;
}) {
  const { formatPayout: multiplier } = useDisplayFormatters();
  const { value } = useStudioValue(draft.revision);
  const stage = themeKitStage(value.themeKit);
  if (!grid) {
    return (
      <div
        {...stage}
        className="studio-export-grid"
        role="img"
        aria-label="Waiting for grid reveal"
      >
        {Array.from({ length: 15 }, (_, slot) => (
          <div key={slot} className="studio-export-tile empty">
            <span className="studio-export-empty-dot" aria-hidden="true">
              ·
            </span>
          </div>
        ))}
      </div>
    );
  }
  const columns = Math.max(1, grid.length);
  const rows = Math.max(3, ...grid.map((column) => column.length));
  return (
    <div
      {...stage}
      className="studio-export-grid"
      style={{ ...stage.style, "--export-grid-cols": columns } as CSSProperties}
      role="table"
      aria-label="Revealed grid"
    >
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} role="row" className="studio-export-grid-row">
          {grid.map((column, reel) => {
            const symbolId = column[row];
            const win = positions.has(`${reel},${row}`);
            if (symbolId === null || symbolId === undefined) {
              return (
                <div
                  key={reel}
                  role="cell"
                  className="studio-export-tile empty"
                  data-win={win ? "true" : undefined}
                >
                  <span className="studio-export-empty-dot" aria-hidden="true">
                    ·
                  </span>
                  <span className="studio-preview-sr-only">Empty</span>
                  {win && (
                    <>
                      {" "}
                      <span className="studio-preview-sr-only">Win</span>
                    </>
                  )}
                </div>
              );
            }
            const symbol = resolveSymbol(symbolId, value.symbols);
            const lockedAmount = lockedValues.get(`${reel},${row}`);
            return (
              <div
                key={reel}
                role="cell"
                className="studio-export-tile"
                data-win={win ? "true" : undefined}
                data-locked={lockedAmount !== undefined ? "true" : undefined}
              >
                <SymbolGlyph symbol={symbol} />
                {lockedAmount !== undefined && (
                  <span className="studio-export-tile-coin">
                    {multiplier(lockedAmount)}
                  </span>
                )}
                <span className="studio-preview-sr-only">{symbol.name}</span>
                {win && (
                  <>
                    {" "}
                    <span className="studio-preview-sr-only">Win</span>
                  </>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function RoundReplay({
  review,
  draft,
  ordinal,
  onSelectOrdinal,
  index,
  onSelectIndex,
  onInspectEvent,
  replayState,
}: {
  review: Readiness;
  draft: EditorProps<LinesDraft>["draft"];
  ordinal: number | undefined;
  onSelectOrdinal: (ordinal: number) => void;
  index: number;
  onSelectIndex: (index: number) => void;
  onInspectEvent: (index: number) => void;
  replayState: ExportRoundState;
}) {
  const { formatPayout: multiplier } = useDisplayFormatters();
  const round = review.rounds.find((item) => item.ordinal === ordinal);
  if (!round) {
    return (
      <section className="studio-preview-card">
        <h2>Round replay</h2>
        <p className="studio-export-hint">No retained rounds.</p>
      </section>
    );
  }
  const events =
    replayState && "replay" in replayState ? replayState.replay.events : null;
  const safeIndex = events
    ? Math.min(Math.max(0, index), Math.max(0, events.length - 1))
    : 0;
  const event = events?.[safeIndex];
  const title = event ? eventName(event) : null;
  const frameState = events && event ? frame(review, events, event) : undefined;

  return (
    <>
      <section className="studio-preview-card" data-tour="export-replay-board">
        <div className="studio-export-row">
          <h2>Round #{round.ordinal.toLocaleString()}</h2>
          {events && (
            <small>
              Event {safeIndex + 1} / {events.length}
            </small>
          )}
        </div>
        <div className="studio-export-replay-meta">
          <select
            aria-label="Retained round"
            className="studio-export-select"
            value={round.ordinal}
            onChange={(change) =>
              onSelectOrdinal(Number(change.currentTarget.value))
            }
          >
            {review.rounds.map(({ ordinal: id, payout }) => (
              <option key={id} value={id}>
                Seed {id} · {multiplier(BigInt(payout))}
              </option>
            ))}
          </select>
        </div>
        {!replayState && (
          <p role="status" className="studio-export-hint">
            Loading deterministic replay…
          </p>
        )}
        {replayState && "error" in replayState && (
          <p role="alert">{replayState.error}</p>
        )}
        {events && event && title && frameState && (
          <>
            <ReplayGrid
              draft={draft}
              grid={frameState.grid}
              positions={frameState.positions}
              lockedValues={frameState.lockedValues}
            />
            <div className="studio-export-row" role="status">
              <strong>{title}</strong>
              <span className="studio-export-green">
                <span className="studio-preview-sr-only">
                  Running total {multiplier(event.runningTotal)}
                </span>
                <span aria-hidden="true">
                  {multiplier(event.runningTotal)} total
                </span>
              </span>
            </div>
            {event.modePath.length > 1 && (
              <small className="studio-export-mode">
                Mode {event.modePath.join(" / ")}
              </small>
            )}
            <input
              className="studio-export-range"
              type="range"
              aria-label="Event position"
              min={0}
              max={Math.max(0, events.length - 1)}
              value={safeIndex}
              aria-valuetext={`Event ${safeIndex + 1} of ${events.length}: ${title}`}
              onChange={(change) => {
                onSelectIndex(change.currentTarget.valueAsNumber);
                emitTourEvent({ type: "export:replay-step" });
              }}
            />
            <div className="studio-export-bar">
              <button
                type="button"
                className="studio-preview-outline"
                disabled={safeIndex === 0}
                onClick={() => onSelectIndex(safeIndex - 1)}
              >
                ← Back
              </button>
              <button
                type="button"
                className="studio-preview-soft"
                disabled={safeIndex === 0}
                onClick={() => onSelectIndex(0)}
              >
                Restart
              </button>
              <button
                type="button"
                className="studio-preview-primary"
                data-tour="export-replay-next"
                disabled={safeIndex >= events.length - 1}
                onClick={() => {
                  onSelectIndex(safeIndex + 1);
                  emitTourEvent({ type: "export:replay-step" });
                }}
              >
                Next →
              </button>
            </div>
          </>
        )}
      </section>
      {events && (
        <section className="studio-preview-card">
          <div className="studio-export-row">
            <h2>Event stream</h2>
            <button
              type="button"
              className="studio-preview-outline studio-export-small-btn studio-export-inspect-btn"
              onClick={() => onInspectEvent(safeIndex)}
            >
              Inspect event
            </button>
          </div>
          <div
            className="studio-export-events"
            role="group"
            aria-label="Event stream"
          >
            {events.map((item, position) => {
              const active = position === safeIndex;
              const delta = eventDeltaLabel(item, multiplier);
              return (
                <button
                  key={item.sequence}
                  type="button"
                  className={`studio-export-event${active ? " selected" : ""}`}
                  aria-pressed={active}
                  onClick={() => {
                    onInspectEvent(position);
                    if (position !== safeIndex) {
                      emitTourEvent({ type: "export:replay-step" });
                    }
                  }}
                >
                  <span className="studio-export-event-num">
                    {String(position + 1).padStart(2, "0")}
                  </span>
                  <span className="studio-export-event-name">
                    {eventName(item)}
                  </span>
                  {delta && <small>{delta}</small>}
                </button>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}

export function EventInspector({
  replayState,
  index,
  onViewPackage,
}: {
  replayState: ExportRoundState;
  index: number;
  onViewPackage: () => void;
}) {
  const { formatPayout } = useDisplayFormatters();
  if (!replayState) {
    return (
      <div className="studio-export-inspector">
        <p role="status" className="studio-export-hint">
          Loading deterministic replay…
        </p>
      </div>
    );
  }
  if ("error" in replayState) {
    return (
      <div className="studio-export-inspector">
        <p role="alert">{replayState.error}</p>
      </div>
    );
  }
  const { events, raw } = replayState.replay;
  const firstPayload = events[0]?.payload;
  const wagerMode =
    firstPayload?.kind === "round-started" ? firstPayload.wagerMode : undefined;
  const wagerCost = wagerMode ? BigInt(wagerMode.cost) : 1_000_000n;
  const safeIndex = Math.min(
    Math.max(0, index),
    Math.max(0, events.length - 1),
  );
  const event = events[safeIndex];
  const rawEvents: unknown = raw.events;
  const wire: unknown = Array.isArray(rawEvents)
    ? rawEvents[safeIndex]
    : undefined;
  const returnOnCost =
    wagerMode && event
      ? `${(Number(event.runningTotal) / Number(wagerCost)).toFixed(2)}× cost`
      : null;
  return (
    <div className="studio-export-inspector">
      {wagerMode && (
        <p className="studio-export-hint">
          <strong>
            {formatWagerModeName(wagerMode)} ·{" "}
            {formatPayout(BigInt(wagerMode.cost))}
          </strong>
          {returnOnCost ? ` · Running ${returnOnCost}` : ""}
        </p>
      )}
      {event && (
        <>
          <h3>{eventName(event)}</h3>
          <JsonPreview value={wire} />
          <p className="studio-export-hint">
            Deterministic event stream. Grid positions are zero-based by reel
            and row.
          </p>
        </>
      )}
      <button
        type="button"
        className="studio-preview-outline studio-preview-full"
        onClick={onViewPackage}
      >
        View package
      </button>
    </div>
  );
}
