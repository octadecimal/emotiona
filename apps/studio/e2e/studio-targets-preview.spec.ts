import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  clickStudioHome,
  closePhonePanelSheet,
  expectUndoDisabled,
  isPhoneViewport,
  openUtilityPanel,
  redoDraft,
  saveDraft,
  undoDraft,
  utilityPanel,
} from "./studio-panels";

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
  const ranges = page.getByRole("list", { name: "Round probability" });
  await expect(ranges.getByRole("listitem")).toHaveCount(6);
  expect(
    await ranges
      .getByRole("listitem")
      .evaluateAll((items) =>
        items.map((item) => getComputedStyle(item).backgroundColor),
      ),
  ).toEqual([
    "rgb(100, 116, 138)",
    "rgb(94, 190, 242)",
    "rgb(161, 138, 255)",
    "rgb(237, 145, 206)",
    "rgb(255, 189, 125)",
    "rgb(103, 137, 253)",
  ]);
  const phone = isPhoneViewport(page);
  await expect(page).toHaveURL(/studio-preview=targets$/u);
  await expect(
    page.getByRole("button", { name: "Export", exact: true }),
  ).toBeEnabled();
  const exact = page.getByRole("button", { name: "2× payout", exact: true });
  await expect(exact).toContainText("7%");
  await exact.press("Enter");
  const inspector = utilityPanel(page, "Inspector");
  const slider = inspector.getByRole("slider", { name: "Adjust chance" });
  const value = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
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
  await closePhonePanelSheet(page);
  await undoDraft(page);
  await expectUndoDisabled(page);
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(value).toHaveValue("7");
  await value.fill("8");
  await value.press("Enter");
  await expect(
    inspector.locator('dl[aria-label="Changes to mix"]'),
  ).toContainText("17% → 18%");
  await closePhonePanelSheet(page);
  await expect(exact).toContainText("8%");
  if (phone) await openUtilityPanel(page, "Inspector");
  await slider.press("ArrowRight");
  await expect(value).toHaveValue("8.01");
  await value.selectText();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("8x"));
  await value.press("Control+V");
  await expect(value).toHaveValue("8x");
  await expect(inspector.getByRole("alert")).toContainText("last valid mix");
  if (phone) {
    await expect(
      inspector.getByRole("button", { name: "Done", exact: true }),
    ).toBeDisabled();
  } else {
    await expect(exact).toContainText("8.01%");
  }
  await inspector.getByRole("button", { name: "Restore valid values" }).click();
  await expect(value).toHaveValue("8.01");
  await closePhonePanelSheet(page);
  if (phone) await expect(exact).toContainText("8.01%");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("shows known payout averages and saves one rebalance across reopening", async ({
  page,
  hasTouch,
}, testInfo) => {
  await page.setViewportSize(
    hasTouch ? { width: 390, height: 844 } : { width: 1280, height: 800 },
  );
  await choosePreview(page, "Quick start");
  const mix = page.getByRole("region", { name: "Planned payout mix" });
  const range = mix.getByRole("button", { name: "1× to <5×", exact: true });
  const exact = mix.getByRole("button", { name: "2× payout", exact: true });
  await expect(range).toHaveAccessibleDescription(/17% chance. 34 RTP points/u);
  await expect(range.locator(".studio-payout-average")).toHaveText("2×");
  await expect(
    mix
      .getByRole("button", { name: "No win" })
      .locator(".studio-payout-average"),
  ).toHaveText("—");
  if (hasTouch) await exact.tap();
  else await exact.click();
  const inspector = utilityPanel(page, "Inspector");
  const chance = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  const rebalance = inspector.locator('dl[aria-label="Changes to mix"]');
  await chance.fill("8");
  await chance.press("Enter");
  await expect(rebalance).toContainText("7% → 8%");
  await expect(rebalance.locator(".studio-mix-moved").first()).toBeVisible();
  await inspector
    .getByRole("button", { name: "Undo edit", exact: true })
    .click();
  await expect(chance).toHaveValue("7");
  await closePhonePanelSheet(page);
  await expectUndoDisabled(page);
  await redoDraft(page);
  await expect(exact).toContainText("8%");
  await saveDraft(page, `Payout mix ${testInfo.project.name} ${Date.now()}`);
  await page.goto(page.url());
  await expect(exact).toContainText("8%");
  await expect(mix.getByTitle("Balanced · 96% RTP and 35% hits")).toBeVisible();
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
  await page.getByRole("button", { name: "Symbols", exact: true }).click();
  const phone = isPhoneViewport(page);
  await page.getByRole("button", { name: "Diamond", exact: true }).click();
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByText("Symbol settings").click();
  await inspector.getByLabel("Name", { exact: true }).fill("Sapphire");
  await inspector.getByRole("button", { name: "Apply changes" }).click();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  await page
    .getByRole("button", { name: /^Reel 1, stop 3, Sapphire/u })
    .click();
  const swapStop = inspector.getByRole("button", { name: "Swap this stop" });
  await expect(swapStop).toBeVisible();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  for (const name of ["Below 1×", "5× to <20×", "20× to <100×"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await inspector
      .getByRole("button", { name: "Lock range chance", exact: true })
      .click();
    await closePhonePanelSheet(page);
  }
  await page.getByRole("button", { name: "1× to <5×", exact: true }).click();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "2× payout", exact: true }).click();
  const chance = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await expect(swapStop).toBeHidden();
  await chance.fill("8");
  await expect(inspector.getByRole("alert")).toContainText(
    "unlock another range",
  );
  if (phone) {
    await expect(
      inspector.getByRole("button", { name: "Done", exact: true }),
    ).toBeDisabled();
  } else {
    await expect(
      page.getByRole("button", { name: "2× payout", exact: true }),
    ).toContainText("7%");
  }
  await chance.press("Escape");
  await expect(chance).toHaveValue("7");
  await closePhonePanelSheet(page);
  if (phone) {
    await expect(
      page.getByRole("button", { name: "2× payout", exact: true }),
    ).toContainText("7%");
  }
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
  await closePhonePanelSheet(page);
  await expect(
    page.getByText("Draft · not saved", { exact: true }).first(),
  ).toBeVisible();
  await clickStudioHome(page);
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

async function checkMouseDrag(page: Page, slider: Locator, value: Locator) {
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
  await expectUndoDisabled(page);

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
  const phone = isPhoneViewport(page);
  const payout = page.getByRole("button", { name: "2× payout", exact: true });
  if (hasTouch) await payout.tap();
  else await payout.click();
  const inspector = utilityPanel(page, "Inspector");
  const slider = inspector.getByRole("slider", { name: "Adjust chance" });
  const value = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await slider.scrollIntoViewIfNeeded();
  if (hasTouch) await checkTouchDrag(page, inspector, slider, value);
  else await checkMouseDrag(page, slider, value);
  await closePhonePanelSheet(page);
  await undoDraft(page);
  await expectUndoDisabled(page);
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(value).toHaveValue("7");
});

