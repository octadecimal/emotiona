import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { launchTourFromTour } from "./tour-steps";

test.use({ storageState: { cookies: [], origins: [] } });

const welcome = (page: Page) =>
  page.getByRole("heading", { name: "Your games", exact: true });

async function signIn(page: Page, username: string, password: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function signInAtRoot(page: Page, username: string, password: string) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/u);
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
  const heading = page.getByRole("heading", { name: "Accounts", exact: true });
  if (!(await heading.isVisible())) {
    await page.getByRole("button", { name: "Accounts", exact: true }).click();
    await expect(heading).toBeVisible();
  }
  await page.getByRole("button", { name: "Add member", exact: true }).click();
  const form = page.getByRole("form", { name: "Add a member" });
  await form.getByLabel("Username").fill(username);
  await form.getByLabel("Initial password").fill(password);
  await form.getByRole("button", { name: "Add member" }).click();
  await expect(page.getByText(`Added ${username}.`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add member" })).toBeFocused();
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

  await page.getByRole("button", { name: "Back to Studio" }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in\?signed-out=1$/u);
  await signInAtRoot(page, member, "first-pass");
  await expect(welcome(page)).toBeVisible();
  await expectMemberCannotManage(page);
  for (const path of ["/accounts", "/operations"]) {
    await page.goto(path);
    await expect(page.getByRole("alert")).toHaveText(
      "Only the root account can manage accounts.",
    );
    await expect(
      page.getByRole("tablist", { name: "Admin sections" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Back to Studio" }).click();
    await expect(welcome(page)).toBeVisible();
  }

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
  await page.getByRole("button", { name: "Back to Studio" }).click();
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

    const memberTrigger = page.getByRole("button", { name: `View ${member}` });
    await memberTrigger.click();
    const phone = (page.viewportSize()?.width ?? 1280) <= 640;
    if (!phone) {
      const neutralColor = await page
        .getByRole("button", { name: "View studio-root" })
        .evaluate((root) => getComputedStyle(root).color);
      await expect(memberTrigger).toHaveCSS("color", neutralColor);
    }
    if (phone) {
      const sheet = page.getByRole("dialog", { name: "Account", exact: true });
      await expect(sheet).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(memberTrigger).toBeFocused();
      await memberTrigger.click();
    }
    const disable = page.getByRole("button", { name: `Disable ${member}` });
    const confirm = page.getByRole("alertdialog", {
      name: `Disable ${member}?`,
    });
    await disable.click();
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    await expect(disable).toBeFocused();
    await disable.click();
    if (phone) {
      const layers = await page.evaluate(() => {
        const z = (selector: string) =>
          Number(getComputedStyle(document.querySelector(selector)!).zIndex);
        return [
          z(".studio-account-shell header"),
          z(".account-inspector-scrim[data-studio-dialog]"),
          z(".account-inspector-sheet[data-studio-dialog]"),
          z(".ui-confirm-scrim[data-studio-dialog]"),
          z("[role=alertdialog][data-studio-dialog]"),
        ];
      });
      expect(
        layers.every(
          (layer, index) => index === 0 || layer > layers[index - 1]!,
        ),
      ).toBe(true);
    }
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      `**/api/admin/accounts/${member}/disable`,
      async (route) => {
        await pending;
        await route.continue();
      },
    );
    try {
      await confirm.getByRole("button", { name: "Disable account" }).click();
      await expect(confirm).toBeHidden();
      await expect(disable).toBeDisabled();
      await expect(page.locator(".account-details")).toBeFocused();
    } finally {
      release();
    }
    await expect(page.getByText(`Disabled ${member}.`)).toBeVisible();
    await expect(row(page, member).getByText("Disabled")).toBeVisible();
    if (phone) {
      await expect(memberTrigger).toBeFocused();
    }

    await memberPage.getByRole("button", { name: "Quick start" }).click();
    await memberPage
      .getByRole("button", { name: "Continue to Generate" })
      .click();
    await memberPage
      .getByRole("button", { name: "Start search", exact: true })
      .click();
    await expect(memberPage).toHaveURL(/\/sign-in\?expired=1/u);
  } finally {
    await memberContext.close();
  }
});

test("account pages keep draft context and Back returns to the open game", async ({
  page,
}) => {
  await signInAtRoot(page, "studio-root", "test");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  const shell = page.locator(".studio-shell");
  const phone = (page.viewportSize()?.width ?? 1280) <= 640;
  const name = await shell
    .locator(phone ? ".studio-shell-ptop-name" : ".studio-shell-gsw-name")
    .textContent();
  if (!name) throw new Error("The game title is missing");
  await shell
    .getByRole("button", {
      name: phone ? "More" : "Account menu (studio-root)",
    })
    .click();
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Accounts", exact: true }),
  ).toBeVisible();
  const bar = page.locator(".studio-account-shell header").first();
  await expect(bar.getByText(name, { exact: true })).toBeVisible();
  await expect(
    bar.getByText("Draft · not saved", { exact: true }),
  ).toBeVisible();
  for (const name of ["Undo", "Redo", "Playtest"]) {
    await expect(bar.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  const add = page.getByRole("button", { name: "Add member", exact: true });
  await add.click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(add).toBeFocused();
  await page.getByRole("tab", { name: "Operations" }).click();
  await expect(page).toHaveURL(/account-page=operations/u);
  await bar.getByRole("button", { name: "Account menu (studio-root)" }).click();
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Accounts" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("button", { name: "Back to Studio" }).click();
  await expect(shell.getByText(name, { exact: true }).first()).toBeVisible();
  await expect(
    shell.getByRole("button", { name: "Playtest", exact: true }).first(),
  ).toBeVisible();
});

test("password reset keeps focus and stays open while the reset is pending", async ({
  page,
}, testInfo) => {
  const member = `e2e-r-${testInfo.project.name.charAt(0)}-${Date.now().toString(36)}`;
  await signInAtRoot(page, "studio-root", "test");
  await addMember(page, member, "test");
  await page.getByRole("button", { name: `View ${member}` }).click();
  const trigger = page.getByRole("button", {
    name: `Reset password for ${member}`,
  });
  const dialog = page.getByRole("dialog", {
    name: `Reset password for ${member}`,
  });
  const password = dialog.getByLabel("New password");

  await trigger.click();
  await expect(password).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  let release!: () => void;
  const response = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    `**/api/admin/accounts/${member}/password`,
    async (route) => {
      await response;
      await route.continue();
    },
  );
  try {
    await trigger.click();
    await password.fill("test");
    await dialog
      .getByRole("button", { name: "Reset password", exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Resetting…" }),
    ).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
  } finally {
    release();
  }
  await expect(
    page.getByText(`Reset the password for ${member}.`),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("sign-out from an account page opened in a tour confirms the personal draft", async ({
  page,
}) => {
  await signInAtRoot(page, "studio-root", "test");
  const phone = (page.viewportSize()?.width ?? 1280) <= 640;
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  const name = await page
    .locator(phone ? ".studio-shell-ptop-name" : ".studio-shell-gsw-name")
    .textContent();
  await page.getByRole("button", { name: "Continue to Targets" }).click();
  await page.locator('[data-tour="targets-row-1"]').click();
  await page.locator('[data-tour="targets-lock-button"]').click();
  if (phone) {
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: "Done", exact: true }).click();
    await expect(sheet).toHaveCount(0);
  }

  await launchTourFromTour(page, "Targets tour");
  const sandbox = page.locator('[data-tour-sandbox="true"]');
  await expect(sandbox).toBeVisible();
  await sandbox
    .getByRole("button", {
      name: phone ? "More" : "Account menu (studio-root)",
    })
    .press("Enter");
  await page
    .getByRole("button", { name: "Your account", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Change password" }),
  ).toBeVisible();
  await expect(page.locator("[data-tour-card]:visible")).toHaveCount(0);
  const bar = page.locator(".studio-account-shell header").first();
  await expect(bar.getByText(name ?? "", { exact: true })).toBeVisible();
  const account = bar.getByRole("button", {
    name: "Account menu (studio-root)",
  });
  const confirm = page.getByRole("alertdialog", {
    name: "Discard session-only changes?",
  });
  async function askToSignOut() {
    await account.click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(confirm).toBeVisible();
  }
  await askToSignOut();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(account).toBeFocused();
  await expect(
    page.getByRole("heading", { name: "Your account" }),
  ).toBeVisible();
  await askToSignOut();
  await confirm.getByRole("button", { name: "Discard and sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in\?signed-out=1$/u);
});
