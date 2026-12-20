import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { decodeGenerationReport } from "../src/runs/report";
import {
  closePhonePanelSheet,
  isPhoneViewport,
  openDraftMenu,
  openStage,
  openUtilityPanel,
  playtestTrigger,
  redoDraft,
  undoDraft,
} from "./studio-panels";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function openOptimizeTuning(page: Page) {
  const genetic = page.getByRole("button", {
    name: "Genetic (GA)",
    exact: true,
  });
  if (await genetic.isVisible().catch(() => false)) return;
  const editTuning = page.getByRole("button", {
    name: "Edit search tuning",
    exact: true,
  });
  if (await editTuning.isVisible().catch(() => false)) {
    await editTuning.click();
    return;
  }
  const tuningTab = page
    .getByRole("group", { name: "Inspector views" })
    .getByRole("button", { name: "Tuning", exact: true });
  if (await tuningTab.isVisible().catch(() => false)) {
    await tuningTab.click();
    return;
  }
  await closePhonePanelSheet(page);
  await page.locator('[data-tour="optimize-priorities-trigger"]').click();
}

async function openGenerateRunRail(page: Page) {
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

async function openExportSettings(page: Page) {
  if (isPhoneViewport(page)) {
    const dialog = page.getByRole("dialog", { name: "Export settings" });
    if (await dialog.isVisible().catch(() => false)) return dialog;
    await closePhonePanelSheet(page);
    const more = await openDraftMenu(page);
    await more.getByRole("button", { name: /^Panels(?:,|$)/u }).click();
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

async function expectTargetRtp96(page: Page) {
  await openStage(page, "Targets");
  const totals = page.locator('dl[aria-label="Planned totals"]');
  await expect(totals).toBeVisible();
  await expect(
    totals.locator("div", { hasText: "Planned RTP" }).locator("dd"),
  ).toHaveText("96%");
  await expect(
    totals.locator("div", { hasText: "Hit share" }).locator("dd"),
  ).toHaveText("35%");
  await expect(
    totals.locator("div", { hasText: "Minimum seeds" }).locator("dd"),
  ).toHaveText("70");
}

interface GenerationResultSummary {
  readonly id: string;
  readonly searched: number;
}

async function runPreviewGeneration(
  page: Page,
  expectedFeatureMode?: string,
): Promise<GenerationResultSummary> {
  await openStage(page, "Generate");
  await openGenerateRunRail(page);
  await page
    .getByRole("group", { name: "Budget preset" })
    .getByRole("button", { name: "Preview", exact: true })
    .click();

  const jobStarted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/generation/jobs" &&
      response.request().method() === "POST",
  );
  await button(page, "Start search").click();
  const jobResponse = await jobStarted;
  expect(jobResponse.status(), await jobResponse.text()).toBe(202);
  const postedPayload = jobResponse.request().postDataJSON() as {
    draft?: {
      evaluatorVersion?: number;
      features?: { modeId?: string }[];
    };
  };
  expect(postedPayload.draft?.evaluatorVersion).toBe(8);
  if (expectedFeatureMode) {
    expect(
      postedPayload.draft?.features?.some(
        (feature) => feature.modeId === expectedFeatureMode,
      ),
    ).toBe(true);
  }
  const createdJob = (await jobResponse.json()) as { id: string };

  await expect
    .poll(
      async () =>
        (
          await page.request.get(`/api/generation/jobs/${createdJob.id}/result`)
        ).status(),
      { timeout: 45_000 },
    )
    .toBe(200);

  const resultResponse = await page.request.get(
    `/api/generation/jobs/${createdJob.id}/result`,
  );
  expect(resultResponse.ok()).toBe(true);
  const report = decodeGenerationReport(await resultResponse.json());
  expect(report.seedBudget).toBe(512);
  expect(report.searched).toBeGreaterThan(0);
  expect(report.searched).toBeLessThanOrEqual(512);
  expect(report.missingProbability).toBe(0);
  expect(report.assignedRtp).toBeCloseTo(96, 6);
  expect(report.shortfalls).toHaveLength(0);
  expect(report.groups.length).toBeGreaterThan(0);
  for (const group of report.groups) {
    expect(group.covered).toBe(group.buckets.length);
  }

  await openGenerateRunRail(page);
  const savedRun = page
    .getByRole("region", { name: "Saved results" })
    .getByRole("button", {
      name: `Result ${createdJob.id.slice(0, 8)}`,
    });
  await expect(savedRun).toBeVisible({ timeout: 15_000 });
  if ((await savedRun.getAttribute("aria-pressed")) !== "true") {
    await savedRun.click();
  }
  await expect(savedRun).toHaveAttribute("aria-pressed", "true");
  await closePhonePanelSheet(page);
  await expect(page.getByText(/Impossible bucket/iu)).toHaveCount(0);
  return { id: createdJob.id, searched: report.searched };
}

async function runPlaytestSmoke(page: Page) {
  await playtestTrigger(page).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();
  await playtest.getByRole("button", { name: "Turbo", exact: true }).click();
  await expect(
    playtest.getByRole("button", { name: "Final Pool", exact: true }),
  ).toBeEnabled();
  await playtest.getByRole("button", { name: /SPIN · 1×/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible({
    timeout: 15_000,
  });
  await playtest.getByRole("button", { name: "Inspect events →" }).click();
  const rail = playtest.getByRole("complementary", {
    name: "Playtest session telemetry",
  });
  await expect(
    rail.getByRole("heading", { name: "Spin Inspector" }),
  ).toBeVisible();
  await expect(
    rail
      .getByRole("list", { name: "Seeded round events" })
      .getByRole("button")
      .first(),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "← Back to Generate", exact: true })
    .click();
  await expect(playtest).toBeHidden();
}

async function verifyExportReadiness(
  page: Page,
  jobId: string,
  options?: {
    readonly downloadAndVerify?: {
      readonly info: TestInfo;
      readonly archiveName: string;
    };
  },
) {
  await openStage(page, "Export");
  const exportRegion = page.getByRole("region", {
    name: "Export",
    exact: true,
  });
  await expect(exportRegion).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("heading", { name: "Verified" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByLabel("Generation run")).toHaveValue(jobId);
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();

  await page
    .getByRole("navigation", { name: "Export views" })
    .getByRole("button", { name: "Round replay", exact: true })
    .click();
  const stream = page.getByRole("group", { name: "Event stream" });
  await expect(stream).toBeVisible();
  await stream
    .getByRole("button", { name: /Grid revealed/u })
    .first()
    .click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("table", { name: "Revealed grid" }),
  ).toBeVisible();
  const retainedRoundInput = page.getByLabel("Retained round");
  await expect(retainedRoundInput).toHaveValue(/^\d+$/u);
  const ordinal = await retainedRoundInput.inputValue();

  await page
    .getByRole("navigation", { name: "Export views", exact: true })
    .getByRole("button", { name: "Package", exact: true })
    .click();
  await expect(
    exportRegion.getByRole("group", { name: "Package files" }),
  ).toBeVisible();

  if (options?.downloadAndVerify) {
    const { info, archiveName } = options.downloadAndVerify;
    const settings = await openExportSettings(page);
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      settings
        .getByRole("button", { name: "Verify and download", exact: true })
        .click(),
    ]);
    await closePhonePanelSheet(page);
    expect(download.suggestedFilename()).toBe("emotiona-rounds.tar");
    const archivePath = info.outputPath(archiveName);
    await download.saveAs(archivePath);

    const consumer = process.env.EMOTIONA_E2E_PACKAGE_CONSUMER;
    if (!consumer) {
      throw new Error("Expected the built Rust package consumer.");
    }
    const reopened = spawnSync(consumer, ["--run", archivePath, ordinal], {
      encoding: "utf8",
    });
    expect(reopened.error).toBeUndefined();
    expect(reopened.status, reopened.stderr).toBe(0);
    expect(reopened.stdout).toContain(`Run ${jobId} (Verified)`);
    expect(reopened.stdout).toContain("Mean gross return 24/25 times wager");
    const trace = await page.request.get(
      `/api/generation/jobs/${jobId}/trace/${ordinal}`,
    );
    expect(trace.ok()).toBe(true);
    expect(
      JSON.parse(reopened.stdout.slice(reopened.stdout.indexOf("\n{"))),
    ).toEqual(await trace.json());
  }
}

async function runQuickGeneticOptimization(page: Page) {
  await page.getByRole("button", { name: /Quick/u }).click();
  await closePhonePanelSheet(page);
  await page.locator('[data-tour="optimize-run"]').click();

  const champA = page
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first();
  await expect(champA).toBeVisible({ timeout: 60_000 });
  await expect(
    page.locator('[data-tour="optimize-card"]').getByText(/Holdout verified/u),
  ).toBeVisible({ timeout: 60_000 });

  await champA.click();
  await expect(page.locator('[data-tour="optimize-apply"]')).toBeEnabled({
    timeout: 20_000,
  });
  await page.locator('[data-tour="optimize-apply"]').click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByText(/Draft updated in one undoable revision/u),
  ).toBeVisible();
  await button(page, "Undo fit").click();
  await expect(
    page.getByText(/Draft updated in one undoable revision/u),
  ).toHaveCount(0);
}

