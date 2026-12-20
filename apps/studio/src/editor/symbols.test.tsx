import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { StudioHost } from "../studio/host";
import { decodeLinesDraft, resizeDraftDimensions } from "../model/lines-draft";
import * as scenarioClient from "./lines-scenario-client";
import { orchardLines } from "../model/lines-starter";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { classicWinRules } from "../round-contract/win-rules";
import { studioRegistry } from "../studio/production";
import { StudioShell } from "../studio/shell";
import { LinesPreview } from "./symbols-library";

async function openSymbolsInspector(
  user: ReturnType<typeof userEvent.setup>,
  viewer: string,
) {
  render(<StudioHost registry={studioRegistry} viewer={viewer} />);
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  const library = within(screen.getByRole("group", { name: "Symbol library" }));
  const diamond = library.getByRole("button", { name: "Diamond" });
  await user.click(diamond);
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  return { library, diamond, inspector };
}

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
  const base = "6 symbols · 100 total weight · 5×3 Lines";
  const freeSpins = "6 symbols · 100 total weight · 5×3 Ways · Free Spins";
  expect(screen.getByText(base)).toBeVisible();

  const picker = screen.getByRole("combobox", { name: "Game mode" });
  await user.selectOptions(picker, "free-spins");
  expect(screen.getByText(freeSpins)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Overview" }));
  expect(screen.queryByText(freeSpins)).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  expect(screen.getByText(freeSpins)).toBeVisible();
  await user.selectOptions(picker, "base");
  expect(screen.getByText(base)).toBeVisible();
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

  const grid = screen.getByRole("group", { name: "Game overview grid" });
  expect(grid.style.getPropertyValue("--grid-reels")).toBe("6");
  expect(grid).toHaveAttribute("data-dense", "true");
  const inactiveTile = within(grid).getByRole("img", {
    name: "Inactive reel 3, row 3",
  });
  expect(inactiveTile).toBeVisible();
  expect(inactiveTile).toHaveClass("studio-overview-tile-inactive");
  expect(inactiveTile).not.toHaveClass("studio-overview-tile");
  expect(screen.getByText(/6×5 cyclic Lines · 6 reels/)).toBeVisible();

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
