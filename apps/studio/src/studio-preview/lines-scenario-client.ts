import {
  amount,
  array,
  ensure,
  id,
  index,
  object,
} from "../round-contract/wire";
import { readWinCandidates } from "../round-contract/win-rules";
import { sendStudioRequest } from "../service-transport";
import type { Position } from "./path-board";

function readPosition(input: unknown): Position {
  const [reel, row] = array(input, index, 2);
  ensure(
    reel !== undefined && reel < 5 && row !== undefined && row < 3,
    "invalid paying position",
  );
  return [reel, row];
}

function readMatch(input: unknown) {
  const wire = object(input, "amount positions disposition symbolId count");
  const count = index(wire.count);
  ensure(count >= 1 && count <= 5, "invalid match count");
  const disposition = wire.disposition;
  ensure(
    disposition === "accepted" ||
      disposition === "stable-tie" ||
      disposition === "lower-award",
    "invalid match disposition",
  );
  return {
    amount: amount(wire.amount),
    positions: array(wire.positions, readPosition, count),
    disposition,
    symbolId: id(wire.symbolId),
    count,
  };
}

function readLine(input: unknown) {
  const wire = object(input, "lineId matchedPrefix matches");
  const matchedPrefix = index(wire.matchedPrefix);
  ensure(matchedPrefix >= 1 && matchedPrefix <= 5, "invalid matched prefix");
  return {
    lineId: id(wire.lineId),
    matchedPrefix,
    matches: array(wire.matches, readMatch),
  };
}

function readScenario(input: unknown) {
  const hasCandidates =
    typeof input === "object" && input !== null && "candidates" in input;
  const wire = object(
    input,
    hasCandidates ? "kind total trace candidates" : "kind total trace",
  );
  ensure(wire.kind === "manual-scenario", "invalid scenario result");
  const total = amount(wire.total);
  const trace = array(wire.trace, readLine);
  const candidates = hasCandidates
    ? readWinCandidates(wire.candidates)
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

export async function evaluateScenario(body: string, signal: AbortSignal) {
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
  return readScenario(data);
}
