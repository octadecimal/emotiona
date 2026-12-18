import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { composedEvaluatorVersion, maxComposedSteps } from "./composed";
import { resolveLines } from "./resolution";
import { readSeededRound } from "./seeded";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => vi.unstubAllGlobals());

function baseWinRules() {
  return {
    between: "sum",
    stack: "highest",
    wilds: [],
    multipliers: [],
    rules: [
      {
        id: "paylines",
        kind: "line",
        direction: "left-to-right",
        minimum: 3,
        priority: 10,
        exclusive: false,
        overlap: true,
        within: "highest-per-path",
        symbols: [],
        awards: [],
      },
    ],
  };
}

function composed5x3Draft() {
  return {
    version: 1,
    evaluatorVersion: composedEvaluatorVersion,
    streamVersion: 1,
    id: "composed-demo",
    modeId: "base",
    dimensions: { reels: 5, rows: 3 },
    modes: [
      {
        id: "base",
        symbols: ["a", "b", "coin", "star"],
        strips: [
          ["a", "b", "coin", "star"],
          ["a", "b", "coin", "star"],
          ["a", "b", "coin", "star"],
          ["a", "b", "coin", "star"],
          ["a", "b", "coin", "star"],
        ],
        lines: [
          { id: "mid", rows: [1, 1, 1, 1, 1] },
          { id: "top", rows: [0, 0, 0, 0, 0] },
        ],
        awards: [
          { symbolId: "a", count: 3, amount: ["1"], quantize: "exact" },
          { symbolId: "b", count: 3, amount: ["2"], quantize: "exact" },
        ],
        winRules: baseWinRules(),
        gridEffects: {
          repeat: "cascade",
          limit: 3,
          refill: [
            ["a", 4],
            ["b", 3],
            ["coin", 2],
            ["star", 1],
          ],
          actions: [
            {
              id: "spin-hold",
              kind: "hold",
              select: { kind: "symbol", id: "star" },
              scope: "spin",
            },
          ],
        },
      },
      {
        id: "free-spins",
        parent: "base",
        strips: [
          ["a", "a", "star"],
          ["a", "a", "star"],
          ["a", "a", "star"],
          ["a", "b", "star"],
          ["a", "b", "star"],
        ],
        awards: [
          { symbolId: "a", count: 3, amount: ["2"], quantize: "exact" },
          { symbolId: "b", count: 3, amount: ["4"], quantize: "exact" },
        ],
        gridEffects: null,
      },
      {
        id: "hold-spin",
        parent: "base",
        independentWeights: [
          ["a", 7],
          ["coin", 3],
        ],
        lines: [
          { id: "mid", rows: [1, 1, 1, 1, 1] },
          { id: "top", rows: [0, 0, 0, 0, 0] },
        ],
        winRules: baseWinRules(),
        gridEffects: {
          repeat: "none",
          limit: 0,
          actions: [
            {
              id: "lock-coins",
              kind: "lock",
              select: { kind: "symbol", id: "coin" },
              values: [
                ["1000000", 3],
                ["5000000", 1],
              ],
            },
          ],
        },
      },
    ],
    features: [
      {
        modeId: "free-spins",
        priority: 100,
        trigger: {
          symbolId: "star",
          from: ["base"],
          entryThreshold: 3,
          timing: "settled",
        },
        behavior: {
          kind: "additive",
          initialSpins: 8,
          retriggerThreshold: 3,
          retriggerSpins: 4,
          multiplier: {
            initial: 1,
            increment: 1,
            stepOn: "spin",
            resetPerSpin: false,
            multiplyCoins: false,
          },
        },
      },
      {
        modeId: "hold-spin",
        priority: 50,
        trigger: {
          symbolId: "coin",
          from: ["base"],
          entryThreshold: 6,
          timing: "settled",
        },
        behavior: {
          kind: "reset",
          initialSpins: 3,
          carryTriggerHolds: true,
          fullGridBonus: "50000000",
          multiplier: {
            initial: 1,
            increment: 0,
            stepOn: "spin",
            resetPerSpin: false,
            multiplyCoins: true,
          },
        },
      },
    ],
    maximumReturnPolicy: { version: 1, kind: "capped-continuation" },
  };
}

