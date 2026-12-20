import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  clickStudioHome,
  closeDraftMenu,
  closePhonePanelSheet,
  isPhoneViewport,
  openDraftMenu,
  openSavedHistory,
  openStage,
  saveDraft,
} from "./studio-panels";

test.use({
  storageState: { cookies: [], origins: [] },
  reducedMotion: "reduce",
});

function viewportForProject(projectName: string) {
  return projectName === "desktop"
    ? { width: 1280, height: 800 }
    : { width: 390, height: 844 };
}

async function signInUi(page: Page, username: string) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in/u);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
}

async function gamesOp(page: Page, operation: object) {
  return page.evaluate(async (operation) => {
    const { context } = (await (await fetch("/api/games")).json()) as {
      context: string;
    };
    const response = await fetch("/api/games", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 1, context, operation }),
    });
    return {
      status: response.status,
      data: (await response.json()) as Record<string, unknown>,
    };
  }, operation);
}

async function generationHistory(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch("/api/generation/history", {
      cache: "no-store",
    });
    const data = (await response.json()) as {
      runs: Array<{ id: string; bookmarked: boolean }>;
      measuredBytes: number;
      reservedBytes: number;
    };
    return { status: response.status, data };
  });
}

async function assertNoHorizontalOverflow(page: Page) {
  const dims = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    viewW: window.innerWidth,
  }));
  expect(dims.scrollW).toBeLessThanOrEqual(dims.viewW);
}

async function assertDialogControls(dialog: Locator) {
  const phone = isPhoneViewport(dialog.page());
  const heights = await dialog
    .locator(phone ? "button:visible, input:visible" : "button:visible")
    .evaluateAll((elements) =>
      elements.map((element) => element.getBoundingClientRect().height),
    );
  expect(heights.length).toBeGreaterThan(0);
  for (const height of heights) {
    if (phone) expect(height).toBeGreaterThanOrEqual(44);
    else expect(height).toBe(32);
  }
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
}

async function openRunRail(page: Page) {
  const saved = page.getByRole("region", { name: "Saved results" });
  if (await saved.isVisible().catch(() => false)) return;
  const runTab = page
    .getByRole("group", { name: "Inspector views" })
    .getByRole("button", { name: "Run" });
  if (await runTab.isVisible().catch(() => false)) {
    await runTab.click();
    await expect(saved).toBeVisible();
    return;
  }
  const budgetBtn = page
    .getByRole("region", { name: "Live search" })
    .getByRole("button", { name: "Budget", exact: true });
  await expect(budgetBtn).toBeVisible({ timeout: 30_000 });
  await budgetBtn.click();
  await expect(saved).toBeVisible();
}

async function deleteGameBestEffort(page: Page, gameId: string | null) {
  if (!gameId) return;
  await gamesOp(page, {
    type: "deleteGame",
    gameId,
    operationId: randomUUID(),
  }).catch(() => undefined);
}

