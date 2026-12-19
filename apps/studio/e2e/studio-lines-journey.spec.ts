import { expect, test, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import reels from "../src/legacy-conversion/fixtures/reels.json" with { type: "json" };
import {
  closeDraftMenu,
  closePhonePanelSheet,
  isPhoneViewport,
  openSavedHistory,
  openStage,
  openUtilityPanel,
  redoDraft,
  saveDraft,
  undoDraft,
  utilityPanel,
} from "./studio-panels";

const jobs = "/api/generation/jobs";
const welcome = (page: Page) =>
  page.getByRole("heading", { name: "Emotiona Studio", exact: true });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const inspector = (page: Page) => utilityPanel(page, "Inspector");
const downloadButton = (page: Page) => button(page, "Verify and download");

async function openExportSettings(page: Page) {
  if (isPhoneViewport(page)) {
    const dialog = page.getByRole("dialog", { name: "Export settings" });
    if (await dialog.isVisible()) return dialog;
    await closePhonePanelSheet(page);
    await closeDraftMenu(page);
    await page.getByRole("button", { name: /^Panels(?:,|$)/u }).click();
    await page
      .getByRole("dialog", { name: "Panels" })
      .getByRole("button", { name: /^Inspector(?:\s|$)/u })
      .click();
    await dialog.waitFor({ state: "visible" });
    return dialog;
  }
  const toggle = page
    .getByRole("group", { name: "Utility panels" })
    .getByRole("button", { name: "Inspector", exact: true });
  if ((await toggle.getAttribute("aria-expanded")) === "false") {
    await toggle.click();
  }
  return page.getByRole("complementary", { name: "Export settings" });
}
const expectSaved = (page: Page) =>
  expect(page.getByText("All changes saved", { exact: true })).toBeVisible({
    timeout: 20_000,
  });

test.use({
  actionTimeout: 15_000,
  storageState: { cookies: [], origins: [] },
});

async function signIn(page: Page, username: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("test");
  await button(page, "Sign in").click();
}

async function startSearch(page: Page) {
  const startBtn = button(page, "Start search");
  if (!(await startBtn.isVisible().catch(() => false))) {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  }
  const submitted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === jobs &&
      response.request().method() === "POST",
  );
  await startBtn.click();
  const response = await submitted;
  expect(response.status(), await response.text()).toBe(202);
  const { id } = (await response.json()) as { id: string };
  const runTab = page
    .getByRole("group", { name: "Inspector views" })
    .getByRole("button", { name: "Run" });
  if (await runTab.isVisible().catch(() => false)) {
    await runTab.click();
  } else {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  }
  const result = page
    .getByRole("region", { name: "Saved results" })
    .getByRole("button", { name: "Result " + id.slice(0, 8), exact: true });
  await expect(result).toBeVisible({ timeout: 30_000 });
  return { id, result, input: response.request().postDataJSON() as unknown };
}

