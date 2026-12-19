import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudioPreviewEntry, StudioPreviewHost } from "../studio-preview/host";
import { studioPreviewRegistry } from "../studio-preview/production";
import {
  clickWelcomeLiveTour,
  clickWelcomeStageTour,
  getWelcomeLiveTourButton,
  getWelcomeStageTourButton,
} from "./test-helpers";

function snapshotStorage(
  storage: Storage,
): readonly (readonly [string, string])[] {
  const entries: [string, string][] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key !== null) {
      entries.push([key, storage.getItem(key) ?? ""]);
    }
  }
  entries.sort(([left], [right]) => left.localeCompare(right));
  return entries;
}

describe("Studio 1.x interactive tour sandbox integration", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Welcome live-tour and stage-tour launchers with their exact accessible labels", () => {
    render(
      <StudioPreviewHost
        registry={studioPreviewRegistry}
        viewer="tour-welcome-copy"
      >
        <StudioPreviewEntry />
      </StudioPreviewHost>,
    );

    const liveTour = screen.getByRole("button", { name: "Start live tour" });
    expect(liveTour).toBeVisible();
    expect(liveTour).toBe(getWelcomeLiveTourButton());

    const stageTour = screen.getByRole("button", {
      name: "Start tour here →",
    });
    expect(stageTour).toBeVisible();
    expect(stageTour).toBe(getWelcomeStageTourButton(document, "game"));
  });

  it("launches from Welcome, completes Game › Overview interactively with Back/Try again, and preserves storage & URL byte-identically", async () => {
    const user = userEvent.setup();
    localStorage.setItem("emotiona:sentinel", '{"keep":true}');
    sessionStorage.setItem("emotiona:session-sentinel", "untouched");
    const beforeLocal = snapshotStorage(localStorage);
    const beforeSession = snapshotStorage(sessionStorage);
    const beforeHref = window.location.href;

    render(
      <StudioPreviewHost
        registry={studioPreviewRegistry}
        viewer="tour-isolation-test"
      >
        <StudioPreviewEntry />
      </StudioPreviewHost>,
    );

    await clickWelcomeStageTour(user);

    // Step 1: Overview explain — Next is primary, no "Your turn" badge
    const step1 = await screen.findByRole("dialog", {
      name: /Meet the live 5×3 Game overview/u,
    });
    expect(step1).toBeVisible();
    expect(screen.getAllByText("Tour sandbox").length).toBeGreaterThan(0);
    expect(within(step1).queryByText("Your turn")).toBeNull();
    expect(within(step1).getByRole("button", { name: "Next" })).toHaveClass(
      "tour-v1-btn-primary",
    );
    await user.click(within(step1).getByRole("button", { name: "Next" }));

    // Step 2: Action — "Your turn" badge is shown and Skip step is quiet (no competing primary CTA)
    const step2 = await screen.findByRole("dialog", {
      name: /Inspect a symbol from the grid/u,
    });
    expect(within(step2).getByText("Your turn")).toBeVisible();
    expect(
      within(step2).getByRole("button", { name: "Go to control" }),
    ).toBeVisible();
    const skipButton = within(step2).getByRole("button", { name: "Skip step" });
    expect(skipButton).toHaveClass("tour-v1-btn-quiet");
    expect(skipButton).not.toHaveClass("tour-v1-btn-primary");
    expect(step2.querySelector(".tour-v1-btn-primary")).toBeNull();

    const sandbox = document.querySelector('[data-tour-sandbox="true"]');
    expect(sandbox).not.toBeNull();
    const tile = sandbox?.querySelector<HTMLButtonElement>(
      '[data-tour="overview-grid"] button',
    );
    expect(tile).not.toBeNull();
    await user.click(tile!);

    // Stay-to-explore completion: stays on Step 2 with Completed ✓, hint, and Next primary
    const step2Done = await screen.findByRole("dialog", {
      name: /Inspect a symbol from the grid/u,
    });
    expect(within(step2Done).getByText("Completed ✓")).toBeVisible();
    expect(within(step2Done).queryByText("Your turn")).toBeNull();
    expect(
      within(step2Done).getByText(/Keep exploring this control/u),
    ).toBeVisible();
    expect(within(step2Done).getByRole("button", { name: "Next" })).toHaveClass(
      "tour-v1-btn-primary",
    );
    await user.click(within(step2Done).getByRole("button", { name: "Next" }));

    // Step 3: Shuffle grid
    const step3 = await screen.findByRole("dialog", {
      name: /Shuffle the preview draw/u,
    });
    expect(step3).toBeVisible();

    // Press Back — must NOT auto-bounce forward; shows Completed ✓ and Next primary
    await user.click(within(step3).getByRole("button", { name: "Back" }));
    const step2Completed = await screen.findByRole("dialog", {
      name: /Inspect a symbol from the grid/u,
    });
    expect(within(step2Completed).getByText("Completed ✓")).toBeVisible();
    expect(within(step2Completed).queryByText("Your turn")).toBeNull();
    expect(
      within(step2Completed).getByRole("button", { name: "Next" }),
    ).toHaveClass("tour-v1-btn-primary");

    // Advance back to Step 3 and click Shuffle grid (also stays so user can shuffle multiple times)
    await user.click(
      within(step2Completed).getByRole("button", { name: "Next" }),
    );
    const step3Again = await screen.findByRole("dialog", {
      name: /Shuffle the preview draw/u,
    });
    expect(step3Again).toBeVisible();
    const shuffleButton = sandbox?.querySelector<HTMLButtonElement>(
      '[data-tour="overview-shuffle"]',
    );
    expect(shuffleButton).not.toBeNull();
    await user.click(shuffleButton!);
    expect(await within(step3Again).findByText("Completed ✓")).toBeVisible();
    await user.click(within(step3Again).getByRole("button", { name: "Next" }));

    // Advancing past Overview reaches the interactive sub-tab bridge to Symbols.
    const bridgeCard = await screen.findByRole("dialog", {
      name: /Open Symbols/u,
    });
    expect(bridgeCard).toBeVisible();
    await user.click(
      within(bridgeCard).getByRole("button", { name: "End tour" }),
    );

    await waitFor(() => {
      expect(document.querySelector('[data-tour-sandbox="true"]')).toBeNull();
    });

    // Welcome screen restored and storage + URL are byte-identical
    expect(getWelcomeLiveTourButton()).toBeVisible();
    expect(getWelcomeStageTourButton()).toBeVisible();
    expect(snapshotStorage(localStorage)).toEqual(beforeLocal);
    expect(snapshotStorage(sessionStorage)).toEqual(beforeSession);
    expect(window.location.href).toBe(beforeHref);
  });

  it("launches the Guided Quick Tour from Welcome with autoplay controls, step count, and exits cleanly", async () => {
    const user = userEvent.setup();
    render(
      <StudioPreviewHost
        registry={studioPreviewRegistry}
        viewer="quick-tour-welcome"
      >
        <StudioPreviewEntry />
      </StudioPreviewHost>,
    );

    const beforeLocal = snapshotStorage(localStorage);
    const beforeSession = snapshotStorage(sessionStorage);

    await clickWelcomeLiveTour(user);

    const step1 = await screen.findByRole("dialog", {
      name: /Live 5×3 slot preview/u,
    });
    expect(step1).toBeVisible();
    expect(
      within(step1).getByText("Quick tour · Step 1 of 28 · ~180s left"),
    ).toBeVisible();

    // Pause / Play toggle pauses autoplay cleanly
    const pauseButton = within(step1).getByRole("button", {
      name: "Pause tour autoplay",
    });
    expect(pauseButton).toHaveAttribute("aria-pressed", "true");
    await user.click(pauseButton);
    expect(
      within(step1).getByRole("button", { name: "Resume tour autoplay" }),
    ).toHaveAttribute("aria-pressed", "false");

    await user.click(within(step1).getByRole("button", { name: "Next" }));

    const step2 = await screen.findByRole("dialog", {
      name: /Symbol weights & live mix/u,
    });
    expect(step2).toBeVisible();
    expect(
      within(step2).getByText("Quick tour · Step 2 of 28 · ~175s left"),
    ).toBeVisible();

    await user.click(within(step2).getByRole("button", { name: "End tour" }));

    await waitFor(() => {
      expect(document.querySelector('[data-tour-sandbox="true"]')).toBeNull();
    });
    expect(snapshotStorage(localStorage)).toEqual(beforeLocal);
    expect(snapshotStorage(sessionStorage)).toEqual(beforeSession);
  });

  it("keeps an edited personal draft untouched while touring and exits cleanly on browser popstate", async () => {
    const user = userEvent.setup();
    render(
      <StudioPreviewHost
        registry={studioPreviewRegistry}
        viewer="tour-draft-preserve"
      >
        <StudioPreviewEntry />
      </StudioPreviewHost>,
    );

    await user.click(
      screen.getByRole("button", { name: "Start Pocket Free Spins" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Continue to Targets" }),
    );
    const beforeLocal = snapshotStorage(localStorage);
    const beforeSession = snapshotStorage(sessionStorage);
    const beforeHref = window.location.href;

    // Launch Game › Overview from the Help popover while in Targets
    await user.click(screen.getByRole("button", { name: "Help" }));
    const popover = screen.getByRole("dialog", { name: "Live tour" });
    await user.click(
      within(popover).getByRole("button", { name: "Game subsections" }),
    );
    await user.click(within(popover).getByRole("button", { name: "Overview" }));

    const step1 = await screen.findByRole("dialog", {
      name: /Meet the live 5×3 Game overview/u,
    });
    expect(step1).toBeVisible();

    // Browser popstate exits the tour and restores the prior Targets draft
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });

    await waitFor(() => {
      expect(document.querySelector('[data-tour-sandbox="true"]')).toBeNull();
    });
    expect(
      screen.getByRole("heading", { name: "Targets", level: 1 }),
    ).toBeVisible();
    expect(snapshotStorage(localStorage)).toEqual(beforeLocal);
    expect(snapshotStorage(sessionStorage)).toEqual(beforeSession);
    expect(window.location.href).toBe(beforeHref);
  });

  it("auto-advances Quick Tour Game cards automatically and pauses when clicking Back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    });

    try {
      render(
        <StudioPreviewHost
          registry={studioPreviewRegistry}
          viewer="quick-tour-autoplay"
        >
          <StudioPreviewEntry />
        </StudioPreviewHost>,
      );

      await clickWelcomeLiveTour(user);

      const step1 = await screen.findByRole("dialog", {
        name: /Live 5×3 slot preview/u,
      });
      expect(step1).toBeVisible();

      // Let autoplay dwell timer + virtual-mouse shuffle sequence finish automatically
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8500);
      });

      const step2 = await screen.findByRole("dialog", {
        name: /Symbol weights & live mix/u,
      });
      expect(step2).toBeVisible();

      // Clicking Back pauses autoplay so the user stays on Step 1
      await user.click(within(step2).getByRole("button", { name: "Back" }));
      const backStep1 = await screen.findByRole("dialog", {
        name: /Live 5×3 slot preview/u,
      });
      expect(
        within(backStep1).getByRole("button", { name: "Resume tour autoplay" }),
      ).toHaveAttribute("aria-pressed", "false");
    } finally {
      vi.useRealTimers();
    }
  });
});
