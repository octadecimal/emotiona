import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { SymbolSearchResult } from "../src/symbols/search/types";
import type { SymbolRun, SymbolRunSpec } from "../src/symbols/types";

function responseFor(page: Page, operation: "search" | "runs" | "swaps") {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v2/" + operation &&
      response.request().method() === "POST",
  );
}

async function startSymbolRun(page: Page, budget: string, pool?: string) {
  await page.goto("/studio/0");
  await page.getByRole("button", { name: "Create your game" }).click();
  const name = page.getByRole("textbox", { name: "Game name" });
  await name.fill("Search workshop");
  await name.press("Enter");
  await page
    .getByRole("combobox", { name: "Generation model" })
    .selectOption("Symbols");
  await page.getByRole("spinbutton", { name: "Candidate budget" }).fill(budget);
  if (pool !== undefined)
    await page
      .getByRole("spinbutton", { name: "Retained pool size" })
      .fill(pool);
  const run = responseFor(page, "runs");
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  const original = await run;
  expect(original.status()).toBe(200);
  return {
    spec: original.request().postDataJSON() as SymbolRunSpec,
    run: (await original.json()) as SymbolRun,
  };
}

test("short symbol runs generate a changed finalist with the first frozen fit", async ({
  page,
}, testInfo) => {
  test.slow();
  const original = await startSymbolRun(page, "100000");
  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  const originalId = await picker.inputValue();
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  const searched = responseFor(page, "search");
  await page
    .getByRole("button", { name: "Start experiment", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Search symbol frequencies" }),
  ).toBeFocused();
  const search = await searched;
  expect(search.status()).toBe(200);
  expect(search.request().postDataJSON()).toEqual({
    ...original.spec,
    quotas: { mode: "explicit", counts: original.run.plan.quotas },
  });
  const step = page.getByRole("combobox", { name: "Select step" });
  await expect(step).toBeVisible();
  const result = (await search.json()) as SymbolSearchResult;
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  const resume = page.getByRole("button", { name: "Resume", exact: true });
  const generate = page.getByRole("button", {
    name: "Generate separate variant",
  });
  if (testInfo.project.name === "narrow-phone") {
    await expect(pause).toHaveCount(0);
    await expect(resume).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  } else {
    await expect(generate).toBeDisabled();
    await pause.press("Enter");
    await expect(resume).toBeFocused();
  }
  await expect(
    step.getByRole("option", { name: /Source weights/ }),
  ).toHaveCount(1);
  await step.selectOption("0");
  const finalist = result.finalists.find(({ estimate }) => estimate !== null);
  if (!finalist?.estimate)
    throw new Error("Expected an ordinary-supported weight change");
  await step.selectOption(String(finalist.index));
  await expect(
    page.getByRole("table", { name: "Symbol weights" }),
  ).toBeVisible();
  await expect(picker.getByRole("option")).toHaveCount(1);

  const generated = responseFor(page, "runs");
  await generate.press("Enter");
  const variant = await generated;
  expect(variant.status()).toBe(200);
  const spec = variant.request().postDataJSON() as SymbolRunSpec;
  const expectedWeights = finalist.estimate.weights;
  const changed = spec.model.symbols.filter(
    ({ id, weight }) =>
      original.spec.model.symbols.find((symbol) => symbol.id === id)?.weight !==
      weight,
  );
  expect(changed).toHaveLength(1);
  expect(
    spec.model.symbols
      .map(({ id, weight }) => ({ id, weight }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  ).toEqual(expectedWeights);
  expect(spec.fitBasis?.quotas).toEqual(original.run.plan.quotas);
  expect(((await variant.json()) as SymbolRun).plan.targetVariance).toBe(
    original.run.plan.targetVariance,
  );
  await expect(picker.getByRole("option")).toHaveCount(2);
  await expect(picker).not.toHaveValue(originalId);

  const repeated = responseFor(page, "search");
  await page
    .getByRole("button", { name: "Start experiment", exact: true })
    .press("Enter");
  await expect(step).toBeVisible();
  const secondSearch = await repeated;
  expect(secondSearch.status()).toBe(200);
  expect(secondSearch.request().postDataJSON()).toEqual(spec);
  expect(
    ((await secondSearch.json()) as SymbolSearchResult).selected.spec.fitBasis,
  ).toEqual(spec.fitBasis);
  await page.getByRole("button", { name: "Back to source run" }).press("Enter");
  await page
    .getByRole("button", { name: "Edit targets", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("spinbutton", { name: "Candidate budget" }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Edit and refit", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("spinbutton", { name: "Candidate budget" }),
  ).toBeEnabled();
  await expect(page.getByText(/using a new fit/i)).toBeVisible();
  await picker.selectOption(originalId);
  await expect(picker).toHaveValue(originalId);
});

test("an edited symbol run searches its original inputs only after confirmation", async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "reduce" });
  const searches: unknown[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/v2/search" &&
      request.method() === "POST"
    )
      searches.push(request.postDataJSON());
  });
  const original = await startSymbolRun(page, "200", "10");
  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  const sourceId = await picker.inputValue();
  const views = page.getByRole("navigation", { name: "Run views" });
  const buckets = views.getByRole("button", { name: "Buckets", exact: true });

  await buckets.press("Enter");
  const lookup = page.getByRole("textbox", { name: "Find seed" });
  await lookup.fill("48308");
  await lookup.press("Enter");
  await page
    .getByRole("button", { name: "Select retained seed 48,308" })
    .press("Enter");
  await lookup.fill("48345");
  await lookup.press("Enter");
  await page
    .getByRole("button", { name: "Select discarded seed 48,345" })
    .press("Enter");
  const swapped = responseFor(page, "swaps");
  await page
    .getByRole("button", { name: "Swap seeds", exact: true })
    .press("Enter");
  const swap = await swapped;
  expect(swap.status()).toBe(200);
  const { fingerprint } = (await swap.json()) as { fingerprint: string };
  await expect(page.getByText("Seeds swapped.", { exact: true })).toBeVisible();
  await expect(
    picker.getByRole("option", {
      name: "Run 1 · Symbols · Edited · 200 draws",
    }),
  ).toHaveCount(1);
  await expect(picker).toHaveValue(sourceId);
  const currentFingerprint = page
    .locator("p")
    .filter({ hasText: "Current fingerprint" })
    .locator("code");
  const editedHistory = page.getByText("Swap history (1)", { exact: true });
  await editedHistory.press("Enter");
  expect(fingerprint).toMatch(/^[0-9a-f]{64}$/u);
  await expect(currentFingerprint).toHaveText(fingerprint);

  await views
    .getByRole("button", { name: "Playback", exact: true })
    .press("Enter");
  const start = page.getByRole("button", {
    name: "Start experiment",
    exact: true,
  });
  const dialog = page.getByRole("alertdialog", {
    name: "Search from the original run?",
  });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  const searchHeading = page.getByRole("heading", {
    name: "Search symbol frequencies",
  });
  await start.press("Enter");
  await expect(cancel).toBeFocused();
  await cancel.press("Escape");
  await expect(start).toBeFocused();
  await expect(searchHeading).toHaveCount(0);
  await expect(picker).toHaveValue(sourceId);
  expect(searches).toHaveLength(0);

  await start.press("Enter");
  await expect(cancel).toBeFocused();
  await cancel.press("Enter");
  await expect(start).toBeFocused();
  expect(searches).toHaveLength(0);

  await start.press("Enter");
  const searched = responseFor(page, "search");
  await dialog
    .getByRole("button", { name: "Use original run for search" })
    .press("Enter");
  await expect(searchHeading).toBeFocused();
  expect((await searched).status()).toBe(200);
  expect(searches).toEqual([
    {
      ...original.spec,
      quotas: { mode: "explicit", counts: original.run.plan.quotas },
    },
  ]);
  await expect(picker).toHaveValue(sourceId);

  await page.getByRole("combobox", { name: "Select step" }).selectOption("0");
  const generated = responseFor(page, "runs");
  await page
    .getByRole("button", { name: "Generate separate variant" })
    .press("Enter");
  const variant = await generated;
  expect(variant.status()).toBe(200);
  expect(variant.request().postDataJSON()).toMatchObject({
    model: original.spec.model,
    fitBasis: { quotas: original.run.plan.quotas },
  });
  await expect(picker.getByRole("option")).toHaveText([
    "Run 1 · Symbols · Edited · 200 draws",
    "Run 2 · Symbols · 200 draws",
  ]);
  await expect(picker).not.toHaveValue(sourceId);
  await buckets.press("Enter");
  await expect(
    page.getByRole("button", { name: "Undo last swap" }),
  ).toBeDisabled();
  await page.getByText("Swap history (0)", { exact: true }).press("Enter");
  await expect(
    page.getByRole("button", { name: "Get original fingerprint" }),
  ).toBeVisible();
  await expect(currentFingerprint).toHaveCount(0);

  await picker.selectOption(sourceId);
  await buckets.press("Enter");
  await expect(
    page.getByRole("button", { name: "Undo last swap" }),
  ).toBeEnabled();
  await editedHistory.press("Enter");
  await expect(currentFingerprint).toHaveText(fingerprint);
  await lookup.fill("48345");
  await lookup.press("Enter");
  await page
    .getByRole("button", { name: "Inspect seed 48,345" })
    .press("Enter");
  await expect(
    page.getByRole("region", { name: "Seed 48,345 · 16/5×" }),
  ).toContainText("Retained in the current pool");
});
