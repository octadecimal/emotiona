import { SeededVariableState } from "../round-contract/seeded";
import type { PlaybackEvent, PlaybackPayload, RoundPlayback } from "./source";

type Variant<Kind extends PlaybackPayload["kind"]> = Extract<
  PlaybackPayload,
  { kind: Kind }
>;

export function projectFrame(playback: RoundPlayback, current: PlaybackEvent) {
  const variables = new SeededVariableState();
  let grid:
    | Variant<"grid-revealed" | "cells-revealed">
    | { columns: (string | null)[][] }
    | undefined;
  let held: [number, number][] = [];
  let reveal = -1;
  let wins: Variant<"wins-evaluated">["wins"] = [];
  let candidates: Variant<"win-rules-evaluated">["candidates"] = [];

  for (const { sequence, payload } of playback.events) {
    if (sequence > current.sequence) break;
    switch (payload.kind) {
      case "grid-revealed":
      case "cells-revealed":
        grid = payload;
        reveal = sequence;
        wins = [];
        candidates = [];
        break;
      case "grid-transformed":
        grid = { columns: payload.after };
        reveal = sequence;
        held = payload.held;
        candidates = [];
        break;
      case "wins-evaluated":
        wins = payload.wins;
        break;
      case "win-rules-evaluated":
        candidates = payload.candidates;
        break;
      case "spin-started":
        variables.startSpin();
        break;
      case "feature-entered":
        variables.enterFeature();
        break;
      case "feature-exited":
        // The exit is recorded before the driver pops the departing scope.
        if (sequence !== current.sequence) variables.exitFeature();
        break;
      case "variable-set":
        variables.set(payload);
        break;
    }
  }

  const { payload } = current;
  const acceptedWins =
    payload.kind === "wins-evaluated"
      ? wins
      : payload.kind === "award-applied" && "lineId" in payload
        ? wins.filter((win) => win.lineId === payload.lineId)
        : [];
  const recordedPositions =
    payload.kind === "award-applied" && "id" in payload
      ? playback.awards.get(payload.id)
      : undefined;
  const ruleWins =
    payload.kind === "win-rules-evaluated"
      ? candidates.filter(({ disposition }) => disposition === "accepted")
      : payload.kind === "award-applied" && "id" in payload
        ? candidates.filter(({ id }) => id === payload.id)
        : [];
  const positions =
    (ruleWins.length === 0 ? recordedPositions : undefined) ??
    new Set(
      [...acceptedWins, ...ruleWins].flatMap((win) =>
        win.positions.map(([reel, row]) => `${reel},${row}`),
      ),
    );
  return {
    grid,
    reveal,
    forced: playback.forced.has(reveal),
    positions,
    held: new Set(held.map(String)),
    variables: variables.scopes,
  };
}

export function formatAmount(amount: bigint) {
  const whole = amount / 1_000_000n;
  const fraction = (amount % 1_000_000n)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}×` : `${whole}×`;
}

export function eventTitle(payload: PlaybackPayload) {
  switch (payload.kind) {
    case "round-started":
      return "Round starts";
    case "spin-started":
      return "Spin starts";
    case "grid-revealed":
    case "cells-revealed":
      return "Grid revealed";
    case "grid-transformed":
      return `Grid action · ${payload.operation}${payload.action === payload.operation ? "" : ` · ${payload.action}`}`;
    case "drawn":
      return `Draw · ${payload.id}`;
    case "variable-set":
      return `State change · ${payload.id}`;
    case "win-rules-evaluated":
      return "Win Rules evaluated";
    case "wins-evaluated":
      return payload.wins.length ? "Accepted wins" : "No accepted wins";
    case "award-applied":
      return `Award · ${"id" in payload ? payload.id : payload.lineId}`;
    case "feature-entered":
      return "Feature entered";
    case "feature-exited":
      return "Feature exited";
    case "round-completed":
      return "reason" in payload && payload.reason === "hard-cap"
        ? "Round complete · Hard cap"
        : "Round complete";
  }
}
