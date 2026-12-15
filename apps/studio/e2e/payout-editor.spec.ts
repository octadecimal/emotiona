import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

const path = "/e2e/payout-editor/";
const oddsLabel = "100×+ draw odds";
const quotaLabel = "100×+ quota";
const oddsField = (page: Page) =>
  page.getByRole("textbox", { name: oddsLabel });
const previewDraft = (page: Page) => page.getByTestId("preview-draft");
const metric = (popover: Locator, label: string) =>
  popover.getByText(label, { exact: true }).locator("..").locator("dd");

async function openSlider(page: Page, field: Locator, label: string) {
  await field.press("Alt+ArrowDown");
  const popover = page.getByRole("dialog", { name: label });
  const slider = popover.getByRole("slider", { name: label });
  await expect(slider).toBeFocused();
  return { popover, slider };
}

test("tunes rare odds by keyboard and restores its opening value", async ({
  page,
}) => {
  await page.goto(path);
  await expect(
    page.getByRole("main", { name: "Payout editor preview" }),
  ).toBeVisible();
  const odds = oddsField(page);
  await expect(odds).toHaveValue("0.030");
  const { popover, slider } = await openSlider(page, odds, oddsLabel);
  await slider.press("ArrowRight");
  await expect(odds).toHaveValue("0.031");
  await expect(popover.getByText("190,323")).toBeVisible();
  await expect(slider).toHaveAttribute("aria-valuetext", "0.031%");
  await expect(
    page.getByRole("textbox", { name: "0× draw odds", exact: true }),
  ).toHaveValue("77.599");
  await popover.getByRole("button", { name: "Undo slider changes" }).click();
  await expect(odds).toHaveValue("0.030");
  await slider.press("Escape");
  await expect(popover).toBeHidden();
  await expect(odds).toBeFocused();
});

async function nativeDrag(page: Page, useTouch: boolean) {
  if (useTouch) {
    const cdp = await page.context().newCDPSession(page);
    return {
      start: (x: number, y: number) =>
        cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x, y }],
        }),
      move: (x: number, y: number) =>
        cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x, y }],
        }),
      end: () =>
        cdp.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        }),
      dispose: () => cdp.detach(),
    };
  }
  return {
    start: async (x: number, y: number) => {
      await page.mouse.move(x, y);
      await page.mouse.down();
    },
    move: (x: number, y: number) => page.mouse.move(x, y, { steps: 4 }),
    end: () => page.mouse.up(),
    dispose: async () => {},
  };
}

for (const [label, zeroLabel, readout] of [
  [oddsLabel, "0× draw odds", "Estimated draws"],
  [quotaLabel, "0× quota", "Retained RTP"],
] as const) {
  test(`updates ${label} and live math during the native gesture`, async ({
    page,
    isMobile,
  }) => {
    await page.goto(path);
    const field = page.getByRole("textbox", { name: label });
    const zero = page.getByRole("textbox", { name: zeroLabel, exact: true });
    const fixture = previewDraft(page);
    const initialSpec = await fixture.textContent();
    const initialValue = await field.inputValue();
    const initialZero = await zero.inputValue();
    const { popover, slider } = await openSlider(page, field, label);
    const live = metric(popover, readout);
    const fixedPosition = await popover.boundingBox();
    const box = await slider.boundingBox();
    if (!box || !fixedPosition)
      throw new Error("Slider is outside the viewport");
    const drag = await nativeDrag(page, isMobile);
    const y = box.y + box.height / 2;
    const values = new Set<string>();
    const readouts = new Set<string | null>();
    let value = initialValue;
    let liveValue = await live.textContent();
    let finalSpec: string | null;

    await drag.start(box.x + box.width / 2, y);
    try {
      for (const fraction of [0.23, 0.37, 0.54, 0.67]) {
        await drag.move(box.x + box.width * fraction, y);
        await expect(fixture).toHaveAttribute("data-phase", "editing");
        await expect(field).not.toHaveValue(value);
        if (liveValue !== null) await expect(live).not.toHaveText(liveValue);
        value = await field.inputValue();
        liveValue = await live.textContent();
        values.add(value);
        readouts.add(liveValue);
        await expect(slider).toHaveAttribute(
          "aria-valuetext",
          label === oddsLabel ? `${value}%` : `${value} retained outcomes`,
        );
      }
      expect(values.size).toBe(4);
      expect(readouts.size).toBe(4);
      expect(await popover.boundingBox()).toEqual(fixedPosition);
      await expect(zero).not.toHaveValue(initialZero);
      finalSpec = await fixture.textContent();
      expect(finalSpec).not.toBe(initialSpec);
    } finally {
      await drag.end();
      await drag.dispose();
    }
    await expect(fixture).toHaveAttribute("data-phase", "settled");
    await expect(field).toHaveValue(value);
    if (liveValue !== null) await expect(live).toHaveText(liveValue);
    expect(await fixture.textContent()).toBe(finalSpec);

    await popover.getByRole("button", { name: "Undo slider changes" }).click();
    await expect(field).toHaveValue(initialValue);
    await expect(zero).toHaveValue(initialZero);
    expect(await fixture.textContent()).toBe(initialSpec);
  });
}

