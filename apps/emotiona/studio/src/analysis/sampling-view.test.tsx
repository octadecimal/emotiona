import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { Analysis } from "./evidence";
import * as sampling from "./sampling";
import {
  ConvergenceInspector,
  SamplingView,
  SessionReplayInspector,
  type ConvergenceInspectorState,
} from "./sampling-view";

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
  expect(screen.getByText(`${label} a round`)).toBeVisible();

  rerender(
    <SamplingView
      selection={selection}
      analysis={analysis}
      view="Convergence"
      hidden={false}
    />,
  );
  expect(screen.getByText(`${label} a round`)).toBeVisible();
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

it.each([
  {
    name: "a Natural sample with a known RTP",
    source: "Natural",
    method: "enumerated",
    errorColumn: true,
    reason: false,
  },
  {
    name: "a Natural sample without one",
    source: "Natural",
    method: "unsupported",
    errorColumn: false,
    reason: true,
  },
  {
    name: "a Final sample when natural odds are unknown",
    source: "Final",
    method: "unsupported",
    errorColumn: true,
    reason: false,
  },
])(
  "shows the Error column and figure for $name only with a known RTP",
  async ({ source, method, errorColumn, reason }) => {
    vi.spyOn(sampling, "readSample").mockResolvedValue(
      Array.from({ length: 1000 }, () => ({
        payout: 1_000_000n,
        featureEntries: 0,
      })),
    );
    const user = userEvent.setup();
    const analysis = factsAnalysis(method);
    function Harness() {
      const [state, setState] = useState<ConvergenceInspectorState | null>(
        null,
      );
      return (
        <>
          <SamplingView
            selection={selection}
            analysis={analysis}
            view="Convergence"
            hidden={false}
            convergenceState={state}
            onConvergenceStateChange={setState}
          />
          <ConvergenceInspector
            state={state}
            analysis={analysis}
            onOpenOverview={() => undefined}
          />
        </>
      );
    }
    const { container } = render(<Harness />);
    await user.click(screen.getByRole("button", { name: source }));
    await user.selectOptions(
      screen.getByLabelText("Maximum sample size"),
      "1000",
    );
    await user.click(screen.getByRole("button", { name: "Run sample" }));
    const table = await screen.findByRole("table", {
      name: "Convergence checkpoints",
    });
    expect(
      within(table).queryAllByRole("columnheader", { name: "Error" }),
    ).toHaveLength(errorColumn ? 1 : 0);
    expect(within(table).getAllByRole("row")[1]?.children).toHaveLength(
      errorColumn ? 5 : 4,
    );
    expect(screen.queryAllByText("Error", { selector: "span" })).toHaveLength(
      errorColumn ? 1 : 0,
    );
    const footers = [...container.querySelectorAll(".ui-panel-footer")].map(
      (footer) => footer.textContent,
    );
    expect(footers).toEqual(
      reason
        ? [
            "No error column, because natural RTP is unknown. Complete-round enumeration is unavailable for this game’s evaluator.",
          ]
        : [],
    );
    if (reason) {
      expect(container.querySelector(".ui-panel-footer b")).toHaveTextContent(
        "No error column, because natural RTP is unknown.",
      );
      expect(
        screen.getByText("Known RTP").nextElementSibling,
      ).toHaveTextContent("Not available");
      expect(
        screen.getByText("Expected at this size").nextElementSibling,
      ).toHaveTextContent("Not available");
    }
  },
);

it.each([
  { name: "enumerated natural odds", method: "enumerated" },
  { name: "unknown natural odds", method: "unsupported" },
])("lists the selected run facts with $name", ({ method }) => {
  const analysis = factsAnalysis(method);
  render(
    <>
      <SessionReplayInspector state={null} analysis={analysis} />
      <ConvergenceInspector
        state={null}
        analysis={analysis}
        onOpenOverview={() => undefined}
      />
    </>,
  );
  const known = method === "enumerated";
  for (const facts of screen.getAllByRole("region", { name: "Selected run" })) {
    // A real zero stays 0%.
    if (known)
      expect(
        within(facts).getByText("Natural RTP").nextElementSibling,
      ).toHaveTextContent(/^0%$/u);
    else {
      expect(within(facts).queryByText("Natural RTP")).toBeNull();
      expect(facts).toHaveTextContent(
        "Natural odds are unknown. Complete-round enumeration is unavailable",
      );
    }
  }
});

it("pastes, edits, clears and copies a whole 64-character seed", async () => {
  const user = userEvent.setup();
  render(
    <SamplingView
      selection={selection}
      analysis={sampleAnalysis(1_000_000n)}
      view="Sessions"
      hidden={false}
    />,
  );
  const seed = screen.getByLabelText<HTMLInputElement>("Sample seed");
  const value =
    "a2975abd453d2fac58bfcec6c4a76e18bd053d98d31b82656888a293ea334053";
  await user.click(seed);
  await user.paste(value);
  expect(seed).toHaveValue(value);
  await user.keyboard("{Home}{Delete}b{End}{Backspace}4");
  expect(seed).toHaveValue(`b${value.slice(1, -1)}4`);
  await user.keyboard("{Control>}a{/Control}");
  await user.copy();
  expect(await navigator.clipboard.readText()).toBe(seed.value);
  await user.clear(seed);
  expect(seed).toHaveValue("");
});

function factsAnalysis(method: string) {
  const zero = { numerator: 0n, denominator: 1n };
  const one = { numerator: 1n, denominator: 1n };
  const summary = { rtp: zero, mean: zero, ranges: [] };
  return {
    cap: 10_000_000_000n,
    wager: 1_000_000n,
    retained: 5,
    natural:
      method === "enumerated"
        ? { method, combinations: 4n, summary }
        : { method, evaluatorVersion: 5 },
    final: {
      rtp: one,
      mean: one,
      hit: one,
      standardDeviation: null,
      missing: zero,
      ranges: [],
    },
  } as unknown as Analysis;
}
