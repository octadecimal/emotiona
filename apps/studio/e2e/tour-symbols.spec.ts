import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("teaches the Symbols study without a personal workspace and resets on exit", async ({
  page,
  isMobile,
}) => {
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) {
      apiRequests.push(request.url());
    }
  });
  await page.goto("/tour-symbols.html");

  const controls = page.getByRole("navigation", {
    name: "Symbols tour controls",
  });
  const scene = page.getByRole("region", {
    name: "Midnight Valley Symbols sample",
  });
  async function navigate(label: string) {
    const button = controls.getByRole("button", { name: label, exact: true });
    await expect(button).toBeEnabled();
    if (isMobile) await button.tap();
    else await button.press("Enter");
  }
  async function checkCard(title: string, progress: number) {
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeFocused();
    await expect(controls.locator("..")).toContainText(`${progress} of 4`);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(await page.evaluate(() => window.innerWidth));
  }

  await checkCard("Give Midnight Valley a symbol grid", 1);
  const settings = scene.getByRole("region", { name: "Configure symbols" });
  await expect(settings).toContainText("3 columns × 2 rows · 2 lines");
  await expect(
    settings.getByRole("row", { name: "Cherry 10 24× per line" }),
  ).toBeVisible();
  await expect(
    settings.getByRole("row", { name: "Lemon 10 20× per line" }),
  ).toBeVisible();
  await settings.getByText("Explore editor controls").click();
  const weight = settings.getByRole("textbox", {
    name: "Cherry weight",
    exact: true,
  });
  await weight.fill("13");
  await weight.press("Tab");
  await expect(weight).toHaveValue("13");
  await expect(
    settings.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  const restart = page.getByRole("button", { name: "Restart tour" });
  await expect(restart).toBeFocused();
  await expect(scene).toBeEmpty();
  await restart.click();
  await checkCard("Give Midnight Valley a symbol grid", 1);
  await settings.getByText("Explore editor controls").click();
  await expect(weight).toHaveValue("10");

  await navigate("See Lines");
  await checkCard("See two ways to win", 2);
  const grid = scene.getByRole("group", { name: "3 columns by 2 rows" });
  const symbols = grid.locator(":scope > span > [aria-hidden='true']");
  const originalGrid = await symbols.allTextContents();
  expect(originalGrid).toHaveLength(6);
  await expect(grid.locator(".symbol-win")).toHaveCount(3);
  await expect(
    scene.getByText("Line 1 · Lemon · 3 matches · 20× · R2C1, R1C2, R1C3"),
  ).toBeVisible();
  await expect(
    scene.getByText("10× normalized return on 2 staked"),
  ).toBeVisible();

  await navigate("Switch to Any Pays");
  await checkCard("Count matches anywhere", 2);
  expect(await symbols.allTextContents()).toEqual(originalGrid);
  await expect(grid.locator(".symbol-win")).toHaveCount(4);
  await expect(
    scene.getByText(
      "Any Pays · Lemon · 4 matches · 20× · R1C2, R1C3, R2C1, R2C3",
    ),
  ).toBeVisible();
  await expect(
    scene.getByText("20× normalized return on 1 staked"),
  ).toBeVisible();
  await navigate("Back");
  await expect(grid.locator(".symbol-win")).toHaveCount(3);
  await navigate("Switch to Any Pays");

  await navigate("Read the forecast");
  await checkCard("Read the forecast, then generate", 3);
  const forecast = scene.getByRole("region", { name: "Expected payout odds" });
  await expect(forecast).toContainText(
    "Exact. The table includes all possible payouts.",
  );
  await expect(
    forecast.getByText("Estimated draws", { exact: true }),
  ).toBeVisible();
  await expect(
    forecast.getByText("334 · 12× limiting", { exact: true }),
  ).toBeVisible();
  await expect(
    forecast.getByRole("list", { name: "Payout keys" }),
  ).toContainText("14 fitted");
  await expect(
    forecast.getByRole("listitem").filter({ hasText: /12×/u }),
  ).toContainText("3 fitted");

  await navigate("Inspect a generated seed");
  await checkCard("Read the generated award", 3);
  await expect(
    scene.getByRole("heading", { name: "Seed 48,362 · 10×" }),
  ).toBeVisible();
  await expect(
    scene
      .getByRole("table", { name: "Draw grid" })
      .getByRole("cell", { name: /winning cell/u }),
  ).toHaveCount(3);
  await expect(
    scene.getByRole("list", { name: "Winning components" }),
  ).toContainText(
    "Lemon · Path 1 from the left · 3 matched, threshold 3 · 20 stakes",
  );
  await expect(scene).toContainText("Retained in the current pool.");

  await navigate("Test a new set of weights");
  await checkCard("Improve the symbol version", 4);
  const comparison = scene.getByRole("group", { name: "Key results" });
  await expect(scene).toContainText(
    "Cherry weight 10 → 11 · Same payout quotas",
  );
  await expect(scene).toContainText("Estimated draws 334 → 265");
  await expect(
    comparison.getByText("3 seeds short", { exact: true }),
  ).toHaveCount(2);
  await expect(
    scene
      .getByRole("table", { name: "Retained" })
      .getByRole("row", { name: "Count 17 17 0" }),
  ).toBeVisible();

  await navigate("See fixed payouts");
  await checkCard("Compare actual payouts", 4);
  await expect(comparison).toContainText("Draw 72");
  await expect(comparison).toContainText("All quotas filled");
  await expect(
    scene
      .getByRole("table", { name: "Run settings" })
      .getByRole("row", { name: "Model Symbols Fixed payouts" }),
  ).toBeVisible();
  await expect(
    scene
      .getByRole("table", { name: "Retained" })
      .getByRole("row", { name: /RTP 176\.47% 142\.50%/u }),
  ).toBeVisible();
  await navigate("Finish");
  await expect(restart).toBeFocused();
  await expect(scene).toBeEmpty();

  expect(apiRequests).toEqual([]);
  expect(await page.context().storageState({ indexedDB: true })).toEqual({
    cookies: [],
    origins: [],
  });
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});
