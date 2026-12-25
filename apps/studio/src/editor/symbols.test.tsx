import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { StudioHost } from "../studio/host";
import { decodeLinesDraft, resizeDraftDimensions } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import * as scenarioClient from "./lines-scenario-client";
import { orchardLines } from "../model/lines-starter";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { classicWinRules } from "../round-contract/win-rules";
import { studioRegistry } from "../studio/production";
import { StudioShell } from "../studio/shell";
import { LinesPreview, SymbolsLibrary } from "./symbols-library";
import { gameView } from "../model/lines-game-view";
import { symbolPays, symbolPaySummary } from "./symbol-pays";

async function openSymbolsInspector(
  user: ReturnType<typeof userEvent.setup>,
  viewer: string,
  starter = "Start 5×3 Lines",
  name = "Diamond",
) {
  render(<StudioHost registry={studioRegistry} viewer={viewer} />);
  await user.click(screen.getByRole("button", { name: starter }));
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  const library = within(screen.getByRole("group", { name: "Symbol library" }));
  const diamond = library.getByRole("button", { name });
  await user.click(diamond);
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  return { library, diamond, inspector };
}

it.each([
  ["Weight", "11", "8", "61", "1 to 60"],
  ["Clustering", "42", "55", "101", "0 to 100"],
])(
  "preserves a bad %s value and commits the Auto click as one edit",
  async (label, next, previous, invalid, limits) => {
    const user = userEvent.setup();
    const { inspector } = await openSymbolsInspector(user, `exact-${label}`);
    const field = inspector.getByRole("spinbutton", { name: `${label} value` });
    const undo = screen.getByRole("button", { name: "Undo" });
    for (const value of ["", "1.5", invalid]) {
      await user.clear(field);
      if (value) await user.type(field, value);
      await user.keyboard("{Enter}");
      expect(field).toHaveDisplayValue(value);
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(field).toHaveAccessibleDescription(new RegExp(limits, "u"));
      expect(undo).toBeDisabled();
    }
    await user.click(field);
    await user.keyboard("{Escape}");
    expect(field).toHaveDisplayValue(previous);
    await user.clear(field);
    await user.type(field, next);
    const auto = inspector.getByRole("button", { name: `${label}: Auto` });
    if (label === "Weight") await user.click(auto);
    else {
      await user.tab();
      await user.tab();
      expect(auto).toHaveFocus();
      await user.keyboard("{Enter}");
    }
    expect(field).toHaveDisplayValue(next);
    expect(
      inspector.getByRole("button", { name: `${label}: ◆ Locked` }),
    ).toBeVisible();
    await user.click(undo);
    expect(field).toHaveDisplayValue(previous);
    expect(undo).toBeDisabled();
  },
);

it("shows Solar Ways rule awards and opens their rule editor", async () => {
  const user = userEvent.setup();
  const { diamond: ember, inspector } = await openSymbolsInspector(
    user,
    "ways-symbol-pays",
    "Start 243 Ways",
    "Ember",
  );
  expect(ember).toHaveAccessibleDescription(/per way/u);
  expect(inspector.getByText("0.125× per way")).toBeVisible();
  expect(inspector.getByText("0.25× per way")).toBeVisible();
  vi.spyOn(scenarioClient, "evaluateScenario").mockResolvedValue({
    total: 0n,
    trace: [],
    candidates: undefined,
  });
  await user.click(
    inspector.getByRole("button", { name: "Open in Win Rules →" }),
  );
  expect(
    screen.getByRole("heading", { name: /win rules/i, level: 1 }),
  ).toBeVisible();
  vi.restoreAllMocks();
});

it("shows the real Prism cluster awards with their match counts", async () => {
  const { diamond: prism, inspector } = await openSymbolsInspector(
    userEvent.setup(),
    "cluster-symbol-pays",
    "Start Cluster & Effects",
    "Prism",
  );
  expect(prism).toHaveAccessibleDescription(/15: 25×/u);
  expect(inspector.getByText("4 matches").nextElementSibling).toHaveTextContent(
    "2×",
  );
  expect(
    inspector.getByText("15 matches").nextElementSibling,
  ).toHaveTextContent("25×");
});

