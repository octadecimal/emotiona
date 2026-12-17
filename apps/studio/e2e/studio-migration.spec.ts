import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import reels from "../src/legacy-conversion/fixtures/reels.json" with { type: "json" };
import symbols from "../src/legacy-conversion/fixtures/symbols.json" with { type: "json" };
import { closePhonePanelSheet, utilityPanel } from "./studio-panels";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function operation(page: Page, input: object) {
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
  }, input);
}

async function signIn(page: Page, username: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("test");
  await button(page, "Sign in").click();
}

const conversion = (page: Page) =>
  page.getByRole("dialog", { name: "Preview Lines copy" });

async function legacyGame(
  page: Page,
  visibility: "private" | "public",
  model = "reels",
  spec: object = reels.bundle.spec,
) {
  const title = `Migration ${visibility} ${randomUUID().slice(0, 8)}`;
  const created = await operation(page, {
    type: "create",
    title,
    visibility,
    operationId: randomUUID(),
  });
  expect(created.status).toBe(200);
  const gameId = String(created.data.gameId);
  const runId = randomUUID();
  const generated = await operation(page, {
    type: "appendRun",
    gameId,
    runId,
    model,
    origin: "generated",
    spec,
    operationId: randomUUID(),
    expectedContentRevision: created.data.contentRevision,
    expectedAudience: {
      visibility,
      visibilityRevision: created.data.visibilityRevision,
    },
  });
  expect(generated.status).toBe(200);
  const selected = await operation(page, {
    type: "setSelection",
    gameId,
    operationId: randomUUID(),
    expectedContentRevision: generated.data.contentRevision,
    ...(model === "reels" && { reelDraftVersion: 1 }),
    activeModel: model,
    view: "run",
    selectedRunId: runId,
  });
  expect(selected.status).toBe(200);
  return { gameId, runId, title, receipt: selected.data };
}

test("previews a private legacy result before making an independent Lines copy", async ({
  page,
}) => {
  await page.goto("/");
  const { gameId, title } = await legacyGame(page, "private");
  const source = await operation(page, { type: "detail", gameId });
  await page.goto("/studio/1");
  await page
    .getByRole("combobox", { name: "Saved game", exact: true })
    .selectOption(gameId);
  await button(page, "Open saved game").click();
  await expect(page).toHaveURL(new RegExp(`/games/${gameId}$`, "u"));
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Run", exact: true }),
  ).not.toHaveValue("");
  await button(page, "Preview Lines copy").click();
  const dialog = conversion(page);
  await expect(
    dialog.getByRole("button", { name: "Create private Lines copy" }),
  ).toBeDisabled();
  await expect(dialog.getByText(/one stake per payline/u)).toBeVisible();
  await expect(dialog.getByText(/Starter payout targets/u)).toBeVisible();
  await expect(dialog.getByText(/default Hard stop/u)).toBeVisible();
  await expect(dialog.getByText(/Symbol colors, tiers, groups/u)).toBeVisible();
  await expect(dialog.getByText(/1.375×/u)).toBeVisible();
  await dialog.getByRole("checkbox").check();
  expect(
    (await operation(page, { type: "versionedDraft", gameId })).data
      .draftVersion,
  ).toBe(0);
  await dialog
    .getByRole("button", { name: "Create private Lines copy" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Symbol library" }),
  ).toBeVisible();
  const copyId = new URL(page.url()).searchParams.get("studio-draft");
  expect(copyId).toBeTruthy();
  expect(copyId).not.toBe(gameId);
  const copyLink = page.url();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Symbol library" }),
  ).toBeVisible();
  const symbols = page.getByRole("table", { name: "Symbol library" });
  await symbols.getByRole("button", { name: "Cherry", exact: true }).click();
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByLabel("Name", { exact: true }).fill("Copy Cherry");
  await inspector.getByRole("button", { name: "Apply changes" }).click();
  await closePhonePanelSheet(page);
  await button(page, "Save draft").click();
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  const edited = await operation(page, {
    type: "versionedDraft",
    gameId: copyId,
  });
  expect(edited.data.draftVersion).toBe(2);
  await button(page, "Return to existing Studio").click();
  await expect(page).toHaveURL(/\/studio\/0$/u);
  await expect(button(page, "Take the guided tour")).toBeVisible();
  await page.goto(`/games/${gameId}`);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(button(page, "Preview Lines copy")).toBeVisible();
  expect(
    (await operation(page, { type: "detail", gameId })).data.working,
  ).toEqual(source.data.working);
  await page.goto(copyLink);
  await expect(
    symbols.getByRole("button", { name: "Copy Cherry", exact: true }),
  ).toBeVisible();
  expect(
    (await operation(page, { type: "versionedDraft", gameId: copyId })).data,
  ).toEqual(edited.data);

  const apiPort = process.env.EMOTIONA_E2E_API_PORT;
  if (!apiPort) throw new Error("Expected the isolated Studio API.");
  const { createServer } = await import("vite");
  const alternate = await createServer({
    cacheDir: test.info().outputPath("alternate-vite-cache"),
    define: {
      "import.meta.env.VITE_STUDIO_DEFAULT": JSON.stringify(
        process.env.VITE_STUDIO_DEFAULT === "0" ? "1" : "0",
      ),
    },
    server: {
      host: "127.0.0.1",
      port: 0,
      watch: null,
      proxy: { "/api": { target: `http://127.0.0.1:${apiPort}` } },
    },
  });
  try {
    await alternate.listen();
    const listener = alternate.httpServer?.address();
    if (!listener || typeof listener === "string")
      throw new Error("Expected the alternate Studio HTTP listener.");
    const origin = `http://127.0.0.1:${listener.port}`;
    await page.goto(origin);
    await expect(
      button(
        page,
        process.env.VITE_STUDIO_DEFAULT === "0"
          ? "Start Pocket Lines"
          : "Take the guided tour",
      ),
    ).toBeVisible();
    await page.goto(`${origin}/games/${gameId}`);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(button(page, "Preview Lines copy")).toBeVisible();
    expect(
      (await operation(page, { type: "detail", gameId })).data.working,
    ).toEqual(source.data.working);
    await page.goto(`${origin}/studio/1?studio-draft=${copyId}`);
    await expect(
      symbols.getByRole("button", { name: "Copy Cherry", exact: true }),
    ).toBeVisible();
    expect(
      (await operation(page, { type: "versionedDraft", gameId: copyId })).data,
    ).toEqual(edited.data);
  } finally {
    await alternate.close();
  }
});

