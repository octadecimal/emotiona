import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { sessionDraftTest as test } from "./session-draft-reads";
import {
  clickStudioHome,
  openDraftMenu,
  closePhonePanelSheet,
  expectUndoDisabled,
  isPhoneViewport,
  openStage,
  openUtilityPanel,
  redoDraft,
  saveDraft,
  undoDraft,
  utilityPanel,
} from "./studio-panels";
import { expectNoPageScroll, rect } from "./wide-layout";

async function openPreviewChooser(page: Page) {
  await page.goto("/?studio-preview=export");
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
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
  checkSavedGameReads,
}) => {
  await openPreviewChooser(page);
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
      .getByRole("switch", { name: "Lock chance", exact: true })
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
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await checkSavedGameReads();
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
      /This game can pay this mix|Estimated only/u,
    );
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
  const stale = "The game or mix changed after the last check.";
  // A phone cannot reach the panel behind the sheet, so it has no result yet.
  await expect(status).toHaveText(
    phone ? /See whether this game can pay this mix/u : stale,
  );

  await verifyReport();
  const checked = await status.innerText();
  await undoDraft(page);
  await expect(exact).toContainText("7%");
  await expect(status).toHaveText(stale);
  await redoDraft(page);
  await expect(exact).toContainText("8%");
  await expect(status).toHaveText(checked);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

async function openSection(page: Page, name: string) {
  await page.getByRole("button", { name, exact: true }).click();
}

/** Every visible part of the header status, at any width. */
function headerStatus(page: Page) {
  return page.locator(".studio-feasibility-chip:visible");
}

test("sends a feasibility check only when asked and drops it on leaving Targets", async ({
  page,
}) => {
  const sent: string[] = [];
  let release: () => void = () => undefined;
  let held = Promise.resolve();
  const hold = () => {
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
  };
  await page.route("**/api/studio/lines-feasibility", async (route) => {
    sent.push(route.request().postData() ?? "");
    await held;
    // The browser may already have dropped the request.
    await route.continue().catch(() => undefined);
  });
  const aborted: string[] = [];
  page.on("requestfailed", (request) => {
    if (request.url().endsWith("/api/studio/lines-feasibility"))
      aborted.push(request.url());
  });
  await choosePreview(page, "Quick start");
  const phone = isPhoneViewport(page);
  const panel = page.getByRole("region", { name: "Feasibility" });
  const check = panel.getByRole("button", { name: "Check feasibility" });
  const inspector = utilityPanel(page, "Inspector");
  await expect(headerStatus(page)).toHaveText("Feasibility not checked");

  // A drag, an invalid edit and Undo send nothing.
  await page.getByRole("button", { name: "2× payout", exact: true }).click();
  const slider = inspector.getByRole("slider", { name: "Adjust chance" });
  await slider.press("ArrowRight");
  const chance = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await chance.fill("8x");
  await chance.press("Escape");
  await closePhonePanelSheet(page);
  await undoDraft(page);
  expect(sent).toEqual([]);

  // A check survives a section switch and finishes there.
  hold();
  await check.click();
  await check.click({ force: true });
  await expect(headerStatus(page)).toHaveText("Checking feasibility…");
  await openSection(page, "Feature contributions");
  release();
  await expect(headerStatus(page)).toHaveText(/Feasible/u);
  await openSection(page, "Payout mix");
  await expect(panel.getByRole("status")).toContainText(
    "This game can pay this mix.",
  );
  expect(sent).toHaveLength(1);
  expect(aborted).toEqual([]);

  // Leaving Targets aborts a running check and keeps the last result.
  hold();
  await check.click();
  await openStage(page, "Game");
  await expect.poll(() => aborted.length).toBe(1);
  release();
  await openStage(page, "Targets");
  await expect(headerStatus(page)).toHaveText(/Feasible/u);
  await expect(check).not.toHaveAttribute("aria-disabled", "true");
  expect(sent).toHaveLength(2);

  if (!phone) {
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox").fill("feasibility");
    await page.getByRole("option", { name: "Check feasibility" }).click();
    await expect.poll(() => sent.length).toBe(3);
    await expect(headerStatus(page)).toHaveText(/Feasible/u);
  }

  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await expect(
    page.getByRole("button", { name: "Start search" }),
  ).toBeVisible();
});

test("fits the header status beside the actions at every width", async ({
  page,
}, testInfo) => {
  // The longest chips are "Feasibility not checked" and "Feasibility out of date".
  await choosePreview(page, "Quick start");
  // Each project covers the widths its browser stands for.
  const sizes =
    testInfo.project.name === "narrow-phone"
      ? ([
          [320, 640],
          [390, 844],
        ] as const)
      : ([
          [1440, 900],
          [1280, 720],
          [1024, 768],
          [390, 844],
        ] as const);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const section of ["Payout mix", "Feature contributions"]) {
      await openSection(page, section);
      await expect(headerStatus(page)).toHaveCount(1);
      await expect(headerStatus(page)).toBeInViewport();
      const title = await page
        .getByRole("heading", { name: section, level: 1 })
        .boundingBox();
      const next = await page
        .getByRole("button", { name: "Continue to Generate" })
        .boundingBox();
      if (!title || !next) throw new Error("Expected a title and an action.");
      expect(
        title.x + title.width <= next.x + 1 ||
          title.y + title.height <= next.y + 1 ||
          next.y + next.height <= title.y + 1,
      ).toBe(true);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
  }
});

