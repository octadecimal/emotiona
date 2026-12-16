import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function openDraft(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
}

test("checks a real reel fit and restores the original strip with one undo", async ({
  page,
}) => {
  await openDraft(page);
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  const bank = page.getByRole("group", { name: "Reel bank" });
  await bank
    .getByRole("button", { name: /Reel 1, stop 1,.*wrap/u })
    .first()
    .click();
  const original = await bank
    .getByRole("button")
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("aria-label")),
    );
  await page.getByRole("button", { name: "Fit this reel" }).click();
  await expect(
    page.getByRole("heading", { name: "Fit natural odds" }),
  ).toBeVisible();
  await expect(page.getByText("Reel 1 counts", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Run comparison" }).click();
  await expect(
    page.getByRole("heading", { name: "Compare candidates" }),
  ).toBeVisible();
  await expect(page.getByText(/128 shared sampled stop tuples/u)).toBeVisible();
  await expect(page.getByText(/Reel 1 will be rebuilt/u)).toBeVisible();
  await page.getByRole("button", { name: "Apply candidate" }).click();
  await expect(page.getByText("Candidate applied to the draft.")).toBeVisible();
  await page.getByRole("button", { name: "Undo fit" }).click();
  await page.getByRole("button", { name: "Game", exact: true }).click();
  await expect(bank).toBeVisible();
  expect(
    await bank
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute("aria-label")),
      ),
  ).toEqual(original);
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeDisabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("scopes a comparison to the paytable row and can return to the same targets", async ({
  page,
}) => {
  await openDraft(page);
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await page.getByRole("button", { name: "Fit this paytable row" }).click();
  await expect(page.getByText("Cherry awards", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Run comparison" }).click();
  await expect(
    page.getByRole("heading", { name: "Compare candidates" }),
  ).toBeVisible();
  const comparison = page.getByRole("region", {
    name: "Candidate comparison",
    exact: true,
  });
  await expect(comparison.getByText("96%", { exact: true })).toBeVisible();
  const changes = page.getByRole("region", {
    name: "Candidate changes",
    exact: true,
  });
  await expect(
    changes.getByText(/Cherry · [345] matches/u).first(),
  ).toBeVisible();
  await expect(changes.getByText(/will be rebuilt/u)).toHaveCount(0);
  await page.getByRole("button", { name: "Apply candidate" }).click();
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  await expect(page.getByText("96%", { exact: true }).first()).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
