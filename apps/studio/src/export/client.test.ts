import { describe, expect, it } from "vitest";
import {
  readReadiness,
  requiredEventCapabilitiesForDefinition,
} from "./client";

const digest = "a".repeat(64);
const zero = { numerator: "0", denominator: "1" };
const readiness = {
  verifiedBlock: null,
  developmentBlock: null,
  revision: null,
  evaluatorVersion: 5,
  streamVersion: 1,
  mathHash: digest,
  planHash: digest,
  runHash: digest,
  checkpointSha256: digest,
  cap: "8000000",
  maximum: "5000000",
  coverageComplete: true,
  missingProbability: zero,
  missingPayouts: [],
  assignedRtp: zero,
  assignedHitRate: zero,
  plannedRtp: zero,
  plannedHitRate: zero,
  shortfalls: [],
  rounds: [[0, "5000000"]],
  roundCount: 1,
  definition: [],
  targets: {},
  samplePool: [],
  payoutWeights: [],
  developmentGaps: [],
  visualKitAvailable: false,
  visualKitAssetCount: 0,
};

describe("export readiness visual kit", () => {
  const ready = {
    ...readiness,
    requiredEventCapabilities: ["feature-transitions", "scoped-variables"],
  };

  it("decodes availability and the asset count", () => {
    expect(readReadiness(ready)).toMatchObject({
      visualKitAvailable: false,
      visualKitAssetCount: 0,
    });
    expect(
      readReadiness({
        ...ready,
        visualKitAvailable: true,
        visualKitAssetCount: 4,
      }),
    ).toMatchObject({ visualKitAvailable: true, visualKitAssetCount: 4 });
  });

  it.each([
    { visualKitAvailable: undefined },
    { visualKitAvailable: "true" },
    { visualKitAvailable: true, visualKitAssetCount: undefined },
    { visualKitAvailable: true, visualKitAssetCount: -1 },
    { visualKitAvailable: true, visualKitAssetCount: 1.5 },
    { visualKitAvailable: true, visualKitAssetCount: 33 },
    { visualKitAvailable: false, visualKitAssetCount: 1 },
  ])("rejects %o", (fields) => {
    expect(() => readReadiness({ ...ready, ...fields })).toThrow();
  });
});

