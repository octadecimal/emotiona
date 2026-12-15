import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function createGame(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Create your game" }).click();
  const name = page.getByRole("textbox", { name: "Game name" });
  await name.fill("Symbol workshop");
  await name.press("Enter");
}

function budget(page: Page) {
  return page.getByRole("spinbutton", { name: "Candidate budget" });
}

function generationModel(page: Page) {
  return page.getByRole("combobox", { name: "Generation model" });
}

function editTargets(page: Page) {
  return page
    .getByRole("button", { name: "Edit targets", exact: true })
    .click();
}

async function generate(page: Page) {
  const button = page.getByRole("button", { name: "Generate", exact: true });
  await expect(button).toBeEnabled({ timeout: 15_000 });
  await button.click();
  await expect(
    page.getByRole("heading", { name: "Selection playback" }),
  ).toBeVisible({ timeout: 15_000 });
}

test("runs both symbol modes and reopens the right snapshots in a mixed workspace", async ({
  page,
}) => {
  test.slow();
  await createGame(page);
  await expect(generationModel(page)).toHaveValue("Fixed payouts");
  await budget(page).fill("50");
  const planned = page.waitForRequest((request) =>
    request.url().endsWith("/api/v2/plan"),
  );
  await generationModel(page).selectOption("Symbols");
  await expect(page.getByText("Symbol starter", { exact: true })).toBeVisible();
  await expect(page.getByText("Estimated plan", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: "Generate" })).toBeEnabled();
  const startingPlan = await planned;
  const generated = page.waitForRequest((request) =>
    request.url().endsWith("/api/v2/runs"),
  );
  await generate(page);
  expect((await generated).postData()).toBe(startingPlan.postData());

  await page.getByRole("button", { name: "Skip to end" }).click();
  await expect(
    page.getByRole("button", { name: "Draw 2 RTP traces diverge" }),
  ).toBeVisible();
  await expect(page.getByText(/Pool filled at draw 482,778/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start experiment", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: /Compare|Checks|Buckets/,
    }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(
    page.getByText("Shuffled retained sampling order"),
  ).toBeVisible();
  await page
    .locator("summary")
    .filter({ hasText: /^Convergence data$/ })
    .click();
  await expect(
    page
      .getByRole("table", { name: "Convergence data" })
      .getByRole("row", { name: /100,000 .*96.00%/ }),
  ).toBeVisible();

  await editTargets(page);
  await budget(page).fill("0");
  const forecasted = page.waitForRequest((request) =>
    request.url().endsWith("/api/v2/forecast"),
  );
  await page.getByRole("button", { name: "Configure symbols" }).click();
  const editor = page.getByRole("dialog", { name: "Configure symbols" });
  const forecastBody = (await forecasted).postDataJSON() as Record<
    string,
    unknown
  >;
  expect(Object.keys(forecastBody).sort()).toEqual(["model", "versions"]);
  await editor
    .getByRole("combobox", { name: "Payout mode" })
    .selectOption("any-pays");
  await editor.getByRole("button", { name: "Review", exact: true }).click();
  await expect(
    editor.getByRole("button", { name: "Apply", exact: true }),
  ).toBeEnabled({ timeout: 15_000 });
  await editor.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("Projected plan", { exact: true })).toBeVisible();
  await generate(page);
  await expect(
    page.getByRole("slider", { name: "Candidate draw" }),
  ).toBeDisabled();
  await expect(
    page.getByText("Budget exhausted · 100,000 seeds missing.", {
      exact: false,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Review shortfall and edit targets" })
    .click();
  await expect(budget(page)).toBeFocused();
  await budget(page).fill("1");
  await generate(page);
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Start experiment", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Reduce pool size" }).click();
  await expect(
    page.getByRole("spinbutton", { name: "Retained pool size" }),
  ).toBeFocused();

  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  await picker.selectOption({ label: "Run 1 · Symbols · 500,000 draws" });
  await editTargets(page);
  await expect(budget(page)).toHaveValue("500000");
  await generationModel(page).selectOption("Fixed payouts");
  await expect(budget(page)).toHaveValue("50");
  await generationModel(page).selectOption("Symbols");
  await expect(budget(page)).toHaveValue("500000");

  await generationModel(page).selectOption("Fixed payouts");
  await page.getByRole("spinbutton", { name: "Retained pool size" }).fill("4");
  await page.getByRole("spinbutton", { name: "RTP (%)" }).fill("25");
  await page.getByRole("spinbutton", { name: "Hit rate (%)" }).fill("50");
  await generate(page);
  await editTargets(page);
  await budget(page).fill("51");
  await generate(page);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Compare runs" }),
  ).toContainText("Active run Run 5 · 51 draws");
  const baseline = page.getByRole("combobox", { name: "Baseline run" });
  await expect(
    baseline.getByRole("option", { name: "Run 4 · 50 draws" }),
  ).toHaveCount(1);
  await expect(baseline.getByRole("option", { name: /Symbols/ })).toHaveCount(
    0,
  );

  await picker.selectOption({ label: "Run 2 · Symbols · 0 draws" });
  await editTargets(page);
  await expect(budget(page)).toHaveValue("0");
  await expect(page.getByText(/Any Pays · 5×3/)).toBeVisible();
  await picker.selectOption({ label: "Run 4 · 50 draws" });
  await editTargets(page);
  await expect(budget(page)).toHaveValue("50");
  await expect(generationModel(page)).toHaveValue("Fixed payouts");
});

test("Escape closes symbol deletion before leaving the editor", async ({
  page,
}) => {
  await createGame(page);
  await generationModel(page).selectOption("Symbols");
  const configure = page.getByRole("button", { name: "Configure symbols" });
  await configure.click();
  const deleteSymbol = page.getByRole("button", {
    name: "Delete symbol",
    exact: true,
  });
  await deleteSymbol.click();
  await expect(page.getByRole("button", { name: "Keep symbol" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Keep symbol" })).toHaveCount(
    0,
  );
  await expect(deleteSymbol).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(configure).toBeFocused();
});