function composed6x4WaysDraft() {
  return {
    version: 1,
    evaluatorVersion: composedEvaluatorVersion,
    streamVersion: 1,
    id: "composed-6x4",
    modeId: "base",
    dimensions: { reels: 6, rows: 4 },
    layout: {
      heights: [4, 4, 4, 4, 4, 4],
      inactive: [
        [0, 3],
        [5, 0],
      ],
    },
    modes: [
      {
        id: "base",
        symbols: ["a", "b", "sc", "w"],
        strips: [
          ["a", "b", "sc", "w"],
          ["a", "b", "sc", "w"],
          ["a", "b", "sc", "w"],
          ["a", "b", "sc", "w"],
          ["a", "b", "sc", "w"],
          ["a", "b", "sc", "w"],
        ],
        lines: [],
        awards: [],
        winRules: {
          between: "sum",
          stack: "product",
          wilds: [{ symbolId: "w", excludes: ["sc"], ownPay: false }],
          multipliers: [{ symbolId: "w", factor: 2, scope: "substitution" }],
          rules: [
            {
              id: "ways-6x4",
              kind: "ways",
              direction: "left-to-right",
              minimum: 3,
              priority: 20,
              exclusive: false,
              overlap: true,
              within: "sum",
              symbols: ["a", "b"],
              awards: [
                { count: 3, amount: "500000" },
                { count: 6, amount: "2000000" },
              ],
            },
            {
              id: "clusters",
              kind: "cluster",
              direction: "left-to-right",
              minimum: 5,
              priority: 10,
              exclusive: false,
              overlap: true,
              within: "highest-per-path",
              symbols: ["b"],
              adjacency: "orthogonal",
              awards: [{ count: 5, amount: "1500000" }],
            },
          ],
        },
      },
      {
        id: "bonus",
        parent: "base",
        independentWeights: [
          ["a", 4],
          ["b", 4],
          ["sc", 1],
          ["w", 1],
        ],
      },
    ],
    features: [
      {
        modeId: "bonus",
        priority: 10,
        trigger: {
          symbolId: "sc",
          from: ["base"],
          entryThreshold: 3,
          timing: "initial",
        },
        behavior: {
          kind: "additive",
          initialSpins: 6,
          retriggerThreshold: 3,
          retriggerSpins: 3,
          multiplier: {
            initial: 2,
            increment: 1,
            stepOn: "cascade",
            resetPerSpin: true,
            multiplyCoins: false,
          },
        },
      },
    ],
  };
}

it("matches Rust canonical bytes and mathHash for 5x3 and 6x4 v8 drafts", async () => {
  const r5 = await resolveLines(JSON.stringify(composed5x3Draft()));
  expect(r5.snapshot.evaluatorVersion).toBe(composedEvaluatorVersion);
  expect(r5.mathHash).toBe(
    "deff994b9ea37041ce88420b449ec6b6bf7d30636205cb76f8e240bf502df7fe",
  );

  // Explicit scope: "feature" on lock produces the exact same canonical mathHash.
  const withExplicitLockScope = composed5x3Draft();
  (
    withExplicitLockScope.modes[2]?.gridEffects?.actions[0] as {
      scope?: string;
    }
  ).scope = "feature";
  const r5ExplicitLock = await resolveLines(
    JSON.stringify(withExplicitLockScope),
  );
  expect(r5ExplicitLock.mathHash).toBe(r5.mathHash);

  // Omitting spin scope on hold produces the exact same canonical mathHash.
  const withoutSpinScope = composed5x3Draft();
  delete (
    withoutSpinScope.modes[0]?.gridEffects?.actions[0] as { scope?: string }
  ).scope;
  const r5NoScope = await resolveLines(JSON.stringify(withoutSpinScope));
  expect(r5NoScope.mathHash).toBe(r5.mathHash);

  const r6 = await resolveLines(JSON.stringify(composed6x4WaysDraft()));
  expect(r6.snapshot.evaluatorVersion).toBe(composedEvaluatorVersion);
  expect(r6.mathHash).toBe(
    "40dc2e7c90f8c6a0f162eab957e528afec00ff33779454304b7a84e4b0d118b0",
  );
});

