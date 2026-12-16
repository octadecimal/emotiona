import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { decodeRun, parseRunSpec } from "../src/targets/service";

const fingerprints = [
  "fe2c480f7114a4766a8b4680000e5b079df6ac09e05a6522da804d2ac902951f",
  "eee716cfa2e8a69c149c0ba96cef834edf02d343a909d4d3dd3af14d8be8c1c1",
  "3b0bc20c96c5e0f56bbecd5dc01d87a85a8ddf1ee020267eb407e0c58b559d6f",
] as const;

function responseFor(page: Page, endpoint: "runs" | "search" | "swaps") {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/v1/${endpoint}` &&
      response.request().method() === "POST",
  );
}

async function findSeed(page: Page, seed: string) {
  const lookup = page.getByRole("textbox", { name: "Find seed" });
  await lookup.fill(seed);
  await lookup.press("Enter");
}

test("inspects the live baseline, preserves draw replay, and verifies two swaps and undos", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/studio/0");
  await page
    .getByRole("button", { name: /Explore Solar Ridge/ })
    .press("Enter");
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeEnabled();
  const originalResponse = responseFor(page, "runs");
  await generate.press("Enter");
  const original = await originalResponse;
  expect(original.status()).toBe(200);
  const { shuffledSeeds } = decodeRun(
    await original.json(),
    parseRunSpec(original.request().postDataJSON()),
  );
  const slot = shuffledSeeds.indexOf(48_293);
  expect(slot).toBeGreaterThanOrEqual(0);

  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  await expect(picker).toBeVisible();
  const firstId = await picker.inputValue();
  await page.getByRole("button", { name: "Open bucket 100×+" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Buckets" })).toBeFocused();
  const bucket = page.getByRole("combobox", { name: "Payout bucket" });
  await expect(bucket).toHaveValue("8");
  await bucket.selectOption("0");
  await findSeed(page, "50,430");
  await expect(bucket).toHaveValue("8");
  const detail = page.getByRole("group", { name: "Selected bucket" });
  await expect(detail).toContainText("150×");
  await expect(detail).toContainText("140 (0.028%)");
  await expect(detail).toContainText("59 (0.059%)");
  await expect(detail).toContainText("42.143%");
  await expect(detail).toContainText("8.85 pp");
  await expect(
    page.getByRole("row", { name: /50,430 2,140 Retained/ }),
  ).toBeFocused();
  await expect(
    page.getByRole("region", { name: "Candidate seeds" }).getByRole("row"),
  ).toHaveCount(21);
  await page
    .getByRole("button", { name: "Replay draw for seed 50,430" })
    .press("Enter");
  const slider = page.getByRole("slider", { name: "Candidate draw" });
  await expect(slider).toHaveValue("2140");
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Buckets", exact: true })
    .press("Enter");
  await expect(bucket).toHaveValue("8");
  await expect(
    page.getByRole("button", { name: "Replay draw for seed 50,430" }),
  ).toBeVisible();

  await bucket.selectOption("0");
  const originalBucket = await detail.innerText();
  const apply = async (
    action: "Swap seeds" | "Undo last swap" | "Get original fingerprint",
    revision: 0 | 1 | 2,
  ) => {
    const response = responseFor(page, "swaps");
    await page
      .getByRole("button", { name: action, exact: true })
      .press("Enter");
    const result = await response;
    expect(result.status()).toBe(200);
    const expected = shuffledSeeds.slice();
    expected[slot] = [48_293, 138_402, 138_403][revision]!;
    expect(await result.json()).toEqual({
      shuffledSeeds: expected,
      fingerprint: fingerprints[revision],
    });
    await expect(
      page.getByText(fingerprints[revision], { exact: true }),
    ).toBeVisible();
    await expect(picker).toHaveValue(firstId);
    await expect(detail).toHaveText(originalBucket, { useInnerText: true });
  };

  await page.getByText("Swap history (0)", { exact: true }).press("Enter");
  await apply("Get original fingerprint", 0);
  for (const [retained, discarded, revision] of [
    ["48,293", "138,402", 1],
    ["138,402", "138,403", 2],
  ] as const) {
    await page
      .getByRole("button", { name: "Retained", exact: true })
      .press("Enter");
    await findSeed(page, retained);
    await page
      .getByRole("button", { name: `Select retained seed ${retained}` })
      .press("Enter");
    await page
      .getByRole("button", { name: "Discarded", exact: true })
      .press("Enter");
    await findSeed(page, discarded);
    await page
      .getByRole("button", { name: `Select discarded seed ${discarded}` })
      .press("Enter");
    await apply("Swap seeds", revision);
    await expect(picker.getByRole("option")).toHaveText(
      /Run 1 · Edited · 500,000 draws/,
    );
  }
  await findSeed(page, "138403");
  await page
    .getByRole("button", { name: "Replay draw for seed 138,403" })
    .press("Enter");
  await expect(slider).toHaveValue("90113");
  await expect(page.getByText(/Pre-swap playback/)).toBeVisible();
  await page
    .getByRole("button", { name: "Buckets", exact: true })
    .press("Enter");
  await page.getByText("Swap history (2)", { exact: true }).press("Enter");
  await apply("Undo last swap", 1);
  await expect(picker.getByRole("option")).toContainText("Edited");
  await apply("Undo last swap", 0);
  await expect(picker.getByRole("option")).toHaveText(
    "Example · Run 1 · 500,000 draws",
  );
  await expect(bucket).toHaveValue("0");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => innerWidth),
  );
});

test("restores direct search after undoing the final swap on a short run", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/studio/0");
  await page
    .getByRole("button", { name: /Explore Solar Ridge/ })
    .press("Enter");
  await page
    .getByRole("spinbutton", { name: "Candidate budget" })
    .fill("110000");
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeEnabled();
  await generate.press("Enter");

  const views = page.getByRole("navigation", { name: "Run views" });
  const overview = views.getByRole("button", { name: "Overview" });
  const playback = views.getByRole("button", { name: "Playback" });
  const buckets = views.getByRole("button", { name: "Buckets" });
  const start = page.getByRole("button", { name: "Start experiment" });
  const shortfall = page.getByRole("region", {
    name: "5,442 seeds short across 7 buckets",
  });
  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  await expect(
    page.getByRole("heading", { name: "Selection playback" }),
  ).toBeFocused();
  const sourceId = await picker.inputValue();
  await expect(start).toHaveCount(1);
  await overview.press("Enter");
  await expect(
    shortfall.getByRole("button", { name: "Start experiment" }),
  ).toBeVisible();

  await buckets.press("Enter");
  await page
    .getByRole("button", { name: "Retained", exact: true })
    .press("Enter");
  await findSeed(page, "48293");
  await page
    .getByRole("button", { name: "Select retained seed 48,293" })
    .press("Enter");
  await page
    .getByRole("button", { name: "Discarded", exact: true })
    .press("Enter");
  await findSeed(page, "138402");
  await page
    .getByRole("button", { name: "Select discarded seed 138,402" })
    .press("Enter");
  const edited = responseFor(page, "swaps");
  await page
    .getByRole("button", { name: "Swap seeds", exact: true })
    .press("Enter");
  expect((await edited).status()).toBe(200);
  await expect(picker.getByRole("option")).toHaveText(/Edited/);

  await overview.press("Enter");
  await expect(
    shortfall.getByRole("button", { name: "Start experiment" }),
  ).toBeVisible();
  await playback.press("Enter");
  await expect(page.getByText(/Pre-swap playback/)).toBeVisible();
  await expect(start).toHaveCount(1);

  await buckets.press("Enter");
  await page.getByText("Swap history (1)", { exact: true }).press("Enter");
  const undo = responseFor(page, "swaps");
  await page.getByRole("button", { name: "Undo last swap" }).press("Enter");
  expect((await undo).status()).toBe(200);
  await expect(picker.getByRole("option")).toHaveText(
    "Example · Run 1 · 110,000 draws",
  );
  await expect(picker).toHaveValue(sourceId);
  await playback.press("Enter");
  await expect(start).toHaveCount(1);
  await overview.press("Enter");
  await expect(start).toHaveCount(1);
  const search = responseFor(page, "search");
  await shortfall
    .getByRole("button", { name: "Start experiment" })
    .press("Enter");
  expect((await search).status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Test changed odds" }),
  ).toBeFocused();
  await expect(page.getByText("100,348", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to source run" }).press("Enter");
  await expect(overview).toBeFocused();
  await expect(picker).toHaveValue(sourceId);
});
