import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import examples from "../../../docs/symbol-model/v2/examples.json" with { type: "json" };

const title = "Symbol replay workshop";
const editedFile = examples.find(({ name }) => name === "replay-edited")!
  .request.body;
const sampledFile = examples.find(({ name }) => name === "replay-sampled")!
  .request.body;

async function openFile(page: Page, raw: string) {
  await page
    .getByRole("button", { name: "Open replay", exact: true })
    .press("Enter");
  await page.getByLabel("Emotiona JSON file").setInputFiles({
    name: "symbol-run.json",
    mimeType: "application/json",
    buffer: Buffer.from(raw),
  });
}

test("exports a symbol diagnostic and reopens the edited pool only in this game session", async ({
  page,
}) => {
  test.slow();
  await page.goto("/studio/0");
  await page.getByRole("button", { name: "Create your game" }).click();
  await page.getByRole("textbox", { name: "Game name" }).fill(title);
  await page.getByRole("button", { name: "Create game" }).click();
  await page
    .getByRole("combobox", { name: "Generation model" })
    .selectOption("Symbols");
  const budget = page.getByRole("spinbutton", { name: "Candidate budget" });
  await budget.fill("0");
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeEnabled({ timeout: 15_000 });
  await generate.click();
  const checksTab = page.getByRole("button", { name: "Checks", exact: true });
  await checksTab.click();
  const checks = page.getByRole("group", { name: "Check results" });
  await expect(checks.getByText("Fail", { exact: true })).toHaveCount(5);
  await expect(
    page.getByText(/Estimated forecast · 100,000 samples/),
  ).toBeVisible();
  const picker = page.getByRole("combobox", { name: "Run", exact: true });
  const original = await picker.inputValue();
  await page.getByRole("button", { name: "Edit budget" }).press("Enter");
  await expect(budget).toBeFocused();
  await picker.selectOption(original);
  await expect(checks).toBeVisible();

  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export diagnostic JSON" })
    .press("Enter");
  const exported = await readFile(await (await download).path(), "utf8");
  const gameId = /"gameId":"([^"]+)"/u.exec(exported)?.[1];
  expect(gameId).toBeTruthy();
  const exactCounts = page.getByText("Exact return counts", { exact: true });
  await expect(exactCounts.locator("..")).toHaveAttribute("open", "");

  await openFile(page, JSON.stringify({ ...editedFile, title }, null, 2));
  const foreign = page.getByRole("dialog", { name: title + " replay" });
  await expect(
    foreign.getByRole("heading", { name: "Targets met" }),
  ).toBeVisible();
  await expect(foreign.getByText(/1 recorded swap$/)).toBeVisible();
  await foreign.getByRole("textbox", { name: "Inspect seed" }).fill("8");
  await foreign.getByRole("button", { name: "Find seed" }).press("Enter");
  await expect(foreign.getByRole("table", { name: "Draw grid" })).toBeVisible();
  await expect(
    foreign.getByText(/Retained at sampling position 2/),
  ).toBeVisible();
  await foreign.getByRole("button", { name: "Return" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "Open replay", exact: true }),
  ).toBeFocused();
  await expect(picker).toHaveValue(original);
  await expect(exactCounts.locator("..")).toHaveAttribute("open", "");

  const local = JSON.stringify({ ...editedFile, gameId, title }, null, 2);
  await openFile(page, local);
  const confirm = page.getByRole("dialog", { name: "Add replay to game?" });
  await expect(confirm.getByText(/new session-only Symbols run/)).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(picker).toHaveValue(original);
  await expect(picker.getByRole("option")).toHaveCount(1);

  const writes: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/games") && request.method() === "POST") {
      const operation: unknown = request.postDataJSON();
      writes.push(operation);
    }
  });
  await openFile(page, local);
  await confirm
    .getByRole("button", { name: "Add replay", exact: true })
    .press("Enter");
  await expect(picker).not.toHaveValue(original);
  await expect(picker.getByRole("option").last()).toContainText(
    "Symbols · Edited · 36 draws",
  );
  await expect(checks.getByText("Pass", { exact: true })).toHaveCount(5);
  await page
    .getByRole("button", { name: "Playback", exact: true })
    .press("Enter");
  await expect(page.getByText(/Pre-swap playback/)).toBeVisible();
  await page
    .getByRole("button", { name: "Buckets", exact: true })
    .press("Enter");
  await page.getByRole("textbox", { name: "Find seed" }).fill("8");
  await page.getByRole("textbox", { name: "Find seed" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "Select retained seed 8" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit targets" }).press("Enter");
  await expect(budget).toHaveValue("36");
  expect(JSON.stringify(writes)).not.toContain("appendRun");
});

test("inspects the zero-quota run-only key from Welcome", async ({ page }) => {
  await page.goto("/studio/0");
  await openFile(page, JSON.stringify(sampledFile));
  const replay = page.getByRole("dialog", { name: /sampled replay/ });
  await expect(
    replay.getByText(/Estimated forecast · 100,000 samples/),
  ).toBeVisible();
  await replay.getByText("Exact return counts", { exact: true }).press("Enter");
  await expect(replay.getByRole("row", { name: /1× · Run only/ })).toHaveText(
    /1× · Run only\s*0\s*0\s*0/,
  );
  await replay.getByRole("textbox", { name: "Inspect seed" }).fill("513576");
  await replay.getByRole("button", { name: "Find seed" }).press("Enter");
  await expect(
    replay.getByText(/unseen in the forecast and has no quota/),
  ).toBeVisible();
  await replay.getByRole("button", { name: "Return" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "Open replay", exact: true }),
  ).toBeFocused();
});
