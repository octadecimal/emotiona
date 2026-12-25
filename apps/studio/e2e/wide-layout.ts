import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  closeDraftMenu,
  closePhonePanelSheet,
  expectStageLoaded,
  isPhoneViewport,
  openDraftMenu,
  openUtilityPanel,
} from "./studio-panels";

export async function rect(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected a laid-out element.");
  return {
    ...box,
    right: box.x + box.width,
    bottom: box.y + box.height,
  };
}

export async function expectNoPageScroll(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

export async function setLayoutWidth(
  page: Page,
  layout: "full width" | "centered",
): Promise<void> {
  const menu = await openDraftMenu(page);
  const toggle = menu.getByRole("button", { name: /^Layout:/u });
  if (!(await toggle.innerText()).toLowerCase().includes(layout))
    await toggle.click();
  await expect(toggle).toHaveAccessibleName(new RegExp(layout, "iu"));
  await closeDraftMenu(page);
}

export async function setRail(page: Page, open: boolean): Promise<void> {
  const toggle = page.getByRole("button", {
    name: open ? "Expand rail" : "Collapse rail",
    exact: true,
  });
  if (await toggle.isVisible()) await toggle.click();
}

export async function setInspector(page: Page, open: boolean): Promise<void> {
  // Analyze names the panel after what it inspects, such as "Range inspector".
  const panel = page.getByRole("complementary", { name: /inspector$/iu });
  const toggle = open
    ? page.locator("[data-inspector-trigger]")
    : panel.getByRole("button", { name: /^Close /u });
  if (await toggle.isVisible()) await toggle.click();
  await expect(panel).toHaveCount(open ? 1 : 0);
}

/** Opens a starter from Home and runs a search on it. */
export async function searchStarter(
  page: Page,
  starter: string,
  preset: "Preview" | "Standard" = "Preview",
) {
  await page.getByRole("button", { name: starter }).click();
  if (starter === "Quick start")
    await page.getByRole("button", { name: "Continue to Generate" }).click();
  else
    await page
      .getByRole("navigation", { name: "Studio stages" })
      .getByRole("button", { name: "Generate", exact: true })
      .click();
  await expectStageLoaded(page);
  const budget = page.getByRole("group", { name: "Budget preset" });
  if (!(await budget.isVisible())) {
    if (isPhoneViewport(page)) await openUtilityPanel(page, "Inspector");
    await page
      .getByRole("tablist", { name: "Inspector views" })
      .getByRole("tab", { name: "Run" })
      .click();
  }
  await budget.getByRole("button", { name: preset, exact: true }).click();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Start search", exact: true }).click();
  await expect(
    page.getByText(/Budget reached|Search complete/u).first(),
  ).toBeVisible({
    timeout: 60_000,
  });
}

/** A section of rows stops at 1100px in a 1920px Full width window. */
export async function expectCappedRows(
  page: Page,
  target: Locator,
): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport || isPhoneViewport(page)) return;
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(target.first()).toBeVisible();
  for (const element of await target.all())
    expect((await rect(element)).width).toBeCloseTo(1100, 0);
  await expectNoPageScroll(page);
  await page.setViewportSize(viewport);
}
