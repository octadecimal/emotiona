import { openRulesGrid, applyWinRules } from "./studio-panels";
import { expect, test, type Page, type Response } from "@playwright/test";
import { randomBytes } from "node:crypto";
import {
  decodeLinesDraft,
  linesAuthoringJson,
  resizeDraftDimensions,
  withoutFreeSpins,
} from "../src/model/lines-draft";
import { orchardFreeSpins } from "../src/model/orchard-free-spins";
import {
  encodeEditor,
  operationId,
  revisionDefinition,
} from "../src/games/revision-client";
import {
  closePhonePanelSheet,
  isPhoneViewport,
  openStage,
  openUtilityPanel,
  playtestTrigger,
  redoDraft,
  saveDraft,
  undoDraft,
  utilityPanel,
} from "./studio-panels";

test.use({
  storageState: { cookies: [], origins: [] },
  reducedMotion: "reduce",
});

function ownerFor(projectName: string): string {
  return projectName === "desktop"
    ? "grid-dimensions-desktop"
    : "grid-dimensions-phone";
}

async function signIn(page: Page, owner: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
}

const gameTabSlug = {
  Overview: "overview",
  Symbols: "symbols",
  Reels: "reels",
  Paytable: "paytable",
  Paylines: "paylines",
  "Win Rules": "win-rules",
  Features: "features",
} as const;

async function openGameTab(
  page: Page,
  name: keyof typeof gameTabSlug,
): Promise<void> {
  await closePhonePanelSheet(page);
  await page.locator(`[data-tour="game-tab-${gameTabSlug[name]}"]`).click();
  if (name === "Win Rules") await openRulesGrid(page);
}

const staggered5x5Heights = [3, 4, 5, 4, 3] as const;
const staggered5x5Inactive = [2, 4] as const;

