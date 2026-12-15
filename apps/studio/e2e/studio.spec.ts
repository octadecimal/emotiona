import { expect, test } from "@playwright/test";
import type { Request } from "@playwright/test";

test("opens the labeled Solar Ridge example and returns to Welcome directly", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  await expect(page.getByText(/reloading or closing/i)).toBeVisible();

  await page.getByRole("button", { name: /explore solar ridge/i }).click();
  await expect(
    page.getByRole("heading", { name: "Solar Ridge" }),
  ).toBeFocused();
  await expect(page.getByText("Example", { exact: true })).toHaveCount(2);
  await expect(
    page.getByRole("spinbutton", { name: "Starting seed" }),
  ).toHaveValue("48291");
  await expect(
    page.getByRole("button", { name: /playback|edit targets/i }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Guided tour" })).toBeVisible();

  await page.getByRole("button", { name: "Welcome" }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeFocused();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("creates and replaces a same-name personal game in an in-memory session", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Create your game" }).click();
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
  await expect(page.getByText("Example", { exact: true })).toHaveCount(0);

  const newGame = page.getByRole("button", { name: "New game" });
  await newGame.click();
  await expect(
    page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(newGame).toBeFocused();

  await newGame.click();
  await page.getByRole("button", { name: "Discard and continue" }).click();
  await expect(gameName).toHaveValue("");
  await expect(gameName).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(newGame).toBeFocused();
  await expect(heading).toBeVisible();

  await newGame.click();
  await page.getByRole("button", { name: "Discard and continue" }).click();
  await gameName.fill("Solar Ridge");
  await gameName.press("Enter");
  await expect(heading).toBeFocused();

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
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  await expect(heading).toHaveCount(0);
});

test("keeps a long game name and header controls within the viewport", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Create your game" }).click();
  const longName = "Ridgeline".repeat(35);
  const gameName = page.getByRole("textbox", { name: "Game name" });
  await gameName.fill(longName);
  await gameName.press("Enter");
  await expect(page.getByRole("heading", { name: longName })).toBeVisible();
  await expect(page.getByRole("button", { name: "New game" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Welcome" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );
});

test("disables the landscape animation with reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator(".ridge-meteor")).toHaveCSS(
    "animation-name",
    "none",
  );
  await expect(page.locator(".ridge-stars circle").first()).toHaveCSS(
    "animation-name",
    "none",
  );
});
