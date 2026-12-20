import { expect } from "@playwright/test";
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
      const more = await openDraftMenu(page);
      await more.getByRole("button", { name: /^Panels(?:,|\s|$)/u }).click();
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
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (!(await closeButton.isVisible())) return;
    const remaining = Math.max(1, deadline - Date.now());
    const handle = await closeButton
      .elementHandle({ timeout: Math.min(500, remaining) })
      .catch(() => null);
    if (!handle) {
      if (!(await closeButton.isVisible())) return;
      continue;
    }
    try {
      const clickRemaining = Math.max(1, deadline - Date.now());
      await handle.click({ timeout: Math.min(2_000, clickRemaining) });
    } catch {
      // The sheet can auto-close (detaching this exact button) while a
      // triggering action finishes; clicking the resolved ElementHandle
      // immediately rejects on detach instead of leaking a background click
      // onto a later phone sheet.
    } finally {
      await handle.dispose();
    }
    if (!(await closeButton.isVisible())) {
      await expect(closeButton).toBeHidden();
      return;
    }
  }
  await expect(closeButton).toBeHidden();
}

export function gameMenuDialog(page: Page): Locator {
  return isPhoneViewport(page)
    ? page.locator("#studio-more-sheet")
    : page.locator("#studio-game-menu");
}

export function gameMenuTrigger(page: Page): Locator {
  return isPhoneViewport(page)
    ? page.getByRole("button", { name: "More", exact: true })
    : page.locator(".studio-shell-gsw");
}

export async function openDraftMenu(page: Page): Promise<Locator> {
  const menu = gameMenuDialog(page);
  if (await menu.isVisible()) return menu;
  await closePhonePanelSheet(page);
  await gameMenuTrigger(page).click();
  await menu.waitFor({ state: "visible" });
  return menu;
}

export async function closeDraftMenu(page: Page): Promise<void> {
  const menu = gameMenuDialog(page);
  if (await menu.isVisible()) {
    if (isPhoneViewport(page)) {
      await menu.getByRole("button", { name: "Close menu" }).click();
    } else {
      await page.keyboard.press("Escape");
    }
    await menu.waitFor({ state: "hidden" });
  }
}

export async function clickStudioHome(page: Page): Promise<void> {
  const menu = await openDraftMenu(page);
  await menu.getByRole("button", { name: "Studio home", exact: true }).click();
}

export async function openAccountMenu(page: Page): Promise<Locator> {
  if (isPhoneViewport(page)) return openDraftMenu(page);
  const menu = page.getByRole("dialog", { name: "Account" });
  if (await menu.isVisible()) return menu;
  await page.getByRole("button", { name: /^Account menu/u }).click();
  await menu.waitFor({ state: "visible" });
  return menu;
}

export function playtestTrigger(page: Page): Locator {
  return isPhoneViewport(page)
    ? page.getByRole("button", { name: "Playtest", exact: true })
    : page.locator(".studio-shell-top").getByRole("button", {
        name: "Playtest",
        exact: true,
      });
}

export async function undoDraft(page: Page): Promise<void> {
  if (isPhoneViewport(page)) {
    const menu = await openDraftMenu(page);
    await menu.getByRole("button", { name: "Undo", exact: true }).click();
    await closeDraftMenu(page);
    return;
  }
  await page.getByRole("button", { name: "Undo", exact: true }).click();
}

export async function redoDraft(page: Page): Promise<void> {
  if (isPhoneViewport(page)) {
    const menu = await openDraftMenu(page);
    await menu.getByRole("button", { name: "Redo", exact: true }).click();
    await closeDraftMenu(page);
    return;
  }
  await page.getByRole("button", { name: "Redo", exact: true }).click();
}

export async function expectUndoDisabled(page: Page): Promise<void> {
  if (isPhoneViewport(page)) {
    const menu = await openDraftMenu(page);
    await expect(
      menu.getByRole("button", { name: "Undo", exact: true }),
    ).toBeDisabled();
    await closeDraftMenu(page);
    return;
  }
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeDisabled();
}

export async function saveDraft(
  page: Page,
  name?: string,
  options?: { keepOpen?: boolean },
): Promise<Locator> {
  const menu =
    name !== undefined
      ? await openSavedHistory(page)
      : await openDraftMenu(page);
  if (name !== undefined) {
    await menu.getByLabel("Draft name").fill(name);
  }
  await menu.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(menu.getByText(/^(Draft saved|Saved)$/u).first()).toBeVisible();
  if (!options?.keepOpen) await closeDraftMenu(page);
  return menu;
}

export async function openSavedHistory(page: Page): Promise<Locator> {
  const menu = await openDraftMenu(page);
  const toggle = menu.getByRole("button", { name: "Saved history" });
  if ((await toggle.getAttribute("aria-expanded")) === "false") {
    await toggle.click();
  }
  return menu;
}

/** Waits for a stage to show its view, since most stages load on demand. */
export async function expectStageLoaded(page: Page): Promise<void> {
  await expect(page.locator(".studio-preview-work")).toBeVisible();
  await expect(page.locator(".studio-view-loading")).toHaveCount(0);
}

export async function openStage(page: Page, name: string): Promise<void> {
  await closeDraftMenu(page);
  const button = page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name, exact: true });
  if (isPhoneViewport(page)) {
    await button.focus();
  }
  await button.click();
  await expectStageLoaded(page);
}
