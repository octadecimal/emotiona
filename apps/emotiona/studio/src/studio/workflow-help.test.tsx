import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { TourHostContext } from "../stage-kit/signals";
import type { TourHostContextValue } from "../stage-kit/signals";
import { tourMenu } from "../tour/menu";
import { AccountTopBar } from "./account-top-bar";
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

function renderTour(
  props: ComponentProps<typeof WorkflowHelp>,
  overrides: Partial<TourHostContextValue> = {},
) {
  const user = userEvent.setup();
  const host = makeTourHost(overrides);
  render(
    <TourHostContext.Provider value={host}>
      <WorkflowHelp {...props} />
    </TourHostContext.Provider>,
  );
  const trigger = screen.getByRole("button", { name: "Tour" });
  const open = async () => {
    await user.click(trigger);
    return screen.getByRole("dialog", { name: "Tour" });
  };
  return { user, host, trigger, open };
}

const button = (root: HTMLElement, name: string | RegExp) =>
  within(root).getByRole("button", { name });
const allTours = (root: HTMLElement) => button(root, "All tours");
const liveTour = /^Start live tour/u;

describe("the Tour popover", () => {
  it("offers the live tour and the section's tour, with every launch ID reachable", async () => {
    const { user, open, trigger } = renderTour({
      stage: "game",
      activeSectionId: "Win Rules",
    });
    const dialog = await open();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(within(dialog).getByRole("heading")).toHaveTextContent("Tour");
    expect(button(dialog, liveTour)).toHaveFocus();
    expect(within(dialog).getByText("This section")).toBeVisible();
    expect(button(dialog, "Start Win rules tour")).toBeEnabled();
    expect(allTours(dialog)).toHaveAttribute("aria-expanded", "false");
    expect(within(dialog).queryByRole("list")).toBeNull();

    await user.click(allTours(dialog));
    expect(allTours(dialog)).toHaveAttribute("aria-expanded", "true");
    const list = within(dialog).getByRole("list", { name: "All tours" });
    expect(allTours(dialog)).toHaveAttribute("aria-controls", list.id);
    expect(button(list, "Win rules tour Current")).toHaveAttribute(
      "aria-current",
      "location",
    );
    const reachable = new Set(
      [...dialog.querySelectorAll("[data-launch]")].map((node) =>
        node.getAttribute("data-launch"),
      ),
    );
    expect(reachable).toEqual(
      new Set([
        "quick",
        ...tourMenu.flatMap((stage) => [
          stage.id,
          ...stage.children.map((leaf) => leaf.id),
        ]),
      ]),
    );
    expect(reachable.size).toBe(20);
  });

  it("names a stage's tour This stage", async () => {
    const { open } = renderTour({ stage: "game", activeSectionId: "Theme" });
    const dialog = await open();
    expect(within(dialog).getByText("This stage")).toBeVisible();
    expect(button(dialog, "Start Game tour")).toBeVisible();
  });

  it("closes All tours again each time it opens and returns focus on Escape", async () => {
    const { user, open, trigger } = renderTour({ stage: "targets" });
    let dialog = await open();
    await user.click(allTours(dialog));
    await user.keyboard("{Escape}");
    expect(dialog).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    dialog = await open();
    expect(allTours(dialog)).toHaveAttribute("aria-expanded", "false");
  });

  it("moves with the arrow keys, with All tours closed and open", async () => {
    const { user, open } = renderTour({
      stage: "game",
      activeSectionId: "Reels",
    });
    const dialog = await open();
    const quick = button(dialog, liveTour);
    await user.keyboard("{ArrowDown}");
    expect(button(dialog, "Start Reels tour")).toHaveFocus();
    await user.keyboard("{End}");
    expect(allTours(dialog)).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(quick).toHaveFocus();
    await user.keyboard("{ArrowUp}{Enter}{End}");
    expect(button(dialog, "Round replay tour")).toHaveFocus();
    await user.keyboard("{Home}");
    expect(quick).toHaveFocus();
  });

  it("closes, then launches with the Tour button to return to", async () => {
    const { user, open, host, trigger } = renderTour({
      stage: "game",
      activeSectionId: "Overview",
    });
    const dialog = await open();
    await user.click(button(dialog, "Start Overview tour"));
    expect(dialog).not.toBeInTheDocument();
    expect(host.startTour).toHaveBeenCalledWith("game:overview", trigger);
    expect(trigger).toHaveFocus();
  });

  it("blocks every launcher while an edit is unapplied, but still opens All tours", async () => {
    const { user, open } = renderTour({
      stage: "game",
      activeSectionId: "Paytable",
      pendingBlocked: true,
    });
    const dialog = await open();
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Apply or discard your pending inspector edit before starting a tour.",
    );
    await user.click(allTours(dialog));
    const launchers = dialog.querySelectorAll("[data-launch]");
    expect(launchers.length).toBeGreaterThan(20);
    for (const launcher of launchers) expect(launcher).toBeDisabled();
  });

  it("shows a running section tour with End tour and no section part", async () => {
    const { user, open, host, trigger } = renderTour(
      { stage: "game", activeSectionId: "Reels" },
      { active: true, launchId: "game:reels" },
    );
    const dialog = await open();
    expect(within(dialog).getByText("Tour active")).toBeVisible();
    expect(within(dialog).getByText("Reels tour is running.")).toBeVisible();
    expect(button(dialog, liveTour)).toBeEnabled();
    expect(within(dialog).queryByText("This section")).toBeNull();
    await user.click(allTours(dialog));
    expect(within(dialog).queryByText("Current")).toBeNull();
    expect(dialog.querySelector("[aria-current]")).toBeNull();
    await user.click(button(dialog, "End tour"));
    expect(host.endTour).toHaveBeenCalledOnce();
    expect(dialog).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("restarts a running live tour", async () => {
    const { user, open, host, trigger } = renderTour(
      { stage: "game" },
      { active: true, launchId: "quick" },
    );
    const dialog = await open();
    await user.click(button(dialog, /^Restart live tour/u));
    expect(host.startTour).toHaveBeenCalledWith("quick", trigger);
  });
});

describe("Tour on account pages", () => {
  function renderBar({
    phone = false,
    blocked,
    loading = false,
  }: {
    phone?: boolean;
    blocked?: string;
    loading?: boolean;
  } = {}) {
    const user = userEvent.setup();
    const host = makeTourHost({ loading });
    const onBack = vi.fn();
    render(
      <TourHostContext.Provider value={host}>
        <AccountTopBar
          game={{
            name: "Test game",
            saveLabel: "Saved",
            saveAttention: false,
            ...(blocked && { tourBlockedMessage: blocked }),
            onRequestSignOut: vi.fn(),
          }}
          account={{
            username: "test",
            role: "member",
            onOpenAccount: vi.fn(),
            onSignOut: vi.fn(),
          }}
          phone={phone}
          releaseVersion={null}
          onRequestSignOut={vi.fn()}
          onBack={onBack}
          onGoToWelcome={vi.fn()}
        />
      </TourHostContext.Provider>,
    );
    const trigger = screen.getByRole("button", { name: "Tour" });
    return { user, host, onBack, trigger };
  }

  it.each([false, true])(
    "offers no section, and leaves the page to launch (phone: %s)",
    async (phone) => {
      const { user, host, onBack, trigger } = renderBar({ phone });
      expect(trigger).toHaveAttribute("data-tour", "help-trigger");
      expect(trigger).toHaveAttribute("title", "Tour");
      expect(trigger.textContent).toBe(phone ? "" : "Tour");
      await user.click(trigger);
      const dialog = screen.getByRole("dialog", { name: "Tour" });
      expect(within(dialog).queryByText(/^This /u)).toBeNull();
      await user.click(allTours(dialog));
      expect(within(dialog).queryByText("Current")).toBeNull();
      await user.click(button(dialog, "Game tour"));
      expect(onBack).toHaveBeenCalledOnce();
      expect(host.startTour).toHaveBeenCalledWith("game");
    },
  );

  it("shows a loading tour", () => {
    const { trigger } = renderBar({ loading: true });
    expect(trigger).toHaveAttribute("aria-busy", "true");
    expect(trigger).toHaveAttribute("title", "Loading tour…");
  });

  it.each([false, true])(
    "keeps the page open while an edit is unapplied (phone: %s)",
    async (phone) => {
      const { user, host, onBack, trigger } = renderBar({
        phone,
        blocked: "Go back to Studio, then use Apply & lock or Discard.",
      });
      await user.click(trigger);
      const dialog = screen.getByRole("dialog", { name: "Tour" });
      expect(within(dialog).getByRole("status")).toHaveTextContent(
        "Go back to Studio, then use Apply & lock or Discard.",
      );
      expect(button(dialog, liveTour)).toBeDisabled();
      await user.click(button(dialog, liveTour));
      expect(host.startTour).not.toHaveBeenCalled();
      expect(onBack).not.toHaveBeenCalled();
    },
  );

  it("leaves a phone game's name the room a spacer would take", () => {
    renderBar({ phone: true });
    expect(document.querySelector(".studio-shell-sp")).toBeNull();
  });
});
