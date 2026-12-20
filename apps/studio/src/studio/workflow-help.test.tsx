import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TourHostContext } from "../stage-kit/signals";
import type { TourHostContextValue } from "../stage-kit/signals";
import { WorkflowHelp } from "./workflow-help";

function makeTourHost(
  overrides: Partial<TourHostContextValue> = {},
): TourHostContextValue {
  return {
    active: false,
    loading: false,
    launchId: null,
    startTour: vi.fn(),
    endTour: vi.fn(),
    setSheetDock: vi.fn(),
    stickyHeight: 56,
    setStickyHeight: vi.fn(),
    pinToolbar: false,
    setPinToolbar: vi.fn(),
    ...overrides,
  };
}

describe("WorkflowHelp tour popover", () => {
  it("auto-expands the current stage with accessible badge, supports disclosure toggles, arrow keys, and Escape focus return", async () => {
    const user = userEvent.setup();
    const host = makeTourHost();

    render(
      <TourHostContext.Provider value={host}>
        <WorkflowHelp stage="game" />
      </TourHostContext.Provider>,
    );

    const trigger = screen.getByRole("button", { name: "Help" });
    await user.click(trigger);

    const popover = screen.getByRole("dialog", { name: "Live tour" });
    expect(popover).toBeVisible();

    const liveTour = within(popover).getByRole("button", {
      name: /^Start live tour\s+Hands-free · ~2m$/u,
    });
    expect(liveTour).toBeVisible();
    const gameStage = within(popover).getByRole("button", {
      name: /^Game\s+Current$/u,
    });
    expect(gameStage).toHaveAttribute("aria-current", "location");

    const gameChevron = within(popover).getByRole("button", {
      name: "Game subsections",
    });
    expect(gameChevron).toHaveAttribute("aria-expanded", "true");
    expect(
      within(popover).getByRole("button", { name: "Overview" }),
    ).toBeVisible();

    const analyzeChevron = within(popover).getByRole("button", {
      name: "Analyze subsections",
    });
    expect(analyzeChevron).toHaveAttribute("aria-expanded", "false");
    await user.click(analyzeChevron);
    expect(analyzeChevron).toHaveAttribute("aria-expanded", "true");
    expect(
      within(popover).getByRole("button", { name: /^Results/u }),
    ).toBeVisible();

    // Arrow key navigation across enabled buttons
    liveTour.focus();
    await user.keyboard("{ArrowDown}");
    expect(gameStage).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(liveTour).toHaveFocus();

    // Escape closes popover and restores focus to trigger
    await user.keyboard("{Escape}");
    expect(popover).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("launches Overview leaf tour when clicked and blocks launch while pending edit is active", async () => {
    const user = userEvent.setup();
    const startTour = vi.fn();
    const host = makeTourHost({ startTour });

    const { rerender } = render(
      <TourHostContext.Provider value={host}>
        <WorkflowHelp stage="game" />
      </TourHostContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "Help" }));
    await user.click(
      screen.getByRole("button", {
        name: /^Start live tour\s+Hands-free · ~2m$/u,
      }),
    );
    const launcher = screen.getByRole("button", { name: "Help" });
    expect(startTour).toHaveBeenCalledWith("quick", launcher);

    await user.click(screen.getByRole("button", { name: "Help" }));
    await user.click(screen.getByRole("button", { name: "Overview" }));
    expect(startTour).toHaveBeenCalledWith("game:overview", launcher);

    rerender(
      <TourHostContext.Provider value={host}>
        <WorkflowHelp stage="game" pendingBlocked />
      </TourHostContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "Help" }));
    expect(
      screen.getByRole("button", {
        name: /^Start live tour\s+Hands-free · ~2m$/u,
      }),
    ).toBeDisabled();
    expect(
      screen.getByText(/Apply or discard your pending inspector edit/u),
    ).toBeVisible();
  });

  it("renders compact switcher and End tour menu while a tour is active", async () => {
    const user = userEvent.setup();
    const endTour = vi.fn();
    const startTour = vi.fn();
    const host = makeTourHost({
      active: true,
      launchId: "game:overview",
      startTour,
      endTour,
    });

    render(
      <TourHostContext.Provider value={host}>
        <WorkflowHelp stage="game" />
      </TourHostContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "Help" }));
    const popover = screen.getByRole("dialog", { name: "Live tour" });
    expect(within(popover).getByText("Tour active")).toBeVisible();
    expect(
      within(popover).getByRole("button", {
        name: /^Start live tour\s+Hands-free · ~2m$/u,
      }),
    ).toBeVisible();
    await user.click(within(popover).getByRole("button", { name: "End tour" }));
    expect(endTour).toHaveBeenCalledTimes(1);
  });

  it("shows Restart live tour when the live tour is active", async () => {
    const user = userEvent.setup();
    const startTour = vi.fn();
    const host = makeTourHost({
      active: true,
      launchId: "quick",
      startTour,
    });

    render(
      <TourHostContext.Provider value={host}>
        <WorkflowHelp stage="game" />
      </TourHostContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "Help" }));
    const popover = screen.getByRole("dialog", { name: "Live tour" });
    const restartBtn = within(popover).getByRole("button", {
      name: /^Restart live tour\s+Hands-free · ~2m$/u,
    });
    expect(restartBtn).toBeVisible();
    await user.click(restartBtn);
    expect(startTour).toHaveBeenCalledWith(
      "quick",
      screen.getByRole("button", { name: "Help" }),
    );
  });
});
