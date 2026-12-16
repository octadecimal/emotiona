import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import reference from "../../../docs/solar-ridge/reference/runs.json" with { type: "json" };
import { decodeRun, parseRunSpec } from "../src/targets/service";

function postResponse(page: Page, endpoint: "runs" | "search" | "swaps") {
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

test("asks before searching an edited run and keeps its seeds separate from the generated variant", async ({
  page,
}) => {
  const tight = reference.runs.find(({ name }) => name === "tight");
  const saved = reference.runs.find(({ name }) => name === "variant-g32");
  if (!tight || !saved)
    throw new Error("Missing Solar Ridge reference vectors");
  const fixedSource = {
    seed: reference.seed,
    budget: tight.budget,
    poolSize: reference.poolSize,
    rtpPercent: reference.rtpPercent,
    hitPercent: reference.hitPercent,
    volatility: "medium",
    quotas: { mode: "fixed", counts: reference.quotas },
    thresholds: tight.thresholds,
  };
  const searchRequests: unknown[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/v1/search" &&
      request.method() === "POST"
    )
      searchRequests.push(request.postDataJSON());
  });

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
  const originalResponse = postResponse(page, "runs");
  await generate.press("Enter");
  const original = await originalResponse;
  expect(original.status()).toBe(200);
  const { shuffledSeeds } = decodeRun(
    await original.json(),
    parseRunSpec(original.request().postDataJSON()),
  );
  const editedSeeds = shuffledSeeds.slice();
  const slot = editedSeeds.indexOf(48_293);
  expect(slot).toBeGreaterThanOrEqual(0);
  editedSeeds[slot] = 138_402;

  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  await expect(picker).toBeVisible();
  const sourceId = await picker.inputValue();
  const views = page.getByRole("navigation", { name: "Run views" });
  const overview = views.getByRole("button", { name: "Overview" });
  const playback = views.getByRole("button", { name: "Playback" });
  const buckets = views.getByRole("button", { name: "Buckets" });
  const start = page.getByRole("button", { name: "Start experiment" });
  const optimize = page.getByRole("heading", { name: "Test changed odds" });
  await buckets.press("Enter");
  await findSeed(page, "48293");
  await page
    .getByRole("button", { name: "Select retained seed 48,293" })
    .press("Enter");
  await findSeed(page, "138402");
  await page
    .getByRole("button", { name: "Select discarded seed 138,402" })
    .press("Enter");
  const swapResponse = postResponse(page, "swaps");
  await page
    .getByRole("button", { name: "Swap seeds", exact: true })
    .press("Enter");
  const swap = await swapResponse;
  expect(swap.status()).toBe(200);
  const swapResult: unknown = await swap.json();
  expect(swapResult).toMatchObject({ shuffledSeeds: editedSeeds });
  await expect(picker.getByRole("option")).toHaveText(/Run 1 · Edited/);
  await expect(picker).toHaveValue(sourceId);

  const dialog = page.getByRole("alertdialog", {
    name: "Search from the original run?",
  });
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  await overview.press("Enter");
  const overviewStart = page
    .getByRole("region", { name: "5,442 seeds short across 7 buckets" })
    .getByRole("button", { name: "Start experiment" });
  await overviewStart.press("Enter");
  await expect(cancel).toBeFocused();
  await cancel.press("Enter");
  await expect(overviewStart).toBeFocused();
  await expect(optimize).toHaveCount(0);
  expect(searchRequests).toHaveLength(0);

  await playback.press("Enter");
  await start.press("Enter");
  await expect(cancel).toBeFocused();
  await cancel.press("Escape");
  await expect(start).toBeFocused();
  await expect(optimize).toHaveCount(0);
  expect(searchRequests).toHaveLength(0);

  await overview.press("Enter");
  await overviewStart.press("Enter");
  const searchResponse = postResponse(page, "search");
  await dialog
    .getByRole("button", { name: "Use original run for search" })
    .press("Enter");
  await expect(optimize).toBeFocused();
  expect((await searchResponse).status()).toBe(200);
  expect(searchRequests).toEqual([fixedSource]);
  await views
    .getByRole("button", { name: "Back to source run" })
    .press("Enter");
  await expect(overview).toBeFocused();
  await expect(picker).toHaveValue(sourceId);
  await overviewStart.press("Enter");
  await expect(cancel).toBeFocused();
  const resumedSearch = postResponse(page, "search");
  await dialog
    .getByRole("button", { name: "Use original run for search" })
    .press("Enter");
  expect((await resumedSearch).status()).toBe(200);
  await expect(
    page.getByRole("slider", { name: "Select generation" }),
  ).toHaveValue("32");

  const variantResponse = postResponse(page, "runs");
  await page.getByRole("button", { name: "Generate variant" }).press("Enter");
  const variant = await variantResponse;
  expect(variant.status()).toBe(200);
  const variantSpec = variant.request().postDataJSON() as unknown;
  expect(variantSpec).toEqual({ ...fixedSource, thresholds: saved.thresholds });
  const variantRun = decodeRun(await variant.json(), parseRunSpec(variantSpec));
  expect(variantRun.shuffledSeeds.slice(0, 5)).toEqual(
    saved.firstFiveShuffledSeeds,
  );
  expect(variantRun.lastFillAt).toBe(101_960);
  await expect(picker.getByRole("option")).toHaveText([
    /Run 1 · Edited · 110,000 draws/,
    /Run 2 · 110,000 draws/,
  ]);
  await expect(picker).not.toHaveValue(sourceId);
  await expect(page.getByText(/Pre-swap playback/)).toHaveCount(0);
  await buckets.press("Enter");
  await expect(
    page.getByText("Swap history (0)", { exact: true }),
  ).toBeVisible();

  await picker.selectOption(sourceId);
  await page.getByText("Swap history (1)", { exact: true }).press("Enter");
  await expect(page.getByRole("list", { name: "Applied swaps" })).toContainText(
    "48,293 → 138,402",
  );
  await findSeed(page, "48293");
  await expect(
    page.getByRole("row", { name: /48,293 3 Discarded/ }),
  ).toBeFocused();
  await findSeed(page, "138402");
  await expect(
    page.getByRole("row", { name: /138,402 90,112 Retained/ }),
  ).toBeFocused();
});
