import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { RoundBreakdown } from "./round-breakdown";
import { RoundTargetControls } from "./round-target-controls";
import { equalRoundWeights, partitionRounds } from "../model/round-partitions";
import type { TargetRound } from "../model/round-partitions";

test("tag filtering keeps the original pattern number used in target selection", async () => {
  const user = userEvent.setup();
  const rounds: TargetRound[] = [
    {
      seed: "a",
      base: 2_000_000n,
      bonus: 0n,
      visits: 0,
      extensions: 0,
      pattern: "a".repeat(64),
      tags: ["Symbol · cherry"],
    },
    {
      seed: "b",
      base: 2_000_000n,
      bonus: 0n,
      visits: 0,
      extensions: 0,
      pattern: "b".repeat(64),
      tags: ["Symbol · bell"],
    },
  ];
  const weights = equalRoundWeights(rounds);
  render(
    <>
      <RoundBreakdown rounds={rounds} weights={weights} />
      <RoundTargetControls
        payouts={partitionRounds(rounds, weights).payouts}
        disabled={false}
        onAdd={() => {}}
      />
    </>,
  );
  expect(screen.getByText("Pattern 2 · 1 seed")).toBeInTheDocument();
  await user.click(screen.getByText("Filter by overlapping tags"));
  await user.click(screen.getByRole("checkbox", { name: "Symbol · bell" }));
  expect(screen.getByText("Pattern 2 · 1 seed")).toBeInTheDocument();
  expect(screen.queryByText("Pattern 1 · 1 seed")).toBeNull();
  expect(
    screen.getByRole("option", { name: /Pattern 2 \(bbbbbbbb\)/u }),
  ).toBeInTheDocument();
});
