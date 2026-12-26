import { expect, type Page } from "@playwright/test";
import { isPhoneViewport } from "./studio-panels.ts";

export async function openTargetShape(page: Page) {
  if (isPhoneViewport(page)) {
    await page.getByRole("button", { name: "Change", exact: true }).click();
    return page.getByRole("dialog", { name: "Volatility & Target RTP" });
  }
  return page.getByRole("region", { name: "Volatility & Target RTP" });
}

export async function openTargetTool(page: Page, name: string) {
  await page.getByRole("button", { name: "Tools", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Targets tools" })
    .getByRole("button", { name, exact: true })
    .click();
}

export async function openMaximumReturnPolicy(page: Page) {
  await openTargetTool(page, "Maximum return policy");
  return page.getByRole("dialog", { name: "Maximum return", exact: true });
}

export async function setMaximumReturnPolicy(page: Page, kind: string) {
  const dialog = await openMaximumReturnPolicy(page);
  const policy = dialog.getByLabel("Maximum return policy", { exact: true });
  await policy.selectOption(kind);
  await expect(policy).toHaveValue(kind);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
}

export async function openFeatureContributions(page: Page) {
  const fields = page.getByRole("group", { name: "Target views" });
  const link = fields.getByRole("button", {
    name: "Feature contributions",
    exact: true,
  });
  await link.click();
  return page.getByRole("region", { name: "Round check" });
}
