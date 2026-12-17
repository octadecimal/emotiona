import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

async function openPreviewChooser(page: Page) {
  await page.goto("/?studio-preview=export");
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
}

async function choosePreview(page: Page, source: string) {
  await openPreviewChooser(page);
  await page.getByRole("button", { name: source, exact: true }).click();
}

test("quick start rebalances live, groups a drag, and preserves the valid mix after invalid paste", async ({
  page,
}) => {
  await choosePreview(page, "Quick start");
  await expect(page).toHaveURL(/studio-preview=targets$/u);
  await expect(
    page.getByRole("button", { name: "Export", exact: true }),
  ).toBeEnabled();
  const exact = page.getByRole("button", { name: "2× payout", exact: true });
  await expect(exact).toContainText("7%");
  await exact.press("Enter");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const slider = inspector.getByRole("slider", { name: "Adjust chance" });
  const value = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  if (!box) throw new Error("Expected the slider to be visible.");
  const x = (chance: number) => box.x + 8 + ((box.width - 16) * chance) / 35;
  const y = box.y + box.height / 2;
  await page.mouse.move(x(7), y);
  await page.mouse.down();
  await page.mouse.move(x(7.5), y, { steps: 3 });
  await expect(
    inspector.locator('dl[aria-label="Changes to mix"]'),
  ).toContainText("17% →");
  await expect(page.locator('dl[aria-label="Planned totals"]')).toContainText(
    "96%",
  );
  await expect(page.locator('dl[aria-label="Planned totals"]')).toContainText(
    "35%",
  );
  await page.mouse.move(x(8), y, { steps: 3 });
  await expect(value).toHaveValue("8");
  await expect(page.locator('dl[aria-label="Changes to mix"]')).toContainText(
    "17% → 18%",
  );
  await page.mouse.up();
  await undo.click();
  await expect(value).toHaveValue("7");
  await expect(undo).toBeDisabled();
  await value.fill("8");
  await value.press("Enter");
  await expect(exact).toContainText("8%");
  await expect(
    inspector.locator('dl[aria-label="Changes to mix"]'),
  ).toContainText("17% → 18%");
  await slider.press("ArrowRight");
  await expect(value).toHaveValue("8.01");
  await value.selectText();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("8x"));
  await value.press("Control+V");
  await expect(value).toHaveValue("8x");
  await expect(inspector.getByRole("alert")).toContainText("last valid mix");
  await expect(exact).toContainText("8.01%");
  await inspector.getByRole("button", { name: "Restore valid values" }).click();
  await expect(value).toHaveValue("8.01");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("game-first and Targets share a session-only draft without writing a save", async ({
  page,
}) => {
  const gameRequests: object[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (!path.startsWith("/api/games") || method === "GET") return;
    const body = request.postDataJSON() as {
      version?: unknown;
      operation?: unknown;
    } | null;
    gameRequests.push({
      path,
      method,
      version: body?.version,
      operation: body?.operation,
    });
  });
  const chooserRead = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/games" &&
      response.request().method() === "POST",
  );
  await openPreviewChooser(page);
  expect((await chooserRead).ok()).toBe(true);
  await page
    .getByRole("button", { name: "Start 5×3 Lines", exact: true })
    .click();
  await expect(page).toHaveURL(/studio-preview=game$/u);
  await page.getByRole("button", { name: "Diamond", exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByLabel("Name", { exact: true }).fill("Sapphire");
  await inspector.getByRole("button", { name: "Apply changes" }).click();
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  await page
    .getByRole("button", { name: /^Reel 1, stop 3, Sapphire/u })
    .click();
  const swapStop = inspector.getByRole("button", { name: "Swap this stop" });
  await expect(swapStop).toBeVisible();
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  for (const name of ["Below 1×", "5× to <20×", "20× to <100×"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await inspector
      .getByRole("button", { name: "Lock range chance", exact: true })
      .click();
  }
  await page.getByRole("button", { name: "1× to <5×", exact: true }).click();
  await page.getByRole("button", { name: "2× payout", exact: true }).click();
  const chance = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await expect(swapStop).toBeHidden();
  await chance.fill("8");
  await expect(inspector.getByRole("alert")).toContainText(
    "unlock another range",
  );
  await expect(
    page.getByRole("button", { name: "2× payout", exact: true }),
  ).toContainText("7%");
  await chance.press("Escape");
  await expect(chance).toHaveValue("7");
  await page.getByRole("button", { name: "Game", exact: true }).click();
  await expect(chance).toBeHidden();
  await page.getByRole("button", { name: "Symbols", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sapphire", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sapphire", exact: true }).click();
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Sapphire",
  );
  await expect(
    page.getByText("Session-only draft", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Studio home" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard and return" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
  ).toBeVisible();
  expect(gameRequests.length).toBeGreaterThanOrEqual(1);
  for (const request of gameRequests) {
    expect(request).toEqual({
      path: "/api/games",
      method: "POST",
      version: 1,
      operation: { type: "list", scope: "owned" },
    });
  }
});

async function checkMouseDrag(
  page: Page,
  slider: Locator,
  value: Locator,
  undo: Locator,
) {
  const box = await slider.boundingBox();
  if (!box) throw new Error("Expected the slider to be visible.");
  const x = (chance: number) => box.x + 8 + ((box.width - 16) * chance) / 35;
  const y = box.y + box.height / 2;

  // Playwright exposes no mouse cancel. Deliver it to the live pointer gesture.
  await slider.evaluate((input) => {
    if (!(input instanceof HTMLInputElement))
      throw new Error("Expected a native range input.");
    input.addEventListener(
      "pointerdown",
      (event) => {
        input.addEventListener(
          "test-cancel-mouse-drag",
          () => {
            input.dispatchEvent(
              new PointerEvent("pointercancel", {
                bubbles: true,
                pointerId: event.pointerId,
                pointerType: "mouse",
              }),
            );
          },
          { once: true },
        );
      },
      { once: true },
    );
  });
  await value.focus();
  await page.mouse.move(x(7), y);
  await page.mouse.down();
  await page.mouse.move(x(10), y);
  await expect(value).toHaveValue("10");
  await slider.dispatchEvent("test-cancel-mouse-drag");
  await expect(value).toHaveValue("7");
  await page.mouse.up();
  await expect(value).toHaveValue("7");
  await expect(undo).toBeDisabled();

  await page.mouse.move(x(7), y);
  await page.mouse.down();
  await page.mouse.move(x(10), y);
  await expect(value).toHaveValue("10");
  await page.mouse.up();
  await expect(value).toHaveValue("10");
}

test("slider commits a drag and rolls back an interrupted drag", async ({
  page,
  hasTouch,
}) => {
  await choosePreview(page, "Quick start");
  const payout = page.getByRole("button", { name: "2× payout", exact: true });
  if (hasTouch) await payout.tap();
  else await payout.click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const slider = inspector.getByRole("slider", { name: "Adjust chance" });
  const value = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await slider.scrollIntoViewIfNeeded();
  if (hasTouch) await checkTouchDrag(page, inspector, slider, value, undo);
  else await checkMouseDrag(page, slider, value, undo);
  await undo.click();
  await expect(value).toHaveValue("7");
  await expect(undo).toBeDisabled();
});

async function checkTouchDrag(
  page: Page,
  inspector: Locator,
  slider: Locator,
  value: Locator,
  undo: Locator,
) {
  const touch = await page.context().newCDPSession(page);
  // A vertical swipe starting on the slider should still scroll the page.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await slider.scrollIntoViewIfNeeded();
  // Keep an invalid edit while a vertical swipe takes over the slider.
  await value.fill("7x");
  await value.press("Enter");
  await slider.scrollIntoViewIfNeeded();
  const startY = await page.evaluate(() => scrollY);
  const scrollBox = await slider.boundingBox();
  if (!scrollBox) throw new Error("Expected the slider to be visible.");
  const swipe = { x: scrollBox.x + 40, y: scrollBox.y + scrollBox.height / 2 };
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [swipe],
  });
  for (const offset of [15, 40, 80]) {
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ ...swipe, y: swipe.y + offset }],
    });
  }
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(startY);
  await expect(value).toHaveValue("7x");
  await inspector.getByRole("button", { name: "Restore valid values" }).click();
  await expect(value).toHaveValue("7");
  await expect(undo).toBeDisabled();
  await slider.scrollIntoViewIfNeeded();
  const dragBox = await slider.boundingBox();
  if (!dragBox) throw new Error("Expected the slider to be visible.");

  const point = (chance: number) => ({
    x: dragBox.x + 8 + ((dragBox.width - 16) * chance) / 35,
    y: dragBox.y + dragBox.height / 2,
  });
  for (const end of ["touchCancel", "touchEnd"] as const) {
    await value.focus();
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [point(7)],
    });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [point(10)],
    });
    await expect(value).toHaveValue("10");
    await touch.send("Input.dispatchTouchEvent", {
      type: end,
      touchPoints: [],
    });
    await expect(value).toHaveValue(end === "touchCancel" ? "7" : "10");
    if (end === "touchCancel") await expect(undo).toBeDisabled();
  }
  await touch.detach();
}

