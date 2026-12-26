import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { mockOwnedGames } from "./home-games";
import {
  clickStudioHome,
  confirmCandidatePayoutWarning,
  isPhoneViewport,
} from "./studio-panels";
import {
  launchWelcomeLiveTour,
  launchStageTourFromHome,
  openTourPopover,
  selectTourOption,
  welcomeLiveTourButton,
} from "./tour-steps";

test.use({
  storageState: { cookies: [], origins: [] },
});

/**
 * An account can hold 16 temporary runs or 16 MiB of them, each for 10 minutes,
 * so this file never gets one back. Past that the API answers 429, and a tour
 * pauses or opens another game. The tests are split so that an account stays
 * within both even when CI retries every one of them.
 */
type TourAccount = "tour" | "stage-tour" | "live-tour" | "results-tour";

async function signInTourMember(
  page: Page,
  isMobile: boolean,
  account: TourAccount = "tour",
) {
  await page.goto("/");
  await page
    .getByLabel("Username")
    .fill(`${account}-${isMobile ? "phone" : "desktop"}`);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(welcomeLiveTourButton(page)).toBeVisible();
}

function readStorageEntries(page: Page) {
  return page.evaluate(() => {
    const dump = (storage: Storage) => {
      const entries: [string, string][] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key !== null) entries.push([key, storage.getItem(key) ?? ""]);
      }
      entries.sort(([a], [b]) => a.localeCompare(b));
      return entries;
    };
    return {
      local: dump(localStorage),
      session: dump(sessionStorage),
      href: window.location.href,
    };
  });
}

async function assertNoHorizontalOverflow(page: Page, width: number) {
  const scrollWidth = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  expect(scrollWidth).toBeLessThanOrEqual(width);
}

async function readGenerationHistoryIds(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const response = await fetch("/api/generation/history");
    if (!response.ok) {
      throw new Error(`Unexpected history status: ${response.status}`);
    }
    const payload = (await response.json()) as {
      runs?: Array<{ id?: string }>;
    };
    return (payload.runs ?? [])
      .map((run) => run.id)
      .filter((id): id is string => typeof id === "string");
  });
}

async function openTourFromTour(page: Page, buttonName: string | RegExp) {
  const popover = await openTourPopover(page);
  const popoverStyle = await popover.evaluate((element) => {
    const computed = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      backgroundColor: computed.backgroundColor,
      height: rect.height,
      viewportHeight: window.innerHeight,
    };
  });
  expect(popoverStyle.backgroundColor).toBe("rgb(19, 25, 35)");
  expect(popoverStyle.height).toBeLessThanOrEqual(462);
  expect(popoverStyle.height).toBeLessThan(popoverStyle.viewportHeight);
  await selectTourOption(popover, buttonName);
}

