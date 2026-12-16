import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { decodeGenerationReport } from "./report";
import { verifyGenerationArtifacts } from "./selection";
import { WeightInspector } from "./weight-inspector";

vi.mock("./selection", () => ({ verifyGenerationArtifacts: vi.fn() }));

it("returns to the selected payout on page two of the chosen range", async () => {
  const snapshotHash = "a".repeat(64);
  const runHash = "b".repeat(64);
  const run = {
    id: "1".repeat(32),
    inputDigest: "c".repeat(64),
    resultDigest: "d".repeat(64),
  };
  const zero = { numerator: "0", denominator: "1" };
  const diversity = { distinctSeeds: 1, grids: 1, patterns: 1, experiences: 1 };
  const buckets = Array.from({ length: 15 }, (_, ordinal) => ({
    payout: String(ordinal * 1_000_000),
    probability: { numerator: "1", denominator: "15" },
    diversity,
    outcomes: [
      {
        ordinal,
        patternHash: snapshotHash,
        gridHash: snapshotHash,
        experienceHash: snapshotHash,
      },
    ],
  }));
  const result = {
    version: 1,
    driver: "lines-generation-v1",
    sourceJob: null,
    snapshotHash,
    settings: { seedBudget: 15, maxRetained: 15 },
    pool: {
      buckets,
      runHash,
      searched: 15,
      seedBudget: 15,
      missingProbability: zero,
      assignedRtp: { numerator: "7", denominator: "1" },
      shortfalls: [],
    },
    allocation: {
      exacts: [],
      ranges: [
        {
          target: {
            lower: "1000000",
            upper: "14999999",
            rangeMinima: diversity,
          },
        },
      ],
    },
  };
  vi.mocked(verifyGenerationArtifacts).mockResolvedValue({
    job: {
      id: run.id,
      state: "succeeded",
      cursor: 15,
      seedCount: 15,
      inputDigest: run.inputDigest,
      snapshotHash,
      expiresAt: 1,
      failure: null,
    },
    input: { data: {}, digest: run.inputDigest },
    result: { data: result, digest: run.resultDigest },
    report: decodeGenerationReport(result),
  });
  render(<WeightInspector run={run} owner="test" onSaved={vi.fn()} />);
  const user = userEvent.setup();
  const range = await screen.findByLabelText("Payout range");
  await user.selectOptions(range, "1000000");
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "14× payout" }));
  await user.click(screen.getByRole("button", { name: "Back to payouts" }));
  expect(screen.getByLabelText("Payout range")).toHaveValue("1000000");
  expect(screen.getByText("2 / 2")).toBeVisible();
  const selected = screen.getByRole("button", { name: "14× payout" });
  expect(selected).toHaveFocus();
  expect(selected).toHaveAttribute("aria-current", "true");
  expect(
    screen.queryByRole("button", { name: "1× payout", exact: true }),
  ).not.toBeInTheDocument();
});
