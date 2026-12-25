import { expect, it } from "vitest";
import { comparisonIdentity } from "./comparison";

const hash = "1".repeat(64);
const cyclic = Array.from({ length: 5 }, () => ["A"]);
const independent = { independentWeights: [["A", 1]] };
const math = (evaluator: number, reels: unknown) => [
  "emotiona-lines-math",
  1,
  1,
  evaluator,
  1,
  "base",
  ["A"],
  reels,
  [],
  [],
];
const rules = (base: unknown) => ["emotiona-win-rules-math", 4, base, {}];
const freeSpins = (base: unknown, feature: unknown) => [
  "emotiona-free-spins-math",
  5,
  rules(base),
  feature,
  {},
];
const identity = (snapshot: unknown) =>
  comparisonIdentity({
    snapshot,
    snapshotHash: hash,
    planHash: hash,
    runHash: hash,
    revision: null,
    initialSettings: { seedPrefix: Array<number>(24).fill(0) },
    seedBudget: 64,
  });

it("retains the inner evaluator and reel model under the same Win Rules wrapper", () => {
  const a = identity(rules(math(4, cyclic)));
  const b = identity(rules(math(4, independent)));
  expect(a.execution).toMatchObject({
    winRules: 4,
    base: { evaluator: 4, reelModel: "Cyclic strips" },
  });
  expect(b.execution).toMatchObject({
    winRules: 4,
    base: { evaluator: 4, reelModel: "Independent cells" },
  });
  expect(a.execution).not.toEqual(b.execution);
  expect(a.execution).not.toEqual(identity(rules(math(6, cyclic))).execution);
});

it("tracks feature execution independently of the outer maximum return policy", () => {
  const base = math(4, cyclic);
  const wrapped = (feature: unknown) => [
    "emotiona-maximum-return-math",
    freeSpins(base, feature),
    { version: 1, kind: "pool-exclusion" },
  ];
  const a = identity(wrapped(math(1, cyclic)));
  const b = identity(wrapped(math(3, independent)));
  expect(a.limitPolicy).toBe("pool-exclusion");
  expect(a.execution).toMatchObject({
    freeSpins: { version: 5, math: { evaluator: 1 } },
  });
  expect(a.execution).not.toEqual(b.execution);
  expect(identity(wrapped(["unknown-feature"])).execution).toBeNull();
});

it("accepts 500,000-seed per-bucket budgets and rejects larger budgets", () => {
  const scaled = comparisonIdentity({
    snapshot: math(1, cyclic),
    snapshotHash: hash,
    planHash: hash,
    runHash: hash,
    revision: null,
    initialSettings: { seedPrefix: Array<number>(24).fill(0) },
    seedBudget: 500_000,
  });
  expect(scaled.budget).toBe(500_000);
  expect(() =>
    comparisonIdentity({
      snapshot: math(1, cyclic),
      snapshotHash: hash,
      planHash: hash,
      runHash: hash,
      revision: null,
      initialSettings: { seedPrefix: Array<number>(24).fill(0) },
      seedBudget: 500_001,
    }),
  ).toThrow("Studio received invalid generation evidence.");
});

it("extracts execution identity for Evaluator 8 composed snapshots", () => {
  const composed = [
    "emotiona-composed-math",
    8,
    1,
    { reels: 4, rows: 2 },
    null,
    ["base", ["A", "COIN"], independent, [], [], {}, null],
    [["hold-spin", { source: cyclic }]],
    [{ modeId: "hold-spin", behavior: { kind: "reset" } }],
  ];
  const result = identity(composed);
  expect(result.execution).toEqual({
    base: {
      snapshot: 1,
      definition: 1,
      evaluator: 8,
      stream: 1,
      mode: "base",
      reelModel: "Independent cells",
    },
    winRules: 8,
    freeSpins: null,
    composed: {
      dimensions: { reels: 4, rows: 2 },
      features: [
        { modeId: "hold-spin", kind: "reset", reelModel: "Cyclic strips" },
      ],
    },
  });
  expect(result.wager).toBe(1_000_000n);
  expect(result.wagerMode).toBeUndefined();

  const buyBonusMode = {
    kind: "buy-bonus" as const,
    id: "buy-hold-spin",
    cost: "80000000",
    featureModeId: "hold-spin",
  };
  const buyResult = identity([...composed, buyBonusMode]);
  expect(buyResult.wager).toBe(80_000_000n);
  expect(buyResult.wagerMode).toEqual(buyBonusMode);
  expect(buyResult.execution).toMatchObject({
    composed: {
      wagerMode: buyBonusMode,
    },
  });
  expect(identity([...composed, null]).execution).toBeNull();
});