test("walks the full Game tour across every sub-tab and runs standalone Paytable and Features tours", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(120_000);
  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 640 });
    await signInTourMember(page, isMobile);
    await assertNoHorizontalOverflow(page, 320);

    await launchStageTourFromHome(page);
    const sandbox = page.locator('[data-tour-sandbox="true"]');
    const card = page.locator('[data-tour-card="active"]');
    await expect(card).toBeVisible();

    await expect(card).toContainText("Meet the live 5×3 Game overview");
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Inspect a symbol from the grid");

    await sandbox.locator('[data-tour="overview-grid"] button').first().click();

    const dockedCard = page.locator(
      '[data-tour-card="active"][data-tour-docked="true"]',
    );
    await expect(dockedCard).toBeVisible();
    await expect(dockedCard).toContainText("Inspect a symbol from the grid");
    await expect(dockedCard).toContainText("Completed ✓");
    await assertNoHorizontalOverflow(page, 320);

    // Clicking Next from the docked sheet automatically closes the sheet so Shuffle grid is clickable.
    await dockedCard.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Shuffle the preview draw");
    await sandbox.locator('[data-tour="overview-shuffle"]').click();
    await expect(card).toContainText("Completed ✓");

    await card.getByRole("button", { name: "Back" }).click();
    await expect(card).toContainText("Inspect a symbol from the grid");
    await expect(card).toContainText("Completed ✓");

    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Shuffle the preview draw");

    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Open Symbols");

    await card.getByRole("button", { name: "End tour" }).click();
    await expect(sandbox).toHaveCount(0);
    await expect(welcomeLiveTourButton(page)).toBeVisible();
    await assertNoHorizontalOverflow(page, 320);

    await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
    await assertNoHorizontalOverflow(page, 320);

    // Standalone Paytable on phone (including interacting inside InspectorSheet)
    await openTourFromTour(page, "Paytable tour");

    await expect(card).toContainText("Explore the paytable matrix");
    await assertNoHorizontalOverflow(page, 320);
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Select an award cell");
    await sandbox.locator('[data-tour="paytable-cell"]').first().click();

    await expect(dockedCard).toBeVisible();
    await expect(dockedCard).toContainText("Edit or lock an award");
    await expect(dockedCard).toContainText("Your turn");
    await expect(
      dockedCard.getByRole("button", { name: "Skip step" }),
    ).toHaveClass(/tour-v1-btn-quiet/);
    await assertNoHorizontalOverflow(page, 320);
    const sheetInspector = page.locator('[data-tour="paytable-inspector"]');
    await expect(sheetInspector).toHaveAttribute(
      "data-tour-target-active",
      "action",
    );
    await sheetInspector.getByRole("switch", { name: "Lock" }).click();
    await sheetInspector.getByRole("button", { name: "Apply & lock" }).click();
    await expect(dockedCard).toContainText("Completed ✓");
    await expect(sheetInspector).not.toHaveAttribute(
      "data-tour-target-active",
      "action",
    );
    await dockedCard.getByRole("button", { name: "Done" }).click();
    await expect(sandbox).toHaveCount(0);

    // Standalone Features on phone
    await openTourFromTour(page, "Features tour");

    await expect(card).toContainText("Map the Free Spins flow");
    await assertNoHorizontalOverflow(page, 320);
    await card.getByRole("button", { name: "Next" }).click();
    await sandbox.locator('[data-tour="features-test-tab"]').click();
    await expect(card).toContainText("Step through a Free Spins round");
    await sandbox.locator('[data-tour="features-test-step"]').click();
    await expect(card).toContainText("Completed ✓");
    await card.getByRole("button", { name: "Done" }).click();

    await expect(sandbox).toHaveCount(0);
    await assertNoHorizontalOverflow(page, 320);
    return;
  }

  await page.setViewportSize({ width: 1280, height: 840 });
  await signInTourMember(page, isMobile);

  const startStageTour = welcomeLiveTourButton(page);
  await expect(startStageTour).toBeVisible();
  await assertNoHorizontalOverflow(page, 1280);

  const beforeWelcome = await readStorageEntries(page);
  await launchStageTourFromHome(page);

  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');

  // 1. Overview
  await expect(card).toBeVisible();
  await expect(card).toContainText("Meet the live 5×3 Game overview");
  await expect(
    page.locator(".react-joyride__spotlight path.tour-v1-spotlight-explain"),
  ).toHaveCount(1);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a symbol from the grid");
  await expect(card).toContainText("Your turn");
  await expect(card.getByRole("button", { name: "Skip step" })).toHaveClass(
    /tour-v1-btn-quiet/,
  );
  await expect(card.locator(".tour-v1-btn-primary")).toHaveCount(0);
  const actionRing = page.locator(
    ".react-joyride__spotlight path.tour-v1-spotlight-action",
  );
  await expect(actionRing).toHaveCount(1);
  await expect(actionRing).toHaveCSS("stroke", "rgb(241, 245, 252)");
  await expect(card).toHaveCSS("background-color", "rgb(19, 25, 35)");
  await card.getByRole("button", { name: "Go to control" }).click();
  const firstCell = sandbox
    .locator('[data-tour="overview-grid"] button')
    .first();
  await expect(firstCell).toBeFocused();
  await firstCell.click();

  await expect(card).toContainText("Inspect a symbol from the grid");
  await expect(card).toContainText("Completed ✓");
  await expect(
    page.locator(".react-joyride__spotlight path.tour-v1-spotlight-completed"),
  ).toHaveCount(1);
  // User can keep clicking another tile before clicking Next.
  await sandbox.locator('[data-tour="overview-grid"] button').nth(3).click();
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Shuffle the preview draw");
  await card.getByRole("button", { name: "Back" }).click();
  await expect(card).toContainText("Inspect a symbol from the grid");
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Shuffle the preview draw");
  await sandbox.locator('[data-tour="overview-shuffle"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Symbols
  await expect(card).toContainText("Open Symbols");
  await sandbox.locator('[data-tour="game-tab-symbols"]').click();

  // 2. Symbols
  await expect(card).toContainText("Review the symbol library");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a featured symbol");
  await sandbox.locator('[data-tour="symbol-row-star"]').click();

  await expect(card).toContainText("Nudge Weight or Clustering");
  const weightSlider = sandbox.locator('[data-tour="symbol-weight-slider"]');
  await expect(weightSlider).toBeVisible();
  const currentWeight = Number(await weightSlider.inputValue());
  await weightSlider.fill(String(currentWeight + 1));
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Reels
  await expect(card).toContainText("Open Reels");
  await sandbox.locator('[data-tour="game-tab-reels"]').click();

  // 3. Reels
  await expect(card).toContainText("Read cyclic reel strips and seams");
  await expect(card).toContainText("The outline marks the visible window");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Scrub or step a reel strip");
  await sandbox
    .locator(
      '[data-tour="reels-scrubber"] button[aria-label="Next center stop"]',
    )
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a stop or reel header");
  await sandbox.locator('[data-tour="reels-stop"]').first().click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Paytable
  await expect(card).toContainText("Open Paytable");
  await sandbox.locator('[data-tour="game-tab-paytable"]').click();

  // 4. Paytable
  await expect(card).toContainText("Explore the paytable matrix");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Select an award cell");
  await sandbox.locator('[data-tour="paytable-cell"]').first().click();

  await expect(card).toContainText("Edit or lock an award");
  const payInspector = sandbox.locator('[data-tour="paytable-inspector"]');
  await payInspector.getByRole("switch", { name: "Lock" }).click();
  await payInspector.getByRole("button", { name: "Apply & lock" }).click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Paylines
  await expect(card).toContainText("Open Paylines");
  await sandbox.locator('[data-tour="game-tab-paylines"]').click();

  // 5. Paylines
  await expect(card).toContainText("Visualize payline paths and coverage");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Toggle the All overlay or a payline");
  await sandbox
    .locator('[data-tour="paylines-editor"]')
    .getByRole("radio", { name: "Coverage" })
    .click();
  await expect(card).toContainText("Completed ✓");
  await sandbox.locator('[data-tour="paylines-overlay-toggle"]').click();
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Win Rules
  await expect(card).toContainText("Open Win rules");
  await sandbox.locator('[data-tour="game-tab-win-rules"]').click();

  // 6. Win Rules
  await expect(card).toContainText("Test rules on a manual scenario grid");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Click a rule card or paint a cell");
  await sandbox
    .locator('[data-tour="win-rules-workspace"]')
    .getByRole("button", { name: "Paint Cherry" })
    .click();
  await sandbox.locator('[data-tour="win-rules-grid"] button').first().click();
  await expect(card).toContainText("Completed ✓");
  await sandbox.locator('[data-tour="win-rules-cards"] button').first().click();
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Features
  await expect(card).toContainText("Open Features");
  await sandbox.locator('[data-tour="game-tab-features"]').click();

  // 7. Features
  await expect(card).toContainText("Map the Free Spins flow");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open the Feature Test view");
  await sandbox.locator('[data-tour="features-test-tab"]').click();

  await expect(card).toContainText("Step through a Free Spins round");
  await sandbox.locator('[data-tour="features-test-step"]').click();
  await expect(card).toContainText("Completed ✓");
  await expect(
    card.getByRole("button", { name: "Continue to Targets" }),
  ).toBeVisible();
  await card.getByRole("button", { name: "Done" }).click();

  await expect(sandbox).toHaveCount(0);
  await expect(startStageTour).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeWelcome);

  // Open an edited draft at 1100px condensed width and launch standalone Paytable & Features tours
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Continue to Targets" }).click();
  await assertNoHorizontalOverflow(page, 1100);

  const beforeDraft = await readStorageEntries(page);

  // Standalone Paytable launch
  await openTourFromTour(page, "Paytable tour");

  await expect(card).toContainText("Explore the paytable matrix");
  await card.getByRole("button", { name: "Next" }).click();
  await sandbox.locator('[data-tour="paytable-cell"]').first().click();
  await expect(card).toContainText("Edit or lock an award");
  await payInspector.getByRole("switch", { name: "Lock" }).click();
  await payInspector.getByRole("button", { name: "Apply & lock" }).click();
  await expect(card).toContainText("Completed ✓");
  await expect(
    card.getByRole("button", { name: "Continue to Game › Paylines" }),
  ).toBeVisible();
  await card.getByRole("button", { name: "Done" }).click();

  await expect(sandbox).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Payout mix", level: 1 }),
  ).toBeVisible();

  // Standalone Features launch
  await openTourFromTour(page, "Features tour");

  await expect(card).toContainText("Map the Free Spins flow");
  await card.getByRole("button", { name: "Next" }).click();
  await sandbox.locator('[data-tour="features-test-tab"]').click();
  await expect(card).toContainText("Step through a Free Spins round");
  await sandbox.locator('[data-tour="features-test-step"]').click();
  await expect(card).toContainText("Completed ✓");
  await expect(
    card.getByRole("button", { name: "Continue to Targets" }),
  ).toBeVisible();
  await card.getByRole("button", { name: "Done" }).click();

  await expect(sandbox).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Payout mix", level: 1 }),
  ).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeDraft);
});

