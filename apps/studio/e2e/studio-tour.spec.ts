import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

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

test("walks the full Game tour across every sub-tab and runs standalone Paytable and Features tours on desktop", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop-only viewport coverage");

  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto("/");

  const takeTour = page.getByRole("button", {
    name: "Take the tour",
    exact: true,
  });
  await expect(takeTour).toBeVisible();
  await assertNoHorizontalOverflow(page, 1280);

  const beforeWelcome = await readStorageEntries(page);
  await takeTour.click();

  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');

  // Intro card
  await expect(card).toBeVisible();
  await expect(card).toContainText("Welcome to the Studio guided tour");
  await card.getByRole("button", { name: "Start tour" }).click();

  // 1. Overview
  await expect(card).toContainText("Meet the live 5×3 Game overview");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a symbol from the grid");
  await expect(
    card.getByRole("button", { name: "Go to control" }),
  ).toBeVisible();
  await sandbox.locator('[data-tour="overview-grid"] button').first().click();

  await expect(card).toContainText("Shuffle the preview draw");
  await card.getByRole("button", { name: "Back" }).click();
  await expect(card).toContainText("Inspect a symbol from the grid");
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Shuffle the preview draw");
  await sandbox.locator('[data-tour="overview-shuffle"]').click();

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

  // Bridge -> Reels
  await expect(card).toContainText("Open Reels");
  await sandbox.locator('[data-tour="game-tab-reels"]').click();

  // 3. Reels
  await expect(card).toContainText("Read cyclic reel strips and seams");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Scrub or step a reel strip");
  await sandbox
    .locator(
      '[data-tour="reels-scrubber"] button[aria-label="Next center stop"]',
    )
    .click();

  await expect(card).toContainText("Inspect a stop or reel header");
  await sandbox.locator('[data-tour="reels-stop"]').first().click();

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
  await payInspector.getByRole("button", { name: "Enter exact award" }).click();
  await payInspector.getByRole("button", { name: "Apply & lock" }).click();

  // Bridge -> Paylines
  await expect(card).toContainText("Open Paylines");
  await sandbox.locator('[data-tour="game-tab-paylines"]').click();

  // 5. Paylines
  await expect(card).toContainText("Visualize payline paths and coverage");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Toggle the All overlay or a payline");
  await sandbox.locator('[data-tour="paylines-overlay-toggle"]').click();

  // Bridge -> Win Rules
  await expect(card).toContainText("Open Win Rules");
  await sandbox.locator('[data-tour="game-tab-win-rules"]').click();

  // 6. Win Rules
  await expect(card).toContainText("Test rules on a manual scenario grid");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Click a rule card or paint a cell");
  await sandbox.locator('[data-tour="win-rules-cards"] button').first().click();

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
  await card.getByRole("button", { name: "Done" }).click();

  await expect(sandbox).toHaveCount(0);
  await expect(takeTour).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeWelcome);

  // Open an edited draft at 1100px condensed width and launch standalone Paytable & Features tours
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Continue to Targets" }).click();
  await assertNoHorizontalOverflow(page, 1100);

  const beforeDraft = await readStorageEntries(page);

  // Standalone Paytable launch
  await page.getByRole("button", { name: "Help" }).click();
  const helpPopover = page.getByRole("dialog", { name: "Guided tours" });
  await expect(helpPopover).toBeVisible();
  await assertNoHorizontalOverflow(page, 1100);

  await helpPopover.getByRole("button", { name: "Game subsections" }).click();
  await helpPopover.getByRole("button", { name: "Paytable" }).click();

  await expect(card).toContainText("Explore the paytable matrix");
  await card.getByRole("button", { name: "Next" }).click();
  await sandbox.locator('[data-tour="paytable-cell"]').first().click();
  await expect(card).toContainText("Edit or lock an award");
  await payInspector.getByRole("button", { name: "Enter exact award" }).click();
  await payInspector.getByRole("button", { name: "Apply & lock" }).click();
  await expect(card).toContainText("Completed ✓");
  await expect(
    card.getByRole("button", { name: "Continue to Game › Paylines" }),
  ).toBeVisible();
  await card.getByRole("button", { name: "Done" }).click();

  await expect(sandbox).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Targets", level: 1 }),
  ).toBeVisible();

  // Standalone Features launch
  await page.getByRole("button", { name: "Help" }).click();
  await expect(helpPopover).toBeVisible();
  await helpPopover.getByRole("button", { name: "Game subsections" }).click();
  await helpPopover.getByRole("button", { name: "Features" }).click();

  await expect(card).toContainText("Map the Free Spins flow");
  await card.getByRole("button", { name: "Next" }).click();
  await sandbox.locator('[data-tour="features-test-tab"]').click();
  await expect(card).toContainText("Step through a Free Spins round");
  await sandbox.locator('[data-tour="features-test-step"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Done" }).click();

  await expect(sandbox).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Targets", level: 1 }),
  ).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeDraft);
});