test("explains why higher odds stop reducing the draw estimate", async ({
  page,
}) => {
  await page.goto(path);
  const odds = oddsField(page);
  await odds.fill("0.038");
  const { popover, slider } = await openSlider(page, odds, oddsLabel);
  const estimate = metric(popover, "Estimated draws");
  const limit = metric(popover, "Limited by");
  const increase = popover.getByRole("button", {
    name: `Increase ${oddsLabel}`,
  });

  await increase.click();
  await expect(odds).toHaveValue("0.039");
  await expect(estimate).toHaveText("151,283");
  await expect(limit).toHaveText("100×+");
  await increase.click();
  await expect(odds).toHaveValue("0.040");
  await expect(estimate).toHaveText("147,543");
  await expect(limit).toHaveText("<1×");
  await expect(page.getByRole("status")).toContainText("Limiting bucket: <1×.");
  await increase.click();
  await expect(odds).toHaveValue("0.041");
  await expect(estimate).toHaveText("147,543");
  await expect(limit).toHaveText("<1×");
  await slider.press("Escape");
  await expect(odds).toHaveValue("0.041");
  const summary = page.getByRole("complementary", { name: "Planned return" });
  await expect(
    summary.getByText("<1× is the limiting bucket.", { exact: false }),
  ).toBeVisible();
  await expect(summary.getByText("96.00%", { exact: true })).toBeVisible();
});

test("undo restores high-precision captured thresholds and respects deliberate precision", async ({
  page,
}) => {
  await page.goto(`${path}?fixture=variant`);
  const odds = oddsField(page);
  const zero = page.getByRole("textbox", { name: "0× draw odds", exact: true });
  const fixture = previewDraft(page);
  await expect(odds).toHaveValue("0.07792477435388");
  const exact = await fixture.textContent();
  const openingZero = await zero.inputValue();
  const { slider, popover } = await openSlider(page, odds, oddsLabel);
  await slider.press("ArrowRight");
  await expect(odds).toHaveValue("0.078925");
  await expect(zero).not.toHaveValue(openingZero);
  await popover.getByRole("button", { name: "Undo slider changes" }).click();
  await expect(odds).toHaveValue("0.07792477435388");
  await expect(zero).toHaveValue(openingZero);
  expect(await fixture.textContent()).toBe(exact);

  await slider.press("Escape");
  await odds.fill("0.080012");
  const manualSpec = await fixture.textContent();
  const manualZero = await zero.inputValue();
  await openSlider(page, odds, oddsLabel);
  await slider.press("ArrowRight");
  await expect(odds).toHaveValue("0.081012");
  await popover.getByRole("button", { name: "Undo slider changes" }).click();
  await expect(odds).toHaveValue("0.080012");
  await expect(zero).toHaveValue(manualZero);
  expect(await fixture.textContent()).toBe(manualSpec);

  await slider.press("Escape");
  await odds.fill("0.0800123");
  await expect(odds).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.getByRole("button", { name: `Adjust ${oddsLabel} with slider` }),
  ).toBeDisabled();
  await odds.fill("0.000001");
  await openSlider(page, odds, oddsLabel);
  await slider.press("Home");
  await expect(odds).toHaveValue("0.000001");
});

test("shows exact manual balance errors without moving the slider or taking focus", async ({
  page,
}) => {
  await page.goto(path);
  await page.getByRole("button", { name: "Auto-balance 0×" }).click();
  const odds = oddsField(page);
  const { popover, slider } = await openSlider(page, odds, oddsLabel);
  const before = await popover.boundingBox();
  await slider.press("ArrowRight");
  await expect(odds).toHaveValue("0.031");
  await expect(slider).toBeFocused();
  await expect(metric(popover, "Odds imbalance")).toHaveText("+0.001 pp");
  const after = await popover.boundingBox();
  expect(after?.x).toBe(before?.x);
  expect(after?.y).toBe(before?.y);
  const errors = page.getByRole("list", { name: "Payout validation errors" });
  await expect(errors).toContainText("Odds imbalance +0.001 pp.");
  await expect(page.getByRole("status")).toContainText(
    "Check payout fields for errors.",
  );
  expect(await previewDraft(page).textContent()).toBe("null");
  await slider.press("Escape");
  await expect(odds).toBeFocused();

  const zero = page.getByRole("textbox", { name: "0× draw odds", exact: true });
  await expect(zero).toHaveValue("77.600");
  await zero.fill("77.599");
  await expect(errors).toBeHidden();
  const quota = page.getByRole("textbox", { name: quotaLabel });
  const quotaSlider = await openSlider(page, quota, quotaLabel);
  await quotaSlider.slider.press("ArrowRight");
  await expect(metric(quotaSlider.popover, "Quota imbalance")).toHaveText("+1");
  await expect(errors).toContainText("Quota imbalance +1.");
  expect(await previewDraft(page).textContent()).toBe("null");
});

