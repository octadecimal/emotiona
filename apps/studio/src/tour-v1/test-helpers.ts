import type { UserEvent } from "@testing-library/user-event";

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
