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

test("native number buttons apply while held and the wheel leaves the value alone", async ({
  page,
}) => {
  await page.goto("/");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const canvas = page
    .getByLabel("Live preview of the game at this step")
    .locator("canvas:visible");
  const size = await canvas.boundingBox();
  if (!size) throw new Error("The preview has no canvas");
  await canvas.click({
    position: { x: size.width * 0.5, y: size.height * 0.4 },
  });
  await inspector.getByRole("button", { name: "Win highlight" }).click();
  await inspector
    .getByRole("button", { name: "Win presentation", exact: true })
    .click();
  const number = inspector.getByRole("spinbutton", {
    name: "Time for each win",
  });
  await number.focus();
  const box = await number.boundingBox();
  if (!box) throw new Error("The number field has no box");
  await page.mouse.move(box.x + box.width - 13, box.y + box.height / 4);
  const before = Number(await number.inputValue());
  await page.mouse.down();
  try {
    await expect
      .poll(async () => Number(await number.inputValue()))
      .toBeGreaterThan(before + 1);
    await expect(
      inspector.getByText(/Setting “Time for each win”:/),
    ).toBeVisible();
  } finally {
    await page.mouse.up();
  }

  const after = await number.inputValue();
  await page.mouse.wheel(0, -180);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(number).toHaveValue(after);
});
