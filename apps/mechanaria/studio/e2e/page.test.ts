import { expect, test } from "@playwright/test";

test("the studio's page opens", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");

  await expect(page).toHaveTitle("Mechanaria studio");
  await expect(
    page.getByRole("main", { name: "Mechanaria studio" }),
  ).toBeAttached();
  expect(errors).toEqual([]);
});
