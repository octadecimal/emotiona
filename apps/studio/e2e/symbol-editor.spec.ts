import { expect, test } from "@playwright/test";

const path = "/src/symbols/editor/index.html";
const names = ["Cherry", "Lemon", "Plum", "Bell", "Star", "Diamond"];

test("shows normalized weights with the symbol list", async ({ page }) => {
  await page.goto(path);
  await expect(
    page.getByRole("heading", { name: "Symbols", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("16.67%", { exact: true })).toHaveCount(6);
  await expect(page.getByText("25 units at 1 per line")).toBeVisible();
  const example = page.getByRole("region", { name: "Example grid" });
  await expect(
    example.getByText(/normalized return on 25 staked/),
  ).toBeVisible();
  await expect(
    example.getByText(/Line 2 · Cherry · 5 from left · 80×/),
  ).toBeVisible();
});

test("adjusts and undoes a weight by keyboard, then edits quotas without changing odds", async ({
  page,
}) => {
  await page.goto(path);
  const weight = page.getByRole("textbox", { name: "Cherry weight" });
  const candidate = page
    .locator("dl div")
    .filter({ hasText: "Candidate hits" });
  await expect(page.getByText(/Provisional sample/)).toBeVisible();
  const originalHits = await candidate.innerText();
  await weight.press("Alt+ArrowDown");
  const slider = page.getByRole("slider", { name: /Cherry weight slider/ });
  await expect(slider).toBeFocused();
  await slider.press("ArrowRight");
  await expect(weight).toHaveValue("11");
  await expect(page.getByText("18.03%", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo slider changes" }).click();
  await expect(weight).toHaveValue("10");
  await slider.press("ArrowRight");
  await slider.press("Escape");
  await expect(weight).toBeFocused();
  await expect(weight).toHaveValue("11");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(weight).toHaveValue("10");

  await weight.fill("30");
  await weight.press("Tab");
  await expect(page.getByText("37.50%", { exact: true })).toBeVisible();
  await expect(candidate).not.toHaveText(originalHits);
  await expect(page.getByText(/Illustrative sandbox plan/)).toBeVisible();
  const adjustedHits = await candidate.innerText();
  await page
    .getByRole("combobox", { name: "Counts", exact: true })
    .selectOption("explicit");
  const count = page.getByRole("textbox", {
    name: "Count for 0/1",
    exact: true,
  });
  await expect(count).toHaveValue("70000");
  await count.fill("69999");
  await expect(candidate).toHaveText(adjustedHits, { useInnerText: true });
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toBeDisabled();
  await expect(count).toHaveValue("69999");
  await count.fill("70000");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("Sandbox draft applied.")).toBeVisible();
  await weight.fill("40");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(weight).toHaveValue("30");
});

test("repairs Any Pays after resizing and restores the original Lines draft with Undo", async ({
  page,
}) => {
  await page.goto(path);
  const mode = page.getByLabel("Payout mode");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await mode.selectOption("any-pays");
  await page.getByText("Grid geometry", { exact: false }).click();
  await page.getByRole("spinbutton", { name: "Columns" }).fill("2");
  await page.getByRole("button", { name: "Resize", exact: true }).click();
  await expect(page.getByText("Grid geometry · 2×3")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Tier 3 minimum count" }),
  ).toHaveAccessibleDescription(/3 through 6/);
  for (const name of names) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByRole("button", { name: "Remove tier 3" }).click();
  }
  await expect(page.getByText("Exact sandbox enumeration.")).toBeVisible();
  await page.getByRole("textbox", { name: "Target RTP (%)" }).fill("60");
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByText(/Dormant Lines paths require repair/),
  ).toBeVisible();
  await mode.selectOption("lines");
  await expect(page.getByText(/Lines needs at least 3 columns/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toBeDisabled();
  await undo.click();
  await expect(mode).toHaveValue("any-pays");
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toBeEnabled();
  for (let step = 0; step < 9; step++) await undo.click();
  await expect(mode).toHaveValue("lines");
  await expect(page.getByText("Grid geometry · 5×3 · 25 lines")).toBeVisible();
  await expect(page.getByLabel("Direction")).toHaveValue("both");
  await page.getByRole("button", { name: "Cherry", exact: true }).click();
  await expect(page.getByRole("textbox", { name: /Tier 3 award/ })).toHaveValue(
    "80",
  );
  await expect(undo).toBeDisabled();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()?.width ?? 320);
});

test("reviews deletion in both modes and does not give a replacement inherited tiers", async ({
  page,
}) => {
  await page.goto(path);
  const mode = page.getByLabel("Payout mode");
  const name = page.getByRole("textbox", { name: "Symbol name" });
  await page
    .getByRole("button", { name: "Delete symbol", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Delete Cherry?" });
  await expect(
    dialog.getByText(/3 Lines tiers and 3 Any Pays tiers/),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Keep symbol" }).click();
  await expect(name).toHaveValue("Cherry");
  await page
    .getByRole("button", { name: "Delete symbol", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Confirm delete" }).click();
  await page.getByRole("button", { name: "Add symbol", exact: true }).click();
  await name.fill("Cherry");
  await expect(
    page.getByText("This symbol has no paying tier in Lines."),
  ).toBeVisible();
  await mode.selectOption("any-pays");
  await expect(
    page.getByText("This symbol has no paying tier in Any Pays."),
  ).toBeVisible();
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  for (let step = 0; step < 4; step++) await undo.click();
  await expect(mode).toHaveValue("lines");
  await page.getByRole("button", { name: "Cherry", exact: true }).click();
  await expect(page.getByRole("textbox", { name: /Tier 3 award/ })).toHaveValue(
    "80",
  );
  await mode.selectOption("any-pays");
  await expect(page.getByRole("textbox", { name: /Tier 3 award/ })).toHaveValue(
    "8",
  );
});

test("distinguishes unsampled quota support from proven impossible losses", async ({
  page,
}) => {
  await page.goto(path);
  await expect(page.getByText(/Illustrative sandbox plan/)).toBeVisible();
  await page
    .getByRole("combobox", { name: "Counts", exact: true })
    .selectOption("explicit");
  await page
    .getByRole("searchbox", { name: "Find payout by exact key" })
    .fill("16/5");
  const count = page.getByRole("textbox", {
    name: "Count for 16/5",
    exact: true,
  });
  await expect(count).toHaveValue("30000");
  const weight = page.getByRole("textbox", { name: "Cherry weight" });
  await weight.fill("10000");
  await weight.press("Tab");
  await expect(count).toHaveValue("30000");
  await expect(count).toHaveAccessibleDescription(/Unseen in the sample/);
  await page.getByRole("button", { name: "Reconcile keys" }).click();
  await expect(count).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Counts", exact: true })
    .selectOption("fitted");

  await page.getByLabel("Payout mode").selectOption("any-pays");
  for (const name of names) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByRole("textbox", { name: "Tier 1 minimum count" }).fill("3");
  }
  await expect(page.getByText(/Every grid pays/)).toBeVisible();
  await expect(page.getByText(/Losses are impossible/)).toBeVisible();
});

test("keeps invalid award text through review and flags descending awards", async ({
  page,
}) => {
  await page.goto(path);
  const first = page.getByRole("textbox", { name: /Tier 1 award/ });
  const second = page.getByRole("textbox", { name: /Tier 2 award/ });
  await first.fill("1,5");
  await first.press("Tab");
  await expect(first).toHaveValue("1,5");
  await first.fill("1.234");
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(first).toHaveValue("1.234");
  await expect(first).toHaveAccessibleDescription(/at most 2 decimal places/);
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toBeDisabled();
  await first.fill("20");
  await second.fill("10");
  await expect(second).toHaveAccessibleDescription(/Awards cannot decrease/);
});
