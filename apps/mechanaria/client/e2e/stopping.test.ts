import { expect, test } from "@playwright/test";
import type {} from "./pages/stage.ts";
import { colorsAt } from "./pictures.ts";

declare global {
  interface Window {
    /** What the page did, counted from outside the stage. */
    seen: { drawn: number; frames: number; images: ImageBitmap[] };
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const seen = { drawn: 0, frames: 0, images: [] as ImageBitmap[] };
    window.seen = seen;
    const watch = (
      on: object,
      name: string,
      called: (result: unknown) => void,
    ) => {
      const real = Reflect.get(on, name) as () => unknown;
      Reflect.set(on, name, function (this: unknown, ...given: []) {
        const result = Reflect.apply(real, this, given);
        called(result);
        return result;
      });
    };
    // Every drawing of the stage starts with a clear.
    watch(WebGL2RenderingContext.prototype, "clear", () => seen.drawn++);
    watch(window, "requestAnimationFrame", () => seen.frames++);
    watch(window, "createImageBitmap", (image) => {
      void (image as Promise<ImageBitmap>).then((one) => seen.images.push(one));
    });
  });
  await page.goto("/e2e/pages/stage.html");
  await expect(page).toHaveTitle("Ready");
});

test("a stage that was stopped draws nothing, watches nothing and holds no images", async ({
  page,
}) => {
  const problems: Error[] = [];
  page.on("pageerror", (error) => problems.push(error));
  const size = () =>
    page.locator("canvas").evaluate((one: HTMLCanvasElement) => one.width);
  expect(await size()).toBe(1600);

  const element = { scene: "first", element: "spin-button" };
  const before = await page.evaluate((element) => {
    const { stage, seen } = window;
    const text = stage.system
      .element(element)
      .attachText({ size: 20, color: "#ffffff" });
    const { drawn, images } = seen;
    void stage.running.call("move", { element, x: 9, y: 0, ms: 60_000 });
    // This would be drawn in a moment.
    stage.system.element(element).move(5, 5);
    stage.stop();
    text.write("Spin");
    stage.system.element(element).move(9, 9);
    // The page may stop everything twice.
    stage.stop();
    return { drawn, frames: seen.frames, images: images.length };
  }, element);
  expect(before.drawn).toBeGreaterThan(0);
  expect(before.images).toBeGreaterThan(0);

  await page.setViewportSize({ width: 800, height: 450 });
  // Longer than a resize or a frame takes to arrive.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const wait = new ResizeObserver(() => setTimeout(resolve, 100));
        wait.observe(document.body);
      }),
  );
  expect(await size()).toBe(1600);
  const after = await page.evaluate(() => {
    const { drawn, frames, images } = window.seen;
    // An image that was closed has no size.
    const open = images.filter(({ width }) => width > 0).length;
    return { drawn, frames, open };
  });
  // The motion had asked for one frame, and nothing asks for another.
  expect(after.drawn).toBe(before.drawn);
  expect(after.frames).toBe(before.frames);
  expect(after.open).toBe(0);
  expect(problems).toEqual([]);
});

test("a second stage needs a new canvas, and says so", async ({ page }) => {
  const problem = await page.evaluate(async () => {
    const canvas = document.querySelector("canvas");
    if (!canvas) throw new Error("The page has no canvas.");
    window.stage.stop();
    const refused = await window.openStage(canvas).then(
      () => "none",
      (error: unknown) => String(error),
    );
    const next = document.createElement("canvas");
    canvas.replaceWith(next);
    window.stage = await window.openStage(next);
    return refused;
  });
  expect(problem).toContain("Give the next stage a new canvas.");
  expect(await colorsAt(page, [[1330, 798]])).toEqual([[226, 100, 63]]);
  // The new stage follows the window.
  await page.setViewportSize({ width: 800, height: 450 });
  await expect
    .poll(() => colorsAt(page, [[665, 399]]))
    .toEqual([[226, 100, 63]]);
});
