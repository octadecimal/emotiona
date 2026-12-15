import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function generate(page: Page, budget: string) {
  await page.getByRole("spinbutton", { name: "Candidate budget" }).fill(budget);
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeEnabled();
  await generate.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Selection playback" }),
  ).toBeFocused();
}

test("compares the live Solar Ridge variant to its source and switches baselines", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: /Explore Solar Ridge/ })
    .press("Enter");
  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  const compare = page
    .getByRole("navigation", { name: "Run views" })
    .getByRole("button", { name: "Compare" });
  await generate(page, "110000");
  const sourceId = await picker.inputValue();
  await expect(compare).toHaveCount(0);
  await page.getByRole("button", { name: "Edit targets" }).press("Enter");
  await generate(page, "500000");
  const initialId = await picker.inputValue();
  await picker.selectOption(sourceId);
  await page.getByRole("button", { name: "Start experiment" }).press("Enter");
  const generation = page.getByRole("slider", { name: "Select generation" });
  await expect(generation).toHaveValue("32");
  await page.getByRole("button", { name: "Generate variant" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: "Selection playback" }),
  ).toBeFocused();
  const variantId = await picker.inputValue();
  await expect(picker.getByRole("option")).toHaveCount(3);

  await compare.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Compare runs" }),
  ).toBeFocused();
  const baseline = page.getByRole("combobox", { name: "Baseline run" });
  await expect(baseline).toHaveValue(sourceId);
  await expect(
    baseline.getByRole("option", { name: /Run 1.*Source run/ }),
  ).toHaveCount(1);
  await expect(baseline.getByRole("option")).toHaveCount(2);

  const summary = page.getByRole("group", { name: "Key results" });
  await expect(summary).toContainText("Draw 101,960");
  await expect(summary).toContainText("Never filled");
  await expect(summary).toContainText("5,442 seeds short");
  await expect(summary).toContainText("Estimated draws 100,348");
  await expect(summary).toContainText("Estimated draws 196,667");
  await expect(summary).toContainText(
    "92,217 of 100,000 active retained seeds",
  );
  await expect(summary).toContainText("92.217%");
  await expect(summary).toContainText("+34.71 pp");
  const candidates = page.getByRole("table", { name: "Candidates" });
  const retained = page.getByRole("table", { name: "Retained" });
  await expect(candidates.getByRole("row", { name: /^RTP / })).toContainText(
    "108.72%",
  );
  await expect(retained.getByRole("row", { name: /^RTP / })).toContainText(
    "96.00%",
  );
  const supply = page.getByRole("table", { name: "Quotas and supply" });
  await expect(supply.getByRole("row", { name: /<1×.*-3,584/ })).toBeVisible();
  await expect(
    supply.getByRole("row", { name: /50–100×.*\+4$/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Generator odds" }),
  ).toBeVisible();

  await baseline.selectOption(initialId);
  await expect(summary).toContainText("Draw 208,421");
  await expect(summary).toContainText("+35.70 pp");
  await expect(
    page
      .getByRole("table", { name: "Changed settings" })
      .getByRole("row", { name: "Candidate budget 110,000 500,000" }),
  ).toBeVisible();
  await picker.selectOption(sourceId);
  await expect(baseline).toHaveValue("");
  await expect(summary).toHaveCount(0);
  await expect(
    page.getByText("Choose another run from this game to start comparing."),
  ).toBeVisible();
  await baseline.selectOption(variantId);
  await expect(summary).toContainText("-34.71 pp");

  await picker.selectOption(initialId);
  await page
    .getByRole("button", { name: "Buckets", exact: true })
    .press("Enter");
  const findSeed = async (seed: string) => {
    const lookup = page.getByRole("textbox", { name: "Find seed" });
    await lookup.fill(seed);
    await lookup.press("Enter");
  };
  for (const [retainedSeed, discardedSeed, revision] of [
    ["48,293", "138,402", 1],
    ["138,402", "138,403", 2],
  ] as const) {
    await page
      .getByRole("button", { name: "Retained", exact: true })
      .press("Enter");
    await findSeed(retainedSeed);
    await page
      .getByRole("button", { name: `Select retained seed ${retainedSeed}` })
      .press("Enter");
    await page
      .getByRole("button", { name: "Discarded", exact: true })
      .press("Enter");
    await findSeed(discardedSeed);
    await page
      .getByRole("button", { name: `Select discarded seed ${discardedSeed}` })
      .press("Enter");
    await page
      .getByRole("button", { name: "Swap seeds", exact: true })
      .press("Enter");
    await expect(
      page.getByText(`Swap history (${revision})`, { exact: true }),
    ).toBeVisible();
  }

  await compare.press("Enter");
  await expect(baseline).toHaveValue("");
  const response = page.waitForResponse(
    (entry) =>
      new URL(entry.url()).pathname === "/api/v1/compare" &&
      entry.request().method() === "POST",
  );
  await baseline.selectOption(variantId);
  const edited = await response;
  expect(edited.status()).toBe(200);
  expect(edited.request().postDataJSON() as unknown).toMatchObject({
    active: {
      swaps: [
        [48_293, 138_402],
        [138_402, 138_403],
      ],
    },
    baseline: { swaps: [] },
  });
  await expect(
    page.getByText(/Run 2.*Edited/).filter({ visible: true }),
  ).toBeVisible();
  await expect(summary).toContainText("Draw 208,421");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );
});