it("enforces v8 validation rules and 1 MiB vs 256 KiB byte limits", async () => {
  const invalidDims = {
    ...composed5x3Draft(),
    dimensions: { reels: 9, rows: 3 },
  };
  await expect(resolveLines(JSON.stringify(invalidDims))).rejects.toThrow(
    "invalid grid dimensions",
  );

  const baseFeatureHold = composed5x3Draft();
  (
    baseFeatureHold.modes[0]!.gridEffects!.actions[0] as { scope: string }
  ).scope = "feature";
  await expect(resolveLines(JSON.stringify(baseFeatureHold))).rejects.toThrow(
    "Base mode cannot use feature-scoped holds or lock actions",
  );

  const carryAccumulated = composed5x3Draft();
  carryAccumulated.features[1]!.trigger.timing = "accumulated";
  await expect(resolveLines(JSON.stringify(carryAccumulated))).rejects.toThrow(
    "carryTriggerHolds cannot use accumulated trigger timing",
  );

  const spinReset = composed5x3Draft();
  spinReset.features[0]!.behavior.multiplier.resetPerSpin = true;
  await expect(resolveLines(JSON.stringify(spinReset))).rejects.toThrow(
    "Spin-stepped multipliers cannot reset per spin",
  );

  const lockSpinScope = composed5x3Draft();
  (
    lockSpinScope.modes[2]!.gridEffects!.actions[0] as { scope?: string }
  ).scope = "spin";
  await expect(resolveLines(JSON.stringify(lockSpinScope))).rejects.toThrow(
    "lock actions require feature scope",
  );

  const extraLock = composed5x3Draft();
  extraLock.modes[2]!.gridEffects!.actions.push({
    id: "extra-lock",
    kind: "lock",
    select: { kind: "symbol", id: "a" },
    values: [["1000000", 1]],
    scope: "feature",
  });
  await expect(resolveLines(JSON.stringify(extraLock))).rejects.toThrow(
    "exactly one lock action",
  );

  const overflow6x4 = composed6x4WaysDraft();
  overflow6x4.modes[0]!.winRules!.multipliers = [
    { symbolId: "w", factor: 16, scope: "grid" },
  ];
  await expect(resolveLines(JSON.stringify(overflow6x4))).rejects.toThrow(
    "exceed",
  );

  // > 256 KiB draft succeeds for v8 and fails for v1.
  const symbols = Array.from(
    { length: 10 },
    (_, i) => `sym_${String(i).padStart(2, "0")}_${String(i).padStart(4, "0")}`,
  );
  const strip = Array.from({ length: 4096 }, (_, i) => symbols[i % 10]!);
  const strips = [strip, strip, strip, strip, strip];
  const v8Large = JSON.stringify({
    version: 1,
    evaluatorVersion: composedEvaluatorVersion,
    streamVersion: 1,
    id: "large-v8",
    modeId: "base",
    dimensions: { reels: 5, rows: 3 },
    modes: [
      {
        id: "base",
        symbols,
        strips,
        lines: [{ id: "mid", rows: [1, 1, 1, 1, 1] }],
        awards: [
          { symbolId: symbols[0], count: 3, amount: ["1"], quantize: "exact" },
        ],
        winRules: baseWinRules(),
      },
    ],
  });
  expect(v8Large.length).toBeGreaterThan(256 * 1024);
  await expect(resolveLines(v8Large)).resolves.toMatchObject({
    snapshot: { evaluatorVersion: composedEvaluatorVersion },
  });

  const v1Large = JSON.stringify({
    version: 1,
    evaluatorVersion: 1,
    streamVersion: 1,
    id: "large-v1",
    modeId: "base",
    modes: [
      {
        id: "base",
        symbols,
        strips,
        lines: [{ id: "mid", rows: [1, 1, 1, 1, 1] }],
        awards: [
          { symbolId: symbols[0], count: 3, amount: ["1"], quantize: "exact" },
        ],
      },
    ],
  });
  expect(v1Large.length).toBeGreaterThan(256 * 1024);
  await expect(resolveLines(v1Large)).rejects.toThrow(
    "draft exceeds byte limit",
  );
});

