import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const path = "/src/reels/editor/index.html";
const track = (page: Page, reel: number) =>
  page.getByRole("region", { name: `Reel ${reel}`, exact: true });
const stops = (page: Page, reel: number) =>
  track(page, reel).getByRole("button", { name: /^Stop \d/ });
const grid = (page: Page) => page.getByRole("table", { name: "Visible grid" });

async function selectReel(page: Page, reel: number) {
  const selector = page.getByRole("combobox", { name: "Edit reel" });
  if (await selector.isVisible()) await selector.selectOption(String(reel));
}

test.beforeEach(async ({ page }) => {
  await page.goto(path);
  await expect(
    page.getByRole("heading", { name: "Reel strips" }),
  ).toBeVisible();
});

test("wraps each visible window independently and links cells to their stops", async ({
  page,
}) => {
  await expect(grid(page).getByRole("cell")).toHaveText([
    "A",
    "A",
    "A",
    "A",
    "A",
    "A",
  ]);
  const initial = track(page, 1);
  await initial.getByRole("button", { name: "Previous window stop" }).click();
  await expect(grid(page).getByRole("cell")).toHaveText([
    "B",
    "A",
    "A",
    "A",
    "A",
    "A",
  ]);
  await expect(initial.getByText("Window 3 → 0")).toBeVisible();
  await expect(initial.getByText("Wrap 3 → 0")).toBeVisible();
  await expect(stops(page, 1).nth(0)).toHaveAttribute("aria-pressed", "true");
  await grid(page)
    .getByRole("button", { name: /row 1, reel 1, stop 3, B/i })
    .click();
  await expect(stops(page, 1).nth(3)).toHaveAttribute("aria-pressed", "true");
  await expect(stops(page, 1).nth(3)).toBeFocused();
  await initial.getByRole("button", { name: "Next window stop" }).click();
  await expect(initial.getByText("Window 0 → 1")).toBeVisible();
  await expect(stops(page, 1).nth(3)).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeDisabled();
});

async function verifyReordered(page: Page) {
  await expect(stops(page, 2)).toHaveText(["0A", "1B", "2A", "3B"]);
  await expect(stops(page, 2).nth(2)).toBeFocused();
  await expect(page.getByRole("status")).toContainText(
    "Moved A from stop 1 to stop 2 on reel 2",
  );
  await expect(grid(page).getByRole("cell")).toHaveText([
    "A",
    "A",
    "A",
    "A",
    "B",
    "A",
  ]);
  const middle = track(page, 2);
  await middle.getByRole("button", { name: "Previous window stop" }).click();
  await expect(middle.getByText("Window 3 → 0")).toBeVisible();
  await expect(grid(page).getByRole("cell")).toHaveText([
    "A",
    "B",
    "A",
    "A",
    "A",
    "A",
  ]);
  await expect(middle.getByText("A 2 · 50%")).toBeVisible();
  await expect(middle.getByText("B 2 · 50%")).toBeVisible();
}

test("reorders the middle reel by mouse drag", async ({ page, isMobile }) => {
  test.skip(isMobile, "The phone project exercises the touch action.");
  await stops(page, 2).nth(1).dragTo(stops(page, 3).nth(2));
  for (const reel of [1, 2, 3]) {
    await expect(stops(page, reel)).toHaveText(["0A", "1A", "2B", "3B"]);
  }
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeDisabled();
  await stops(page, 2).nth(1).dragTo(stops(page, 2).nth(2));
  await verifyReordered(page);
});

test("reorders the middle reel by keyboard and restores the exact order with history", async ({
  page,
}) => {
  await selectReel(page, 2);
  await stops(page, 2).nth(0).focus();
  await page.keyboard.press("ArrowDown");
  await expect(stops(page, 2).nth(1)).toBeFocused();
  await page.getByRole("button", { name: "Move down" }).press("Enter");
  await verifyReordered(page);

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(stops(page, 2)).toHaveText(["0A", "1A", "2B", "3B"]);
  await expect(grid(page).getByRole("cell")).toHaveText([
    "A",
    "B",
    "A",
    "A",
    "A",
    "A",
  ]);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(stops(page, 2)).toHaveText(["0A", "1B", "2A", "3B"]);
});