test("routes the root default while both explicit Studio routes remain available", async ({
  page,
}) => {
  await page.goto("/?studio-preview=game");
  await expect(button(page, "Try Studio preview")).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
  await page.goto("/");
  if (process.env.VITE_STUDIO_DEFAULT === "0") {
    await expect(button(page, "Take the guided tour")).toBeVisible();
  } else {
    await expect(
      page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
    ).toBeVisible();
    await expect(button(page, "Start Pocket Lines")).toBeVisible();
    await button(page, "Start Pocket Lines").click();
    await expect(
      page.getByRole("heading", { name: "Symbol library", exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Symbol library", exact: true }),
    ).toBeVisible();
    await page.goBack();
    await expect(
      page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
    ).toBeVisible({ timeout: 3_000 });
    await button(page, "Return to existing Studio").click();
    await expect(page).toHaveURL(/\/studio\/0$/u);
  }
  await expect(button(page, "Try Studio preview")).toBeVisible();
  await page.goto("/studio/1");
  await expect(button(page, "Start Pocket Lines")).toBeVisible();
});

test("requires a fresh preview after the owner saves a different legacy selection", async ({
  page,
}) => {
  await page.goto("/");
  const { gameId, receipt } = await legacyGame(page, "private");
  await page.goto(`/games/${gameId}`);
  await button(page, "Preview Lines copy").click();
  const dialog = conversion(page);
  await dialog.getByRole("checkbox").check();
  const selection = await operation(page, {
    type: "setSelection",
    operationId: randomUUID(),
    gameId,
    expectedContentRevision: receipt.contentRevision,
    activeModel: "reels",
    reelDraftVersion: 1,
    view: "targets",
    selectedRunId: null,
  });
  expect(selection.status).toBe(200);
  await dialog
    .getByRole("button", { name: "Create private Lines copy" })
    .click();
  await expect(dialog.getByRole("alert")).toContainText("The original changed");
  await expect(page).toHaveURL(new RegExp(`/games/${gameId}$`, "u"));
});

test("closes a legacy conversion when browser Forward restores a Lines draft", async ({
  page,
}) => {
  await page.goto("/studio/0");
  const { title } = await legacyGame(page, "private");
  await button(page, "Try Studio preview").click();
  await button(page, "Start Pocket Lines").click();
  await expect(
    page.getByRole("heading", { name: "Symbol library", exact: true }),
  ).toBeVisible();
  await page.goBack();
  await button(page, "Open game").click();
  const catalog = page.getByRole("dialog", { name: "Open game" });
  await catalog.getByRole("searchbox").fill(title);
  await catalog.getByRole("button", { name: new RegExp(title, "u") }).click();
  await button(page, "Preview Lines copy").click();
  await expect(conversion(page)).toBeVisible();
  await page.goForward();
  await expect(conversion(page)).toHaveCount(0, { timeout: 3000 });
  await expect(
    page.getByRole("heading", { name: "Symbol library", exact: true }),
  ).toBeVisible();
});

test("keeps the original Symbols result and only converts supported Lines rules", async ({
  page,
}) => {
  await page.goto("/");
  const spec = symbols.bundle.spec;
  const unsupported = await legacyGame(page, "private", "symbols", spec);
  await page.goto(`/games/${unsupported.gameId}`);
  await button(page, "Preview Lines copy").click();
  await expect(conversion(page).getByRole("alert")).toContainText(
    "only pays contiguous matches from the left edge",
  );
  await expect(
    conversion(page).getByRole("button", { name: "Create private Lines copy" }),
  ).toHaveCount(0);
  await conversion(page).getByRole("button", { name: "Close" }).click();
  await expect(
    page.getByRole("heading", { name: unsupported.title }),
  ).toBeVisible();

  const compatible = await legacyGame(page, "private", "symbols", {
    ...spec,
    model: {
      ...spec.model,
      rules: {
        ...spec.model.rules,
        direction: "left",
        paths: spec.model.rules.paths.slice(0, 2),
      },
    },
  });
  await page.goto(`/games/${compatible.gameId}`);
  await button(page, "Preview Lines copy").click();
  await expect(conversion(page)).toContainText(
    "Independent cells · exact relative weights",
  );
  await conversion(page).getByRole("checkbox").check();
  await conversion(page)
    .getByRole("button", { name: "Create private Lines copy" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Symbol library" }),
  ).toBeVisible();
  const copy = await operation(page, {
    type: "versionedDraft",
    gameId: new URL(page.url()).searchParams.get("studio-draft"),
  });
  expect(copy.data.definition).toEqual(
    expect.stringContaining('"independentWeights":[["A",3],["B",7]]'),
  );
});

test("copies the applied owner draft and reports an unreadable draft without writing back", async ({
  page,
}) => {
  await page.goto("/");
  const { gameId, receipt } = await legacyGame(page, "private");
  const draft = await page.evaluate(async (spec) => {
    const path = "/src/reels/draft/draft.ts";
    const { openReelDraft } = (await import(
      path
    )) as typeof import("../src/reels/draft/draft");
    const wire = "/src/reels/draft/wire.ts";
    const { readReelRunSpec } = (await import(
      wire
    )) as typeof import("../src/reels/draft/wire");
    return {
      version: 1,
      applied: openReelDraft(readReelRunSpec(spec)),
      editor: null,
      modified: true,
    };
  }, reels.bundle.spec);
  const write = await operation(page, {
    type: "saveDraft",
    gameId,
    reelDraftVersion: 1,
    model: "reels",
    draft,
    expectedContentRevision: receipt.contentRevision,
    operationId: randomUUID(),
  });
  expect(write.status).toBe(200);
  const original = await operation(page, { type: "detail", gameId });
  await page.goto(`/games/${gameId}`);
  await button(page, "Preview saved draft conversion").click();
  const dialog = conversion(page);
  await expect(dialog).toContainText("applied settings of the saved draft");
  await dialog.getByRole("checkbox").check();
  await dialog
    .getByRole("button", { name: "Create private Lines copy" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Symbol library" }),
  ).toBeVisible();
  const copyLink = page.url();
  const copyId = new URL(copyLink).searchParams.get("studio-draft");
  const copy = await operation(page, {
    type: "versionedDraft",
    gameId: copyId,
  });
  expect(copy.data.definition).toEqual(
    expect.stringContaining('"strips":[["B","A","A"]'),
  );
  expect(
    (await operation(page, { type: "detail", gameId })).data.working,
  ).toEqual(original.data.working);

  // The API correctly rejects invalid writes. Simulate a damaged stored record.
  const dir = process.env.EMOTIONA_DATA_DIR;
  if (!dir) throw new Error("Expected isolated E2E storage.");
  const db = new DatabaseSync(join(dir, "accounts.sqlite3"), {
    timeout: 5_000,
  });
  try {
    expect(
      db
        .prepare(
          "UPDATE workspace_drafts SET draft = ? WHERE game_id = ? AND model = 'reels'",
        )
        .run('{"version":1}', gameId).changes,
    ).toBe(1);
  } finally {
    db.close();
  }
  await page.goto(`/games/${gameId}`);
  await button(page, "Preview saved draft conversion").click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Select a saved result",
    { ignoreCase: true },
  );
  await expect(
    dialog.getByRole("button", { name: "Create private Lines copy" }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(button(page, "Preview Lines copy")).toBeVisible();
  await page.goto(copyLink);
  await expect(
    page.getByRole("heading", { name: "Symbol library" }),
  ).toBeVisible();
});

test("keeps the original public reader and blocks a new copy after revocation", async ({
  page,
  browser,
}, info) => {
  await page.goto("/");
  const { gameId, title, receipt } = await legacyGame(page, "public");
  const privateSource = await legacyGame(page, "private");
  const publicLink = new URL(`/games/${gameId}`, page.url()).href;
  const visitor = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: page.viewportSize(),
    isMobile: info.project.name === "narrow-phone",
    hasTouch: info.project.name === "narrow-phone",
  });
  try {
    const reader = await visitor.newPage();
    await reader.goto(publicLink);
    await signIn(reader, "studio-guest");
    await expect(reader.getByRole("heading", { name: title })).toBeVisible();
    await expect(reader.getByText(/View only/u)).toBeVisible();
    await expect(button(reader, "Preview saved draft conversion")).toHaveCount(
      0,
    );
    await button(reader, "Help").click();
    await expect(
      reader.getByRole("dialog", { name: "How Emotiona builds slot math" }),
    ).toContainText("Reel strips");
    await reader.keyboard.press("Escape");
    await button(reader, "Preview Lines copy").click();
    await conversion(reader).getByRole("checkbox").check();
    await conversion(reader)
      .getByRole("button", { name: "Create private Lines copy" })
      .click();
    await expect(
      reader.getByRole("heading", { name: "Symbol library" }),
    ).toBeVisible();
    const copyLink = reader.url();
    const copyId = new URL(copyLink).searchParams.get("studio-draft");
    expect(
      (await operation(reader, { type: "detail", gameId: copyId })).data,
    ).toMatchObject({
      owner: "studio-guest",
      visibility: "private",
    });
    expect(
      (await operation(page, { type: "detail", gameId: copyId })).status,
    ).toBe(404);
    const material = await operation(reader, {
      type: "versionedDraft",
      gameId: copyId,
    });
    const published = await operation(reader, { type: "detail", gameId });
    const outOfScope = await operation(reader, {
      type: "copyLegacyDraft",
      operationId: randomUUID(),
      title: "Unavailable source",
      definition: material.data.definition,
      editor: material.data.editor,
      source: {
        kind: "run",
        gameId,
        revision: published.data.publicRevision,
        runId: privateSource.runId,
      },
    });
    expect(outOfScope.status).toBe(404);
    const laterRunId = randomUUID();
    const later = await operation(page, {
      type: "appendRun",
      gameId,
      runId: laterRunId,
      model: "reels",
      origin: "generated",
      spec: reels.bundle.spec,
      operationId: randomUUID(),
      expectedContentRevision: receipt.contentRevision,
      expectedAudience: {
        visibility: "public",
        visibilityRevision: receipt.visibilityRevision,
      },
    });
    expect(later.status).toBe(200);
    const stale = await operation(reader, {
      type: "copyLegacyDraft",
      operationId: randomUUID(),
      title: "Stale public source",
      definition: material.data.definition,
      editor: material.data.editor,
      source: {
        kind: "run",
        gameId,
        revision: published.data.publicRevision,
        runId: laterRunId,
      },
    });
    expect(stale.status).toBe(409);
    await reader.goto(publicLink);
    await button(reader, "Preview Lines copy").click();
    await conversion(reader).getByRole("checkbox").check();
    const revoked = await operation(page, {
      type: "setVisibility",
      gameId,
      visibility: "private",
      expectedVisibilityRevision: receipt.visibilityRevision,
      operationId: randomUUID(),
    });
    expect(revoked.status).toBe(200);
    await conversion(reader)
      .getByRole("button", { name: "Create private Lines copy" })
      .click();
    await expect(conversion(reader).getByRole("alert")).toContainText(
      "no longer accessible",
    );
    await reader.goto(publicLink);
    await expect(reader.getByRole("alert")).toBeVisible();
    await expect(reader.getByRole("heading", { name: title })).toHaveCount(0);
    await reader.goto(copyLink);
    await expect(
      reader.getByRole("heading", { name: "Symbol library" }),
    ).toBeVisible();
    expect(
      await reader.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.goto(publicLink);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  } finally {
    await visitor.close();
  }
});
