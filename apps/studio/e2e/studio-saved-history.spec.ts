import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  closeDraftMenu,
  closePhonePanelSheet,
  openDraftMenu,
  openSavedHistory,
  redoDraft,
  saveDraft,
  undoDraft,
  utilityPanel,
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

  const historyMenu = await openSavedHistory(page);
  await historyMenu.getByLabel("Revision name").fill("Baseline");
  await historyMenu.getByRole("button", { name: "Name revision" }).click();
  await expect(
    historyMenu.getByRole("button", { name: "Compare with current draft" }),
  ).toBeVisible();
  await closeDraftMenu(page);

  await rename(page, "Diamond", "Local Sapphire");
  await expect(
    page.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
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
  const conflictMenu = await openDraftMenu(page);
  await conflictMenu
    .getByRole("button", { name: "Compare with latest saved draft" })
    .click();
  await expect(
    conflictMenu.getByRole("group", {
      name: "Compare latest saved draft with current draft",
    }),
  ).toBeVisible();
  await conflictMenu
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  await expect(
    conflictMenu.getByText("Draft saved", { exact: true }),
  ).toBeVisible();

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
  await expect(
    page.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
  const menu = await openSavedHistory(page);
  await expect(menu.getByLabel("Run history", { exact: true })).toContainText(
    "Quotas",
  );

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
  await menu
    .getByRole("button", { name: "Compare with latest saved draft" })
    .click();
  await expect(
    menu.getByRole("group", {
      name: "Compare latest saved draft with current draft",
    }),
  ).toBeVisible();
  await menu.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(menu.getByText("Draft saved", { exact: true })).toBeVisible();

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
  await menu
    .getByRole("button", { name: "Share revision", exact: true })
    .click();
  const link = menu.getByRole("link", { name: "Shared revision link" });
  await expect(link).toBeVisible();
  const url = await link.getAttribute("href");
  expect(url).toBeTruthy();

  await menu.getByLabel("Fork name").fill(`${name} fork`);
  await menu.getByRole("button", { name: "Fork revision" }).click();
  await expect(page.getByText(`${name} fork`, { exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("studio-draft")).not.toBe(
    original,
  );
  await rename(page, "Diamond", "Fork Diamond");
  await expect(
    page.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
  const switchMenu = await openDraftMenu(page);
  await switchMenu
    .getByRole("button", { name: "Open another Lines draft" })
    .click();
  await page
    .getByRole("combobox", { name: "Saved game", exact: true })
    .selectOption({ label: name });
  await page.getByRole("button", { name: "Open saved game" }).click();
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
      reader.getByRole("heading", { name: "Emotiona Studio", exact: true }),
    ).toBeVisible();
    await expect(
      reader.getByRole("navigation", { name: "Studio stages" }),
    ).toHaveCount(0);
    await expect(reader.getByRole("alert")).toContainText(
      "This Lines draft is unavailable for the current account.",
    );
    await expect(reader).not.toHaveURL(/studio-draft=/u);
    await reader.goto(url!);
    await reader.getByRole("button", { name: "Copy shared revision" }).click();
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
