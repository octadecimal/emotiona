import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { overviewRuns } from "../preview/overview-runs";
import { Overview } from "./overview";
import type { OverviewRun } from "./types";

const run: OverviewRun = {
  ...overviewRuns.initial,
  buckets: [
    ...overviewRuns.initial.buckets,
    {
      id: "unused",
      label: "200×+",
      payout: 200,
      quota: 0,
      candidateCount: 0,
      retainedCount: 0,
    },
  ],
};

describe("Overview", () => {
  it("shows rare bucket shares using each population's own denominator and emits matching selections", async () => {
    const user = userEvent.setup();
    const onSelectBucket = vi.fn();
    render(
      <Overview
        gameName="Solar Ridge"
        run={run}
        onSelectBucket={onSelectBucket}
      />,
    );
    const distribution = screen.getByRole("region", {
      name: "Payout distribution",
    });
    expect(
      within(distribution).getByRole("button", { name: "Share" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(distribution).getByRole("switch", { name: "Log scale" }),
    ).toBeChecked();

    const chartBucket = within(distribution).getByRole("button", {
      name: /^100×\+ distribution/,
    });
    chartBucket.focus();
    await user.keyboard("{Enter}");
    const detail = within(distribution).getByRole("group", {
      name: "Selected bucket",
    });
    expect(detail).toHaveTextContent("140 (0.028%)");
    expect(detail).toHaveTextContent("59 (0.059%)");
    expect(detail).toHaveTextContent("42.143%");
    expect(detail).toHaveTextContent("8.85 pp");

    await user.click(
      within(distribution).getByText("Bucket data", { selector: "summary" }),
    );
    const table = within(distribution).getByRole("table", {
      name: "Bucket data",
    });
    await user.click(
      within(table).getByRole("button", { name: "Select 100×+ bucket" }),
    );
    expect(onSelectBucket.mock.calls).toEqual([
      [{ runId: "initial", bucketId: "hundred-plus" }],
      [{ runId: "initial", bucketId: "hundred-plus" }],
    ]);

    await user.click(
      within(distribution).getByRole("button", { name: "Count" }),
    );
    expect(chartBucket).toHaveAccessibleName(
      "100×+ distribution, 140 candidates, 59 retained",
    );
    await user.click(
      within(distribution).getByRole("switch", { name: "Log scale" }),
    );
    expect(
      within(distribution).getByRole("switch", { name: "Log scale" }),
    ).not.toBeChecked();
    expect(
      within(distribution).getByText("100,000", { exact: true }),
    ).toBeVisible();
    await user.click(
      within(table).getByRole("button", { name: "Select 200×+ bucket" }),
    );
    expect(detail).toHaveTextContent("0 (0%)");
    expect(detail).toHaveTextContent("Unavailable");
  });

  it("shows an impossible budget, exact deficits, and requests either edit from the host", async () => {
    const user = userEvent.setup();
    const onRequestEdit = vi.fn();
    const shortRun = overviewRuns.belowPool;
    render(
      <Overview
        gameName="Solar Ridge"
        run={shortRun}
        onRequestEdit={onRequestEdit}
        onStartExperiment={vi.fn()}
      />,
    );
    const shortage = screen.getByRole("region", {
      name: /10,000 seeds short across 9 buckets/i,
    });
    expect(shortage).toHaveTextContent(/each draw supplies at most one seed/i);
    expect(shortage).toHaveTextContent("0×: 74");
    expect(shortage).toHaveTextContent("100×+: 31");
    expect(
      within(shortage).queryByRole("button", { name: "Start experiment" }),
    ).toBeNull();
    await user.click(
      within(shortage).getByRole("button", { name: "Increase budget" }),
    );
    await user.click(
      within(shortage).getByRole("button", { name: "Reduce pool size" }),
    );
    expect(onRequestEdit.mock.calls).toEqual([
      [{ runId: "below-pool-budget", field: "budget" }],
      [{ runId: "below-pool-budget", field: "poolSize" }],
    ]);
  });

  it("keeps unavailable denominators separate from measured zero", async () => {
    const user = userEvent.setup();
    const emptyRun: OverviewRun = {
      ...run,
      poolSize: 0,
      retained: {
        count: 0,
        rtpPercent: null,
        hitPercent: null,
        volatility: null,
      },
      buckets: [
        {
          id: "zero",
          label: "0×",
          payout: 0,
          quota: 0,
          candidateCount: 500000,
          retainedCount: 0,
        },
      ],
    };
    render(<Overview gameName="Solar Ridge" run={emptyRun} />);
    await user.click(screen.getByRole("button", { name: /^0× distribution/ }));
    const detail = screen.getByRole("group", { name: "Selected bucket" });
    expect(detail).toHaveTextContent("500,000 (100%)");
    expect(detail).toHaveTextContent("0 (Unavailable)");
    expect(within(detail).getByText("0%", { exact: true })).toBeVisible();
    expect(
      within(
        screen.getByRole("region", { name: "RTP contribution" }),
      ).getByText("Unavailable"),
    ).toBeVisible();
  });

  it("displays the host's unrounded verification verdict even at matching display precision", () => {
    const nearRoundedTarget: OverviewRun = {
      ...run,
      targets: { ...run.targets, rtpPercent: 95.90049 },
      checks: { ...run.checks, rtp: false },
    };
    render(<Overview gameName="Solar Ridge" run={nearRoundedTarget} />);
    const verification = screen.getByRole("region", { name: "Verification" });
    const rtp = within(verification).getByRole("row", {
      name: /Return to player/,
    });
    expect(rtp).toHaveTextContent("96.00%");
    expect(rtp).toHaveTextContent("95.90%");
    expect(rtp).toHaveTextContent("Outside target");
  });

  it("preserves integer precision for estimates beyond the safe number range", () => {
    render(
      <Overview
        gameName="Solar Ridge"
        run={{ ...run, estimatedDraws: 9_007_199_254_740_993n }}
      />,
    );
    expect(screen.getByText("9,007,199,254,740,993")).toBeVisible();
  });

  it("shows the running means in draw order and shuffled retained sampling order", async () => {
    const user = userEvent.setup();
    render(
      <Overview
        gameName="Solar Ridge"
        run={run}
        history={{
          description: "Separate example history",
          candidatePayouts: [0, 1.5, 0, 3, 0.5],
          shuffledRetainedPayouts: [3, 0, 1.5],
        }}
      />,
    );
    const convergence = screen.getByRole("region", { name: "RTP convergence" });
    expect(convergence).toHaveTextContent("Candidate draw order");
    expect(convergence).toHaveTextContent("Shuffled retained sampling order");
    expect(convergence).toHaveTextContent("Separate example history");
    await user.click(
      within(convergence).getByText("Convergence data", {
        selector: "summary",
      }),
    );
    const table = within(convergence).getByRole("table", {
      name: "Convergence data",
    });
    expect(
      within(table).getByRole("row", { name: "1 0.00% 300.00%" }),
    ).toBeVisible();
    expect(
      within(table).getByRole("row", { name: "2 75.00% 150.00%" }),
    ).toBeVisible();
    expect(
      within(table).getByRole("row", { name: "5 100.00% —" }),
    ).toBeVisible();
  });
});
