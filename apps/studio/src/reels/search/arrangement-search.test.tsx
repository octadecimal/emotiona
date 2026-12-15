import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import exchanges from "../../../../../docs/reel-strips/v3/examples.json";
import { readReelShape } from "../draft/wire";
import { ArrangementSearch } from "./arrangement-search";
import type { ArrangementSearchProps } from "./arrangement-search";
import { readArrangementResult } from "./client";

function exchange(name: string) {
  const value = exchanges.find((entry) => entry.name === name);
  if (!value || !("body" in value.request) || !("spec" in value.request.body))
    throw new Error("Missing search fixture");
  const { spec } = readReelShape("SearchRequest", value.request.body);
  return { spec, result: readArrangementResult(value.response.body, spec) };
}

const { spec } = exchange("arrangement-first");
const source = {
  runId: "89dab47c-6f6e-43dd-8c70-f2abf8d66799",
  label: "Any Pays starter",
  spec,
  swaps: [{ retainedSeed: 1, replacementSeed: 2 }],
};

describe("arrangement search", () => {
  it("requires the original-input choice, cancels, and ignores a stale reply", async () => {
    let finish!: () => void;
    const search = vi.fn<ArrangementSearchProps["search"]>(
      () =>
        new Promise((_resolve, reject) => {
          finish = () => reject(new Error("Obsolete request failed."));
        }),
    );
    const onGenerate = vi.fn<ArrangementSearchProps["onGenerate"]>();
    render(
      <ArrangementSearch
        source={source}
        search={search}
        onGenerate={onGenerate}
      />,
    );
    const searchButton = screen.getByRole("button", {
      name: "Search arrangement",
    });
    expect((searchButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Use original inputs" }),
    );
    fireEvent.click(searchButton);
    expect(screen.getByRole("status").textContent).toContain(
      "Searching arrangement",
    );
    const call = search.mock.calls[0];
    expect(call?.[0]).toEqual({ spec, swaps: [] });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(call?.[1].aborted).toBe(true);
    await act(() => {
      finish();
      return Promise.resolve();
    });
    expect(screen.getByRole("status").textContent).toBe("Search canceled.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Source run" })).getByText(
        "1 retained-seed edit",
      ),
    ).toBeTruthy();
    expect(onGenerate).not.toHaveBeenCalled();
  });

  it("uses the verified spec and source link only after Generate variant", async () => {
    const { result } = exchange("arrangement-first");
    const search = vi.fn(() => Promise.resolve(result));
    const onGenerate = vi.fn<ArrangementSearchProps["onGenerate"]>(() =>
      Promise.resolve(),
    );
    render(
      <ArrangementSearch
        source={{ ...source, swaps: [] }}
        search={search}
        onGenerate={onGenerate}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search arrangement" }));
    const generate = await screen.findByRole("button", {
      name: "Generate variant",
    });
    expect(onGenerate).not.toHaveBeenCalled();
    expect(
      screen.getByRole("region", { name: "Ordinary forecast evidence" })
        .textContent,
    ).toContain("128/21");
    expect(
      screen.getByRole("region", { name: "Trial evidence" }).textContent,
    ).toContain("4,096");
    fireEvent.click(generate);
    await screen.findByText("Variant generated.");
    expect(onGenerate).toHaveBeenCalledTimes(1);
    const append = onGenerate.mock.calls[0]?.[0];
    expect(append?.runId).toMatch(/^[a-f\d-]{36}$/u);
    expect(append).toMatchObject({
      type: "appendRun",
      origin: "variant",
      model: "reels",
      sourceRunId: source.runId,
      spec: result.selected.spec,
    });
  });

  it("offers no generation after an ordinary tie", async () => {
    const { spec, result } = exchange("arrangement-no-improvement");
    render(
      <ArrangementSearch
        source={{ ...source, spec, swaps: [] }}
        search={() => Promise.resolve(result)}
        onGenerate={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search arrangement" }));
    await screen.findByText(/The source remains selected/u);
    expect(
      screen.queryByRole("button", { name: "Generate variant" }),
    ).toBeNull();
  });
});
