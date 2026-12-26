import { expect, test } from "@playwright/test";
import type {} from "./pages/preview.ts";

test.use({ viewport: { width: 800, height: 450 } });

test("marks follow the picture and pressing cycles through the elements below", async ({
  page,
}) => {
  await page.goto("/e2e/pages/preview.html");
  await expect(page).toHaveTitle("Ready");
  await page.evaluate(async () => {
    const { preview, game, rounds, until } = window;
    const round = rounds["win"];
    if (!round) throw new Error("The round is missing.");
    preview.mark([
      {
        element: { scene: "pocket-table", element: "reel-cells" },
        look: "root",
        label: "Reels",
      },
    ]);
    preview.onElement((did, element) => {
      document.body.dataset[did] = element?.element ?? "";
    });
    preview.show(game);
    preview.showRound(round);
    await until(() => preview.read().picture === "current");
  });
  const label = page.getByText("Reels", { exact: true });
  await expect(label).toBeVisible();
  const y = async () => (await label.boundingBox())?.y;
  const before = await y();

  const body = page.locator("body");
  await page.mouse.move(400, 180);
  await expect(body).toHaveAttribute("data-over", "win-outlines");
  await page.mouse.down();
  await page.mouse.up();
  await expect(body).toHaveAttribute("data-press", "win-outlines");
  await page.mouse.click(400, 180);
  await expect(body).toHaveAttribute("data-press", "reel-frame");
  await page.mouse.click(400, 180);
  await expect(body).toHaveAttribute("data-press", "reel-cells");
  await expect
    .poll(() => page.evaluate(() => window.preview.read().step))
    .toBe(0);

  await page.evaluate(async () => {
    const { preview, gameWith, until } = window;
    preview.show(gameWith("Changed"));
    await until(() => preview.read().picture === "current");
  });
  expect(await y()).toBe(before);
  await page.mouse.click(400, 180);
  await expect(body).toHaveAttribute("data-press", "win-outlines");

  await page.evaluate(async () => {
    const { preview, game, until } = window;
    preview.show({ ...game, stage: ["moon"] });
    await until(() => preview.read().picture === "old");
  });
  expect(await y()).toBe(before);
  await page.setViewportSize({ width: 800, height: 600 });
  // Same scale and 75 pixels of letterboxing above the scene.
  expect(before).toBeDefined();
  await expect.poll(y).toBe((before ?? 0) + 75);

  await page.evaluate(() => window.preview.stop());
  await expect(label).toHaveCount(0);
  await page.mouse.click(400, 255);
  await expect(body).toHaveAttribute("data-press", "win-outlines");
});

test("an outline follows stage motion while playing and returns to rest after a jump", async ({
  page,
}) => {
  await page.goto("/e2e/pages/preview.html");
  await expect(page).toHaveTitle("Ready");
  await page.evaluate(async () => {
    const { preview, game, rounds, until } = window;
    const round = rounds["win"];
    if (!round) throw new Error("The round is missing.");
    const element = { scene: "pocket-table", element: "reel-area" };
    preview.mark([{ element, look: "root", label: "Reels" }]);
    preview.show({
      ...game,
      frontend: {
        ...game.frontend,
        orchestrations: {
          ...game.frontend.orchestrations,
          roundStarted: {
            title: "Move the reels",
            phase: "main",
            on: { round: "round-started" },
            do: [
              {
                block: "call",
                target: "stage",
                trigger: "move",
                wait: true,
                with: {
                  element: { value: element },
                  x: { value: 0 },
                  y: { value: 80 },
                },
              },
            ],
          },
        },
      },
    });
    preview.showRound(round);
    await until(() => preview.read().picture !== "building");
    const { failure } = preview.read();
    if (failure) throw new Error(failure);
  });
  const label = page.getByText("Reels", { exact: true });
  const y = async () => (await label.boundingBox())?.y;
  await expect(label).toBeVisible();
  const before = await y();
  expect(before).toBeDefined();

  await page.evaluate(() => window.preview.play());
  await expect.poll(y).toBe((before ?? 0) + 40);
  await page.evaluate(() => window.preview.jumpTo(0));
  await expect.poll(y).toBe(before);
});
