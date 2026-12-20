import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { Analysis } from "./evidence";
import * as sampling from "./sampling";
import { SamplingView } from "./sampling-view";

afterEach(() => {
  vi.restoreAllMocks();
});

it("lets a visitor run a sample again after leaving Analyze cancels it", async () => {
  const signals: AbortSignal[] = [];
  vi.spyOn(sampling, "readSample").mockImplementation(
    (_selection, _source, _seed, _rounds, signal) =>
      new Promise((_resolve, reject) => {
        signals.push(signal);
        signal.addEventListener("abort", () =>
          reject(new DOMException("Cancelled", "AbortError")),
        );
      }),
  );
  const selection = {
    owner: "tester",
    run: { id: "0123456789abcdef", inputDigest: "a", resultDigest: "b" },
  };
  const analysis = {
    cap: 100n,
    wager: 1_000_000n,
    final: { missing: { numerator: 0n, denominator: 1n } },
  } as unknown as Analysis;
  const page = (mode: "visible" | "hidden") => (
    <Activity mode={mode}>
      <SamplingView
        selection={selection}
        analysis={analysis}
        view="Sessions"
        hidden={false}
      />
    </Activity>
  );
  const user = userEvent.setup();
  const { rerender } = render(page("visible"));
  await user.click(screen.getByRole("button", { name: "Run sample" }));
  expect(screen.getByText("Drawing independent rounds…")).toBeVisible();

  rerender(page("hidden"));
  expect(signals[0]?.aborted).toBe(true);
  rerender(page("visible"));

  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Run sample" })).toBeEnabled(),
  );
  expect(screen.queryByText("Drawing independent rounds…")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Run sample" }));
  expect(signals).toHaveLength(2);
  expect(signals[1]?.aborted).toBe(false);
});

it.each([
  { wager: 1_000_000n, label: "1×" },
  { wager: 1_250_000n, label: "1.25×" },
  { wager: 100_000_000n, label: "100×" },
])("states the $label cost of each sampled round", ({ wager, label }) => {
  const selection = {
    owner: "tester",
    run: { id: "0123456789abcdef", inputDigest: "a", resultDigest: "b" },
  };
  const analysis = {
    cap: 100n,
    wager,
    final: { missing: { numerator: 0n, denominator: 1n } },
  } as unknown as Analysis;
  const { rerender } = render(
    <SamplingView
      selection={selection}
      analysis={analysis}
      view="Sessions"
      hidden={false}
    />,
  );
  expect(
    screen.getByText(`100 independent sessions · ${label} per paid round`),
  ).toBeVisible();

  rerender(
    <SamplingView
      selection={selection}
      analysis={analysis}
      view="Convergence"
      hidden={false}
    />,
  );
  expect(
    screen.getByText(
      `One cumulative sample of independent rounds · ${label} per paid round`,
    ),
  ).toBeVisible();
});

it("keeps the recorded setup visible while preparing a different sample", async () => {
  vi.spyOn(sampling, "readSample").mockResolvedValue(
    Array.from({ length: 2500 }, () => ({
      payout: 1_000_000n,
      featureEntries: 0,
    })),
  );
  const user = userEvent.setup();
  render(
    <SamplingView
      selection={selection}
      analysis={sampleAnalysis(1_000_000n)}
      view="Sessions"
      hidden={false}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Run sample" }));
  await screen.findByRole("table", { name: "Sessions by ending balance" });
  const seed = screen.getByLabelText<HTMLInputElement>("Sample seed").value;
  await user.click(screen.getByRole("button", { name: "Final" }));
  await user.selectOptions(screen.getByLabelText("Rounds per session"), "100");
  expect(screen.getByRole("button", { name: "Run sample" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Run again" })).toBeNull();
  expect(screen.getByLabelText("Recorded sample")).toHaveTextContent(
    `Simulated · Natural rules · 25 rounds per session · seed ${seed.slice(0, 8)}`,
  );
  expect(sampling.readSample).toHaveBeenCalledTimes(1);
});

it("measures large convergence awards in hundreds of paid wagers", async () => {
  vi.spyOn(sampling, "readSample").mockResolvedValue(
    Array.from({ length: 1000 }, () => ({
      payout: 10_000_000_000n,
      featureEntries: 0,
    })),
  );
  const user = userEvent.setup();
  render(
    <SamplingView
      selection={selection}
      analysis={sampleAnalysis(100_000_000n)}
      view="Convergence"
      hidden={false}
    />,
  );
  await user.selectOptions(
    screen.getByLabelText("Maximum sample size"),
    "1000",
  );
  await user.click(screen.getByRole("button", { name: "Run sample" }));
  expect(
    await screen.findByRole("columnheader", { name: "10,000×+ awards" }),
  ).toBeVisible();
  expect(screen.getByRole("row", { name: /^1,000 rounds/u })).toHaveTextContent(
    /1,000$/u,
  );
});

const selection = {
  owner: "tester",
  run: { id: "0123456789abcdef", inputDigest: "a", resultDigest: "b" },
};

function sampleAnalysis(wager: bigint) {
  return {
    cap: 10_000_000_000n,
    wager,
    natural: { method: "not-enumerated" },
    final: { missing: { numerator: 0n, denominator: 1n } },
  } as unknown as Analysis;
}