test("fits authored text glyphs inside dense Overview and Features Test tiles", async ({
  page,
}, testInfo) => {
  await page.setViewportSize(
    isPhoneViewport(page)
      ? { width: 390, height: 844 }
      : { width: 1280, height: 800 },
  );
  await signIn(page, ownerFor(testInfo.project.name));
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await openGameTab(page, "Win Rules");
  await page.getByRole("button", { name: "7×7", exact: true }).click();
  await openGameTab(page, "Symbols");
  await page
    .getByRole("group", { name: "Symbol library" })
    .getByRole("button", { name: "Star", exact: true })
    .click();
  const inspector = await openUtilityPanel(page, "Inspector");
  await inspector.getByText("Symbol settings", { exact: true }).click();
  await inspector.getByLabel("Icon or text").fill("WILD");
  await inspector.getByRole("button", { name: "Apply changes" }).click();

  for (const [view, gridSelector] of [
    ["Overview", ".studio-overview-grid"],
    ["Features", ".studio-feature-grid"],
  ] as const) {
    await openGameTab(page, view);
    if (view === "Features") {
      const retrigger = page.locator(
        ".studio-feature-flow .studio-feature-token.is-repeat",
      );
      await expect(retrigger).toHaveCSS("color", "rgb(202, 180, 255)");
      if (!isPhoneViewport(page)) {
        await retrigger.hover();
        await expect(retrigger).toHaveCSS("color", "rgb(202, 180, 255)");
      }
      await page.getByRole("tab", { name: "Test", exact: true }).click();
      await page
        .getByRole("button", { name: "Force final-spin retrigger" })
        .click();
    }
    const grid = page.locator(gridSelector);
    await expect(grid).toHaveAttribute("data-dense", "true");
    const glyphs = grid
      .locator(".studio-symbol-glyph")
      .filter({ hasText: /^WILD$/u });
    await expect(glyphs.first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const dimensions = await glyphs.evaluateAll((elements) =>
      elements.map((glyph) => {
        const tile = glyph.parentElement!.getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(glyph);
        const bounds = text.getBoundingClientRect();
        return {
          font: Number.parseFloat(getComputedStyle(glyph).fontSize),
          contentHeight: glyph.scrollHeight,
          glyphHeight: glyph.clientHeight,
          fitsTile:
            bounds.left >= tile.left - 1 &&
            bounds.right <= tile.right + 1 &&
            bounds.top >= tile.top - 1 &&
            bounds.bottom <= tile.bottom + 1,
        };
      }),
    );
    await testInfo.attach(view, {
      body: JSON.stringify(dimensions),
      contentType: "application/json",
    });
    for (const glyph of dimensions) {
      expect.soft(glyph.font).toBeLessThanOrEqual(14);
      expect.soft(glyph.contentHeight).toBeLessThanOrEqual(glyph.glyphHeight);
      expect.soft(glyph.fitsTile).toBe(true);
    }
  }
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readScenarioRequestPayload(
  response: Response,
): Record<string, unknown> | undefined {
  if (
    new URL(response.url()).pathname !== "/api/studio/lines-scenario" ||
    response.request().method() !== "POST" ||
    !response.ok()
  ) {
    return undefined;
  }
  try {
    const payload: unknown = response.request().postDataJSON();
    return isRecord(payload) ? payload : undefined;
  } catch {
    return undefined;
  }
}

function hasStaggered5x5Layout(payload: Record<string, unknown>): boolean {
  const draft = payload["draft"];
  if (!isRecord(draft)) return false;
  const layout = draft["layout"];
  if (!isRecord(layout)) return false;
  const heights = layout["heights"];
  if (
    !Array.isArray(heights) ||
    heights.length !== staggered5x5Heights.length
  ) {
    return false;
  }
  const heightValues: readonly unknown[] = heights;
  if (
    !staggered5x5Heights.every(
      (expected, index) => heightValues[index] === expected,
    )
  ) {
    return false;
  }
  const inactive = layout["inactive"];
  if (!Array.isArray(inactive) || inactive.length !== 1) return false;
  const maskedCell: unknown = inactive[0];
  if (!Array.isArray(maskedCell) || maskedCell.length !== 2) return false;
  const maskedCoords: readonly unknown[] = maskedCell;
  return (
    maskedCoords[0] === staggered5x5Inactive[0] &&
    maskedCoords[1] === staggered5x5Inactive[1]
  );
}

function hasPaintedCherryOnStaggered5x5(
  payload: Record<string, unknown>,
): boolean {
  if (!hasStaggered5x5Layout(payload)) return false;
  const columns = payload["columns"];
  if (!Array.isArray(columns)) return false;
  const reel0: unknown = columns[0];
  const reel2: unknown = columns[2];
  if (!Array.isArray(reel0) || !Array.isArray(reel2)) return false;
  const reel0Cells: readonly unknown[] = reel0;
  const reel2Cells: readonly unknown[] = reel2;
  return reel0Cells[0] === "cherry" && reel2Cells[4] === null;
}

async function configureStaggered5x5Layout(
  page: Page,
  options?: { readonly verifyPendingLock?: boolean },
) {
  await openRulesGrid(page);
  const enableLayout = page.getByRole("button", {
    name: "Enable custom layout",
  });
  if (await enableLayout.isVisible().catch(() => false)) {
    await enableLayout.click();
  }

  if (options?.verifyPendingLock) {
    await expect(
      page.getByText(
        "Apply or cancel pending win rule changes before resizing.",
      ),
    ).toBeVisible();
    await expect(
      page
        .getByRole("group", { name: "Grid dimension presets" })
        .getByRole("button", { name: "6×4", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Increase reels" }),
    ).toBeDisabled();
  }

  for (let reel = 0; reel < staggered5x5Heights.length; reel += 1) {
    await page
      .getByLabel(`Reel ${reel + 1} rows`)
      .selectOption(String(staggered5x5Heights[reel]));
  }
  const maskButton = page.getByRole("button", { name: "Layout reel 3, row 5" });
  if ((await maskButton.getAttribute("aria-pressed")) === "true") {
    await maskButton.click();
  }
  await expect(maskButton).toHaveAttribute("aria-pressed", "false");

  const scenarioResponse = page.waitForResponse((response) => {
    const payload = readScenarioRequestPayload(response);
    return payload !== undefined && hasStaggered5x5Layout(payload);
  });
  await applyWinRules(page);
  const response = await scenarioResponse;

  await openRulesGrid(page);
  await expect(page.getByLabel("18 of 64 active cells")).toContainText(
    "18 / 64 cells · custom layout",
  );
  await closePhonePanelSheet(page);
  return response;
}

async function openGenerateRunRail(page: Page): Promise<void> {
  const presets = page.getByRole("group", { name: "Budget preset" });
  if (await presets.isVisible().catch(() => false)) return;
  const runTab = page
    .getByRole("tablist", { name: "Inspector views" })
    .getByRole("tab", { name: "Run" });
  if (await runTab.isVisible().catch(() => false)) {
    await runTab.click();
    await expect(presets).toBeVisible();
    return;
  }
  const budgetBtn = page
    .getByRole("region", { name: "Live search" })
    .getByRole("button", { name: "Budget", exact: true });
  await expect(budgetBtn).toBeVisible({ timeout: 30_000 });
  await budgetBtn.click();
  await expect(presets).toBeVisible();
}

async function runPreviewGeneration(page: Page) {
  await openGenerateRunRail(page);
  await page.locator('button.generation-p-card[aria-label="Preview"]').click();
  const submitted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/generation/jobs" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Start search", exact: true }).click();
  const response = await submitted;
  expect(response.status(), await response.text()).toBe(202);
  const job = (await response.json()) as { id: string };
  const requestPayload = response.request().postDataJSON() as {
    draft?: Record<string, unknown>;
  };

  await closePhonePanelSheet(page);
  const saved = page.getByRole("region", { name: "Saved results" });
  const resultButton = saved
    .locator(`li[data-run-id="${job.id}"] button`)
    .first();
  await expect(resultButton).toBeVisible({ timeout: 30_000 });
  return { id: job.id, draft: requestPayload.draft };
}

test("authors presets, custom steppers, staggered [3,4,5,4,3] layout, all Game views, Features >15 & RoundPlayer, Undo/Redo, and Save & Reopen", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await signIn(page, ownerFor(testInfo.project.name));
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();

  // 1. Presets (3x3, 6x4, 7x7), single-step Undo/Redo, and Paytable 1..reels columns
  await openGameTab(page, "Win Rules");
  const presets = page.getByRole("group", { name: "Grid dimension presets" });

  await presets.getByRole("button", { name: "3×3", exact: true }).click();
  await expect(page.getByLabel("9 of 64 active cells")).toHaveText(
    "9 / 64 cells",
  );
  await openGameTab(page, "Paytable");
  const paytable = page.getByRole("table", { name: "Paytable" });
  async function expectMatchColumns(counts: readonly number[]) {
    const phone = isPhoneViewport(page);
    const headers = [
      phone ? "Symbol · matches" : "Symbol",
      ...counts.map((count) => (phone ? String(count) : `${count} matches`)),
      ...(phone ? [] : ["Shape", "Status"]),
    ];
    const columns = paytable.getByRole("columnheader");
    await expect(columns).toHaveCount(headers.length);
    for (const [index, label] of headers.entries()) {
      await expect(columns.nth(index)).toHaveAccessibleName(label);
    }
  }
  await expectMatchColumns([2, 3]);

  await openGameTab(page, "Win Rules");
  await presets.getByRole("button", { name: "6×4", exact: true }).click();
  await expect(page.getByLabel("24 of 64 active cells")).toHaveText(
    "24 / 64 cells",
  );
  // Single-step Undo/Redo across resize
  await undoDraft(page);
  await openRulesGrid(page);
  await expect(page.getByLabel("9 of 64 active cells")).toHaveText(
    "9 / 64 cells",
  );
  await redoDraft(page);
  await openRulesGrid(page);
  await expect(page.getByLabel("24 of 64 active cells")).toHaveText(
    "24 / 64 cells",
  );

  await openGameTab(page, "Paytable");
  await expectMatchColumns([3, 4, 5, 6]);

  await openGameTab(page, "Win Rules");
  await presets.getByRole("button", { name: "7×7", exact: true }).click();
  await expect(page.getByLabel("49 of 64 active cells")).toHaveText(
    "49 / 64 cells",
  );
  await openGameTab(page, "Paytable");
  await expectMatchColumns([3, 4, 5, 6, 7]);

  // 2. Paylines on 7x7: non-blocking layout-aware generation without browser stall
  await openGameTab(page, "Paylines");
  if (isPhoneViewport(page))
    await page.getByRole("button", { name: "Change set" }).click();
  const paylinesInspector = await openUtilityPanel(page, "Inspector");
  await paylinesInspector
    .getByRole("spinbutton", { name: "Unique lines" })
    .fill("25");
  await paylinesInspector
    .getByRole("button", { name: "Generate lines" })
    .click();
  await expect(
    paylinesInspector
      .getByRole("group", { name: "Enabled line coverage" })
      .locator("span"),
  ).toHaveCount(49);
  await closePhonePanelSheet(page);
  await expect(
    page
      .getByRole("group", { name: "Base lines" })
      .getByRole("button", { name: /enabled$/u }),
  ).toHaveCount(25);

  // 3. Features: thresholds > 15 on 7x7
  await openGameTab(page, "Features");
  await page
    .getByRole("group", { name: "Feature flow" })
    .getByRole("button", { name: /^Entry trigger/u })
    .click();
  const featurePanel = await openUtilityPanel(page, "Inspector");
  const customDetails = featurePanel.locator("details.studio-feature-custom");
  if ((await customDetails.getAttribute("open")) === null) {
    await customDetails.locator("summary").first().click();
  }
  const entryThresholdInput = featurePanel.getByLabel("Entry threshold");
  await expect(entryThresholdInput).toHaveAttribute("max", "49");
  await entryThresholdInput.fill("20");
  await featurePanel
    .getByRole("button", { name: "Apply custom values" })
    .click();
  await closePhonePanelSheet(page);
  await expect(page.getByText(/20\+ Stars/u)).toBeVisible();

  // 4. Custom steppers down from 7x7 to 5x5 + staggered [3, 4, 5, 4, 3] with inactive mask
  await openGameTab(page, "Win Rules");
  await page.getByRole("button", { name: "Decrease reels" }).click();
  await page.getByRole("button", { name: "Decrease reels" }).click();
  await page.getByRole("button", { name: "Decrease rows" }).click();
  await page.getByRole("button", { name: "Decrease rows" }).click();
  await expect(page.getByLabel("Reels", { exact: true })).toHaveValue("5");
  await expect(page.getByLabel("Rows", { exact: true })).toHaveValue("5");
  await expect(page.getByLabel("25 of 64 active cells")).toHaveText(
    "25 / 64 cells",
  );

  const staggeredScenario = await configureStaggered5x5Layout(page, {
    verifyPendingLock: true,
  });
  const scenarioReq = staggeredScenario.request().postDataJSON() as {
    draft: {
      evaluatorVersion: number;
      dimensions?: { reels: number; rows: number };
      layout?: { heights: number[]; inactive: [number, number][] };
    };
    columns: (string | null)[][];
  };
  expect(scenarioReq.draft.evaluatorVersion).toBe(8);
  expect(scenarioReq.draft.dimensions).toEqual({ reels: 5, rows: 5 });
  expect(scenarioReq.draft.layout).toEqual({
    heights: [3, 4, 5, 4, 3],
    inactive: [[2, 4]],
  });
  expect(scenarioReq.columns[0]?.[3]).toBeNull();
  expect(scenarioReq.columns[0]?.[4]).toBeNull();
  expect(scenarioReq.columns[1]?.[4]).toBeNull();
  expect(scenarioReq.columns[2]?.[4]).toBeNull();
  expect(scenarioReq.columns[3]?.[4]).toBeNull();
  expect(scenarioReq.columns[4]?.[3]).toBeNull();
  expect(scenarioReq.columns[4]?.[4]).toBeNull();

  // Painted Scenario: verify inactive cells & live evaluation on paint
  const scenarioGrid = page.getByRole("group", { name: "Scenario grid" });
  await expect(
    scenarioGrid.getByRole("img", { name: "Inactive reel 3, row 5" }),
  ).toBeVisible();
  await expect(
    scenarioGrid.getByRole("img", { name: /^Inactive reel/u }),
  ).toHaveCount(7);
  await page.getByRole("button", { name: "Paint Cherry" }).click();
  const paintEval = page.waitForResponse((response) => {
    const payload = readScenarioRequestPayload(response);
    return payload !== undefined && hasPaintedCherryOnStaggered5x5(payload);
  });
  await scenarioGrid.getByRole("button", { name: /^Reel 1, row 1,/u }).click();
  await paintEval;
  await expect(page.getByLabel("Scenario award")).toBeVisible();

  // Single-step Undo/Redo on custom layout commit
  await undoDraft(page);
  await openRulesGrid(page);
  await expect(page.getByLabel("25 of 64 active cells")).toHaveText(
    "25 / 64 cells",
  );
  await redoDraft(page);
  await openRulesGrid(page);
  await expect(page.getByLabel("18 of 64 active cells")).toContainText(
    "18 / 64 cells · custom layout",
  );

  // 5. Overview: dynamic dimensions link + active/inactive tiles
  await openGameTab(page, "Overview");
  const overviewDimLink = page.getByRole("button", {
    name: "Grid dimensions 5×5, open Win Rules",
  });
  await expect(overviewDimLink).toHaveText("5×5 (18 cells)");
  const overviewGrid = page.getByRole("group", { name: "Game overview grid" });
  await expect(overviewGrid.getByRole("button")).toHaveCount(18);
  await expect(
    overviewGrid.getByRole("img", { name: /^Inactive reel/u }),
  ).toHaveCount(7);
  await expect(
    overviewGrid.getByRole("img", { name: "Inactive reel 3, row 5" }),
  ).toBeVisible();

  // 6. Reels: per-reel visible heights and per-reel maxVisible limits
  await openGameTab(page, "Reels");
  const reelBank = page.getByRole("group", { name: "Reel bank" });
  const r1Header = reelBank.getByRole("button", {
    name: /^Reel 1, \d+ stops, 3 visible rows$/u,
  });
  const r2Header = reelBank.getByRole("button", {
    name: /^Reel 2, \d+ stops, 4 visible rows$/u,
  });
  const r3Header = reelBank.getByRole("button", {
    name: /^Reel 3, \d+ stops$/u,
  });
  await expect(r1Header).toBeVisible();
  await expect(r2Header).toBeVisible();
  await expect(r3Header).toBeVisible();
  await expect(reelBank.locator('[data-inactive="true"]')).toHaveCount(7);

  await r1Header.click();
  let reelsInspector = await openUtilityPanel(page, "Inspector");
  const r1WeightsSummary = reelsInspector.getByText("Weights and arrangement", {
    exact: true,
  });
  await r1WeightsSummary.click();
  const r1MaxVisible = reelsInspector.getByLabel("Maximum in 3 visible rows");
  await expect(r1MaxVisible).toHaveAttribute("max", "3");
  await r1MaxVisible.fill("2");
  await reelsInspector
    .getByRole("button", { name: "Regenerate unlocked stops" })
    .click();
  await expect(
    reelsInspector.getByRole("button", { name: "Clear arrangement limits" }),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await undoDraft(page);

  await r3Header.click();
  reelsInspector = await openUtilityPanel(page, "Inspector");
  const r3MaxVisible = reelsInspector.getByLabel("Maximum in 5 visible rows");
  if (!(await r3MaxVisible.isVisible().catch(() => false))) {
    await reelsInspector
      .getByText("Weights and arrangement", { exact: true })
      .click();
  }
  await expect(r3MaxVisible).toHaveAttribute("max", "5");
  await closePhonePanelSheet(page);

  // 7. Paylines on staggered layout: inactive coverage + layout-aware generation
  await openGameTab(page, "Paylines");
  if (isPhoneViewport(page))
    await page.getByRole("button", { name: "Change set" }).click();
  const staggeredPaylinesInspector = await openUtilityPanel(page, "Inspector");
  await expect(
    staggeredPaylinesInspector.getByLabel("Reel 3, row 5: inactive"),
  ).toBeVisible();
  await staggeredPaylinesInspector
    .getByRole("spinbutton", { name: "Unique lines" })
    .fill("15");
  await staggeredPaylinesInspector
    .getByRole("button", { name: "Generate lines" })
    .click();
  await closePhonePanelSheet(page);
  await expect(
    page
      .getByRole("group", { name: "Base lines" })
      .getByRole("button", { name: /enabled$/u }),
  ).toHaveCount(15);

  // 8. Features -> Test: RoundPlayer stepping through a forced test round with distinct inactive vs active cells
  await openGameTab(page, "Features");
  // Resizing down from 7x7 to 18 active cells clamped Entry threshold from 20 -> 18.
  // Lower Entry threshold to 3 so forced test has plenty of active non-trigger cells too.
  await page
    .getByRole("group", { name: "Feature flow" })
    .getByRole("button", { name: /^Entry trigger/u })
    .click();
  const fsInspector = await openUtilityPanel(page, "Inspector");
  await fsInspector
    .getByRole("radiogroup", { name: "Minimum Stars presets" })
    .getByRole("radio", { name: "3", exact: true })
    .click();
  await closePhonePanelSheet(page);

  await page.getByRole("tab", { name: "Test", exact: true }).click();
  const forcedRequest = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/studio/feature-test" &&
      response.request().method() === "POST" &&
      response.ok(),
  );
  await page
    .getByRole("button", { name: "Force final-spin retrigger" })
    .click();
  await forcedRequest;

  const visibleGrid = page.getByRole("table", { name: "Visible grid" });
  const eventStream = page.getByLabel("Event stream");
  const firstGridEvent = eventStream
    .getByRole("option", { name: /Grid revealed/u })
    .first();
  await eventStream.selectOption(
    (await firstGridEvent.getAttribute("value")) ?? "",
  );
  await expect(visibleGrid).toBeVisible();
  await expect(visibleGrid.locator("tbody tr")).toHaveCount(5);
  await expect(visibleGrid.locator('td[data-inactive="true"]')).toHaveCount(7);
  await expect(
    visibleGrid.locator('td:not([data-inactive="true"])'),
  ).toHaveCount(18);

  // Step forward in RoundPlayer and verify cursor advances cleanly
  const initialEventValue = await eventStream.inputValue();
  const nextStep = page.getByRole("button", { name: "Next", exact: true });
  await expect(nextStep).toBeEnabled();
  await nextStep.click();
  expect(await eventStream.inputValue()).not.toBe(initialEventValue);

  // 9. Save & Reopen round-trip persistence
  await saveDraft(page, "Staggered 5x5 Grid");
  const savedId = new URL(page.url()).searchParams.get("studio-draft");
  expect(savedId).toBeTruthy();

  await page.goto(`/?studio-draft=${savedId}&studio-preview=game`);
  await expect(
    page.getByRole("button", { name: "Grid dimensions 5×5, open Win Rules" }),
  ).toHaveText("5×5 (18 cells)");
  await openGameTab(page, "Win Rules");
  await expect(page.getByLabel("18 of 64 active cells")).toContainText(
    "18 / 64 cells · custom layout",
  );
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("img", { name: "Inactive reel 3, row 5" }),
  ).toBeVisible();

  await assertNoHorizontalOverflow(page);
});

test("blocks legacy v1 Lattice on non-5x3, runs Genetic v2 cleanly, and executes Preview generation on non-5x3 and staggered grids", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await signIn(page, ownerFor(testInfo.project.name));
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();

  // Resize to 6x4
  await openGameTab(page, "Win Rules");
  await page
    .getByRole("group", { name: "Grid dimension presets" })
    .getByRole("button", { name: "6×4", exact: true })
    .click();
  await expect(page.getByLabel("24 of 64 active cells")).toHaveText(
    "24 / 64 cells",
  );

  await closePhonePanelSheet(page);

  // 1. Optimize: legacy v1 Lattice blocked on non-5x3, Genetic v2 runs cleanly
  await openStage(page, "Optimize");
  await expect(page.locator('[data-tour="optimize-card"]')).toBeVisible();

  if (isPhoneViewport(page)) {
    await page.locator('[data-tour="optimize-priorities-trigger"]').click();
  }
  await page.getByRole("radio", { name: "Step search", exact: true }).click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByText(
      "Lattice fitting supports 5×3 grids only. Use Genetic optimization (lines-optimizer-v2) for custom grid dimensions.",
    ),
  ).toBeVisible();
  await expect(page.locator('[data-tour="optimize-run"]')).toBeDisabled();

  if (isPhoneViewport(page)) {
    await page.locator('[data-tour="optimize-priorities-trigger"]').click();
  }
  await page
    .getByRole("radio", { name: "Evolve (genetic)", exact: true })
    .click();
  const tuningPanel = utilityPanel(page, "Optimize tuning");
  await tuningPanel.getByRole("radio", { name: /Quick/i }).click();
  await closePhonePanelSheet(page);

  const gaRequestPromise = page.waitForRequest(
    (req) =>
      req.method() === "POST" &&
      new URL(req.url()).pathname === "/api/generation/jobs" &&
      (req.postData() ?? "").includes('"driver":"lines-optimizer-v2"'),
  );
  await page.locator('[data-tour="optimize-run"]').click();
  const gaRequest = await gaRequestPromise;
  const gaBody = gaRequest.postDataJSON() as {
    driver: string;
    draft: {
      evaluatorVersion: number;
      dimensions?: { reels: number; rows: number };
      layout?: unknown;
    };
  };
  expect(gaBody.driver).toBe("lines-optimizer-v2");
  expect(gaBody.draft.evaluatorVersion).toBe(8);
  expect(gaBody.draft.dimensions).toEqual({ reels: 6, rows: 4 });
  expect(gaBody.draft.layout).toBeUndefined();

  await expect(page.locator(".opt-cmd-phase")).toHaveText(
    /Verified|Best in scope/u,
    { timeout: 60_000 },
  );

  // 2. Generate: Preview run on rectangular 6x4
  await openStage(page, "Generate");
  const rectRun = await runPreviewGeneration(page);
  expect(rectRun.draft).toMatchObject({
    evaluatorVersion: 8,
    dimensions: { reels: 6, rows: 4 },
  });

  // 3. Reconfigure to staggered [3, 4, 5, 4, 3] + inactive mask and run Preview generation
  await openStage(page, "Game");
  await openGameTab(page, "Win Rules");
  await page.getByRole("button", { name: "Decrease reels" }).click();
  await page.getByRole("button", { name: "Increase rows" }).click();
  await expect(page.getByLabel("25 of 64 active cells")).toHaveText(
    "25 / 64 cells",
  );
  await configureStaggered5x5Layout(page);

  await openStage(page, "Generate");
  const staggeredRun = await runPreviewGeneration(page);
  expect(staggeredRun.draft).toMatchObject({
    evaluatorVersion: 8,
    dimensions: { reels: 5, rows: 5 },
    layout: {
      heights: [3, 4, 5, 4, 3],
      inactive: [[2, 4]],
    },
  });
});

