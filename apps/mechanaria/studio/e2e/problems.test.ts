import { expect, test } from "@playwright/test";

test("Pocket Lines lists its warnings, and a cleared root until undo", async ({
  page,
}) => {
  await page.goto("/");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const rail = page.getByRole("complementary", { name: "Game structure" });
  const own = inspector.getByRole("tab", { name: "Inspector" });
  const issues = inspector.getByRole("tab", { name: /^Issues/ });
  const list = inspector.getByRole("tabpanel", { name: /^Issues/ });

  // Nothing is selected, so the inspector shows the game.
  await expect(
    inspector.getByRole("heading", { name: "Pocket Lines" }),
  ).toBeVisible();
  await expect(inspector.getByText("Every sound is used.")).toBeVisible();

  await expect(issues).toHaveAccessibleName("Issues 3");
  await issues.click();
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.getByRole("img", { name: "error" })).toHaveCount(0);
  await expect(list.getByRole("listitem")).toContainText([
    "Symbols draws in code",
    "Win highlight draws in code",
    "Counter, Balance, Bet and Win draw in code",
  ]);

  // By keyboard, to the module. The focus goes along to the tab that shows it.
  await list
    .getByRole("button", { name: "Show the module: Symbols draws in code" })
    .press("Enter");
  await expect(own).toHaveAttribute("aria-selected", "true");
  await expect(own).toBeFocused();
  await expect(
    inspector.getByRole("heading", { name: "Symbols" }),
  ).toBeVisible();

  // Choosing in the rail shows the inspector again, over the list.
  await issues.click();
  await rail.getByText("Pocket Lines", { exact: true }).click();
  await expect(own).toHaveAttribute("aria-selected", "true");

  await rail.getByRole("treeitem", { name: /^Reel set/ }).press("ArrowRight");
  await rail.getByRole("treeitem", { name: /^Reels/ }).click();
  await inspector
    .getByRole("button", { name: /^Clear/ })
    .first()
    .click();
  await expect(issues).toHaveAccessibleName("Issues 4");
  await issues.click();
  await expect(list).toContainText("Reels · root is not set");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(issues).toHaveAccessibleName("Issues 3");
  await expect(list.getByRole("listitem")).toHaveCount(3);
});
