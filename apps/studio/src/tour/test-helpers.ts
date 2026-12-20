import { screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { isOnDemand } from "../model/registry";
import { studioRegistry } from "../studio/production";

/** Loads the stages and the tour once, so tests don't wait for their modules. */
export async function loadOnDemandCode(): Promise<void> {
  const { editors, playtest } = studioRegistry;
  const loads: Promise<unknown>[] = [import("./controller")];
  for (const { View } of Object.values(editors))
    if (isOnDemand(View)) loads.push(View.load());
  if (playtest && isOnDemand(playtest)) loads.push(playtest.load());
  await Promise.all(loads);
}

export function getWelcomeLiveTourButton(
  root: ParentNode = document,
): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(
    'button[data-tour="welcome-live-tour"]',
  );
  if (!button) {
    throw new Error(
      'Welcome live tour launcher (button[data-tour="welcome-live-tour"]) was not found.',
    );
  }
  return button;
}

export function getWelcomeStageTourButton(
  root: ParentNode = document,
  stage?: string,
): HTMLButtonElement {
  const selector =
    stage === undefined
      ? "button[data-tour-stage]"
      : `button[data-tour-stage="${stage}"]`;
  const button = root.querySelector<HTMLButtonElement>(selector);
  if (!button) {
    throw new Error(`Welcome stage tour launcher (${selector}) was not found.`);
  }
  return button;
}

export async function clickWelcomeLiveTour(
  user: UserEvent,
  root: ParentNode = document,
): Promise<void> {
  await user.click(getWelcomeLiveTourButton(root));
}

export async function clickWelcomeStageTour(
  user: UserEvent,
  options?: { readonly root?: ParentNode; readonly stage?: string },
): Promise<void> {
  await user.click(getWelcomeStageTourButton(options?.root, options?.stage));
}

export async function openHelpTourPopover(
  user: UserEvent,
): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Help" }));
  return screen.getByRole("dialog", { name: "Live tour" });
}

export async function launchTourFromHelp(
  user: UserEvent,
  buttonName: string | RegExp,
  options?: { readonly expand?: string },
): Promise<void> {
  const popover = await openHelpTourPopover(user);
  if (options?.expand !== undefined) {
    const toggle = within(popover).getByRole("button", {
      name: options.expand,
    });
    if (toggle.getAttribute("aria-expanded") !== "true") {
      await user.click(toggle);
    }
  }
  await user.click(within(popover).getByRole("button", { name: buttonName }));
}

export async function launchLiveTourFromHelp(user: UserEvent): Promise<void> {
  const popover = await openHelpTourPopover(user);
  const button = popover.querySelector<HTMLButtonElement>(
    "button.studio-help-quick-btn",
  );
  if (!button) {
    throw new Error(
      "Help live tour launcher (button.studio-help-quick-btn) was not found.",
    );
  }
  await user.click(button);
}
