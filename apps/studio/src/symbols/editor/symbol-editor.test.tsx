import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import { createSymbolDraft, SYMBOL_VERSIONS } from "../index";
import type { SymbolDraft, SymbolModel, SymbolRunSpec } from "../index";
import { SymbolEditor } from "./index";
import type {
  SymbolEditorApplied,
  SymbolEditorForecast,
  SymbolEditorProjection,
} from "./index";
import { sandboxProjection } from "./sandbox-projection";

const model: SymbolModel = {
  columns: 3,
  rows: 1,
  rules: { mode: "lines", direction: "both", paths: [[0, 0, 0]] },
  symbols: [
    {
      id: "a",
      name: "Apple",
      art: "cherry",
      weight: 1,
      tiers: [{ count: 3, award: 300 }],
    },
    {
      id: "b",
      name: "Bell",
      art: "bell",
      weight: 1,
      tiers: [{ count: 3, award: 100 }],
    },
  ],
};
const spec: SymbolRunSpec = {
  versions: SYMBOL_VERSIONS,
  model,
  seed: 1,
  budget: 500,
  poolSize: 100,
  rtpMicros: 50_000_000,
  hitMicros: 25_000_000,
  quotas: { mode: "fitted" },
  volatility: "low",
};
const starter = createSymbolDraft(spec);

function Fixture({
  initial = starter,
  projection = sandboxProjection,
  separator = ".",
  onChange,
  onApply,
}: {
  initial?: SymbolDraft;
  projection?: SymbolEditorProjection;
  separator?: "." | ",";
  onChange?: (draft: SymbolDraft) => void;
  onApply?: (result: SymbolEditorApplied) => void;
}) {
  const [draft, setDraft] = useState(initial);
  return (
    <SymbolEditor
      draft={draft}
      projection={projection}
      separator={separator}
      onChange={(next) => {
        setDraft(next);
        onChange?.(next);
      }}
      onApply={(result) => onApply?.(result)}
      onCancel={() => setDraft(initial)}
    />
  );
}

it("lists funded fitted payouts before positive-odds payouts with zero counts", async () => {
  render(<Fixture initial={{ ...starter, rtp: "75" }} />);
  const payouts = within(
    await screen.findByRole("list", { name: "Payout keys" }),
  );
  await payouts.findByText("25 fitted");
  expect(payouts.getAllByRole("listitem").slice(0, 2)).toEqual([
    payouts.getByText("0/1").closest("li"),
    payouts.getByText("3/1").closest("li"),
  ]);
});

it("keeps an explicit payout on its visible page through text and slider edits", async () => {
  const keys = Array.from({ length: 14 }, (_, index) => `${index}/1`);
  const source = await forecast(model);
  const projection: SymbolEditorProjection = {
    forecast: () => ({
      ...source,
      odds: [...keys.filter((key) => key !== "12/1"), "14/1"].map((key) => ({
        key,
        probability: 1 / 14,
        sparse: false,
      })),
      support: () => "supported",
    }),
    plan: sandboxProjection.plan,
  };
  render(
    <Fixture
      initial={{
        ...starter,
        quotas: {
          mode: "explicit",
          counts: keys.map((key) => ({
            key,
            count: key === "13/1" ? "100" : "0",
          })),
        },
      }}
      projection={projection}
    />,
  );
  const payouts = within(
    await screen.findByRole("list", { name: "Payout keys" }),
  );
  const count = payouts.getByRole("textbox", { name: "Count for 13/1" });
  const order = () => payouts.getAllByRole("textbox").map((field) => field.id);
  const openingOrder = order();
  expect(payouts.getAllByRole("textbox")[0]).toBe(count);
  expect(payouts.getByText("12/1 · Removed")).toBeVisible();
  expect(payouts.getByText("14/1 · Added")).toBeVisible();
  act(() => count.focus());
  fireEvent.change(count, { target: { value: "" } });
  expect(count).toHaveFocus();
  expect(order()).toEqual(openingOrder);
  fireEvent.keyDown(count, { key: "ArrowDown", altKey: true });
  const slider = payouts.getByRole("slider");
  fireEvent.change(slider, { target: { value: "2" } });
  fireEvent.change(slider, { target: { value: "0" } });
  fireEvent.keyUp(slider, { key: "ArrowLeft" });
  expect(count).toHaveValue("0");
  expect(slider).toHaveFocus();
  expect(order()).toEqual(openingOrder);

  const search = screen.getByRole("searchbox", {
    name: "Find payout by exact key",
  });
  act(() => search.focus());
  expect(payouts.queryByRole("textbox", { name: "Count for 13/1" })).toBeNull();
  fireEvent.change(search, { target: { value: "1/1" } });
  expect(payouts.getAllByRole("textbox")).toEqual([
    payouts.getByRole("textbox", { name: /^Count for 1\/1$/u }),
  ]);
});