test("spins 7x7 and staggered grids in Interactive Playtest on desktop and 390x844 phone with >=44px targets and zero horizontal overflow", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const phone = isPhoneViewport(page);
  await page.setViewportSize(
    phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
  );
  await signIn(page, ownerFor(testInfo.project.name));
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();

  // 1. 7x7 dense grid in Playtest
  await openGameTab(page, "Win Rules");
  await page
    .getByRole("group", { name: "Grid dimension presets" })
    .getByRole("button", { name: "7×7", exact: true })
    .click();
  await expect(page.getByLabel("49 of 64 active cells")).toHaveText(
    "49 / 64 cells",
  );

  await closePhonePanelSheet(page);
  await playtestTrigger(page).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();
  await expect(page.locator(".studio-playtest-game-tag")).toContainText(
    "· 7×7",
  );

  const grid7x7 = playtest.getByRole("img", { name: "7 by 7 reel grid" });
  await expect(grid7x7).toBeVisible();
  await expect(grid7x7).toHaveAttribute("data-dense", "true");
  await expect(grid7x7.locator(".pt-cell")).toHaveCount(49);
  await expect(playtest.locator(".pt-payline-svg")).toHaveAttribute(
    "viewBox",
    "0 0 700 700",
  );
  const grid7x7Bounds = await grid7x7.evaluate((grid) => {
    const gridRect = grid.getBoundingClientRect();
    const cells = Array.from(grid.querySelectorAll(".pt-cell"));
    const minCellSize = Math.min(
      ...cells.map((c) => {
        const r = c.getBoundingClientRect();
        return Math.min(r.width, r.height);
      }),
    );
    const maxRight = Math.max(
      ...cells.map((c) => c.getBoundingClientRect().right),
    );
    const maxBottom = Math.max(
      ...cells.map((c) => c.getBoundingClientRect().bottom),
    );
    return {
      minCellSize,
      fitsWidth: maxRight <= gridRect.right + 2,
      fitsHeight: maxBottom <= gridRect.bottom + 2,
    };
  });
  expect(grid7x7Bounds.minCellSize).toBeGreaterThan(20);
  expect(grid7x7Bounds.fitsWidth).toBe(true);
  expect(grid7x7Bounds.fitsHeight).toBe(true);

  await playtest.getByRole("button", { name: "Turbo", exact: true }).click();
  await playtest.getByRole("button", { name: /Spin · 1×/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await assertNoHorizontalOverflow(page);

  if (phone) {
    const spinBox = await playtest
      .getByRole("button", { name: /Spin · 1×/u })
      .boundingBox();
    expect(spinBox).not.toBeNull();
    expect(spinBox!.height).toBeGreaterThanOrEqual(46);

    await playtest.getByRole("button", { name: "Auto", exact: true }).click();
    for (const label of [
      "Auto 10",
      "Auto 25",
      "Auto 50",
      "Natural",
      "Final pool",
      "Session",
      "Inspect events",
    ]) {
      const box = await playtest
        .getByRole("button", { name: label, exact: true })
        .boundingBox();
      expect(box, `Expected touch target box for ${label}`).not.toBeNull();
      expect(box!.height, `${label} height >= 44px`).toBeGreaterThanOrEqual(44);
    }
  }

  // 2. Staggered [3, 4, 5, 4, 3] + inactive mask in Playtest
  await closePhonePanelSheet(page);
  await openStage(page, "Game");
  await openGameTab(page, "Win Rules");
  await page.getByRole("button", { name: "Decrease reels" }).click();
  await page.getByRole("button", { name: "Decrease reels" }).click();
  await page.getByRole("button", { name: "Decrease rows" }).click();
  await page.getByRole("button", { name: "Decrease rows" }).click();
  await configureStaggered5x5Layout(page);

  await closePhonePanelSheet(page);
  await playtestTrigger(page).click();
  await expect(playtest).toBeVisible();
  await expect(page.locator(".studio-playtest-game-tag")).toContainText(
    "· 5×5 · 18/25 active",
  );

  const grid5x5 = playtest.getByRole("img", { name: "5 by 5 reel grid" });
  await expect(grid5x5).toBeVisible();
  await expect(grid5x5).toHaveAttribute("data-dense", "true");
  await expect(grid5x5.locator('.pt-cell[data-inactive="true"]')).toHaveCount(
    7,
  );
  await expect(
    grid5x5.locator('.pt-cell:not([data-inactive="true"])'),
  ).toHaveCount(18);
  await expect(playtest.locator(".pt-payline-svg")).toHaveAttribute(
    "viewBox",
    "0 0 500 500",
  );

  await playtest.getByRole("button", { name: /Spin · 1×/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await assertNoHorizontalOverflow(page);

  if (phone) {
    await playtest.getByRole("button", { name: "Auto", exact: true }).click();
    for (const label of ["Auto 10", "Auto 25", "Auto 50"]) {
      const box = await playtest
        .getByRole("button", { name: label, exact: true })
        .boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
  }
});

test("renders dynamic PaylineHeatmap and EventInspector in Analyze and reports eligible Export readiness on staggered grids across desktop and 390x844 phone", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const phone = isPhoneViewport(page);
  await page.setViewportSize(
    phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
  );
  const owner = ownerFor(testInfo.project.name);
  await signIn(page, owner);

  // Build a real v8 staggered [3, 4, 5, 4, 3] + inactive [2, 4] draft whose
  // deterministic strips guarantee 100% plan coverage for Verified Export readiness
  // and line awards for PaylineHeatmap + EventInspector.
  const staggeredLayout = {
    heights: [3, 4, 5, 4, 3],
    inactive: [[2, 4]] as [number, number][],
  };
  const baseStaggered = resizeDraftDimensions(
    withoutFreeSpins(orchardFreeSpins),
    { reels: 5, rows: 5 },
    staggeredLayout,
  );
  const deterministicStaggered = decodeLinesDraft({
    ...baseStaggered,
    strips: baseStaggered.strips.map(() => [
      "diamond",
      "diamond",
      "diamond",
      "diamond",
      "diamond",
    ]),
    lines: [
      { id: "middle", rows: [1, 1, 1, 1, 1], enabled: true },
      { id: "top", rows: [0, 0, 0, 0, 0], enabled: true },
    ],
  });
  const serializedDraft = JSON.parse(
    linesAuthoringJson(deterministicStaggered),
  ) as Record<string, unknown>;

  // Evaluate a real seeded round first to get the exact payout units produced by the Rust engine.
  const origin = new URL(page.url()).origin;
  const seededProbe = await page.request.post("/api/studio/seeded-round", {
    headers: { Origin: origin },
    data: {
      draft: serializedDraft,
      seed: Array.from({ length: 32 }, () => 0),
      rules: { stepLimit: 16_384, cap: null },
    },
  });
  expect(seededProbe.ok(), await seededProbe.text()).toBe(true);
  const probeBody = (await seededProbe.json()) as {
    evaluatorVersion: number;
    total: string;
  };
  expect(probeBody.evaluatorVersion).toBe(8);
  expect(BigInt(probeBody.total)).toBeGreaterThan(0n);

  const jobId = randomBytes(16).toString("hex");
  const created = await page.request.post("/api/generation/jobs", {
    headers: { Origin: origin },
    data: {
      version: 1,
      driver: "lines-generation-v1",
      owner,
      id: jobId,
      draft: serializedDraft,
      plan: {
        cap: probeBody.total,
        exacts: [
          {
            payout: probeBody.total,
            probability: { numerator: "1", denominator: "1" },
          },
        ],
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
  expect(created.status(), await created.text()).toBe(202);
  await expect
    .poll(
      async () =>
        (
          await page.request.get(`/api/generation/jobs/${jobId}/result`)
        ).status(),
      { timeout: 30_000 },
    )
    .toBe(200);

  const artifactDigest = async (kind: "input" | "result") => {
    const response = await page.request.get(
      `/api/generation/jobs/${jobId}/${kind}`,
    );
    expect(response.ok()).toBe(true);
    const hash = /^"([a-f0-9]{64})"$/u.exec(
      response.headers()["etag"] ?? "",
    )?.[1];
    if (!hash) throw new Error("Expected a strong artifact ETag.");
    return hash;
  };
  const [inputDigest, resultDigest] = await Promise.all([
    artifactDigest("input"),
    artifactDigest("result"),
  ]);

  await page.evaluate(
    ({ owner, run }) => {
      localStorage.setItem(
        `emotiona:generation-results:${owner}`,
        JSON.stringify({ runs: [run], selected: run.id }),
      );
    },
    { owner, run: { id: jobId, inputDigest, resultDigest } },
  );

  // Save and open the exact deterministicStaggered draft so Studio's live mathHash matches analysis.mathHash.
  const contextReply = await page.request.get("/api/games");
  expect(contextReply.ok(), await contextReply.text()).toBe(true);
  const { context } = (await contextReply.json()) as { context: string };
  const sendGameOp = (operation: object) =>
    page.request.post("/api/games", {
      headers: { Origin: origin },
      data: { version: 1, context, operation },
    });
  const createdGame = await sendGameOp({
    type: "create",
    operationId: operationId(),
    title: `Staggered Analyze ${jobId.slice(0, 8)}`,
    visibility: "private",
  });
  expect(createdGame.ok(), await createdGame.text()).toBe(true);
  const { gameId } = (await createdGame.json()) as { gameId: string };
  const savedGame = await sendGameOp({
    type: "saveVersionedDraft",
    operationId: operationId(),
    gameId,
    expectedDraftVersion: 0,
    definition: await revisionDefinition(deterministicStaggered),
    editor: encodeEditor(deterministicStaggered),
  });
  expect(savedGame.ok(), await savedGame.text()).toBe(true);

  await page.goto(`/?studio-preview=game&studio-draft=${gameId}`);
  await openStage(page, "Generate");
  const staggeredRun = page
    .getByRole("region", { name: "Saved results" })
    .locator(`li[data-run-id="${jobId}"] button`)
    .first();
  await staggeredRun.click();
  await expect(staggeredRun).toHaveAttribute("aria-pressed", "true");

  // 1. Analyze: dynamic PaylineHeatmap & EventInspector (.analysis-event-grid)
  await openStage(page, "Analyze");
  const analyzeNav = page.getByRole("navigation", { name: "Analysis views" });
  await analyzeNav
    .getByRole("button", { name: "Symbols & lines", exact: true })
    .click();

  await page.locator('[data-tour="analyze-breakdown-paylines-tab"]').click();
  const heatmap = page.getByRole("img", {
    name: "5 by 5 payline contribution heatmap",
  });
  await expect(heatmap).toBeVisible({ timeout: 15_000 });
  await expect(heatmap).toHaveAttribute("data-dense", "true");
  await expect(heatmap.locator(".analysis-linegrid-cell")).toHaveCount(25);
  await expect(
    heatmap.locator('.analysis-linegrid-cell[data-inactive="true"]'),
  ).toHaveCount(7);
  await expect(heatmap.locator(".analysis-linegrid-svg")).toHaveAttribute(
    "viewBox",
    "0 0 500 500",
  );
  await assertNoHorizontalOverflow(page);

  await page
    .getByRole("region", { name: "Paylines", exact: true })
    .getByRole("button")
    .first()
    .click();
  const eventInspector = utilityPanel(page, "Symbols & Lines");
  await eventInspector
    .getByRole("button", { name: /^Inspect award event/u })
    .first()
    .click();
  const eventGrid = eventInspector.locator("table.analysis-event-grid");
  await expect(eventGrid).toBeVisible({ timeout: 15_000 });
  await expect(eventGrid).toHaveAttribute("data-dense", "true");
  await expect(eventGrid.locator("tbody tr")).toHaveCount(5);
  await expect(eventGrid.locator('td[data-inactive="true"]')).toHaveCount(7);
  await expect(eventGrid.locator('td:not([data-inactive="true"])')).toHaveCount(
    18,
  );
  await closePhonePanelSheet(page);
  await assertNoHorizontalOverflow(page);

  // 2. Export: readiness reports eligible verification
  await openStage(page, "Export");
  await expect(
    page.getByRole("heading", { name: "Verified for an earlier plan" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();
  await expect(page.getByText("100% of planned payouts covered")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Verify and download" }),
  ).toBeEnabled();
  await assertNoHorizontalOverflow(page);
});