/** Elements that stick out of their card, or whose own text is cut off. */
function clipped(card: Locator) {
  return card.evaluate((root) => {
    const limit = root.getBoundingClientRect().right + 0.5;
    return [...root.querySelectorAll("h2, button, b, strong, small, span, li")]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        if (box.width <= 1) return false;
        const button = element.tagName === "BUTTON";
        return (
          box.right > limit ||
          (button && element.scrollWidth > element.clientWidth)
        );
      })
      .map((element) => element.textContent);
  });
}

test("keeps the left column of a wide Payout mix whole and in tab order", async ({
  page,
}) => {
  const phone = isPhoneViewport(page);
  await page.setViewportSize(
    phone ? { width: 390, height: 844 } : { width: 1600, height: 900 },
  );
  await page.route("**/api/studio/lines-feasibility", (route) =>
    route.fulfill({
      json: {
        support: { method: "enumerated" },
        planHash: null,
        assessment: {
          blockers: [
            { code: "impossible-payout", payout: "1000000" },
            { code: "empty-range", lower: "5000000", upper: "10000000" },
            { code: "empty-range", lower: "20000000", upper: "100000000" },
          ],
          coverageGaps: [],
          export: "blocked",
        },
      },
    }),
  );
  await choosePreview(page, "Quick start");

  const menu = await openDraftMenu(page);
  await menu.getByRole("button", { name: "Preferences", exact: true }).click();
  const preferences = page.getByRole("dialog", { name: "Studio preferences" });
  await preferences
    .getByRole("radio", { name: "High (4 dec.)", exact: true })
    .click();
  await page.keyboard.press("Escape");

  // A range at 0%.
  await page.locator('[data-tour="targets-row-3"]').click();
  if (phone) await openUtilityPanel(page, "Inspector");
  const chance = utilityPanel(page, "Inspector").getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await chance.fill("0");
  await chance.press("Enter");
  await closePhonePanelSheet(page);

  // A custom RTP, which no preset matches.
  if (phone)
    await page.getByRole("button", { name: "Change", exact: true }).click();
  else await page.getByRole("button", { name: "Custom", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Custom RTP (%)").fill("95.4321");
  await dialog.getByRole("button", { name: "Apply RTP" }).click();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();

  const mix = page.locator(".studio-payout-mix");
  const shape = mix.locator(".studio-payout-shape");
  const feasibility = mix.locator(".studio-mix-feasibility");
  const table = mix.locator(".studio-payout-panel");
  const details = feasibility.getByRole("button", { name: "Details" });
  await feasibility.getByRole("button", { name: "Check feasibility" }).click();
  // A conflict opens Details by itself.
  await expect(details).toHaveAttribute("aria-expanded", "true");
  await expect(feasibility.getByRole("listitem")).toHaveCount(3);
  await expectNoPageScroll(page);

  if (phone) {
    expect((await rect(table)).y).toBeGreaterThanOrEqual(
      (await rect(feasibility)).bottom,
    );
    return;
  }

  for (const profile of await shape.locator(".studio-mix-vol-profile").all()) {
    await expect(profile).toHaveCSS("justify-content", "center");
    await expect(profile).toHaveCSS("text-align", "center");
  }
  expect(await clipped(shape)).toEqual([]);
  expect(await clipped(feasibility)).toEqual([]);
  expect(await clipped(table)).toEqual([]);
  const open = await rect(table);
  await details.click();
  expect((await rect(table)).y).toBeCloseTo(open.y, 0);
  expect((await rect(table)).x).toBeGreaterThanOrEqual(
    (await rect(shape)).right,
  );

  // Two presets per row in the narrow column, and RTP on one row.
  const profiles = shape.getByRole("group", { name: "Volatility profiles" });
  const first = await rect(profiles.getByRole("button").nth(0));
  expect((await rect(profiles.getByRole("button").nth(1))).y).toBe(first.y);
  expect((await rect(profiles.getByRole("button").nth(2))).y).toBeGreaterThan(
    first.y,
  );
  const presets = shape.getByRole("group", { name: "Target RTP presets" });
  const custom = shape.getByRole("button", { name: "Custom", exact: true });
  for (const preset of await presets.getByRole("button").all())
    expect((await rect(preset)).y).toBeCloseTo((await rect(custom)).y, 0);

  const stops = [
    ...(await presets.getByRole("button").all()),
    custom,
    details,
    feasibility.getByRole("button", { name: "Check feasibility" }),
    table.getByRole("button", { name: "View feature contributions" }),
    table.locator('[data-tour^="targets-row-"]').first(),
  ];
  await profiles.getByRole("button").last().focus();
  for (const stop of stops) {
    await page.keyboard.press("Tab");
    await expect(stop).toBeFocused();
  }
});
