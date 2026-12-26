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

test("Chromium applies native spin steps and scrolls the inspector on wheel", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 360 });
  await page.goto("/e2e/pages/inspector.html");
  const inspector = page.getByRole("tabpanel", { name: "Inspector" });
  const number = inspector.getByRole("spinbutton", { name: "Count-up time" });
  await number.focus();
  const box = await number.boundingBox();
  if (!box) throw new Error("The number field has no box");
  await number.evaluate((element) => {
    element.addEventListener("input", (event) => {
      element.dataset.lastInput =
        event instanceof InputEvent ? event.inputType : "";
    });
  });
  const before = Number(await number.inputValue());
  await page.mouse.click(box.x + box.width - 13, box.y + box.height / 4);
  await expect(number).toHaveValue(String(before + 1));
  await expect(number).toHaveAttribute("data-last-input", "");
  await expect(
    inspector.getByRole("button", { name: "Revert Count-up time" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).press("Enter");

  await number.focus();
  await page.mouse.move(box.x + box.width - 13, box.y + box.height / 4);
  await page.mouse.down();
  try {
    await expect
      .poll(async () => Number(await number.inputValue()))
      .toBeGreaterThan(before + 1);
    await expect(
      inspector.getByRole("button", { name: "Revert Count-up time" }),
    ).toBeVisible();
  } finally {
    await page.mouse.up();
  }
  await page.getByRole("button", { name: "Undo" }).press("Enter");
  await expect(number).toHaveValue(String(before));

  await number.focus();
  await number.press("Control+a");
  await page.keyboard.insertText("530");
  await expect(number).toHaveAttribute("data-last-input", "insertText");
  await expect(
    inspector.getByRole("button", { name: "Revert Count-up time" }),
  ).toHaveCount(0);
  await number.hover();
  const scroll = await inspector.evaluate((element) => element.scrollTop);
  await page.mouse.wheel(0, 190);
  await expect(number).not.toBeFocused();
  await expect(number).toHaveValue("530");
  await expect(
    inspector.getByRole("button", { name: "Revert Count-up time" }),
  ).toHaveCount(1);
  await expect
    .poll(() => inspector.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(scroll);
});

test.describe("touch and compact layout", () => {
  test.use({ hasTouch: true });

  test("touch applies immediately and large money fits at both widths", async ({
    page,
  }) => {
    await page.goto("/e2e/pages/inspector.html");
    const number = page.getByRole("spinbutton", { name: "Count-up time" });
    await number.focus();
    const box = await number.boundingBox();
    if (!box) throw new Error("The number field has no box");
    const before = Number(await number.inputValue());
    await page.touchscreen.tap(box.x + box.width - 13, box.y + box.height / 4);
    await expect(number).toHaveValue(String(before + 1));
    await expect(
      page.getByRole("button", { name: "Revert Count-up time" }),
    ).toBeVisible();
    for (const width of [1440, 393]) {
      await page.setViewportSize({ width, height: 720 });
      const money = page.getByRole("textbox", { name: "Starts at" });
      await money.scrollIntoViewIfNeeded();
      const row = page.locator("[data-money]");
      const revert = row.getByRole("button", { name: "Revert Starts at" });
      const [moneyBox, rowBox, revertBox] = await Promise.all([
        money.boundingBox(),
        row.boundingBox(),
        revert.boundingBox(),
      ]);
      if (!moneyBox || !rowBox || !revertBox)
        throw new Error("The money row is missing");
      expect(moneyBox.width).toBeGreaterThanOrEqual(64);
      expect(revertBox.x + revertBox.width).toBeLessThanOrEqual(
        rowBox.x + rowBox.width,
      );
      const amount = row.getByTitle("$9,007,199,254,740,993,012,345,678.90");
      await expect(amount).toBeVisible();
      expect(
        await amount.evaluate(
          (element) => element.scrollWidth > element.clientWidth,
        ),
      ).toBe(true);
    }
  });
});
