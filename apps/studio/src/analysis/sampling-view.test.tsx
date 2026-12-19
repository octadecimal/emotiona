import { render, screen } from "@testing-library/react";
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

  expect(
    await screen.findByRole("button", { name: "Run sample" }),
  ).toBeEnabled();
  expect(screen.queryByText("Drawing independent rounds…")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Run sample" }));
  expect(signals).toHaveLength(2);
  expect(signals[1]?.aborted).toBe(false);
});
