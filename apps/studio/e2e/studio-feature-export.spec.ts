import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import study from "../../../crates/emotiona-contract/tests/fixtures/free-spins-export-v7.json" with { type: "json" };
import { generationRecord } from "../src/generation/client";
import { readSeededRound } from "../src/round-contract/seeded";
import { closeDraftMenu, openSavedHistory, saveDraft } from "./studio-panels";

const jobs = "/api/generation/jobs";
const gridStudy = {
  version: 1,
  evaluatorVersion: 7,
  streamVersion: 1,
  id: "cascade-export-study",
  modeId: "base",
  modes: study.modes.slice(0, 1),
  winRules: { ...study.winRules, rules: study.winRules.rules.slice(0, 1) },
  gridEffects: { repeat: "cascade", limit: 1, refill: [["a", 1]], actions: [] },
  maximumReturnPolicy: { version: 1, kind: "capped-continuation" },
};

const advancedGridStudy = {
  ...gridStudy,
  id: "advanced-grid-export-study",
  winRules: { ...study.winRules, rules: study.winRules.rules.slice(1) },
  gridEffects: {
    repeat: "respin",
    limit: 1,
    refill: [["a", 1]],
    actions: [
      {
        id: "sticky",
        kind: "hold",
        select: { kind: "position", column: 0, row: 0 },
      },
      {
        id: "replace",
        kind: "mystery",
        select: { kind: "position", column: 1, row: 0 },
      },
      {
        id: "spread",
        kind: "expand",
        select: { kind: "position", column: 1, row: 0 },
      },
      {
        id: "remove",
        kind: "remove",
        select: { kind: "position", column: 2, row: 0 },
      },
      {
        id: "coins",
        kind: "collect",
        select: { kind: "position", column: 2, row: 1 },
        values: [["1000000", 1]],
      },
      { id: "fill", kind: "refill", select: { kind: "all" } },
    ],
  },
};

test.use({ storageState: { cookies: [], origins: [] } });

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function retain(
  page: Page,
  owner: string,
  draft: typeof study | typeof gridStudy | typeof advancedGridStudy,
  payout: string,
  cap: string,
) {
  const id = randomBytes(16).toString("hex");
  const response = await page.request.post(jobs, {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      version: 1,
      driver: "lines-generation-v1",
      owner,
      id,
      draft,
      plan: {
        cap,
        exacts: [{ payout, probability: { numerator: "1", denominator: "1" } }],
        ranges: [],
      },
      settings: {
        seedPrefix: Array<number>(24).fill(0),
        seedBudget: 1,
        evidenceSeeds: 0,
        enumerationLimit: 1,
        maxRetained: 1,
      },
    },
  });
  expect(response.status(), await response.text()).toBe(202);
  await expect
    .poll(async () => (await page.request.get(`${jobs}/${id}/result`)).status())
    .toBe(200);
  return id;
}

async function selectRun(page: Page, id: string) {
  const menu = await openSavedHistory(page);
  const history = menu.getByRole("region", { name: "Run history" });
  const label = `Account run · no saved game · ${id.slice(0, 8)}`;
  const entry = history.locator("details", { hasText: label });
  await entry.getByText(label).click();
  const select = entry.getByRole("button", { name: "Select verified run" });
  await select.click();
  await expect(select).toBeEnabled();
  await expect(history.getByRole("alert")).toHaveCount(0);
  await closeDraftMenu(page);
  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Export", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Readiness" })).toBeVisible();
  await expect(page.getByLabel("Generation run")).toHaveValue(id);
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();
}

async function event(page: Page, label: RegExp, occurrence = 0) {
  const stream = page.getByLabel("Event stream");
  const option = stream
    .locator("option")
    .filter({ hasText: label })
    .nth(occurrence);
  const value = await option.getAttribute("value");
  if (value === null) throw new Error(`No event for ${label.source}`);
  await stream.selectOption(value);
}

async function download(page: Page, info: TestInfo, id: string, rtp: number) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "Verify and download").click(),
  ]);
  expect(file.suggestedFilename()).toBe("emotiona-rounds.tar");
  const path = info.outputPath(`${id}.tar`);
  await file.saveAs(path);
  const consumer = process.env.EMOTIONA_E2E_PACKAGE_CONSUMER;
  if (!consumer) throw new Error("Expected the built Rust package consumer");
  const result = spawnSync(consumer, ["--run", path, "0"], {
    encoding: "utf8",
  });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain(`Run ${id} (Verified)`);
  expect(result.stdout).toContain("Archive version 7");
  expect(result.stdout).toContain("Total probability 1/1");
  expect(result.stdout).toContain(`Mean gross return ${rtp}/1 times wager`);
  const ledger: unknown = JSON.parse(
    result.stdout.slice(result.stdout.indexOf("\n{")),
  );
  const trace = await page.request.get(`${jobs}/${id}/trace/0`);
  expect(trace.ok()).toBe(true);
  expect(ledger).toEqual(await trace.json());
  return { ...readSeededRound(ledger), raw: generationRecord(ledger) };
}

