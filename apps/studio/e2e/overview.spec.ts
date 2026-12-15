import { expect, test } from "@playwright/test";
import { expectStaticLandscape } from "./landscape-assertions";

test("selects the same payout bucket from the chart and data row using the keyboard", async ({
  page,
}) => {
  await page.goto("/overview.html");
  await expect(
    page.getByRole("heading", { name: "Solar Ridge" }),
  ).toBeVisible();
  await expectStaticLandscape(page.locator(".overview-hero"));
  await expect(page.getByRole("combobox", { name: "Example run" })).toHaveValue(
    "initial",
  );
  const distribution = page.getByRole("region", {
    name: "Payout distribution",
  });
  const scale = distribution.getByRole("switch", { name: "Log scale" });
  const rare = distribution.getByRole("button", {
    name: "100×+ distribution, 0.028% candidates, 0.059% retained",
  });
  await expect(scale).toBeChecked();
  await expect(
    distribution.getByRole("button", { name: "Share" }),
  ).toHaveAttribute("aria-pressed", "true");
  await rare.press("Enter");
  await expect(rare).toBeFocused();
  const selected = distribution.getByRole("group", { name: "Selected bucket" });
  await expect(selected).toContainText("140 (0.028%)");
  await expect(selected).toContainText("59 (0.059%)");
  await expect(selected).toContainText("42.143%");
  await expect(page.getByRole("status")).toHaveText(
    "Selected 100×+ bucket for run initial.",
  );

  await distribution
    .locator("summary")
    .filter({ hasText: "Bucket data" })
    .press("Enter");
  const table = distribution.getByRole("table", { name: "Bucket data" });
  await table.getByRole("button", { name: "Select 0× bucket" }).press("Enter");
  await expect(page.getByRole("status")).toHaveText(
    "Selected 0× bucket for run initial.",
  );
  await table
    .getByRole("button", { name: "Select 100×+ bucket" })
    .press("Space");
  await expect(page.getByRole("status")).toHaveText(
    "Selected 100×+ bucket for run initial.",
  );
  await expect(rare).toHaveAttribute("aria-pressed", "true");

  await distribution.getByRole("button", { name: "Count" }).press("Enter");
  await expect(
    distribution.getByRole("button", {
      name: "100×+ distribution, 140 candidates, 59 retained",
    }),
  ).toBeVisible();
  await scale.press("Space");
  await expect(scale).not.toBeChecked();
  await expect(
    distribution.getByText("100,000", { exact: true }),
  ).toBeVisible();
});

test("shows exact shortfalls and sends recovery edits to the preview host", async ({
  page,
}) => {
  await page.goto("/overview.html");
  const runPicker = page.getByRole("combobox", { name: "Example run" });
  await runPicker.selectOption("tight");
  const tight = page.getByRole("region", {
    name: "5,442 seeds short across 7 buckets",
  });
  await expect(tight.getByRole("listitem")).toHaveCount(7);
  await expect(tight.getByText("100×+: 24")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Verification" }),
  ).toContainText("Never filled");

  await runPicker.selectOption("below-pool-budget");
  const belowPool = page.getByRole("region", {
    name: "10,000 seeds short across 9 buckets",
  });
  await expect(belowPool).toContainText("Each draw supplies at most one seed.");
  await expect(belowPool).toContainText(
    "Changing the odds cannot fill this pool.",
  );
  await belowPool.getByRole("button", { name: "Increase budget" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Increase budget requested for run below-pool-budget.",
  );
  await belowPool.getByRole("button", { name: "Reduce pool size" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Reduce pool size requested for run below-pool-budget.",
  );

  await runPicker.selectOption("variant-g32");
  await expect(
    page.getByRole("region", { name: "Verification" }),
  ).toContainText("101,960");
  await expect(
    page.getByRole("button", { name: "Increase budget" }),
  ).toHaveCount(0);
});

test("keeps charts static with reduced motion and confines wide data to its own region", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview.html");
  const distribution = page.getByRole("region", {
    name: "Payout distribution",
  });
  const bucket = distribution.getByRole("button", {
    name: /^100×\+ distribution/,
  });
  if (isMobile) {
    const chartBuckets = distribution.getByRole("button", {
      name: / distribution,/,
    });
    await expect(chartBuckets).toHaveCount(9);
    const contained = await chartBuckets.evaluateAll((buttons) =>
      buttons.every((button) => {
        const pair = button.querySelector(".overview-bar-pair");
        if (!pair) return false;
        const pairBounds = pair.getBoundingClientRect();
        const buttonBounds = button.getBoundingClientRect();
        return (
          pairBounds.left >= buttonBounds.left &&
          pairBounds.right <= buttonBounds.right
        );
      }),
    );
    expect(contained).toBe(true);
    await bucket.tap();
  } else {
    await bucket.click();
  }
  await expect(
    distribution.getByRole("group", { name: "Selected bucket" }),
  ).toBeVisible();
  await distribution
    .locator("summary")
    .filter({ hasText: "Bucket data" })
    .click();
  const data = distribution.getByRole("region", { name: "Bucket data" });
  await expect(data.getByRole("table")).toBeVisible();
  if (isMobile) {
    expect(
      await data.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      ),
    ).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );

  const convergence = page.getByRole("region", { name: "RTP convergence" });
  await expect(convergence).toContainText("Separate example history");
  await expect(convergence).toContainText("Shuffled retained sampling order");
  expect(
    await convergence.evaluate(
      (element) => element.getAnimations({ subtree: true }).length,
    ),
  ).toBe(0);
  expect(
    await distribution.evaluate(
      (element) => element.getAnimations({ subtree: true }).length,
    ),
  ).toBe(0);
});
