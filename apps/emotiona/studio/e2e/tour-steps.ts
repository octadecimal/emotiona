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

export async function launchStageTourFromHome(
  page: Page,
  stage = /^Game tour/u,
) {
  await launchWelcomeLiveTour(page);
  const card = page.locator('[data-tour-card="active"]');
  await expect(card).toContainText("Spin a finished game live");
  await card.getByRole("button", { name: "Next", exact: true }).click();
  await expect(card).toContainText("Balance exact payout targets");
  if (isPhoneViewport(page)) {
    // The live-tour spotlight intercepts pointer input outside its target.
    // More and Tour are still reachable using their keyboard controls.
    await gameMenuTrigger(page).press("Enter");
    const more = gameMenuDialog(page);
    await expect(more).toBeVisible();
    await more
      .getByRole("button", { name: "Tour", exact: true })
      .press("Enter");
  } else {
    await openTourPopover(page);
  }
  const popover = page.getByRole("dialog", { name: "Tour", exact: true });
  await popover
    .getByRole("button", { name: "All tours", exact: true })
    .press("Enter");
  await popover
    .getByRole("list", { name: "All tours" })
    .getByRole("button", { name: stage })
    .press("Enter");
}

export async function openTourPopover(page: Page) {
  if (isPhoneViewport(page)) {
    const more = await openDraftMenu(page);
    await more.getByRole("button", { name: "Tour", exact: true }).click();
  } else {
    await page.getByRole("button", { name: "Tour", exact: true }).click();
  }
  const popover = page.getByRole("dialog", { name: "Tour", exact: true });
  await expect(popover).toBeVisible();
  return popover;
}

/**
 * Starts the live tour, or a stage or section tour from All tours. A string is a
 * tour's exact name, such as "Game tour".
 */
export async function selectTourOption(
  popover: Locator,
  buttonName: string | RegExp,
) {
  if (String(buttonName).includes("live tour")) {
    await popover.getByRole("button", { name: buttonName }).click();
    return;
  }
  await popover.getByRole("button", { name: "All tours", exact: true }).click();
  await popover
    .getByRole("list", { name: "All tours" })
    .getByRole("button", {
      name:
        typeof buttonName === "string"
          ? new RegExp(`^${buttonName}( Current)?$`, "u")
          : buttonName,
    })
    .click();
}

export async function launchTourFromTour(
  page: Page,
  buttonName: string | RegExp,
) {
  const popover = await openTourPopover(page);
  await selectTourOption(popover, buttonName);
}
