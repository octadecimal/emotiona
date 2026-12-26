import { describe, expect, it } from "vitest";
import { openStandIn, standInGame, standInRound } from "../stand-in/index.ts";
import { modelValues, readRound, stepName, type PlayedRound } from "./index.ts";

const event = (
  kind: string,
  more: Readonly<Record<string, string | number | readonly string[]>> = {},
  modePath: readonly string[] = ["base"],
) => ({
  modePath,
  delta: "0",
  runningTotal: "1000000",
  payload: { kind, ...more },
});

/** Two awards that one orchestration claims, and a kind nobody knows. */
const made: PlayedRound = {
  session: { currency: "USD", language: "en" },
  answer: {
    bet: "100",
    round: {
      wager: "1000000",
      events: [
        event("round-started"),
        event("award-applied", { id: "a", requested: "500000" }),
        event("award-applied", { id: "b", requested: "500000" }),
        event("meteor-strike", { size: 3 }, ["base", "free-spins"]),
        event("round-completed", { reason: "finished" }),
      ],
    },
  },
};

async function graph(claims: boolean) {
  const { frontend } = standInGame;
  const { studio } = await openStandIn({
    document: {
      ...standInGame,
      frontend: {
        ...frontend,
        orchestrations: {
          ...frontend.orchestrations,
          ...(claims && {
            pay: {
              title: "Show wins",
              on: { round: "round-started", claims: ["award-applied"] },
              do: [{ block: "wait-for-time", ms: 1 }],
            },
          }),
        },
      },
    },
  });
  return studio.document.read().reading.graph;
}

describe("the steps of a round", () => {
  it("has a step for each event of a sample round, with its mode", async () => {
    const read = readRound(standInRound, await graph(false));
    expect(read.stops).toEqual([0, 1, 2]);
    expect(read.events.map(({ name, short }) => [name, short])).toEqual([
      ["round started", "begin"],
      ["round completed", "end"],
    ]);
    expect(read.bands).toEqual([{ mode: "Base game", from: 0, to: 1 }]);
    expect(read.events[0]?.answers.map(({ title }) => title)).toEqual([
      "Round started",
    ]);
    expect(stepName(0, read)).toBe("Step 0");
    expect(stepName(2, read)).toBe("Step 2 · Base game · round completed");
  });

  it("passes claimed events in one go, and names who claims them", async () => {
    const read = readRound(made, await graph(true));
    expect(read.stops).toEqual([0, 3, 4, 5]);
    expect(read.events[0]?.answers.map(({ title }) => title)).toEqual([
      "Round started",
      "Show wins",
    ]);
    expect(read.events[1]?.claimedBy.map(({ title }) => title)).toEqual([
      "Show wins",
    ]);
    expect(read.events[2]?.claimedBy).toHaveLength(1);
    expect(read.events[3]?.claimedBy).toEqual([]);
  });

  it("shows a kind it does not know by its own name, and what it recorded", async () => {
    const read = readRound(made, await graph(false));
    expect(read.events[3]).toMatchObject({
      name: "meteor-strike",
      short: "meteor-strike",
      mode: "Free spins",
      detail: "size = 3",
      answers: [],
    });
    expect(read.bands.map(({ mode }) => mode)).toEqual([
      "Base game",
      "Free spins",
      "Base game",
    ]);
  });

  it("writes amounts in the session's money", async () => {
    const read = readRound(made, await graph(false));
    expect(read.events[4]?.detail).toBe("The round pays $1.00");
  });
});

describe("the values of the model", () => {
  const fields = {
    "shown.win": { type: "money", start: "0" },
    "settled.win": { type: "money", start: "0" },
  } as const;
  const session = { currency: "USD", language: "en" };

  it("writes money, and says when the player is behind", () => {
    expect(
      modelValues({ win: { settled: "300", shown: "100" } }, fields, session),
    ).toEqual([
      { name: "win", settled: "$3.00", shown: "$1.00", behind: true },
    ]);
  });

  it("leaves a value that is not there missing, not zero", () => {
    expect(
      modelValues({ win: { settled: "300", shown: null } }, fields, session),
    ).toEqual([
      { name: "win", settled: "$3.00", shown: undefined, behind: false },
    ]);
  });
});