test("reorders by touch with the whole preview in view and no motion", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The desktop project exercises the mouse drag.");
  await expect(track(page, 2)).toBeHidden();
  await grid(page)
    .getByRole("button", { name: /row 2, reel 2, stop 1, A/i })
    .tap();
  await expect(page.getByRole("combobox", { name: "Edit reel" })).toHaveValue(
    "2",
  );
  await expect(track(page, 1)).toBeHidden();
  await expect(grid(page)).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole("button", { name: "Move down" }),
  ).toBeInViewport();
  await page.getByRole("button", { name: "Move down" }).tap();
  await verifyReordered(page);
  await expect(grid(page)).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(320);
  expect(
    await page.evaluate(
      () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    ),
  ).toBe(true);
  await expect(stops(page, 2).nth(2)).toHaveCSS("transition-duration", "0s");
  await expect(grid(page).getByRole("button").first()).toHaveCSS(
    "animation-name",
    "none",
  );
  await expect(
    track(page, 2).getByRole("list", { name: "Ordered stops" }),
  ).toHaveCSS("scroll-behavior", "auto");
});

test("edits duplicate stops and wraps unequal strip lengths", async ({
  page,
}) => {
  const first = track(page, 1);
  const palette = page.getByRole("group", { name: "Symbol palette" });
  await page.getByRole("button", { name: "Insert after" }).click();
  await expect(stops(page, 1)).toHaveText(["0A", "1A", "2A", "3B", "4B"]);
  await expect(stops(page, 1).nth(1)).toBeFocused();
  await expect(first.getByText("A 3 · 60%")).toBeVisible();
  await palette.getByRole("button", { name: "B", exact: true }).click();
  await page.getByRole("button", { name: "Replace" }).click();
  await expect(stops(page, 1)).toHaveText(["0A", "1B", "2A", "3B", "4B"]);
  await first.getByRole("button", { name: "Previous window stop" }).click();
  await expect(first.getByText("Window 4 → 0")).toBeVisible();
  await expect(grid(page).getByRole("cell")).toHaveText([
    "B",
    "A",
    "A",
    "A",
    "A",
    "A",
  ]);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(stops(page, 1)).toHaveText(["0A", "1A", "2B", "3B"]);
  await expect(stops(page, 1).nth(1)).toBeFocused();
  await expect(grid(page).getByRole("cell")).toHaveCount(6);
});

test("keeps a long track scrollable and the last stop reachable by keyboard", async ({
  page,
}) => {
  for (let count = 0; count < 6; count += 1) {
    await page.getByRole("button", { name: "Insert after" }).click();
  }
  const first = track(page, 1);
  await expect(first.getByText("Wrap 9 → 0")).toBeVisible();
  await page.keyboard.press("End");
  await expect(stops(page, 1).nth(9)).toBeFocused();
  await expect(stops(page, 1).nth(9)).toBeInViewport();
  const list = first.getByRole("list", { name: "Ordered stops" });
  expect(
    await list.evaluate(
      (item) => item.scrollHeight > item.clientHeight && item.scrollTop > 0,
    ),
  ).toBe(true);
  await expect(grid(page)).toBeInViewport({ ratio: 1 });
});

test("keeps the focused stop clear of the pinned grid on a short phone", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The short viewport uses touch to select a grid cell.");
  await page.setViewportSize({ width: 320, height: 568 });
  for (let count = 0; count < 6; count += 1) {
    await page.getByRole("button", { name: "Insert after" }).tap();
  }
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const cell = grid(page).getByRole("button", {
    name: /row 1, reel 1, stop 0, A/i,
  });
  await expect(cell).toBeInViewport({ ratio: 1 });
  const center = await cell.evaluate((button) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
  await page.touchscreen.tap(center.x, center.y);
  const first = stops(page, 1).first();
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport({ ratio: 1 });
  // The 2px outline and its 2px offset must both clear the sticky panel.
  expect(
    await first.evaluate((button) => {
      const preview = document.querySelector(".reel-preview");
      if (!preview) throw new Error("Missing pinned grid");
      return (
        button.getBoundingClientRect().top -
        preview.getBoundingClientRect().bottom
      );
    }),
  ).toBeGreaterThanOrEqual(4);
});

test("updates the live region for repeated edits with the same announcement", async ({
  page,
}) => {
  const remove = page.getByRole("button", { name: "Delete", exact: true });
  const status = page.getByRole("status");
  await remove.click();
  await expect(status).toHaveText("Deleted A at stop 0 on reel 1.");
  const firstAnnouncement = await status
    .getByText("Deleted A at stop 0 on reel 1.")
    .elementHandle();
  await remove.click();
  await expect(status).toHaveText("Deleted A at stop 0 on reel 1.");
  expect(await firstAnnouncement?.evaluate((node) => node.isConnected)).toBe(
    false,
  );
  await expect(stops(page, 1)).toHaveText(["0B", "1B"]);
  await expect(remove).toBeDisabled();
});
