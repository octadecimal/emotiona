import { expect, test } from "@playwright/test";
import type { Request } from "@playwright/test";
import { expectStaticLandscape } from "./landscape-assertions";
import { openWorkspaceAction } from "./workspace-header-actions";

test.use({
  baseURL: `http://127.0.0.1:${process.env.EMOTIONA_E2E_API_PORT ?? "44178"}`,
  storageState: { cookies: [], origins: [] },
});

test.beforeEach(async ({ page }) => {
  await page.goto("/studio/0");
  await page.getByLabel("Username").fill("studio-member");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: /Welcome (to Emotiona Studio|back)/u }),
  ).toBeVisible();
});

test("opens the labeled Solar Ridge example and returns to Welcome directly", async ({
  page,
}) => {
  await page.goto("/studio/0");
  await expect(
    page.getByRole("heading", { name: /Welcome (to Emotiona Studio|back)/u }),
  ).toBeVisible();
  await expect(
    page.getByText(/Samples and replays live in this tab/i),
  ).toBeVisible();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expectStaticLandscape(page.locator(".welcome-frame"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );

  await page.getByRole("button", { name: /explore solar ridge/i }).click();
  await expect(
    page.getByRole("heading", { name: "Solar Ridge" }),
  ).toBeFocused();
  await expect(
    page.locator(".workspace-game-title").getByText("Example", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("spinbutton", { name: "Starting seed" }),
  ).toHaveValue("48291");
  await expect(
    page.getByRole("button", { name: /playback|edit targets/i }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Guided tour" })).toBeVisible();

  await page.getByRole("button", { name: "Emotiona Studio home" }).click();
  await expect(
    page.getByRole("heading", { name: /Welcome (to Emotiona Studio|back)/u }),
  ).toBeFocused();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("creates distinct same-name games and restores the URL after keyboard dismissals", async ({
  page,
  context,
}) => {
  await page.goto("/studio/0");
  await page.getByRole("button", { name: /Create your game/i }).click();
  const gameName = page.getByRole("textbox", { name: "Game name" });
  await expect(gameName).toBeFocused();
  await gameName.fill("   ");
  await gameName.press("Enter");
  await expect(page.getByRole("alert")).toHaveText(/enter a game name/i);
  await expect(gameName).toBeFocused();

  await gameName.fill("  Solar Ridge  ");
  const documentNavigations: string[] = [];
  const recordDocumentNavigation = (request: Request) => {
    if (
      request.isNavigationRequest() &&
      request.resourceType() === "document" &&
      request.frame() === page.mainFrame()
    ) {
      documentNavigations.push(request.url());
    }
  };
  page.on("request", recordDocumentNavigation);
  await gameName.press("Enter");
  const heading = page.getByRole("heading", { name: "Solar Ridge" });
  await expect(heading).toBeFocused();
  await expect(heading).toHaveJSProperty("textContent", "Solar Ridge");
  await expect(
    page.locator(".workspace-game-title").getByText("Example", { exact: true }),
  ).toHaveCount(0);

  const firstUrl = page.url();
  for (let attempt = 0; attempt < 2; attempt++) {
    const trigger = await openWorkspaceAction(page, "New game");
    await expect(gameName).toHaveValue("");
    await expect(gameName).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(heading).toBeVisible();
    await expect(page).toHaveURL(firstUrl);
  }
  await openWorkspaceAction(page, "New game");
  await expect(gameName).toBeFocused();
  await gameName.fill("Solar Ridge");
  await gameName.press("Enter");
  await expect(heading).toBeFocused();
  await expect(page).not.toHaveURL(firstUrl);
  const secondUrl = page.url();

  // Signing in is the only cookie; Studio stores nothing of its own.
  expect((await context.cookies()).map((cookie) => cookie.name)).toEqual([
    "__Host-emotiona_session",
  ]);
  expect(
    await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      databases: await indexedDB.databases(),
    })),
  ).toEqual({ local: 0, session: 0, databases: [] });

  page.off("request", recordDocumentNavigation);
  expect(documentNavigations).toEqual([]);
  await page.reload();
  await expect(page).toHaveURL(secondUrl);
  await expect(heading).toBeVisible();
  await page.goto(firstUrl);
  await expect(heading).toBeVisible();
});

test("keeps a long game name and header controls within the viewport", async ({
  page,
}) => {
  await page.goto("/studio/0");
  await page.getByRole("button", { name: /Create your game/i }).click();
  const longName = "Ridgeline".repeat(35);
  const gameName = page.getByRole("textbox", { name: "Game name" });
  await gameName.fill(longName);
  await gameName.press("Enter");
  await expect(page.getByRole("heading", { name: longName })).toBeVisible();
  await expectStaticLandscape(page.locator(".workspace-frame"));
  const identity = page
    .getByRole("banner")
    .getByText(longName, { exact: true });
  await expect(identity).toHaveCSS("text-overflow", "ellipsis");
  expect(
    await identity.evaluate((name) => name.scrollWidth > name.clientWidth),
  ).toBe(true);
  await expect(
    page.getByRole("button", { name: "Account menu" }),
  ).toBeInViewport();
  await expect(
    page.getByRole("button", { name: "Emotiona Studio home" }),
  ).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );
});
