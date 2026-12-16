import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { CrossModelResult } from "../src/symbols/compare/cross-model-service";
import type { SymbolRunSpec } from "../src/symbols/types";

function responseFor(
  page: Page,
  operation: "compare" | "swaps" | "search" | "runs",
) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/v2/${operation}` &&
      response.request().method() === "POST",
  );
}

async function createGame(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/studio/0");
  await page.getByRole("button", { name: "Create your game" }).click();
  const name = page.getByRole("textbox", { name: "Game name" });
  await name.fill("Comparison workshop");
  await name.press("Enter");
}

async function generate(page: Page) {
  const button = page.getByRole("button", { name: "Generate", exact: true });
  await expect(button).toBeEnabled({ timeout: 15_000 });
  await button.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Selection playback" }),
  ).toBeVisible();
}

test("compares mixed runs in either direction at the Studio viewport width", async ({
  page,
}) => {
  test.slow();
  await createGame(page);

  const budget = page.getByRole("spinbutton", { name: "Candidate budget" });
  await budget.fill("50");
  await page.getByRole("spinbutton", { name: "Retained pool size" }).fill("4");
  await page.getByRole("spinbutton", { name: "RTP (%)" }).fill("25");
  await page.getByRole("spinbutton", { name: "Hit rate (%)" }).fill("50");
  await generate(page);
  const runPicker = page.getByRole("combobox", { name: "Run", exact: true });
  const first = await runPicker.inputValue();
  const compare = page.getByRole("button", { name: "Compare", exact: true });
  await expect(compare).toHaveCount(0);

  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Generation model" })
    .selectOption("Symbols");
  await budget.fill("0");
  await generate(page);
  const second = await runPicker.inputValue();
  await compare.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Compare runs" }),
  ).toBeFocused();
  const baseline = page.getByRole("combobox", { name: "Baseline run" });
  await expect(baseline).toHaveValue("");
  let compared = responseFor(page, "compare");
  await baseline.selectOption(first);
  let response = await compared;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON() as unknown).toMatchObject({
    active: { apiVersion: 2, swaps: [] },
    baseline: { apiVersion: 1, swaps: [] },
  });
  const summary = page.getByRole("group", { name: "Key results" });
  await expect(summary).toContainText("0 of 0 active retained seeds");
  await expect(summary).toContainText("Unavailable");
  const settings = page.getByRole("table", { name: "Run settings" });
  await expect(
    settings.getByRole("row", { name: "Model Symbols Fixed payouts" }),
  ).toBeVisible();
  await expect(
    settings.getByRole("row", { name: /Forecast method Estimated .* Exact/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Exact returns and supply" }),
  ).toBeVisible();
  const next = page.getByRole("button", { name: "Next", exact: true });
  await next.press("Enter");
  await expect(
    page.getByRole("navigation", { name: "Exact return pages" }),
  ).toContainText("11–20");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );

  await runPicker.selectOption(first);
  await expect(baseline).toHaveValue("");
  compared = responseFor(page, "compare");
  await baseline.selectOption(second);
  response = await compared;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON() as unknown).toMatchObject({
    active: { apiVersion: 1, swaps: [] },
    baseline: { apiVersion: 2, swaps: [] },
  });
  await expect(
    settings.getByRole("row", { name: "Model Fixed payouts Symbols" }),
  ).toBeVisible();
  await expect(summary).toContainText("0%");
});

test("compares an edited symbol run and defaults a generated variant to its original source", async ({
  page,
}) => {
  test.slow();
  await createGame(page);
  await page
    .getByRole("combobox", { name: "Generation model" })
    .selectOption("Symbols");
  await page.getByRole("spinbutton", { name: "Candidate budget" }).fill("200");
  await page.getByRole("spinbutton", { name: "Retained pool size" }).fill("10");
  await generate(page);
  const runPicker = page.getByRole("combobox", { name: "Run", exact: true });
  const original = await runPicker.inputValue();
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await generate(page);
  const editedId = await runPicker.inputValue();
  expect(editedId).not.toBe(original);

  const compare = page.getByRole("button", { name: "Compare", exact: true });
  const baseline = page.getByRole("combobox", { name: "Baseline run" });
  const summary = page.getByRole("group", { name: "Key results" });
  async function compareToOriginal() {
    await compare.press("Enter");
    const compared = responseFor(page, "compare");
    await baseline.selectOption(original);
    const reply = await compared;
    expect(reply.status()).toBe(200);
    const result = (await reply.json()) as CrossModelResult;
    await expect(summary).toContainText(
      `${result.sharedSeeds} of ${result.active.retained.count} active retained seeds`,
    );
    return { reply, result };
  }

  const { result: before } = await compareToOriginal();
  expect(before.sharedSeeds).toBe(before.active.retained.count);
  expect(before.active).toEqual(before.baseline);
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  const distribution = page.getByRole("region", {
    name: "Payout distribution",
  });
  await distribution
    .locator("summary")
    .filter({ hasText: /^Exact payout details$/ })
    .click();
  await distribution.getByRole("button", { name: "Open bucket 16/5×" }).click();
  await page.getByRole("button", { name: "Inspect seed 48,308" }).click();
  await page
    .getByRole("button", { name: "Select retained seed 48,308" })
    .click();
  await page.getByRole("button", { name: "Discarded", exact: true }).click();
  await page.getByRole("button", { name: "Inspect seed 48,345" }).click();
  await page
    .getByRole("button", { name: "Select discarded seed 48,345" })
    .click();
  const swapped = responseFor(page, "swaps");
  await page.getByRole("button", { name: "Swap seeds", exact: true }).click();
  expect((await swapped).status()).toBe(200);
  await expect(runPicker.locator("option:checked")).toContainText("Edited");

  const { reply, result: after } = await compareToOriginal();
  expect(reply.request().postDataJSON() as unknown).toMatchObject({
    active: {
      apiVersion: 2,
      swaps: [{ retainedSeed: 48_308, replacementSeed: 48_345 }],
    },
    baseline: { apiVersion: 2, swaps: [] },
  });
  expect(after.sharedSeeds).toBe(before.sharedSeeds - 1);
  expect(after.active.candidates).toEqual(before.active.candidates);
  expect(after.active.retained).toEqual(before.active.retained);
  expect(after.candidateRtpDelta).toBe("0/1");
  expect(after.retainedRtpDelta).toBe("0/1");

  await runPicker.selectOption(original);
  await page.getByRole("button", { name: "Playback", exact: true }).click();
  const searched = responseFor(page, "search");
  await page
    .getByRole("button", { name: "Start experiment", exact: true })
    .click();
  const search = await searched;
  expect(search.status()).toBe(200);
  const { selected } = (await search.json()) as { selected: { index: number } };
  await page
    .getByRole("combobox", { name: "Select step" })
    .selectOption(String(selected.index));
  const generated = responseFor(page, "runs");
  await page
    .getByRole("button", { name: "Generate separate variant", exact: true })
    .press("Enter");
  const variant = await generated;
  expect(variant.status()).toBe(200);
  const variantSpec = variant.request().postDataJSON() as SymbolRunSpec;
  expect(variantSpec.fitBasis).toBeDefined();
  await expect(runPicker.getByRole("option")).toHaveCount(3);
  await expect(runPicker).not.toHaveValue(original);
  await expect(runPicker).not.toHaveValue(editedId);

  const automatic = responseFor(page, "compare");
  await compare.press("Enter");
  await expect(baseline).toHaveValue(original);
  await expect(
    baseline.getByRole("option", { name: /Run 1.*Source run/, selected: true }),
  ).toBeAttached();
  await expect(
    baseline.getByRole("option", { name: /Run 2.*Edited/ }),
  ).toHaveCount(1);
  const comparison = await automatic;
  expect(comparison.status()).toBe(200);
  expect(comparison.request().postDataJSON() as unknown).toMatchObject({
    active: { spec: variantSpec, swaps: [] },
    baseline: { spec: { budget: 200, poolSize: 10 }, swaps: [] },
  });
  await expect(summary).toBeVisible();
});
