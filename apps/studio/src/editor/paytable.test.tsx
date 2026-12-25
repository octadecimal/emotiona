import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { fitSession } from "../fit/fit-session";
import { StudioHost } from "../studio/host";
import { decodeLinesDraft, resizeDraftDimensions } from "../model/lines-draft";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { orchardLines } from "../model/lines-starter";
import { paySelection } from "./paytable";
import { studioRegistry } from "../studio/production";
import { StudioShell } from "../studio/shell";

it("locks an exact pay only after validating its increment and restores it on undo", async () => {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="paytable-test" />);
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  expect(screen.queryByRole("button", { name: "Paytable" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  const cell = () =>
    screen.getByRole("button", { name: /^Diamond, 5 matches/ });
  await user.click(cell());
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  await user.click(inspector.getByRole("switch", { name: "Lock" }));
  const amount = inspector.getByLabelText("Award ×");
  await user.clear(amount);
  await user.type(amount, "25.05");
  await user.click(inspector.getByRole("button", { name: "Apply & lock" }));
  expect(inspector.getByRole("alert")).toHaveTextContent("multiple of 0.1×");
  expect(cell()).toHaveTextContent("25×");

  await user.clear(amount);
  await user.type(amount, "25.1");
  await user.click(inspector.getByRole("button", { name: "Apply & lock" }));
  expect(cell()).toHaveAccessibleName("Diamond, 5 matches, 25.1×, Locked");
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(cell()).toHaveAccessibleName("Diamond, 5 matches, 25×, Auto");
});

it("preserves unapplied paytable input when preview capability is withdrawn", async () => {
  const user = userEvent.setup();
  function host(available: boolean) {
    return (
      <StudioHost
        registry={
          available
            ? studioRegistry
            : { ...studioRegistry, capabilities: new Set() }
        }
        viewer="paytable-rollback"
      />
    );
  }
  const { rerender } = render(host(true));
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  await user.click(screen.getByRole("button", { name: /^Cherry, 3 matches/ }));
  await user.click(screen.getByRole("switch", { name: "Lock" }));
  const amount = screen.getByLabelText("Award ×");
  await user.clear(amount);
  await user.type(amount, "0.3");

  act(() => {
    flushSync(() => {
      rerender(host(false));
    });
  });
  expect(screen.queryByRole("table", { name: "Paytable" })).toBeNull();
  expect(amount).not.toBeVisible();
  expect(amount).toHaveValue("0.3");
  expect(
    screen.getByRole("button", { name: "Discard unapplied Game input" }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Orchard Lines" }));
  await user.click(screen.getByRole("button", { name: "Studio home" }));
  expect(screen.getByRole("alertdialog")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  act(() => {
    flushSync(() => {
      rerender(host(true));
    });
  });
  await user.click(
    within(screen.getByRole("complementary", { name: "Inspector" })).getByRole(
      "button",
      { name: "Apply & lock" },
    ),
  );
  expect(
    screen.getByRole("button", { name: "Cherry, 3 matches, 0.3×, Locked" }),
  ).toBeVisible();
});

it("recovers or discards the default increment across stage switch and capability rollback", async () => {
  const user = userEvent.setup();
  const host = (gameAvailable: boolean) => (
    <StudioHost
      registry={{
        ...studioRegistry,
        capabilities: gameAvailable
          ? studioRegistry.capabilities
          : new Set(["lines-targets"]),
      }}
      viewer="paytable-increment-rollback"
    />
  );
  const { rerender } = render(host(true));
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  await user.click(inspector.getByText("Paytable settings"));
  const increment = () =>
    inspector.getByRole("textbox", { name: "Default increment (×)" });
  const undo = screen.getByRole("button", { name: "Undo" });
  const incrementInput = increment();
  await user.clear(incrementInput);
  await user.type(incrementInput, "0.05");

  await user.click(screen.getByRole("button", { name: "Targets" }));
  expect(
    screen.getByText(/Unapplied default pay increment edit in Game/),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Game" }));
  expect(increment()).toHaveValue("0.05");

  act(() => {
    flushSync(() => {
      rerender(host(false));
    });
  });
  expect(incrementInput).not.toBeVisible();
  expect(incrementInput).toHaveValue("0.05");
  await user.click(
    screen.getByRole("button", { name: "Discard unapplied Game input" }),
  );
  expect(undo).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "2× payout" }));
  expect(screen.getByRole("heading", { name: "2× payout" })).toBeVisible();

  act(() => {
    flushSync(() => {
      rerender(host(true));
    });
  });
  await user.click(screen.getByRole("button", { name: "Game" }));
  expect(increment()).toHaveValue("0.1");
  expect(inspector.queryByRole("button", { name: "Set increment" })).toBeNull();

  await user.clear(increment());
  await user.type(increment(), "0.05");
  act(() => {
    flushSync(() => {
      rerender(host(false));
    });
  });
  act(() => {
    flushSync(() => {
      rerender(host(true));
    });
  });
  expect(increment()).toHaveValue("0.05");
  await user.click(inspector.getByRole("button", { name: "Set increment" }));
  expect(increment()).toHaveValue("0.05");
  await user.click(undo);
  expect(increment()).toHaveValue("0.1");
});

it("discloses ties and restores focus when applying or canceling a progression or Inspector edit", async () => {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="paytable-tie" />);
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  const lemon = screen.getByRole("button", { name: /^Lemon, 4 matches/ });
  await user.click(lemon);
  const steep = () => screen.getByRole("button", { name: "Steep" });
  await user.click(steep());
  expect(screen.getByText(/equal awards are kept tied/i)).toBeVisible();
  expect(lemon).toHaveTextContent("0.5×");
  await user.click(screen.getByRole("button", { name: "Cancel preview" }));
  expect(steep()).toHaveFocus();
  const policy = () => screen.getByLabelText("Optimizer control");
  const tie = () =>
    screen.getByRole("checkbox", { name: "Keep equal awards tied" });
  await user.click(screen.getByText("Advanced"));
  await user.click(tie());
  await user.click(screen.getByRole("button", { name: "Cancel edit" }));
  expect(policy()).toHaveFocus();
  expect(tie()).toBeChecked();
  await user.click(tie());
  await user.click(
    within(screen.getByRole("complementary", { name: "Inspector" })).getByRole(
      "button",
      { name: "Set automatic" },
    ),
  );
  expect(policy()).toHaveFocus();
  expect(tie()).not.toBeChecked();
  await user.click(steep());
  expect(lemon).toHaveAccessibleName(/proposed 1×/);
  await user.click(screen.getByRole("button", { name: "Apply to row" }));
  expect(steep()).toHaveFocus();
  expect(lemon).toHaveTextContent("1×");
});

it("previews an exact moved bound, rejects tier conflicts and identifies an unselected infeasible row", async () => {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="paytable-bounds" />);
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  const diamond = (count: number) =>
    screen.getByRole("button", {
      name: new RegExp(`^Diamond, ${count} matches`, "u"),
    });
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  const fill = async (name: string, value: string) => {
    const input = inspector.getByLabelText(name);
    await user.clear(input);
    await user.type(input, value);
  };
  await user.click(diamond(5));
  await user.selectOptions(
    inspector.getByLabelText("Optimizer control"),
    "Bounded",
  );
  await fill("Cell increment (×)", "0.05");
  await fill("Maximum ×", "27");
  await fill("Minimum ×", "26.01");
  expect(inspector.getByText(/25×.*26.05×/)).toBeVisible();
  expect(diamond(5)).toHaveTextContent("25×");
  await user.click(inspector.getByRole("button", { name: "Apply bounds" }));
  expect(diamond(5)).toHaveTextContent("26.05×");
  await user.click(diamond(4));
  await user.selectOptions(
    inspector.getByLabelText("Optimizer control"),
    "Bounded",
  );
  await fill("Minimum ×", "2");
  await fill("Maximum ×", "2.2");
  expect(inspector.getByRole("alert")).toHaveTextContent(/tier.*Star/i);
  expect(
    inspector.getByRole("button", { name: "Apply bounds" }),
  ).toBeDisabled();
  expect(diamond(4)).toHaveTextContent("5×");
  await user.click(inspector.getByRole("button", { name: "Cancel edit" }));
  await user.click(inspector.getByRole("switch", { name: "Lock" }));
  await fill("Award ×", "2");
  await user.click(inspector.getByRole("button", { name: "Apply & lock" }));
  await user.click(screen.getByRole("button", { name: /^Cherry, 5 matches/ }));
  expect(screen.getByText(/Diamond has no feasible progression/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Show Diamond" }));
  expect(diamond(4)).toHaveAttribute("aria-pressed", "true");
  expect(
    inspector.getByRole("heading", { name: "Diamond · 4 matches" }),
  ).toBeVisible();
  diamond(4).focus();
  await user.keyboard("{ArrowRight}");
  expect(diamond(5)).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(diamond(5)).toHaveAttribute("aria-pressed", "true");
});

it("portals the paytable inspector without duplicating labels and supports unlock, reel navigation, and row fit", async () => {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="paytable-portal" />);
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Paytable" }));

  const game = within(screen.getByRole("region", { name: "Game" }));
  expect(
    game.queryByRole("button", { name: "Fit this paytable row" }),
  ).toBeNull();
  expect(
    game.queryByRole("textbox", { name: "Default increment (×)" }),
  ).toBeNull();

  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  // Active cell defaults to Cherry · 5 matches without duplicating LinesInspector labels.
  expect(screen.getAllByLabelText("Optimizer control")).toHaveLength(1);
  expect(
    inspector.getByRole("heading", { name: "Cherry · 5 matches" }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: /^Diamond, 5 matches/ }));
  expect(screen.getAllByLabelText("Optimizer control")).toHaveLength(1);
  await user.click(inspector.getByRole("switch", { name: "Lock" }));
  await user.click(inspector.getByRole("button", { name: "Apply & lock" }));
  expect(
    screen.getByRole("button", { name: "Diamond, 5 matches, 25×, Locked" }),
  ).toBeVisible();

  await user.click(inspector.getByRole("switch", { name: "Lock" }));
  expect(
    screen.getByRole("button", { name: "Diamond, 5 matches, 25×, Auto" }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(
    screen.getByRole("button", { name: "Diamond, 5 matches, 25×, Locked" }),
  ).toBeVisible();

  await user.click(
    inspector.getByRole("button", { name: "Fit this paytable row" }),
  );
  expect(screen.getByRole("heading", { name: "Optimize" })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Game" }));
  await user.click(inspector.getByRole("button", { name: "Find on reels →" }));
  expect(screen.getByRole("group", { name: "Reel bank" })).toBeVisible();
});

it("enables Fit this paytable row on Free Spins with PoolExclusion and pre-selects the matching genetic scope", async () => {
  const user = userEvent.setup();
  const realGame = decodeLinesDraft({
    ...orchardFreeSpins,
    maximumReturnPolicy: { version: 1, kind: "pool-exclusion" },
  });
  const draft = createStudioDraft(realGame, decodeLinesDraft, "base");
  const onStage = vi.fn();
  render(
    <StudioShell
      available={["game", "targets", "optimize"]}
      draft={draft}
      registry={studioRegistry}
      source={studioRegistry.sources[0]!}
      modes={studioRegistry.modes(realGame)}
      stage="game"
      visible
      onStage={onStage}
      exitButton={null}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  const fitBtn = inspector.getByRole("button", {
    name: "Fit this paytable row",
  });
  expect(fitBtn).toBeEnabled();
  await user.click(fitBtn);
  expect(onStage).toHaveBeenCalledWith("optimize");
  const session = fitSession(draft);
  expect(session.strategy.get()).toBe("genetic");
  expect(session.geneticScope.get()).toMatchObject({
    awards: true,
    reelCounts: false,
    paytableSymbolId: "cherry",
  });
});

it("renders dynamic 1..reels paytable columns, supports counts 6..8 in paySelection, and uses compact Curve labels", async () => {
  expect(paySelection({ kind: "paytable", id: "diamond:7" })).toEqual({
    symbolId: "diamond",
    count: 7,
  });
  expect(paySelection({ kind: "paytable", id: "diamond:8" })).toEqual({
    symbolId: "diamond",
    count: 8,
  });
  expect(paySelection({ kind: "paytable", id: "diamond:9" })).toBeUndefined();

  const user = userEvent.setup();
  const grid7 = resizeDraftDimensions(decodeLinesDraft(orchardLines), {
    reels: 7,
    rows: 7,
  });
  const draft = createStudioDraft(grid7, decodeLinesDraft, "base");
  const { container } = render(
    <StudioShell
      available={["game", "targets", "optimize"]}
      draft={draft}
      registry={studioRegistry}
      source={studioRegistry.sources[0]!}
      modes={studioRegistry.modes(grid7)}
      stage="game"
      visible
      onStage={() => undefined}
      exitButton={null}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Paytable" }));
  const table = screen.getByRole("table", { name: "Paytable" });
  expect(
    within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent?.replace(" · matches", "")),
  ).toEqual([
    "Symbol",
    "3 matches",
    "4 matches",
    "5 matches",
    "6 matches",
    "7 matches",
    "Shape",
    "Status",
  ]);

  const diamond7 = within(table).getByRole("button", {
    name: /^Diamond, 7 matches/u,
  });
  await user.click(diamond7);
  expect(diamond7).toHaveAttribute("aria-pressed", "true");

  const curveTexts = Array.from(
    container.querySelectorAll(".studio-pay-curve text"),
  ).map((node) => node.textContent);
  expect(curveTexts).toContain("7×");
  expect(curveTexts).not.toContain("7 matches");
});
it("opens the cell for keyboard editing and lets an uncommitted lock be reversed", async () => {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="paytable-keyboard" />);
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  const cell = screen.getByRole("button", { name: /^Diamond, 5 matches/ });
  cell.focus();
  await user.keyboard("{Enter}");
  const slider = screen.getByRole("slider", { name: "Exact award slider" });
  expect(slider).toHaveFocus();
  expect(slider).toHaveAttribute("aria-valuetext", "25×");

  const lock = screen.getByRole("switch", { name: "Lock" });
  await user.click(lock);
  expect(lock).toBeChecked();
  await user.click(lock);
  expect(lock).not.toBeChecked();
  expect(cell).toBeEnabled();
  expect(cell).toHaveAccessibleName("Diamond, 5 matches, 25×, Auto");

  await user.click(screen.getByRole("button", { name: "Set bounds" }));
  expect(screen.getByLabelText("Minimum ×")).toHaveFocus();
});

it.each(["0.5", "0.05"])(
  "uses the inherited step as soon as the %s override is cleared",
  async (override) => {
    const user = userEvent.setup();
    render(
      <StudioHost
        registry={studioRegistry}
        viewer={`paytable-step-${override}`}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
    await user.click(screen.getByRole("button", { name: "Paytable" }));
    await user.click(
      screen.getByRole("button", { name: /^Diamond, 5 matches/ }),
    );
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );
    const increment = () => inspector.getByLabelText("Cell increment (×)");
    await user.type(increment(), override);
    await user.click(inspector.getByRole("button", { name: "Set automatic" }));
    await user.click(inspector.getByRole("switch", { name: "Lock" }));
    await user.clear(increment());
    await user.click(inspector.getByRole("switch", { name: "Lock" }));
    expect(increment()).toHaveValue("");
    expect(
      inspector.getByRole("button", { name: "Set automatic" }),
    ).toBeEnabled();
    const step = within(
      inspector.getByRole("group", { name: "Cell step" }),
    ).getByRole("button", { name: "0.1×" });
    expect(step).toHaveAttribute("aria-pressed", "true");
    const slider = inspector.getByRole("slider", {
      name: "Exact award slider",
    });
    expect(slider).toHaveAttribute("max", "500");
    expect(slider).toHaveAttribute("aria-valuetext", "25×");
    await user.click(inspector.getByRole("button", { name: "Set automatic" }));
    expect(increment()).toHaveValue("");
    expect(
      inspector.getByText("Advanced").closest("summary"),
    ).toHaveTextContent("Auto · 0.1×");
  },
);

it("keeps Advanced closed until asked, marks unapplied settings and returns focus", async () => {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="paytable-advanced" />);
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  const summary = () => {
    const found = inspector.getByText("Advanced").closest("summary");
    if (!found) throw new Error("no Advanced summary");
    return found;
  };
  const details = () => summary().closest("details");
  expect(details()).not.toHaveAttribute("open");
  expect(summary()).toHaveTextContent("Auto · 0.1×");
  expect(summary()).not.toHaveTextContent("Not applied");
  expect(
    inspector.getByRole("button", { name: "Apply to row" }),
  ).toHaveAccessibleDescription(
    "Choose a shape above to preview it first. Locked cells stay as they are.",
  );

  await user.click(inspector.getByRole("switch", { name: "Lock" }));
  expect(
    inspector.getByRole("button", { name: "Apply to row" }),
  ).toHaveAccessibleDescription("Apply or cancel this edit first.");
  await user.click(inspector.getByRole("button", { name: "Cancel edit" }));
  expect(inspector.getByRole("switch", { name: "Lock" })).toHaveFocus();

  await user.click(summary());
  await user.click(inspector.getByRole("button", { name: "0.5×" }));
  expect(summary()).toHaveTextContent("Advanced Not applied Auto · 0.5×");
  await user.click(inspector.getByRole("button", { name: "Set automatic" }));
  expect(details()).toHaveAttribute("open");
  expect(inspector.getByLabelText("Optimizer control")).toHaveFocus();
  await user.click(screen.getByRole("button", { name: /^Cherry, 3 matches/ }));
  expect(details()).toHaveAttribute("open");
});