describe("export readiness event capabilities", () => {
  it.each([
    { evaluator: 1, capabilities: [] },
    { evaluator: 5, capabilities: ["feature-transitions", "scoped-variables"] },
    { evaluator: 6, capabilities: ["topology-win-rules"] },
    {
      evaluator: 7,
      capabilities: ["topology-win-rules", "grid-transformations"],
    },
  ])(
    "accepts the exact contract for evaluator $evaluator",
    ({ evaluator, capabilities }) => {
      expect(
        readReadiness({
          ...readiness,
          evaluatorVersion: evaluator,
          requiredEventCapabilities: capabilities,
        }).requiredEventCapabilities,
      ).toEqual(capabilities);
    },
  );

  it.each([
    { evaluator: 1, capabilities: ["scoped-variables"] },
    { evaluator: 5, capabilities: null },
    { evaluator: 5, capabilities: undefined },
    { evaluator: 5, capabilities: {} },
    { evaluator: 5, capabilities: ["feature-transitions", 1] },
    { evaluator: 5, capabilities: ["feature-transitions", "unknown"] },
    { evaluator: 5, capabilities: ["scoped-variables", "feature-transitions"] },
    { evaluator: 5, capabilities: ["feature-transitions"] },
    { evaluator: 7, capabilities: ["grid-transformations"] },
    { evaluator: 9, capabilities: [] },
    { evaluator: 9, capabilities: null },
  ])(
    "rejects mismatched capabilities for evaluator $evaluator",
    ({ evaluator, capabilities }) => {
      expect(() =>
        readReadiness({
          ...readiness,
          evaluatorVersion: evaluator,
          requiredEventCapabilities: capabilities,
        }),
      ).toThrow("invalid generation evidence");
    },
  );

  it("derives v8 capabilities from the canonical composed definition", () => {
    const lineRule = {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [{ id: "paylines", kind: "line" }],
    };
    const waysRule = {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [{ id: "ways", kind: "ways" }],
    };
    const gridEffects = {
      repeat: "cascade",
      limit: 2,
      refill: [],
      actions: [],
    };
    const makeComposed = (
      layout: unknown,
      baseWinRules: unknown,
      baseGrid: unknown,
      overrides: unknown[],
      features: unknown[],
    ) => [
      "emotiona-composed-math",
      8,
      1,
      { reels: 5, rows: 3 },
      layout,
      ["base", ["A"], [["A"]], [], [], baseWinRules, baseGrid],
      overrides,
      features,
    ];
    const fsFeature = { modeId: "free-spins", behavior: { kind: "additive" } };
    const hsFeature = { modeId: "hold-spin", behavior: { kind: "reset" } };

    // Base-only v8 (line rules, no features, no grid effects) -> []
    expect(
      readReadiness({
        ...readiness,
        evaluatorVersion: 8,
        definition: makeComposed(null, lineRule, null, [], []),
        requiredEventCapabilities: [],
      }).requiredEventCapabilities,
    ).toEqual([]);

    // Cascading Free Spins v8 -> feature-transitions, scoped-variables, grid-transformations
    expect(
      readReadiness({
        ...readiness,
        evaluatorVersion: 8,
        definition: makeComposed(null, lineRule, gridEffects, [], [fsFeature]),
        requiredEventCapabilities: [
          "feature-transitions",
          "scoped-variables",
          "grid-transformations",
        ],
      }).requiredEventCapabilities,
    ).toEqual([
      "feature-transitions",
      "scoped-variables",
      "grid-transformations",
    ]);

    // Hold & Spin + Topology wrapped in maximum-return-math -> all 5 capabilities
    const wrappedHs = [
      "emotiona-maximum-return-math",
      makeComposed(
        { heights: [3, 3, 3, 3, 3], inactive: [[0, 0]] },
        waysRule,
        null,
        [["hold-spin", { gridEffects }]],
        [hsFeature],
      ),
      { version: 1, kind: "capped-continuation" },
    ];
    expect(
      readReadiness({
        ...readiness,
        evaluatorVersion: 8,
        definition: wrappedHs,
        requiredEventCapabilities: [
          "feature-transitions",
          "scoped-variables",
          "topology-win-rules",
          "grid-transformations",
          "locked-coins",
        ],
      }).requiredEventCapabilities,
    ).toEqual([
      "feature-transitions",
      "scoped-variables",
      "topology-win-rules",
      "grid-transformations",
      "locked-coins",
    ]);

    // Missing locked-coins on Hold & Spin must be rejected
    expect(() =>
      readReadiness({
        ...readiness,
        evaluatorVersion: 8,
        definition: wrappedHs,
        requiredEventCapabilities: [
          "feature-transitions",
          "scoped-variables",
          "topology-win-rules",
          "grid-transformations",
        ],
      }),
    ).toThrow("invalid generation evidence");
  });

  it("preserves an unsupported evaluator only when both package types are blocked", () => {
    const reason = "unsupported evaluator";
    expect(
      readReadiness({
        ...readiness,
        evaluatorVersion: 9,
        requiredEventCapabilities: null,
        verifiedBlock: reason,
        developmentBlock: reason,
      }),
    ).toMatchObject({
      requiredEventCapabilities: null,
      blocked: { verified: reason, development: reason },
    });
  });

  it("accepts 10,000 retained rounds with ordinals up to 499,999 and per-bucket policy", () => {
    const rounds = Array.from({ length: 10_000 }, (_, index) => [
      index === 9999 ? 499_999 : index,
      "5000000",
    ]);
    expect(
      readReadiness({
        ...readiness,
        evaluatorVersion: 1,
        requiredEventCapabilities: [],
        rounds,
        roundCount: 10_000,
        targets: { settings: { retentionPolicy: "per-bucket" } },
      }),
    ).toMatchObject({
      retentionPolicy: "per-bucket",
    });
  });

  it("validates retentionPolicy strictly at the readiness trust boundary", () => {
    expect(
      readReadiness({
        ...readiness,
        evaluatorVersion: 1,
        requiredEventCapabilities: [],
        targets: {},
      }).retentionPolicy,
    ).toBe("global-limit");
    expect(
      readReadiness({
        ...readiness,
        evaluatorVersion: 1,
        requiredEventCapabilities: [],
        targets: { settings: {} },
      }).retentionPolicy,
    ).toBe("global-limit");
    for (const invalidTarget of [
      { settings: { retentionPolicy: "perBucket" } },
      { settings: { retentionPolicy: 7 } },
      { settings: "not-an-object" },
    ]) {
      expect(() =>
        readReadiness({
          ...readiness,
          evaluatorVersion: 1,
          requiredEventCapabilities: [],
          targets: invalidTarget,
        }),
      ).toThrow("invalid generation evidence");
    }
  });

  it("derives alternate-wager and resolves Buy Bonus sparse feature inheritance against base identically to Rust", () => {
    const waysWinRules = {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [{ id: "ways", kind: "ways", awards: [] }],
    };
    const classicWinRules = {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [{ id: "lines", kind: "line", awards: [] }],
    };
    const cascadeGridEffects = {
      repeat: "cascade",
      limit: 5,
      refill: [["A", 1]],
      actions: [],
    };
    const baseTuple = [
      "base",
      ["A"],
      [["A"]],
      [],
      [],
      waysWinRules,
      cascadeGridEffects,
    ];
    const featureConfig = [
      {
        modeId: "free-spins",
        priority: 1,
        trigger: {
          symbolId: "A",
          from: ["base"],
          entryThreshold: 3,
          timing: "initial",
        },
        behavior: { kind: "additive", initialSpins: 8 },
      },
    ];
    const buyBonusWager = {
      kind: "buy-bonus",
      id: "buy-free-spins",
      cost: "100000000",
      featureModeId: "free-spins",
    };

    // 1. Buy Bonus where feature mode omits winRules and gridEffects (inherits both from base!)
    const inheritingBuyTuple = [
      "emotiona-composed-math",
      8,
      1,
      { reels: 5, rows: 3 },
      null,
      baseTuple,
      [["free-spins", {}]],
      featureConfig,
      buyBonusWager,
    ];
    expect(
      requiredEventCapabilitiesForDefinition(8, inheritingBuyTuple),
    ).toEqual([
      "feature-transitions",
      "scoped-variables",
      "topology-win-rules",
      "grid-transformations",
      "alternate-wager",
    ]);

    // 2. Buy Bonus where feature mode overrides winRules to classic line-only and explicitly disables gridEffects (null)
    const disabledBuyTuple = [
      "emotiona-composed-math",
      8,
      1,
      { reels: 5, rows: 3 },
      null,
      baseTuple,
      [["free-spins", { winRules: classicWinRules, gridEffects: null }]],
      featureConfig,
      buyBonusWager,
    ];
    expect(requiredEventCapabilitiesForDefinition(8, disabledBuyTuple)).toEqual(
      ["feature-transitions", "scoped-variables", "alternate-wager"],
    );

    // 3. Reject null 9th tuple element strictly
    const nullWagerTuple = [
      "emotiona-composed-math",
      8,
      1,
      { reels: 5, rows: 3 },
      null,
      baseTuple,
      [],
      featureConfig,
      null,
    ];
    expect(
      requiredEventCapabilitiesForDefinition(8, nullWagerTuple),
    ).toBeUndefined();

    // 4. Readiness extracts wager & wagerMode and validates alternate-wager capability
    const buyReadiness = readReadiness({
      ...readiness,
      evaluatorVersion: 8,
      definition: inheritingBuyTuple,
      requiredEventCapabilities: [
        "feature-transitions",
        "scoped-variables",
        "topology-win-rules",
        "grid-transformations",
        "alternate-wager",
      ],
    });
    expect(buyReadiness.wager).toBe(100_000_000n);
    expect(buyReadiness.wagerMode).toEqual(buyBonusWager);
  });
});
