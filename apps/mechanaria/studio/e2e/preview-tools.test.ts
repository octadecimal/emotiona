import { expect, test, type Page } from "@playwright/test";
import type {} from "./pages/preview.ts";

const open = async (page: Page) => {
  await page.goto("/e2e/pages/preview.html");
  await expect(page).toHaveTitle("Ready");
  await page.evaluate(async () => {
    const { preview, game, rounds, until } = window;
    const win = rounds["win"];
    if (!win) throw new Error("Missing win round");
    preview.onElement((did, element) => {
      document.body.dataset[did] = element?.element ?? "";
    });
    preview.show(game);
    preview.showRound(win);
    await until(() => preview.read().picture === "current");
  });
};

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 800, height: 450 } });
  test("lifting the finger keeps the depth cycle", async ({ page }) => {
    await open(page);
    for (const target of [
      "win-outlines",
      "reel-frame",
      "reel-cells",
      "reel-area",
      "table",
      "win-outlines",
    ]) {
      await page.touchscreen.tap(400, 180);
      await expect(page.locator("body")).toHaveAttribute("data-press", target);
    }
    await page.touchscreen.tap(665, 379);
    await expect(page.locator("body")).toHaveAttribute(
      "data-press",
      "spin-face",
    );
    await page.touchscreen.tap(400, 180);
    await expect(page.locator("body")).toHaveAttribute(
      "data-press",
      "win-outlines",
    );
  });
});

test.use({ viewport: { width: 800, height: 450 } });

test("a turned outline matches all four corners and keeps its label level", async ({
  page,
}) => {
  await page.goto("/e2e/pages/preview.html");
  await expect(page).toHaveTitle("Ready");
  const angle = Math.PI / 6;
  const offset = { x: 450, y: 20 };
  await page.evaluate(
    async ({ angle, offset }) => {
      const { openPreview, game, rounds, until } = window;
      const win = rounds["win"];
      if (!win) throw new Error("Missing win round");
      window.preview.stop();
      const preview = openPreview((scene) => {
        const { placements } = scene.layouts.landscape;
        placements["reel-area"].position = offset;
        Object.assign(placements["reel-cells"], {
          scaleX: 0.5,
          scaleY: 0.5,
          rotation: angle,
        });
      });
      window.preview = preview;
      preview.mark([
        {
          element: { scene: "pocket-table", element: "reel-cells" },
          look: "root",
          label: "Turned",
        },
      ]);
      preview.show(game);
      preview.showRound(win);
      await until(() => preview.read().picture !== "building");
      const { failure } = preview.read();
      if (failure) throw new Error(failure);
    },
    { angle, offset },
  );
  const label = page.getByText("Turned", { exact: true });
  const outline = label.locator("xpath=preceding-sibling::*[1]");
  const drawn = await outline.evaluate((node) => {
    const style = getComputedStyle(node);
    const matrix = new DOMMatrixReadOnly(style.transform);
    const width = parseFloat(style.width);
    const height = parseFloat(style.height);
    const corners = [
      new DOMPoint(0, 0),
      new DOMPoint(width, 0),
      new DOMPoint(width, height),
      new DOMPoint(0, height),
    ];
    return corners.map((corner) => {
      const { x, y } = matrix.transformPoint(corner);
      return { x, y };
    });
  });
  // The 800 × 480 opening starts at (320, 85) relative to the safe area.
  // The fixture halves and rotates it, then adds the moved parent's origin.
  // The 800 × 450 viewport halves the scene again.
  const local = [
    [320, 85],
    [1120, 85],
    [1120, 565],
    [320, 565],
  ] as const;
  const expected = local.map(([x, y]) => ({
    x: (80 + offset.x) / 2 + (x * Math.cos(angle) - y * Math.sin(angle)) / 4,
    y: (45 + offset.y) / 2 + (x * Math.sin(angle) + y * Math.cos(angle)) / 4,
  }));
  for (const [i, corner] of expected.entries()) {
    expect(drawn[i]?.x, `corner ${i} x`).toBeCloseTo(corner.x, 2);
    expect(drawn[i]?.y, `corner ${i} y`).toBeCloseTo(corner.y, 2);
  }
  const tag = await label.boundingBox();
  expect(tag?.x).toBeCloseTo(Math.min(...expected.map(({ x }) => x)), 1);
  expect(tag?.y).toBeLessThan(Math.min(...expected.map(({ y }) => y)));
});

