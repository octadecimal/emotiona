import type { Page } from "@playwright/test";

export async function openWorkspaceAction(page: Page, name: string) {
  const direct = page.getByRole("button", { name, exact: true });
  if (await direct.isVisible()) {
    await direct.press("Enter");
    return direct;
  }
  const menu = page.getByRole("button", { name: "Account menu" });
  await menu.press("Enter");
  await page.getByRole("menuitem", { name, exact: true }).press("Enter");
  return menu;
}
