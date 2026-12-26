import { expect, test } from "@playwright/test";

test("selecting Reels reveals its root in the scene tree and preview", async ({
  page,
}) => {
  await page.goto("/");
  const modules = page.getByRole("tree", { name: "Module graph" });
  const scenes = page.getByRole("tree", { name: "Scene graph" });
  const reelSet = modules.getByRole("treeitem", { name: /^Reel set/ });
  await expect(reelSet).toBeVisible();
  await reelSet.press("ArrowRight");
  await modules.getByRole("treeitem", { name: "Reels", exact: true }).click();
  await expect(
    scenes.getByRole("treeitem", { name: /Reel area.*root/i }),
  ).toBeVisible();
  await expect(
    page.locator(".studio-preview").getByText("root", { exact: true }),
  ).toBeVisible();
});