it("undoes slider and precise text changes back to the opening value", () => {
  render(<Fixture />);
  const weight = screen.getByRole("textbox", { name: "Apple weight" });
  act(() => weight.focus());
  fireEvent.keyDown(weight, { key: "ArrowDown", altKey: true });
  const slider = screen.getByRole("slider");
  fireEvent.change(slider, { target: { value: "4" } });
  act(() => weight.focus());
  fireEvent.change(weight, { target: { value: "18" } });
  fireEvent.click(screen.getByRole("button", { name: "Undo slider changes" }));
  expect(weight).toHaveValue("1");
  expect(screen.getByRole("button", { name: /^Undo$/u })).toBeDisabled();
});

it("reports duplicate IDs and preserves invalid names, weights and awards in review", () => {
  const [first, second] = starter.symbols;
  if (!first || !second) throw new Error("Missing fixture symbols.");
  render(
    <Fixture
      initial={{ ...starter, symbols: [first, { ...second, id: first.id }] }}
    />,
  );
  expect(screen.getByText("Use a valid, unique symbol ID.")).toBeVisible();
  const name = screen.getByRole("textbox", { name: "Symbol name" });
  const award = screen.getByRole("textbox", { name: /Tier 1 award/ });
  fireEvent.change(screen.getByRole("textbox", { name: "Apple weight" }), {
    target: { value: "0" },
  });
  fireEvent.change(name, { target: { value: "" } });
  fireEvent.change(award, { target: { value: "1.234" } });
  fireEvent.click(screen.getByRole("button", { name: /^Review$/u }));

  expect(name).toHaveValue("");
  expect(name).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("textbox", { name: "Symbol 1 weight" })).toHaveValue(
    "0",
  );
  expect(screen.getByText("Weight must be at least 1.")).toBeVisible();
  expect(award).toHaveValue("1.234");
  expect(award).toHaveAccessibleDescription(/at most 2 decimal places/);
  expect(screen.getByRole("button", { name: /^Apply$/u })).toBeDisabled();
});

it("restores the entire draft with Undo and applies only active rules", async () => {
  const first = starter.symbols[0];
  if (!first) throw new Error("Missing fixture symbol.");
  const initial: SymbolDraft = {
    ...starter,
    symbols: [
      {
        ...first,
        tiers: {
          ...first.tiers,
          "any-pays": [{ id: "dormant-a", count: "17", award: "3.141" }],
        },
      },
      ...starter.symbols.slice(1),
    ],
  };
  const changes: SymbolDraft[] = [];
  const applications: SymbolEditorApplied[] = [];
  render(
    <Fixture
      initial={initial}
      onChange={(value) => changes.push(value)}
      onApply={(value) => applications.push(value)}
    />,
  );
  fireEvent.change(screen.getByRole("combobox", { name: "Payout mode" }), {
    target: { value: "any-pays" },
  });
  fireEvent.click(screen.getByRole("button", { name: /^Undo$/u }));
  expect(changes.at(-1)).toEqual(initial);
  fireEvent.click(screen.getByRole("button", { name: /^Review$/u }));
  const apply = screen.getByRole("button", { name: /^Apply$/u });
  await waitFor(() => expect(apply).toBeEnabled());
  fireEvent.click(apply);
  expect(applications[0]?.draft).toEqual(initial);
  expect(applications[0]?.spec).toEqual(spec);
});

