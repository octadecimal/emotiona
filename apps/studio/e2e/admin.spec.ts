import { expect, test } from "@playwright/test";
import { openWorkspaceAction } from "./workspace-header-actions";
import type { Page } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

const welcome = (page: Page) =>
  page.getByRole("heading", { name: /Welcome (to Emotiona Studio|back)/u });

async function signIn(page: Page, username: string, password: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function signInAtRoot(page: Page, username: string, password: string) {
  await page.goto("/studio/0");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fstudio%2F0$/u);
  await signIn(page, username, password);
  await expect(welcome(page)).toBeVisible();
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function expectMemberCannotManage(page: Page) {
  await expect(
    page.getByRole("button", { name: "Accounts", exact: true }),
  ).toHaveCount(0);
  expect((await page.request.get("/api/admin/accounts")).status()).toBe(403);
}

async function addMember(page: Page, username: string, password: string) {
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Accounts", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Initial password").fill(password);
  await page.getByRole("button", { name: "Add member" }).click();
  await expect(page.getByText(`Added ${username}.`)).toBeVisible();
}

const row = (page: Page, username: string) =>
  page
    .getByRole("list", { name: "Accounts" })
    .getByRole("listitem")
    .filter({ has: page.getByText(username, { exact: true }) });

test("root creates a member who changes their password and cannot manage accounts", async ({
  page,
}, testInfo) => {
  const member = `e2e-${testInfo.project.name}-${Date.now().toString(36)}`;
  expect(member.length).toBeLessThanOrEqual(32);

  await signInAtRoot(page, "studio-root", "test");
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Accounts", exact: true }),
  ).toBeVisible();
  const rootRow = row(page, "studio-root");
  await expect(rootRow.getByText("Root", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Disable studio-root" }),
  ).toHaveCount(0);

  await addMember(page, member, "first-pass");
  const memberRow = row(page, member);
  await expect(memberRow.getByText("Member", { exact: true })).toBeVisible();
  await expect(memberRow.getByText("Active", { exact: true })).toBeVisible();
  await expectNoOverflow(page);

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in\?signed-out=1$/u);
  await signInAtRoot(page, member, "first-pass");
  await expect(welcome(page)).toBeVisible();
  await expectMemberCannotManage(page);

  await page.getByRole("button", { name: "Your account" }).click();
  await expect(
    page.getByRole("heading", { name: "Your account" }),
  ).toBeVisible();
  await page.getByLabel("Current password").fill("first-pass");
  await page.getByLabel("New password", { exact: true }).fill("second-pass");
  await page.getByLabel("Confirm new password").fill("second-pass");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(
    page.getByText("Password changed. Your other sessions were signed out."),
  ).toBeVisible();
  await expectNoOverflow(page);
  await expectMemberCannotManage(page);

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in\?signed-out=1$/u);
  await signInAtRoot(page, member, "second-pass");
  await expect(welcome(page)).toBeVisible();
  await expectMemberCannotManage(page);
});

test("root disables a member, who is signed out on the next request", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = `e2e-d-${testInfo.project.name.charAt(0)}-${Date.now().toString(36)}`;
  expect(member.length).toBeLessThanOrEqual(32);

  await signInAtRoot(page, "studio-root", "test");
  await addMember(page, member, "member-pass");

  const memberContext = await browser.newContext({
    baseURL: baseURL ?? "",
    viewport: page.viewportSize(),
    storageState: { cookies: [], origins: [] },
  });
  try {
    const memberPage = await memberContext.newPage();
    await signInAtRoot(memberPage, member, "member-pass");

    await page.getByRole("button", { name: `Disable ${member}` }).click();
    await page.getByRole("button", { name: "Disable account" }).click();
    await expect(page.getByText(`Disabled ${member}.`)).toBeVisible();
    await expect(row(page, member).getByText("Disabled")).toBeVisible();

    await memberPage
      .getByRole("button", { name: /Explore Solar Ridge/ })
      .click();
    await expect(memberPage).toHaveURL(
      /\/sign-in\?expired=1&next=%2Fstudio%2F0$/u,
    );
  } finally {
    await memberContext.close();
  }
});

test("generated runs survive a visit to Accounts", async ({ page }) => {
  await signInAtRoot(page, "studio-root", "test");
  await page.getByRole("button", { name: /Explore Solar Ridge/ }).click();
  await page.getByRole("spinbutton", { name: "Candidate budget" }).fill("2000");
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  await expect(picker).toBeVisible({ timeout: 30_000 });
  const run = await picker.inputValue();
  expect(run).not.toBe("");

  await openWorkspaceAction(page, "Accounts");
  await expect(
    page.getByRole("heading", { name: "Accounts", exact: true }),
  ).toBeVisible();
  await expect(picker).toBeHidden();
  await expect(page.getByRole("button", { name: "Account menu" })).toHaveCount(
    0,
  );
  await expectNoOverflow(page);
  await page.getByRole("button", { name: "Back to Studio" }).click();

  await expect(picker).toBeVisible();
  await expect(picker).toHaveValue(run);
  await expect(picker.getByRole("option")).toHaveCount(1);
  await expectNoOverflow(page);
});