test("keeps ordinary tab order and returns focus to the slider trigger", async ({
  page,
  isMobile,
}) => {
  await page.goto(path);
  const balance = page.getByRole("button", { name: "Auto-balance 0×" });
  await balance.focus();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("textbox", { name: "<1× draw odds", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("textbox", { name: "<1× quota", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("textbox", { name: "1–2× draw odds", exact: true }),
  ).toBeFocused();

  const odds = oddsField(page);
  const trigger = page.getByRole("button", {
    name: `Adjust ${oddsLabel} with slider`,
  });
  await expect(trigger).toHaveAttribute("data-tour", "tune-100-plus-odds");
  if (!isMobile) {
    await expect(trigger).toHaveCSS("opacity", "0");
    await odds.hover();
  }
  await expect(trigger).toHaveCSS("opacity", "1");
  if (isMobile) await trigger.tap();
  else await trigger.click();
  const popover = page.getByRole("dialog", { name: oddsLabel });
  const slider = popover.getByRole("slider", { name: oddsLabel });
  await expect(slider).toBeFocused();
  if (!isMobile) {
    const editor = await odds.boundingBox();
    const panel = await popover.boundingBox();
    if (!editor || !panel)
      throw new Error("The payout field or slider is missing");
    expect(
      panel.x >= editor.x + editor.width || panel.x + panel.width <= editor.x,
    ).toBe(true);
  }
  await slider.press("Escape");
  await expect(trigger).toBeFocused();

  await openSlider(page, odds, oddsLabel);
  const undo = popover.getByRole("button", { name: "Undo slider changes" });
  await undo.focus();
  await page.keyboard.press("Tab");
  await expect(popover).toBeHidden();
  await expect(odds).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: quotaLabel })).toBeFocused();
});

test("fits the 320px phone and the visual viewport at 200% zoom", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The phone project supplies the 320px touch viewport.");
  await page.goto(path);
  const trigger = page.getByRole("button", {
    name: `Adjust ${oddsLabel} with slider`,
  });
  await trigger.tap();
  const popover = page.getByRole("dialog", { name: oddsLabel });
  const slider = popover.getByRole("slider", { name: oddsLabel });
  await expect(slider).toBeFocused();
  const cdp = await page.context().newCDPSession(page);
  try {
    const contentFits = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(contentFits).toEqual({ width: 320, content: 320 });
    const size = await trigger.boundingBox();
    expect(size?.width).toBeGreaterThanOrEqual(24);
    expect(size?.height).toBeGreaterThanOrEqual(40);
    await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await expect
      .poll(() => page.evaluate(() => window.visualViewport?.scale))
      .toBe(2);
    await expect
      .poll(() =>
        popover.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          const view = window.visualViewport;
          if (!view) return false;
          return (
            rect.left >= view.offsetLeft &&
            rect.right <= view.offsetLeft + view.width &&
            rect.top >= view.offsetTop &&
            rect.bottom <= view.offsetTop + view.height
          );
        }),
      )
      .toBe(true);
    await expect(slider).toBeFocused();
    await slider.press("ArrowRight");
    await expect(metric(popover, "Estimated draws")).toHaveText("190,323");
    expect(
      await popover
        .locator(".payout-slider-content")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    expect(
      await popover.evaluate((el) => ({
        reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
        animations: el.getAnimations({ subtree: true }).length,
      })),
    ).toEqual({ reduced: true, animations: 0 });
  } finally {
    await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    await cdp.detach();
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(popover).toBeHidden();
  await expect(oddsField(page)).toHaveValue("0.031");
});

test("returns to precise typing when the same field is clicked", async ({
  page,
}) => {
  await page.goto(path);
  const odds = oddsField(page);
  const { popover, slider } = await openSlider(page, odds, oddsLabel);
  await slider.press("ArrowRight");
  await odds.click();
  await expect(popover).toBeHidden();
  await expect(odds).toBeFocused();
  await odds.fill("0.101");
  const reopened = await openSlider(page, odds, oddsLabel);
  await expect(reopened.slider).toHaveAttribute("aria-valuetext", "0.101%");
});
