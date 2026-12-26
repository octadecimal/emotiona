import { expect, test } from "@playwright/test";
import type {} from "./pages/stage.ts";
import { colorsAt } from "./pictures.ts";

const spin = [1330, 798] as const;
const orange = [226, 100, 63];
/** What is behind the spin button. */
const panel = [14, 36, 37];

test.beforeEach(async ({ page }) => {
  await page.goto("/e2e/pages/stage.html");
  await expect(page).toHaveTitle("Ready");
});

test("scenes are drawn in stage order, either way round", async ({ page }) => {
  const call = (trigger: string, data: object) =>
    page.evaluate(
      ([trigger, data]) => window.stage.running.call(trigger, { ...data }),
      [trigger, data] as const,
    );
  expect(await colorsAt(page, [spin])).toEqual([orange]);
  await call("hide", { element: { scene: "first", element: "spin-button" } });
  // The first scene is in front and covers the button of the second.
  expect(await colorsAt(page, [spin])).toEqual([panel]);
  await call("reorder", { scene: "first", position: 1 });
  expect(await colorsAt(page, [spin])).toEqual([orange]);
  await call("takeOff", { scene: "second" });
  expect(await colorsAt(page, [spin])).toEqual([panel]);
  await call("bringOn", { scene: "second" });
  expect(await colorsAt(page, [spin])).toEqual([orange]);
});

test("moving, fading and hiding start from rest, and a snap ends them", async ({
  page,
}) => {
  await page.evaluate(() => {
    const button = window.stage.system.element({
      scene: "first",
      element: "spin-button",
    });
    button.move(-170, 0);
    button.fade(0.5);
  });
  const moved = [spin[0] - 170, spin[1]] as const;
  const [before, after] = await colorsAt(page, [spin, moved]);
  expect(before).toEqual(panel);
  // About half of the button's orange. Its glow and its art fade each by itself, as in
  // Scenaria, so some of the glow shows through.
  expect(after?.[0]).toBeGreaterThan(110);
  expect(after?.[0]).toBeLessThan(170);
  await page.evaluate(() => window.stage.running.snap());
  expect(await colorsAt(page, [spin, moved])).toEqual([orange, panel]);
});

test("text and drawings go in front of an element, and move with it", async ({
  page,
}) => {
  await page.evaluate(() => {
    const { system } = window.stage;
    const value = system.element({ scene: "first", element: "win-value" });
    const { x, y, width, height } = value.rest;
    const drawing = value.attachDrawing();
    drawing.draw([
      { shape: "rectangle", x, y, width, height, fill: "#ff0000" },
      {
        shape: "ellipse",
        x: x + width / 2 - 10,
        y: y + height / 2 - 10,
        width: 20,
        height: 20,
        fill: "#0000ff",
      },
    ]);
    value.move(0, -200);
  });
  expect(
    await colorsAt(page, [
      [1010, 570],
      [900, 570],
      [900, 770],
    ]),
  ).toEqual([[0, 0, 255], [255, 0, 0], panel]);

  await page.evaluate(() => {
    const { system } = window.stage;
    const value = system.element({ scene: "first", element: "balance-value" });
    const text = value.attachText({ size: 40, color: "#ffffff" });
    // Far too long for the plate, so it is drawn smaller.
    text.write("█".repeat(40));
  });
  // The plate goes from 140 to 380, and the text fills it from side to side.
  const across = Array.from({ length: 320 }, (_, x) => [x + 100, 770] as const);
  const colors = await colorsAt(page, across);
  const letters = across
    .filter((_, index) => (colors[index]?.[0] ?? 0) > 200)
    .map(([x]) => x);
  expect(Math.min(...letters)).toBeGreaterThanOrEqual(140);
  expect(Math.min(...letters)).toBeLessThan(150);
  expect(Math.max(...letters)).toBeGreaterThan(370);
  expect(Math.max(...letters)).toBeLessThan(380);
});

test("a reel moves behind the frame, inside the opening only", async ({
  page,
}) => {
  await page.evaluate(() => {
    const { system } = window.stage;
    const cells = system.element({ scene: "first", element: "reel-cells" });
    const [first] = cells.grid.cells;
    const top = first?.[0];
    if (!top) throw new Error("There is no first cell.");
    cells
      .reel(0)
      .attachDrawing()
      .draw([{ shape: "rectangle", ...top, fill: "#00ff00" }]);
    cells.reel(0).move(0, 440);
    // In front of all reels, at the same cell.
    cells
      .attachDrawing()
      .draw([{ shape: "rectangle", ...top, line: "#ff00ff", lineWidth: 8 }]);
  });
  // The first cell is 160 high, from 130. The opening ends at 610, and the inner edge
  // of the frame at 618.
  const [rest, inside, frame, below, outline] = await colorsAt(page, [
    [480, 210],
    [480, 600],
    [480, 614],
    [480, 655],
    [480, 132],
  ]);
  expect(inside).toEqual([0, 255, 0]);
  expect(rest).toEqual([20, 27, 43]);
  expect(frame).toEqual([109, 74, 28]);
  expect(below).not.toEqual([0, 255, 0]);
  expect(outline).toEqual([255, 0, 255]);
});

test("the stage finds what is under the pointer, at any window size", async ({
  page,
}) => {
  const at = (x: number, y: number, element: string, scene = "first") =>
    page.evaluate(
      ([clientX, clientY, scene, element]) =>
        window.stage.isAt({ scene, element }, { clientX, clientY }),
      [x, y, scene, element] as const,
    );
  expect(await at(1330, 758, "spin-button")).toBe(true);
  expect(await at(1240, 758, "spin-button")).toBe(false);
  expect(await at(760, 770, "bet-minus")).toBe(false);
  expect(await at(459, 770, "bet-minus")).toBe(true);
  await page.setViewportSize({ width: 800, height: 600 });
  // Half the size, and 75 lower.
  await expect.poll(() => at(665, 454, "spin-button")).toBe(true);
  expect(await at(1330, 758, "spin-button")).toBe(false);
  await page.evaluate(() =>
    window.stage.system.element({ scene: "first", element: "hud" }).show(false),
  );
  expect(await at(665, 454, "spin-button")).toBe(false);
  await page.evaluate(() =>
    window.stage.running.call("takeOff", { scene: "second" }),
  );
  expect(await at(665, 454, "spin-button", "second")).toBe(false);
});