test("completes full Studio 1.x saved-game lifecycle with bookmark reclamation and share revocation", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize(viewportForProject(testInfo.project.name));
  const owner =
    testInfo.project.name === "desktop" ? "saved-desktop" : "saved-phone";
  const guestName =
    testInfo.project.name === "desktop" ? "reader-desktop" : "reader-phone";
  const suffix = randomUUID().slice(0, 8);
  const initialName = `Lifecycle ${suffix}`;
  const renamedName = `Renamed ${suffix}`;
  let originalId: string | null = null;
  let copyId: string | null = null;

  try {
    await signInUi(page, owner);

    // 1. Save a Lines draft
    await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
    await saveDraft(page, initialName);
    originalId = new URL(page.url()).searchParams.get("studio-draft");
    expect(originalId).toBeTruthy();

    // 2. Name a revision, publish game, and share the revision
    const historyMenu = await openSavedHistory(page);
    await historyMenu.getByLabel("Revision name").fill("Baseline");
    await historyMenu.getByRole("button", { name: "Name revision" }).click();
    await expect(
      historyMenu.getByRole("button", { name: "Compare with current draft" }),
    ).toBeVisible();

    const shareRevision = historyMenu.getByRole("button", {
      name: "Share revision",
      exact: true,
    });
    const shareDialog = page.getByRole("alertdialog");
    async function publish(name: string) {
      await shareRevision.click();
      await expect(shareDialog).toHaveAccessibleName(`Share “${name}”?`);
      await assertDialogControls(shareDialog);
      await assertNoHorizontalOverflow(page);
      await shareDialog
        .getByRole("button", { name: "Make public and share" })
        .click();
      await expect(sharedLink).toBeFocused();
    }
    const sharedLink = historyMenu.getByRole("link", {
      name: "Shared revision link",
    });
    await publish("Baseline");
    await expect(sharedLink).toBeVisible();
    const sharedHref = await sharedLink.getAttribute("href");
    expect(sharedHref).toBeTruthy();
    let sharedRevisionId = new URL(sharedHref!).searchParams.get("revision");
    expect(sharedRevisionId).toBeTruthy();

    // Verify guest can read the shared revision before archiving
    const guestContext = await browser.newContext({
      viewport: viewportForProject(testInfo.project.name),
      storageState: { cookies: [], origins: [] },
    });
    const guestPage = await guestContext.newPage();
    try {
      await signInUi(guestPage, guestName);
      const first = {
        type: "revision",
        gameId: originalId,
        revisionId: sharedRevisionId,
      };
      await guestPage.goto(sharedHref!);
      await guestPage
        .getByRole("button", { name: "Copy shared revision" })
        .click();
      await expect(
        guestPage.getByRole("heading", { name: "Game overview" }),
      ).toBeVisible();
      const copyUrl = guestPage.url();
      const guestCopy = new URL(copyUrl).searchParams.get("studio-draft");
      expect(guestCopy).toBeTruthy();
      try {
        await historyMenu.getByRole("button", { name: "Make private" }).click();
        await expect(shareDialog).toHaveAccessibleName(
          `Make “${initialName}” private?`,
        );
        await assertDialogControls(shareDialog);
        await assertNoHorizontalOverflow(page);
        await shareDialog.getByRole("button", { name: "Make private" }).click();
        await expect(
          historyMenu.getByText("Private. Only you can open this game."),
        ).toBeFocused();
        await expect(sharedLink).toHaveCount(0);
        await expect(shareRevision).toBeVisible();
        expect((await gamesOp(guestPage, first)).status).toBe(404);
        await guestPage.reload();
        await expect(
          guestPage.getByRole("heading", { name: "Game overview" }),
        ).toBeVisible();
        await expect(guestPage).toHaveURL(copyUrl);
        await historyMenu.getByLabel("Revision name").fill("Follow-up");
        await historyMenu
          .getByRole("button", { name: "Name revision" })
          .click();
        await expect(
          historyMenu
            .getByRole("combobox", { name: "Revision", exact: true })
            .locator("option:checked"),
        ).toHaveText("Follow-up");
        await publish("Follow-up");
        sharedRevisionId = new URL(
          (await sharedLink.getAttribute("href"))!,
        ).searchParams.get("revision");
        expect(sharedRevisionId).not.toBe(first.revisionId);
        expect((await gamesOp(guestPage, first)).status).toBe(404);
        expect(
          (await gamesOp(guestPage, { ...first, revisionId: sharedRevisionId }))
            .status,
        ).toBe(200);
      } finally {
        await deleteGameBestEffort(guestPage, guestCopy);
      }
      await closeDraftMenu(page);

      // 3. Generate a Preview run for the saved game and bookmark it
      await openStage(page, "Generate");
      await openRunRail(page);
      await page
        .getByRole("group", { name: "Budget preset" })
        .getByRole("button", { name: "Preview", exact: true })
        .click();
      const jobResponse = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === "/api/generation/jobs" &&
          res.request().method() === "POST",
      );
      await page
        .getByRole("button", { name: "Start search", exact: true })
        .click();
      const submitted = await jobResponse;
      expect(submitted.status(), await submitted.text()).toBe(202);
      const job = (await submitted.json()) as { id: string };
      await expect(page.getByTestId("live-cursor")).toHaveText("512 / 512", {
        timeout: 30_000,
      });
      await openRunRail(page);
      await expect(
        page
          .getByRole("region", { name: "Saved results" })
          .getByRole("button", { name: `Result ${job.id.slice(0, 8)}` }),
      ).toBeVisible({ timeout: 30_000 });
      await closePhonePanelSheet(page);

      const savedMenu = await openSavedHistory(page);
      const runHistory = savedMenu.getByRole("region", { name: "Run history" });
      await runHistory
        .getByRole("button", { name: "Refresh run history" })
        .click();
      await runHistory
        .getByText(job.id.slice(0, 8), { exact: false })
        .first()
        .click();
      await runHistory.getByRole("button", { name: "Bookmark result" }).click();
      await expect(
        runHistory.getByRole("button", { name: "Remove bookmark" }),
      ).toBeVisible();

      const beforeDeleteHistory = await generationHistory(page);
      expect(beforeDeleteHistory.status).toBe(200);
      expect(beforeDeleteHistory.data.reservedBytes).toBeGreaterThan(0);
      expect(
        beforeDeleteHistory.data.runs.some(
          (run) => run.id === job.id && run.bookmarked,
        ),
      ).toBe(true);

      // 4. Return to Welcome, search for the game, rename, duplicate, archive, restore
      await savedMenu
        .getByRole("button", { name: "Open another Lines draft" })
        .click();
      await expect(
        page.getByRole("heading", { name: "Your games", exact: true }),
      ).toBeVisible();

      const browserSection = page.getByRole("region", {
        name: "Saved Lines drafts",
      });
      await browserSection.getByLabel("Search saved games").fill(initialName);
      await expect(
        browserSection.getByRole("button", {
          name: `Open ${initialName}`,
          exact: true,
        }),
      ).toBeVisible();

      // Rename from Welcome row
      await gameAction(page, initialName, `Rename ${initialName}`);
      const renameDialog = page.getByRole("dialog", { name: "Rename game" });
      const renameInput = renameDialog.getByLabel("Game name");
      await renameInput.fill(renamedName);
      await renameDialog.getByRole("button", { name: "Save name" }).click();
      await expect(renameDialog).toBeHidden();

      await browserSection.getByLabel("Search saved games").fill(renamedName);
      await expect(
        browserSection.getByRole("button", {
          name: `Open ${renamedName}`,
          exact: true,
        }),
      ).toBeVisible();

      // Duplicate from Welcome row and verify copy exists
      const duplicateResponse = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === "/api/games" &&
          res.request().method() === "POST" &&
          (res.request().postData() ?? "").includes('"duplicateGame"'),
      );
      await gameAction(page, renamedName, `Duplicate ${renamedName}`);
      const dupPayload = (await (await duplicateResponse).json()) as {
        gameId: string;
        title: string;
      };
      copyId = dupPayload.gameId;
      expect(copyId).not.toBe(originalId);
      const copyTitle = dupPayload.title;
      await expect(
        browserSection.getByRole("button", {
          name: `Open ${copyTitle}`,
          exact: true,
        }),
      ).toBeVisible();

      // Archive the public game (requires confirmation AlertDialog)
      await gameAction(page, renamedName, `Archive ${renamedName}`);
      const archiveDialog = page.getByRole("alertdialog", {
        name: new RegExp(`Archive “${renamedName}”\\?`, "u"),
      });
      await expect(archiveDialog).toBeVisible();
      await archiveDialog.getByRole("button", { name: "Archive game" }).click();
      await expect(archiveDialog).toBeHidden();
      await expect(
        browserSection.getByRole("button", {
          name: `Open ${renamedName}`,
          exact: true,
        }),
      ).toHaveCount(0);

      // Verify independent copy remains active
      await expect(
        browserSection.getByRole("button", {
          name: `Open ${copyTitle}`,
          exact: true,
        }),
      ).toBeVisible();

      // Verify guest access to public game and shared revision is revoked (404)
      expect(
        (await gamesOp(guestPage, { type: "detail", gameId: originalId }))
          .status,
      ).toBe(404);
      expect(
        (
          await gamesOp(guestPage, {
            type: "revision",
            gameId: originalId,
            revisionId: sharedRevisionId,
          })
        ).status,
      ).toBe(404);

      // Switch to Archived tab, find archived game, and Restore
      const scopes = browserSection.getByRole("group", {
        name: "Saved game filter",
      });
      await scopes.getByRole("button", { name: /^Archived/u }).click();
      await gameAction(page, renamedName, `Restore ${renamedName}`);
      await expect(
        browserSection
          .getByRole("row")
          .filter({ hasText: renamedName })
          .filter({ hasNotText: copyTitle }),
      ).toHaveCount(0);

      // Post-restore privacy invariants: restored game stays private and shared links stay revoked
      const restoredDetail = await gamesOp(page, {
        type: "detail",
        gameId: originalId,
      });
      expect(restoredDetail.status).toBe(200);
      expect(restoredDetail.data).toMatchObject({
        visibility: "private",
        archivedAt: null,
      });
      expect(
        (await gamesOp(guestPage, { type: "detail", gameId: originalId }))
          .status,
      ).toBe(404);
      expect(
        (
          await gamesOp(guestPage, {
            type: "revision",
            gameId: originalId,
            revisionId: sharedRevisionId,
          })
        ).status,
      ).toBe(404);

      // Switch back to Active, open the restored game, and delete permanently from draft
      await scopes.getByRole("button", { name: /^Active/u }).click();
      await browserSection
        .getByRole("button", { name: `Open ${renamedName}`, exact: true })
        .click();
      await expect(
        page.getByRole("navigation", { name: "Studio stages" }),
      ).toBeVisible();

      const draftMenu = isPhoneViewport(page)
        ? await openSavedHistory(page)
        : await openDraftMenu(page);
      const manageGroup = draftMenu.getByRole("group", {
        name: "Manage saved game",
      });
      await manageGroup
        .getByRole("button", { name: "Delete permanently" })
        .click();
      const deleteDialog = page.getByRole("alertdialog", {
        name: new RegExp(`Delete “${renamedName}” permanently\\?`, "u"),
      });
      await expect(deleteDialog).toContainText(
        "permanently removes the saved draft, its named revisions, and generation runs or exports linked to this saved game",
      );
      await deleteDialog
        .getByRole("button", { name: "Delete permanently" })
        .click();

      // Verify clean return to Welcome, game removed, copy survives, quota reclaimed
      await expect(
        page.getByRole("heading", { name: "Your games", exact: true }),
      ).toBeVisible();
      await expect(page).not.toHaveURL(/studio-draft=/u);
      originalId = null;

      await browserSection.getByLabel("Search saved games").fill(renamedName);
      await expect(
        browserSection.getByRole("button", {
          name: `Open ${renamedName}`,
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(
        browserSection.getByRole("button", {
          name: `Open ${copyTitle}`,
          exact: true,
        }),
      ).toBeVisible();

      const afterDeleteHistory = await generationHistory(page);
      expect(afterDeleteHistory.status).toBe(200);
      expect(
        afterDeleteHistory.data.runs.some((run) => run.id === job.id),
      ).toBe(false);
      expect(afterDeleteHistory.data.reservedBytes).toBeLessThan(
        beforeDeleteHistory.data.reservedBytes,
      );
      expect(afterDeleteHistory.data.measuredBytes).toBeLessThan(
        beforeDeleteHistory.data.measuredBytes,
      );

      await assertNoHorizontalOverflow(page);
    } finally {
      await guestContext.close();
    }
  } finally {
    await deleteGameBestEffort(page, originalId);
    await deleteGameBestEffort(page, copyId);
  }
});