test("replays Free Spins and a capped cascade from signed-in Studio downloads", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await page.goto("/");
  const owner =
    info.project.name === "desktop"
      ? "feature-export-desktop"
      : "feature-export-phone";
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await button(page, "Sign in").click();
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
  ).toBeVisible();
  const free = await retain(page, owner, study, "5000000", "8000000");
  const cascade = await retain(page, owner, gridStudy, "1000000", "1000000");
  const advanced = await retain(
    page,
    owner,
    advancedGridStudy,
    "1000000",
    "1000000",
  );
  await button(page, "Start Pocket Lines").click();
  await saveDraft(page);

  await selectRun(page, free);
  await button(page, "Package").click();
  const summary = page
    .getByRole("region", { name: "Export", exact: true })
    .locator("pre");
  await expect(summary).toContainText('"version": 7');
  await expect(summary).toContainText('"feature-transitions"');
  await expect(summary).toContainText('"scoped-variables"');
  await button(page, "Round replay").click();
  for (const [occurrence, total] of [2, 3, 5].entries()) {
    await event(page, /Award applied/u, occurrence);
    await expect(
      page.getByText(`Running total ${total}×`, { exact: false }),
    ).toBeVisible();
  }
  await event(page, /Variable set · current-multiplier/u, 1);
  await expect(page.getByText("Mode base / free-spins")).toBeVisible();
  await expect(page.locator(".studio-export-code")).toContainText(
    '"scope": "spin"',
  );
  await page.getByRole("checkbox", { name: "Replay evidence" }).uncheck();
  const freeRound = await download(page, info, free, 5);
  expect(
    freeRound.events
      .filter(({ payload }) => payload.kind === "award-applied")
      .map(({ delta }) => delta),
  ).toEqual([2_000_000n, 1_000_000n, 2_000_000n]);
  const multiplier = freeRound.events.find(
    ({ payload }) =>
      payload.kind === "variable-set" && payload.id === "current-multiplier",
  );
  const rawEvents = freeRound.raw.events;
  if (!multiplier || !Array.isArray(rawEvents))
    throw new Error("Expected a multiplier event in the verified download");
  const withoutMultiplier = rawEvents
    .filter((_, index) => index !== multiplier.sequence)
    .map((value, sequence) => ({ ...generationRecord(value), sequence }));
  expect(withoutMultiplier.at(-1)).toMatchObject({ runningTotal: "5000000" });
  expect(() =>
    readSeededRound({ ...freeRound.raw, events: withoutMultiplier }),
  ).toThrow("Invalid Free Spins state.");

  await selectRun(page, cascade);
  await button(page, "Round replay").click();
  await event(page, /Grid transformed · cascade/u);
  const grid = page.getByRole("table", { name: "Revealed grid" });
  await expect(grid.getByRole("cell", { name: "a", exact: true })).toHaveCount(
    15,
  );
  await expect(
    page.getByText("Running total 1×", { exact: false }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const cappedRound = await download(page, info, cascade, 1);
  expect(cappedRound.maximumReturn).toMatchObject({
    rawAward: 2_000_000n,
    creditedAward: 1_000_000n,
    poolEligible: true,
  });
  expect(cappedRound.events.at(-1)?.payload).toEqual({
    kind: "round-completed",
    reason: "finished",
  });

  await selectRun(page, advanced);
  await button(page, "Round replay").click();
  await event(page, /Grid transformed · collect/u);
  await expect(
    page.getByText("Running total 0×", { exact: false }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("table", { name: "Revealed grid" })
      .getByRole("cell", { name: "Empty", exact: true }),
  ).toHaveCount(2);
  const round = await download(page, info, advanced, 1);
  const actions = round.events.flatMap(({ payload }) =>
    payload.kind === "grid-transformed" ? [payload] : [],
  );
  expect(actions.map(({ operation }) => operation)).toEqual([
    "hold",
    "mystery",
    "expand",
    "remove",
    "collect",
    "refill",
    "respin",
    "mystery",
    "expand",
    "remove",
    "collect",
    "refill",
  ]);
  expect(
    actions.find(({ operation }) => operation === "collect"),
  ).toMatchObject({
    collected: 1_000_000n,
    held: [[0, 0]],
    positions: [[2, 1]],
  });
  // A 1× coin and a 1× scatter win on each reveal credit only the 1× cap.
  expect(round.maximumReturn).toMatchObject({
    rawAward: 4_000_000n,
    creditedAward: 1_000_000n,
  });
});
