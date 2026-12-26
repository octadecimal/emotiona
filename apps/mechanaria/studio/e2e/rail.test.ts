import { expect, test } from "@playwright/test";

test("selecting Reels reveals its root in the scene tree and preview", async ({
  page,
}) => {
  await page.goto("/");
  const modules = page.getByRole("tree", { name: "Module graph" });
  const scenes = page.getByRole("tree", { name: "Scene graph" });
  await expect(page.getByText("front to back \u00b7 step 0")).toBeVisible();
  await expect(page.getByText(/Scenaria . rev/)).toHaveCSS(
    "color",
    "rgb(255, 179, 122)",
  );
  const systems = modules.getByRole("treeitem", { name: /^Systems/ });
  await expect(systems.getByText("Systems", { exact: true })).toHaveCSS(
    "font-weight",
    "550",
  );
  await expect(systems.locator(":scope > .ui-tree-row")).toHaveCSS(
    "height",
    "35px",
  );
  const reelSet = modules.getByRole("treeitem", { name: /^Reel set/ });
  await expect(reelSet).toBeVisible();
  const scene = scenes.getByRole("treeitem", { name: /^pocket-table/ });
  await expect(scene).toHaveAttribute("aria-expanded", "true");
  await scene.press("ArrowLeft");
  await expect(scene).toHaveAttribute("aria-expanded", "false");
  await expect(
    scenes.getByRole("treeitem", { name: /reel area/i }),
  ).toHaveCount(0);
  await reelSet.press("ArrowRight");
  await modules.getByRole("treeitem", { name: "Reels", exact: true }).click();
  await expect(
    scenes.getByRole("treeitem", { name: /Reel area.*root/i }),
  ).toBeVisible();
  await expect(
    page.locator(".studio-preview").getByText("root", { exact: true }),
  ).toBeVisible();
});
