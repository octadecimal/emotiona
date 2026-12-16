import { expect, test } from "@playwright/test";
import { openWorkspaceAction } from "./workspace-header-actions";
import { readFile } from "node:fs/promises";

test("exports a diagnostic, reopens it in the session, and inspects it after reload", async ({
  page,
}) => {
  await page.goto("/studio/0");
  await page
    .getByRole("button", { name: /Explore Solar Ridge/ })
    .press("Enter");
  await page
    .getByRole("spinbutton", { name: "Candidate budget" })
    .fill("90000");
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeEnabled();
  await generate.press("Enter");
  await page
    .getByRole("button", { name: "Checks", exact: true })
    .press("Enter");
  await expect(
    page.getByText(/each draw can retain at most one seed/i),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export diagnostic JSON" })
    .press("Enter");
  const path = await (await download).path();
  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  const original = await picker.inputValue();
  await page.getByRole("button", { name: "Open replay" }).press("Enter");
  await page.getByLabel("Emotiona JSON file").setInputFiles(path);
  await expect(picker.getByRole("option")).toHaveCount(2);
  await expect(picker).not.toHaveValue(original);
  await page.reload();
  const open = page.getByRole("button", { name: "Open replay" });
  await open.press("Enter");
  await page.getByLabel("Emotiona JSON file").setInputFiles(path);
  const replay = page.getByRole("dialog", { name: "Solar Ridge replay" });
  await expect(
    replay.getByRole("heading", { name: "Pool checks failed" }),
  ).toBeVisible();
  await replay.getByRole("spinbutton", { name: "Inspect seed" }).fill("48291");
  await expect(replay.getByText(/Draw 1 ·/)).toBeVisible();
  await expect(
    replay.getByRole("button", { name: /swap|compare|optimize/i }),
  ).toHaveCount(0);
  await replay.getByRole("button", { name: "Return" }).press("Enter");
  await expect(open).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => innerWidth),
  );
});

test("reopens edited pools and keeps a same-title foreign replay outside the active game", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/studio/0");
  await page.getByRole("button", { name: /Create your game/i }).press("Enter");
  await page.getByRole("textbox", { name: "Game name" }).fill("Solar Ridge");
  await page.getByRole("button", { name: "Create game" }).press("Enter");
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeEnabled();
  await generate.press("Enter");
  await page
    .getByRole("button", { name: "Buckets", exact: true })
    .press("Enter");
  const lookup = page.getByRole("textbox", { name: "Find seed" });
  for (const [seed, status] of [
    ["48,293", "retained"],
    ["138,402", "discarded"],
  ] as const) {
    await lookup.fill(seed);
    await lookup.press("Enter");
    await page
      .getByRole("button", {
        name: `Select ${status} seed ${seed}`,
        exact: true,
      })
      .press("Enter");
  }
  await page
    .getByRole("button", { name: "Swap seeds", exact: true })
    .press("Enter");
  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  const firstRun = await picker.inputValue();
  const savedWrites: string[] = [];
  page.on("request", (request) => {
    if (!request.url().endsWith("/api/games") || request.method() !== "POST")
      return;
    const { operation } = request.postDataJSON() as {
      operation: { type: string };
    };
    if (operation.type === "appendRun") savedWrites.push(operation.type);
  });
  await expect(picker.getByRole("option")).toHaveText(/Run 1 · Edited/);
  await page
    .getByRole("button", { name: "Checks", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Targets met" }),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export pool JSON", exact: true })
    .press("Enter");
  const path = await (await download).path();
  const file = await readFile(path, "utf8");
  const foreign = file.replace(
    /"gameId":"[^"]+"/u,
    '"gameId":"00000000-0000-4000-8000-000000000001"',
  );
  expect(file).not.toBe(foreign);

  const open = page.getByRole("button", { name: "Open replay" });
  const exactCounts = page.getByText("Exact bucket counts", { exact: true });
  await exactCounts.press("Enter");
  await open.scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => scrollY);
  await open.press("Enter");
  await page.getByLabel("Emotiona JSON file").setInputFiles({
    name: "corrupted.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      foreign.replace('"schemaVersion":1', '"schemaVersion":2'),
    ),
  });
  await expect(page.getByRole("alert")).toContainText(/versions/i);
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await expect(picker).toHaveValue(firstRun);
  await expect(picker.getByRole("option")).toHaveCount(1);
  expect(await page.evaluate(() => scrollY)).toBe(scroll);

  await open.press("Enter");
  await page.getByLabel("Emotiona JSON file").setInputFiles({
    name: "foreign.json",
    mimeType: "application/json",
    buffer: Buffer.from(foreign),
  });
  const dialog = page.getByRole("dialog", { name: "Solar Ridge replay" });
  await expect(
    dialog.getByRole("heading", { name: "Targets met" }),
  ).toBeVisible();
  await dialog.getByRole("spinbutton", { name: "Inspect seed" }).fill("138402");
  await expect(dialog.getByText(/Retained at sampling position/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: /swap|compare|optimize|edit/i }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Return" }).press("Enter");
  await expect(open).toBeFocused();
  await expect(picker).toHaveValue(firstRun);
  await expect(exactCounts.locator("..")).toHaveAttribute("open", "");
  expect(await page.evaluate(() => scrollY)).toBe(scroll);

  await open.press("Enter");
  await page.getByLabel("Emotiona JSON file").setInputFiles({
    name: "foreign.json",
    mimeType: "application/json",
    buffer: Buffer.from(foreign),
  });
  await expect(dialog).toBeVisible();
  await page.reload();
  await expect(dialog).toHaveCount(0);
  await expect(picker).toHaveValue(firstRun);
  await expect(picker.getByRole("option")).toHaveCount(1);
  expect(savedWrites).toEqual([]);
  await page.getByRole("button", { name: "Checks", exact: true }).click();

  await open.press("Enter");
  await page.getByLabel("Emotiona JSON file").setInputFiles(path);
  await expect(
    page.getByRole("dialog", { name: "Add replay to game?" }),
  ).toBeVisible();
  await page
    .getByRole("dialog", { name: "Add replay to game?" })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(picker.getByRole("option")).toHaveCount(1);
  await expect(picker).toHaveValue(firstRun);
  await open.press("Enter");
  await page.getByLabel("Emotiona JSON file").setInputFiles(path);
  await expect(
    page.getByRole("dialog", { name: "Add replay to game?" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Add replay", exact: true })
    .press("Enter");
  await expect(picker.getByRole("option")).toHaveCount(2);
  await expect(picker).not.toHaveValue(firstRun);
  await expect(picker.getByRole("option").nth(1)).toHaveText(/Run 2 · Edited/);
  expect(savedWrites).toEqual(["appendRun"]);
  await page
    .getByRole("button", { name: "Playback", exact: true })
    .press("Enter");
  await expect(page.getByText(/Pre-swap playback/)).toBeVisible();
  await page
    .getByRole("button", { name: "Buckets", exact: true })
    .press("Enter");
  await page.getByText("Swap history (1)", { exact: true }).press("Enter");
  await page
    .getByRole("button", { name: "Undo last swap", exact: true })
    .press("Enter");
  await expect(picker.getByRole("option").nth(1)).not.toContainText("Edited");
  await expect(picker.getByRole("option").first()).toContainText("Edited");
  const newGame = await openWorkspaceAction(page, "New game");
  const create = page.getByRole("dialog", { name: "New game" });
  await expect(
    create.getByRole("textbox", { name: "Game name" }),
  ).toBeFocused();
  await create.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(newGame).toBeFocused();
  await expect(picker.getByRole("option")).toHaveCount(2);
});