it("validates self-contained v8 6x4 seeded rounds with carry-lock, heldCells, lockedValues, and collapsed ways", () => {
  const empty6x4 = Array.from({ length: 6 }, () => [null, null, null, null]);
  const baseGrid = Array.from({ length: 6 }, () => ["a", "a", "a", "coin"]);
  const carryAfter = Array.from({ length: 6 }, (_, c) =>
    c === 0 ? [null, null, null, "coin"] : [null, null, null, null],
  );
  const round = {
    version: 1,
    streamVersion: 1,
    evaluatorVersion: composedEvaluatorVersion,
    dimensions: { reels: 6, rows: 4 },
    snapshotId: "a".repeat(64),
    seed: Array.from({ length: 32 }, (_, i) => i),
    wager: "1000000",
    rules: { stepLimit: maxComposedSteps, cap: null },
    total: "6000000",
    events: [
      {
        sequence: 0,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "round-started", dimensions: { reels: 6, rows: 4 } },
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
          kind: "grid-revealed",
          stops: [0, 0, 0, 0, 0, 0],
          columns: baseGrid,
        },
      },
      {
        sequence: 3,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "win-rules-evaluated",
          candidates: [
            {
              id: "win-0",
              ruleId: "ways",
              lineId: null,
              symbolId: "a",
              positions: [
                [0, 0],
                [1, 0],
                [2, 0],
              ],
              base: "1000000",
              bonuses: [],
              multiplier: "5",
              amount: "5000000",
              disposition: "accepted",
              ways: 5,
            },
          ],
        },
      },
      {
        sequence: 4,
        modePath: ["base"],
        delta: "5000000",
        runningTotal: "5000000",
        payload: { kind: "award-applied", id: "win-0", requested: "5000000" },
      },
      {
        sequence: 5,
        modePath: ["base", "hold-spin"],
        delta: "0",
        runningTotal: "5000000",
        payload: { kind: "feature-entered" },
      },
      {
        sequence: 6,
        modePath: ["base", "hold-spin"],
        delta: "0",
        runningTotal: "5000000",
        payload: {
          kind: "grid-transformed",
          operation: "carry-lock",
          action: "carry-lock",
          before: empty6x4,
          after: carryAfter,
          positions: [[0, 3]],
          held: [[0, 3]],
          heldCells: [{ position: [0, 3], scope: "feature" }],
          lockedValues: [[[0, 3], "1000000"]],
          drawSequences: [],
          collected: "0",
        },
      },
      {
        sequence: 7,
        modePath: ["base", "hold-spin"],
        delta: "1000000",
        runningTotal: "6000000",
        payload: {
          kind: "award-applied",
          id: "feat-5-lock-0-3",
          requested: "1000000",
        },
      },
      {
        sequence: 8,
        modePath: ["base", "hold-spin"],
        delta: "0",
        runningTotal: "6000000",
        payload: { kind: "feature-exited" },
      },
      {
        sequence: 9,
        modePath: ["base"],
        delta: "0",
        runningTotal: "6000000",
        payload: { kind: "round-completed", reason: "finished" },
      },
    ],
  };

  const parsed = readSeededRound(round);
  expect(parsed.dimensions).toEqual({ reels: 6, rows: 4 });
  expect(parsed.events).toHaveLength(10);

  // Reject v8 round missing dimensions in envelope or mismatched in round-started.
  const missingDims = { ...round };
  delete (missingDims as { dimensions?: unknown }).dimensions;
  expect(() => readSeededRound(missingDims)).toThrow("dimensions");

  const mismatchedDims = structuredClone(round);
  (mismatchedDims.events[0]!.payload as { dimensions: unknown }).dimensions = {
    reels: 5,
    rows: 3,
  };
  expect(() => readSeededRound(mismatchedDims)).toThrow("dimensions");
});

