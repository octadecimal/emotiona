import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { openWorkspaceAction } from "./workspace-header-actions";

async function expectTouchTarget(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  const box = await control.boundingBox();
  if (!box) throw new Error("Expected a visible touch target");
  // Mobile emulation can introduce floating-point noise in the rectangle.
  expect(Number(box.width.toFixed(2))).toBeGreaterThanOrEqual(44);
  expect(Number(box.height.toFixed(2))).toBeGreaterThanOrEqual(44);
  return box;
}

async function expectDevelopmentHeader(page: Page) {
  const header = page.getByRole("banner");
  const account = header.getByRole("navigation", { name: "Account" });
  const help = account.getByRole("button", { name: "Help", exact: true });
  const development = account.getByText("Development", { exact: true });
  await expect(development).toBeInViewport({ ratio: 1 });
  expect(
    await development.evaluate((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      return range.getClientRects().length;
    }),
  ).toBe(1);
  const versionBox = await development.boundingBox();
  const helpBox = await expectTouchTarget(help);
  const logo = await header.locator(".brand img").boundingBox();
  if (!versionBox || !logo) throw new Error("Expected the version and logo");
  if ((page.viewportSize()?.width ?? Infinity) <= 320) {
    expect(logo.width).toBeCloseTo(27, 2);
  }
  const gap = Number(
    (helpBox.x - (versionBox.x + versionBox.width)).toFixed(2),
  );
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(4);
  const rowCenter = logo.y + logo.height / 2;
  expect(versionBox.y + versionBox.height / 2).toBeCloseTo(rowCenter, 0);
  for (const button of await account.getByRole("button").all()) {
    const box = await expectTouchTarget(button);
    expect(box.y + box.height / 2).toBeCloseTo(rowCenter, 0);
  }
}

async function expectWorkspaceHeader(page: Page) {
  const header = page.getByRole("banner");
  const logo = await expectTouchTarget(
    header.getByRole("button", { name: "Emotiona Studio home" }),
  );
  const help = await expectTouchTarget(
    header.getByRole("button", { name: "Help", exact: true }),
  );
  const tour = await expectTouchTarget(
    header.getByRole("button", { name: "Guided tour" }),
  );
  const menu = await expectTouchTarget(
    header.getByRole("button", { name: "Account menu" }),
  );
  expect(logo.y + logo.height / 2).toBeCloseTo(help.y + help.height / 2, 0);
  expect(help.x + help.width).toBeCloseTo(tour.x, 0);
  expect(tour.x + tour.width).toBeCloseTo(menu.x, 0);
  await expect(
    header.getByRole("button", { name: "Welcome", exact: true }),
  ).toHaveCount(0);
}

test("opens Help from Welcome, the workspace and both account pages", async ({
  page,
}, testInfo) => {
  await page.context().clearCookies();
  await page.goto("/sign-in?next=%2Fstudio%2F0");
  await expect(page.getByRole("button", { name: "Help" })).toHaveCount(0);
  await page.getByLabel("Username").fill("studio-root");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();

  const help = page.getByRole("button", { name: "Help", exact: true });
  const dialog = page.getByRole("dialog", {
    name: "How Emotiona builds slot math",
  });
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  const guide = dialog.getByRole("article", { name: "Emotiona help" });
  await expectDevelopmentHeader(page);

  if (testInfo.project.name === "desktop") {
    await page.setViewportSize({ width: 1000, height: 480 });
  }
  await help.press("Enter");
  await expect(close).toBeFocused();
  await expect(guide.getByText("fixed-payout", { exact: true })).toBeVisible();
  await expect(guide.getByRole("heading")).toHaveText([
    "Reel strips",
    "What the targets mean",
    "How the pool fills",
    "How the genetic algorithm works",
    "Why the test run matters",
  ]);
  await expect(guide.getByRole("list").getByRole("listitem")).toHaveCount(3);
  await page.keyboard.press("Tab");
  await expect(guide).toBeFocused();
  const testRun = guide.getByRole("heading", {
    name: "Why the test run matters",
  });
  await expect(testRun).not.toBeInViewport();
  await page.keyboard.press("End");
  await expect(testRun).toBeInViewport({ ratio: 1 });
  await expect(
    dialog.getByRole("heading", { name: "How Emotiona builds slot math" }),
  ).toBeInViewport({ ratio: 1 });
  await expectTouchTarget(close);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(help).toBeFocused();

  await page.getByRole("button", { name: "Create your game" }).click();
  await page.getByRole("textbox", { name: "Game name" }).fill("Help test");
  await page.getByRole("button", { name: "Create game", exact: true }).click();
  const workspace = page.getByRole("heading", { name: "Help test" });
  await expect(workspace).toBeVisible();
  await expectWorkspaceHeader(page);
  if (testInfo.project.name === "narrow-phone") {
    // A classic scrollbar can leave 305px of content in a 320px viewport.
    await page.setViewportSize({ width: 305, height: 640 });
    await expectWorkspaceHeader(page);
    await page.setViewportSize({ width: 320, height: 640 });
  }
  const budget = page.getByRole("spinbutton", { name: "Candidate budget" });
  await budget.fill("120000");
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  await expect(picker).toBeVisible({ timeout: 30_000 });
  const run = await picker.inputValue();
  expect(run).not.toBe("");
  const overview = page.getByRole("button", { name: "Overview", exact: true });
  await overview.click();
  await help.click();
  await close.click();
  await expect(help).toBeFocused();
  await expect(workspace).toBeVisible();
  await expect(overview).toHaveAttribute("aria-current", "page");
  await expect(picker).toHaveValue(run);

  await page.getByRole("button", { name: "Edit targets" }).click();
  await budget.fill("130000");
  await help.click();
  await close.click();
  await expect(help).toBeFocused();
  await expect(budget).toHaveValue("130000");

  for (const name of ["Your account", "Accounts"]) {
    await openWorkspaceAction(page, name);
    const heading = page.getByRole("heading", { name, exact: true });
    await expect(heading).toBeVisible();
    await expect(workspace).toBeHidden();
    await help.click();
    await expect(
      guide.getByText("fixed-payout", { exact: true }),
    ).toBeVisible();
    await close.click();
    await expect(help).toBeFocused();
    await expect(heading).toBeVisible();
    await page.getByRole("button", { name: "Back to Studio" }).click();
    await expect(workspace).toBeVisible();
    await expect(budget).toHaveValue("130000");
  }
  await picker.selectOption(run);
  await expect(picker).toHaveValue(run);
});
