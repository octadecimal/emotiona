import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import examples from "../../../../../docs/symbol-model/v2/examples.json";
import { Compare } from "../../compare/compare";
import { parseSymbolRunSpec } from "../model";
import { decodeSymbolPlan, decodeSymbolRun } from "../results";
import { CrossModelComparison } from "./cross-model-comparison";
import {
  createCrossModelRequest,
  decodeCrossModelResult,
} from "./cross-model-service";
import type { SymbolComparisonRun } from "./cross-model-service";

const gameId = "123e4567-e89b-42d3-a456-426614174000";
const foreignGameId = "123e4567-e89b-42d3-a456-426614174001";

function readSubmitted(name: string) {
  const example = examples.find((entry) => entry.name === name);
  if (
    !example ||
    !example.response.body ||
    !("plan" in example.response.body)
  ) {
    throw new Error("Expected a sample run.");
  }
  const spec = parseSymbolRunSpec(JSON.stringify(example.request.body));
  const plan = decodeSymbolPlan(
    JSON.stringify(example.response.body.plan),
    spec,
  );
  return {
    ...decodeSymbolRun(JSON.stringify(example.response.body), spec, plan),
    spec,
  };
}

function sample() {
  const submitted = readSubmitted("complete-with-later-discards");
  const swap = examples.find((entry) => entry.name === "same-key-swap")
    ?.response.body;
  if (
    !swap ||
    !("fingerprint" in swap) ||
    typeof swap.fingerprint !== "string"
  ) {
    throw new Error("Expected the same-key swap exchange.");
  }
  const baseline: SymbolComparisonRun = {
    id: "source",
    gameId,
    model: "Symbols",
    submitted,
  };
  const active: SymbolComparisonRun = {
    ...baseline,
    id: "variant",
    sourceRunId: baseline.id,
    swaps: [{ retainedSeed: 1, replacementSeed: 8 }],
    edit: {
      fingerprint: swap.fingerprint,
      shuffledSeeds: Array.from(submitted.shuffledSeedIds, (seed) =>
        seed === 1 ? 8 : seed,
      ),
    },
  };
  const body = examples.find((entry) => entry.name === "compare-edited-order")
    ?.response.body;
  if (!body) throw new Error("Expected the edited comparison exchange.");
  return { active, baseline, body };
}

it("validates overlap against the edited retained order and rejects misaligned counts", () => {
  const { active, baseline, body } = sample();
  const result = decodeCrossModelResult(JSON.stringify(body), active, baseline);
  expect(result.sharedSeeds).toBe(3);
  expect(result.sharedPercent).toBe("75/1");
  expect(result.candidateRtpDelta).toBe("0/1");
  expect(result.retainedRtpDelta).toBe("0/1");
  expect(() =>
    decodeCrossModelResult(
      JSON.stringify({
        ...result,
        sharedSeeds: 4,
        sharedPercent: "100/1",
      }),
      active,
      baseline,
    ),
  ).toThrow("The shared seeds differ");
  expect(() =>
    decodeCrossModelResult(
      JSON.stringify({
        ...result,
        active: { ...result.active, quotas: [2, 2, 0] },
      }),
      active,
      baseline,
    ),
  ).toThrow("The comparison counts differ");
});

