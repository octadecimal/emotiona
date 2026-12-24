import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  closeDraftMenu,
  closePhonePanelSheet,
  openDraftMenu,
  openSavedHistory,
  openShareDialog,
  openStage,
  redoDraft,
  saveDraft,
  undoDraft,
  utilityPanel,
  clickStudioHome,
  closeHistoryDialog,
  gameMenuDialog,
  openRevision,
} from "./studio-panels";

async function operation(page: Page, operation: object) {
  return page.evaluate(async (operation) => {
    const response = await fetch("/api/games");
    const { context } = (await response.json()) as { context: string };
    const result = await fetch("/api/games", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ context, version: 1, operation }),
    });
    return {
      status: result.status,
      data: (await result.json()) as Record<string, unknown>,
    };
  }, operation);
}

async function rename(page: Page, from: string, to: string) {
  await closeDraftMenu(page);
  await page
    .getByRole("group", { name: "Game views" })
    .getByRole("button", { name: "Symbols", exact: true })
    .click();
  await page
    .getByRole("group", { name: "Symbol library" })
    .getByRole("button", { name: from, exact: true })
    .click();
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByText("Symbol settings").click();
  await inspector.getByLabel("Name", { exact: true }).fill(to);
  await inspector.getByRole("button", { name: "Apply changes" }).click();
  await expect(
    inspector.getByRole("heading", { name: to, exact: true }),
  ).toBeVisible();
  await closePhonePanelSheet(page);
}