it("accepts a decimal comma without grouping or rounding the award", async () => {
  render(<Fixture separator="," />);
  const award = screen.getByRole("textbox", { name: /Tier 1 award/ });
  fireEvent.change(award, { target: { value: "1,5" } });
  fireEvent.blur(award);
  expect(award).toHaveValue("1,5");
  expect(award).not.toHaveAttribute("aria-invalid");
  const returns = await screen.findAllByText("3/2×", { selector: "strong" });
  expect(returns[0]).toBeVisible();
});

function forecast(input: SymbolModel) {
  return sandboxProjection.forecast(
    { versions: SYMBOL_VERSIONS, model: input },
    new AbortController().signal,
  );
}

it("discards a delayed result even if the older projection ignores abort", async () => {
  const requests: {
    weight: number | undefined;
    signal: AbortSignal;
    resolve: (value: SymbolEditorForecast) => void;
  }[] = [];
  const projection: SymbolEditorProjection = {
    forecast: (request, signal) =>
      new Promise((resolve) => {
        requests.push({
          weight: request.model.symbols[0]?.weight,
          signal,
          resolve,
        });
      }),
    plan: sandboxProjection.plan,
  };
  const original = await forecast(model);
  render(<Fixture projection={projection} />);
  await waitFor(() => expect(requests).toHaveLength(1));
  const weight = screen.getByRole("textbox", { name: "Apple weight" });
  fireEvent.change(weight, { target: { value: "3" } });
  fireEvent.change(weight, { target: { value: "37" } });
  fireEvent.blur(weight);
  await waitFor(() => expect(requests.at(-1)?.weight).toBe(37));
  expect(requests).toHaveLength(2);
  expect(requests[0]?.signal.aborted).toBe(true);
  act(() =>
    requests.at(-1)?.resolve({ ...original, method: "Latest forecast" }),
  );
  expect(await screen.findByText("Latest forecast.")).toBeVisible();
  act(() =>
    requests[0]?.resolve({ ...original, method: "Late stale forecast" }),
  );
  expect(screen.queryByText("Late stale forecast.")).not.toBeInTheDocument();
  expect(screen.getByText("Latest forecast.")).toBeVisible();
});

it("computes exact whole-grid odds and pays a full Both match once", async () => {
  const result = await forecast(model);
  expect(result.odds.map(({ key, probability }) => [key, probability])).toEqual(
    [
      ["0/1", 0.75],
      ["1/1", 0.125],
      ["3/1", 0.125],
    ],
  );
  expect(result.candidateRtp).toBe(50);
  expect(result.support("2/1")).toBe("impossible");
  expect(result.example?.key).toBe("3/1");
  expect(result.example?.wins).toHaveLength(1);
});

it("distinguishes rare missed payouts from a proof that losses are impossible", async () => {
  const result = await forecast({
    ...model,
    columns: 5,
    rows: 3,
    rules: { mode: "lines", direction: "left", paths: [[0, 0, 0, 0, 0]] },
    symbols: [
      {
        id: "a",
        name: "Apple",
        art: "cherry",
        weight: 10_000,
        tiers: [{ count: 5, award: 100 }],
      },
      {
        id: "b",
        name: "Bell",
        art: "bell",
        weight: 1,
        tiers: [{ count: 5, award: 200 }],
      },
    ],
  });
  expect(result.method).toContain("4,096 whole grids");
  expect(result.support("2/1")).toBe("unseen");
  const anyPays = await forecast({
    ...model,
    columns: 2,
    rows: 3,
    rules: { mode: "any" },
  });
  expect(anyPays.everyGridPays).toBe(true);
  expect(anyPays.support("0/1")).toBe("impossible");
  expect(anyPays.hitRate).toBe(100);
});
