import { expect, test, type Page } from "@playwright/test";
import { compare } from "./pictures.ts";
import { listenToSpeakers, soundsInOrder } from "./speakers.ts";

const nothing = { x: 0, y: 0, width: 0, height: 0 };
/** A difference in a color that anyone sees, of 255. */
const clearly = 60;

const open = async (page: Page) => {
  await page.goto("/workbench.html?only=mechanaria-hud-frontend");
  const hud = page.getByRole("article", { name: "HUD" });
  await expect(hud).toBeVisible();
  await expect(hud.getByRole("alert")).toHaveCount(0);
  await hud.getByText("Model").click();
  const canvas = page.locator("canvas");
  const { width = 0, height = 0 } = (await canvas.boundingBox()) ?? {};
  const scale = Math.min(width / 1600, height / 900);
  /** A place of the scene, which is 1600 by 900 and in the middle of the canvas. */
  const at = (x: number, y: number) => ({
    x: width / 2 + (x - 800) * scale,
    y: height / 2 + (y - 450) * scale,
  });
  const field = (name: string) => hud.getByLabel(name, { exact: true });
  const set = async (name: string, value: string) => {
    await field(name).fill(value);
    await hud.getByRole("button", { name: `Set ${name}` }).click();
  };
  const asked = page
    .getByRole("log")
    .getByText('network was asked for a round {"bet":"200"}');
  const picture = () => canvas.screenshot();
  const changed = async (from: Buffer) =>
    (await compare(page, await picture(), from, nothing)).largest;
  return { canvas, hud, scale, at, field, set, asked, picture, changed };
};

test("a person steps the bet, and spins with the pointer and with Space", async ({
  page,
}) => {
  const { canvas, at, field, asked, picture, changed, set } = await open(page);
  const bet = field("chosen.bet");
  const [less, more, spin] = [at(459, 770), at(791, 770), at(1330, 758)];
  await expect(bet).toHaveValue("100");
  const lowest = await picture();
  await canvas.click({ position: less });
  await expect(bet).toHaveValue("100");
  await canvas.click({ position: more });
  await expect(bet).toHaveValue("200");
  expect(await changed(lowest)).toBeGreaterThan(clearly);

  await canvas.click({ position: spin });
  await expect(asked).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect(asked).toHaveCount(2);

  await canvas.click({ position: less });
  await expect(bet).toHaveValue("100");
  expect(await changed(lowest)).toBe(0);
  for (let level = 0; level < 5; level += 1) {
    await canvas.click({ position: more });
  }
  await expect(bet).toHaveValue("1000");

  // Off while a round is awaited, and a skip while one is shown.
  const idle = await picture();
  await set("lifecycle", "waiting");
  expect(await changed(idle)).toBeGreaterThan(clearly);
  await canvas.click({ position: spin });
  await canvas.click({ position: less });
  await expect(bet).toHaveValue("1000");
  await set("lifecycle", "presenting");
  await canvas.click({ position: spin });
  await expect(page.getByRole("log")).toContainText("input skipPressed");
  await expect(page.getByRole("log").getByText("was asked for")).toHaveCount(2);
});

test("a held button goes down, and a snap brings it back", async ({ page }) => {
  const { canvas, hud, at, picture, changed, asked } = await open(page);
  const { x, y } = at(1330, 758);
  const box = await canvas.boundingBox();
  const rest = await picture();
  await page.mouse.move((box?.x ?? 0) + x, (box?.y ?? 0) + y);
  await page.mouse.down();
  expect(await changed(rest)).toBeGreaterThan(clearly);
  // Without the pointer, which is busy.
  await hud.getByRole("button", { name: "Snap" }).dispatchEvent("click");
  expect(await changed(rest)).toBe(0);
  await page.mouse.up();
  await expect(asked).toHaveCount(0);
});

test("a press is heard once, and only on a button that is on", async ({
  page,
}) => {
  await listenToSpeakers(page);
  const { canvas, at, field } = await open(page);
  // The very first press lets the page make a sound.
  await canvas.click({ position: at(791, 770) });
  await expect(field("chosen.bet")).toHaveValue("200");
  await expect.poll(() => soundsInOrder(page)).toEqual(["button-click"]);
  await canvas.click({ position: at(459, 770) });
  await expect(field("chosen.bet")).toHaveValue("100");
  const both = ["button-click", "button-click"];
  await expect.poll(() => soundsInOrder(page)).toEqual(both);
  await canvas.click({ position: at(459, 770) });
  expect(await soundsInOrder(page)).toEqual(both);
});

test("a language without the words shows their keys, and says so", async ({
  page,
}) => {
  const { set } = await open(page);
  await set("session.language", "de");
  await expect(page.getByRole("log")).toContainText(
    'The text table has no word "balance" in "de".',
  );
  await expect(page.getByRole("button", { name: "moreBet" })).toHaveCount(1);
});

test("a big amount stays inside its plate", async ({ page }) => {
  const { set, at, scale, picture } = await open(page);
  const rest = await picture();
  await set("shown.balance", "9".repeat(30));
  // The plate of the balance is 140 to 380 across, in a scene of 1600.
  const plate = { ...at(140, 738), width: 240 * scale, height: 64 * scale };
  const now = await picture();
  expect((await compare(page, now, rest, nothing)).largest).toBeGreaterThan(
    clearly,
  );
  expect((await compare(page, now, rest, plate)).largest).toBe(0);
});
