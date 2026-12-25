import { expect, it } from "vitest";
import vectors from "../../../../../libs/emotiona/contract/tests/fixtures/lines-v1.json";
import { readRound, readSnapshot } from "./consumer";

function read({ snapshot, rounds }: typeof vectors) {
  const resolved = readSnapshot(snapshot);
  return rounds.map((round) => readRound(round, resolved));
}

it("reads the known stops, paying positions and exact whole-round ledgers", () => {
  const [win, loss] = read(vectors);
  expect(win?.wager).toBe(1_000_000n);
  expect(loss?.wager).toBe(1_000_000n);
  expect(win?.events[1]?.payload).toMatchObject({
    kind: "grid-revealed",
    stops: [0, 0, 0, 0, 0],
    columns: [
      ["amber", "blue", "amber"],
      ["amber", "blue", "amber"],
      ["amber", "blue", "amber"],
      ["amber", "blue", "coral"],
      ["amber", "blue", "coral"],
    ],
  });
  expect(loss?.events[1]?.payload).toMatchObject({
    kind: "grid-revealed",
    stops: [1, 0, 1, 1, 1],
    columns: [
      ["blue", "amber", "blue"],
      ["amber", "blue", "amber"],
      ["blue", "amber", "blue"],
      ["blue", "coral", "amber"],
      ["blue", "coral", "amber"],
    ],
  });
  expect(win?.events[2]?.payload).toEqual({
    kind: "wins-evaluated",
    wins: [
      {
        lineId: "top",
        symbolId: "amber",
        positions: [
          [0, 0],
          [1, 0],
          [2, 0],
          [3, 0],
          [4, 0],
        ],
        amount: 2_000_000n,
      },
      {
        lineId: "bottom",
        symbolId: "amber",
        positions: [
          [0, 2],
          [1, 2],
          [2, 2],
        ],
        amount: 750_000n,
      },
    ],
  });
  expect(loss?.events[2]?.payload).toEqual({
    kind: "wins-evaluated",
    wins: [],
  });
  expect(
    win?.events.map(({ id, delta, runningTotal }) => [id, delta, runningTotal]),
  ).toEqual([
    ["win-start", 0n, 0n],
    ["win-grid", 0n, 0n],
    ["win-wins", 0n, 0n],
    ["win-top", 2_000_000n, 2_000_000n],
    ["win-bottom", 750_000n, 2_750_000n],
    ["win-complete", 0n, 2_750_000n],
  ]);
  expect(
    loss?.events.map(({ id, delta, runningTotal }) => [
      id,
      delta,
      runningTotal,
    ]),
  ).toEqual([
    ["loss-start", 0n, 0n],
    ["loss-grid", 0n, 0n],
    ["loss-wins", 0n, 0n],
    ["loss-complete", 0n, 0n],
  ]);
});

it.each<[string, string, (example: typeof vectors) => void]>([
  [
    "event kind",
    "unknown event kind",
    ({ rounds }) => {
      rounds[0]!.events[0]!.payload.kind = "unknown-event";
    },
  ],
  [
    "snapshot version",
    "unsupported version",
    ({ snapshot }) => {
      snapshot.version = 2;
    },
  ],
  [
    "evaluator version",
    "unsupported version",
    ({ snapshot }) => {
      snapshot.evaluatorVersion = 2;
    },
  ],
  [
    "definition version",
    "unsupported version",
    ({ snapshot }) => {
      snapshot.definition.version = 2;
    },
  ],
  [
    "round version",
    "unsupported version",
    ({ rounds }) => {
      rounds[0]!.version = 2;
    },
  ],
  [
    "dangling symbol",
    "invalid strip",
    ({ snapshot }) => {
      snapshot.definition.strips[0]![0] = "dangling";
    },
  ],
  [
    "fractional wager units",
    "invalid amount",
    ({ rounds }) => {
      rounds[0]!.wager = "1000000.1";
    },
  ],
  [
    "overflowing wager",
    "invalid amount",
    ({ rounds }) => {
      rounds[0]!.wager = "18446744073709551616";
    },
  ],
  [
    "wrong total wager",
    "invalid total wager",
    ({ rounds }) => {
      rounds[0]!.wager = "999999";
    },
  ],
  [
    "ledger total",
    "invalid event ledger",
    ({ rounds }) => {
      rounds[0]!.events[3]!.runningTotal = "1999999";
    },
  ],
  [
    "sequence",
    "invalid event ledger",
    ({ rounds }) => {
      rounds[0]!.events[3]!.sequence = 4;
    },
  ],
  [
    "mode path",
    "invalid event ledger",
    ({ rounds }) => {
      rounds[0]!.events[3]!.modePath = ["feature"];
    },
  ],
  [
    "duplicate ID",
    "invalid event IDs",
    ({ rounds }) => {
      rounds[0]!.events[3]!.id = "win-start";
    },
  ],
  [
    "award delta",
    "invalid award credit",
    ({ rounds }) => {
      rounds[0]!.events[3]!.delta = "1999999";
    },
  ],
  [
    "cyclic reveal",
    "grid disagrees",
    ({ rounds }) => {
      rounds[0]!.events[1]!.payload.columns![0]![2] = "blue";
    },
  ],
  [
    "winning position",
    "invalid winning positions",
    ({ rounds }) => {
      rounds[0]!.events[2]!.payload.wins![0]!.positions[3]![1] = 1;
    },
  ],
])("rejects invalid %s", (_name, message, mutate) => {
  const example = structuredClone(vectors);
  mutate(example);
  expect(() => read(example)).toThrow(message);
});

it("rejects numeric wager values at the wire boundary", () => {
  const snapshot = readSnapshot(vectors.snapshot);
  expect(() =>
    readRound({ ...vectors.rounds[0], wager: 1_000_000 }, snapshot),
  ).toThrow("invalid amount");
});

it("rejects a missing win even when the remaining ledger balances", () => {
  const example = structuredClone(vectors);
  const events = example.rounds[0]!.events;
  events[2]!.payload.wins!.pop();
  events.splice(4, 1);
  events[4]!.sequence = 4;
  events[4]!.runningTotal = "2000000";
  expect(() => read(example)).toThrow("missing or unexpected line win");
});

it("rejects unknown fields on marker events", () => {
  const snapshot = readSnapshot(vectors.snapshot);
  const round = vectors.rounds[0]!;
  const [start, ...remaining] = round.events;
  expect(() =>
    readRound(
      {
        ...round,
        events: [
          { ...start, payload: { kind: "round-started", version: 2 } },
          ...remaining,
        ],
      },
      snapshot,
    ),
  ).toThrow("unexpected or missing field");
});