async function expectFitsViewport(page: Page) {
  const width = await page.evaluate(() => ({
    screen: innerWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(width.content).toBeLessThanOrEqual(width.screen);
}

test("edits, saves, reconnects and verifies a real Lines package", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await page.goto("/");
  const owner =
    info.project.name === "desktop" ? "journey-desktop" : "journey-phone";
  await signIn(page, owner);
  await expect(welcome(page)).toBeVisible();
  await button(page, "Start Pocket Lines").click();
  await button(page, "Reels").click();
  const reel = page.getByRole("group", { name: "Reel bank" });
  await reel
    .getByRole("button", { name: /^Reel 1, stop 2, Cherry, visible/u })
    .click();
  await button(page, "Swap this stop").click();
  await closePhonePanelSheet(page);
  await reel
    .getByRole("button", { name: /^Reel 1, stop 3, Lemon, visible/u })
    .click();
  await closePhonePanelSheet(page);
  await expect(
    reel.getByRole("button", { name: /^Reel 1, stop 2, Lemon, visible/u }),
  ).toBeVisible();
  await expectFitsViewport(page);

  await button(page, "Paytable").click();
  await page.getByRole("button", { name: /^Cherry, 5 matches, 3×/u }).click();
  await inspector(page).getByLabel("Optimizer control").selectOption("Locked");
  await inspector(page).getByLabel("Award ×").fill("4");
  await button(page, "Apply & lock").click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("button", { name: /^Cherry, 5 matches, 4×, Locked/u }),
  ).toBeVisible();
  await saveDraft(page, "Pocket Lines trial");
  const draftId = new URL(page.url()).searchParams.get("studio-draft");
  expect(draftId).toBeTruthy();
  const historyMenu = await openSavedHistory(page);
  await historyMenu
    .getByLabel("Revision name")
    .fill("Edited reels and paytable");
  await historyMenu.getByRole("button", { name: "Name revision" }).click();
  await expect(
    historyMenu.getByRole("combobox", { name: "Revision", exact: true }),
  ).toContainText("Edited reels and paytable");
  await closeDraftMenu(page);

  await openStage(page, "Targets");
  await button(page, "2× to <4×").click();
  await closePhonePanelSheet(page);
  const exact = button(page, "2× payout");
  await exact.click();
  const chance = inspector(page).getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await expect(chance).toHaveValue("7");
  await chance.fill("10");
  await chance.press("Enter");
  await closePhonePanelSheet(page);
  await expect(exact).toContainText("10%");
  await undoDraft(page);
  await openUtilityPanel(page, "Inspector");
  await expect(chance).toHaveValue("7");
  await closePhonePanelSheet(page);
  await redoDraft(page);
  await openUtilityPanel(page, "Inspector");
  await expect(chance).toHaveValue("10");
  await closePhonePanelSheet(page);
  await expect(page.getByText("100% allocated")).toBeVisible();
  await expectSaved(page);
  await page.reload();
  await expect(page).toHaveURL(/studio-preview=targets/u);
  expect(new URL(page.url()).searchParams.get("studio-draft")).toBe(draftId);
  await button(page, "2× to <4×").click();
  await closePhonePanelSheet(page);
  await expect(exact).toContainText("10%");
  await expectFitsViewport(page);

  await button(page, "Continue to Generate").click();
  await expect(
    page.getByRole("heading", { name: "Generate", exact: true }),
  ).toBeVisible();
  const presetGroup = page.getByRole("group", { name: "Budget preset" });
  if (isPhoneViewport(page)) {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  }
  await expect(presetGroup).toBeVisible();
  await presetGroup
    .getByRole("button", { name: "Preview", exact: true })
    .click();
  const run = await startSearch(page);
  expect(run.input).toMatchObject({
    draft: {
      modes: [
        {
          strips: [
            ["cherry", "lemon", "cherry", "lemon"],
            ...Array.from({ length: 4 }, () => [
              "cherry",
              "cherry",
              "lemon",
              "lemon",
            ]),
          ],
          awards: expect.arrayContaining([
            expect.objectContaining({
              symbolId: "cherry",
              count: 5,
              amount: ["4"],
            }),
          ]),
        },
      ],
    },
    // 65% zeros and 5%, 10%, 9%, 11% at 1×, 2×, 3×, 4× respectively.
    plan: {
      exacts: [
        { payout: "0", probability: { numerator: "13", denominator: "20" } },
        {
          payout: "1000000",
          probability: { numerator: "1", denominator: "20" },
        },
        {
          payout: "2000000",
          probability: { numerator: "1", denominator: "10" },
        },
        {
          payout: "3000000",
          probability: { numerator: "9", denominator: "100" },
        },
        {
          payout: "4000000",
          probability: { numerator: "11", denominator: "100" },
        },
      ],
    },
  });
  await page.reload();
  await expect(page.getByTestId("live-cursor")).toHaveText("512 / 512");
  if (!(await run.result.isVisible().catch(() => false))) {
    const runTab = page
      .getByRole("group", { name: "Inspector views" })
      .getByRole("button", { name: "Run" });
    if (await runTab.isVisible().catch(() => false)) {
      await runTab.click();
    } else {
      await page
        .getByRole("region", { name: "Live search" })
        .getByRole("button", { name: "Budget", exact: true })
        .click();
    }
  }
  await run.result.click();
  await expect(run.result).toHaveAttribute("aria-pressed", "true");
  await button(page, "Analyze selected result").click();
  await closePhonePanelSheet(page);
  const analyze = page.getByRole("region", { name: "Analyze", exact: true });
  await expect(
    analyze.getByRole("button", { name: "Overview", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  const totals = analyze.locator(".analysis-kpis:visible");
  await expect(totals.getByText("Final RTP", { exact: true })).toBeVisible();
  await expect(totals.getByText("96%", { exact: true })).toBeVisible();
  await expect(totals.getByText("35%", { exact: true })).toBeVisible();
  await analyze.getByRole("button", { name: "Run details" }).click();
  await expect(
    analyze.getByText(/Exact enumeration of 1,024 possibilities/u),
  ).toBeVisible();
  await expect(
    analyze
      .locator("code:visible")
      .filter({ hasText: new RegExp("^" + run.id + "$", "u") }),
  ).toBeVisible();
  await analyze.getByRole("button", { name: "Run details" }).click();
  await analyze
    .locator("summary")
    .filter({ hasText: "Round statistics and limits" })
    .click();
  // The 1,024 equally likely stop combinations pay 960 wagers in total.
  await expect(
    analyze.getByText("0.9375×", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await expectFitsViewport(page);

  await openStage(page, "Export");
  const exportView = page.getByRole("region", { name: "Export", exact: true });
  const matching = "This run matches the current game and payout plan.";
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();
  await expect(exportView.getByText(matching)).toBeVisible();
  await openStage(page, "Targets");
  await button(page, "2× to <4×").click();
  await closePhonePanelSheet(page);
  await exact.click();
  await chance.fill("13");
  await chance.press("Enter");
  await closePhonePanelSheet(page);
  await expect(exact).toContainText("13%");
  await expectSaved(page);
  const earlier =
    "This run’s frozen evidence differs from the current draft’s payout plan.";
  await openStage(page, "Analyze");
  await expect(analyze.getByText(earlier)).toBeVisible();
  await expect(totals.getByText("96%", { exact: true })).toBeVisible();

  // The archive release gate can still verify the run if the browser cannot
  // read its plan for comparison.
  const inputPath = "**" + jobs + "/" + run.id + "/input";
  await page.route(inputPath, (route) => route.fulfill({ status: 503 }));
  try {
    await openStage(page, "Export");
    await expect(
      exportView.getByText(
        "Studio could not confirm whether this run matches the current draft.",
      ),
    ).toBeVisible();
    const fallbackSettings = await openExportSettings(page);
    await expect(
      fallbackSettings.getByRole("button", {
        name: "Verify and download",
        exact: true,
      }),
    ).toBeEnabled();
    await closePhonePanelSheet(page);
  } finally {
    await page.unroute(inputPath);
  }
  await openStage(page, "Analyze");
  await openStage(page, "Export");
  await expect(exportView.getByText(earlier)).toBeVisible();
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();
  const exportSettings = await openExportSettings(page);
  await expect(
    exportSettings.getByRole("radio", { name: "Verified" }),
  ).toBeChecked();
  await closePhonePanelSheet(page);
  await page.locator("summary").filter({ hasText: "Exact payout mix" }).click();
  await expect(page.getByText(/100% of required probability/u)).toBeVisible();
  await button(page, "Round replay").click();
  const rounds = page.getByLabel("Retained round");
  const three = rounds.getByRole("option", { name: / · 3×$/u }).first();
  const ordinal = await three.getAttribute("value");
  if (!ordinal) throw new Error("Expected a retained 3× round");
  await rounds.selectOption(ordinal);
  const trace = await page.request.get(
    jobs + "/" + run.id + "/trace/" + ordinal,
  );
  expect(trace.ok()).toBe(true);
  const recorded = (await trace.json()) as unknown;
  await page.getByRole("slider", { name: "Event position" }).press("End");
  await expect(page.getByText(/Running total 3×/u)).toBeVisible();
  await expectFitsViewport(page);

  await button(page, "Readiness").click();
  const readySettings = await openExportSettings(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    readySettings
      .getByRole("button", { name: "Verify and download", exact: true })
      .click(),
  ]);
  await closePhonePanelSheet(page);
  expect(download.suggestedFilename()).toBe("emotiona-rounds.tar");
  const archive = info.outputPath("pocket-lines.tar");
  await download.saveAs(archive);
  const consumer = process.env.EMOTIONA_E2E_PACKAGE_CONSUMER;
  if (!consumer) throw new Error("Expected the built Rust package consumer");
  const replay = spawnSync(consumer, ["--run", archive, ordinal], {
    encoding: "utf8",
  });
  expect(replay.error).toBeUndefined();
  expect(replay.status, replay.stderr).toBe(0);
  expect(replay.stdout).toContain("Run " + run.id + " (Verified)");
  expect(replay.stdout).toContain("Total probability 1/1");
  expect(replay.stdout).toContain("Hit probability 7/20");
  expect(replay.stdout).toContain("Mean gross return 24/25 times wager");
  const ledger = JSON.parse(
    replay.stdout.slice(replay.stdout.indexOf("\n{")),
  ) as { events: unknown[] };
  expect(ledger).toEqual(recorded);
  expect(ledger.events.at(-1)).toMatchObject({
    payload: { kind: "round-completed", reason: "finished" },
    runningTotal: "3000000",
  });

  const changed = await readFile(archive);
  const credit = changed.indexOf('"runningTotal":"3000000"');
  expect(credit).toBeGreaterThan(0);
  changed[credit + '"runningTotal":"'.length] = "6".charCodeAt(0);
  const corrupt = info.outputPath("wrong-credit.tar");
  await writeFile(corrupt, changed);
  const refused = spawnSync(consumer, ["--run", corrupt, ordinal], {
    encoding: "utf8",
  });
  expect(refused.error).toBeUndefined();
  expect(refused.status).not.toBe(0);
  expect(refused.stderr).toContain(
    "delivered events differ from deterministic replay",
  );

  await openStage(page, "Generate");
  if (isPhoneViewport(page)) {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  }
  await button(page, "Custom").click();
  await page.getByLabel("Seed limit", { exact: true }).fill("10");
  await page.getByLabel("Retained seed limit").fill("10");
  await page.evaluate(() => {
    const win = window as typeof window & {
      __origGetRandomValues?: typeof crypto.getRandomValues;
    };
    win.__origGetRandomValues = crypto.getRandomValues.bind(crypto);
    Object.defineProperty(crypto, "getRandomValues", {
      configurable: true,
      value: <T extends ArrayBufferView>(array: T) => {
        if (array instanceof Uint8Array) {
          array.fill(0);
        }
        return array;
      },
    });
  });
  let short: Awaited<ReturnType<typeof startSearch>>;
  try {
    short = await startSearch(page);
  } finally {
    await page.evaluate(() => {
      const win = window as typeof window & {
        __origGetRandomValues?: typeof crypto.getRandomValues;
      };
      if (win.__origGetRandomValues) {
        Object.defineProperty(crypto, "getRandomValues", {
          configurable: true,
          value: win.__origGetRandomValues,
        });
        delete win.__origGetRandomValues;
      }
    });
  }
  await short.result.click();
  await expect(short.result).toHaveAttribute("aria-pressed", "true");
  await closePhonePanelSheet(page);
  await openStage(page, "Export");
  await expect(page.getByText("Both package types are blocked.")).toBeVisible();
  await expect(
    page.getByText("Uncovered payout", { exact: true }),
  ).toBeVisible();
  const blockedSettings = await openExportSettings(page);
  const disabledDownload = blockedSettings.getByRole("button", {
    name: "Verify and download",
    exact: true,
  });
  await expect(disabledDownload).toBeDisabled();
  const buttonBox = await disabledDownload.boundingBox();
  const containerBox = await blockedSettings.boundingBox();
  expect(buttonBox?.width ?? 0).toBeGreaterThan(
    (containerBox?.width ?? 0) * 0.7,
  );
  await closePhonePanelSheet(page);
  await expect(exportView.getByText(matching)).toBeVisible();

  await page.getByLabel("Generation run").selectOption(run.id);
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();
  await expect(exportView.getByText(earlier)).toBeVisible();
  const db = e2eDatabase();
  try {
    const kind = "kind = 'result' AND job_id = ?";
    const original = db
      .prepare("SELECT bytes, digest FROM generation_artifacts WHERE " + kind)
      .get(run.id);
    if (
      !(original?.bytes instanceof Uint8Array) ||
      typeof original.digest !== "string"
    )
      throw new Error("Expected a real generated result");
    const bytes = Buffer.concat([original.bytes, Buffer.from("\n")]);
    const otherDigest = createHash("sha256").update(bytes).digest("hex");
    const update = db.prepare(
      "UPDATE generation_artifacts SET bytes = ?, digest = ? WHERE " + kind,
    );
    expect(update.run(bytes, otherDigest, run.id).changes).toBe(1);
    const tamperedSettings = await openExportSettings(page);
    await expectBlocked(page, run.id, "/packages", 409, async () => {
      await tamperedSettings
        .getByRole("button", { name: "Verify and download", exact: true })
        .click();
      await closePhonePanelSheet(page);
    });

    expect(update.run(bytes, original.digest, run.id).changes).toBe(1);
    await expectBlocked(page, run.id, "/package-readiness", 422, () =>
      button(page, "Recheck run").click(),
    );
    await expect(page.getByRole("alert")).toContainText(
      "The frozen run evidence is corrupt.",
    );

    expect(
      db.prepare("DELETE FROM generation_artifacts WHERE " + kind).run(run.id)
        .changes,
    ).toBe(1);
    await expectBlocked(page, run.id, "/package-readiness", 404, () =>
      button(page, "Recheck run").click(),
    );
  } finally {
    db.close();
  }
});

test("reopens an Orchard draft and keeps an existing public game on its original reader", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await signIn(page, "studio-member");
  await expect(welcome(page)).toBeVisible();
  const title = "Public Shell " + info.project.name;
  const publicLink = await page.evaluate(
    async ({ title, createId, runId, selectId, spec }) => {
      const { context } = (await (await fetch("/api/games")).json()) as {
        context: string;
      };
      const post = (operation: object) =>
        fetch("/api/games", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: 1, context, operation }),
        }).then((r) => r.json());
      const created = (await post({
        type: "create",
        title,
        visibility: "public",
        operationId: createId,
      })) as {
        gameId: string;
        contentRevision: number;
        visibilityRevision: number;
      };
      const appended = (await post({
        type: "appendRun",
        gameId: created.gameId,
        runId,
        model: "reels",
        origin: "generated",
        spec,
        operationId: runId,
        expectedContentRevision: created.contentRevision,
        expectedAudience: {
          visibility: "public",
          visibilityRevision: created.visibilityRevision,
        },
      })) as { contentRevision: number };
      await post({
        type: "setSelection",
        gameId: created.gameId,
        operationId: selectId,
        expectedContentRevision: appended.contentRevision,
        reelDraftVersion: 1,
        activeModel: "reels",
        view: "run",
        selectedRunId: runId,
      });
      return `${window.location.origin}/games/${created.gameId}`;
    },
    {
      title,
      createId: randomUUID(),
      runId: randomUUID(),
      selectId: randomUUID(),
      spec: reels.bundle.spec,
    },
  );

  await button(page, "Start 5×3 Lines").click();
  await button(page, "Symbols").click();
  await button(page, "Diamond").click();
  await inspector(page).getByText("Symbol settings").click();
  await inspector(page)
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Sapphire");
  await button(page, "Apply changes").click();
  await closePhonePanelSheet(page);
  await saveDraft(page, "Orchard preview " + info.project.name);
  await page.reload();
  await button(page, "Symbols").click();
  await expect(button(page, "Sapphire")).toBeVisible();
  await openStage(page, "Export");
  await expect(page.getByRole("heading", { name: "Readiness" })).toBeVisible();
  await openStage(page, "Game");
  await expect(button(page, "Sapphire")).toBeVisible();
  await button(page, "Studio home").click();
  await expect(welcome(page)).toBeVisible();

  const guest = await browser.newContext({
    viewport: page.viewportSize(),
    isMobile: info.project.name === "narrow-phone",
    hasTouch: info.project.name === "narrow-phone",
  });
  try {
    const reader = await guest.newPage();
    await reader.goto(publicLink);
    await signIn(reader, "studio-guest");
    await expect(reader).toHaveURL(publicLink);
    await expect(reader.getByRole("heading", { name: title })).toBeVisible({
      timeout: 15_000,
    });
    await expect(reader.getByText(/View only/u)).toBeVisible();
    await expect(
      reader.getByRole("navigation", { name: "Studio stages" }),
    ).toHaveCount(0);
    await expectFitsViewport(reader);
  } finally {
    await guest.close();
  }
});

function e2eDatabase() {
  const dir = process.env.EMOTIONA_DATA_DIR;
  if (!dir) throw new Error("Expected isolated E2E storage");
  return new DatabaseSync(join(dir, "accounts.sqlite3"), { timeout: 5_000 });
}

async function expectBlocked(
  page: Page,
  id: string,
  suffix: string,
  status: number,
  action: () => Promise<void>,
) {
  const rejected = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === jobs + "/" + id + suffix &&
      response.request().method() === "POST",
  );
  await action();
  expect((await rejected).status()).toBe(status);
  await expect(
    page.getByRole("alert").filter({ hasText: "Export blocked." }),
  ).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(0);
}
