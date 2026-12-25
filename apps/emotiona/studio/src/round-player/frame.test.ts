import { describe, expect, it } from "vitest";
import { projectFrame } from "./frame";
import { readPlayback } from "./source";

const digest = "a".repeat(64);
const seed = Array.from({ length: 32 }, (_, index) => index);

function makeGrid(reels: number, rows: number, fill: string | null) {
  return Array.from({ length: reels }, () =>
    Array.from({ length: rows }, () => fill),
  );
}

describe("projectFrame for Evaluator 8", () => {
  it("clears spin-scoped holds on reveal, preserves feature-scoped holds and lockedValues across spins, and clears them on FeatureExited (6x4)", () => {
    const reels = 6;
    const rows = 4;
    const baseGrid = makeGrid(reels, rows, "A");
    const emptyGrid = makeGrid(reels, rows, null);
    const carriedGrid = makeGrid(reels, rows, null);
    carriedGrid[0]![0] = "COIN";
    carriedGrid[5]![3] = "COIN";
    const spin1Grid = makeGrid(reels, rows, "A");
    spin1Grid[0]![0] = "COIN";
    spin1Grid[5]![3] = "COIN";
    spin1Grid[2]![1] = "COIN";
    const spin2Grid = makeGrid(reels, rows, "B");
    spin2Grid[0]![0] = "COIN";
    spin2Grid[5]![3] = "COIN";
    spin2Grid[2]![1] = "COIN";

    const round = {
      version: 1,
      streamVersion: 1,
      evaluatorVersion: 8,
      dimensions: { reels, rows },
      snapshotId: digest,
      seed,
      wager: "1000000",
      rules: { stepLimit: 16_384, cap: null },
      total: "16000000",
      events: [
        {
          sequence: 0,
          modePath: ["base"],
          delta: "0",
          runningTotal: "0",
          payload: { kind: "round-started", dimensions: { reels, rows } },
        },
        {
          sequence: 1,
          modePath: ["base"],
          delta: "0",
          runningTotal: "0",
          payload: { kind: "spin-started" },
        },
        {
          sequence: 2,
          modePath: ["base"],
          delta: "0",
          runningTotal: "0",
          payload: {
            kind: "cells-revealed",
            columns: baseGrid,
          },
        },
        // Base spin-scoped hold on [1, 1]
        {
          sequence: 3,
          modePath: ["base"],
          delta: "0",
          runningTotal: "0",
          payload: {
            kind: "grid-transformed",
            action: "sticky-spin",
            operation: "hold",
            before: baseGrid,
            after: baseGrid,
            positions: [],
            held: [[1, 1]],
            heldCells: [{ position: [1, 1], scope: "spin" }],
            drawSequences: [],
            collected: "0",
          },
        },
        // Enter Hold & Spin feature at sequence 4
        {
          sequence: 4,
          modePath: ["base", "hold-spin"],
          delta: "0",
          runningTotal: "0",
          payload: { kind: "feature-entered" },
        },
        {
          sequence: 5,
          modePath: ["base", "hold-spin"],
          delta: "0",
          runningTotal: "0",
          payload: {
            kind: "variable-set",
            scope: "feature",
            id: "counter-mode",
            previous: null,
            value: { type: "text", value: "reset" },
          },
        },
        // carry-lock locks [0, 0] and [5, 3] with feature scope
        {
          sequence: 6,
          modePath: ["base", "hold-spin"],
          delta: "0",
          runningTotal: "0",
          payload: {
            kind: "grid-transformed",
            action: "carry-lock",
            operation: "carry-lock",
            before: emptyGrid,
            after: carriedGrid,
            positions: [
              [0, 0],
              [5, 3],
            ],
            held: [
              [0, 0],
              [5, 3],
            ],
            heldCells: [
              { position: [0, 0], scope: "feature" },
              { position: [5, 3], scope: "feature" },
            ],
            lockedValues: [
              [[0, 0], "2000000"],
              [[5, 3], "3000000"],
            ],
            drawSequences: [],
            collected: "0",
          },
        },
        // Feature spin 1 reveal preserves feature holds + locked values and also applies a spin hold on [3, 2]
        {
          sequence: 7,
          modePath: ["base", "hold-spin"],
          delta: "0",
          runningTotal: "0",
          payload: { kind: "spin-started" },
        },
        {
          sequence: 8,
          modePath: ["base", "hold-spin"],
          delta: "0",
          runningTotal: "0",
          payload: {
            kind: "cells-revealed",
            columns: spin1Grid,
            heldCells: [
              { position: [0, 0], scope: "feature" },
              { position: [5, 3], scope: "feature" },
            ],
            lockedValues: [
              [[0, 0], "2000000"],
              [[5, 3], "3000000"],
            ],
          },
        },
        // Spin hold on [3, 2] + lock on [2, 1] (before == after, positions: [])
        {
          sequence: 9,
          modePath: ["base", "hold-spin"],
          delta: "0",
          runningTotal: "0",
          payload: {
            kind: "grid-transformed",
            action: "lock-coins",
            operation: "lock",
            before: spin1Grid,
            after: spin1Grid,
            positions: [],
            held: [
              [0, 0],
              [2, 1],
              [3, 2],
              [5, 3],
            ],
            heldCells: [
              { position: [0, 0], scope: "feature" },
              { position: [2, 1], scope: "feature" },
              { position: [3, 2], scope: "spin" },
              { position: [5, 3], scope: "feature" },
            ],
            lockedValues: [
              [[0, 0], "2000000"],
              [[2, 1], "1000000"],
              [[5, 3], "3000000"],
            ],
            drawSequences: [],
            collected: "0",
          },
        },
        // Feature spin 2 reveal: clears spin-scoped hold [3, 2] while preserving feature holds & lockedValues!
        {
          sequence: 10,
          modePath: ["base", "hold-spin"],
          delta: "0",
          runningTotal: "0",
          payload: { kind: "spin-started" },
        },
        {
          sequence: 11,
          modePath: ["base", "hold-spin"],
          delta: "0",
          runningTotal: "0",
          payload: {
            kind: "cells-revealed",
            columns: spin2Grid,
          },
        },
        // Settlement credits: fullGridBonus + deferred lock coins
        {
          sequence: 12,
          modePath: ["base", "hold-spin"],
          delta: "10000000",
          runningTotal: "10000000",
          payload: {
            kind: "award-applied",
            id: "feat-4-full-grid",
            requested: "10000000",
          },
        },
        {
          sequence: 13,
          modePath: ["base", "hold-spin"],
          delta: "2000000",
          runningTotal: "12000000",
          payload: {
            kind: "award-applied",
            id: "feat-4-lock-0-0",
            requested: "2000000",
          },
        },
        {
          sequence: 14,
          modePath: ["base", "hold-spin"],
          delta: "1000000",
          runningTotal: "13000000",
          payload: {
            kind: "award-applied",
            id: "feat-4-lock-2-1",
            requested: "1000000",
          },
        },
        {
          sequence: 15,
          modePath: ["base", "hold-spin"],
          delta: "3000000",
          runningTotal: "16000000",
          payload: {
            kind: "award-applied",
            id: "feat-4-lock-5-3",
            requested: "3000000",
          },
        },
        {
          sequence: 16,
          modePath: ["base", "hold-spin"],
          delta: "0",
          runningTotal: "16000000",
          payload: { kind: "feature-exited" },
        },
        {
          sequence: 17,
          modePath: ["base"],
          delta: "0",
          runningTotal: "16000000",
          payload: { kind: "round-completed", reason: "finished" },
        },
      ],
    };

    const playback = readPlayback({
      kind: "natural",
      protocol: "seeded-v1",
      round,
    });
    expect(playback.dimensions).toEqual({ reels: 6, rows: 4 });

    // After spin hold at seq 3
    const f3 = projectFrame(playback, playback.events[3]!);
    expect(f3.dimensions).toEqual({ reels: 6, rows: 4 });
    expect([...f3.spinHeld]).toEqual(["1,1"]);
    expect([...f3.featureHeld]).toEqual([]);

    // After carry-lock at seq 6
    const f6 = projectFrame(playback, playback.events[6]!);
    expect([...f6.featureHeld].sort()).toEqual(["0,0", "5,3"]);
    expect(f6.lockedValues.get("0,0")).toBe(2_000_000n);
    expect(f6.lockedValues.get("5,3")).toBe(3_000_000n);

    // After lock + spin hold at seq 9
    const f9 = projectFrame(playback, playback.events[9]!);
    expect([...f9.spinHeld]).toEqual(["3,2"]);
    expect([...f9.featureHeld].sort()).toEqual(["0,0", "2,1", "5,3"]);
    expect(f9.lockedValues.get("2,1")).toBe(1_000_000n);

    // Next reveal at seq 11 (without heldCells payload): spin hold [3,2] cleared, feature holds + lockedValues preserved
    const f11 = projectFrame(playback, playback.events[11]!);
    expect([...f11.spinHeld]).toEqual([]);
    expect([...f11.featureHeld].sort()).toEqual(["0,0", "2,1", "5,3"]);
    expect([...f11.held].sort()).toEqual(["0,0", "2,1", "5,3"]);
    expect(f11.lockedValues.size).toBe(3);

    // Highlight positions on full-grid bonus (seq 12) and lock coin credit (seq 14)
    const f12 = projectFrame(playback, playback.events[12]!);
    expect([...f12.positions].sort()).toEqual(["0,0", "2,1", "5,3"]);
    const f14 = projectFrame(playback, playback.events[14]!);
    expect([...f14.positions]).toEqual(["2,1"]);

    // FeatureExited at seq 16 clears feature holds and lockedValues
    const f16 = projectFrame(playback, playback.events[16]!);
    expect(f16.held.size).toBe(0);
    expect(f16.featureHeld.size).toBe(0);
    expect(f16.lockedValues.size).toBe(0);

    // RoundCompleted at seq 17 remains cleared
    const f17 = projectFrame(playback, playback.events[17]!);
    expect(f17.held.size).toBe(0);
    expect(f17.lockedValues.size).toBe(0);
  });
});
