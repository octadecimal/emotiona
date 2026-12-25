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

export async function clickWelcomeLiveTour(
  user: UserEvent,
  root: ParentNode = document,
): Promise<void> {
  await user.click(getWelcomeLiveTourButton(root));
}

export async function openTourPopover(user: UserEvent): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Tour" }));
  return screen.getByRole("dialog", { name: "Tour" });
}

/** Starts a stage or section tour, such as "Game tour", from All tours. */
export async function launchTourFromTour(
  user: UserEvent,
  buttonName: string,
): Promise<void> {
  const popover = await openTourPopover(user);
  await user.click(within(popover).getByRole("button", { name: "All tours" }));
  const list = within(popover).getByRole("list", { name: "All tours" });
  await user.click(
    within(list).getByRole("button", {
      name: new RegExp(`^${buttonName}( Current)?$`, "u"),
    }),
  );
}

export async function launchLiveTourFromTour(user: UserEvent): Promise<void> {
  const popover = await openTourPopover(user);
  await user.click(
    within(popover).getByRole("button", {
      name: /^(Start|Restart) live tour/u,
    }),
  );
}
