import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("lands on Studio from the root and every retired path", async ({
  page,
}) => {
  const welcome = page.getByRole("heading", {
    name: "Emotiona Studio",
    exact: true,
  });
  for (const path of [
    "/",
    "/studio/1",
    "/studio/0",
    "/workspace",
    "/?studio-preview=game",
  ]) {
    await page.goto(path);
    await expect(welcome).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Return to existing Studio" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Try Studio preview" }),
    ).toHaveCount(0);
  }
  // A link to a deleted game, or to one that never existed.
  await page.goto(`/games/${randomUUID()}`);
  await expect(page.getByRole("alert")).toHaveText(
    "This Lines draft is unavailable for the current account.",
  );
  await expect(welcome).toBeVisible();
  await expect(page).toHaveURL(/\/studio\/1$/u);

  const overview = page.getByRole("heading", {
    name: "Game overview",
    exact: true,
  });
  await page
    .getByRole("button", { name: "Start Pocket Lines", exact: true })
    .click();
  await expect(overview).toBeVisible();
  await page.reload();
  await expect(overview).toBeVisible();
  await page.goBack();
  await expect(welcome).toBeVisible({ timeout: 3_000 });
});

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
  await expect(cards).toHaveCount(8);
  for (const showcase of [
    { label: "Start 243 Ways", badge: "243 Ways" },
    { label: "Start Cascade Free Spins", badge: "Cascades + FS" },
    { label: "Start Cluster & Effects", badge: "Clusters" },
    { label: "Start Hold & Spin", badge: "Hold & Spin" },
  ]) {
    const button = templates.getByRole("button", {
      name: showcase.label,
      exact: true,
    });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute("data-category", "showcase");
    await expect(button.locator(".studio-preview-source-badge")).toHaveText(
      showcase.badge,
    );
  }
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
  const rows = new Set(boxes.map((box) => Math.round(box.top)));
  expect(rows.size).toBe(isMobile ? 8 : 2);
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
    // Tablet (761-1039px) uses a 2x4 grid with zero horizontal overflow.
    await page.setViewportSize({ width: 900, height: 900 });
    const tabletBoxes = await cards.evaluateAll((buttons) =>
      buttons.map((button) => {
        const { top, left, right, height } = button.getBoundingClientRect();
        return { top, left, right, height };
      }),
    );
    for (const box of tabletBoxes) {
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(900);
    }
    const tabletRows = new Set(tabletBoxes.map((box) => Math.round(box.top)));
    expect(tabletRows.size).toBe(4);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(900);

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

test("keeps Welcome usable with populated Saved Games on desktop and phones", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const width = isMobile ? 320 : 1920;
  const height = isMobile ? 640 : 955;
  await page.setViewportSize({ width, height });

  await page.route("**/api/games", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const payload = request.postDataJSON() as {
        operation?: { type?: string; scope?: string };
      } | null;
      if (
        payload?.operation?.type === "list" &&
        payload?.operation?.scope === "owned"
      ) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            games: [
              {
                gameId: "11111111-1111-4111-8111-111111111111",
                owner: "studio-member",
                title: "Solar Prototype",
                access: "owner",
                visibility: "private",
                visibilityRevision: 1,
                contentRevision: 1,
                createdAt: 1766000000,
                savedAt: 1766000100,
                archivedAt: null,
                hasStudioDraft: true,
              },
              {
                gameId: "22222222-2222-4222-8222-222222222222",
                owner: "studio-member",
                title: "Vault Draft",
                access: "owner",
                visibility: "private",
                visibilityRevision: 1,
                contentRevision: 1,
                createdAt: 1766000200,
                savedAt: 1766000300,
                archivedAt: null,
                hasStudioDraft: true,
              },
            ],
            next: null,
            counts: { active: 2, archived: 0 },
          }),
        });
        return;
      }
    }
    await route.continue();
  });

  await page.goto("/");
  const savedSection = page.locator("section.studio-welcome-saved");
  await expect(savedSection.getByText("Solar Prototype")).toBeVisible();
  await expect(savedSection.getByText("Vault Draft")).toBeVisible();

  const templates = page.getByRole("region", { name: "Templates" });
  const cards = templates.getByRole("button");
  await expect(cards).toHaveCount(8);

  if (isMobile) {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    const boxes = await cards.evaluateAll((buttons) =>
      buttons.map((button) => {
        const {
          left,
          right,
          height: boxHeight,
        } = button.getBoundingClientRect();
        return { left, right, height: boxHeight };
      }),
    );
    for (const box of boxes) {
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(320);
    }
  } else {
    for (let i = 0; i < 8; i += 1) {
      await expect(cards.nth(i)).toBeVisible();
    }
    const footer = page.locator("footer.studio-preview-start-footer");
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBeLessThanOrEqual(955);
    await expect(footer).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(1920);
  }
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
