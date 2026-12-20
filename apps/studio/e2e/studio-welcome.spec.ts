import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

async function mockOwnedGames(
  page: import("@playwright/test").Page,
  games: unknown[],
  summaries?: () => Promise<readonly unknown[]>,
) {
  await page.route("**/api/games", async (route) => {
    const request = route.request();
    const payload =
      request.method() === "POST"
        ? (request.postDataJSON() as {
            operation?: { type?: string; scope?: string };
          } | null)
        : null;
    if (
      payload?.operation?.type === "list" &&
      payload.operation.scope === "owned"
    ) {
      await route.fulfill({
        json: {
          games,
          next: null,
          counts: { active: games.length, archived: 0 },
        },
      });
    } else if (payload?.operation?.type === "studioSummaries" && summaries) {
      await route.fulfill({ json: { games: await summaries() } });
    } else {
      await route.continue();
    }
  });
}

test("lands on Studio from the root and every retired path", async ({
  page,
}) => {
  const welcome = page.getByRole("heading", {
    name: "Your games",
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
  await mockOwnedGames(page, []);
  await page.goto("/");
  const liveTour = page.getByRole("button", {
    name: "Start live tour",
    exact: true,
  });
  await expect(liveTour).toHaveAttribute("data-tour", "welcome-live-tour");
  await expect(liveTour).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "New game" })).toBeVisible();
  await expect(page.getByText("No saved games yet")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start tour here →" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Quick start", exact: true }),
  ).toBeVisible();
  const templates = page.getByRole("region", { name: "Templates" });
  const cards = templates.getByRole("button");
  await expect(cards).toHaveCount(8);
  for (const showcase of [
    { label: "Start 243 Ways", badge: "Ways" },
    { label: "Start Cascade Free Spins", badge: "Cascades" },
    { label: "Start Cluster & Effects", badge: "Clusters" },
    { label: "Start Hold & Spin", badge: "Hold & Spin" },
  ]) {
    const button = templates.getByRole("button", {
      name: showcase.label,
      exact: true,
    });
    await expect(button).toBeVisible();
    await expect(button.locator(".studio-home-chip")).toHaveText(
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

  const solarId = "11111111-1111-4111-8111-111111111111";
  let releaseSummaries = () => {};
  const summaryGate = new Promise<void>((resolve) => {
    releaseSummaries = resolve;
  });
  await mockOwnedGames(
    page,
    [
      {
        gameId: solarId,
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
    async () => {
      await summaryGate;
      return [
        {
          gameId: solarId,
          contentRevision: 1,
          savedAt: 1766000100,
          studioSummary: {
            reels: 5,
            rows: 3,
            winModel: "ways",
            targetRtp: 0.96,
            generated: true,
          },
        },
      ];
    },
  );

  await page.goto("/");
  const savedSection = page.locator("section.studio-welcome-saved");
  await expect(savedSection.getByText("Solar Prototype")).toBeVisible();
  await expect(savedSection.getByText("Vault Draft")).toBeInViewport({
    ratio: 1,
  });
  const solar = savedSection
    .getByRole("row")
    .filter({ hasText: "Solar Prototype" });
  await expect(solar.getByText("Generated", { exact: true })).toHaveCount(0);
  await expect(
    solar.getByRole("button", { name: "Open Solar Prototype" }),
  ).toBeEnabled();
  await solar
    .getByRole("button", { name: "Actions for Solar Prototype" })
    .click();
  await expect(
    page.getByRole("button", { name: "Rename Solar Prototype" }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  releaseSummaries();
  await expect(solar.getByText("Generated", { exact: true })).toBeVisible();
  await expect(solar.getByText("Generate", { exact: true })).toBeVisible();
  if (!isMobile) {
    await expect(solar.getByText("5×3 Ways", { exact: true })).toBeVisible();
    await expect(solar.getByText("96.00%", { exact: true })).toBeVisible();
  }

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
