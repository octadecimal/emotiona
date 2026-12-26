import { expect, test, type Page } from "@playwright/test";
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
      void (image as Promise<ImageBitmap>).then(
        (one) => seen.images.push(one),
        () => {},
      );
    });
  });
  await page.goto("/e2e/pages/stage.html");
  await expect(page).toHaveTitle("Ready");
});

/** Longer than a resize or a frame takes to arrive. */
const afterResize = async (page: Page) => {
  await page.setViewportSize({ width: 800, height: 450 });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const wait = new ResizeObserver(() => setTimeout(resolve, 100));
        wait.observe(document.body);
      }),
  );
};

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

  await afterResize(page);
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

for (const [what, wrong] of [
  ["cannot be read", "bytes"],
  ["has another size", "size"],
] as const) {
  test(`a stage closes its images when one ${what}, and the canvas can be used again`, async ({
    page,
  }) => {
    const result = await page.evaluate(async (wrong) => {
      window.stage.stop();
      const canvas = document.createElement("canvas");
      document.querySelector("canvas")?.replaceWith(canvas);
      const { images, seen } = window;
      const before = seen.images.length;
      let asked = 0;
      const problem = await window
        .openStage(canvas, {
          assets: {
            ...images,
            image(id) {
              asked += 1;
              if (asked < 8) return images.image(id);
              return wrong === "bytes"
                ? new Uint8Array([1, 2, 3])
                : images.image("table-1");
            },
          },
        })
        .then(
          () => "none",
          (error: unknown) => String(error),
        );
      const decoded = seen.images.slice(before);
      const open = decoded.filter(({ width }) => width > 0).length;
      window.stage = await window.openStage(canvas);
      return { problem, decoded: decoded.length, open };
    }, wrong);
    expect(result.problem).not.toBe("none");
    expect(result.decoded).toBeGreaterThan(1);
    expect(result.open).toBe(0);
    expect(await colorsAt(page, [[1330, 798]])).toEqual([[226, 100, 63]]);
  });
}

for (const [what, wrong, reason] of [
  ["a scene is unknown", "scene", 'no scene "moon"'],
  ["the browser has no WebGL", "browser", "WebGL"],
] as const) {
  test(`a stage lets go of everything when ${what}`, async ({ page }) => {
    const problems: Error[] = [];
    page.on("pageerror", (error) => problems.push(error));
    const result = await page.evaluate(async (wrong) => {
      window.stage.stop();
      const canvas = document.createElement("canvas");
      document.querySelector("canvas")?.replaceWith(canvas);
      if (wrong === "browser") canvas.getContext = () => null;
      const problemOf = (stage: Promise<unknown>) =>
        stage.then(
          () => "none",
          (error: unknown) => String(error),
        );
      const problem = await problemOf(
        window.openStage(
          canvas,
          wrong === "scene" ? { onStage: ["moon"] } : {},
        ),
      );
      const { images } = window.seen;
      const open = images.filter(({ width }) => width > 0).length;
      return {
        problem,
        open,
        again: await problemOf(window.openStage(canvas)),
        width: canvas.width,
        drawn: window.seen.drawn,
      };
    }, wrong);
    expect(result.problem).toContain(reason);
    expect(result.open).toBe(0);
    expect(result.again).toContain("Give the next stage a new canvas.");

    await afterResize(page);
    const seen = () =>
      page.evaluate(() => ({
        width: document.querySelector("canvas")?.width,
        drawn: window.seen.drawn,
        frames: window.seen.frames,
      }));
    const { frames, ...after } = await seen();
    expect(after).toEqual({ width: result.width, drawn: result.drawn });
    // Nothing asks for frames any more.
    await page.waitForTimeout(100);
    expect((await seen()).frames).toBe(frames);
    expect(problems).toEqual([]);
  });
}

test("a stage draws when it is told to, once and before anything else runs", async ({
  page,
}) => {
  const drawn = await page.evaluate(async () => {
    const { stage, seen } = window;
    const start = seen.drawn;
    stage.system
      .element({ scene: "first", element: "spin-button" })
      .move(-170, 0);
    const moved = seen.drawn - start;
    stage.draw();
    const now = seen.drawn - start;
    await new Promise((resolve) => setTimeout(resolve));
    const later = seen.drawn - start;
    // What changes after that is drawn as always.
    stage.system.element({ scene: "first", element: "spin-button" }).move(0, 0);
    await new Promise((resolve) => setTimeout(resolve));
    return { moved, now, later, next: seen.drawn - start };
  });
  expect(drawn.moved).toBe(0);
  expect(drawn.now).toBeGreaterThan(0);
  expect(drawn.later).toBe(drawn.now);
  expect(drawn.next).toBe(2 * drawn.now);
  expect(await colorsAt(page, [[1330, 798]])).toEqual([[226, 100, 63]]);
});

for (const [what, reason] of [
  ["the drawing fails", "The card is on fire."],
  ["the browser has taken its context away", "graphics context"],
] as const) {
  test(`a stage that is told to draw says so when ${what}`, async ({
    page,
  }) => {
    const problem = await page.evaluate(
      ([what, reason]) => {
        const { stage } = window;
        const all = WebGL2RenderingContext.prototype;
        const real = Reflect.get(all, "drawElements") as () => void;
        if (what === "the drawing fails") {
          Reflect.set(all, "drawElements", () => {
            throw new Error(reason);
          });
        } else {
          document
            .querySelector("canvas")
            ?.getContext("webgl2")
            ?.getExtension("WEBGL_lose_context")
            ?.loseContext();
        }
        try {
          stage.draw();
          return "none";
        } catch (error) {
          return String(error);
        } finally {
          Reflect.set(all, "drawElements", real);
        }
      },
      [what, reason] as const,
    );
    expect(problem).toContain(reason);
  });
}

test("a stage that was stopped does nothing when it is told to draw", async ({
  page,
}) => {
  const drawn = await page.evaluate(() => {
    const { stage, seen } = window;
    stage.stop();
    const before = seen.drawn;
    stage.draw();
    return seen.drawn - before;
  });
  expect(drawn).toBe(0);
});
