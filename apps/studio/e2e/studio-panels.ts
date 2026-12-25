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
  const tabs = page.getByRole("tablist", { name: "Utility panels" });
  if (!(await tabs.isVisible())) {
    if (isPhoneViewport(page)) {
      const more = await openDraftMenu(page);
      await more.locator("[data-inspector-trigger]").click();
    } else {
      await page.locator("[data-inspector-trigger]").click();
    }
  }
  const tab = tabs.getByRole("tab", {
    name: name === "Issues" ? /^Issues(?:, \d+ issues?)?$/u : name,
    exact: true,
  });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  return utilityPanel(page, name);
}

export async function closePhonePanelSheet(page: Page): Promise<void> {
  if (!isPhoneViewport(page)) return;
  const closeButton = page
    .getByRole("dialog")
    .getByRole("button", { name: "Done", exact: true });
  const deadline = Date.now() + 10_000;
  let clickError = "";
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
      await handle.click({ timeout: clickRemaining });
    } catch (error) {
      // The sheet can auto-close (detaching this exact button) while a
      // triggering action finishes; clicking the resolved ElementHandle
      // immediately rejects on detach instead of leaking a background click
      // onto a later phone sheet. Keep the reason in case it stays open.
      clickError = String(error);
    } finally {
      await handle.dispose();
    }
    if (!(await closeButton.isVisible())) {
      await expect(closeButton).toBeHidden();
      return;
    }
  }
  await expect(closeButton, clickError).toBeHidden();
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

/** Closes the Saved history or Personal library dialog over the game menu. */
export async function closeHistoryDialog(page: Page): Promise<void> {
  const dialog = page.locator(".studio-history-dialog");
  if (await dialog.isVisible()) {
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  }
}

export async function openDraftMenu(page: Page): Promise<Locator> {
  await closeHistoryDialog(page);
  const menu = gameMenuDialog(page);
  if (await menu.isVisible()) return menu;
  await closePhonePanelSheet(page);
  await gameMenuTrigger(page).click();
  await menu.waitFor({ state: "visible" });
  return menu;
}

export async function closeDraftMenu(page: Page): Promise<void> {
  await closeHistoryDialog(page);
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
  await page
    .locator(".studio-shell-top")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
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
    page
      .locator(".studio-shell-top")
      .getByRole("button", { name: "Undo", exact: true }),
  ).toBeDisabled();
}

export async function saveDraft(
  page: Page,
  name?: string,
  options?: { keepOpen?: boolean },
): Promise<Locator> {
  if (name !== undefined) await nameUnsavedDraft(page, name);
  const menu = await openDraftMenu(page);
  await menu.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(menu.getByText(/^(Draft saved|Saved)$/u).first()).toBeVisible();
  if (!options?.keepOpen) await closeDraftMenu(page);
  return menu;
}

/** Names a never-saved draft, which the first save then uses. */
export async function nameUnsavedDraft(
  page: Page,
  name: string,
): Promise<void> {
  const menu = await openDraftMenu(page);
  if (isPhoneViewport(page)) await expandManageGame(menu);
  await menu.getByRole("button", { name: "Rename", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Rename game" });
  await dialog.getByLabel("Game name").fill(name);
  await dialog.getByRole("button", { name: "Save name" }).click();
  await dialog.waitFor({ state: "hidden" });
}

export async function expandManageGame(menu: Locator): Promise<void> {
  const toggle = menu.getByRole("button", { name: "Manage game" });
  if ((await toggle.getAttribute("aria-expanded")) === "false") {
    await toggle.click();
  }
}

export async function openSavedHistory(
  page: Page,
  tab: "Draft steps" | "Revisions" | "Runs",
): Promise<Locator> {
  const dialog = page.getByRole("dialog", { name: "Saved history" });
  if (!(await dialog.isVisible())) {
    const menu = await openDraftMenu(page);
    await menu.getByRole("button", { name: "Saved history" }).click();
  }
  await dialog.getByRole("tab", { name: tab, exact: true }).click();
  return dialog;
}

export async function openPersonalLibrary(page: Page): Promise<Locator> {
  const menu = await openDraftMenu(page);
  await menu.getByRole("button", { name: "Personal library" }).click();
  return page.getByRole("dialog", { name: "Personal library" });
}

/** A revision's row, opened. */
export async function openRevision(
  dialog: Locator,
  name: string,
): Promise<Locator> {
  const literal = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const row = dialog.getByRole("button", {
    name: new RegExp(`^${literal} ?Version`, "u"),
  });
  if ((await row.getAttribute("aria-expanded")) === "false") await row.click();
  return row;
}

export async function openShareDialog(page: Page): Promise<Locator> {
  if (isPhoneViewport(page)) await openDraftMenu(page);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveClass(/studio-share-dialog/u);
  return dialog;
}

/** Waits for a stage to show its view, since most stages load on demand. */
export async function expectStageLoaded(page: Page): Promise<void> {
  await expect(page.locator(".studio-preview-work")).toBeVisible();
  await expect(page.locator(".studio-view-loading")).toHaveCount(0);
}

export async function confirmCandidatePayoutWarning(
  page: Page,
  applied = page.getByText(
    /Draft updated in one undoable revision · canonical/u,
  ),
) {
  const warning = page.getByRole("alertdialog", {
    name: "Planned payouts at risk",
  });
  await expect(warning.or(applied).first()).toBeVisible({ timeout: 10_000 });
  if (await warning.isVisible()) {
    await warning.getByRole("button", { name: "Apply anyway" }).click();
  }
  await expect(applied).toBeVisible();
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

export async function openWinRule(page: Page, name: RegExp): Promise<Locator> {
  const current = utilityPanel(page, "Inspector");
  if (!(await current.getByRole("heading", { name }).isVisible())) {
    await closePhonePanelSheet(page);
    await page
      .getByRole("group", { name: "Win rules", exact: true })
      .getByRole("button", { name })
      .click();
  }
  const panel = await openUtilityPanel(page, "Inspector");
  const more = panel.locator("details.studio-win-more");
  if ((await more.getAttribute("open")) === null)
    await more.getByText("Advanced").click();
  return panel;
}

export async function openPayAdvanced(inspector: Locator) {
  const advanced = inspector.locator("details.studio-pay-disclosure").first();
  if ((await advanced.getAttribute("open")) === null)
    await advanced.locator("summary").click();
}

export async function openRulesGrid(page: Page): Promise<Locator> {
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: /Grid and layout/u }).click();
  return openUtilityPanel(page, "Inspector");
}

export async function applyWinRules(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: "Apply win rules", exact: true })
    .click();
  const done = page
    .getByRole("dialog")
    .getByRole("button", { name: "Done", exact: true });
  if (
    isPhoneViewport(page) &&
    (await done.isVisible()) &&
    (await done.isEnabled())
  ) {
    await closePhonePanelSheet(page);
  }
}

