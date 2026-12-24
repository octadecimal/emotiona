import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { exportDefinition } from "../src/library/imports";
import { decodeLinesDraft } from "../src/model/lines-draft";
import { orchardLines } from "../src/model/lines-starter";
import { decodeEditorJson } from "../src/games/revision-client";
import {
  closeDraftMenu,
  redoDraft,
  undoDraft,
  openPersonalLibrary,
  closeHistoryDialog,
  openDraftMenu,
} from "./studio-panels";

async function gameOperation(page: Page, operation: object) {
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
      data: (await result.json()) as {
        definition?: string;
        editor?: string;
        draftVersion?: number;
        revisionId?: string;
        origin?: { kind: string };
        visibility?: string;
        templates?: { id: string; title: string }[];
      },
    };
  }, operation);
}

const header = "reel (1-based),stop (1-based),symbol ID\n";
const stops =
  "1,1,cherry\n2,1,lemon\n2,2,cherry\n3,1,bell\n4,1,star\n5,1,seven";
const mixed = [["cherry"], ["lemon", "cherry"], ["bell"], ["star"], ["seven"]];

function draftId(page: Page) {
  return new URL(page.url()).searchParams.get("studio-draft");
}

test("maps disabled symbol settings without exposing disabled reel destinations", async ({
  page,
}) => {
  const plum = {
    ...orchardLines.symbols[0],
    id: "plum",
    name: "Plum",
    enabled: false,
  };
  const current = decodeLinesDraft({
    ...orchardLines,
    symbols: [...orchardLines.symbols, plum],
  });
  const template = decodeLinesDraft({
    ...orchardLines,
    symbols: [...orchardLines.symbols, { ...plum, name: "Purple plum" }],
  });
  await page.goto("/");
  await page.getByText("Personal library", { exact: true }).click();
  await page.getByText("Import definition or table", { exact: true }).click();
  const library = page.getByRole("region", { name: "Library controls" });
  const input = library.getByLabel("Import text");
  const previewImport = library.getByRole("button", { name: "Preview import" });
  await input.fill(exportDefinition(current));
  await previewImport.click();
  await library
    .getByLabel("New draft name")
    .fill(`Mapping ${randomUUID().slice(0, 8)}`);
  await library.getByRole("button", { name: "Create imported draft" }).click();
  await expect(page).toHaveURL(/studio-draft=/u);
  const gameId = draftId(page);

  const draftMenu = await openPersonalLibrary(page);
  await draftMenu
    .getByText("Import definition or table", { exact: true })
    .click();
  await input.fill(exportDefinition(template));
  await previewImport.click();
  const targetMix = library.getByRole("checkbox", {
    name: "Target mix",
    exact: true,
  });
  await targetMix.check();
  await expect(
    library.getByText(
      "The adopted threshold uses this draft’s maximum return policy.",
    ),
  ).toBeVisible();
  await targetMix.uncheck();
  await library.getByRole("checkbox", { name: "Symbol settings" }).check();
  const plumMap = library.getByLabel("Map symbol plum");
  const cherryMap = library.getByLabel("Map symbol cherry");
  const preview = library.getByRole("button", {
    name: "Preview selected components",
  });
  const apply = library.getByRole("button", {
    name: "Apply selected components",
  });
  await expect(plumMap).toHaveValue("plum");
  await cherryMap.selectOption("plum");
  await plumMap.selectOption("cherry");
  await preview.click();
  await expect(apply).toBeVisible();

  await library
    .getByRole("checkbox", { name: "Reel sources, weights and constraints" })
    .check();
  await expect(
    cherryMap.getByRole("option", { name: "Plum (plum)" }),
  ).toHaveCount(0);
  await expect(cherryMap).toHaveValue("");
  await preview.click();
  await expect(library.getByRole("alert")).toContainText("enabled symbol");
  await expect(apply).toHaveCount(0);
  await cherryMap.selectOption("cherry");
  await plumMap.selectOption("plum");
  await preview.click();
  await apply.click();

  async function savedPlum(): Promise<unknown> {
    const result = await gameOperation(page, {
      type: "versionedDraft",
      gameId,
    });
    if (result.status !== 200 || !result.data.editor)
      throw new Error("Missing saved draft editor.");
    const draft = decodeLinesDraft(decodeEditorJson(result.data.editor));
    return draft.symbols.find(({ id }) => id === "plum");
  }
  await expect
    .poll(savedPlum)
    .toMatchObject({ name: "Purple plum", enabled: false });
  await closeDraftMenu(page);
  await undoDraft(page);
  await expect.poll(savedPlum).toMatchObject({ name: "Plum", enabled: false });
  await redoDraft(page);
  await expect
    .poll(savedPlum)
    .toMatchObject({ name: "Purple plum", enabled: false });
});

