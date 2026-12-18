import { expect, test } from "@playwright/test";

test("keeps Welcome actions usable on phones and wide desktops", async ({
  page,
  isMobile,
}) => {
  const width = isMobile ? 320 : 1920;
  await page.setViewportSize({ width, height: isMobile ? 640 : 1080 });
  await page.goto("/");
  const quickTour = page.getByRole("button", {
    name: /Quick Tour\s+Guided · ~50s/u,
  });
  await expect(quickTour).toBeInViewport({ ratio: 1 });
  const fullTour = page.getByRole("button", {
    name: /Full Tour\s+Interactive · ~10m/u,
  });
  await expect(fullTour).toBeInViewport({ ratio: 1 });
  const quick = page.getByRole("button", { name: "Quick start", exact: true });
  await expect(quick).toBeInViewport({ ratio: 1 });
  const templates = page.getByRole("region", { name: "Templates" });
  const cards = templates.getByRole("button");
  await expect(cards).toHaveCount(4);
  const boxes = await cards.evaluateAll((buttons) =>
    buttons.map((button) => {
      const { top, left, right, height } = button.getBoundingClientRect();
      return { top, left, right, height };
    }),
  );
  for (const box of boxes) {
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(width);
  }
  const rows = new Set(boxes.map((box) => box.top));
  expect(rows.size).toBe(isMobile ? 4 : 1);
  await page.getByText("Personal library", { exact: true }).click();
  await expect(page.getByText("Import definition or table")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
});
