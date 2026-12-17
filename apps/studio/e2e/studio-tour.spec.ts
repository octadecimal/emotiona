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

test("runs the Game › Overview pilot from Welcome and from an edited draft at desktop and 1100px condensed", async ({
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

  // Intro card
  const intro = page.locator('[data-tour-card="active"]');
  await expect(intro).toBeVisible();
  await expect(intro).toContainText("Welcome to the Studio guided tour");
  await intro.getByRole("button", { name: "Start tour" }).click();

  // Step 1: Explain
  await expect(intro).toContainText("Meet the live 5×3 Game overview");
  await intro.getByRole("button", { name: "Next" }).click();

  // Step 2: Action — click real symbol tile inside sandbox
  await expect(intro).toContainText("Inspect a symbol from the grid");
  await expect(
    intro.getByRole("button", { name: "Go to control" }),
  ).toBeVisible();
  await page
    .locator('[data-tour-sandbox="true"] [data-tour="overview-grid"] button')
    .first()
    .click();

  // Step 3: Shuffle grid + test Back without auto-bounce
  await expect(intro).toContainText("Shuffle the preview draw");
  await intro.getByRole("button", { name: "Back" }).click();
  await expect(intro).toContainText("Inspect a symbol from the grid");
  await expect(intro).toContainText("Completed ✓");
  await intro.getByRole("button", { name: "Next" }).click();
  await expect(intro).toContainText("Shuffle the preview draw");

  await page
    .locator('[data-tour-sandbox="true"] [data-tour="overview-shuffle"]')
    .click();
  await expect(intro).toContainText("Completed ✓");
  await intro.getByRole("button", { name: "Done" }).click();

  await expect(page.locator('[data-tour-sandbox="true"]')).toHaveCount(0);
  await expect(takeTour).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeWelcome);

  // Open an edited draft at 1100px condensed width and launch via ? Help popover
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Continue to Targets" }).click();
  await assertNoHorizontalOverflow(page, 1100);

  const beforeDraft = await readStorageEntries(page);
  await page.getByRole("button", { name: "Help" }).click();
  const helpPopover = page.getByRole("dialog", { name: "Guided tours" });
  await expect(helpPopover).toBeVisible();
  await assertNoHorizontalOverflow(page, 1100);

  await helpPopover.getByRole("button", { name: "Game subsections" }).click();
  await helpPopover.getByRole("button", { name: "Overview" }).click();

  await expect(intro).toContainText("Meet the live 5×3 Game overview");
  await intro.getByRole("button", { name: "End tour" }).click();
  await expect(page.locator('[data-tour-sandbox="true"]')).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Targets", level: 1 }),
  ).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeDraft);
});

test("docks the tour card inside PhonePanelsSheet at 320px phone width", async ({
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
  const card = page.locator('[data-tour-card="active"]');
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Start tour" }).click();

  await expect(card).toContainText("Meet the live 5×3 Game overview");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Inspect a symbol from the grid");

  // Open PhonePanelsSheet by tapping a symbol tile (advances to Step 3 and opens Inspector sheet!)
  await page
    .locator('[data-tour-sandbox="true"] [data-tour="overview-grid"] button')
    .first()
    .click();

  // TourCard should now be docked inside the open PhonePanelsSheet
  const dockedCard = page.locator(
    '[data-tour-card="active"][data-tour-docked="true"]',
  );
  await expect(dockedCard).toBeVisible();
  await expect(dockedCard).toContainText("Shuffle the preview draw");
  await assertNoHorizontalOverflow(page, 320);

  // Tap Back, Skip step, and End tour cleanly while PhonePanelsSheet is open
  await dockedCard.getByRole("button", { name: "Back" }).click();
  await expect(dockedCard).toContainText("Inspect a symbol from the grid");
  await expect(dockedCard).toContainText("Completed ✓");

  await dockedCard.getByRole("button", { name: "Next" }).click();
  await expect(dockedCard).toContainText("Shuffle the preview draw");

  await dockedCard.getByRole("button", { name: "Skip step" }).click();
  await expect(dockedCard).toContainText("Completed ✓");

  await dockedCard.getByRole("button", { name: "End tour" }).click();
  await expect(page.locator('[data-tour-sandbox="true"]')).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Take the tour", exact: true }),
  ).toBeVisible();
  await assertNoHorizontalOverflow(page, 320);
});
