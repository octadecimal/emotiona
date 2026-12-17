import type { Locator, Page } from "@playwright/test";

export function isPhoneViewport(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) <= 640;
}

export function utilityPanel(page: Page, name: string): Locator {
  return page.getByRole(isPhoneViewport(page) ? "dialog" : "complementary", {
    name,
  });
}

export async function openUtilityPanel(
  page: Page,
  name: string,
): Promise<Locator> {
  if (isPhoneViewport(page)) {
    const dialog = page.getByRole("dialog", { name });
    if (await dialog.isVisible()) return dialog;
    const sheet = page.getByRole("dialog");
    const closeButton = sheet.getByRole("button", { name: "Close panels" });
    if (await closeButton.isVisible()) {
      const back = sheet.getByRole("button", { name: "Back to panels" });
      if (await back.isVisible()) await back.click();
    } else {
      await page.getByRole("button", { name: /^Panels(?:,|$)/u }).click();
    }
    await page
      .getByRole("dialog", { name: "Panels" })
      .getByRole("button", { name: new RegExp(`^${name}(?:\\s|$)`, "u") })
      .click();
    return dialog;
  }
  const toggle = page
    .getByRole("group", { name: "Utility panels" })
    .getByRole("button", { name, exact: true });
  if ((await toggle.getAttribute("aria-expanded")) === "false") {
    await toggle.click();
  }
  return page.getByRole("complementary", { name });
}

export async function closePhonePanelSheet(page: Page): Promise<void> {
  if (!isPhoneViewport(page)) return;
  const closeButton = page
    .getByRole("dialog")
    .getByRole("button", { name: "Close panels" });
  if (await closeButton.isVisible()) {
    await closeButton.click();
    await closeButton.waitFor({ state: "hidden" });
  }
}

export async function openStage(page: Page, name: string): Promise<void> {
  const button = page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name, exact: true });
  if (isPhoneViewport(page)) {
    await button.focus();
  }
  await button.click();
}