test("runs Targets, Optimize, and Generate tours against the live API without leaking into history", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(120_000);
  const width = isMobile ? 320 : 1280;
  await page.setViewportSize({ width, height: isMobile ? 640 : 840 });
  await signInTourMember(page, isMobile);

  // Open a real draft so we can launch stage tours from Tour and verify zero workspace/storage leak.
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  const beforeDraft = await readStorageEntries(page);
  const beforeHistory = await readGenerationHistoryIds(page);

  const card = page.locator('[data-tour-card="active"]');
  const sandbox = page.locator('[data-tour-sandbox="true"]');

  // 1. Targets tour
  await openTourFromTour(page, "Targets tour");
  await expect(card).toContainText("Plan your payout mix and RTP");
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Select a winning payout range");
  await sandbox.locator('[data-tour="targets-row-1"]').click();

  await expect(card).toContainText("Adjust share or lock a range");
  const lockButton = page.locator('[data-tour="targets-lock-button"]');
  await expect(lockButton).toBeVisible();
  await lockButton.click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Switch to Feature contributions");
  await sandbox.locator('[data-tour="targets-feature-tab"]').click();

  await expect(card).toContainText(
    "Feature split, feasibility, and max return",
  );
  await card.getByRole("button", { name: "Continue to Optimize" }).click();

  // 2. Optimize tour (ephemeral lines-optimizer-v2 GA + Holdout Verification)
  await expect(card).toContainText(
    "Co-evolve real-game math with Holdout Verification",
  );
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Choose an evolution priority");
  await page
    .locator('[data-tour="optimize-priority"]')
    .getByRole("radio", { name: "Fewer edits" })
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Run an ephemeral evolution");
  const runButton = sandbox.locator('[data-tour="optimize-run"]');
  await expect(runButton).toBeVisible();
  if (isMobile) {
    await expect(runButton).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        runButton.evaluate((run) => {
          const button = run.getBoundingClientRect();
          const ring = document
            .querySelector(".tour-v1-spotlight-ring")
            ?.getBoundingClientRect();
          const card = document
            .querySelector('[data-tour-card="active"]')
            ?.getBoundingClientRect();
          return (
            ring !== undefined &&
            card !== undefined &&
            card.bottom <= ring.top &&
            ring.top <= button.top &&
            ring.bottom >= button.bottom
          );
        }),
      )
      .toBe(true);
    await runButton.tap();
  } else {
    await runButton.click();
  }

  await expect(card).toContainText("Watch and scrub the evolution playback", {
    timeout: 60_000,
  });
  await expect(
    sandbox.locator('[data-tour="optimize-card"] .opt-playback'),
  ).toBeVisible();
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a holdout-verified champion");
  await sandbox
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Apply the verified champion");
  const applyButton = page.locator('[data-tour="optimize-apply"]');
  await expect(applyButton).toBeEnabled({ timeout: 15_000 });
  await applyButton.click();

  await confirmCandidatePayoutWarning(
    page,
    card.getByText("Completed ✓", { exact: true }),
  );
  await card.getByRole("button", { name: "Continue to Generate" }).click();

  // 3. Generate tour (canonical reset + ephemeral 10,000-seed Standard job + live simulation)
  await expect(card).toContainText("Frozen snapshots and Standard budgets");
  await expect(
    page.locator('[data-tour="generate-budget"] button[aria-pressed="true"]'),
  ).toHaveAccessibleName("Standard");
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Start a deterministic Standard search");
  await page.locator('[data-tour="generate-start"]').click();

  await expect(card).toContainText(
    "Watch and replay the discovery simulation",
    {
      timeout: 45_000,
    },
  );
  await expect(
    sandbox.locator('[data-tour="generate-discovery"] .generation-vcr'),
  ).toBeVisible();
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a filled payout vessel");
  await sandbox
    .locator('[data-tour="generate-vessels"] button')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Select the completed run");
  await page
    .locator('[data-tour="generate-saved-results"] ul.generation-saved button')
    .first()
    .click();

  await expect(card).toContainText("Open Pattern Weights", { timeout: 15_000 });
  await page.locator('[data-tour="generate-weights-toggle"]').click();

  await expect(card).toContainText(
    "Refine variety without altering payout math",
  );
  await card.getByRole("button", { name: "Done" }).click();

  // Verify complete isolation: sandbox gone, prior draft intact, storage/URL identical, history untouched
  await expect(sandbox).toHaveCount(0);
  expect(await readStorageEntries(page)).toEqual(beforeDraft);
  expect(await readGenerationHistoryIds(page)).toEqual(beforeHistory);
});

/** Every control is at least 44px and nothing, such as the tour card, covers it. */
async function expectTouchReachable(controls: Locator, count: number) {
  await expect
    .poll(() =>
      controls.evaluateAll((elements) =>
        elements.map((control) => {
          const rect = control.getBoundingClientRect();
          return (
            rect.width >= 44 &&
            rect.height >= 44 &&
            [rect.left + 4, rect.right - 4].every((x) =>
              [rect.top + 4, rect.bottom - 4].every((y) =>
                control.contains(document.elementFromPoint(x, y)),
              ),
            )
          );
        }),
      ),
    )
    .toEqual(Array<boolean>(count).fill(true));
}

async function walkThroughReelScrubber(page: Page, width: number) {
  const phone = isPhoneViewport(page);
  await launchStageTourFromHome(page);

  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');

  // Stage 1: Game (all 7 subsections)
  await expect(card).toBeVisible();
  await expect(card).toContainText("Meet the live 5×3 Game overview");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a symbol from the grid");
  await sandbox.locator('[data-tour="overview-grid"] button').first().click();
  await expect(card).toContainText("Completed ✓");
  if (phone) {
    // Docked card inside InspectorSheet on phones
    await expect(
      page.locator('[data-tour-card="active"][data-tour-docked="true"]'),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, width);
  }
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Shuffle the preview draw");
  await sandbox.locator('[data-tour="overview-shuffle"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Symbols");
  await sandbox.locator('[data-tour="game-tab-symbols"]').click();

  await expect(card).toContainText("Review the symbol library");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Inspect a featured symbol");
  await sandbox.locator('[data-tour="symbol-row-star"]').click();
  await expect(card).toContainText("Nudge Weight or Clustering");
  if (phone) {
    const sliders = page.locator('[data-tour="symbol-inspector-sliders"]');
    await expect(sliders).toHaveAttribute("data-tour-target-active", "action");
    await expect(sliders).toHaveCSS("position", "relative");
    await expect(sliders).toHaveCSS(
      "box-shadow",
      /rgba\(5, 8, 13, 0.6\).*9999px/u,
    );
  }
  await page
    .locator('[data-tour="symbol-inspector-sliders"] button')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Reels");
  await sandbox.locator('[data-tour="game-tab-reels"]').click();

  await expect(card).toContainText("Read cyclic reel strips and seams");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Scrub or step a reel strip");
  const scrubber = sandbox.locator('[data-tour="reels-scrubber"]');
  const expectScrubberReachable = () =>
    expectTouchReachable(scrubber.locator("button, input"), 4);
  // Check before Playwright can scroll one button into view and again
  // after the completion message changes the card height.
  if (phone) await expectScrubberReachable();
  const slider = scrubber.getByRole("slider", { name: "Center stop" });
  const previous = await slider.inputValue();
  await scrubber.getByRole("button", { name: "Next center stop" }).click();
  await expect(card).toContainText("Completed ✓");
  await expect(slider).not.toHaveValue(previous);
  if (phone) await expectScrubberReachable();
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Inspect a stop or reel header");
}

for (const [width, height, reducedMotion] of [
  [320, 640, "reduce"],
  [320, 640, "no-preference"],
  [390, 844, "reduce"],
  [390, 844, "no-preference"],
] as const) {
  test(`keeps the reel scrubber reachable after Symbols at ${width}px with ${reducedMotion} motion`, async ({
    page,
    isMobile,
  }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion });
    await signInTourMember(page, isMobile);
    await walkThroughReelScrubber(page, width);
  });
}