test("docks the tour card inside PhonePanelsSheet and runs standalone Paytable and Features tours at 320px phone width", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "mobile-only viewport coverage");

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await assertNoHorizontalOverflow(page, 320);

  await page
    .getByRole("button", { name: "Take the tour", exact: true })
    .click();
  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Start tour" }).click();

  await expect(card).toContainText("Meet the live 5×3 Game overview");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Inspect a symbol from the grid");

  // Open PhonePanelsSheet by tapping a symbol tile (advances to Step 3 and opens Inspector sheet)
  await sandbox.locator('[data-tour="overview-grid"] button').first().click();

  // TourCard should now be docked inside the open PhonePanelsSheet
  const dockedCard = page.locator(
    '[data-tour-card="active"][data-tour-docked="true"]',
  );
  await expect(dockedCard).toBeVisible();
  await expect(dockedCard).toContainText("Shuffle the preview draw");
  await assertNoHorizontalOverflow(page, 320);

  // Tap Back, Next, Skip step, and End tour cleanly while PhonePanelsSheet is open
  await dockedCard.getByRole("button", { name: "Back" }).click();
  await expect(dockedCard).toContainText("Inspect a symbol from the grid");
  await expect(dockedCard).toContainText("Completed ✓");

  await dockedCard.getByRole("button", { name: "Next" }).click();
  await expect(dockedCard).toContainText("Shuffle the preview draw");

  await dockedCard.getByRole("button", { name: "Skip step" }).click();
  await expect(dockedCard).toContainText("Open Symbols");

  await dockedCard.getByRole("button", { name: "End tour" }).click();
  await expect(sandbox).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Take the tour", exact: true }),
  ).toBeVisible();
  await assertNoHorizontalOverflow(page, 320);

  // Open a draft and launch standalone Paytable & Features tours at 320px phone width
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await assertNoHorizontalOverflow(page, 320);

  // Standalone Paytable on phone (including interacting inside PhonePanelsSheet)
  await page.getByRole("button", { name: "Help" }).click();
  const helpPopover = page.getByRole("dialog", { name: "Guided tours" });
  await expect(helpPopover).toBeVisible();
  await helpPopover.getByRole("button", { name: "Paytable" }).click();

  await expect(card).toContainText("Explore the paytable matrix");
  await assertNoHorizontalOverflow(page, 320);
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Select an award cell");
  await sandbox.locator('[data-tour="paytable-cell"]').first().click();

  await expect(dockedCard).toBeVisible();
  await expect(dockedCard).toContainText("Edit or lock an award");
  await assertNoHorizontalOverflow(page, 320);
  const sheetInspector = page.locator('[data-tour="paytable-inspector"]');
  await sheetInspector
    .getByRole("button", { name: "Enter exact award" })
    .click();
  await sheetInspector.getByRole("button", { name: "Apply & lock" }).click();
  await expect(dockedCard).toContainText("Completed ✓");
  await dockedCard.getByRole("button", { name: "Done" }).click();
  await expect(sandbox).toHaveCount(0);

  // Standalone Features on phone
  await page.getByRole("button", { name: "Help" }).click();
  await expect(helpPopover).toBeVisible();
  await helpPopover.getByRole("button", { name: "Features" }).click();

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
});
