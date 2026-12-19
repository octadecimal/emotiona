import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetPreferences, updatePreferences } from "../preferences/store";
import { StudioPreviewEntry, StudioPreviewHost } from "../studio-preview/host";
import { studioPreviewRegistry } from "../studio-preview/production";
import * as playtestClient from "../playtest/client";
import * as catalog from "./catalog";
import { ensureTourSandboxRun } from "./sandbox-run";
import {
  clickWelcomeLiveTour,
  clickWelcomeStageTour,
  getWelcomeLiveTourButton,
  getWelcomeStageTourButton,
  launchLiveTourFromHelp,
  launchTourFromHelp,
} from "./test-helpers";

vi.mock("./sandbox-run", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./sandbox-run")>()),
  ensureTourSandboxRun: vi.fn(),
}));

const bootstrappedRun = {
  run: {
    id: "e".repeat(32),
    inputDigest: "a".repeat(64),
    resultDigest: "b".repeat(64),
  },
  report: {},
} as Awaited<ReturnType<typeof ensureTourSandboxRun>>;

function renderHost(viewer: string, registry = studioPreviewRegistry) {
  render(
    <StudioPreviewHost registry={registry} viewer={viewer}>
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
}

function playtestCabinet() {
  return document.querySelector('[data-tour="playtest-cabinet"]');
}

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
    resetPreferences();
    window.history.replaceState(null, "", "/");
    vi.mocked(ensureTourSandboxRun).mockResolvedValue(bootstrappedRun);
    // Spins stay in flight, so closing Playtest always has work to abort.
    vi.spyOn(playtestClient, "fetchNaturalPlaytest").mockReturnValue(
      new Promise(() => undefined),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetPreferences();
    localStorage.clear();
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

  it("opens the Quick Tour on live Playtest, closes it on the way to Targets, and reopens it on Back", async () => {
    const user = userEvent.setup();
    renderHost("quick-tour-welcome");
    const beforeLocal = snapshotStorage(localStorage);
    const beforeSession = snapshotStorage(sessionStorage);

    await clickWelcomeLiveTour(user);

    const step1 = await screen.findByRole("dialog", {
      name: "Spin a verified pool live",
    });
    expect(
      within(step1).getByText("Quick tour · Step 1 of 21 · ~124s left"),
    ).toBeVisible();
    expect(playtestCabinet()).toBeVisible();
    expect(
      screen.getByRole("button", { name: "← Back to Export" }),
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
      name: "Balance exact payout targets",
    });
    expect(
      within(step2).getByText("Quick tour · Step 2 of 21 · ~117s left"),
    ).toBeVisible();
    expect(playtestCabinet()).toBeNull();

    await user.click(within(step2).getByRole("button", { name: "Back" }));
    expect(
      await screen.findByRole("dialog", { name: "Spin a verified pool live" }),
    ).toBeVisible();
    expect(playtestCabinet()).toBeVisible();

    await user.click(screen.getByRole("button", { name: "End tour" }));
    await waitFor(() => {
      expect(document.querySelector('[data-tour-sandbox="true"]')).toBeNull();
    });
    expect(snapshotStorage(localStorage)).toEqual(beforeLocal);
    expect(snapshotStorage(sessionStorage)).toEqual(beforeSession);
  });

  it("restarts the live tour from Help in a fresh sandbox on Playtest", async () => {
    const user = userEvent.setup();
    renderHost("quick-tour-restart");
    await clickWelcomeLiveTour(user);
    const step1 = await screen.findByRole("dialog", {
      name: "Spin a verified pool live",
    });
    await user.click(within(step1).getByRole("button", { name: "Next" }));
    await screen.findByRole("dialog", { name: "Balance exact payout targets" });

    await launchLiveTourFromHelp(user);
    expect(
      await screen.findByRole("dialog", { name: "Spin a verified pool live" }),
    ).toBeVisible();
    expect(playtestCabinet()).toBeVisible();
  });

  it("keeps the cold open playable on Natural Draft when the verified run cannot be prepared", async () => {
    const user = userEvent.setup();
    vi.mocked(ensureTourSandboxRun).mockRejectedValue(
      new Error("Too many active searches."),
    );
    renderHost("quick-tour-degraded");
    await clickWelcomeLiveTour(user);

    const step1 = await screen.findByRole("dialog", {
      name: "Spin a verified pool live",
    });
    expect(playtestCabinet()).toHaveTextContent(/Natural/u);
    expect(screen.queryByText("Too many active searches.")).toBeNull();
    await user.click(within(step1).getByRole("button", { name: "Next" }));
    expect(
      await screen.findByRole("dialog", {
        name: "Balance exact payout targets",
      }),
    ).toBeVisible();
  });

  it("offers Skip to Targets when the Playtest cold open cannot mount", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    });
    try {
      const withoutPlaytest = { ...studioPreviewRegistry };
      Reflect.deleteProperty(withoutPlaytest, "playtest");
      renderHost("quick-tour-no-cabinet", withoutPlaytest);
      await clickWelcomeLiveTour(user);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(14_000);
      });

      expect(await screen.findByText("Guided tour paused")).toBeVisible();
      expect(screen.getByRole("button", { name: "Retry" })).toHaveClass(
        "tour-v1-btn-primary",
      );
      await user.click(screen.getByRole("button", { name: "Skip to Targets" }));
      expect(
        await screen.findByRole("dialog", {
          name: "Balance exact payout targets",
        }),
      ).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers Playtest, sandbox, and Welcome on the wrap-up card and opens Playtest over the kept sandbox", async () => {
    const user = userEvent.setup();
    const wrapup = catalog.compileTour("quick").slice(-1);
    vi.spyOn(catalog, "compileTour").mockReturnValue(wrapup);
    renderHost("quick-tour-wrapup");
    await clickWelcomeLiveTour(user);

    const choices = await screen.findByRole("group", {
      name: "Choose where to go next",
    });
    expect(
      within(choices)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Playtest this pool", "Explore sandbox", "Back to welcome"]);
    expect(
      within(choices).getByRole("button", { name: "Playtest this pool" }),
    ).toHaveClass("tour-v1-btn-primary");
    expect(
      within(choices).getByRole("button", { name: "Explore sandbox" }),
    ).toHaveClass("tour-v1-btn-secondary");

    await user.click(
      within(choices).getByRole("button", { name: "Playtest this pool" }),
    );
    expect(document.querySelector("[data-tour-card]")).toBeNull();
    expect(playtestCabinet()).toBeVisible();
    await user.click(screen.getByRole("button", { name: "← Back to Game" }));
    expect(
      screen.getByRole("heading", { name: "Game configuration", level: 1 }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Exit sandbox" })).toBeVisible();
  });

  it("keeps the sandbox on Game from Explore sandbox and offers the personal game when one is open", async () => {
    const user = userEvent.setup();
    const wrapup = catalog.compileTour("quick").slice(-1);
    vi.spyOn(catalog, "compileTour").mockReturnValue(wrapup);
    renderHost("quick-tour-explore");
    await user.click(
      screen.getByRole("button", { name: "Start Pocket Free Spins" }),
    );
    await launchLiveTourFromHelp(user);

    const choices = await screen.findByRole("group", {
      name: "Choose where to go next",
    });
    expect(
      within(choices)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual([
      "Playtest this pool",
      "Explore sandbox",
      "Return to my game",
      "Back to welcome",
    ]);
    await user.click(
      within(choices).getByRole("button", { name: "Explore sandbox" }),
    );
    expect(document.querySelector("[data-tour-card]")).toBeNull();
    expect(playtestCabinet()).toBeNull();
    expect(screen.getByRole("button", { name: "Exit sandbox" })).toBeVisible();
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
    await launchTourFromHelp(user, "Overview", { expand: "Game subsections" });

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

  it("auto-advances from Playtest to Targets and pauses when clicking Back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    });

    try {
      renderHost("quick-tour-autoplay");
      await clickWelcomeLiveTour(user);
      expect(
        await screen.findByRole("dialog", {
          name: "Spin a verified pool live",
        }),
      ).toBeVisible();

      // Let Auto 50, the dwell timer, and the click on the Targets pill finish.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8500);
      });
      expect(playtestClient.fetchNaturalPlaytest).toHaveBeenCalled();

      const step2 = await screen.findByRole("dialog", {
        name: "Balance exact payout targets",
      });
      expect(playtestCabinet()).toBeNull();

      // Clicking Back pauses autoplay so the user stays on Step 1
      await user.click(within(step2).getByRole("button", { name: "Back" }));
      const backStep1 = await screen.findByRole("dialog", {
        name: "Spin a verified pool live",
      });
      expect(
        within(backStep1).getByRole("button", { name: "Resume tour autoplay" }),
      ).toHaveAttribute("aria-pressed", "false");
    } finally {
      vi.useRealTimers();
    }
  });

  it("honors global motion: reduced and motion: full overrides on Live Tour autoplay with zero localStorage drift", async () => {
    const user = userEvent.setup();

    // 1. OS is not reduced, preference is "reduced" -> Live Tour starts paused with zero storage drift.
    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    updatePreferences({ motion: "reduced" });
    const beforeReduced = snapshotStorage(localStorage);

    const reducedView = render(
      <StudioPreviewHost
        registry={studioPreviewRegistry}
        viewer="tour-motion-reduced"
      >
        <StudioPreviewEntry />
      </StudioPreviewHost>,
    );
    await clickWelcomeLiveTour(user);
    const reducedStep = await screen.findByRole("dialog", {
      name: "Spin a verified pool live",
    });
    expect(
      within(reducedStep).getByRole("button", { name: "Resume tour autoplay" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(snapshotStorage(localStorage)).toEqual(beforeReduced);
    reducedView.unmount();

    // 2. OS is reduced, preference is "full" -> Live Tour starts active with zero storage drift.
    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      matches: media === "(prefers-reduced-motion: reduce)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    updatePreferences({ motion: "full" });
    const beforeFull = snapshotStorage(localStorage);

    render(
      <StudioPreviewHost
        registry={studioPreviewRegistry}
        viewer="tour-motion-full"
      >
        <StudioPreviewEntry />
      </StudioPreviewHost>,
    );
    await clickWelcomeLiveTour(user);
    const fullStep = await screen.findByRole("dialog", {
      name: "Spin a verified pool live",
    });
    expect(
      within(fullStep).getByRole("button", { name: "Pause tour autoplay" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(snapshotStorage(localStorage)).toEqual(beforeFull);
  });
});
