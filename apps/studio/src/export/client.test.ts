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
});
