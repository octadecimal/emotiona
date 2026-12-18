import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import reels from "../src/legacy-conversion/fixtures/reels.json" with { type: "json" };
import {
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
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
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

async function assertPhoneTouchTargets(container: Locator) {
  const heights = await container
    .locator("button, input")
    .evaluateAll((elements) =>
      elements
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        })
        .map((el) => Math.round(el.getBoundingClientRect().height)),
    );
  expect(heights.length).toBeGreaterThan(0);
  for (const height of heights) {
    expect(height).toBeGreaterThanOrEqual(44);
  }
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

async function readScopeCount(
  filterGroup: Locator,
  label: "My games" | "Archived",
) {
  const button = filterGroup.getByRole("button", {
    name: new RegExp(`^${label}\\s+\\d+$`, "u"),
  });
  await expect(button).toBeVisible();
  const text = (await button.innerText()).trim();
  const match = /(\d+)\s*$/u.exec(text);
  if (!match) throw new Error(`Could not read count from "${text}"`);
  return Number(match[1]);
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

    const detail = await gamesOp(page, { type: "detail", gameId: originalId });
    expect(detail.status).toBe(200);
    const published = await gamesOp(page, {
      type: "setVisibility",
      gameId: originalId,
      operationId: randomUUID(),
      expectedVisibilityRevision: detail.data.visibilityRevision,
      expectedContentRevision: detail.data.contentRevision,
      visibility: "public",
    });
    expect(published.status).toBe(200);

    await historyMenu
      .getByRole("button", { name: "Share revision", exact: true })
      .click();
    const sharedLink = historyMenu.getByRole("link", {
      name: "Shared revision link",
    });
    await expect(sharedLink).toBeVisible();
    const sharedHref = await sharedLink.getAttribute("href");
    expect(sharedHref).toBeTruthy();
    const sharedRevisionId = new URL(sharedHref!).searchParams.get("revision");
    expect(sharedRevisionId).toBeTruthy();
    await closeDraftMenu(page);

    // Verify guest can read the shared revision before archiving
    const guestContext = await browser.newContext({
      viewport: viewportForProject(testInfo.project.name),
      storageState: { cookies: [], origins: [] },
    });
    const guestPage = await guestContext.newPage();
    try {
      await signInUi(guestPage, guestName);
      const beforeRev = await gamesOp(guestPage, {
        type: "revision",
        gameId: originalId,
        revisionId: sharedRevisionId,
      });
      expect(beforeRev.status).toBe(200);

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
        page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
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
      await browserSection
        .getByRole("button", { name: `Rename ${initialName}`, exact: true })
        .click();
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
      await browserSection
        .getByRole("button", { name: `Duplicate ${renamedName}`, exact: true })
        .click();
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
      await browserSection
        .getByRole("button", { name: `Archive ${renamedName}`, exact: true })
        .click();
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
      await expect(
        browserSection.getByRole("button", {
          name: `Restore ${renamedName}`,
          exact: true,
        }),
      ).toBeVisible();
      await browserSection
        .getByRole("button", { name: `Restore ${renamedName}`, exact: true })
        .click();
      await expect(
        browserSection.getByRole("button", {
          name: `Restore ${renamedName}`,
          exact: true,
        }),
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

      const draftMenu = await openDraftMenu(page);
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
        page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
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

test("manages legacy 0.x games in GameSettings and GameBrowser across desktop and phone", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize(viewportForProject(testInfo.project.name));
  const owner =
    testInfo.project.name === "desktop" ? "saved-desktop" : "saved-phone";
  const guestName =
    testInfo.project.name === "desktop" ? "reader-desktop" : "reader-phone";
  const suffix = randomUUID().slice(0, 8);
  const alphaTitle = `Legacy Alpha ${suffix}`;
  const alphaRenamed = `Legacy Renamed ${suffix}`;
  const publicTitle = `Legacy Public ${suffix}`;
  const createdIds = new Set<string>();

  const guestContext = await browser.newContext({
    viewport: viewportForProject(testInfo.project.name),
    storageState: { cookies: [], origins: [] },
  });
  const guestPage = await guestContext.newPage();

  try {
    await signInUi(page, owner);
    await signInUi(guestPage, guestName);

    const alphaRes = await gamesOp(page, {
      type: "create",
      operationId: randomUUID(),
      title: alphaTitle,
      visibility: "private",
    });
    expect(alphaRes.status).toBe(200);
    const alphaId = String(alphaRes.data.gameId);
    createdIds.add(alphaId);

    const pubRes = await gamesOp(page, {
      type: "create",
      operationId: randomUUID(),
      title: publicTitle,
      visibility: "public",
    });
    expect(pubRes.status).toBe(200);
    const publicId = String(pubRes.data.gameId);
    createdIds.add(publicId);

    // Append a completed run so the public 0.x game is readable by signed-in guests
    const pubRun = await gamesOp(page, {
      type: "appendRun",
      gameId: publicId,
      runId: randomUUID(),
      model: "reels",
      origin: "generated",
      spec: reels.bundle.spec,
      operationId: randomUUID(),
      expectedContentRevision: pubRes.data.contentRevision,
      expectedAudience: {
        visibility: "public",
        visibilityRevision: pubRes.data.visibilityRevision,
      },
    });
    expect(pubRun.status).toBe(200);
    expect(
      (await gamesOp(guestPage, { type: "detail", gameId: publicId })).status,
    ).toBe(200);

    // Open Legacy 0.x workspace directly via /games/<alphaId>
    await page.goto(`/games/${alphaId}`);
    await expect(
      page.getByRole("heading", { name: alphaTitle, exact: true }),
    ).toBeVisible();

    // Open Game settings
    await page
      .getByRole("button", { name: `Game settings for ${alphaTitle}` })
      .click();
    const settingsDialog = page.getByRole("dialog", { name: "Game settings" });
    await expect(settingsDialog).toBeVisible();
    const manageSection = settingsDialog.getByRole("region", {
      name: "Manage game",
    });
    await expect(manageSection).toBeVisible();

    if (isPhoneViewport(page)) {
      await assertPhoneTouchTargets(manageSection);
      await assertNoHorizontalOverflow(page);
    }

    // Rename from Game settings Manage game
    await manageSection.getByRole("button", { name: "Rename" }).click();
    const renameDialog = page.getByRole("dialog", { name: "Rename game" });
    await expect(renameDialog).toBeVisible();
    if (isPhoneViewport(page)) {
      await assertPhoneTouchTargets(renameDialog);
    }
    await renameDialog.getByLabel("Game name").fill(alphaRenamed);
    await renameDialog.getByRole("button", { name: "Save name" }).click();
    await expect(renameDialog).toBeHidden();
    await expect(
      settingsDialog.getByText(alphaRenamed, { exact: true }),
    ).toBeVisible();

    // Archive private game -> shows Archived game read-only notice with one-click Restore
    await manageSection.getByRole("button", { name: "Archive" }).click();
    const archivedNotice = settingsDialog.getByRole("region", {
      name: "Archived game",
    });
    await expect(archivedNotice).toBeVisible();
    await expect(
      settingsDialog.getByRole("button", { name: "Make public" }),
    ).toBeDisabled();

    // One-click Restore re-enables editing in place
    await archivedNotice.getByRole("button", { name: "Restore game" }).click();
    await expect(archivedNotice).toBeHidden();
    await expect(
      settingsDialog.getByRole("button", { name: "Make public" }),
    ).toBeEnabled();

    // Duplicate from Game settings opens the new independent private copy
    await manageSection.getByRole("button", { name: "Duplicate" }).click();
    await expect(page).not.toHaveURL(new RegExp(`/games/${alphaId}$`, "u"));
    const copyId = new URL(page.url()).pathname.slice("/games/".length);
    createdIds.add(copyId);
    const copyTitle = `${alphaRenamed} (Copy)`;
    await expect(
      page.getByRole("heading", { name: copyTitle, exact: true }),
    ).toBeVisible();

    // Delete permanently from Game settings returns cleanly to Legacy 0.x Welcome
    await page
      .getByRole("button", { name: `Game settings for ${copyTitle}` })
      .click();
    const copySettings = page.getByRole("dialog", { name: "Game settings" });
    await copySettings
      .getByRole("region", { name: "Manage game" })
      .getByRole("button", { name: "Delete permanently" })
      .click();
    const deleteCopyDialog = page.getByRole("alertdialog", {
      name: new RegExp(
        `Delete “${copyTitle.replace(/[()]/g, "\\$&")}” permanently\\?`,
        "u",
      ),
    });
    await expect(deleteCopyDialog).toContainText(
      "permanently removes the saved draft, its named revisions, and generation runs or exports linked to this saved game",
    );
    await deleteCopyDialog
      .getByRole("button", { name: "Delete permanently" })
      .click();
    await expect(deleteCopyDialog).toBeHidden();
    await expect(page).not.toHaveURL(/\/games\//u);
    createdIds.delete(copyId);

    // Now on Legacy 0.x Welcome -> open GameBrowser
    await page.getByRole("button", { name: "Open game" }).click();
    const browserDialog = page.getByRole("dialog", { name: "Open game" });
    await expect(browserDialog).toBeVisible();

    const filterGroup = browserDialog.getByRole("group", {
      name: "Game list filter",
    });
    const initialActive = await readScopeCount(filterGroup, "My games");
    const initialArchived = await readScopeCount(filterGroup, "Archived");
    expect(initialActive).toBeGreaterThanOrEqual(2);

    // Search for our public game and archive it (confirming AlertDialog)
    await browserDialog.getByLabel("Search saved games").fill(publicTitle);
    await expect(
      browserDialog.getByRole("button", {
        name: `Open ${publicTitle}`,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      browserDialog.getByRole("button", {
        name: `Delete ${publicTitle}`,
        exact: true,
      }),
    ).toHaveText("Delete permanently");

    if (isPhoneViewport(page)) {
      await assertPhoneTouchTargets(browserDialog);
      await assertNoHorizontalOverflow(page);
    }

    await browserDialog
      .getByRole("button", { name: `Archive ${publicTitle}`, exact: true })
      .click();
    const archivePubDialog = page.getByRole("alertdialog", {
      name: new RegExp(`Archive “${publicTitle}”\\?`, "u"),
    });
    await expect(archivePubDialog).toContainText(
      "switches its visibility to private, and revokes access to public and shared revision links",
    );
    await archivePubDialog
      .getByRole("button", { name: "Archive game" })
      .click();
    await expect(archivePubDialog).toBeHidden();

    // Numeric counts update accurately and guest access is revoked (404)
    await expect(
      filterGroup.getByRole("button", {
        name: new RegExp(`^My games\\s+${initialActive - 1}$`, "u"),
      }),
    ).toBeVisible();
    await expect(
      filterGroup.getByRole("button", {
        name: new RegExp(`^Archived\\s+${initialArchived + 1}$`, "u"),
      }),
    ).toBeVisible();
    expect(
      (await gamesOp(guestPage, { type: "detail", gameId: publicId })).status,
    ).toBe(404);

    // Switch to Archived tab and verify Restore updates counts and keeps visibility private
    await filterGroup
      .getByRole("button", {
        name: new RegExp(`^Archived\\s+${initialArchived + 1}$`, "u"),
      })
      .click();
    await expect(
      browserDialog.getByRole("button", {
        name: `Restore ${publicTitle}`,
        exact: true,
      }),
    ).toBeVisible();
    await browserDialog
      .getByRole("button", { name: `Restore ${publicTitle}`, exact: true })
      .click();
    await expect(
      browserDialog.getByRole("button", {
        name: `Restore ${publicTitle}`,
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      filterGroup.getByRole("button", {
        name: new RegExp(`^My games\\s+${initialActive}$`, "u"),
      }),
    ).toBeVisible();
    await expect(
      filterGroup.getByRole("button", {
        name: new RegExp(`^Archived\\s+${initialArchived}$`, "u"),
      }),
    ).toBeVisible();

    // Post-restore privacy invariants for 0.x: stays private and guest still gets 404
    const restoredPubDetail = await gamesOp(page, {
      type: "detail",
      gameId: publicId,
    });
    expect(restoredPubDetail.status).toBe(200);
    expect(restoredPubDetail.data).toMatchObject({
      visibility: "private",
      archivedAt: null,
    });
    expect(
      (await gamesOp(guestPage, { type: "detail", gameId: publicId })).status,
    ).toBe(404);

    // Public games tab stays view-only
    await filterGroup.getByRole("button", { name: "Public games" }).click();
    await expect(
      browserDialog.getByRole("button", { name: /^Rename /u }),
    ).toHaveCount(0);
    await expect(
      browserDialog.getByRole("button", { name: /^Delete /u }),
    ).toHaveCount(0);

    // Delete both remaining games from GameBrowser My games tab and verify counts decrement
    await filterGroup
      .getByRole("button", {
        name: new RegExp(`^My games\\s+${initialActive}$`, "u"),
      })
      .click();
    let expectedActive = initialActive;
    for (const [id, title] of [
      [publicId, publicTitle],
      [alphaId, alphaRenamed],
    ] as const) {
      await browserDialog.getByLabel("Search saved games").fill(title);
      await browserDialog
        .getByRole("button", { name: `Delete ${title}`, exact: true })
        .click();
      const delDialog = page.getByRole("alertdialog", {
        name: new RegExp(`Delete “${title}” permanently\\?`, "u"),
      });
      await delDialog
        .getByRole("button", { name: "Delete permanently" })
        .click();
      await expect(delDialog).toBeHidden();
      expectedActive -= 1;
      await expect(
        filterGroup.getByRole("button", {
          name: new RegExp(`^My games\\s+${expectedActive}$`, "u"),
        }),
      ).toBeVisible();
      createdIds.delete(id);
    }

    await assertNoHorizontalOverflow(page);
  } finally {
    await guestContext.close();
    for (const id of createdIds) {
      await deleteGameBestEffort(page, id);
    }
  }
});
