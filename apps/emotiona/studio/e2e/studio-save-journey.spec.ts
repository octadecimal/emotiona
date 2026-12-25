import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  closeDraftMenu,
  closePhonePanelSheet,
  openDraftMenu,
  openSavedHistory,
  openStage,
  openUtilityPanel,
  saveDraft,
  utilityPanel,
  nameUnsavedDraft,
  expandManageGame,
  isPhoneViewport,
} from "./studio-panels";

const jobs = "/api/generation/jobs";
const unlinked =
  "Saved, but some results are not attached to this game yet. Studio will keep trying.";

test.use({
  actionTimeout: 15_000,
  storageState: { cookies: [], origins: [] },
});
// Both tests keep every run of one account.
test.describe.configure({ mode: "serial" });

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const results = (page: Page) =>
  page.getByRole("region", { name: "Saved results" });

async function signIn(page: Page, info: TestInfo) {
  await page.setViewportSize(
    info.project.name === "desktop"
      ? { width: 1440, height: 900 }
      : { width: 390, height: 844 },
  );
  await page.goto("/");
  await page
    .getByLabel("Username")
    .fill(
      info.project.name === "desktop"
        ? "save-journey-desktop"
        : "save-journey-phone",
    );
  await page.getByLabel("Password").fill("test");
  await button(page, "Sign in").click();
  await expect(page.getByRole("heading", { name: "Your games" })).toBeVisible();
}

/** Starts a search of the open draft, which has no game yet. */
async function startSearch(page: Page) {
  await openStage(page, "Generate");
  const start = button(page, "Start search");
  const budget = button(page, "Budget").first();
  await expect(start.or(budget).first()).toBeVisible();
  if (!(await start.isVisible())) await budget.click();
  const submitted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === jobs &&
      response.request().method() === "POST",
  );
  await start.click();
  const response = await submitted;
  expect(response.status(), await response.text()).toBe(202);
  expect(response.request().postDataJSON()).not.toHaveProperty("gameId");
  await closePhonePanelSheet(page);
  return ((await response.json()) as { id: string }).id;
}

async function finishSearch(page: Page, id: string) {
  await expect
    .poll(
      async () => {
        const job = await page.request.get(`${jobs}/${id}`);
        return ((await job.json()) as { state: string }).state;
      },
      { timeout: 60_000 },
    )
    .toBe("succeeded");
  const result = results(page).locator(`li[data-run-id="${id}"] button`);
  await expect(result.first()).toBeVisible({ timeout: 15_000 });
  if ((await result.first().getAttribute("aria-pressed")) !== "true")
    await result.first().click();
  await expect(result.first()).toHaveAttribute("aria-pressed", "true");
}

const visualKit = (page: Page) =>
  utilityPanel(page, "Export settings").getByRole("checkbox", {
    name: "Visual kit",
  });

async function openExport(page: Page) {
  await openStage(page, "Export");
  await expect(page.getByRole("heading", { name: "Verified" })).toBeVisible({
    timeout: 15_000,
  });
  await button(page, "Package").click();
  await openUtilityPanel(page, "Inspector");
  await utilityPanel(page, "Export settings")
    .getByRole("tablist", { name: "Export inspector view" })
    .getByRole("tab", { name: "Package", exact: true })
    .click();
}

