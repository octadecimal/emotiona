import { expect, test } from "@playwright/test";

test("an element leads to its controlling module and a pick moves the outline", async ({
  page,
}) => {
  await page.goto("/");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const canvas = page
    .getByLabel("Live preview of the game at this step")
    .locator("canvas:visible");
  await expect(canvas).toBeVisible();
  const press = async (x: number, y: number) => {
    const box = await canvas.boundingBox();
    if (!box) throw new Error("The preview has no canvas");
    await canvas.click({ position: { x: box.width * x, y: box.height * y } });
  };
  await press(0.5, 0.4);
  await expect(
    inspector.getByRole("heading", { name: "win outlines" }),
  ).toBeVisible();
  await inspector.getByRole("button", { name: "Win highlight" }).click();
  await expect(
    inspector.getByRole("heading", { name: "Win highlight" }),
  ).toBeVisible();
  const outline = page
    .getByText("cells", { exact: true })
    .filter({ visible: true });
  const before = await outline.boundingBox();
  expect(before).not.toBeNull();

  await inspector.getByRole("button", { name: /parts?$/ }).click();
  const pick = inspector.getByRole("button", {
    name: /point this part.*cells/i,
  });
  await pick.focus();
  await page.keyboard.press("Enter");
  await expect(inspector.getByRole("status")).toContainText("Win highlight");
  await press(0.82, 0.84);
  await expect(inspector.getByRole("status")).toHaveCount(0);
  await expect.poll(() => outline.boundingBox()).not.toEqual(before);
  await expect(
    inspector.getByText(/pocket-table › .*spin button/),
  ).toBeVisible();
});
