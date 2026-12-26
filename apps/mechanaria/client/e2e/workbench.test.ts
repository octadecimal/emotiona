import { expect, test, type Page } from "@playwright/test";
import { compare } from "./pictures.ts";

const nothing = { x: 0, y: 0, width: 0, height: 0 };
const ready = async (page: Page, address: string) => {
  await page.goto(address);
  await expect(page.getByRole("article", { name: "clock" })).toBeVisible();
};
const picture = (page: Page) => page.locator("canvas").screenshot();

test("a person moves and hides an element, and a snap returns it to rest", async ({
  page,
}) => {
  await ready(page, "/workbench.html");
  const rest = await picture(page);
  const changed = async () =>
    (await compare(page, await picture(page), rest, nothing)).different;
  expect(await changed()).toBe(0);

  const stage = page.getByRole("article", { name: "stage" });
  const log = page.getByRole("log");
  const move = stage.getByRole("form", { name: "move" });
  await move.getByLabel("element").selectOption("spin-button");
  await move.getByLabel("x").fill("-200");
  await move.getByLabel("y").fill("-100");
  await move.getByRole("button").click();
  await expect(log).toContainText(
    'stage moved {"element":{"scene":"pocket-table","element":"spin-button"}}',
  );
  expect(await changed()).toBeGreaterThan(1000);

  const hide = stage.getByRole("form", { name: "hide" });
  await hide.getByLabel("element").selectOption("reel-frame");
  await hide.getByRole("button").click();
  await expect(log).toContainText("stage elementHidden");
  await stage.getByRole("button", { name: "Snap" }).click();
  await expect(log).toContainText("stage snapped");
  expect(await changed()).toBe(0);
});

test("every trigger of every system has a button, and a mistake is logged", async ({
  page,
}) => {
  await ready(page, "/workbench.html");
  const stage = page.getByRole("article", { name: "stage" });
  await expect(stage.getByRole("button")).toHaveText([
    "bringOn",
    "takeOff",
    "reorder",
    "move",
    "fade",
    "show",
    "hide",
    "Snap",
  ]);
  await expect(page.getByRole("article")).toHaveCount(3);
  await stage.getByRole("button", { name: "bringOn" }).click();
  await expect(page.getByRole("log")).toContainText(
    'bringOn failed: The scene "pocket-table" is already on stage.',
  );
});

test("a registered library shows up and runs, from its descriptor alone", async ({
  page,
}) => {
  await ready(page, "/e2e/pages/workbench.html");
  const card = (name: string) => page.getByRole("article", { name });
  const rest = await picture(page);
  await card("Readout").getByLabel("color").fill("#ff0000");
  await card("Readout").getByLabel("wide").check();
  await card("Readout").getByRole("button", { name: "tint" }).click();
  await expect(page.getByRole("log")).toContainText(
    'Readout tinted {"color":"#ff0000"}',
  );
  const tinted = await picture(page);
  expect((await compare(page, tinted, rest, nothing)).largest).toBeGreaterThan(
    100,
  );
  await card("Readout").getByRole("button", { name: "Snap" }).click();
  expect(
    (await compare(page, await picture(page), rest, nothing)).largest,
  ).toBe(0);

  const field = card("model").getByRole("textbox");
  await expect(field).toHaveValue('"0"');
  await field.fill('"1250"');
  await card("model").getByRole("button").click();
  expect(
    (await compare(page, await picture(page), rest, nothing)).largest,
  ).toBeGreaterThan(100);
  await field.fill("1250 coins");
  await card("model").getByRole("button").click();
  expect(
    await field.evaluate((one: HTMLTextAreaElement) => one.checkValidity()),
  ).toBe(false);

  await expect(card("Deaf").getByRole("alert")).toContainText("smell");
  await expect(card("Both")).toContainText("A group of left, right.");
});

test("a person points a module at another element", async ({ page }) => {
  await ready(page, "/e2e/pages/workbench.html");
  const readout = page.getByRole("article", { name: "Readout" });
  const root = readout.getByRole("form", { name: "Change root" });
  const chosen = root.getByLabel("root").locator("option:checked");
  await expect(chosen).toHaveText("balance-readout");
  await root.getByLabel("root").selectOption("win-readout");
  await root.getByRole("button").click();
  await expect(chosen).toHaveText("win-readout");

  const rest = await picture(page);
  await readout.getByLabel("color").fill("#ff0000");
  await readout.getByLabel("wide").check();
  await readout.getByRole("button", { name: "tint" }).click();
  await expect(page.getByRole("log")).toContainText("Readout tinted");
  const tinted = await picture(page);
  // Only the plate of the win is red. It is 890 to 1130 across, in a scene of 1600.
  const { width = 0 } = (await page.locator("canvas").boundingBox()) ?? {};
  const scale = width / 1600;
  const plate = {
    x: 880 * scale,
    y: 720 * scale,
    width: 260 * scale,
    height: 110 * scale,
  };
  const all = await compare(page, tinted, rest, nothing);
  expect(all.largest).toBeGreaterThan(100);
  expect((await compare(page, tinted, rest, plate)).largest).toBe(0);
});

test("a root that the address has wrong is refused, and can be changed", async ({
  page,
}) => {
  await ready(
    page,
    '/e2e/pages/workbench.html?Readout={"scene":"pocket-table","element":"moon"}',
  );
  const readout = page.getByRole("article", { name: "Readout" });
  await expect(readout.getByRole("alert")).toContainText("moon");
  const root = readout.getByRole("form", { name: "Change root" });
  await root.getByLabel("root").selectOption("win-readout");
  await root.getByRole("button").click();
  await expect(readout.getByRole("button", { name: "tint" })).toBeVisible();
  await expect(readout.getByRole("alert")).toHaveCount(0);
});

test("the workbench fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, "/workbench.html");
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await page.getByRole("article", { name: "clock" }).scrollIntoViewIfNeeded();
  await expect(page.locator("canvas")).toBeInViewport();
});