test("an empty label leaves only the outline", async ({ page }) => {
  await open(page);
  await page.evaluate(() =>
    window.preview.mark([
      {
        element: { scene: "pocket-table", element: "reel-cells" },
        look: "root",
        label: "",
      },
    ]),
  );
  const layer = page.locator("#place > [aria-hidden=true]");
  await expect(layer.locator("div")).toBeVisible();
  await expect(layer.locator("span")).toHaveCount(0);
});

test("idle outlines have no per-frame style writes", async ({ page }) => {
  await open(page);
  const writes = await page.evaluate(async () => {
    window.preview.mark([
      {
        element: { scene: "pocket-table", element: "reel-cells" },
        look: "root",
        label: "Reels",
      },
    ]);
    const outline = document.querySelector<HTMLElement>(
      "#place > [aria-hidden=true] > div",
    );
    if (!outline) throw new Error("Missing outline");
    const frame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await frame();
    await frame();
    let writes = 0;
    Object.defineProperty(outline.style, "width", {
      set() {
        writes += 1;
      },
    });

    await frame();
    await frame();
    await frame();

    return writes;
  });
  expect(writes).toBe(0);
});

test("replacing the canvas needs no further reads from its pointer event", async ({
  page,
}) => {
  await open(page);
  const laterReads = await page.evaluate(async () => {
    const { canvases, preview, gameWith, until } = window;
    const event = new PointerEvent("pointermove", {
      isPrimary: true,
      clientX: 400,
      clientY: 180,
    });
    let laterReads = 0;
    let dispatched = false;
    Object.defineProperty(event, "clientX", {
      get() {
        if (dispatched) laterReads += 1;
        return 400;
      },
    });
    canvases()[0]?.dispatchEvent(event);
    dispatched = true;
    preview.show(gameWith("Rebuilt"));
    await until(() => preview.read().picture === "current");
    await Promise.resolve();
    return laterReads;
  });
  expect(laterReads).toBe(0);
});

test("hover updates under a resting pointer when the canvas is resized", async ({
  page,
}) => {
  await open(page);
  await page.mouse.move(210, 180);
  await expect(page.locator("body")).toHaveAttribute(
    "data-over",
    "win-outlines",
  );
  await page.setViewportSize({ width: 800, height: 190 });
  await expect(page.locator("body")).toHaveAttribute("data-over", "");
});

test("a press on a prop's artwork, glow or shadow picks the prop", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { preview, game, until } = window;
    preview.show({
      ...game,
      frontend: {
        ...game.frontend,
        orchestrations: {
          ...game.frontend.orchestrations,
          roundStarted: {
            title: "Separate the spin button's effects",
            phase: "main",
            on: { round: "round-started" },
            do: (
              [
                ["spin-face-glow", 180],
                ["spin-face-shadow", -180],
              ] as const
            ).map(([element, x]) => ({
              block: "call",
              target: "stage",
              trigger: "move",
              wait: true,
              with: {
                element: { value: { scene: "pocket-table", element } },
                x: { value: x },
                y: { value: 0 },
              },
            })),
          },
        },
      },
    });
    await until(() => preview.read().picture !== "building");
    const { failure } = preview.read();
    if (failure) throw new Error(failure);
    preview.play();
    await until(() => preview.read().step >= 1);
    await until(() => !preview.read().playing);
  });
  // The effects are each moved 90 canvas pixels away from the prop (scale 1/2).
  for (const [x, y] of [
    [665, 379],
    [755, 379],
    [575, 383],
  ] as const) {
    await page.evaluate(() => delete document.body.dataset["press"]);
    await page.mouse.click(x, y);
    await expect(page.locator("body"), `press at ${x}, ${y}`).toHaveAttribute(
      "data-press",
      "spin-face",
    );
  }
});
