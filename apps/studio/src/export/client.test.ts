import { describe, expect, it } from "vitest";
import { readReadiness } from "./client";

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
};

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
    { evaluator: 8, capabilities: [] },
    { evaluator: 8, capabilities: null },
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

  it("preserves an unsupported evaluator only when both package types are blocked", () => {
    const reason = "unsupported evaluator";
    expect(
      readReadiness({
        ...readiness,
        evaluatorVersion: 8,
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
});
