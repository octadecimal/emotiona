import { expect, test as setup } from "@playwright/test";

setup("signs in as the Studio member", async ({ page }) => {
  const authFile = process.env.EMOTIONA_E2E_AUTH_FILE;
  if (!authFile) throw new Error("Missing Studio E2E auth state path");
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/u);
  await page.getByLabel("Username").fill("studio-member");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", {
      name:
        process.env.VITE_STUDIO_DEFAULT === "0"
          ? "Welcome to Emotiona Studio"
          : "Emotiona Studio",
      exact: true,
    }),
  ).toBeVisible();
  await page.context().storageState({ path: authFile });
});