it.each(["active", "baseline"] as const)(
  "clears stale overlap when the %s run is edited in place",
  async (role) => {
    const user = userEvent.setup();
    const { active: edit, baseline, body } = sample();
    const active = { ...baseline, id: "active" };
    const recent = { ...baseline, id: "recent" };
    const response = (result: unknown) =>
      new Response(JSON.stringify(result), {
        headers: { "Content-Type": "application/json" },
      });
    let complete!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const transport = vi
      .fn<Parameters<typeof createCrossModelRequest>[0]>()
      .mockResolvedValueOnce(
        response({ ...body, sharedSeeds: 4, sharedPercent: "100/1" }),
      )
      .mockReturnValueOnce(pending);
    const crossModelRequest = createCrossModelRequest(transport);
    const fixedRequest = () =>
      Promise.reject(new Error("Expected the v2 comparison."));
    const view = (a: SymbolComparisonRun, b: SymbolComparisonRun) => (
      <Compare
        active={a}
        runs={[b, a, recent]}
        request={fixedRequest}
        crossModelRequest={crossModelRequest}
      />
    );
    const { rerender } = render(view(active, baseline), {
      reactStrictMode: true,
    });
    const picker = screen.getByRole("combobox", { name: "Baseline run" });
    await user.selectOptions(picker, baseline.id);
    expect(
      await screen.findByRole("group", { name: "Key results" }),
    ).toHaveTextContent("4 of 4 active retained seeds");

    const edited = { swaps: edit.swaps!, edit: edit.edit! };
    const nextActive = role === "active" ? { ...active, ...edited } : active;
    const nextBaseline =
      role === "baseline" ? { ...baseline, ...edited } : baseline;
    rerender(view(nextActive, nextBaseline));

    expect(picker).toHaveValue(baseline.id);
    expect(screen.queryByRole("group", { name: "Key results" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Comparing runs");
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
    const input = (run: SymbolComparisonRun) => ({
      gameId,
      swaps: run.swaps ?? [],
      apiVersion: 2,
      spec: baseline.submitted.spec,
    });
    expect(transport).toHaveBeenNthCalledWith(
      2,
      "/api/v2/compare",
      JSON.stringify({
        active: input(nextActive),
        baseline: input(nextBaseline),
      }),
      expect.any(AbortSignal),
    );
    complete(response(body));
    expect(
      await screen.findByRole("group", { name: "Key results" }),
    ).toHaveTextContent("3 of 4 active retained seeds");
  },
);

it("labels absent returns, sampled unseen returns and observed zeros distinctly", async () => {
  const user = userEvent.setup();
  const active: SymbolComparisonRun = {
    id: "sampled",
    gameId,
    model: "Symbols",
    submitted: readSubmitted("sampled-run-with-unseen-key"),
  };
  const baseline: SymbolComparisonRun = {
    id: "empty",
    gameId,
    model: "Symbols",
    submitted: readSubmitted("empty-run"),
  };
  const result = decodeCrossModelResult(
    JSON.stringify({
      keys: ["0/1", "1/2", "1/1", "3/1"],
      active: {
        quotas: [1, 0, null, null],
        deficits: [0, 0, 0, 0],
        candidates: {
          ...active.submitted.run.candidates,
          counts: [2, 0, 1, 0],
        },
        retained: { ...active.submitted.run.retained, counts: [1, 0, 0, 0] },
        estimatedDraws: active.submitted.run.plan.estimatedDraws,
        lastFillAt: active.submitted.run.lastFillAt,
        method: "estimated",
      },
      baseline: {
        quotas: [2, null, 1, 1],
        deficits: [2, 0, 1, 1],
        candidates: {
          ...baseline.submitted.run.candidates,
          counts: [0, 0, 0, 0],
        },
        retained: { ...baseline.submitted.run.retained, counts: [0, 0, 0, 0] },
        estimatedDraws: "8",
        lastFillAt: null,
        method: "exact",
      },
      sharedSeeds: 0,
      sharedPercent: "0/1",
      candidateRtpDelta: null,
      retainedRtpDelta: null,
    }),
    active,
    baseline,
  );
  render(
    <CrossModelComparison
      active={active}
      baseline={baseline}
      request={() => Promise.resolve(result)}
    />,
  );
  const table = await screen.findByRole("table", {
    name: "Exact returns and supply",
  });
  const values = (returnLabel: string, metric: string) => {
    const group = within(table).getByRole("rowgroup", {
      name: `${returnLabel} return`,
    });
    const label = within(group).getByRole("rowheader", { name: metric });
    return within(label.closest("tr")!)
      .getAllByRole("cell")
      .map((cell) => cell.textContent);
  };
  expect(values("1/2×", "Forecast odds")[1]).toBe("Absent");
  expect(values("1/2×", "Observed")).toEqual(["0", "—"]);
  expect(values("1×", "Forecast odds")[0]).toBe("Unseen");
  expect(values("1×", "Quota")).toEqual(["0", "1"]);
  expect(values("1×", "Observed")).toEqual(["1", "0"]);
  expect(values("1×", "Deficit")).toEqual(["0", "1"]);
  for (const [title, row] of [
    [/^Changed symbol weights/, /^b /],
    [/^Changed awards/, /^A \(a\) · 3 matches 1× 3×$/],
  ] as const) {
    const summary = screen.getByText(title);
    const details = summary.closest("details");
    expect(details).not.toHaveAttribute("open");
    await user.click(summary);
    expect(details).toHaveAttribute("open");
    expect(
      within(screen.getByRole("table", { name: title })).getByRole("row", {
        name: row,
      }),
    ).toBeVisible();
  }
});

it("defaults a symbol variant to its same-game source and sends the complete swap history", async () => {
  const { active, baseline, body } = sample();
  const transport = vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  const crossModelRequest = createCrossModelRequest(transport);
  const foreign = { ...baseline, gameId: foreignGameId, id: "foreign" };
  const recent = { ...baseline, id: "recent" };
  render(
    <Compare
      active={active}
      runs={[baseline, foreign, active, recent]}
      request={() => Promise.reject(new Error("Expected the v2 comparison."))}
      crossModelRequest={crossModelRequest}
    />,
    { reactStrictMode: true },
  );
  const picker = screen.getByRole("combobox", { name: "Baseline run" });
  expect(
    screen.getByRole("region", { name: "Compare runs" }),
  ).toHaveTextContent("Symbol variant");
  expect(picker).toHaveValue(baseline.id);
  expect(
    within(picker).getByRole("option", { name: /Run 1.*Symbols.*Source run/ }),
  ).toBeVisible();
  expect(within(picker).queryByRole("option", { name: /Run 2/ })).toBeNull();
  expect(
    within(picker).getByRole("option", { name: /Run 4.*Symbols/ }),
  ).toBeVisible();
  const summary = await screen.findByRole("group", { name: "Key results" });
  expect(summary).toHaveTextContent("3 of 4 active retained seeds");
  expect(summary).toHaveTextContent("75%");
  expect(summary).toHaveTextContent(
    "The same seed ID can yield different grids or returns.",
  );
  expect(transport).toHaveBeenCalledExactlyOnceWith(
    "/api/v2/compare",
    JSON.stringify({
      active: {
        gameId,
        swaps: active.swaps,
        apiVersion: 2,
        spec: active.submitted.spec,
      },
      baseline: {
        gameId,
        swaps: [],
        apiVersion: 2,
        spec: baseline.submitted.spec,
      },
    }),
    expect.any(AbortSignal),
  );
});
