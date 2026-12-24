import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createStudioDraft } from "../../model/draft";
import type { StudioRegistry } from "../../model/registry";
import { ModeSelector } from "./header";

afterEach(() => vi.unstubAllGlobals());

function show(labels: readonly string[], width: number, phone = false) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const modes = labels.map((label, index) => ({ id: `m${index}`, label }));
  const draft = createStudioDraft<object>({}, () => ({}), "m0");
  const header = document.createElement("div");
  vi.spyOn(header, "getBoundingClientRect").mockReturnValue({
    width,
  } as DOMRect);
  render(
    <ModeSelector
      draft={draft}
      registry={{ modes: () => modes } as unknown as StudioRegistry<object>}
      headerRef={{ current: header }}
      phone={phone}
    />,
  );
  return draft;
}

it("renders no desktop picker for one mode", () => {
  show(["base"], 900);
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByRole("radiogroup")).toBeNull();
});

it("keeps the phone select unchanged for one mode", () => {
  show(["base"], 390, true);
  expect(screen.getByRole("combobox", { name: "Game mode" })).toBeDisabled();
  expect(screen.queryByText("Mode")).toBeNull();
});

it.each([
  [2, 720, "radiogroup"],
  [2, 719, "combobox"],
  [3, 840, "radiogroup"],
  [3, 839, "combobox"],
  [4, 1200, "combobox"],
] as const)("shows %i modes at %ipx as a %s", (count, width, role) => {
  show(["Base game", "Free Spins", "Ante Bet", "Buy"].slice(0, count), width);
  expect(screen.getByRole(role, { name: "Game mode" })).toBeInTheDocument();
  expect(screen.getByText("Mode")).toHaveAttribute("aria-hidden", "true");
});

it.each([
  ["Fourteen chars", "radiogroup"],
  ["Fifteen letters", "combobox"],
])("uses the label limit for %s", (label, role) => {
  show(["Base", label], 900);
  expect(screen.getByRole(role, { name: "Game mode" })).toBeInTheDocument();
});

it("switches mode by segment", () => {
  const draft = show(["Base game", "Free Spins"], 900);
  fireEvent.click(screen.getByRole("radio", { name: "Free Spins" }));
  expect(draft.mode.get()).toBe("m1");
});