test("previews imports and forks authorized templates as independent private drafts", async ({
  page,
  browser,
}) => {
  const title = `Library ${randomUUID().slice(0, 8)}`;
  await page.goto("/");
  await page.getByText("Personal library", { exact: true }).click();
  await page.getByText("Import definition or table", { exact: true }).click();
  await page.getByLabel("Import format").selectOption("reelTable");
  const library = page.getByRole("region", { name: "Library controls" });
  const input = library.getByLabel("Import text");
  const inspect = library.getByRole("button", { name: "Preview import" });
  await input.fill(header + stops.replace("lemon", "missing"));
  await inspect.click();
  await expect(library.getByRole("alert")).toContainText("Unknown symbol ID");
  await input.fill(header + stops.replace("lemon", '" =SUM(1)"'));
  await inspect.click();
  await expect(library.getByRole("alert")).toContainText("Formula cells");
  await expect(
    library.getByRole("button", { name: "Create imported draft" }),
  ).toHaveCount(0);
  await input.fill(header + stops);
  await inspect.click();
  await expect(
    library.getByText(/Reel stops 1 \/ 2 \/ 1 \/ 1 \/ 1/u),
  ).toBeVisible();
  expect(draftId(page)).toBeNull();
  const downloaded = page.waitForEvent("download");
  await library
    .getByRole("button", { name: "Download preview definition" })
    .click();
  const file = await (await downloaded).path();
  await library.getByLabel("Import format").selectOption("definition");
  await library.getByLabel("Or choose a file").setInputFiles(file);
  await expect(
    library.getByText(/Reel stops 1 \/ 2 \/ 1 \/ 1 \/ 1/u),
  ).toBeVisible();
  await library.getByLabel("New draft name").fill(title);
  await library.getByRole("button", { name: "Create imported draft" }).click();
  await expect(page).toHaveURL(/studio-draft=/u);
  const original = draftId(page);
  const read = async (viewer: Page, gameId: string | null) => {
    const result = await gameOperation(viewer, {
      type: "versionedDraft",
      gameId,
    });
    expect(result.status).toBe(200);
    return result.data;
  };
  const imported = await read(page, original);
  expect(JSON.parse(imported.definition ?? "{}")).toMatchObject({
    modes: [{ strips: mixed }],
  });

  await openPersonalLibrary(page);
  await library.getByRole("button", { name: "Save draft as template" }).click();
  await expect(library.getByRole("status")).toHaveText("Template saved");
  const template = library.getByLabel("Saved template");
  const savedTemplate = await template.inputValue();
  await library.getByRole("button", { name: "Preview template" }).click();
  await library
    .getByRole("checkbox", { name: "Reel sources, weights and constraints" })
    .check();
  await library.getByLabel("Map symbol lemon").selectOption("cherry");
  await library
    .getByRole("button", { name: "Preview selected components" })
    .click();
  await expect(library.getByRole("alert")).toContainText(
    "distinct destination",
  );
  await library.getByLabel("Map symbol lemon").selectOption("diamond");
  await library.getByLabel("Map symbol diamond").selectOption("lemon");
  await library
    .getByRole("button", { name: "Preview selected components" })
    .click();
  await library
    .getByRole("button", { name: "Apply selected components" })
    .click();
  await expect(library.getByRole("status")).toHaveText("Components applied");
  await closeHistoryDialog(page);
  const history = await openDraftMenu(page);
  await expect(history.getByText("Draft saved", { exact: true })).toBeVisible();
  const adopted = await read(page, original);
  expect(JSON.parse(adopted.definition ?? "{}")).toMatchObject({
    modes: [
      {
        strips: [
          ["cherry"],
          ["diamond", "cherry"],
          ["bell"],
          ["star"],
          ["seven"],
        ],
      },
    ],
  });
  const definition = async () => (await read(page, original)).definition;
  await closeDraftMenu(page);
  await undoDraft(page);
  await expect.poll(definition).toBe(imported.definition);
  await redoDraft(page);
  await expect.poll(definition).toBe(adopted.definition);

  const importMenu = await openPersonalLibrary(page);
  await importMenu
    .getByText("Import definition or table", { exact: true })
    .click();
  await library.getByLabel("Import format").selectOption("reelTable");
  await library
    .getByLabel("Import text")
    .fill(header + stops.replace("lemon", "star"));
  await library.getByRole("button", { name: "Preview import" }).click();
  await library
    .getByRole("button", { name: "Apply table to current draft" })
    .click();
  await expect(library.getByRole("status")).toHaveText("Import applied");
  await closeHistoryDialog(page);
  await expect(
    (await openDraftMenu(page)).getByText(/^(Draft saved|Saved)$/u).first(),
  ).toBeVisible();
  const table = await read(page, original);
  expect(JSON.parse(table.definition ?? "{}")).toMatchObject({
    modes: [
      {
        strips: [["cherry"], ["star", "cherry"], ["bell"], ["star"], ["seven"]],
      },
    ],
  });
  await closeDraftMenu(page);
  await undoDraft(page);
  await expect.poll(definition).toBe(adopted.definition);
  await redoDraft(page);
  await expect.poll(definition).toBe(table.definition);
  const edited = await read(page, original);

  await openPersonalLibrary(page);
  // A reopened library starts with no template chosen.
  await template.selectOption(savedTemplate);
  await library.getByRole("button", { name: "Preview template" }).click();
  await library.getByLabel("New draft name").fill(`${title} fork`);
  await library.getByRole("button", { name: "Fork template" }).click();
  await expect(page).not.toHaveURL(new RegExp(`studio-draft=${original}`, "u"));
  const fork = draftId(page);
  expect((await read(page, fork)).definition).toBe(imported.definition);
  expect((await read(page, fork)).origin).toMatchObject({ kind: "template" });

  const audience = await gameOperation(page, {
    type: "setVisibility",
    gameId: original,
    operationId: randomUUID(),
    visibility: "public",
    expectedVisibilityRevision: 1,
    expectedContentRevision: 1,
  });
  expect(audience.status).toBe(200);
  const named = await gameOperation(page, {
    type: "nameRevision",
    operationId: randomUUID(),
    gameId: original,
    expectedDraftVersion: edited.draftVersion,
    name: title,
  });
  expect(named.status).toBe(200);
  const shared = await gameOperation(page, {
    type: "setRevisionSharing",
    operationId: randomUUID(),
    gameId: original,
    revisionId: named.data.revisionId,
    expectedVisibilityRevision: 2,
    expectedShareVersion: 0,
    shared: true,
  });
  expect(shared.status).toBe(200);
  const guest = await browser.newContext({
    viewport: page.viewportSize(),
    storageState: { cookies: [], origins: [] },
  });
  try {
    const reader = await guest.newPage();
    await reader.goto(
      `/?studio-share=${original}&revision=${named.data.revisionId}`,
    );
    await reader.getByLabel("Username").fill("studio-guest");
    await reader.getByLabel("Password").fill("test");
    await reader.getByRole("button", { name: "Sign in" }).click();
    await reader.getByText("Personal library", { exact: true }).click();
    const readerLibrary = reader.getByRole("region", {
      name: "Library controls",
    });
    await expect(
      readerLibrary.getByRole("option", { name: title, exact: true }),
    ).toHaveCount(0);
    await readerLibrary
      .getByRole("button", { name: "Save shared revision as template" })
      .click();
    await expect(readerLibrary.getByRole("status")).toHaveText(
      "Template saved",
    );
    const revoked = await gameOperation(page, {
      type: "setRevisionSharing",
      operationId: randomUUID(),
      gameId: original,
      revisionId: named.data.revisionId,
      expectedVisibilityRevision: 2,
      expectedShareVersion: 1,
      shared: false,
    });
    expect(revoked.status).toBe(200);
    await readerLibrary
      .getByRole("button", { name: "Preview template" })
      .click();
    await readerLibrary.getByRole("button", { name: "Fork template" }).click();
    await expect(reader).toHaveURL(/studio-draft=/u);
    const ownCopy = await read(reader, draftId(reader));
    expect(ownCopy.definition).toBe(edited.definition);
    expect(
      (await gameOperation(reader, { type: "detail", gameId: draftId(reader) }))
        .data.visibility,
    ).toBe("private");
    expect(
      (
        await gameOperation(reader, {
          type: "revision",
          gameId: original,
          revisionId: named.data.revisionId,
        })
      ).status,
    ).toBe(404);
    expect(
      await reader.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  } finally {
    await guest.close();
  }
});
