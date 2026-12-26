import { expect, test } from "@playwright/test";

/** Every orchestration that Pocket Lines' rail lists, by the group that has it. */
const listed = {
  "Reel set": ["Spin the reels", "Stop on the grid"],
  "Win presentation": [
    "Mark the wins",
    "Count the award up",
    "Start the amount again",
    "Clear the last marks",
    "Clear everything",
  ],
  HUD: [
    "Spin with the button",
    "Spin with Space",
    "Ask for a round, or skip the one that is shown",
    "Lower the bet",
    "Raise the bet",
    "Take a bet that the session allows",
    "Take this bet",
  ],
};

test("every orchestration in the rail opens as blocks", async ({ page }) => {
  await page.goto("/");
  const modules = page.getByRole("tree", { name: "Module graph" });
  const dock = page.getByRole("region", { name: "Dock" });
  for (const [group, titles] of Object.entries(listed)) {
    const node = modules.getByRole("treeitem", {
      name: new RegExp(`^${group}`),
    });
    await node.press("ArrowRight");
    const rows = node.locator('[data-node-id^="orchestration:"]');
    await expect(rows).toHaveText(titles);
    for (const [index, title] of titles.entries()) {
      const item = rows.nth(index);
      await item.click();
      await expect(
        dock.getByRole("heading", { name: title, exact: true }),
      ).toBeVisible();
      await expect(dock.getByRole("list").first()).toBeVisible();
      await expect(item).toBeFocused();
    }
  }
});

test("a block is selected by keyboard and a run block opens what it names", async ({
  page,
}) => {
  await page.goto("/");
  const modules = page.getByRole("tree", { name: "Module graph" });
  const dock = page.getByRole("region", { name: "Dock" });
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const hud = modules.getByRole("treeitem", { name: /^HUD/ });
  await hud.press("ArrowRight");
  await hud
    .locator('[data-node-id^="orchestration:"]')
    .getByText("Spin with the button")
    .click();
  await expect(
    inspector.getByRole("heading", { name: "Spin with the button" }),
  ).toBeVisible();
  const run = dock.getByRole("button", {
    name: "run Ask for a round, or skip the one that is shown",
  });
  await run.focus();
  await page.keyboard.press("Enter");
  await expect(run).toHaveAttribute("aria-current", "true");
  await expect(run).toBeFocused();
  await expect(
    inspector.getByRole("heading", { name: "Run an orchestration" }),
  ).toBeVisible();
  await expect(run).toHaveCSS("border-color", "rgb(165, 148, 255)");
  await expect(run).toHaveCSS("height", "30px");
  await dock
    .getByRole("button", {
      name: "Open Ask for a round, or skip the one that is shown",
    })
    .click();
  await expect(
    dock.getByRole("heading", {
      name: "Ask for a round, or skip the one that is shown",
    }),
  ).toBeFocused();
});

test("the round opens what runs on a step, and the focus follows it", async ({
  page,
}) => {
  await page.goto("/");
  const dock = page.getByRole("region", { name: "Dock" });
  await dock
    .getByRole("button", { name: /wins evaluated/ })
    .first()
    .click();
  const runs = dock.getByRole("button", { name: "Mark the wins" });
  await runs.focus();
  await page.keyboard.press("Enter");
  await expect(
    dock.getByRole("tab", { name: "Orchestration" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    dock.getByRole("heading", { name: "Mark the wins" }),
  ).toBeFocused();
  await expect(dock.getByText("on wins evaluated")).toHaveCount(2);
});
