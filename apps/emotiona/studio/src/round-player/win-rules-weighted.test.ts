import { expect, it } from "vitest";
import weighted from "../../../../../libs/emotiona/contract/tests/fixtures/independent-lines.json";
import { resolveLines } from "../round-contract/resolution";
import { projectFrame } from "./frame";
import { readPlayback } from "./source";

it("plays v4 awards on a weighted reveal and checks the source event order", async () => {
  const common = {
    direction: "left-to-right",
    priority: 0,
    exclusive: false,
    overlap: true,
    within: "highest-per-path",
  };
  const authoring = {
    ...weighted.authoring,
    evaluatorVersion: 4,
    winRules: {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [
        {
          ...common,
          id: "line",
          kind: "line",
          minimum: 1,
          symbols: [],
          awards: [],
        },
        {
          ...common,
          id: "scatter",
          kind: "scatter",
          minimum: 3,
          symbols: ["b"],
          awards: [{ count: 3, amount: "5000000" }],
        },
      ],
    },
  };
  const identity = await resolveLines(JSON.stringify(authoring));
  expect(identity.mathHash).toBe(
    "896b2db16ac3014168ca6aa390305904a7356a84f000adb83b752ee1189b895d",
  );
  const candidates = [
    {
      ruleId: "line",
      lineId: "middle",
      symbolId: "a",
      positions: [[0, 1]],
      amount: "1000000",
    },
    {
      ruleId: "line",
      lineId: "top",
      symbolId: "a",
      positions: [[0, 0]],
      amount: "1000000",
    },
    {
      ruleId: "scatter",
      lineId: null,
      symbolId: "b",
      positions: [
        [1, 0],
        [1, 1],
        [1, 2],
      ],
      amount: "5000000",
    },
  ].map((award, index) => ({
    ...award,
    id: "win-" + index,
    base: award.amount,
    multiplier: "1",
    bonuses: [],
    disposition: "accepted",
  }));
  let total = 0n;
  const events = [
    { kind: "round-started" },
    { kind: "spin-started" },
    ...weighted.zeroSeedTickets.map((value, cell) => ({
      kind: "drawn",
      id: "cell-" + Math.floor(cell / 3) + "-" + (cell % 3),
      bound: 3,
      value,
      rejected: 0,
    })),
    { kind: "cells-revealed", columns: weighted.zeroSeedColumns },
    { kind: "win-rules-evaluated", candidates },
    ...candidates.map(({ id, amount }) => ({
      kind: "award-applied",
      id,
      requested: amount,
    })),
    { kind: "round-completed", reason: "hard-cap" },
  ].map((payload, sequence) => {
    const delta =
      "requested" in payload && payload.requested ? payload.requested : "0";
    total += BigInt(delta);
    return {
      payload,
      sequence,
      modePath: ["child"],
      delta,
      runningTotal: total.toString(),
    };
  });
  const source = {
    kind: "selected",
    protocol: "seeded-v1",
    round: {
      version: 1,
      streamVersion: 1,
      evaluatorVersion: 4,
      snapshotId: identity.mathHash,
      seed: Array.from({ length: 32 }, () => 0),
      wager: "1000000",
      total: "7000000",
      rules: { stepLimit: 4096, cap: "7000000" },
      events,
    },
  } as const;
  const playback = readPlayback(source);
  const credit = playback.events[21];
  if (!credit) throw new Error("Missing scatter credit.");
  const frame = projectFrame(playback, credit);
  expect(frame.grid).toEqual({
    kind: "cells-revealed",
    columns: weighted.zeroSeedColumns,
  });
  expect([...frame.positions]).toEqual(["1,0", "1,1", "1,2"]);
  const mixed = {
    ...source.round,
    events: events.map((event) =>
      event.sequence === 17
        ? {
            ...event,
            payload: {
              kind: "grid-revealed",
              columns: weighted.zeroSeedColumns,
              stops: [0, 0, 0, 0, 0],
            },
          }
        : event,
    ),
  };
  expect(() => readPlayback({ ...source, round: mixed })).toThrow(
    /cyclic Win Rules ledger/u,
  );
});