test("walks all 6 stage tours from Welcome via Continue to next stage with zero storage or history leaks", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(180_000);
  const width = isMobile ? 320 : 1280;
  await page.setViewportSize({ width, height: isMobile ? 640 : 840 });
  await signInTourMember(page, isMobile, "stage-tour");
  await assertNoHorizontalOverflow(page, width);

  const beforeWelcome = await readStorageEntries(page);
  const beforeHistory = await readGenerationHistoryIds(page);

  const startStageTour = welcomeLiveTourButton(page);
  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');
  // The narrow-phone project covers 320px with reduced motion.
  await walkThroughReelScrubber(page, width);
  await sandbox.locator('[data-tour="reels-stop"]').first().click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Paytable");
  await sandbox.locator('[data-tour="game-tab-paytable"]').click();

  await expect(card).toContainText("Explore the paytable matrix");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Select an award cell");
  await sandbox.locator('[data-tour="paytable-cell"]').first().click();
  await expect(card).toContainText("Edit or lock an award");
  const fullPayInspector = page.locator('[data-tour="paytable-inspector"]');
  await fullPayInspector.getByRole("switch", { name: "Lock" }).click();
  await fullPayInspector.getByRole("button", { name: "Apply & lock" }).click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Paylines");
  await sandbox.locator('[data-tour="game-tab-paylines"]').click();

  await expect(card).toContainText("Visualize payline paths and coverage");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Toggle the All overlay or a payline");
  await sandbox.locator('[data-tour="paylines-overlay-toggle"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Win rules");
  await sandbox.locator('[data-tour="game-tab-win-rules"]').click();

  await expect(card).toContainText("Test rules on a manual scenario grid");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Click a rule card or paint a cell");
  await sandbox.locator('[data-tour="win-rules-cards"] button').first().click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Features");
  await sandbox.locator('[data-tour="game-tab-features"]').click();

  await expect(card).toContainText("Map the Free Spins flow");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Open the Feature Test view");
  await sandbox.locator('[data-tour="features-test-tab"]').click();
  await expect(card).toContainText("Step through a Free Spins round");
  await sandbox.locator('[data-tour="features-test-step"]').click();
  await expect(card).toContainText("Completed ✓");

  // Stage handoff: Game -> Targets
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Continue to Targets" }).click();

  // Stage 2: Targets
  await expect(card).toContainText("Plan your payout mix and RTP");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Select a winning payout range");
  await sandbox.locator('[data-tour="targets-row-1"]').click();
  await expect(card).toContainText("Adjust share or lock a range");
  await page.locator('[data-tour="targets-lock-button"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Switch to Feature contributions");
  await sandbox.locator('[data-tour="targets-feature-tab"]').click();
  await expect(card).toContainText(
    "Feature split, feasibility, and max return",
  );

  // Stage handoff: Targets -> Optimize
  await card.getByRole("button", { name: "Continue to Optimize" }).click();

  // Stage 3: Optimize (ephemeral Rust GA + Holdout Verification)
  await expect(card).toContainText(
    "Co-evolve real-game math with Holdout Verification",
  );
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Choose an evolution priority");
  await page
    .locator('[data-tour="optimize-priority"]')
    .getByRole("radio", { name: "Fewer edits" })
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Run an ephemeral evolution");
  await sandbox.locator('[data-tour="optimize-run"]').click();
  await expect(card).toContainText("Watch and scrub the evolution playback", {
    timeout: 60_000,
  });
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Inspect a holdout-verified champion");
  await sandbox
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Apply the verified champion");
  const fullApply = page.locator('[data-tour="optimize-apply"]');
  await expect(fullApply).toBeEnabled({ timeout: 15_000 });
  await fullApply.click();
  await confirmCandidatePayoutWarning(
    page,
    card.getByText("Completed ✓", { exact: true }),
  );

  // Stage handoff: Optimize -> Generate
  await card.getByRole("button", { name: "Continue to Generate" }).click();

  // Stage 4: Generate
  await expect(card).toContainText("Frozen snapshots and Standard budgets");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Start a deterministic Standard search");
  await page.locator('[data-tour="generate-start"]').click();
  await expect(card).toContainText(
    "Watch and replay the discovery simulation",
    {
      timeout: 45_000,
    },
  );
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Inspect a filled payout vessel");
  await sandbox
    .locator('[data-tour="generate-vessels"] button')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Select the completed run");
  await page
    .locator('[data-tour="generate-saved-results"] ul.generation-saved button')
    .first()
    .click();
  await expect(card).toContainText("Open Pattern Weights", { timeout: 15_000 });
  await page.locator('[data-tour="generate-weights-toggle"]').click();
  await expect(card).toContainText(
    "Refine variety without altering payout math",
  );

  // Stage handoff: Generate -> Analyze
  await card
    .getByRole("button", { name: "Continue to Analyze › Results" })
    .click();

  // Stage 5: Analyze — verify Overview KPIs and sub-tab navigation
  await expect(card).toContainText(
    "Inspect Overview KPIs and the Range Inspector",
    { timeout: 30_000 },
  );
  await assertNoHorizontalOverflow(page, width);

  // Analyze › Results
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Open Distribution");
  await sandbox.locator('[data-tour="analyze-nav-distribution"]').click();

  await expect(card).toContainText("Switch between Chance, RTP, and Variance");
  await sandbox
    .locator('[data-tour="analyze-metric-switch"] button[aria-pressed="false"]')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Sessions");
  await sandbox.locator('[data-tour="analyze-nav-sessions"]').click();

  await expect(card).toContainText("Scrub through a simulated session", {
    timeout: 20_000,
  });
  const sessionSlider = sandbox.locator(
    '[data-tour="analyze-sessions-controls"] input[type="range"]',
  );
  // Check before fill can scroll the slider into view.
  if (isMobile) await expectTouchReachable(sessionSlider, 1);
  await sessionSlider.fill("10");
  await expect(card).toContainText("Completed ✓");

  // Stage handoff -> Analyze › Breakdowns
  await card
    .getByRole("button", { name: "Continue to Analyze › Breakdowns" })
    .click();

  await expect(card).toContainText("Explore Symbols & Lines attribution", {
    timeout: 20_000,
  });
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Features breakdown");
  await sandbox.locator('[data-tour="analyze-nav-features"]').click();

  await expect(card).toContainText("Inspect Features and Pool Diversity", {
    timeout: 20_000,
  });

  // Stage handoff -> Analyze › Experiments
  await card
    .getByRole("button", { name: "Continue to Analyze › Experiments" })
    .click();

  await expect(card).toContainText(
    "Track RTP convergence and confidence intervals",
    { timeout: 20_000 },
  );
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Parameter Sweep");
  await sandbox.locator('[data-tour="analyze-nav-parameter-sweep"]').click();

  await expect(card).toContainText("Test unlocked awards with Parameter Sweep");

  // Stage handoff: Analyze -> Export
  await card
    .getByRole("button", { name: "Continue to Export › Readiness" })
    .click();

  // Stage 6: Export › Readiness
  await expect(card).toContainText("Review Export readiness and settings", {
    timeout: 30_000,
  });
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Expand a verification check");
  await sandbox.locator('[data-tour="export-checks"] summary').first().click();
  await expect(card).toContainText("Completed ✓");

  // Leaf handoff -> Export › Package
  await card
    .getByRole("button", { name: "Continue to Export › Package" })
    .click();

  await expect(card).toContainText("Inspect a package file preview");
  await sandbox
    .locator('[data-tour="export-package-files"] button[aria-pressed="false"]')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");

  // Leaf handoff -> Export › Round replay
  await card
    .getByRole("button", { name: "Continue to Export › Round replay" })
    .click();

  await expect(card).toContainText("Step through a recorded Free Spins round", {
    timeout: 20_000,
  });
  await sandbox.locator('[data-tour="export-replay-next"]').click();
  await expect(card).toContainText("Completed ✓");
  await expect(card.getByRole("button", { name: /^Continue to/u })).toHaveCount(
    0,
  );
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Done" }).click();

  // Clean exit back to Welcome with zero leaks
  await expect(sandbox).toHaveCount(0);
  await expect(startStageTour).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeWelcome);
  expect(await readGenerationHistoryIds(page)).toEqual(beforeHistory);
});