it("validates v8 feature variable-set text counter-mode and scoped spin/feature holds", () => {
  const grid = Array.from({ length: 5 }, () => ["a", "w", null]);
  const round = {
    version: 1,
    streamVersion: 1,
    evaluatorVersion: composedEvaluatorVersion,
    dimensions: { reels: 5, rows: 3 },
    snapshotId: "b".repeat(64),
    seed: Array.from({ length: 32 }, (_, i) => i),
    wager: "1000000",
    rules: { stepLimit: maxComposedSteps, cap: "10000000" },
    total: "2000000",
    events: [
      {
        sequence: 0,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "round-started", dimensions: { reels: 5, rows: 3 } },
      },
      {
        sequence: 1,
        modePath: ["base", "free-spins"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "feature-entered" },
      },
      {
        sequence: 2,
        modePath: ["base", "free-spins"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "variable-set",
          scope: "feature",
          id: "spins-remaining",
          previous: null,
          value: { type: "counter", value: 1 },
        },
      },
      {
        sequence: 3,
        modePath: ["base", "free-spins"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "variable-set",
          scope: "feature",
          id: "counter-mode",
          previous: null,
          value: { type: "text", value: "additive" },
        },
      },
      {
        sequence: 4,
        modePath: ["base", "free-spins"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "variable-set",
          scope: "feature",
          id: "next-multiplier",
          previous: null,
          value: { type: "counter", value: 2 },
        },
      },
      {
        sequence: 5,
        modePath: ["base", "free-spins"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "variable-set",
          scope: "feature",
          id: "current-multiplier",
          previous: null,
          value: { type: "counter", value: 2 },
        },
      },
      {
        sequence: 6,
        modePath: ["base", "free-spins"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "spin-started" },
      },
      {
        sequence: 7,
        modePath: ["base", "free-spins"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "cells-revealed",
          columns: grid,
          heldCells: [{ position: [1, 1], scope: "feature" }],
        },
      },
      {
        sequence: 8,
        modePath: ["base", "free-spins"],
        delta: "2000000",
        runningTotal: "2000000",
        payload: {
          kind: "award-applied",
          id: "grid-7.win-0",
          requested: "2000000",
        },
      },
      {
        sequence: 9,
        modePath: ["base", "free-spins"],
        delta: "0",
        runningTotal: "2000000",
        payload: { kind: "feature-exited" },
      },
      {
        sequence: 10,
        modePath: ["base"],
        delta: "0",
        runningTotal: "2000000",
        payload: { kind: "round-completed", reason: "finished" },
      },
    ],
  };

  const parsed = readSeededRound(round);
  expect(parsed.dimensions).toEqual({ reels: 5, rows: 3 });
  expect(parsed.events[3]?.payload).toEqual({
    kind: "variable-set",
    scope: "feature",
    id: "counter-mode",
    previous: null,
    value: { type: "text", value: "additive" },
  });
});

