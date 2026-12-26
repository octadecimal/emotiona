import { expect, test, type Page } from "@playwright/test";

/** How far each line's ends are from the middle of the sides of its two boxes. */
function ends(page: Page): Promise<number[]> {
  return page.locator("svg.ui-group-face-lines path").evaluateAll((paths) =>
    paths.flatMap((path) => {
      if (!(path instanceof SVGPathElement)) return [];
      const matrix = path.getScreenCTM();
      const frame = path.closest("svg")?.parentElement;
      if (!matrix || !frame) return [];
      const offBy = (port: string | undefined, at: number, side: number) => {
        const box = frame
          .querySelector(`[data-port="${port ?? ""}"]`)
          ?.getBoundingClientRect();
        if (!box) return Infinity;
        const point = path.getPointAtLength(at).matrixTransform(matrix);
        return Math.hypot(
          point.x - (box.left + box.width * side),
          point.y - (box.top + box.height / 2),
        );
      };
      return [
        offBy(path.dataset["from"], 0, 1),
        offBy(path.dataset["to"], path.getTotalLength(), 0),
      ];
    }),
  );
}

async function expectAttached(page: Page, lines: number) {
  await expect.poll(async () => (await ends(page)).length).toBe(lines * 2);
  await expect
    .poll(async () => Math.max(...(await ends(page))))
    .toBeLessThan(1);
}

test("the board opens each group of Pocket Lines and keeps its lines attached", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("tab", { name: "Board", exact: true }).click();
  const board = page.getByRole("tabpanel", { name: "Board" });
  await expect(
    board.getByRole("heading", { name: "Pocket Lines" }),
  ).toBeVisible();

  const back = async () => {
    await board
      .getByRole("navigation", { name: "Path" })
      .getByRole("button", { name: "Pocket Lines" })
      .click();
  };

  await board.getByRole("button", { name: "Open HUD" }).click();
  await expect(page.getByRole("tab", { name: "Board · HUD" })).toBeVisible();
  await expect(board.getByRole("heading", { name: "HUD" })).toBeFocused();
  await back();

  await board.getByRole("button", { name: "Open Win presentation" }).click();
  await expect(
    page.getByRole("tab", { name: "Board · Win presentation" }),
  ).toBeVisible();
  // Its own trigger to the orchestration and on to its event, and the whole counter.
  await expectAttached(page, 3);
  await back();

  await board.getByRole("button", { name: "Open Reel set" }).click();
  await expect(
    page.getByRole("tab", { name: "Board · Reel set" }),
  ).toBeVisible();
  // Two triggers, their two events and the reel that stopped.
  await expectAttached(page, 5);

  const panel = page.getByRole("tabpanel", { name: "Board · Reel set" });
  await panel.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect
    .poll(() => panel.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  await expectAttached(page, 5);
  await page.getByRole("button", { name: "Hide the dock" }).click();
  await expectAttached(page, 5);
  await page.getByRole("button", { name: "Show the dock" }).click();
  await page.setViewportSize({ width: 1180, height: 700 });
  await panel.evaluate((element) => {
    element.scrollTo(element.scrollWidth, element.scrollHeight);
  });
  await expect
    .poll(() => panel.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0);
  await expectAttached(page, 5);

  // Another tab and back: the lines are measured again.
  await page.getByRole("tab", { name: "Preview" }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("tab", { name: "Board · Reel set" }).click();
  await expectAttached(page, 5);

  // By keyboard alone.
  const home = panel.getByRole("button", { name: "Pocket Lines" });
  await home.focus();
  await page.keyboard.press("Enter");
  await expect(
    board.getByRole("heading", { name: "Pocket Lines" }),
  ).toBeFocused();
  await expect(
    page.getByRole("tab", { name: "Board", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
