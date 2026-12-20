import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  gameMenuDialog,
  gameMenuTrigger,
  isPhoneViewport,
  openDraftMenu,
} from "./studio-panels";

export function welcomeLiveTourButton(page: Page) {
  return page.locator('button[data-tour="welcome-live-tour"]');
}

export async function launchWelcomeLiveTour(page: Page) {
  await welcomeLiveTourButton(page).click();
}

export async function launchStageTourFromHome(page: Page, stage = /^Game$/u) {
  await launchWelcomeLiveTour(page);
  const card = page.locator('[data-tour-card="active"]');
  await expect(card).toContainText("Spin a verified pool live");
  await card.getByRole("button", { name: "Next", exact: true }).click();
  await expect(card).toContainText("Balance exact payout targets");
  if (isPhoneViewport(page)) {
    // The live-tour spotlight intercepts pointer input outside its target.
    // More and Help are still reachable using their keyboard controls.
    await gameMenuTrigger(page).press("Enter");
    const more = gameMenuDialog(page);
    await expect(more).toBeVisible();
    await more
      .getByRole("button", { name: "Help for this stage", exact: true })
      .press("Enter");
  } else {
    await openHelpTourPopover(page);
  }
  const popover = page.getByRole("dialog", { name: "Live tour" });
  await popover
    .getByRole("list", { name: "Switch tour" })
    .getByRole("button", { name: stage })
    .press("Enter");
}

export async function openHelpTourPopover(page: Page) {
  if (isPhoneViewport(page)) {
    const more = await openDraftMenu(page);
    await more
      .getByRole("button", { name: "Help for this stage", exact: true })
      .click();
  } else {
    await page.getByRole("button", { name: "Help" }).click();
  }
  const popover = page.getByRole("dialog", { name: "Live tour" });
  await expect(popover).toBeVisible();
  return popover;
}

export async function selectHelpTourOption(
  popover: Locator,
  buttonName: string | RegExp,
  options?: { readonly expand?: string },
) {
  if (options?.expand) {
    const toggle = popover.getByRole("button", { name: options.expand });
    if ((await toggle.getAttribute("aria-expanded")) !== "true") {
      await toggle.click();
    }
  }
  await popover.getByRole("button", { name: buttonName }).click();
}

export async function launchTourFromHelp(
  page: Page,
  buttonName: string | RegExp,
  options?: { readonly expand?: string },
) {
  const popover = await openHelpTourPopover(page);
  await selectHelpTourOption(popover, buttonName, options);
}