it("keeps line and ways schedules separate and applies each rule's minimum and symbol filter", () => {
  const draft = {
    ...orchardLines,
    winRules: {
      ...classicWinRules,
      rules: [
        ...classicWinRules.rules.map((rule) => ({
          ...rule,
          minimum: 5,
          symbols: ["diamond"],
        })),
        ...classicWinRules.rules.map((rule) => ({
          ...rule,
          id: "ways",
          kind: "ways" as const,
          minimum: 4,
          within: "sum" as const,
          symbols: ["diamond"],
          awards: [{ count: 4, amount: "1500000" }],
        })),
      ],
    },
  };
  expect(symbolPays(draft, "diamond").map(({ pays }) => pays)).toEqual([
    [{ count: 5, pay: "25×" }],
    [{ count: 4, pay: "1.5× per way" }],
  ]);
  expect(symbolPaySummary(draft, "diamond", 5)).toBe("See pays");
  expect(symbolPays(draft, "lemon")).toEqual([]);
});

it("commits a slider drag as a single undoable step and toggles lock pills", async () => {
  const user = userEvent.setup();
  const { diamond, inspector } = await openSymbolsInspector(
    user,
    "symbols-slider",
  );

  expect(diamond).toHaveAttribute("aria-pressed", "true");
  expect(inspector.getByText("Premium · symbol 5 of 6")).toBeVisible();
  expect(inspector.getByText("8.0% target share")).toBeVisible();
  expect(inspector.getByText("25×")).toBeVisible();

  const settings = inspector
    .getByText("Symbol settings")
    .closest("details") as HTMLDetailsElement;
  expect(settings.open).toBe(false);

  const weightSlider = inspector.getByRole("slider", { name: "Weight" });
  expect(weightSlider).toHaveValue("8");

  fireEvent.pointerDown(weightSlider, { button: 0, pointerId: 1 });
  fireEvent.change(weightSlider, { target: { value: "12" } });
  fireEvent.change(weightSlider, { target: { value: "20" } });
  fireEvent.pointerUp(weightSlider, { button: 0, pointerId: 1 });

  expect(weightSlider).toHaveValue("20");
  expect(
    inspector.getByRole("button", { name: "Weight: ◆ Locked" }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(weightSlider).toHaveValue("8");
  expect(inspector.getByRole("button", { name: "Weight: Auto" })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Redo" }));
  expect(weightSlider).toHaveValue("20");
  expect(
    inspector.getByRole("button", { name: "Weight: ◆ Locked" }),
  ).toBeVisible();

  await user.click(inspector.getByRole("button", { name: "Weight: ◆ Locked" }));
  expect(inspector.getByRole("button", { name: "Weight: Auto" })).toBeVisible();

  const clusteringPill = inspector.getByRole("button", {
    name: "Clustering: Auto",
  });
  await user.click(clusteringPill);
  expect(
    inspector.getByRole("button", { name: "Clustering: ◆ Locked" }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(
    inspector.getByRole("button", { name: "Clustering: Auto" }),
  ).toBeVisible();
});

it("navigates to Reels and Paytable from the Symbol inspector actions", async () => {
  const user = userEvent.setup();
  const { inspector } = await openSymbolsInspector(user, "symbols-nav");

  await user.click(inspector.getByRole("button", { name: "Open in Reels →" }));
  expect(
    screen.getByRole("button", {
      name: "Reel 1, stop 3, Diamond, visible middle",
    }),
  ).toHaveAttribute("aria-pressed", "true");

  await user.click(screen.getByRole("button", { name: "Symbols" }));
  await user.click(screen.getByRole("button", { name: "Open in Paytable →" }));
  expect(
    screen.getByRole("button", { name: "Diamond, 5 matches, 25×, Auto" }),
  ).toHaveAttribute("aria-pressed", "true");
});

it("summarizes the selected mode's win rules without changing the draft", async () => {
  const user = userEvent.setup();
  const value = decodeLinesDraft({
    ...orchardFreeSpins,
    modeOverrides: {
      "free-spins": {
        ...orchardFreeSpins.modeOverrides?.["free-spins"],
        winRules: {
          ...classicWinRules,
          rules: classicWinRules.rules.map((rule) => ({
            ...rule,
            kind: "ways",
            minimum: 3,
            within: "sum",
            symbols: ["cherry"],
            awards: [{ count: 3, amount: "500000" }],
          })),
        },
      },
    },
  });
  const draft = createStudioDraft(value, decodeLinesDraft, "base");
  const source = studioRegistry.sources.find(
    ({ id }) => id === "orchard-free-spins",
  )!;
  render(
    <StudioShell
      available={["game", "targets"]}
      draft={draft}
      registry={studioRegistry}
      source={source}
      stage="game"
      visible
      onStage={() => undefined}
      exitButton={null}
    />,
  );

  const revision = draft.revision.get().id;
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  const header = () =>
    within(document.querySelector<HTMLElement>('[data-tour="symbols-card"]')!);
  const gridRow = () =>
    within(screen.getByRole("region", { name: "Game summary" })).getByText(
      "Grid",
    ).nextElementSibling;
  expect(header().getByText("6 symbols · weight 100")).toBeVisible();
  expect(gridRow()).toHaveTextContent("5×3 Lines");

  const picker = screen.getByRole("combobox", { name: "Game mode" });
  const diamond = screen.getByRole("button", { name: "Diamond" });
  expect(diamond).toHaveAccessibleDescription(/3×/u);
  await user.click(diamond);
  await user.selectOptions(picker, "free-spins");
  expect(header().getByText("6 symbols · weight 100")).toBeVisible();
  expect(diamond).toHaveAccessibleDescription(/No pays/u);
  expect(screen.getByText("No pays", { selector: "p" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cherry" }));
  expect(screen.getByText("0.5× per way")).toBeVisible();
  act(() => draft.select(null));
  expect(gridRow()).toHaveTextContent("5×3 Ways");
  await user.selectOptions(picker, "base");
  expect(gridRow()).toHaveTextContent("5×3 Lines");
  expect(draft.revision.get().id).toBe(revision);
});

it("renders dynamic grid badges, staggered inactive overview tiles, quick link to Win Rules, and dynamic max-match copy", async () => {
  vi.spyOn(scenarioClient, "evaluateScenario").mockResolvedValue({
    total: 0n,
    trace: [],
    candidates: undefined,
  });
  const user = userEvent.setup();
  const staggered = resizeDraftDimensions(
    decodeLinesDraft(orchardLines),
    { reels: 6, rows: 5 },
    { heights: [3, 4, 5, 5, 4, 3], inactive: [[2, 2]] },
  );
  const draft = createStudioDraft(staggered, decodeLinesDraft, "base");
  const source = studioRegistry.sources[0]!;
  render(
    <StudioShell
      available={["game", "targets", "optimize"]}
      draft={draft}
      registry={studioRegistry}
      source={source}
      modes={studioRegistry.modes(staggered)}
      stage="game"
      visible
      onStage={() => undefined}
      exitButton={null}
    />,
  );

  const grid = await screen.findByRole("group", { name: "Game overview grid" });
  expect(grid.style.getPropertyValue("--grid-reels")).toBe("6");
  expect(grid).toHaveAttribute("data-dense", "true");
  const inactiveTile = within(grid).getByRole("img", {
    name: "Inactive reel 3, row 3",
  });
  expect(inactiveTile).toBeVisible();
  expect(inactiveTile).toHaveClass("studio-overview-tile-inactive");
  expect(inactiveTile).not.toHaveClass("studio-overview-tile");
  expect(screen.getByRole("heading", { name: "Game overview" })).toBeVisible();

  const quickLink = screen.getByRole("button", {
    name: /Grid dimensions 6×5, open Win Rules/i,
  });
  expect(quickLink).toHaveTextContent("6×5 (23 cells)");

  await user.click(screen.getByRole("button", { name: "Symbols" }));
  expect(screen.getByText("6 of a kind")).toBeVisible();
  await user.click(
    within(screen.getByRole("group", { name: "Symbol library" })).getByRole(
      "button",
      { name: "Diamond" },
    ),
  );
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  expect(inspector.getByText("5 matches")).toBeVisible();
  expect(inspector.queryByText("6 matches")).not.toBeInTheDocument();
  expect(inspector.getByLabelText("Diamond stops per reel")).toHaveTextContent(
    "R6",
  );

  await user.click(screen.getByRole("button", { name: "Overview" }));
  await user.click(
    screen.getByRole("button", {
      name: /Grid dimensions 6×5, open Win Rules/i,
    }),
  );
  await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
  expect(screen.getByRole("region", { name: "Grid dimensions" })).toBeVisible();
  vi.restoreAllMocks();
});

it("isolates LinesPreview inactive cells from overview tile classes", () => {
  const staggered = resizeDraftDimensions(
    decodeLinesDraft(orchardLines),
    { reels: 5, rows: 4 },
    { heights: [3, 4, 4, 4, 3], inactive: [[2, 2]] },
  );
  const draft = createStudioDraft(staggered, decodeLinesDraft, "base");
  const { container } = render(
    <LinesPreview
      draft={draft}
      stage="game"
      available={["game"]}
      inspect={() => undefined}
      openStage={() => undefined}
    />,
  );
  const windowEl = container.querySelector(".studio-symbol-window");
  expect(windowEl).not.toBeNull();
  const inactiveSlots = windowEl!.querySelectorAll(
    ".studio-symbol-window-inactive",
  );
  expect(inactiveSlots).toHaveLength(3);
  expect(
    windowEl!.querySelectorAll(".studio-overview-tile-inactive"),
  ).toHaveLength(0);
});

function openLibrary(value: LinesDraft, mode = "base") {
  const draft = createStudioDraft(value, decodeLinesDraft, mode);
  gameView(draft).set("Symbols");
  const view = render(
    <SymbolsLibrary
      draft={draft}
      stage="game"
      available={["game"]}
      inspect={draft.select}
      openStage={() => undefined}
      shellSections
    />,
  );
  const card = within(
    view.container.querySelector<HTMLElement>('[data-tour="symbols-card"]')!,
  );
  const row = (name: string) => card.getByRole("button", { name });
  const readout = () =>
    view.container.querySelector(".studio-symbol-share-readout")!.textContent;
  const legend = () =>
    within(card.getByRole("list", { name: "Share of weight" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent);
  const bar = () =>
    [...view.container.querySelectorAll<HTMLElement>(".studio-symbol-mix span")]
      .map((part) => part.style.flexGrow)
      .join(" ");
  return { ...view, draft, card, row, readout, legend, bar };
}

/** Hand counts: five reels of 10 stops hold Cherry 15, Lemon 10, Bell 10 and 5 of each other symbol. */
it("compares each symbol's weight share with its share of equal reel stops", async () => {
  const user = userEvent.setup();
  const { card, row, readout, legend, bar } = openLibrary(orchardLines);
  expect(card.getByText("6 symbols · weight 100")).toBeVisible();
  expect(legend()).toEqual([
    "Cherry 30.0%",
    "Lemon 25.0%",
    "Bell 20.0%",
    "Star 12.0%",
    "Diamond 8.0%",
    "Seven 5.0%",
  ]);
  expect(bar()).toBe("30 25 20 12 8 5");
  const rest =
    "Point to or select a symbol to compare its weight with its reel stops.";
  expect(readout()).toBe(rest);
  const star = "12.0% of weight, 10.0% of reel stops (5 of 50)";
  expect(row("Star")).toHaveAccessibleDescription(
    new RegExp(star.replace(/[()]/gu, "\\$&"), "u"),
  );
  await user.hover(row("Star"));
  expect(readout()).toBe(`Star: ${star}`);
  expect(card.getByTestId("symbol-mix")).toHaveAttribute("data-dimmed");
  await user.unhover(row("Star"));
  expect(readout()).toBe(rest);
  expect(card.getByTestId("symbol-mix")).not.toHaveAttribute("data-dimmed");
});

it("shows the hovered symbol before the focused one, and that before the selected one", async () => {
  const user = userEvent.setup();
  const { draft, row, readout, container } = openLibrary(orchardLines);
  act(() => draft.select({ kind: "symbol", id: "bell" }));
  expect(readout()).toMatch(/^Bell: /u);
  act(() => row("Star").focus());
  expect(readout()).toMatch(/^Star: /u);
  const segment = container.querySelector<HTMLElement>(
    '.studio-symbol-mix span[data-symbol="seven"]',
  )!;
  await user.hover(segment);
  expect(readout()).toMatch(/^Seven: /u);
  expect(segment).not.toHaveAttribute("tabindex");
  await user.unhover(segment);
  expect(readout()).toMatch(/^Star: /u);
  act(() => row("Star").blur());
  expect(readout()).toMatch(/^Bell: /u);
});

it("counts stops across reels of different lengths", () => {
  const [first = [], second = [], ...others] = orchardLines.strips;
  const { row } = openLibrary({
    ...orchardLines,
    strips: [[...first, "star"], [...second, "cherry", "cherry"], ...others],
  });
  // 53 stops: Star 6, Cherry 17.
  expect(row("Star")).toHaveAccessibleDescription(
    /12\.0% of weight, 11\.3% of reel stops \(6 of 53\)/u,
  );
  expect(row("Cherry")).toHaveAccessibleDescription(
    /30\.0% of weight, 32\.1% of reel stops \(17 of 53\)/u,
  );
});

it("counts the active mode's own reels", () => {
  const override = orchardFreeSpins.modeOverrides!["free-spins"]!;
  const [first = [], ...others] = override.reels!.strips;
  const value: LinesDraft = {
    ...orchardFreeSpins,
    modeOverrides: {
      "free-spins": {
        ...override,
        reels: {
          ...override.reels!,
          source: "cyclic",
          strips: [[...first, "star"], ...others],
        },
      },
    },
  };
  // Base: 60 stops with 5 Stars. Free Spins, made cyclic: 61 with 6.
  expect(openLibrary(value).row("Star")).toHaveAccessibleDescription(
    /8\.3% of reel stops \(5 of 60\)/u,
  );
  cleanup();
  const child = openLibrary(value, "free-spins");
  expect(child.row("Star")).toHaveAccessibleDescription(
    /9\.8% of reel stops \(6 of 61\)/u,
  );
  expect(
    child.card.getByText(/Symbols are shared across all game modes\./u),
  ).toBeVisible();
});

it.each([
  [undefined, "12.0%"],
  // Star's own cell weight of 24 replaces 12: 24 of 112.
  [[["star", 24]] as const, "21.4%"],
])(
  "shows the chance per cell with independent cells (%#)",
  async (cellWeights, chance) => {
    const user = userEvent.setup();
    const { card, row, readout } = openLibrary({
      ...orchardLines,
      source: "independent",
      ...(cellWeights && { cellWeights }),
    });
    expect(readout()).toBe(
      "Point to or select a symbol to compare its weight with its chance per cell.",
    );
    await user.hover(row("Star"));
    expect(readout()).toBe(`Star: 12.0% of weight, ${chance} chance per cell`);
    expect(
      card.getByText(
        "Weights set each cell’s chance, unless you set cell weights in Reels.",
      ),
    ).toBeVisible();
  },
);

it("leaves a disabled symbol out of the bar, legend and total", async () => {
  const user = userEvent.setup();
  const { card, row, readout, legend, bar } = openLibrary({
    ...orchardLines,
    symbols: orchardLines.symbols.map((symbol) =>
      symbol.id === "seven" ? { ...symbol, enabled: false } : symbol,
    ),
    strips: orchardLines.strips.map((strip) =>
      strip.map((id) => (id === "seven" ? "cherry" : id)),
    ),
  });
  expect(card.getByText("6 symbols · weight 95")).toBeVisible();
  expect(legend()).toHaveLength(5);
  expect(bar()).toBe("30 25 20 12 8");
  expect(row("Star")).toHaveAccessibleDescription(/12\.6% of weight/u);
  await user.hover(row("Seven"));
  expect(readout()).toBe("Seven: disabled, so it has no share");
  expect(row("Seven")).toHaveAccessibleDescription(
    /disabled, so it has no share/u,
  );
  expect(card.getByTestId("symbol-mix")).not.toHaveAttribute("data-dimmed");
});

it("moves the bar with a weight but not the stop share until the reels change", () => {
  const { draft, row, bar } = openLibrary(orchardLines);
  act(() =>
    draft.edit("Weigh Star", (value) => ({
      ...value,
      symbols: value.symbols.map((symbol) =>
        symbol.id === "star"
          ? { ...symbol, weight: { ...symbol.weight, value: 24 } }
          : symbol,
      ),
    })),
  );
  expect(bar()).toBe("30 25 20 24 8 5");
  expect(row("Star")).toHaveAccessibleDescription(
    /21\.4% of weight, 10\.0% of reel stops \(5 of 50\)/u,
  );
});

it("shows 0.0% rather than NaN with nothing to share", () => {
  const { row } = openLibrary({
    ...orchardLines,
    symbols: orchardLines.symbols.map((symbol) => ({
      ...symbol,
      weight: { ...symbol.weight, value: 0 },
    })),
    strips: orchardLines.strips.map(() => []),
  });
  expect(row("Star")).toHaveAccessibleDescription(
    /0\.0% of weight, 0\.0% of reel stops \(0 of 0\)/u,
  );
});
