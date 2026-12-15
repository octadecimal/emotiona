import { expect, test } from "@playwright/test";
import { backTo, card, next, show, stepButton } from "./tour-steps";

test.describe("recorded preview", () => {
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
      await expect(controls.locator("..")).toContainText(`${progress} of 5`);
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

    await navigate("Restore Lines");
    await checkCard("Read the forecast, then generate", 3);
    const forecast = scene.getByRole("region", {
      name: "Expected payout odds",
    });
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

    await navigate("Generate Lines run");
    await checkCard("Open a kept seed", 3);
    await expect(scene).toContainText("17 of 20 kept in 100 draws");
    await navigate("Open seed 48,362");
    await checkCard("Test a higher weight", 4);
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

    await navigate("Raise Cherry to 11");
    await checkCard("Generate with the higher weight", 4);
    await expect(
      scene.getByRole("region", { name: "Variant forecast" }),
    ).toContainText("265");
    await navigate("Generate variant");
    await checkCard("Compare the two Lines runs", 5);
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

    await navigate("Switch to Fixed Payouts");
    await checkCard("Compare actual payouts", 5);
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
});

test("guides the recorded Symbols actions and restores inputs on retry and exit", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: /Explore Solar Ridge/ })
    .press("Enter");
  const launcher = page.getByRole("button", {
    name: "Guided tour",
    exact: true,
  });
  async function launch() {
    await launcher.press("Enter");
    await page
      .getByRole("menuitem", { name: "4. Symbols", exact: true })
      .press("Enter");
    await show(page, "symbols-configure");
  }
  const scene = page.locator(".symbols-tour-scene");
  const grid = scene.locator(".symbol-example-grid");
  const cells = grid.locator(":scope > span > [aria-hidden='true']");
  const scoring = card(page).getByRole("combobox", { name: "Scoring rule" });
  const cherry = card(page).getByRole("combobox", { name: "Cherry weight" });
  const baseline = card(page).getByRole("combobox", {
    name: "Comparison baseline",
  });

  async function act(label: string) {
    const button = stepButton(page, label);
    await expect(button).toBeFocused();
    await expect(button).toBeInViewport({ ratio: 1 });
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    if (isMobile) await button.tap();
    else await button.press("Enter");
  }

  await launch();
  await expect(card(page)).toContainText("Section 4 of 6 · Symbols");
  await expect(card(page)).toContainText("1 of 9");
  await expect(stepButton(page, "Back")).toHaveCount(0);
  await next(page, "symbols-rules");
  await expect(scoring).toBeFocused();
  await expect(scoring).toBeInViewport({ ratio: 1 });
  expect((await scoring.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await expect(scoring.getByRole("option")).toHaveText(["Lines", "Any Pays"]);
  await expect(grid.locator(".symbol-win")).toHaveCount(3);
  await expect(scene).toContainText(
    "Line 1 · Lemon · 3 matches · 20× · R2C1, R1C2, R1C3",
  );
  await expect(scene).toContainText("10× normalized return on 2 staked");
  const originalCells = await cells.allTextContents();

  await stepButton(page, "Skip this exercise").press("Enter");
  await show(page, "symbols-rules", 1);
  await expect(card(page)).toContainText("Example. Four lemons");
  await expect(
    page.locator(".guided-sample .sr-only[role='status']"),
  ).toContainText("Example. Four lemons");
  await expect(scoring).toHaveValue("Any Pays");
  await expect(grid.locator(".symbol-win")).toHaveCount(4);
  expect(await cells.allTextContents()).toEqual(originalCells);
  await expect(scene).toContainText(
    "Any Pays · Lemon · 4 matches · 20× · R1C2, R1C3, R2C1, R2C3",
  );
  await expect(scene).toContainText("20× normalized return on 1 staked");

  await backTo(page, "symbols-rules");
  await expect(stepButton(page, "Next")).toBeFocused();
  await expect(grid.locator(".symbol-win")).toHaveCount(4);
  await stepButton(page, "Try again").press("Enter");
  await expect(scoring).toBeFocused();
  await expect(scoring).toHaveValue("Lines");
  await expect(grid.locator(".symbol-win")).toHaveCount(3);
  await scoring.selectOption("Any Pays");
  await show(page, "symbols-rules", 1);
  await expect(card(page)).toContainText("Four lemons pay 20 credits");
  await expect(card(page)).not.toContainText("Example.");
  await scoring.selectOption("Lines");
  await show(page, "symbols-forecast");
  await expect(scene).toContainText("334 · 12× limiting");
  await act("Generate Lines run");
  await show(page, "symbols-forecast", 1);
  await expect(
    scene.locator("[data-symbol-tour-target='source-run']"),
  ).toContainText("17 of 20 kept in 100 draws");
  await act("Open seed 48,362");
  await show(page, "symbols-weight");
  await expect(
    scene.getByText("Seed 48,362 · 10×", { exact: true }),
  ).toBeVisible();
  await expect(
    scene.locator("[aria-label='Winning components']"),
  ).toContainText(
    "Lemon · Path 1 from the left · 3 matched, threshold 3 · 20 stakes",
  );
  await expect(cherry).toBeFocused();
  await expect(cherry.getByRole("option")).toHaveText(["10", "11"]);
  await cherry.selectOption("11");
  await show(page, "symbols-weight", 1);
  await expect(scene).toContainText("265 · 12× limiting");
  await expect(
    scene.locator("[aria-label='Unchanged payout quotas'] li"),
  ).toHaveText([
    "0× · 14 planned",
    "10× · 3 planned",
    "12× · 3 planned",
    "20× · 0 planned",
    "24× · 0 planned",
  ]);
  await act("Generate variant");
  await show(page, "symbols-compare");
  const sourceCompare = scene.locator(
    "[data-symbol-tour-target='compare-symbols']",
  );
  await expect(sourceCompare).toHaveAttribute(
    "data-tour-baseline-run-id",
    "source",
  );
  await expect(
    sourceCompare
      .getByRole("table", { name: "Retained", includeHidden: true })
      .getByRole("row", { name: "Count 17 17 0", includeHidden: true }),
  ).toBeVisible();
  await expect(baseline).toBeFocused();
  await expect(baseline.getByRole("option")).toHaveText([
    "Source Lines run",
    "Fixed Payouts",
  ]);
  await baseline.selectOption("Fixed Payouts");
  await show(page, "symbols-compare", 1);
  const fixedCompare = scene.locator(
    "[data-symbol-tour-target='compare-fixed']",
  );
  await expect(fixedCompare).toHaveAttribute(
    "data-tour-active-run-id",
    "variant",
  );
  await expect(fixedCompare).toHaveAttribute(
    "data-tour-baseline-run-id",
    "fixed",
  );
  await expect(
    fixedCompare.locator("[aria-label='Key results']"),
  ).toContainText("Draw 72");
  await expect(
    fixedCompare
      .getByRole("table", { name: "Run settings", includeHidden: true })
      .getByRole("row", {
        name: "Model Symbols Fixed payouts",
        includeHidden: true,
      }),
  ).toBeVisible();
  await expect(card(page)).toContainText("9 of 9");

  await backTo(page, "symbols-compare");
  await expect(fixedCompare).toBeVisible();
  await stepButton(page, "Try again").press("Enter");
  await expect(baseline).toHaveValue("Source Lines run");
  await expect(sourceCompare).toBeVisible();
  await stepButton(page, "Skip this exercise").press("Enter");
  await show(page, "symbols-compare", 1);
  await expect(card(page)).toContainText(
    "Example. Fixed Payouts kept 20 of 20.",
  );
  await act("Finish");
  await expect(launcher).toBeFocused();
  await launch();
  await expect(
    scene.locator("tr").filter({ hasText: /Cherry\s*10\s*24× per line/u }),
  ).toBeVisible();
  await next(page, "symbols-rules");
  await expect(scoring).toHaveValue("Lines");
  await expect(card(page)).not.toContainText("Example.");
  await scoring.selectOption("Any Pays");
  await show(page, "symbols-rules", 1);
  await scoring.selectOption("Lines");
  await show(page, "symbols-forecast");
  await act("Generate Lines run");
  await show(page, "symbols-forecast", 1);
  await act("Open seed 48,362");
  await show(page, "symbols-weight");
  await expect(cherry).toHaveValue("10");
  await expect(scene.locator("[data-symbol-tour-target='seed']")).toContainText(
    "Cherry weight 10",
  );
  await expect(
    scene.locator("[data-symbol-tour-target='variant-forecast']"),
  ).toHaveCount(0);
  await expect(stepButton(page, "Try again")).toHaveCount(0);
  await expect(card(page)).not.toContainText("Example.");
  await cherry.selectOption("11");
  await show(page, "symbols-weight", 1);
  await act("Generate variant");
  await show(page, "symbols-compare");
  await expect(baseline).toHaveValue("Source Lines run");
  await expect(sourceCompare).toBeVisible();
  await expect(fixedCompare).toHaveCount(0);
  await expect(stepButton(page, "Try again")).toHaveCount(0);
});
