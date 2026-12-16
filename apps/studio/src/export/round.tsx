import { useEffect, useState } from "react";
import { generationMessage, isCount } from "../generation/client";
import type { SavedGenerationRun } from "../generation/selection";
import { multiplier } from "../targets/live-mix-display";
import { readReplay } from "./client";
import type { Readiness, Replay } from "./client";

type Event = Replay["events"][number];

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

function eventName({ payload }: Event) {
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
  for (let index = 0; index <= event.sequence; index++) {
    const payload = events[index]?.payload;
    switch (payload?.kind) {
      case "spin-started":
      case "feature-entered":
      case "feature-exited":
        grid = undefined;
        wins = undefined;
        break;
      case "grid-revealed":
      case "cells-revealed":
        grid = payload.columns;
        break;
      case "grid-transformed":
        grid = payload.after;
        wins = undefined;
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
) {
  const [state, setState] = useState<
    { replay: Replay } | { error: string } | null
  >(null);
  useEffect(() => {
    if (!round) return;
    const controller = new AbortController();
    void readReplay(run, owner, review, round, controller.signal).then(
      (replay) => {
        if (!controller.signal.aborted) setState({ replay });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setState({ error: generationMessage(error) });
      },
    );
    return () => controller.abort();
  }, [run, owner, review, round]);
  return state;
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
    <p role="status">
      {review.rounds.length
        ? "Replaying sample retained round…"
        : "No retained rounds."}
    </p>
  );
}

export function RoundReplay({
  run,
  owner,
  review,
}: {
  run: SavedGenerationRun;
  owner: string;
  review: Readiness;
}) {
  const [ordinal, setOrdinal] = useState(
    review.rounds.find(({ payout }) => payout !== "0")?.ordinal ??
      review.rounds[0]?.ordinal,
  );
  const round = review.rounds.find((round) => round.ordinal === ordinal);
  return (
    <section className="studio-preview-card">
      <h2>Round replay</h2>
      {round ? (
        <>
          <label className="studio-export-field">
            Retained round
            <select
              value={ordinal}
              onChange={(event) =>
                setOrdinal(Number(event.currentTarget.value))
              }
            >
              {review.rounds.map(({ ordinal, payout }) => (
                <option key={ordinal} value={ordinal}>
                  Seed {ordinal} · {multiplier(BigInt(payout))}
                </option>
              ))}
            </select>
          </label>
          <ReplayFrames
            key={ordinal}
            run={run}
            owner={owner}
            review={review}
            round={round}
          />
        </>
      ) : (
        <p>No retained rounds.</p>
      )}
    </section>
  );
}

function ReplayFrames({
  run,
  owner,
  review,
  round,
}: {
  run: SavedGenerationRun;
  owner: string;
  review: Readiness;
  round: Readiness["rounds"][number];
}) {
  const state = useExportRound(run, owner, review, round);
  const [index, setIndex] = useState(0);
  if (!state) return <p role="status">Loading deterministic replay…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  const { events, raw } = state.replay;
  const event = events[index];
  if (!event) return null;
  const { grid, positions } = frame(review, events, event);
  const rawEvents: unknown = raw.events;
  const wire: unknown = Array.isArray(rawEvents) ? rawEvents[index] : undefined;
  const title = eventName(event);
  return (
    <div className="studio-export-flow">
      {grid ? (
        <table className="studio-export-grid">
          <caption>Revealed grid</caption>
          <tbody>
            {[0, 1, 2].map((row) => (
              <tr key={row}>
                {grid.map((column, reel) => {
                  const win = positions.has(`${reel},${row}`);
                  return (
                    <td key={reel} data-win={win}>
                      {column[row] ?? "Empty"}
                      {win && <span>Win</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>Waiting for grid reveal.</p>
      )}
      <p role="status">
        <strong>{title}</strong> · Running total{" "}
        {multiplier(event.runningTotal)}
      </p>
      {event.modePath.length > 1 && <p>Mode {event.modePath.join(" / ")}</p>}
      <label className="studio-export-field">
        Event position
        <input
          type="range"
          min={0}
          max={events.length - 1}
          value={index}
          aria-valuetext={`Event ${index + 1} of ${events.length}: ${title}`}
          onChange={(event) => setIndex(event.currentTarget.valueAsNumber)}
        />
      </label>
      <div className="studio-export-controls">
        <button
          type="button"
          disabled={index === 0}
          onClick={() => setIndex(index - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          disabled={index === 0}
          onClick={() => setIndex(0)}
        >
          Restart
        </button>
        <button
          type="button"
          disabled={index === events.length - 1}
          onClick={() => setIndex(index + 1)}
        >
          Next
        </button>
      </div>
      <label className="studio-export-field">
        Event stream
        <select
          value={index}
          onChange={(event) => setIndex(Number(event.currentTarget.value))}
        >
          {events.map((event) => (
            <option key={event.sequence} value={event.sequence}>
              {event.sequence + 1} · {eventName(event)}
            </option>
          ))}
        </select>
      </label>
      <h3>Event payload</h3>
      <JsonPreview value={wire} />
    </div>
  );
}
