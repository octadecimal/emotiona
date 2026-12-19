import { expect, test } from "@playwright/test";

test("keeps Welcome actions usable on phones and wide desktops", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const width = isMobile ? 320 : 1920;
  await page.setViewportSize({ width, height: isMobile ? 640 : 1080 });
  await page.goto("/");
  const liveTour = page.getByRole("button", {
    name: "Start live tour",
    exact: true,
  });
  await expect(liveTour).toHaveAttribute("data-tour", "welcome-live-tour");
  await expect(liveTour).toBeInViewport({ ratio: 1 });
  const stageTour = page.getByRole("button", {
    name: "Start tour here →",
    exact: true,
  });
  await expect(stageTour).toHaveAttribute("data-tour-stage", "game");
  await expect(stageTour).toBeVisible();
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
  const footer = page.locator("footer.studio-preview-start-footer");
  await expect(
    footer.getByRole("link", { name: "Dylan Heyes" }),
  ).toHaveAttribute("href", "https://www.octadecimal.com");
  await expect(
    footer.getByRole("link", { name: "Noncommercial License" }),
  ).toHaveAttribute(
    "href",
    "https://github.com/octadecimal/emotiona/blob/main/LICENSE",
  );
  await expect(
    footer.getByRole("link", { name: /Built with\s*Upshot/u }),
  ).toHaveAttribute("href", "https://www.upshot-plugin.com");
  if (!isMobile) {
    // Welcome fits inside a standard 1080p browser viewport (~955px) without vertical scrolling.
    await page.setViewportSize({ width: 1920, height: 955 });
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBeLessThanOrEqual(955);
    await expect(footer).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width, height: 1080 });
  }
  await page.getByText("Personal library", { exact: true }).click();
  await expect(page.getByText("Import definition or table")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
});

test("renders all 5 Feature Showcase slides without clipping and supports auto-cycle + Pause", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const sizes = isMobile
    ? [
        { width: 320, height: 640 },
        { width: 390, height: 844 },
      ]
    : [
        { width: 1280, height: 800 },
        { width: 1920, height: 1080 },
      ];

  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.goto("/");

    const deck = page.locator(".showcase-deck-column");
    await expect(deck).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(size.width);

    const tabs = page.locator(".showcase-stage-tab");
    await expect(tabs).toHaveCount(5);

    for (let i = 0; i < 5; i += 1) {
      await tabs.nth(i).click();
      await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
      const activeCard = page.locator(`.showcase-card[data-index="${i}"]`);
      await expect(activeCard).toHaveAttribute("data-pos", "0");
      const metrics = await activeCard.evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      }));
      expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight);
    }
  }

  // Verify auto-cycling works on Welcome even while choiceHeading (<h1>) is focused.
  await page.setViewportSize(
    isMobile ? { width: 320, height: 640 } : { width: 1280, height: 800 },
  );
  await page.goto("/");
  await page.mouse.move(0, 0);

  const heading = page.getByRole("heading", {
    name: "Emotiona Studio",
    level: 1,
  });
  await expect(heading).toBeFocused();
  const deck = page.locator(".showcase-deck-column");
  await expect(deck).toHaveAttribute("data-paused", "false");

  const panel = page.getByRole("tabpanel");
  await expect(panel).toContainText("Reels, paylines & features");
  await expect(panel).toContainText("Live payout targets", {
    timeout: 9000,
  });

  // Pause stops auto-cycling and sets aria-pressed="true".
  const pauseBtn = page.getByRole("button", { name: "Pause feature showcase" });
  await pauseBtn.click();
  await expect(pauseBtn).toHaveAttribute("aria-pressed", "true");
  await expect(deck).toHaveAttribute("data-paused", "true");
});
