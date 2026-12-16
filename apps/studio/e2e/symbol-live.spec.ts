import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function createGame(page: Page) {
  await page.goto("/studio/0");
  await page.getByRole("button", { name: "Create your game" }).click();
  const dialog = page.getByRole("dialog");
  const name = dialog.getByRole("textbox", { name: "Game name" });
  await name.fill("Symbol workshop");
  await dialog.getByRole("button", { name: "Create game" }).click();
  await expect(
    page.getByRole("heading", { name: "Symbol workshop" }),
  ).toBeVisible();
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

function seedOrder(body: unknown) {
  if (
    !body ||
    typeof body !== "object" ||
    !("shuffledSeeds" in body) ||
    typeof body.shuffledSeeds !== "string"
  ) {
    throw new Error("Expected a packed seed order from the service.");
  }
  const bytes = Buffer.from(body.shuffledSeeds, "base64");
  expect(bytes.toString("base64")).toBe(body.shuffledSeeds);
  expect(bytes.length % 4).toBe(0);
  return Array.from({ length: bytes.length / 4 }, (_, index) =>
    bytes.readUInt32BE(index * 4),
  );
}

function payoutIndex(body: unknown, key: string) {
  if (
    !body ||
    typeof body !== "object" ||
    !("keys" in body) ||
    !Array.isArray(body.keys)
  ) {
    throw new Error("Expected an exact key table from the service.");
  }
  const index = body.keys.findIndex((value: unknown) => value === key);
  expect(index).toBeGreaterThanOrEqual(0);
  return index;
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
      name: /Compare/,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Checks", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Buckets", exact: true }),
  ).toBeVisible();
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
  ).toContainText("Active run Run 5 · Fixed payouts · 51 draws");
  const baseline = page.getByRole("combobox", { name: "Baseline run" });
  await expect(
    baseline.getByRole("option", { name: "Run 4 · Fixed payouts · 50 draws" }),
  ).toHaveCount(1);
  await expect(baseline.getByRole("option", { name: /Symbols/ })).toHaveCount(
    3,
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

test("inspects matching Lines, swaps a different pattern, replays, and undoes", async ({
  page,
}) => {
  test.slow();
  await createGame(page);
  await generationModel(page).selectOption("Symbols");
  await budget(page).fill("200");
  await page.getByRole("spinbutton", { name: "Retained pool size" }).fill("10");
  const responseFor = (operation: "runs" | "swaps") =>
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/v2/${operation}` &&
        response.request().method() === "POST",
    );
  const originalResponse = responseFor("runs");
  await generate(page);
  const original = await originalResponse;
  expect(original.status()).toBe(200);
  const originalBody: unknown = await original.json();
  const originalOrder = seedOrder(originalBody);
  const slot = originalOrder.indexOf(48_308);
  expect(slot).toBeGreaterThanOrEqual(0);
  expect(originalOrder.includes(48_345)).toBe(false);
  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  const id = await picker.inputValue();
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  const distribution = page.getByRole("region", {
    name: "Payout distribution",
  });
  await distribution
    .locator("summary")
    .filter({ hasText: /^Exact payout details$/ })
    .click();
  await distribution.getByRole("button", { name: "Open bucket 16/5×" }).click();
  const selected = page.getByRole("group", { name: "Selected bucket" });
  const metrics = await selected.innerText();
  await expect(
    page.getByRole("combobox", { name: "Exact payout" }),
  ).toHaveValue(String(payoutIndex(originalBody, "16/5")));
  await page.getByRole("button", { name: "Inspect seed 48,308" }).click();
  const first = page.getByRole("region", { name: "Seed 48,308 · 16/5×" });
  await expect(first.getByRole("table", { name: "Draw grid" })).toBeVisible();
  await expect(first.getByRole("cell", { name: /winning cell/ })).toHaveCount(
    6,
  );
  const pageFitsViewport = () =>
    page.evaluate(() => {
      const { scrollWidth, clientWidth } = document.documentElement;
      return scrollWidth <= clientWidth;
    });
  expect(await pageFitsViewport()).toBe(true);
  await expect(
    first.getByRole("list", { name: "Winning components" }),
  ).toContainText("Path 2 from the right");
  await expect(
    first.getByRole("list", { name: "Winning components" }),
  ).toContainText("20 stakes");
  await page
    .getByRole("button", { name: "Select retained seed 48,308" })
    .click();
  await page.getByRole("button", { name: "Discarded", exact: true }).click();
  await page.getByRole("button", { name: "Inspect seed 48,345" }).click();
  const replacement = page.getByRole("region", { name: "Seed 48,345 · 16/5×" });
  await expect(replacement).toContainText("already full");
  await expect(
    replacement.getByRole("list", { name: "Winning components" }),
  ).toContainText("Path 5 from the right");
  await page
    .getByRole("button", { name: "Select discarded seed 48,345" })
    .click();

  async function edit(action: string, replacementSeed: number) {
    const requested = responseFor("swaps");
    await page.getByRole("button", { name: action, exact: true }).click();
    const reply = await requested;
    expect(reply.status()).toBe(200);
    const body: unknown = await reply.json();
    const expected = [...originalOrder];
    expected[slot] = replacementSeed;
    expect(seedOrder(body)).toEqual(expected);
    await expect(picker).toHaveValue(id);
    await expect(selected).toHaveText(metrics, { useInnerText: true });
  }
  await edit("Swap seeds", 48_345);
  await expect(picker.getByRole("option", { name: /Edited/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Retained", exact: true }).click();
  await page
    .getByRole("button", { name: "Replay draw for seed 48,345" })
    .click();
  await expect(
    page.getByRole("slider", { name: "Candidate draw" }),
  ).toHaveValue("55");
  await expect(page.getByText(/Pre-swap playback/)).toBeVisible();
  await expect(page.getByText("Discarded · 16/5× full")).toBeVisible();
  await page.getByRole("button", { name: "Inspect seed 48,345" }).click();
  await expect(replacement).toContainText("Retained in the current pool");
  await edit("Undo last swap", 48_308);
  await expect(picker.getByRole("option", { name: /Edited/ })).toHaveCount(0);
  await expect(replacement).toContainText("already full");

  expect(await pageFitsViewport()).toBe(true);
});
