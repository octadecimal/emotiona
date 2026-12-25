import {
  defaultDimensions,
  type GridDimensions,
} from "../round-contract/composed";
import {
  amount,
  array,
  ensure,
  id,
  index,
  object,
} from "../round-contract/wire";
import { readWinCandidates } from "../round-contract/win-rules";
import { sendStudioRequest } from "../auth/service-transport";
import type { Position } from "./path-board";

function readPosition(input: unknown, dimensions: GridDimensions): Position {
  const [reel, row] = array(input, index, 2);
  ensure(
    reel !== undefined &&
      reel < dimensions.reels &&
      row !== undefined &&
      row < dimensions.rows,
    "invalid paying position",
  );
  return [reel, row];
}

function readMatch(input: unknown, dimensions: GridDimensions) {
  const wire = object(input, "amount positions disposition symbolId count");
  const count = index(wire.count);
  ensure(count >= 1 && count <= dimensions.reels, "invalid match count");
  const disposition = wire.disposition;
  ensure(
    disposition === "accepted" ||
      disposition === "stable-tie" ||
      disposition === "lower-award",
    "invalid match disposition",
  );
  return {
    amount: amount(wire.amount),
    positions: array(
      wire.positions,
      (pos) => readPosition(pos, dimensions),
      count,
    ),
    disposition,
    symbolId: id(wire.symbolId),
    count,
  };
}

function readLine(input: unknown, dimensions: GridDimensions) {
  const wire = object(input, "lineId matchedPrefix matches");
  const matchedPrefix = index(wire.matchedPrefix);
  ensure(
    matchedPrefix >= 1 && matchedPrefix <= dimensions.reels,
    "invalid matched prefix",
  );
  return {
    lineId: id(wire.lineId),
    matchedPrefix,
    matches: array(wire.matches, (match) => readMatch(match, dimensions)),
  };
}

function readScenario(
  input: unknown,
  dimensions: GridDimensions = defaultDimensions,
) {
  const hasCandidates =
    typeof input === "object" && input !== null && "candidates" in input;
  const wire = object(
    input,
    hasCandidates ? "kind total trace candidates" : "kind total trace",
  );
  ensure(wire.kind === "manual-scenario", "invalid scenario result");
  const total = amount(wire.total);
  const trace = array(wire.trace, (line) => readLine(line, dimensions));
  const candidates = hasCandidates
    ? readWinCandidates(wire.candidates, dimensions)
    : undefined;
  if (candidates)
    ensure(
      trace.length === 0 &&
        candidates
          .filter(({ disposition }) => disposition === "accepted")
          .reduce((value, win) => value + win.amount, 0n) === total,
      "Invalid scenario awards.",
    );
  return { total, trace, candidates };
}

export type ScenarioResult = ReturnType<typeof readScenario>;

export async function evaluateScenario(
  body: string,
  signal: AbortSignal,
  dimensions: GridDimensions = defaultDimensions,
) {
  const response = await sendStudioRequest(
    "/api/studio/lines-scenario",
    body,
    signal,
  );
  const data: unknown = await response.json();
  if (!response.ok) {
    const error =
      data && typeof data === "object" && "error" in data ? data.error : data;
    if (
      error &&
      typeof error === "object" &&
      "message" in error &&
      typeof error.message === "string"
    )
      throw new Error(error.message);
    throw new Error("The scenario could not be evaluated.");
  }
  return readScenario(data, dimensions);
}
