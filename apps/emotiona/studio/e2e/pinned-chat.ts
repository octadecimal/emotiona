// Root's Studio with Ask Studio offered, for the pinned chat's specs.

import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

export async function openOrchard(page: Page) {
  await page.goto("/");
  await page.getByLabel("Username").fill("studio-root");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(askButton(page)).toBeVisible();
}

export const askButton = (page: Page) =>
  page.getByRole("button", { name: "Ask Studio", exact: true });
export const pinButton = (page: Page) =>
  page.getByRole("button", { name: "Pin beside the inspector", exact: true });
export const stage = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name, exact: true });