test("runs standalone Analyze › Breakdowns and Export › Round replay with cached run reuse, 404 expiry fallback, and off-track recovery", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(150_000);
  const width = isMobile ? 320 : 1280;
  await page.setViewportSize({ width, height: isMobile ? 640 : 840 });
  await signInTourMember(page, isMobile, "stage-tour");

  // Open a real draft and navigate to Targets with an unsaved edit to prove full restoration.
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Continue to Targets" }).click();
  await expect(
    page.getByRole("heading", { name: "Payout mix", level: 1 }),
  ).toBeVisible();
  await page.locator('[data-tour="targets-row-1"]').click();
  await page.locator('[data-tour="targets-lock-button"]').click();
  if (isMobile) {
    const closePanels = page.getByRole("button", { name: "Done", exact: true });
    if (await closePanels.isVisible()) await closePanels.click();
  }
  await assertNoHorizontalOverflow(page, width);

  const beforeDraft = await readStorageEntries(page);
  const beforeHistory = await readGenerationHistoryIds(page);

  const submittedJobIds: string[] = [];
  page.on("response", (response) => {
    if (
      response.request().method() === "POST" &&
      response.url().endsWith("/api/generation/jobs") &&
      response.ok()
    ) {
      const payload = response.request().postDataJSON() as {
        id?: string;
        ephemeral?: boolean;
      } | null;
      if (payload?.id && payload.ephemeral === true) {
        submittedJobIds.push(payload.id);
      }
    }
  });

  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');

  // 1. Standalone Analyze › Breakdowns bootstraps one cached ephemeral run and supports off-track recovery.
  await openTourFromTour(page, "Breakdowns tour");
  await expect(card).toContainText("Explore Symbols & Lines attribution", {
    timeout: 45_000,
  });
  await assertNoHorizontalOverflow(page, width);
  expect(submittedJobIds).toHaveLength(1);
  const firstRunId = submittedJobIds[0]!;

  const spotlight = sandbox.locator('[data-tour="analyze-breakdown-symbols"]');
  await expect(
    spotlight.getByLabel("Breakdown payout", { exact: true }),
  ).toBeVisible();
  await spotlight
    .getByRole("button", { name: "Paylines", exact: true })
    .click();
  await expect(
    spotlight.getByRole("img", { name: /payline contribution heatmap/u }),
  ).toBeVisible();
  await spotlight.getByRole("button", { name: "Symbols", exact: true }).click();
  const payout = spotlight.getByLabel("Breakdown payout", { exact: true });
  const exactPayout = await payout
    .locator("option")
    .nth(1)
    .getAttribute("value");
  expect(exactPayout).toBeTruthy();
  await payout.selectOption(exactPayout);
  await expect(payout).toHaveValue(exactPayout!);
  await payout.selectOption("");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Open Features breakdown");

  // Navigate off-track via keyboard inside Analyze and recover via "Return to step".
  const overviewNav = sandbox.locator('[data-tour="analyze-nav-overview"]');
  await overviewNav.focus();
  await page.keyboard.press("Enter");
  await expect(card).toContainText("You navigated away from this step.");
  await card.getByRole("button", { name: "Return to step" }).click();
  await expect(card).toContainText("Open Features breakdown");
  await expect(card).not.toContainText("You navigated away from this step.");

  await sandbox.locator('[data-tour="analyze-nav-features"]').click();
  await expect(card).toContainText("Inspect Features and Pool Diversity", {
    timeout: 20_000,
  });
  await card.getByRole("button", { name: "Done" }).click();
  await expect(sandbox).toHaveCount(0);

  // 2. Standalone Export › Round replay reuses the cached ephemeral run without resubmitting.
  await openTourFromTour(page, "Round replay tour");
  await expect(card).toContainText("Step through a recorded Free Spins round", {
    timeout: 30_000,
  });
  await assertNoHorizontalOverflow(page, width);
  expect(submittedJobIds).toHaveLength(1);

  await sandbox.locator('[data-tour="export-replay-next"]').click();
  await expect(card).toContainText("Completed ✓");
  await expect(card.getByRole("button", { name: "Done" })).toBeVisible();
  await expect(card.getByRole("button", { name: /^Continue to/u })).toHaveCount(
    0,
  );
  await card.getByRole("button", { name: "Done" }).click();
  await expect(sandbox).toHaveCount(0);

  // 3. Simulate 10-minute ephemeral TTL expiry (404 for cached run ID) and verify automatic re-run recovery.
  let expiredIntercepts = 0;
  const expiryPattern = `**/api/generation/jobs/${firstRunId}**`;
  await page.route(expiryPattern, async (route) => {
    expiredIntercepts += 1;
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "not_found", message: "Generation job expired." },
      }),
    });
  });

  await openTourFromTour(page, "Round replay tour");
  await expect(card).toContainText("Step through a recorded Free Spins round", {
    timeout: 45_000,
  });
  await page.unroute(expiryPattern);

  expect(expiredIntercepts).toBeGreaterThan(0);
  expect(submittedJobIds).toHaveLength(2);
  expect(submittedJobIds[1]).not.toBe(firstRunId);

  await card.getByRole("button", { name: "Skip step" }).click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Done" }).click();

  if (isMobile) {
    // With the tour chunks cached, launch synchronously from the closing
    // Tour sheet. Tap the sticky trigger without scrolling it into view.
    const more = page.getByRole("button", { name: "More", exact: true });
    await expect(more).toBeVisible();
    const point = await more.evaluate((button) => {
      window.scrollTo(0, 245);
      const rect = button.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.touchscreen.tap(point.x, point.y);
    await page.getByRole("button", { name: "Tour", exact: true }).click();
    const tour = page.getByRole("dialog", { name: "Tour", exact: true });
    await expect(page.locator("main.studio-shell[inert]")).toBeVisible();
    await selectTourOption(tour, /^Start live tour/u);
    await expectLiveTourStep(page, 1);
    await card.getByRole("button", { name: "End tour" }).click();
    await expect(more).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(245);
  }

  // 4. Verify complete isolation: edited personal draft restored, storage/URL identical, history untouched.
  await expect(sandbox).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Payout mix", level: 1 }),
  ).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeDraft);
  expect(await readGenerationHistoryIds(page)).toEqual(beforeHistory);
  await assertNoHorizontalOverflow(page, width);
});

