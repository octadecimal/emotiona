import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

export function card(page: Page) {
  return page.locator(".tour-card[data-tour-stop]");
}

export function primary(page: Page) {
  return card(page).locator(".tour-card-actions .button-primary");
}

export function stepButton(page: Page, name: string) {
  return card(page).getByRole("button", { name, exact: true });
}

export async function show(page: Page, id: string, targetIndex = 0) {
  const dialog = card(page);
  await expect(dialog).toHaveAttribute("data-tour-stop", id);
  await expect(dialog).toHaveAttribute("data-tour-target", String(targetIndex));
  await expect(dialog).toBeVisible();
}

export async function next(page: Page, id: string, targetIndex = 0) {
  await primary(page).press("Enter");
  await show(page, id, targetIndex);
}

export async function backTo(page: Page, id: string, targetIndex = 0) {
  await stepButton(page, "Back").press("Enter");
  await show(page, id, targetIndex);
}

export async function skipExercise(page: Page, id: string, targetIndex = 0) {
  await stepButton(page, "Skip this exercise").press("Enter");
  await show(page, id, targetIndex);
}

export async function launchWorkspaceTour(page: Page) {
  await page
    .getByRole("button", { name: "Guided tour", exact: true })
    .press("Enter");
  await page
    .getByRole("menuitem", { name: "Take the full tour", exact: true })
    .press("Enter");
}

export async function reach(page: Page, id: string, targetIndex = 0) {
  const seen = new Set<string>();
  const dialog = card(page).and(page.locator(":visible"));
  const requested = `${id}:${targetIndex}`;
  const location = () =>
    dialog.evaluate(
      (element) => `${element.dataset.tourStop}:${element.dataset.tourTarget}`,
    );
  for (;;) {
    await expect(dialog).toBeVisible();
    const key = await location();
    if (key === requested) return;
    if (seen.has(key))
      throw new Error(`The tour stalled at ${key} on the way to ${requested}`);
    seen.add(key);
    const skip = stepButton(page, "Skip this exercise");
    await ((await skip.isVisible()) ? skip : primary(page)).press("Enter");
    await expect.poll(location).not.toBe(key);
  }
}
