import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import fixture from "../../../../../libs/emotiona/contract/tests/fixtures/independent-lines.json";
import { resolveLines } from "./resolution";
import { readSeededLedger } from "./seeded";
import { readPlayback } from "../round-player/source";
import { projectFrame } from "../round-player/frame";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => vi.unstubAllGlobals());

test("shares the weighted Lines identity with Rust and ignores inherited inactive strips", async () => {
  const authoring = structuredClone(fixture.authoring);
  const weighted = await resolveLines(JSON.stringify(authoring));
  expect(weighted.mathHash).toBe(fixture.mathHash);
  expect(weighted.snapshot.definition.independentWeights).toEqual([
    ["a", 2],
    ["b", 1],
  ]);
  expect(
    weighted.snapshot.definition.strips.every((strip) => strip.length === 0),
  ).toBe(true);
  const base = authoring.modes[0];
  const child = authoring.modes[1];
  if (!base || !child) throw new Error("Invalid independent Lines fixture.");
  base.strips = [["b"], ["b"], ["b"], ["b"], ["b"]];
  child.independentWeights = [
    ["a", 4],
    ["b", 2],
  ];
  expect((await resolveLines(JSON.stringify(authoring))).mathHash).toBe(
    fixture.mathHash,
  );
  child.strips = base.strips;
  await expect(resolveLines(JSON.stringify(authoring))).rejects.toThrow(
    "mixed Lines sources",
  );
  delete child.independentWeights;
  await expect(resolveLines(JSON.stringify(authoring))).rejects.toThrow(
    "unsupported version",
  );
  authoring.evaluatorVersion = 1;
  expect((await resolveLines(JSON.stringify(authoring))).mathHash).not.toBe(
    fixture.mathHash,
  );
});

test("plays the independent reveal without stops and rejects mixed seeded ledgers", () => {
  const ledger = {
    version: 1,
    evaluatorVersion: 3,
    streamVersion: 1,
    snapshotId: fixture.mathHash,
    seed: Array.from({ length: 32 }, () => 0),
    wager: "1000000",
    total: "2000000",
    rules: { stepLimit: 4096, cap: null },
    events: [
      { kind: "round-started" },
      { kind: "spin-started" },
      ...fixture.zeroSeedTickets.map((value, cell) => ({
        kind: "drawn",
        id: `cell-${Math.floor(cell / 3)}-${cell % 3}`,
        bound: 3,
        value,
        rejected: 0,
      })),
      { kind: "cells-revealed", columns: fixture.zeroSeedColumns },
      { kind: "award-applied", id: "middle", requested: "1000000" },
      { kind: "award-applied", id: "top", requested: "1000000" },
      { kind: "round-completed", reason: "finished" },
    ].map((payload, sequence) => ({
      payload,
      sequence,
      modePath: ["child"],
      delta: payload.kind === "award-applied" ? "1000000" : "0",
      runningTotal:
        sequence < 18 ? "0" : sequence === 18 ? "1000000" : "2000000",
    })),
  };
  const playback = readPlayback({
    kind: "natural",
    protocol: "seeded-v1",
    round: ledger,
  });
  const reveal = playback.events[17];
  if (!reveal) throw new Error("Missing reveal in weighted ledger.");
  expect(projectFrame(playback, reveal).grid).toEqual({
    kind: "cells-revealed",
    columns: fixture.zeroSeedColumns,
  });
  expect(() => readSeededLedger({ ...ledger, evaluatorVersion: 1 })).toThrow(
    "grid source",
  );
  const mixed = {
    ...ledger,
    events: ledger.events.map((event, index) =>
      index === 17
        ? {
            ...event,
            payload: {
              kind: "grid-revealed",
              columns: fixture.zeroSeedColumns,
              stops: [0, 0, 0, 0, 0],
            },
          }
        : event,
    ),
  };
  expect(() => readSeededLedger(mixed)).toThrow("independent cell ledger");
});