const liveTourSteps = [
  ["Spin a finished game live", 124],
  ["Balance exact payout targets", 117],
  ["Base game vs. Free Spins RTP", 109],
  ["Evolve the math toward your targets", 103],
  ["Compare the top champions", 95],
  ["Apply the best champion in one edit", 90],
  ["Run a 10,000-seed search", 85],
  ["Watch payout vessels fill live", 82],
  ["Inspect filled payout vessels", 67],
  ["Replay 100 simulated sessions", 63],
  ["Compare Chance, RTP & Variance", 57],
  ["Symbol & payline attribution", 52],
  ["Exact run statistics", 46],
  ["Track RTP convergence", 41],
  ["Verify every math & replay gate", 36],
  ["Preview frozen package files", 31],
  ["Symbol weights & live mix", 27],
  ["Cyclic reel strips", 22],
  ["Add & draw custom paylines", 18],
  ["Paint symbols to test wins", 12],
  ["Interactive Free Spins flow", 5],
] as const;

async function expectLiveTourStep(page: Page, number: number) {
  const step = liveTourSteps[number - 1];
  if (!step) throw new Error(`The Live Tour has no step ${number}`);
  const [title, secondsLeft] = step;
  const card = page.locator('[data-tour-card="active"]');
  await expect(card).toContainText(
    `Step ${number} of ${liveTourSteps.length}`,
    { timeout: 45_000 },
  );
  await expect(card).toContainText(title);
  await expect(card).toContainText(
    secondsLeft >= 60
      ? `about ${Math.round(secondsLeft / 60)} min left`
      : `~${secondsLeft}s left`,
  );
  await expect(card.getByRole("progressbar")).toHaveAttribute(
    "aria-valuenow",
    String(number),
  );
  await expect(card.locator(".button-primary")).toHaveCount(1);
  // The previous step can leave the pointer over the new Next button.
  await page.mouse.move(0, 0);
  await expect(card.getByRole("button", { name: "Next" })).toHaveCSS(
    "background-color",
    "rgb(104, 229, 202)",
  );
  if (number === 1) {
    await expect(
      page.locator('[data-tour-sandbox] [data-tour="playtest-spin"]'),
    ).toHaveCSS("background-color", "rgb(26, 34, 48)");
  }
  if (number === 2) {
    const saveSlot = isPhoneViewport(page)
      ? ".studio-shell-ptop-state"
      : ".studio-shell-top .studio-shell-save-chip";
    await expect(
      page.locator(`[data-tour-sandbox] ${saveSlot}`).first(),
    ).toHaveText("Tour sandbox");
    await expect(
      page.locator("[data-tour-sandbox] .studio-shell-shead-row > .ui-chip"),
    ).toBeHidden();
  }
  if (isPhoneViewport(page)) {
    // A modal inspector (for example, Apply champion) owns its focus trap.
    // The card must move into that sheet while it is open.
    const sheet = page.locator(".studio-inspector-sheet");
    if (number === 6 || number === 7) await expect(sheet).toBeVisible();
    if (await sheet.isVisible()) {
      await expect(sheet.locator('[data-tour-docked="true"]')).toBeInViewport();
      await expect(card.getByRole("button", { name: "Next" })).toBeInViewport();
      if (number === 6 || number === 7) {
        const target = sheet.locator(
          number === 6
            ? '[data-tour="optimize-apply"]'
            : '[data-tour="generate-start"]',
        );
        await expect(target).toHaveAttribute(
          "data-tour-target-active",
          "explain",
        );
        await expect(target).toHaveCSS("background-color", "rgb(26, 34, 48)");
        await expect(target).toBeInViewport({ ratio: 1 });
        await expect
          .poll(() =>
            target.evaluate((button) => {
              const rect = button.getBoundingClientRect();
              return button.contains(
                document.elementFromPoint(
                  rect.left + rect.width / 2,
                  rect.top + rect.height / 2,
                ),
              );
            }),
          )
          .toBe(true);
      }
    } else {
      if (number === 9) {
        const vessels = page.locator('[data-tour="generate-vessels"]');
        await expect
          .poll(() =>
            vessels.evaluate((element) => {
              const rect = element.getBoundingClientRect();
              const top = document
                .querySelector(".studio-shell-ptop")
                ?.getBoundingClientRect().bottom;
              const bottom = document
                .querySelector('[data-tour-card="active"]')
                ?.getBoundingClientRect().top;
              return (
                top !== undefined &&
                bottom !== undefined &&
                rect.top >= top &&
                rect.bottom <= bottom
              );
            }),
          )
          .toBe(true);
      }
      await expect
        .poll(() =>
          card.evaluate((element) =>
            Math.round(
              window.innerHeight - element.getBoundingClientRect().bottom,
            ),
          ),
        )
        .toBe(64);
    }
  }
}

