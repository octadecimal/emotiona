import {
  amount,
  array,
  ensure,
  id,
  index,
  object,
} from "../round-contract/wire";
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
  const wire = object(input, "kind total trace");
  ensure(wire.kind === "manual-scenario", "invalid scenario result");
  return { total: amount(wire.total), trace: array(wire.trace, readLine) };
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
    if (
      data &&
      typeof data === "object" &&
      "message" in data &&
      typeof data.message === "string"
    )
      throw new Error(data.message);
    throw new Error("The scenario could not be evaluated.");
  }
  return readScenario(data);
}