async function gameAction(page: Page, game: string, action: string) {
  await page
    .getByRole("button", { name: `Actions for ${game}`, exact: true })
    .click();
  await page.getByRole("button", { name: action, exact: true }).click();
}

test("manages a game without a Studio draft from Welcome across desktop and phone", async ({
  page,
}, testInfo) => {
  await page.setViewportSize(viewportForProject(testInfo.project.name));
  const owner =
    testInfo.project.name === "desktop" ? "saved-desktop" : "saved-phone";
  const suffix = randomUUID().slice(0, 8);
  const title = `No Draft ${suffix}`;
  const renamed = `No Draft Renamed ${suffix}`;
  const copyTitle = `${renamed} (Copy)`;
  const noDraft =
    "This game has no Studio draft, so it can't be opened. Its saved data is kept. You can rename, archive or delete it under Saved games.";
  const createdIds = new Set<string>();

  const saved = page.getByRole("region", { name: "Saved games", exact: true });
  const row = (name: string) =>
    saved.getByRole("row").filter({ hasText: name });
  const scope = (name: "Active" | "Archived") =>
    saved.getByRole("button", { name: new RegExp(`^${name}\\s*\\d+$`, "u") });

  // Following an old link must only read the game.
  const operations: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST") return;
    if (new URL(request.url()).pathname !== "/api/games") return;
    const body = request.postDataJSON() as { operation: { type: string } };
    operations.push(body.operation.type);
  });
  const reads = [
    "list",
    "studioSummaries",
    "listStudioTemplates",
    "detail",
    "versionedDraft",
  ];

  try {
    await signInUi(page, owner);
    const created = await gamesOp(page, {
      type: "create",
      operationId: randomUUID(),
      title,
      visibility: "private",
    });
    expect(created.status).toBe(200);
    const gameId = String(created.data.gameId);
    createdIds.add(gameId);

    operations.length = 0;
    await page.goto(`/games/${gameId}`);
    await expect(page.getByRole("alert")).toHaveText(noDraft);
    await expect(page).toHaveURL(/\/studio\/1$/u);
    await expect(row(title)).toContainText("No Studio draft");
    expect(operations.filter((type) => !reads.includes(type))).toEqual([]);

    // Returning to Welcome does not retry the link.
    await page
      .getByRole("button", { name: "Start 5×3 Lines", exact: true })
      .click();
    await clickStudioHome(page);
    await expect(row(title)).toContainText("No Studio draft");
    await expect(page.getByText(noDraft)).toHaveCount(0);

    await expect(
      row(title).getByRole("button", { name: `Open ${title}` }),
    ).toHaveCount(0);
    await gameAction(page, title, `Rename ${title}`);
    const renameDialog = page.getByRole("dialog", { name: "Rename game" });
    if (isPhoneViewport(page)) await assertDialogControls(renameDialog);
    await renameDialog.getByLabel("Game name").fill(renamed);
    await renameDialog.getByRole("button", { name: "Save name" }).click();
    await expect(renameDialog).toBeHidden();
    await expect(row(renamed)).toContainText("No Studio draft");

    await gameAction(page, renamed, `Duplicate ${renamed}`);
    await expect(saved.getByText(`Duplicated “${copyTitle}”.`)).toBeVisible();
    await expect(row(copyTitle)).toContainText("No Studio draft");

    await gameAction(page, renamed, `Archive ${renamed}`);
    await expect(saved.getByText(`Archived “${renamed}”.`)).toBeVisible();
    await scope("Archived").click();
    await expect(row(renamed)).toContainText("No Studio draft");
    if (isPhoneViewport(page)) {
      await page.setViewportSize({ width: 320, height: 640 });
      const search = saved.getByRole("searchbox", {
        name: "Search saved games",
        exact: true,
      });
      await expect(search).toHaveAttribute(
        "placeholder",
        "Search saved games…",
      );
      await expect(search).toBeInViewport({ ratio: 1 });
      const [input, archivedTab] = await Promise.all([
        search.boundingBox(),
        scope("Archived").boundingBox(),
      ]);
      if (!input || !archivedTab)
        throw new Error("Expected archived search controls");
      expect(input.y).toBeGreaterThanOrEqual(
        archivedTab.y + archivedTab.height,
      );
      expect(input.width).toBeGreaterThanOrEqual(260);
      await assertNoHorizontalOverflow(page);
      await page.setViewportSize(viewportForProject(testInfo.project.name));
    }
    await expect(
      row(renamed).getByRole("button", { name: /and open/u }),
    ).toHaveCount(0);
    await assertNoHorizontalOverflow(page);

    operations.length = 0;
    await page.goto(`/games/${gameId}`);
    const card = page.getByRole("region", { name: "Archived saved game" });
    await expect(card).toContainText("No Studio draft");
    await expect(card).toContainText(
      "This saved game is archived and has no Studio draft, so it can't be opened.",
    );
    await expect(
      card.getByRole("button", { name: "Restore & Open" }),
    ).toHaveCount(0);
    expect(operations.filter((type) => !reads.includes(type))).toEqual([]);
    await assertNoHorizontalOverflow(page);
    await card.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(
      saved.getByText(`Restored “${renamed}” to Active.`),
    ).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(page).not.toHaveURL(/studio-draft/u);
    expect(
      (await gamesOp(page, { type: "detail", gameId })).data,
    ).toMatchObject({ archivedAt: null, hasStudioDraft: false });

    await gameAction(page, renamed, `Delete ${renamed}`);
    const deleteDialog = page.getByRole("alertdialog", {
      name: `Delete “${renamed}” permanently?`,
    });
    await deleteDialog
      .getByRole("button", { name: "Delete permanently" })
      .click();
    await expect(deleteDialog).toBeHidden();
    await expect(saved.getByText(`Deleted “${renamed}”.`)).toBeVisible();
    expect((await gamesOp(page, { type: "detail", gameId })).status).toBe(404);
    createdIds.delete(gameId);
    await assertNoHorizontalOverflow(page);
  } finally {
    const list = await gamesOp(page, {
      type: "list",
      scope: "owned",
      search: suffix,
    }).catch(() => undefined);
    for (const game of (list?.data.games ?? []) as { gameId: string }[])
      createdIds.add(game.gameId);
    for (const id of createdIds) {
      await deleteGameBestEffort(page, id);
    }
  }
});
