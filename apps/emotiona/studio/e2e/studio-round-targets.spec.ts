import { expect, test } from "@playwright/test";
import { isPhoneViewport } from "./studio-panels";
import { expectCappedRows, expectNoPageScroll, rect } from "./wide-layout";

test("reconciles complete-round feature targets and keeps overlapping tags as filters", async ({
  page,
}) => {
  await page.goto("/?studio-preview=targets");
  await page.getByRole("button", { name: "Quick start", exact: true }).click();
  const tools = page.getByRole("button", { name: "Tools", exact: true });
  const menu = page.getByRole("dialog", { name: "Targets tools" });
  await tools.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(tools).toBeFocused();
  await tools.click();
  await page
    .getByRole("button", { name: "Free Spins example", exact: true })
    .click();
  const partitions = page.getByRole("dialog", { name: "Free Spins example" });
  await partitions.getByRole("button", { name: "Replay seeds" }).click();
  await expect(
    partitions.getByText("3 complete rounds. 0 interrupted and excluded."),
  ).toBeVisible();

  await partitions.getByRole("button", { name: "Try 1 in 150" }).click();
  await expect(partitions.getByText(/reconcile exactly/)).toBeVisible();
  const metrics = partitions.locator(
    'dl[aria-label="Complete-round metrics"] dd',
  );
  const rareVisit = [
    "1.333333",
    "25",
    "0.666667%",
    "37.5×",
    "0.006667",
    "10.332322",
  ];
  await expect(metrics).toHaveText(rareVisit);
  const summary = (text: string | RegExp) =>
    partitions.locator("summary").filter({ hasText: text });
  const payout = summary("39.5× payout");
  const payoutBranch = payout.locator("..");
  await payout.click();
  await payoutBranch
    .locator("summary")
    .filter({ hasText: "Base and Free Spins wins" })
    .click();
  await payoutBranch
    .locator("summary")
    .filter({ hasText: "Pattern 1 · 1 seed" })
    .click();
  await partitions.getByText("Seed 3", { exact: true }).click();
  await expect(
    partitions.getByText("Base 2× · Free Spins 37.5× · 1 visit · 1 extension"),
  ).toBeVisible();

  await partitions.getByText("Filter by overlapping tags").click();
  await partitions
    .getByRole("checkbox", { name: "Symbol · a", exact: true })
    .check();
  await partitions
    .getByRole("checkbox", { name: "Symbol · star", exact: true })
    .check();
  await expect(summary(/^0× payout/u)).toHaveCount(0);
  await expect(summary("39.5× payout")).toContainText("0.666667% chance");
  await expect(metrics).toHaveText(rareVisit);

  await partitions
    .getByRole("button", { name: "Add target", exact: true })
    .click();
  await partitions
    .getByLabel("Target scope")
    .selectOption({ label: "At or above a payout (tail)" });
  await partitions.getByLabel("At least (× wager)").fill("39.5");
  await partitions.getByLabel("Comparison").selectOption({ label: "At least" });
  await partitions.getByLabel("Target value").fill("1");
  await partitions
    .getByRole("button", { name: "Add target", exact: true })
    .last()
    .click();
  await expect(
    partitions.getByText(/No allocation on these complete seeds/),
  ).toBeVisible();
  await expect(
    partitions.getByText("Showing the last feasible weights."),
  ).toBeVisible();
  await partitions.getByRole("button", { name: "Undo round targets" }).click();
  await expect(partitions.getByText(/reconcile exactly/)).toBeVisible();
  await partitions.getByRole("button", { name: "Redo round targets" }).click();
  await expect(
    partitions.getByText(/No allocation on these complete seeds/),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);

  await partitions.getByLabel("Seeds", { exact: true }).fill("0, 3");
  await partitions.getByLabel("Step limit").fill("30");
  await expect(
    partitions.getByText("Showing replays at a 4,096-step limit."),
  ).toHaveCount(0);
  await expect(metrics).toHaveCount(0);
  await partitions.getByRole("button", { name: "Replay seeds" }).click();
  await expect(
    partitions.getByText("1 complete round. 1 interrupted and excluded."),
  ).toBeVisible();
  await expect(
    partitions.getByText("Showing replays at a 30-step limit."),
  ).toBeVisible();
  await expect(summary("39.5× payout")).toHaveCount(0);
  await expect(metrics).toHaveText(["0", "0", "0%", "—", "0", "0"]);

  await page.route("**/api/studio/seeded-round", (route) =>
    route.fulfill({
      status: 500,
      json: { error: { code: "response_too_large" } },
    }),
  );
  await partitions.getByLabel("Seeds", { exact: true }).fill("3");
  await partitions.getByRole("button", { name: "Replay seeds" }).click();
  await expect(
    partitions.getByText(
      "1 oversized replays exceeded the response limit and were excluded.",
    ),
  ).toBeVisible();
  await expect(
    partitions.getByText("0 complete rounds. 0 interrupted and excluded."),
  ).toBeVisible();
  await partitions.getByRole("button", { name: "Close example" }).click();
  await expect(
    page.getByRole("button", { name: "Tools", exact: true }),
  ).toBeFocused();
  await expect(page.locator('dl[aria-label="Planned totals"]')).toContainText(
    "96%",
  );
});

test("stops the Feature contributions panels at 1100px on wide desktops", async ({
  page,
}) => {
  await page.goto("/?studio-preview=targets");
  await page
    .getByRole("button", { name: "Start Orchard Free Spins", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Targets", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Feature contributions", exact: true })
    .first()
    .click();
  await expectCappedRows(page, page.locator(".studio-feature-panel"));
  await expectCappedRows(page, page.locator(".studio-round-targets"));
  await expectCappedRows(page, page.locator(".studio-round-check"));
  if (isPhoneViewport(page)) {
    await expectNoPageScroll(page);
    return;
  }
  // The totals keep the full width.
  await page.setViewportSize({ width: 1920, height: 1080 });
  expect(
    (await rect(page.locator(".studio-feature-vitals"))).width,
  ).toBeGreaterThan(1100);
});