test("checks the live Targets plan and clears stale diagnostics without losing pending edits", async ({
  page,
}) => {
  await choosePreview(page, "Quick start");
  const panel = page.getByRole("region", { name: "Feasibility" });
  const status = panel.getByRole("status");
  const check = panel.getByRole("button", { name: "Check feasibility" });
  const exact = page.getByRole("button", { name: "2× payout", exact: true });
  await exact.click();
  const chance = page.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await chance.fill("8x");
  await expect(page.getByRole("alert")).toContainText("last valid mix");

  async function verifyReport() {
    const reply = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/studio/lines-feasibility",
    );
    await check.click();
    expect((await reply).ok()).toBe(true);
    await expect(status).toContainText(
      /Checked all reel-stop combinations|Used payout bounds/u,
    );
    await expect(
      status.getByText(/could not check|invalid feasibility report/u),
    ).toHaveCount(0);
  }

  await verifyReport();
  await expect(chance).toHaveValue("8x");
  await expect(exact).toContainText("7%");
  await chance.fill("8");
  await chance.press("Enter");
  await expect(exact).toContainText("8%");
  await expect(status).toBeEmpty();

  await verifyReport();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(exact).toContainText("7%");
  await expect(status).toBeEmpty();
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(exact).toContainText("8%");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