test("keeps exact saved-game links in account history through expiration", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const owner =
    info.project.name === "desktop" ? "saved-desktop" : "saved-phone";
  const title = `Linked history ${randomUUID().slice(0, 8)}`;
  const jobs = "/api/generation/jobs";
  const history = "/api/generation/history";
  try {
    const reader = await context.newPage();
    for (const [tab, username] of [
      [page, owner],
      [reader, "studio-guest"],
    ] as const) {
      await tab.goto("/");
      const login = await tab.request.post("/api/auth/login", {
        headers: { Origin: new URL(tab.url()).origin },
        data: { username, password: "test" },
      });
      expect(login.ok(), `${username} login: HTTP ${login.status()}`).toBe(
        true,
      );
      await tab.reload();
    }

    await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
    await expect(
      page.getByRole("heading", { name: "Game overview" }),
    ).toBeVisible();
    await saveDraft(page, title);
    const firstUrl = new URL(page.url());
    const first = firstUrl.searchParams.get("studio-draft");
    expect(first).toBeTruthy();
    const duplicate = await operation(page, {
      type: "duplicateGame",
      gameId: first,
      operationId: randomUUID(),
      title: `${title} copy`,
    });
    expect(duplicate.status).toBe(200);
    const second = String(duplicate.data.gameId);
    expect(second).not.toBe(first);
    const secondUrl = new URL(firstUrl);
    secondUrl.searchParams.set("studio-draft", second);

    const firstRun = await generate(page, firstUrl, first);
    const copyContext = await browser.newContext({
      viewport: page.viewportSize(),
      storageState: {
        cookies: (await page.context().storageState()).cookies,
        origins: [],
      },
    });
    let secondRun: string;
    try {
      secondRun = await generate(
        await copyContext.newPage(),
        secondUrl,
        second,
      );
    } finally {
      await copyContext.close();
    }

    async function generate(tab: Page, url: URL, gameId: string | null) {
      await tab.goto(url.href);
      await openStage(tab, "Generate");
      const response = tab.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === jobs &&
          response.request().method() === "POST",
      );
      await tab
        .getByRole("button", { name: "Start search", exact: true })
        .click();
      const submitted = await response;
      expect(submitted.status(), await submitted.text()).toBe(202);
      const { id } = (await submitted.json()) as { id: string };
      const listed = await tab.request.get(history);
      expect(listed.ok()).toBe(true);
      expect(await listed.json()).toMatchObject({
        runs: expect.arrayContaining([
          expect.objectContaining({
            id,
            gameId,
            provenance: expect.objectContaining({ revision: null }),
          }),
        ]),
      });
      return id;
    }

    await page.goto(secondUrl.href);
    const ownerHistory = await page.request.get(history);
    const { runs } = (await ownerHistory.json()) as {
      runs: { id: string; snapshotHash: string }[];
    };
    const firstRow = runs.find(({ id }) => id === firstRun);
    const secondRow = runs.find(({ id }) => id === secondRun);
    expect(firstRow?.snapshotHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(secondRow?.snapshotHash).toBe(firstRow?.snapshotHash);
    const draft = await operation(page, {
      type: "versionedDraft",
      gameId: first,
    });
    const named = await operation(page, {
      type: "nameRevision",
      gameId: first,
      operationId: randomUUID(),
      expectedDraftVersion: draft.data.draftVersion,
      name: "History boundary",
    });
    expect(named.status).toBe(200);
    const detail = await operation(page, { type: "detail", gameId: first });
    const published = await operation(page, {
      type: "setVisibility",
      gameId: first,
      operationId: randomUUID(),
      expectedVisibilityRevision: detail.data.visibilityRevision,
      expectedContentRevision: detail.data.contentRevision,
      visibility: "public",
    });
    expect(published.status).toBe(200);
    const revision = { gameId: first, revisionId: named.data.revisionId };
    const shared = await operation(page, {
      type: "setRevisionSharing",
      ...revision,
      operationId: randomUUID(),
      expectedVisibilityRevision: published.data.visibilityRevision,
      expectedShareVersion: 0,
      shared: true,
    });
    expect(shared.status).toBe(200);
    expect(
      (await operation(reader, { type: "revision", ...revision })).status,
    ).toBe(200);
    const guestHistory = await reader.request.get(history);
    expect(guestHistory.ok()).toBe(true);
    expect(await guestHistory.text()).not.toContain(firstRun);
    expect(
      (await reader.request.get(`${jobs}/${firstRun}/input`)).status(),
    ).toBe(404);

    await expect
      .poll(
        async () =>
          (await page.request.get(`${jobs}/${firstRun}/result`)).status(),
        {
          timeout: 30_000,
        },
      )
      .toBe(200);
    // Each game lists its own run and leaves out the other's.
    await openStage(page, "Game");
    const otherMenu = await openSavedHistory(page, "Runs");
    const otherRuns = otherMenu.getByRole("region", { name: "Run history" });
    await expect(
      otherRuns.locator("details", { hasText: secondRun }).locator("summary"),
    ).toContainText("This game");
    await expect(
      otherRuns.locator("details", { hasText: firstRun }),
    ).toHaveCount(0);
    await closeDraftMenu(page);

    await page.goto(firstUrl.href);
    await openStage(page, "Game");
    const menu = await openSavedHistory(page, "Runs");
    const section = menu.getByRole("region", { name: "Run history" });
    const gameRun = section
      .locator("details", { hasText: firstRun })
      .locator("summary");
    await expect(gameRun).toContainText("This game");
    await gameRun.click();
    await expect(
      section.getByRole("button", { name: "Select verified run" }),
    ).toBeVisible();
    await closeDraftMenu(page);

    const dataDir = process.env.EMOTIONA_DATA_DIR;
    if (!dataDir) throw new Error("Expected disposable E2E data");
    const db = new DatabaseSync(join(dataDir, "accounts.sqlite3"), {
      timeout: 5000,
    });
    try {
      // Simulate the same expiry time for the job and all of its artifacts.
      db.prepare(
        "UPDATE generation_artifacts SET expires_at = 1 WHERE job_id = ?",
      ).run(firstRun);
      expect(
        db
          .prepare("UPDATE generation_jobs SET expires_at = 1 WHERE id = ?")
          .run(firstRun).changes,
      ).toBe(1);
    } finally {
      db.close();
    }
    // Unbookmarking runs expiry synchronously, even on an unbookmarked row.
    const cleanup = await page.request.post(`${history}/${firstRun}/bookmark`, {
      headers: { Origin: new URL(page.url()).origin },
      data: { owner, keep: false },
    });
    expect(cleanup.ok(), await cleanup.text()).toBe(true);
    await expect
      .poll(async () => {
        const response = await page.request.get(history);
        return (
          (await response.json()) as { runs: { id: string }[] }
        ).runs.find(({ id }) => id === firstRun);
      })
      .toMatchObject({
        id: firstRun,
        gameId: first,
        available: false,
        bytes: 0,
        inputDigest: null,
        resultDigest: null,
      });
    const refreshed = await openSavedHistory(page, "Runs");
    await refreshed
      .getByRole("button", { name: "Refresh run history" })
      .click();
    const expired = refreshed.locator("details").filter({ hasText: firstRun });
    await expect(expired).toContainText("Evidence expired.");
    await expect(
      expired.getByRole("button", {
        name: "Select verified run",
        includeHidden: true,
      }),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("reopens private Lines, reconciles a stale save, adopts with undo and copies a public revision", async ({
  page,
  browser,
}) => {
  const name = `History ${randomUUID().slice(0, 8)}`;
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await saveDraft(page, name);
  const draftLink = page.url();
  const original = new URL(draftLink).searchParams.get("studio-draft");
  expect(original).toBeTruthy();

  const historyMenu = await openSavedHistory(page, "Revisions");
  await historyMenu.getByLabel("Revision name").fill("Baseline");
  await historyMenu.getByRole("button", { name: "Name revision" }).click();
  await expect(
    historyMenu.getByRole("button", { name: "Compare with current draft" }),
  ).toBeVisible();
  await closeDraftMenu(page);

  await rename(page, "Diamond", "Local Sapphire");
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();
  await page
    .getByRole("group", { name: "Game views" })
    .getByRole("button", { name: "Symbols", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Symbol library" }),
  ).toBeVisible();
  const sapphire = page
    .getByRole("group", { name: "Symbol library" })
    .getByRole("button", { name: "Local Sapphire", exact: true });
  await expect(sapphire).toHaveAttribute("aria-pressed", "true");

  const draft = await operation(page, {
    type: "versionedDraft",
    gameId: original,
  });
  expect(draft.status).toBe(200);
  const newer = await operation(page, {
    type: "saveVersionedDraft",
    gameId: original,
    operationId: randomUUID(),
    expectedDraftVersion: draft.data.draftVersion,
    definition: draft.data.definition,
    editor: draft.data.editor,
  });
  expect(newer.status).toBe(200);
  await rename(page, "Local Sapphire", "Conflict Sapphire");
  await expect(page.getByRole("alert")).toContainText("A newer draft");
  const draftMenu = await openDraftMenu(page);
  await draftMenu
    .getByRole("button", { name: "Compare with latest saved draft" })
    .click();
  const conflictMenu = page.getByRole("dialog", { name: "Saved history" });
  await expect(
    conflictMenu.getByRole("group", {
      name: "Compare latest saved draft with current draft",
    }),
  ).toBeVisible();
  await closeHistoryDialog(page);
  await draftMenu
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  await expect(
    draftMenu.getByText(/^(Draft saved|Saved)$/u).first(),
  ).toBeVisible();

  await openSavedHistory(page, "Revisions");
  await openRevision(conflictMenu, "Baseline");
  await conflictMenu
    .getByRole("button", { name: "Compare with current draft" })
    .click();
  const comparison = conflictMenu.getByRole("group", {
    name: "Compare Baseline with current draft",
  });
  await comparison.getByLabel("Symbol labels and icons · Changed").check();
  await comparison
    .getByRole("button", { name: "Adopt selected changes" })
    .click();
  await closeDraftMenu(page);
  const library = page.getByRole("group", { name: "Symbol library" });
  await expect(
    library.getByRole("button", { name: "Diamond", exact: true }),
  ).toBeVisible();
  await undoDraft(page);
  await expect(
    library.getByRole("button", { name: "Conflict Sapphire", exact: true }),
  ).toBeVisible();
  await redoDraft(page);
  await expect(
    library.getByRole("button", { name: "Diamond", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  const detail = await operation(page, { type: "detail", gameId: original });
  const visibility = await operation(page, {
    type: "setVisibility",
    gameId: original,
    operationId: randomUUID(),
    expectedVisibilityRevision: detail.data.visibilityRevision,
    expectedContentRevision: detail.data.contentRevision,
    visibility: "public",
  });
  expect(visibility.status).toBe(200);
  const menu = await openSavedHistory(page, "Runs");
  await expect(menu.getByLabel("Run history", { exact: true })).toContainText(
    "Storage details",
  );
  await menu.getByRole("tab", { name: "Revisions", exact: true }).click();

  const latest = await operation(page, {
    type: "versionedDraft",
    gameId: original,
  });
  expect(
    (
      await operation(page, {
        type: "saveVersionedDraft",
        gameId: original,
        operationId: randomUUID(),
        expectedDraftVersion: latest.data.draftVersion,
        definition: latest.data.definition,
        editor: latest.data.editor,
      })
    ).status,
  ).toBe(200);
  await menu.getByLabel("Revision name").fill("Stale name");
  await menu.getByRole("button", { name: "Name revision" }).click();
  await expect(menu.getByRole("alert")).toContainText("A newer draft");
  await closeHistoryDialog(page);
  await gameMenuDialog(page)
    .getByRole("button", { name: "Compare with latest saved draft" })
    .click();
  await expect(
    menu.getByRole("group", {
      name: "Compare latest saved draft with current draft",
    }),
  ).toBeVisible();
  await closeHistoryDialog(page);
  await draftMenu
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  await expect(
    draftMenu.getByText("Draft saved", { exact: true }),
  ).toBeVisible();

  await closeDraftMenu(page);
  // The save above made a newer version, so share the revision named earlier.
  const share = await openShareDialog(page);
  await share.getByRole("radio", { name: "An earlier revision" }).check();
  await share.getByRole("button", { name: "Share", exact: true }).click();
  const url = await page
    .getByRole("dialog")
    .getByLabel("Share link")
    .inputValue();
  await page.getByRole("button", { name: "Done" }).click();

  await openSavedHistory(page, "Revisions");
  await openRevision(menu, "Baseline");
  await menu.getByLabel("Fork name").fill(`${name} fork`);
  await menu.getByRole("button", { name: "Fork revision" }).click();
  await expect(page.getByText(`${name} fork`, { exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("studio-draft")).not.toBe(
    original,
  );
  await rename(page, "Diamond", "Fork Diamond");
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await clickStudioHome(page);
  await page.getByRole("button", { name: `Open ${name}`, exact: true }).click();
  await page
    .getByRole("group", { name: "Game views" })
    .getByRole("button", { name: "Symbols", exact: true })
    .click();
  await expect(
    library.getByRole("button", { name: "Diamond", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);

  const guest = await browser.newContext({
    viewport: page.viewportSize(),
    storageState: { cookies: [], origins: [] },
  });
  try {
    const reader = await guest.newPage();
    await reader.goto(draftLink);
    await reader.getByLabel("Username").fill("studio-guest");
    await reader.getByLabel("Password").fill("test");
    await reader.getByRole("button", { name: "Sign in" }).click();
    await expect(
      reader.getByRole("heading", { name: "Your games", exact: true }),
    ).toBeVisible();
    await expect(
      reader.getByRole("navigation", { name: "Studio stages" }),
    ).toHaveCount(0);
    await expect(reader.getByRole("alert")).toContainText(
      "This Lines draft is unavailable for the current account.",
    );
    await expect(reader).not.toHaveURL(/studio-draft=/u);
    await reader.goto(url);
    await reader.getByRole("button", { name: "Copy to your games" }).click();
    await expect(
      reader.getByRole("heading", { name: "Game overview" }),
    ).toBeVisible();
    const copied = new URL(reader.url()).searchParams.get("studio-draft");
    const ownCopy = await operation(reader, { type: "detail", gameId: copied });
    expect(ownCopy.data).toMatchObject({
      owner: "studio-guest",
      visibility: "private",
    });
    expect(
      (await operation(reader, { type: "versionedDraft", gameId: original }))
        .status,
    ).toBe(404);
  } finally {
    await guest.close();
  }
});