async function checkTouchDrag(
  page: Page,
  inspector: Locator,
  slider: Locator,
  value: Locator,
) {
  const phone = isPhoneViewport(page);
  const touch = await page.context().newCDPSession(page);
  // A vertical swipe starting on the slider should still scroll its container.
  let restoredToExact = false;
  if (phone) {
    const canScroll = await inspector.evaluate(
      (sheet) => sheet.scrollHeight > sheet.clientHeight,
    );
    if (!canScroll) {
      await closePhonePanelSheet(page);
      await page.getByRole("button", { name: "1× to <5×", exact: true }).tap();
      restoredToExact = true;
    }
    await inspector.evaluate((sheet) => {
      sheet.scrollTop = sheet.scrollHeight;
    });
  } else {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  }
  await slider.scrollIntoViewIfNeeded();
  // Keep an invalid edit while a vertical swipe takes over the slider.
  const invalidText = restoredToExact ? "17x" : "7x";
  const validText = restoredToExact ? "17" : "7";
  await value.fill(invalidText);
  await value.press("Enter");
  await slider.scrollIntoViewIfNeeded();
  const startY = phone
    ? await inspector.evaluate((sheet) => sheet.scrollTop)
    : await page.evaluate(() => scrollY);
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
  if (phone) {
    if (startY > 0) {
      await expect
        .poll(() => inspector.evaluate((sheet) => sheet.scrollTop))
        .toBeLessThan(startY);
    }
  } else {
    await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(startY);
  }
  await expect(value).toHaveValue(invalidText);
  await inspector.getByRole("button", { name: "Restore valid values" }).click();
  await expect(value).toHaveValue(validText);
  if (phone) {
    await closePhonePanelSheet(page);
    await expectUndoDisabled(page);
    if (restoredToExact) {
      await page.getByRole("button", { name: "2× payout", exact: true }).tap();
    } else {
      await openUtilityPanel(page, "Inspector");
    }
  } else {
    await expectUndoDisabled(page);
  }

  for (const end of ["touchCancel", "touchEnd"] as const) {
    await value.focus();
    await slider.scrollIntoViewIfNeeded();
    const dragBox = await slider.boundingBox();
    if (!dragBox) throw new Error("Expected the slider to be visible.");
    const point = (chance: number) => ({
      x: dragBox.x + 8 + ((dragBox.width - 16) * chance) / 35,
      y: dragBox.y + dragBox.height / 2,
    });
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
    if (end === "touchCancel") {
      if (phone) {
        await closePhonePanelSheet(page);
        await expectUndoDisabled(page);
        await openUtilityPanel(page, "Inspector");
      } else {
        await expectUndoDisabled(page);
      }
    }
  }
  await touch.detach();
}

test("checks the live Targets plan and clears stale diagnostics without losing pending edits", async ({
  page,
}) => {
  await choosePreview(page, "Quick start");
  const phone = isPhoneViewport(page);
  const panel = page.getByRole("region", { name: "Feasibility" });
  const status = panel.getByRole("status");
  const check = panel.getByRole("button", { name: "Check feasibility" });
  const exact = page.getByRole("button", { name: "2× payout", exact: true });
  await exact.click();
  const inspector = utilityPanel(page, "Inspector");
  const chance = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await chance.fill("8x");
  await expect(inspector.getByRole("alert")).toContainText("last valid mix");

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

  if (phone) {
    await expect(
      inspector.getByRole("button", { name: "Done", exact: true }),
    ).toBeDisabled();
  } else {
    await verifyReport();
    await expect(chance).toHaveValue("8x");
    await expect(exact).toContainText("7%");
  }
  await chance.fill("8");
  await chance.press("Enter");
  await closePhonePanelSheet(page);
  await expect(exact).toContainText("8%");
  await expect(status).toBeEmpty();

  await verifyReport();
  await undoDraft(page);
  await expect(exact).toContainText("7%");
  await expect(status).toBeEmpty();
  await redoDraft(page);
  await expect(exact).toContainText("8%");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