test("walks the 21-step (~2m) Live Tour from the Playtest cold open through a 10,000-seed search and back to Playtest", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const width = isMobile ? 320 : 1280;
  await page.setViewportSize({ width, height: isMobile ? 640 : 840 });
  await signInTourMember(page, isMobile, "live-tour");
  await assertNoHorizontalOverflow(page, width);

  const beforeWelcome = await readStorageEntries(page);
  const beforeHistory = await readGenerationHistoryIds(page);

  // Every generation search this tour submits, and the run each analysis or spin
  // reads. Optimize posts its own jobs to the same endpoint with another driver.
  const searches: { id: string; seedBudget: number }[] = [];
  const analyzed: string[] = [];
  const played: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && path === "/api/generation/jobs") {
      const body = request.postDataJSON() as
        | {
            driver: "lines-generation-v1";
            id: string;
            settings: { seedBudget: number };
          }
        | { driver: "lines-optimizer-v2" };
      if (body.driver === "lines-generation-v1") {
        searches.push({ id: body.id, seedBudget: body.settings.seedBudget });
      }
    }
    const [, id, kind] =
      /^\/api\/generation\/jobs\/([^/]+)\/(analysis|playtest)$/u.exec(path) ??
      [];
    if (id && kind === "analysis") analyzed.push(id);
    if (id && kind === "playtest") played.push(id);
  });

  await launchWelcomeLiveTour(page);

  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');
  const cabinet = sandbox.locator('[data-tour="playtest-cabinet"]');
  const next = () => card.getByRole("button", { name: "Next" }).click();
  const back = () => card.getByRole("button", { name: "Back" }).click();

  // Step 1 opens on the Final Pool of the cold-open run, paused under reduced motion.
  await expectLiveTourStep(page, 1);
  if (isMobile) await expect(card).toHaveCSS("border-top-left-radius", "20px");
  await expect(card).toHaveCSS("box-shadow", /rgba\(4, 8, 14, 0\.6\)/u);
  await expect(cabinet).toBeVisible();
  await expect(cabinet).toContainText("Final Pool");
  await assertNoHorizontalOverflow(page, width);
  await expect(
    card.getByRole("button", { name: "Resume tour autoplay" }),
  ).toHaveAttribute("aria-pressed", "false");
  if (isMobile) {
    // The phone card covers the dock. Run the actual two-click Auto demo.
    await card.getByRole("button", { name: "Resume tour autoplay" }).click();
    await expect
      .poll(() => played.length, { timeout: 10_000 })
      .toBeGreaterThan(0);
    await card.getByRole("button", { name: "Pause tour autoplay" }).click();
  } else {
    await sandbox.locator('[data-tour="playtest-auto-50"]').click();
    await expect.poll(() => played.length).toBeGreaterThan(0);
  }

  // Next closes Playtest, and Back opens it again.
  await next();
  await expectLiveTourStep(page, 2);
  await expect(cabinet).toBeHidden();
  await expect(sandbox.locator('[data-tour="targets-mix"]')).toBeVisible();
  await back();
  await expectLiveTourStep(page, 1);
  await expect(cabinet).toBeVisible();
  await next();

  for (let number = 2; number <= 8; number += 1) {
    await expectLiveTourStep(page, number);
    if (number === 7 && !isMobile) {
      await expect(
        sandbox.getByRole("button", { name: "Start search", exact: true }),
      ).toHaveCount(1);
      const run = sandbox.locator('[data-tour="generate-budget"]');
      await expect(run).toBeVisible();
      await sandbox
        .locator(".studio-preview-panel")
        .getByRole("button", { name: /^Close /u })
        .press("Enter");
      await expect(run).toBeHidden();
    }
    if (number < 8) await next();
  }
  await assertNoHorizontalOverflow(page, width);

  // Going back over the finished search does not submit it again.
  await back();
  await expectLiveTourStep(page, 7);
  await expect(page.locator('[data-tour="generate-start"]')).toBeVisible();
  await next();
  await expectLiveTourStep(page, 8);
  expect(searches.map(({ seedBudget }) => seedBudget)).toEqual([512, 10_000]);
  const [coldOpen, standard] = searches.map(({ id }) => id);
  if (!coldOpen || !standard) throw new Error("The tour ran no searches");
  expect(new Set(played)).toEqual(new Set([coldOpen]));

  await next();
  for (let number = 9; number <= liveTourSteps.length; number += 1) {
    await expectLiveTourStep(page, number);
    if (number === 10) {
      await expect.poll(() => analyzed).toContain(standard);
      await expect(
        sandbox.locator('[data-tour="analyze-sessions-controls"]'),
      ).toBeVisible();
    }
    if (number === 17 && !isMobile) {
      await sandbox.locator('[data-tour="symbol-row-star"]').click();
      await sandbox.locator(".studio-symbol-settings summary").press("Enter");
      await sandbox
        .locator('.studio-symbol-form input[name="name"]')
        .fill("Edited Star");
      const apply = sandbox.locator(".studio-symbol-primary");
      await expect(apply).toBeEnabled();
      await expect(apply).toHaveCSS("background-color", "rgb(26, 34, 48)");
      const recovery = sandbox.getByRole("group", {
        name: "Pending symbol settings actions",
      });
      await expect(
        recovery.getByRole("button", { name: "Apply changes" }),
      ).toBeVisible();
      await expect(
        recovery.getByRole("button", { name: "Discard" }),
      ).toBeVisible();
      await sandbox
        .locator(".studio-symbol-form")
        .getByRole("button", { name: "Reset" })
        .press("Enter");
      await expect(apply).toBeDisabled();
      await expect(
        sandbox.getByRole("button", { name: "Continue to Targets" }),
      ).toBeEnabled();
    }
    await next();
  }
  expect(analyzed).not.toContain(coldOpen);
  expect(searches).toHaveLength(2);

  // Wrap-up with confetti and the Playtest, sandbox, and Welcome choices
  await expect(card).toContainText("Live tour · Complete");
  await expect(card).toContainText("Thanks for watching!");
  await expect(
    card.getByRole("group", { name: "Choose where to go next" }),
  ).toHaveText("Playtest this poolExplore sandboxBack to Studio home");
  await assertNoHorizontalOverflow(page, width);

  // Playtest opens over the kept sandbox on the 10,000-seed Final Pool, although
  // the last steps edited the draft.
  await card.getByRole("button", { name: "Playtest this pool" }).click();
  await expect(card).toHaveCount(0);
  await expect(cabinet).toContainText("Final Pool");
  await sandbox.locator('[data-tour="playtest-spin"]').click();
  await expect.poll(() => played.at(-1)).toBe(standard);
  await sandbox.locator('[data-tour="stage-game"]').click();
  const sandboxMenuTrigger = isPhoneViewport(page)
    ? sandbox.getByRole("button", { name: "More", exact: true })
    : sandbox.locator(".studio-shell-gsw");
  await sandboxMenuTrigger.click();
  await page.getByRole("button", { name: "Exit sandbox", exact: true }).click();

  await expect(sandbox).toHaveCount(0);
  expect(await readStorageEntries(page)).toEqual(beforeWelcome);
  expect(await readGenerationHistoryIds(page)).toEqual(beforeHistory);
  await assertNoHorizontalOverflow(page, width);
});

async function scrollHomeToTour(page: Page) {
  await expect(
    page.getByText("Saved 1", { exact: true }).first(),
  ).toBeVisible();
  const y = await welcomeLiveTourButton(page).evaluate((button) => {
    button.focus();
    window.scrollBy(0, button.getBoundingClientRect().top - 100);
    return window.scrollY;
  });
  expect(y).toBeGreaterThan(isPhoneViewport(page) ? 500 : 0);
  return y;
}