export async function openRuleMatches(page: Page): Promise<Locator> {
  await closePhonePanelSheet(page);
  if (isPhoneViewport(page)) {
    await page.getByRole("button", { name: /^Matches/u }).click();
  }
  const panel = await openUtilityPanel(page, "Inspector");
  if (!isPhoneViewport(page)) {
    await panel.getByRole("tab", { name: "Matches", exact: true }).click();
  }
  return panel.getByRole("region", { name: "Evaluation trace" });
}

export async function selectSweepSetting(
  page: Page,
  sweep: Locator,
  name: "Mode" | "Seeds per point",
  value: string,
) {
  if (isPhoneViewport(page)) {
    const field = sweep.getByRole("combobox", { name, exact: true });
    if (!(await field.isVisible()))
      await sweep.getByText("More settings", { exact: true }).tap();
    await field.selectOption(value);
    return;
  }
  await sweep
    .getByRole("button", { name: "Sweep settings", exact: true })
    .click();
  await utilityPanel(page, "Parameter Sweep")
    .getByRole("combobox", { name, exact: true })
    .selectOption(value);
}

/** The mode picker is a select, or segments where the stage header is wide. */
export function modePicker(page: Page) {
  const select = page.getByRole("combobox", { name: "Game mode", exact: true });
  const segments = page.getByRole("radiogroup", {
    name: "Game mode",
    exact: true,
  });
  return { select, segments, control: select.or(segments) };
}

export async function expectMode(page: Page, label: string): Promise<void> {
  const { select, segments } = modePicker(page);
  await expect(
    select
      .locator("option:checked")
      .or(segments.getByRole("radio", { checked: true })),
  ).toHaveText(label);
}

export async function pickMode(page: Page, label: string): Promise<void> {
  const { select, segments, control } = modePicker(page);
  await expect(control).toBeVisible();
  if (await select.isVisible()) await select.selectOption({ label });
  else await segments.getByRole("radio", { name: label, exact: true }).click();
  await expectMode(page, label);
}

/** One mode: no desktop picker, and a disabled select on phones. */
export async function expectSingleMode(page: Page): Promise<void> {
  const { select, control } = modePicker(page);
  if (isPhoneViewport(page)) await expect(select).toBeDisabled();
  else await expect(control).toHaveCount(0);
}

/** The pressed option is raised with an edge; the others stay flat. */
export async function expectRaisedSelection(group: Locator): Promise<void> {
  const paint = (element: Element) => {
    const { backgroundColor, boxShadow } = getComputedStyle(element);
    return `${backgroundColor} ${boxShadow}`;
  };
  const pressed = group.locator('[aria-pressed="true"]');
  const other = group.locator('[aria-pressed="false"]').first();
  await expect(pressed).not.toHaveCSS("box-shadow", "none");
  await expect(other).toHaveCSS("box-shadow", "none");
  expect(await pressed.evaluate(paint)).not.toBe(await other.evaluate(paint));
}
