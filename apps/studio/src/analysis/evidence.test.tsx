import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { decodeAnalysis } from "./evidence";
import { AnalysisReport } from "./view";

const identity = { inputDigest: "a".repeat(64), resultDigest: "b".repeat(64) };
const snapshotHash = "c".repeat(64);
const planHash = "d".repeat(64);
const runHash = "e".repeat(64);
const cap = "4000000";
const one = { numerator: "1", denominator: "1" };
const zero = { numerator: "0", denominator: "1" };
const four = { numerator: "4", denominator: "1" };
const input = {
  digest: identity.inputDigest,
  data: {
    driver: "lines-generation-v1",
    snapshotHash,
    planHash,
    runHash,
    seedBudget: 5,
    maxRetained: 5,
    plan: { cap },
  },
};
const target = { payout: cap, probability: one };
const result = {
  digest: identity.resultDigest,
  data: {
    version: 1,
    driver: "lines-generation-v1",
    snapshotHash,
    allocation: {
      version: 1,
      identity: { mathHash: snapshotHash, cap },
      exacts: [target],
      rtp: four,
      hitRate: one,
    },
    pool: {
      planHash,
      runHash,
      searched: 5,
      seedBudget: 5,
      buckets: [
        {
          ...target,
          conditionalShare: one,
          missingStatus: null,
          outcomes: [{ payout: cap, ordinal: 2 }],
        },
      ],
      assignedRtp: four,
      assignedHitRate: one,
      missingProbability: zero,
      shortfalls: [],
    },
  },
};
const natural = {
  version: 1,
  ...identity,
  snapshotHash,
  cap,
  distribution: {
    method: "enumerated",
    combinations: "4",
    counts: { "0": 3, [cap]: 1 },
    uncappedMaximum: "6000000",
  },
};

describe("analysis evidence", () => {
  it("rejects mixed artifacts and stale natural evidence", () => {
    expect(() =>
      decodeAnalysis(identity, { ...input, digest: runHash }, result, natural),
    ).toThrow();
    expect(() =>
      decodeAnalysis(identity, input, { ...result, digest: planHash }, natural),
    ).toThrow();
    expect(() =>
      decodeAnalysis(identity, input, result, {
        ...natural,
        resultDigest: planHash,
      }),
    ).toThrow();
    expect(() =>
      decodeAnalysis(
        identity,
        input,
        { ...result, data: { ...result.data, snapshotHash: runHash } },
        natural,
      ),
    ).toThrow();
  });

  it("rejects a retained outcome against a different payout", () => {
    const pool = {
      ...result.data.pool,
      buckets: [
        {
          ...result.data.pool.buckets[0],
          outcomes: [{ payout: "0", ordinal: 2 }],
        },
      ],
    };
    expect(() =>
      decodeAnalysis(
        identity,
        input,
        { ...result, data: { ...result.data, pool } },
        natural,
      ),
    ).toThrow();
  });

  it("does not use biased retained seeds for natural odds", () => {
    const analysis = decodeAnalysis(identity, input, result, natural);
    expect(analysis.final.rtp).toEqual({ numerator: 4n, denominator: 1n });
    expect(analysis.final.hit).toEqual({ numerator: 1n, denominator: 1n });
    expect(analysis.natural).toMatchObject({
      method: "enumerated",
      uncappedMaximum: 6_000_000n,
      summary: {
        rtp: { numerator: 1n, denominator: 1n },
        hit: { numerator: 1n, denominator: 4n },
      },
    });
    const bounded = decodeAnalysis(identity, input, result, {
      ...natural,
      distribution: { method: "unavailable", combinations: "4", limit: 1 },
    });
    expect(bounded.natural).toEqual({
      method: "unavailable",
      combinations: 4n,
      limit: 1,
    });
  });

  it("keeps the inspector and selected exact payout across views and metrics", async () => {
    const user = userEvent.setup();
    render(
      <AnalysisReport
        analysis={decodeAnalysis(identity, input, result, natural)}
        runId="selected-id"
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Analysis views" });
    expect(
      within(nav).getByRole("button", { name: "Sessions" }),
    ).toBeDisabled();
    const inspector = screen.getByRole("complementary", {
      name: "Range inspector",
    });
    await user.click(within(nav).getByRole("button", { name: "Distribution" }));
    await user.click(screen.getByRole("button", { name: "Payout range 1–5×" }));
    await user.click(screen.getByRole("button", { name: "Inspect 4× return" }));
    expect(inspector).toHaveTextContent("4× per paid round");
    expect(within(inspector).getByText("25%")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Variance share$/u }));
    expect(within(inspector).getByText("75%")).toBeInTheDocument();
    await user.click(within(nav).getByRole("button", { name: "Overview" }));
    expect(inspector).toHaveTextContent("4× per paid round");
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
