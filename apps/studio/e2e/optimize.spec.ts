import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import reference from "../../../docs/solar-ridge/reference/runs.json" with { type: "json" };

function postResponse(page: Page, endpoint: "search" | "runs") {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/v1/${endpoint}` &&
      response.request().method() === "POST",
  );
}

async function generate(page: Page, budget: string) {
  await page.getByRole("spinbutton", { name: "Candidate budget" }).fill(budget);
  const button = page.getByRole("button", { name: "Generate", exact: true });
  await expect(button).toBeEnabled();
  await button.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Selection playback" }),
  ).toBeFocused();
}

test("tests live odds, generates the chosen generation, and preserves the source", async ({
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
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1_000));
  await page.goto("/studio/0");
  await page
    .getByRole("button", { name: /Explore Solar Ridge/ })
    .press("Enter");

  const start = page.getByRole("button", { name: "Start experiment" });
  const views = page.getByRole("navigation", { name: "Run views" });
  const overview = views.getByRole("button", { name: "Overview" });
  await generate(page, "90000");
  await expect(start).toHaveCount(0);
  await overview.press("Enter");
  await expect(start).toHaveCount(0);
  await page.getByRole("button", { name: "Edit targets" }).press("Enter");
  await generate(page, "110000");

  const picker = page.getByRole("combobox", { name: "Run" });
  const source = await picker.inputValue();
  await overview.press("Enter");
  await expect(start).toHaveCount(1);
  const shortfall = page.getByRole("region", {
    name: "5,442 seeds short across 7 buckets",
  });
  const searchResponse = postResponse(page, "search");
  await shortfall
    .getByRole("button", { name: "Start experiment" })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Test changed odds" }),
  ).toBeFocused();
  await expect(views.locator('[aria-current="page"]')).toHaveText("Optimize");
  await expect(
    views.getByRole("button", { name: "Back to source run" }),
  ).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("5,442 seeds missing.")).toBeVisible();
  const search = await searchResponse;
  expect(search.status()).toBe(200);
  expect(search.request().postDataJSON() as unknown).toEqual(fixedSource);
  await expect(
    page.getByRole("table", { name: "Candidate odds" }).getByRole("row"),
  ).toHaveCount(10);
  const generation = page.getByRole("slider", { name: "Select generation" });
  const reduced = await page.evaluate(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  if (reduced) {
    await expect(generation).toHaveValue("32");
  } else {
    await expect(generation).toHaveValue("0");
    await page.clock.runFor(780);
    await expect(generation).toHaveValue("3");
    await page.getByRole("button", { name: "Pause" }).press("Enter");
    await page.clock.runFor(520);
    await expect(generation).toHaveValue("3");
    await page.getByRole("button", { name: "Resume" }).press("Enter");
    await page.clock.runFor(260);
    await expect(generation).toHaveValue("4");
  }
  await generation.press("Home");
  await page.clock.runFor(520);
  await expect(generation).toHaveValue("0");
  const firstVariant = postResponse(page, "runs");
  await page.getByRole("button", { name: "Generate variant" }).press("Enter");
  const first = await firstVariant;
  expect(first.status()).toBe(200);
  expect(first.request().postDataJSON() as unknown).toEqual(fixedSource);
  await expect(
    page.getByRole("heading", { name: "Selection playback" }),
  ).toBeFocused();
  expect(await picker.inputValue()).not.toBe(source);

  await picker.selectOption(source);
  await start.press("Enter");
  if (!reduced)
    await page.getByRole("button", { name: "Skip to best" }).press("Enter");
  await expect(generation).toHaveValue("32");
  await expect(page.getByText("100,348", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );
  const savedVariant = postResponse(page, "runs");
  await page.getByRole("button", { name: "Generate variant" }).press("Enter");
  const final = await savedVariant;
  expect(final.status()).toBe(200);
  expect(final.request().postDataJSON() as unknown).toEqual({
    ...fixedSource,
    thresholds: saved.thresholds,
  });
  await expect(
    page.getByRole("heading", { name: "Selection playback" }),
  ).toBeFocused();
  await expect(picker.getByRole("option")).toHaveCount(4);
  const variant = await picker.inputValue();
  expect(variant).not.toBe(source);

  const draw = page.getByRole("slider", { name: "Candidate draw" });
  const skip = page.getByRole("button", { name: "Skip to end" });
  await skip.press("Enter");
  await expect(draw).toHaveValue("110000");
  await expect(page.getByRole("status")).toContainText(
    "Pool filled at draw 101,960",
  );
  await picker.selectOption(source);
  await skip.press("Enter");
  await expect(page.getByRole("status")).toContainText("5,442 seeds missing");
  await picker.selectOption(variant);
  await skip.press("Enter");
  await expect(page.getByRole("status")).toContainText(
    "Pool filled at draw 101,960",
  );
});