test.use({
  actionTimeout: 15_000,
  reducedMotion: "reduce",
});

test("Solar 243 Ways: Game modes, undo/redo, Targets 96%, Optimize genes, 512-seed Preview, Playtest, Analyze, Export", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");
  await button(page, "Start 243 Ways").click();
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();

  // Win Rules: Ways rules + Wild substitution + 2x substitution multiplier
  await button(page, "Win rules").click();
  await page.getByText("Configure win rules", { exact: true }).click();
  await expect(
    page.getByText("ways-high · Consecutive reel ways", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("ways-mid · Consecutive reel ways", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("ways-low · Consecutive reel ways", { exact: true }),
  ).toBeVisible();
  const symbolBehavior = page.getByRole("group", { name: "Symbol behavior" });
  await symbolBehavior
    .getByRole("combobox", { name: "Symbol", exact: true })
    .selectOption("sun");
  await expect(
    symbolBehavior.getByRole("checkbox", { name: "Wild substitute" }),
  ).toBeChecked();
  await expect(
    symbolBehavior.getByRole("checkbox", { name: "Award multiplier" }),
  ).toBeChecked();

  // ModeSelector switching Base <-> Free Spins with overridden Reels & sticky Grid Effects + undo/redo safety
  const modeSelect = page.getByRole("combobox", {
    name: "Game mode",
    exact: true,
  });
  await expect(modeSelect).toBeEnabled();
  await expect(modeSelect).toHaveValue("base");
  await modeSelect.selectOption("free-spins");
  await expect(modeSelect).toHaveValue("free-spins");

  const inheritance = page.getByRole("region", {
    name: "Free Spins inheritance",
  });
  await button(page, "Reels").click();
  await expect(inheritance).toContainText("Overridden in Free Spins");

  await button(page, "Paytable").click();
  await expect(inheritance).toContainText("Inherited from Base game");
  await inheritance
    .getByRole("button", { name: "Override", exact: true })
    .click();
  await expect(inheritance).toContainText("Overridden in Free Spins");
  await undoDraft(page);
  await expect(inheritance).toContainText("Inherited from Base game");
  await redoDraft(page);
  await expect(inheritance).toContainText("Overridden in Free Spins");
  await undoDraft(page);
  await expect(inheritance).toContainText("Inherited from Base game");

  // Features: Free Spins sticky hold Grid Effects on Sun Wild
  await button(page, "Features").click();
  const gridCard = page.getByRole("region", { name: "Per-mode Grid Effects" });
  await expect(gridCard).toBeVisible();
  await gridCard
    .getByRole("group", { name: "Grid Effects mode" })
    .getByRole("button", { name: "Free Spins", exact: true })
    .click();
  await expect(gridCard).toContainText("Sticky across Free Spins");
  await expect(gridCard).toContainText("Sun Wild");

  // Targets: exact 96.00% RTP
  await expectTargetRtp96(page);

  // Optimize: active Ways + per-mode FS reel genes, zero blocked banner
  await openStage(page, "Optimize");
  await expect(page.locator('[data-tour="optimize-run"]')).toBeEnabled();
  await expect(page.getByText(/Optimization is unavailable/u)).toHaveCount(0);
  await openOptimizeTuning(page);
  await expect(
    page.getByRole("checkbox", { name: /Win rule awards/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /Base reel counts/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /FS reel counts/u }),
  ).toBeChecked();
  await closePhonePanelSheet(page);

  // Generate (512-seed Preview) -> Playtest -> Analyze -> Export
  const run = await runPreviewGeneration(page, "free-spins");
  await runPlaytestSmoke(page);

  await openStage(page, "Analyze");
  const analyzeRegion = page.getByRole("region", {
    name: "Analyze",
    exact: true,
  });
  await expect(
    analyzeRegion.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  const analysisNav = page.getByRole("navigation", { name: "Analysis views" });
  await analysisNav
    .getByRole("button", { name: "Features", exact: true })
    .click();
  await expect(
    page.locator('[data-tour="analyze-breakdown-features"]'),
  ).toContainText("base / free-spins", { timeout: 15_000 });

  await verifyExportReadiness(page, run.id);
  expect(pageErrors).toEqual([]);
});

test("Cascade Temple: Base cascades, FS overrides & multiplier, live Quick GA, 512-seed Preview, Playtest, Analyze, Verified Export archive", async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");
  await button(page, "Start Cascade Free Spins").click();
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();

  // Features: Base cascades, accumulated trigger timing, progressive cascade multiplier
  await button(page, "Features").click();
  const gridCard = page.getByRole("region", { name: "Per-mode Grid Effects" });
  await expect(gridCard.getByLabel("Repeat behavior")).toHaveValue("cascade");
  await expect(gridCard.getByLabel("Repeat limit")).toHaveValue("4");
  const flow = page.getByRole("group", { name: "Feature flow" });
  await expect(flow).toContainText("1× · +1×/cascade");
  await flow.getByRole("button", { name: /Entry trigger/u }).click();
  const entryInspector = await openUtilityPanel(page, "Inspector");
  await expect(entryInspector).toContainText("Accumulated");
  await closePhonePanelSheet(page);

  // ModeSelector Base -> Free Spins: both Reels AND Paytable are overridden
  const modeSelect = page.getByRole("combobox", {
    name: "Game mode",
    exact: true,
  });
  await expect(modeSelect).toHaveValue("base");
  await button(page, "Paytable").click();
  await expect(
    page.getByRole("button", { name: /Jade Leaf, 3 matches/u }),
  ).toContainText("0.5×");

  await modeSelect.selectOption("free-spins");
  const inheritance = page.getByRole("region", {
    name: "Free Spins inheritance",
  });
  await expect(inheritance).toContainText("Overridden in Free Spins");
  await expect(
    page.getByRole("button", { name: /Jade Leaf, 3 matches/u }),
  ).toContainText("1×");

  await button(page, "Reels").click();
  await expect(inheritance).toContainText("Overridden in Free Spins");

  // Targets: exact 96.00% RTP
  await expectTargetRtp96(page);

  // Optimize: verify per-mode FS + cascade refill genes & run live Quick GA
  await openStage(page, "Optimize");
  await expect(page.locator('[data-tour="optimize-run"]')).toBeEnabled();
  await expect(page.getByText(/Optimization is unavailable/u)).toHaveCount(0);
  await openOptimizeTuning(page);
  await expect(
    page.getByRole("checkbox", { name: /^Paytable awards/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /Grid refill weights/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /FS paytable awards/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /FS reel counts/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /Free Spins rules/u }),
  ).toBeVisible();
  await runQuickGeneticOptimization(page);

  // Generate (512-seed Preview) -> Playtest -> Analyze -> Verified Export download
  const run = await runPreviewGeneration(page, "free-spins");
  await runPlaytestSmoke(page);

  await openStage(page, "Analyze");
  const analyzeRegion = page.getByRole("region", {
    name: "Analyze",
    exact: true,
  });
  await expect(
    analyzeRegion.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  const analysisNav = page.getByRole("navigation", { name: "Analysis views" });
  await analysisNav
    .getByRole("button", { name: "Features", exact: true })
    .click();
  await expect(
    page.locator('[data-tour="analyze-breakdown-features"]'),
  ).toContainText("base / free-spins", { timeout: 15_000 });

  await verifyExportReadiness(page, run.id, {
    downloadAndVerify: { info, archiveName: "cascade-temple.tar" },
  });
  expect(pageErrors).toEqual([]);
});

test("Prism Clusters: Cluster Pays & Mystery/Collect/Refill/Cascade effects, Targets 96%, Optimize genes, 512-seed Preview, Playtest, Analyze, Export", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");
  await button(page, "Start Cluster & Effects").click();
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();

  // Single-mode Base game
  const modeSelect = page.getByRole("combobox", {
    name: "Game mode",
    exact: true,
  });
  await expect(modeSelect).toHaveValue("base");
  await expect(modeSelect).toBeDisabled();

  // Win Rules: orthogonal Cluster Pays rules
  await button(page, "Win rules").click();
  await page.getByText("Configure win rules", { exact: true }).click();
  await expect(
    page.getByText("cluster-prism · Connected clusters", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("cluster-sapphire · Connected clusters", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("cluster-emerald · Connected clusters", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("cluster-ruby · Connected clusters", { exact: true }),
  ).toBeVisible();
  await page
    .getByText("cluster-prism · Connected clusters", { exact: true })
    .click();
  const adjacencySelects = page.getByLabel("Cluster adjacency");
  await expect(adjacencySelects).toHaveCount(4);
  await expect(adjacencySelects.first()).toHaveValue("orthogonal");

  // Features: Cascade + Mystery -> Collect -> Refill ordered actions
  await button(page, "Features").click();
  const gridFlow = page.getByRole("list", { name: "Grid effect flow" });
  await expect(gridFlow).toContainText("Mystery replacement");
  await expect(gridFlow).toContainText("Collect weighted coins");
  await expect(gridFlow).toContainText("Refill empty cells");
  await expect(gridFlow).toContainText(
    "Remove accepted wins, drop and refill · up to 3",
  );
  await button(page, "Rules").click();
  await expect(page.getByLabel("Repeat behavior")).toHaveValue("cascade");
  await expect(page.getByLabel("Repeat limit")).toHaveValue("3");

  // Targets: exact 96.00% RTP
  await expectTargetRtp96(page);

  // Optimize: active Cluster rule awards + Grid refill + Collect coin weights
  await openStage(page, "Optimize");
  await expect(page.locator('[data-tour="optimize-run"]')).toBeEnabled();
  await expect(page.getByText(/Optimization is unavailable/u)).toHaveCount(0);
  await openOptimizeTuning(page);
  await expect(
    page.getByRole("checkbox", { name: /Win rule awards/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /Base reel counts/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /Grid refill weights/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /Collect coin weights/u }),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  // Generate (512-seed Preview) -> Playtest -> Analyze -> Export
  const run = await runPreviewGeneration(page);
  await runPlaytestSmoke(page);

  await openStage(page, "Analyze");
  const analyzeRegion = page.getByRole("region", {
    name: "Analyze",
    exact: true,
  });
  await expect(
    analyzeRegion.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  await analyzeRegion.getByRole("button", { name: "Run details" }).click();
  await expect(analyzeRegion.getByRole("code")).toContainText([run.id]);

  await verifyExportReadiness(page, run.id);
  expect(pageErrors).toEqual([]);
});

test("Vault Hold & Spin: Mode overrides, independent reels & empty paytable, Lock coins, live Quick GA, 512-seed Preview, Playtest, Analyze, Verified Export archive", async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");
  await button(page, "Start Hold & Spin").click();
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();

  // Base paytable has Vault Key awards; Hold & Spin overrides to empty awards
  const modeSelect = page.getByRole("combobox", {
    name: "Game mode",
    exact: true,
  });
  await expect(modeSelect).toBeEnabled();
  await expect(modeSelect).toHaveValue("base");
  await button(page, "Paytable").click();
  await expect(
    page.getByRole("button", { name: /Vault Key, 3 matches/u }),
  ).toContainText("0.5×");

  await modeSelect.selectOption("hold-spin");
  await expect(modeSelect).toHaveValue("hold-spin");
  const inheritance = page.getByRole("region", {
    name: "Hold & Spin inheritance",
  });
  await expect(inheritance).toContainText("Overridden in Hold & Spin");
  await expect(
    page.getByRole("button", { name: /Vault Key, 3 matches/u }),
  ).toContainText("—");

  // Reels in Hold & Spin mode: overridden with independent cell weights
  await button(page, "Reels").click();
  await expect(inheritance).toContainText("Overridden in Hold & Spin");
  await expect(
    page.getByText(/Natural odds per independent cell|independent/iu).first(),
  ).toBeVisible();

  // Features: Lock weighted coins targeting Gold Coin
  await button(page, "Features").click();
  const gridCard = page.getByRole("region", { name: "Per-mode Grid Effects" });
  await expect(gridCard).toContainText("Lock weighted coins (Hold & Spin)");
  await expect(gridCard).toContainText("Gold Coin");

  // Targets: exact 96.00% RTP
  await expectTargetRtp96(page);

  // Optimize: active Hold & Spin cell weights, coin weights, and rules + live Quick GA
  await openStage(page, "Optimize");
  await expect(page.locator('[data-tour="optimize-run"]')).toBeEnabled();
  await expect(page.getByText(/Optimization is unavailable/u)).toHaveCount(0);
  await openOptimizeTuning(page);
  await expect(
    page.getByRole("checkbox", { name: /Hold & Spin cell weights/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /Hold & Spin coin weights/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /Hold & Spin rules/u }),
  ).toBeVisible();
  await runQuickGeneticOptimization(page);

  // Generate (512-seed Preview) -> Playtest -> Analyze -> Verified Export download
  const run = await runPreviewGeneration(page, "hold-spin");
  await runPlaytestSmoke(page);

  await openStage(page, "Analyze");
  const analyzeRegion = page.getByRole("region", {
    name: "Analyze",
    exact: true,
  });
  await expect(
    analyzeRegion.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  const analysisNav = page.getByRole("navigation", { name: "Analysis views" });
  await analysisNav
    .getByRole("button", { name: "Features", exact: true })
    .click();
  const featuresBreakdown = page.locator(
    '[data-tour="analyze-breakdown-features"]',
  );
  await expect(featuresBreakdown).toBeVisible({ timeout: 15_000 });
  await expect(featuresBreakdown).toContainText("base / hold-spin");
  await expect(featuresBreakdown).toContainText(
    "Counter resets per paid round",
  );
  await expect(featuresBreakdown).toContainText("Deferred locked coins RTP");

  await verifyExportReadiness(page, run.id, {
    downloadAndVerify: { info, archiveName: "vault-hold-spin.tar" },
  });
  expect(pageErrors).toEqual([]);
});

test("keeps multi-mode Showcase Starters responsive at 390×844 phone width with zero overflow and >=44px touch targets", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });

  const expectFits390 = async () => {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  };

  await page.goto("/");
  await expectFits390();

  // Launch Vault Hold & Spin and check mode selector + bottom stage navigation touch targets
  await button(page, "Start Hold & Spin").click();
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();
  await expectFits390();

  const stageNav = page.getByRole("navigation", { name: "Studio stages" });
  const stageButtons = stageNav.getByRole("button");
  await expect(stageButtons).toHaveCount(6);
  const stageHeights = await stageButtons.evaluateAll((buttons) =>
    buttons.map((el) => el.getBoundingClientRect().height),
  );
  for (const height of stageHeights) {
    expect(height).toBeGreaterThanOrEqual(44);
  }

  const modeSelect = page.getByRole("combobox", {
    name: "Game mode",
    exact: true,
  });
  const modeBox = await modeSelect.boundingBox();
  expect(modeBox).not.toBeNull();
  expect(modeBox!.height).toBeGreaterThanOrEqual(44);

  await modeSelect.selectOption("hold-spin");
  await expect(modeSelect).toHaveValue("hold-spin");
  await expectFits390();

  // Check mode inheritance bar buttons meet >=44px touch targets on Paytable & Reels
  await button(page, "Paytable").click();
  await expectFits390();
  const modeBarHeights = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(".studio-mode-bar button"),
    ).map((el) => el.getBoundingClientRect().height),
  );
  expect(modeBarHeights.length).toBeGreaterThan(0);
  for (const height of modeBarHeights) {
    expect(height).toBeGreaterThanOrEqual(44);
  }

  await button(page, "Features").click();
  await expectFits390();

  await openStage(page, "Targets");
  await expectFits390();

  await openStage(page, "Optimize");
  await expectFits390();

  await openStage(page, "Generate");
  await expectFits390();

  // Open Interactive Playtest at 390x844 and check Spin button & horizontal fit
  await playtestTrigger(page).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();
  await expectFits390();
  const spinBox = await playtest
    .getByRole("button", { name: /SPIN · 1×/u })
    .boundingBox();
  expect(spinBox).not.toBeNull();
  expect(spinBox!.height).toBeGreaterThanOrEqual(44);
});
