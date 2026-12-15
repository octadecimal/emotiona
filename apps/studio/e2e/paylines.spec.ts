import { expect, test } from "@playwright/test";

test("restores direction and path independently, with focus on the restored line", async ({
  page,
}) => {
  await page.goto("/src/symbols/paylines/index.html");
  await expect(page.getByRole("heading", { name: "Paylines" })).toBeVisible();
  const line = page.getByRole("button", { name: /^Line 4,/ });
  const status = page.getByRole("status");
  await expect(line).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByText("Rows 1 · 2 · 3 · 2 · 1", { exact: true }),
  ).toBeVisible();
  const first = page.getByRole("radiogroup", { name: "Column 1", exact: true });
  await first.getByRole("radio", { name: "Row 1" }).press("ArrowDown");
  await expect(first.getByRole("radio", { name: "Row 2" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page
      .getByRole("radiogroup", { name: "Column 2", exact: true })
      .getByRole("radio", { name: "Row 2" }),
  ).toBeFocused();
  await page.getByLabel("Direction").selectOption("both");
  await expect(status).toContainText("Both");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.click();
  await expect(line).toBeFocused();
  await expect(page.getByLabel("Direction")).toHaveValue("left-to-right");
  await expect(first.getByRole("radio", { name: "Row 2" })).toBeChecked();
  await undo.click();
  await expect(line).toBeFocused();
  await expect(first.getByRole("radio", { name: "Row 1" })).toBeChecked();
  await expect(
    page.locator("footer").getByText("Classic · 25 lines", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Edited", { exact: true })).toHaveCount(0);
});

test("reviews a template before replacing the draft and restores its origin on undo", async ({
  page,
}) => {
  await page.goto("/src/symbols/paylines/index.html");
  const templates = page.getByRole("combobox", {
    name: "Template",
    exact: true,
  });
  const direction = page.getByLabel("Direction");
  const selected = () =>
    page.getByRole("button", { name: /^Line \d+,/, pressed: true });
  await direction.selectOption("right-to-left");
  await expect(page.getByText("Edited", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(direction).toHaveValue("left-to-right");
  await templates.selectOption("essentials");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("10 lines");
  await expect(dialog.locator("svg")).toHaveCount(10);
  await expect(
    dialog
      .getByRole("list", { name: "Template paths" })
      .getByRole("listitem")
      .nth(3),
  ).toContainText("Line 4, rows 1, 2, 3, 2, 1");
  await expect(dialog).toContainText("replace all 25 lines");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(templates).toBeFocused();
  await expect(page.getByRole("heading", { name: "25 lines" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Remove line" }).click();
  await expect(page.getByRole("heading", { name: "24 lines" })).toBeVisible();
  await expect(selected()).toBeFocused();
  await expect(page.getByText("Edited", { exact: true })).toBeVisible();
  await expect(
    page.locator("footer").getByText("Classic · 25 lines", { exact: true }),
  ).toBeVisible();
  await templates.selectOption("essentials");
  await dialog.getByRole("button", { name: "Replace lines" }).click();
  await expect(page.getByRole("heading", { name: "10 lines" })).toBeVisible();
  await expect(
    page.locator("footer").getByText("Essentials · 10 lines", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Edited", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("heading", { name: "24 lines" })).toBeVisible();
  await expect(page.getByText("Edited", { exact: true })).toBeVisible();
});

test("repairs duplicate and resized positions with keyboard and discloses affected tiers", async ({
  page,
}) => {
  await page.goto("/src/symbols/paylines/index.html");
  const status = page.getByRole("status");
  await page.getByRole("button", { name: /^Line 2,/ }).click();
  const first = page.getByRole("radiogroup", { name: "Column 1", exact: true });
  const checked = () => first.getByRole("radio", { checked: true });
  await checked().press("ArrowUp");
  await expect(checked()).toHaveAccessibleName("Row 3");
  await checked().press("ArrowDown");
  await expect(checked()).toHaveAccessibleName("Row 1");
  for (const column of await page.getByRole("radiogroup").all()) {
    await column.getByRole("radio", { name: "Row 2" }).click();
  }
  await expect(status).toContainText("Lines 1 and 2 share a path");
  await expect(status).toContainText("Choose another row");
  await page.getByRole("button", { name: /^Line 4,/ }).click();
  await page.getByLabel("Direction").selectOption("right-to-left");
  await page.getByLabel("Columns").fill("4");
  await page.getByLabel("Rows", { exact: true }).fill("2");
  await expect(page.getByRole("radiogroup")).toHaveCount(5);
  await page.getByRole("button", { name: "Resize", exact: true }).click();
  await expect(page.getByRole("radiogroup")).toHaveCount(4);
  await expect(status).toContainText("Column 3 has row 3");
  await expect(status).toContainText("cherry-5");
  await expect(
    page
      .getByRole("radiogroup", { name: "Column 3", exact: true })
      .getByRole("radio", { checked: true }),
  ).toHaveCount(0);
  const overlay = page.locator(".payline-grid > svg");
  await expect(overlay.locator("polyline")).toHaveCount(1);
  await expect(overlay.locator("polyline")).toHaveAttribute(
    "points",
    /^\S+ \S+$/,
  );
  await page.getByLabel("Columns").fill("6");
  await page.getByLabel("Rows", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Resize", exact: true }).click();
  await expect(status).toContainText("Columns 5 and 6 need rows");
  await expect(page.getByRole("radiogroup")).toHaveCount(6);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Columns")).toHaveValue("4");
  await expect(page.getByLabel("Rows", { exact: true })).toHaveValue("2");
});

test("supports 26 lines and exhausts a one-row grid without losing the last path", async ({
  page,
}) => {
  await page.goto("/src/symbols/paylines/index.html");
  await page.getByRole("button", { name: "+ Line" }).click();
  await expect(page.getByRole("heading", { name: "26 lines" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Line 26,/, pressed: true }),
  ).toBeFocused();
  await page.getByLabel("Rows", { exact: true }).fill("1");
  await page.getByRole("button", { name: "Resize", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Template", exact: true })
    .selectOption("straight");
  await page.getByRole("button", { name: "Replace lines" }).click();
  await expect(page.getByRole("heading", { name: "1 line" })).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Line" })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Remove line" }),
  ).toBeDisabled();
  await expect(page.getByRole("status")).toContainText(
    "Every possible path is already present",
  );
});

test("keeps the line strip and oversized grid within the editor at 320 px and 200% zoom", async ({
  page,
}, testInfo) => {
  const hasTouch = testInfo.project.name === "narrow-phone";
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/src/symbols/paylines/index.html");
  const first = page.getByRole("radiogroup", { name: "Column 1", exact: true });
  const row = first.getByRole("radio", { name: "Row 2" });
  await expect(row).toBeVisible();
  const size = await row.boundingBox();
  expect(size?.width).toBeGreaterThanOrEqual(44);
  expect(size?.height).toBeGreaterThanOrEqual(44);
  if (hasTouch) await row.tap();
  else await row.click();
  await expect(row).toBeChecked();
  const strip = page.getByRole("group", { name: "Select a line", exact: true });
  expect(
    await strip.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  await page.getByLabel("Columns").fill("8");
  await page.getByLabel("Rows", { exact: true }).fill("6");
  const resize = page.getByRole("button", { name: "Resize", exact: true });
  await resize.click();
  await expect(page.getByRole("alert")).toContainText("at most 40 cells");
  await expect(page.getByRole("radiogroup")).toHaveCount(5);
  await page.getByLabel("Rows", { exact: true }).fill("5");
  await resize.click();
  const grid = page.getByRole("region", { name: "Choose one row per column" });
  expect(
    await grid.evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);
  await page
    .getByRole("radiogroup", { name: "Column 8", exact: true })
    .getByRole("radio", { name: "Row 5" })
    .click();
  await expect(
    page
      .getByRole("radiogroup", { name: "Column 8", exact: true })
      .getByRole("radio", { name: "Row 5" }),
  ).toBeChecked();
  await page.evaluate(() => {
    document.body.style.zoom = "2";
  });
  expect(
    await page.evaluate(
      () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    ),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeVisible();
});

test("scrolls the focused thumbnail into view after Remove and Undo", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 350 });
  await page.goto("/src/symbols/paylines/index.html");
  const selected = page.getByRole("button", {
    name: /^Line \d+,/,
    pressed: true,
  });
  const remove = page.getByRole("button", { name: "Remove line" });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await remove.scrollIntoViewIfNeeded();
  await expect(selected).not.toBeInViewport();
  await remove.click();
  await expect(selected).toBeFocused();
  await expect(selected).toBeInViewport({ ratio: 1 });
  await undo.scrollIntoViewIfNeeded();
  await expect(selected).not.toBeInViewport();
  await undo.click();
  await expect(selected).toBeFocused();
  await expect(selected).toBeInViewport({ ratio: 1 });
});