async function expectAnalyzed(page: Page) {
  await openStage(page, "Analyze");
  await expect(
    page.getByRole("region", { name: "Analyze", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".studio-shell-locked-notice")).toHaveCount(0);
}

async function expectThisGameInHistory(page: Page, ...ids: string[]) {
  const menu = await openSavedHistory(page, "Runs");
  const history = menu.getByLabel("Run history", { exact: true });
  for (const id of ids)
    await expect(
      history.locator("li").filter({ hasText: id }).locator("summary"),
    ).toContainText("This game");
  await expect(
    history.getByText("No generation runs for this draft yet."),
  ).toHaveCount(0);
  await closeDraftMenu(page);
}

const starts = [
  {
    name: "Quick start",
    open: (page: Page) => button(page, "Quick start").click(),
  },
  {
    name: "a named Minimal game",
    open: async (page: Page, title: string) => {
      await button(page, "New game").click();
      const chooser = page.getByRole("dialog", { name: "New game" });
      await chooser.getByRole("radio", { name: /Minimal game/u }).check();
      await chooser.getByRole("textbox", { name: "Game name" }).fill(title);
      await chooser.getByRole("button", { name: "Create draft" }).click();
    },
  },
] as const;

for (const start of starts)
  test(`keeps the run made before the first save of ${start.name}`, async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(150_000);
    const title = `Journey ${randomUUID().slice(0, 8)}`;
    let run = "";

    await test.step("search, analyze and review the export unsaved", async () => {
      await signIn(page, info);
      await start.open(page, title);
      run = await startSearch(page);
      await finishSearch(page, run);
      await expectAnalyzed(page);
      await openExport(page);
      await expect(visualKit(page)).toBeDisabled();
      await closePhonePanelSheet(page);
    });

    await test.step("save, and see the run join the game in place", async () => {
      const linked = page.waitForResponse(
        (response) =>
          (
            response.request().postDataJSON() as {
              operation?: { type?: string };
            } | null
          )?.operation?.type === "linkRuns",
      );
      await saveDraft(page, title);
      const response = await linked;
      expect(response.status(), await response.text()).toBe(200);
      expect(await response.json()).toMatchObject({
        runs: [{ runId: run, result: "linked" }],
      });
      await openUtilityPanel(page, "Inspector");
      await expect(visualKit(page)).toBeEnabled();
      await closePhonePanelSheet(page);
      await expect(page.getByLabel("Generation run")).toHaveValue(run);
      await expectThisGameInHistory(page, run);
      await openStage(page, "Generate");
      const row = results(page).locator(`li[data-run-id="${run}"]`);
      await expect(row.locator(".ui-chip")).toHaveText("Matching result");
      await expect(row.getByRole("button").first()).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    await test.step("reopen the game in a clean browser", async () => {
      const context = await browser.newContext({
        viewport: page.viewportSize(),
        storageState: { cookies: [], origins: [] },
      });
      try {
        const clean = await context.newPage();
        await signIn(clean, info);
        const row = clean
          .locator("section.studio-welcome-saved")
          .getByRole("row")
          .filter({ hasText: title });
        await expect(row.getByText("Generated", { exact: true })).toBeVisible();
        await button(clean, `Open ${title}`).click();
        await openStage(clean, "Generate");
        const result = results(clean).locator(`li[data-run-id="${run}"]`);
        await expect(result.getByRole("button").first()).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await expect(result).not.toContainText("Account run");
        await expectAnalyzed(clean);
        await openExport(clean);
        await expect(clean.getByLabel("Generation run")).toHaveValue(run);
        await expect(visualKit(clean)).toBeEnabled();
        await closePhonePanelSheet(clean);
        await expectThisGameInHistory(clean, run);
      } finally {
        await context.close();
      }
    });
  });

test("keeps trying after failed saves and links, then deletes the runs with the game", async ({
  page,
  context,
}, info) => {
  test.setTimeout(150_000);
  const title = `Journey ${randomUUID().slice(0, 8)}`;
  const operationType = (data: unknown) =>
    (data as { operation?: { type?: string } } | null)?.operation?.type;
  await signIn(page, info);
  await button(page, "Quick start").click();
  const first = await startSearch(page);
  await finishSearch(page, first);

  // The first save fails, so the next search still belongs to no game.
  await page.route("**/api/games", (route) =>
    operationType(route.request().postDataJSON()) === "create"
      ? route.abort()
      : route.fallback(),
  );
  await nameUnsavedDraft(page, title);
  const menu = await openDraftMenu(page);
  await menu.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(menu.getByRole("alert").first()).toBeVisible();
  await closeDraftMenu(page);
  const second = await startSearch(page);

  // The save succeeds during that search, against a server without the action.
  await page.unrouteAll();
  await context.route("**/api/games", (route) =>
    operationType(route.request().postDataJSON()) === "linkRuns"
      ? route.fulfill({
          status: 400,
          json: {
            error: {
              code: "invalid_game_request",
              message: "Use a supported saved-game request.",
              path: null,
            },
          },
        })
      : route.fallback(),
  );
  const retry = await openDraftMenu(page);
  await retry.getByRole("button", { name: "Retry save", exact: true }).click();
  await expect(retry.getByText(/^(Draft saved|Saved)$/u).first()).toBeVisible();
  await closeDraftMenu(page);
  await expect(page.getByText(unlinked)).toBeVisible({ timeout: 20_000 });
  const url = page.url();
  const gameId = new URL(url).searchParams.get("studio-draft");
  await page.close();

  // Opening the game here again resumes. The first answer is lost on the way.
  await context.unrouteAll();
  // It is held until the game has opened without finding a result of its own.
  let lost = 0;
  let release = () => {};
  const opened = new Promise<void>((resolve) => (release = resolve));
  await context.route("**/api/games", async (route) => {
    if (
      operationType(route.request().postDataJSON()) !== "linkRuns" ||
      lost > 0
    )
      return route.fallback();
    lost += 1;
    await opened;
    expect((await route.fetch()).status()).toBe(200);
    await route.abort();
  });
  const reopened = await context.newPage();
  await expect
    .poll(
      async () => {
        const job = await reopened.request.get(`${jobs}/${second}`);
        return ((await job.json()) as { state: string }).state;
      },
      { timeout: 60_000 },
    )
    .toBe("succeeded");
  await reopened.goto(url);
  await openStage(reopened, "Generate");
  await expect(
    results(reopened).getByText(/^No matching saved result for this draft/u),
  ).toBeVisible();
  await openStage(reopened, "Analyze");
  await expect(reopened.locator(".sweep-locked-description")).toBeVisible();
  release();
  await expect
    .poll(
      () =>
        reopened.evaluate(() =>
          Object.keys(localStorage).filter((key) => key.includes("unlinked")),
        ),
      { timeout: 20_000 },
    )
    .toEqual([]);
  expect(lost).toBe(1);
  // The late link selects the newest run and unlocks Analyze without a reload.
  await expect(
    reopened.getByRole("combobox", { name: "Run", exact: true }),
  ).toHaveValue(second);
  await expect(reopened.locator(".sweep-locked-description")).toHaveCount(0);
  await openStage(reopened, "Export");
  await expect(reopened.getByLabel("Generation run")).toHaveValue(second);
  await expectThisGameInHistory(reopened, first, second);

  const owned = async () => {
    const history = await reopened.request.get("/api/generation/history");
    const { runs } = (await history.json()) as {
      runs: { id: string; gameId: string | null }[];
    };
    return runs.filter((run) => [first, second].includes(run.id));
  };
  expect((await owned()).map((run) => run.gameId)).toEqual([gameId, gameId]);

  const actions = await openDraftMenu(reopened);
  if (isPhoneViewport(reopened)) await expandManageGame(actions);
  await actions
    .getByRole("button", { name: "Delete permanently", exact: true })
    .first()
    .click();
  const dialog = reopened.getByRole("alertdialog");
  await expect(dialog).toContainText(
    "including runs made before its first save",
  );
  await dialog.getByRole("button", { name: "Delete permanently" }).click();
  await expect(
    reopened.getByRole("heading", { name: "Your games" }),
  ).toBeVisible();
  expect(await owned()).toEqual([]);
});
