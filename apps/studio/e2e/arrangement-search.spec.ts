import { expect, test } from "@playwright/test";

const path = "/src/reels/search/index.html";

test("generates and saves a variant chain only on explicit request", async ({
  page,
}) => {
  await page.goto(path);
  const history = page.getByRole("combobox", { name: "Run history" });
  const search = page.getByRole("button", { name: "Search arrangement" });
  const generate = page.getByRole("button", { name: "Generate variant" });
  const ordinary = page.getByRole("region", {
    name: "Ordinary forecast evidence",
  });

  await search.focus();
  await page.keyboard.press("Enter");
  await expect(ordinary).toContainText("128/21");
  await expect(ordinary).toContainText("64/11");
  await expect(ordinary).toContainText("Selected swap · Reel 2, stops 1 and 4");
  await expect(
    page.getByRole("region", { name: "Trial evidence" }),
  ).toContainText("4,096");
  await expect(history.getByRole("option")).toHaveCount(3);

  await generate.click();
  await expect(page.getByRole("heading", { name: "Variant 1" })).toBeVisible();
  await search.click();
  await expect(ordinary).toContainText("64/11");
  await expect(ordinary).toContainText("16/3");
  await generate.click();
  await expect(page.getByRole("heading", { name: "Variant 2" })).toBeVisible();
  await expect(history.getByRole("option")).toHaveCount(5);
  await history.selectOption({ label: "Any Pays starter" });
  await expect(
    page.getByRole("heading", { name: "Any Pays starter" }),
  ).toBeVisible();

  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
});

test("keeps edited inputs and declines to generate when ordinary evidence ties", async ({
  page,
}) => {
  await page.goto(path);
  const history = page.getByRole("combobox", { name: "Run history" });
  const search = page.getByRole("button", { name: "Search arrangement" });
  await history.selectOption({ label: "Edited Lines starter" });
  await expect(search).toBeDisabled();
  await expect(page.getByText("2 retained-seed edits")).toBeVisible();
  await page.getByRole("checkbox", { name: "Use original inputs" }).check();
  await search.click();
  await expect(
    page.getByRole("region", { name: "Ordinary forecast evidence" }),
  ).toBeVisible();
  await expect(page.getByText("2 retained-seed edits")).toBeVisible();

  await history.selectOption({ label: "No-improvement reference" });
  await search.click();
  await expect(page.getByText(/The source remains selected/u)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate variant" }),
  ).toHaveCount(0);
});