test("auto-advances the Live Tour from Playtest to Targets on desktop with no-preference motion and starts paused on narrow-phone", async ({
  page,
  isMobile,
}) => {
  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');
  const cabinet = sandbox.locator('[data-tour="playtest-cabinet"]');
  const pauseAutoplay = card.getByRole("button", {
    name: "Pause tour autoplay",
  });
  const resumeAutoplay = card.getByRole("button", {
    name: "Resume tour autoplay",
  });
  await mockOwnedGames(
    page,
    Array.from({ length: 18 }, (_, index) => ({
      gameId: randomUUID(),
      owner: isMobile ? "live-tour-phone" : "live-tour-desktop",
      title: `Saved ${index}`,
      access: "owner",
      visibility: "private",
      visibilityRevision: 1,
      contentRevision: 1,
      createdAt: 1766000000,
      savedAt: 1766000100,
      archivedAt: null,
      hasStudioDraft: true,
    })),
    () => Promise.resolve([]),
  );

  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 640 });
    await signInTourMember(page, isMobile, "live-tour");

    const beforeWelcome = await readStorageEntries(page);
    const scrollY = await scrollHomeToTour(page);
    await launchWelcomeLiveTour(page);

    await expectLiveTourStep(page, 1);
    await expect(resumeAutoplay).toBeVisible();
    await resumeAutoplay.click();
    await expect(pauseAutoplay).toBeVisible();
    await expect(page.locator("[data-tour-virtual-cursor]")).toHaveCount(0);
    await pauseAutoplay.click();
    await expect(resumeAutoplay).toHaveAttribute("aria-pressed", "false");

    await card.getByRole("button", { name: "End tour" }).click();
    await expect(sandbox).toHaveCount(0);
    await expect(welcomeLiveTourButton(page)).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollY);
    expect(await readStorageEntries(page)).toEqual(beforeWelcome);
    return;
  }

  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1280, height: 840 });
  await signInTourMember(page, isMobile, "live-tour");
  const beforeWelcome = await readStorageEntries(page);

  // The full and compact rails both close Playtest through the Targets item.
  for (const width of [1280, 760]) {
    await page.setViewportSize({ width, height: 840 });
    const scrollY = await scrollHomeToTour(page);
    await launchWelcomeLiveTour(page);

    await expectLiveTourStep(page, 1);
    await expect(cabinet).toBeVisible();
    await expect(pauseAutoplay).toHaveAttribute("aria-pressed", "true");

    await expectLiveTourStep(page, 2);
    await expect(cabinet).toBeHidden();
    await expect(sandbox.locator('[data-tour="targets-mix"]')).toBeVisible();
    await pauseAutoplay.click();
    await expect(resumeAutoplay).toHaveAttribute("aria-pressed", "false");

    await card.getByRole("button", { name: "End tour" }).click();
    await expect(sandbox).toHaveCount(0);
    await expect(welcomeLiveTourButton(page)).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollY);
  }
  expect(await readStorageEntries(page)).toEqual(beforeWelcome);
});

test("switches from the Home live tour to the Targets tour and returns with zero storage drift", async ({
  page,
  isMobile,
}) => {
  await signInTourMember(page, isMobile, "live-tour");
  const before = await readStorageEntries(page);
  await launchStageTourFromHome(page, /^Targets/u);
  const card = page.locator('[data-tour-card="active"]');
  await expect(card).toContainText("Targets");
  await card.getByRole("button", { name: "End tour" }).click();
  await expect(welcomeLiveTourButton(page)).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(before);
});

test("autoplays the Features contribution edit through its inspector", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize(
    isMobile ? { width: 390, height: 844 } : { width: 1280, height: 840 },
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await signInTourMember(page, isMobile, "live-tour");
  await launchWelcomeLiveTour(page);
  await expectLiveTourStep(page, 1);
  const card = page.locator('[data-tour-card="active"]');
  const resume = card.getByRole("button", { name: "Resume tour autoplay" });
  if (await resume.isVisible()) await resume.click();
  await expectLiveTourStep(page, 3);

  const inspector = isMobile
    ? page.getByRole("dialog", { name: "Inspector" })
    : page.getByRole("complementary", { name: "Inspector" });
  await expect(
    inspector.getByRole("spinbutton", { name: "One entry per N rounds" }),
  ).toHaveValue("10", { timeout: 5_000 });
  await expect(
    inspector.getByRole("spinbutton", { name: "Mean feature award ×" }),
  ).toHaveValue("4");
  const feature = page.locator('[data-tour="targets-feature-row"]');
  await expect(feature).toContainText("1 in 10 rounds");
  await expect(feature).toContainText("40");
  await card.getByRole("button", { name: "End tour" }).click();
  await expect(page.locator('[data-tour-sandbox="true"]')).toHaveCount(0);
});

test("leaves the address, history and draft as they were after a tour started from Tour", async ({
  page,
  isMobile,
}) => {
  await signInTourMember(page, isMobile);
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await page.getByRole("button", { name: "Symbols", exact: true }).click();
  const heading = page.getByRole("heading", { name: "Symbols", level: 1 });
  await expect(heading).toBeVisible();
  const state = async () => ({
    ...(await readStorageEntries(page)),
    entries: await page.evaluate(() => history.length),
  });
  const before = await state();

  await openTourFromTour(page, "Symbols tour");
  const card = page.locator('[data-tour-card="active"]');
  await expect(card).toBeVisible({ timeout: 45_000 });
  await card.getByRole("button", { name: "End tour" }).click();

  await expect(page.locator("[data-tour-sandbox]")).toHaveCount(0);
  await expect(heading).toBeVisible();
  expect(await state()).toEqual(before);
});

test("Back in a tour returns to the entry the tour covered", async ({
  page,
  isMobile,
}) => {
  await signInTourMember(page, isMobile, "stage-tour");
  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const title = (name: string) =>
    page.getByRole("heading", { level: 1, name, exact: true });
  const place = () =>
    page.evaluate(() => [window.location.href, window.history.length]);

  // From Home, with an earlier entry for Back to reach.
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(title("Overview")).toBeVisible();
  await clickStudioHome(page);
  await expect(title("Your games")).toBeVisible();
  await launchWelcomeLiveTour(page);
  await expect(sandbox).toBeVisible();
  const home = await place();
  await page.goBack();
  await expect(sandbox).toHaveCount(0);
  await expect(title("Your games")).toBeVisible();
  await expect.poll(place).toEqual(home);

  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page
    .getByRole("group", { name: "Game views" })
    .getByRole("button", { name: "Reels", exact: true })
    .click();
  await expect(title("Reels")).toBeVisible();
  const draft = await place();
  await openTourFromTour(page, /^Start live tour/u);
  await expect(sandbox).toBeVisible();
  await page.goBack();
  await expect(sandbox).toHaveCount(0);
  await expect(title("Reels")).toBeVisible();
  await expect.poll(place).toEqual(draft);
  await page.goBack();
  await expect(title("Overview")).toBeVisible();
  await page.goBack();
  await expect(title("Your games")).toBeVisible();
});

test("shows a card for the Results tour started straight from a draft", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(90_000);
  // At this width the card was lost every time before the fix.
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
  await signInTourMember(page, isMobile, "results-tour");
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await expect(
    page.getByRole("heading", { name: "Overview", level: 1 }),
  ).toBeVisible();

  await openTourFromTour(page, "Results tour");
  const card = page.locator('[data-tour-card="active"]');
  await expect(card).toBeVisible({ timeout: 45_000 });
  await expect(card).toContainText("Inspect Overview KPIs");
});