it("validates real Rust-emitted v8 Hold & Spin full and hard-cap JSON rounds", () => {
  const fullRound: unknown = JSON.parse(
    '{"dimensions":{"reels":2,"rows":2},"evaluatorVersion":8,"events":[{"delta":"0","modePath":["base"],"payload":{"dimensions":{"reels":2,"rows":2},"kind":"round-started"},"runningTotal":"0","sequence":0},{"delta":"0","modePath":["base"],"payload":{"kind":"spin-started"},"runningTotal":"0","sequence":1},{"delta":"0","modePath":["base"],"payload":{"bound":1,"id":"reel-0","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":2},{"delta":"0","modePath":["base"],"payload":{"bound":1,"id":"reel-1","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":3},{"delta":"0","modePath":["base"],"payload":{"columns":[["coin","coin"],["a","a"]],"kind":"grid-revealed","stops":[0,0]},"runningTotal":"0","sequence":4},{"delta":"0","modePath":["base"],"payload":{"candidates":[],"kind":"win-rules-evaluated"},"runningTotal":"0","sequence":5},{"delta":"0","modePath":["base","hold-spin"],"payload":{"kind":"feature-entered"},"runningTotal":"0","sequence":6},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"spins-remaining","kind":"variable-set","previous":null,"scope":"feature","value":{"type":"counter","value":3}},"runningTotal":"0","sequence":7},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"counter-mode","kind":"variable-set","previous":null,"scope":"feature","value":{"type":"text","value":"reset"}},"runningTotal":"0","sequence":8},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"next-multiplier","kind":"variable-set","previous":null,"scope":"feature","value":{"type":"counter","value":1}},"runningTotal":"0","sequence":9},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"current-multiplier","kind":"variable-set","previous":null,"scope":"feature","value":{"type":"counter","value":1}},"runningTotal":"0","sequence":10},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"carry-6-0-0","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":11},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"carry-6-0-1","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":12},{"delta":"0","modePath":["base","hold-spin"],"payload":{"action":"carry-lock","after":[["coin","coin"],[null,null]],"before":[[null,null],[null,null]],"collected":"0","drawSequences":[11,12],"held":[[0,0],[0,1]],"heldCells":[{"position":[0,0],"scope":"feature"},{"position":[0,1],"scope":"feature"}],"kind":"grid-transformed","lockedValues":[[[0,0],"2000000"],[[0,1],"2000000"]],"operation":"carry-lock","positions":[[0,0],[0,1]]},"runningTotal":"0","sequence":13},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"spins-remaining","kind":"variable-set","previous":{"type":"counter","value":3},"scope":"feature","value":{"type":"counter","value":2}},"runningTotal":"0","sequence":14},{"delta":"0","modePath":["base","hold-spin"],"payload":{"kind":"spin-started"},"runningTotal":"0","sequence":15},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"reel-0","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":16},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"reel-1","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":17},{"delta":"0","modePath":["base","hold-spin"],"payload":{"columns":[["coin","coin"],["coin","coin"]],"heldCells":[{"position":[0,0],"scope":"feature"},{"position":[0,1],"scope":"feature"}],"kind":"grid-revealed","lockedValues":[[[0,0],"2000000"],[[0,1],"2000000"]],"stops":[0,0]},"runningTotal":"0","sequence":18},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"grid-19-1-0","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":19},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"grid-20-1-1","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":20},{"delta":"0","modePath":["base","hold-spin"],"payload":{"action":"lock-coins","after":[["coin","coin"],["coin","coin"]],"before":[["coin","coin"],["coin","coin"]],"collected":"0","drawSequences":[19,20],"held":[[0,0],[0,1],[1,0],[1,1]],"heldCells":[{"position":[0,0],"scope":"feature"},{"position":[0,1],"scope":"feature"},{"position":[1,0],"scope":"feature"},{"position":[1,1],"scope":"feature"}],"kind":"grid-transformed","lockedValues":[[[0,0],"2000000"],[[0,1],"2000000"],[[1,0],"2000000"],[[1,1],"2000000"]],"operation":"lock","positions":[]},"runningTotal":"0","sequence":21},{"delta":"0","modePath":["base","hold-spin"],"payload":{"candidates":[],"kind":"win-rules-evaluated"},"runningTotal":"0","sequence":22},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"spins-remaining","kind":"variable-set","previous":{"type":"counter","value":2},"scope":"feature","value":{"type":"counter","value":0}},"runningTotal":"0","sequence":23},{"delta":"5000000","modePath":["base","hold-spin"],"payload":{"id":"feat-6-full-grid","kind":"award-applied","requested":"5000000"},"runningTotal":"5000000","sequence":24},{"delta":"2000000","modePath":["base","hold-spin"],"payload":{"id":"feat-6-lock-0-0","kind":"award-applied","requested":"2000000"},"runningTotal":"7000000","sequence":25},{"delta":"2000000","modePath":["base","hold-spin"],"payload":{"id":"feat-6-lock-0-1","kind":"award-applied","requested":"2000000"},"runningTotal":"9000000","sequence":26},{"delta":"2000000","modePath":["base","hold-spin"],"payload":{"id":"feat-6-lock-1-0","kind":"award-applied","requested":"2000000"},"runningTotal":"11000000","sequence":27},{"delta":"2000000","modePath":["base","hold-spin"],"payload":{"id":"feat-6-lock-1-1","kind":"award-applied","requested":"2000000"},"runningTotal":"13000000","sequence":28},{"delta":"0","modePath":["base","hold-spin"],"payload":{"kind":"feature-exited"},"runningTotal":"13000000","sequence":29},{"delta":"0","modePath":["base"],"payload":{"kind":"round-completed","reason":"finished"},"runningTotal":"13000000","sequence":30}],"rules":{"cap":null,"stepLimit":16384},"seed":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"snapshotId":"a16a09621dd29003cd72a01ce81654f74e9633d94e5c8548460f759be0cdd39b","streamVersion":1,"total":"13000000","version":1,"wager":"1000000"}',
  );
  const parsedFull = readSeededRound(fullRound);
  expect(parsedFull.dimensions).toEqual({ reels: 2, rows: 2 });
  expect(parsedFull.events).toHaveLength(31);
  expect(parsedFull.events[8]?.payload).toEqual({
    kind: "variable-set",
    scope: "feature",
    id: "counter-mode",
    previous: null,
    value: { type: "text", value: "reset" },
  });
  expect(parsedFull.events[18]?.payload).toMatchObject({
    kind: "grid-revealed",
    heldCells: [
      { position: [0, 0], scope: "feature" },
      { position: [0, 1], scope: "feature" },
    ],
    lockedValues: [
      [[0, 0], 2_000_000n],
      [[0, 1], 2_000_000n],
    ],
  });
  expect(parsedFull.events[21]?.payload).toMatchObject({
    kind: "grid-transformed",
    operation: "lock",
    action: "lock-coins",
    lockedValues: [
      [[0, 0], 2_000_000n],
      [[0, 1], 2_000_000n],
      [[1, 0], 2_000_000n],
      [[1, 1], 2_000_000n],
    ],
  });

  const capRound: unknown = JSON.parse(
    '{"dimensions":{"reels":2,"rows":2},"evaluatorVersion":8,"events":[{"delta":"0","modePath":["base"],"payload":{"dimensions":{"reels":2,"rows":2},"kind":"round-started"},"runningTotal":"0","sequence":0},{"delta":"0","modePath":["base"],"payload":{"kind":"spin-started"},"runningTotal":"0","sequence":1},{"delta":"0","modePath":["base"],"payload":{"bound":1,"id":"reel-0","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":2},{"delta":"0","modePath":["base"],"payload":{"bound":1,"id":"reel-1","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":3},{"delta":"0","modePath":["base"],"payload":{"columns":[["coin","coin"],["a","a"]],"kind":"grid-revealed","stops":[0,0]},"runningTotal":"0","sequence":4},{"delta":"0","modePath":["base"],"payload":{"candidates":[],"kind":"win-rules-evaluated"},"runningTotal":"0","sequence":5},{"delta":"0","modePath":["base","hold-spin"],"payload":{"kind":"feature-entered"},"runningTotal":"0","sequence":6},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"spins-remaining","kind":"variable-set","previous":null,"scope":"feature","value":{"type":"counter","value":3}},"runningTotal":"0","sequence":7},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"counter-mode","kind":"variable-set","previous":null,"scope":"feature","value":{"type":"text","value":"reset"}},"runningTotal":"0","sequence":8},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"next-multiplier","kind":"variable-set","previous":null,"scope":"feature","value":{"type":"counter","value":1}},"runningTotal":"0","sequence":9},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"current-multiplier","kind":"variable-set","previous":null,"scope":"feature","value":{"type":"counter","value":1}},"runningTotal":"0","sequence":10},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"carry-6-0-0","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":11},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"carry-6-0-1","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":12},{"delta":"0","modePath":["base","hold-spin"],"payload":{"action":"carry-lock","after":[["coin","coin"],[null,null]],"before":[[null,null],[null,null]],"collected":"0","drawSequences":[11,12],"held":[[0,0],[0,1]],"heldCells":[{"position":[0,0],"scope":"feature"},{"position":[0,1],"scope":"feature"}],"kind":"grid-transformed","lockedValues":[[[0,0],"2000000"],[[0,1],"2000000"]],"operation":"carry-lock","positions":[[0,0],[0,1]]},"runningTotal":"0","sequence":13},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"spins-remaining","kind":"variable-set","previous":{"type":"counter","value":3},"scope":"feature","value":{"type":"counter","value":2}},"runningTotal":"0","sequence":14},{"delta":"0","modePath":["base","hold-spin"],"payload":{"kind":"spin-started"},"runningTotal":"0","sequence":15},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"reel-0","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":16},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"reel-1","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":17},{"delta":"0","modePath":["base","hold-spin"],"payload":{"columns":[["coin","coin"],["coin","coin"]],"heldCells":[{"position":[0,0],"scope":"feature"},{"position":[0,1],"scope":"feature"}],"kind":"grid-revealed","lockedValues":[[[0,0],"2000000"],[[0,1],"2000000"]],"stops":[0,0]},"runningTotal":"0","sequence":18},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"grid-19-1-0","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":19},{"delta":"0","modePath":["base","hold-spin"],"payload":{"bound":1,"id":"grid-20-1-1","kind":"drawn","rejected":0,"value":0},"runningTotal":"0","sequence":20},{"delta":"0","modePath":["base","hold-spin"],"payload":{"action":"lock-coins","after":[["coin","coin"],["coin","coin"]],"before":[["coin","coin"],["coin","coin"]],"collected":"0","drawSequences":[19,20],"held":[[0,0],[0,1],[1,0],[1,1]],"heldCells":[{"position":[0,0],"scope":"feature"},{"position":[0,1],"scope":"feature"},{"position":[1,0],"scope":"feature"},{"position":[1,1],"scope":"feature"}],"kind":"grid-transformed","lockedValues":[[[0,0],"2000000"],[[0,1],"2000000"],[[1,0],"2000000"],[[1,1],"2000000"]],"operation":"lock","positions":[]},"runningTotal":"0","sequence":21},{"delta":"0","modePath":["base","hold-spin"],"payload":{"candidates":[],"kind":"win-rules-evaluated"},"runningTotal":"0","sequence":22},{"delta":"0","modePath":["base","hold-spin"],"payload":{"id":"spins-remaining","kind":"variable-set","previous":{"type":"counter","value":2},"scope":"feature","value":{"type":"counter","value":0}},"runningTotal":"0","sequence":23},{"delta":"5000000","modePath":["base","hold-spin"],"payload":{"id":"feat-6-full-grid","kind":"award-applied","requested":"5000000"},"runningTotal":"5000000","sequence":24},{"delta":"2000000","modePath":["base","hold-spin"],"payload":{"id":"feat-6-lock-0-0","kind":"award-applied","requested":"2000000"},"runningTotal":"7000000","sequence":25},{"delta":"2000000","modePath":["base","hold-spin"],"payload":{"id":"feat-6-lock-0-1","kind":"award-applied","requested":"2000000"},"runningTotal":"9000000","sequence":26},{"delta":"1000000","modePath":["base","hold-spin"],"payload":{"id":"feat-6-lock-1-0","kind":"award-applied","requested":"2000000"},"runningTotal":"10000000","sequence":27},{"delta":"0","modePath":["base","hold-spin"],"payload":{"kind":"round-completed","reason":"hard-cap"},"runningTotal":"10000000","sequence":28}],"rules":{"cap":"10000000","stepLimit":16384},"seed":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"snapshotId":"a16a09621dd29003cd72a01ce81654f74e9633d94e5c8548460f759be0cdd39b","streamVersion":1,"total":"10000000","version":1,"wager":"1000000"}',
  );
  const parsedCap = readSeededRound(capRound);
  expect(parsedCap.dimensions).toEqual({ reels: 2, rows: 2 });
  expect(parsedCap.events.at(-1)?.payload).toEqual({
    kind: "round-completed",
    reason: "hard-cap",
  });
});
