import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { anyPaysStudy, symbolStudy as study } from "./symbol-workflow-study";
import { studyPayload } from "./symbol-workflow-wire";

test.use({
  storageState: { cookies: [], origins: [] },
  reducedMotion: "reduce",
});

async function signIn(page: Page) {
  const binary = process.env.EMOTIONA_E2E_API_BIN;
  const dataDir = process.env.EMOTIONA_DATA_DIR;
  if (!binary || !dataDir)
    throw new Error("Use the isolated Studio E2E runner.");
  const account = `symbols-${randomUUID().slice(0, 12)}`;
  execFileSync(binary, ["create-member", account], { input: "test\n" });
  await page.goto("/studio/0");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fstudio%2F0$/u);
  await page.getByLabel("Username").fill(account);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
}

async function checkHelp(page: Page) {
  const help = page.getByRole("button", { name: "Help", exact: true });
  await help.press("Enter");
  const guide = page.getByRole("article", { name: "Emotiona help" });
  await expect(
    guide.getByText(/In Lines, matching symbols pay along a path/),
  ).toBeVisible();
  await expect(
    guide.getByText(
      /search changes symbol weights while keeping the same quotas/i,
    ),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(help).toBeFocused();
}

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });

const editor = (page: Page) =>
  page.getByRole("dialog", { name: "Configure symbols" });

const runPicker = (page: Page) =>
  page.getByRole("combobox", { name: "Run", exact: true });

const runView = (page: Page, name: string) =>
  button(page.getByRole("navigation", { name: "Run views" }), name);

function responseFor(page: Page, operation: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/v2/${operation}` &&
      response.request().method() === "POST",
  );
}

async function createSymbolGame(page: Page, title: string) {
  await signIn(page);
  await button(page, "Create your game").press("Enter");
  const create = page.getByRole("dialog").filter({
    has: page.getByRole("textbox", { name: "Game name" }),
  });
  const visibility = create.getByRole("radio", {
    name: "Private",
    exact: true,
  });
  await visibility.check();
  await create.getByRole("textbox", { name: "Game name" }).fill(title);
  await button(create, "Create game").press("Enter");
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Generation model" })
    .selectOption("Symbols");
}

async function resize(
  dialog: Locator,
  dimensions: { columns: number; rows: number },
) {
  await dialog
    .getByRole("spinbutton", { name: "Columns", exact: true })
    .fill(String(dimensions.columns));
  await dialog
    .getByRole("spinbutton", { name: "Rows", exact: true })
    .fill(String(dimensions.rows));
  await button(dialog, "Resize").press("Enter");
  await expect(
    dialog.getByText(
      new RegExp(`^Grid geometry · ${dimensions.columns}×${dimensions.rows}`),
    ),
  ).toBeVisible();
}

function forecast(dialog: Locator) {
  return dialog.getByRole("region", { name: "Expected payout odds" });
}

async function configureLines(page: Page) {
  await button(page, "Configure symbols").press("Enter");
  const dialog = editor(page);
  await expect(forecast(dialog)).toContainText(
    "Estimated · 100,000 whole grids",
  );
  await dialog.getByText(/^Grid geometry · 5×3/).press("Enter");
  await resize(dialog, study.grid);
  await dialog
    .getByRole("combobox", { name: "Template" })
    .selectOption("straight");
  await button(dialog, "Replace lines").press("Enter");
  await button(dialog, /^Line 1, rows 1, 1, 1$/u).press("Enter");
  const firstColumn = dialog.getByRole("radiogroup", {
    name: "Column 1",
    exact: true,
  });
  await firstColumn.getByRole("radio", { name: "Row 1" }).press("ArrowDown");
  await expect(firstColumn.getByRole("radio", { name: "Row 2" })).toBeChecked();
  await expect(button(dialog, /^Line 1, rows 2, 1, 1$/u)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(dialog.getByRole("combobox", { name: "Direction" })).toHaveValue(
    "both",
  );

  for (const symbol of study.symbols) {
    await button(dialog, symbol).press("Enter");
    await button(dialog, "Remove tier 3").press("Enter");
    await button(dialog, "Remove tier 2").press("Enter");
    if (symbol === "Cherry") {
      await dialog
        .getByRole("textbox", { name: "Tier 1 award" })
        .fill(String(study.cherryAward));
    }
  }
  const targets = {
    "Draw budget": study.budget,
    "Pool size": study.pool,
    Seed: study.seed,
    "Target RTP (%)": study.rtp,
    "Target hits (%)": study.hits,
  };
  for (const [name, value] of Object.entries(targets)) {
    await dialog
      .getByRole("textbox", { name, exact: true })
      .fill(String(value));
  }
  await button(dialog, "Review").press("Enter");
  await expect(
    dialog.getByRole("heading", { name: "Review changes" }),
  ).toBeFocused();
  await expect(forecast(dialog)).toContainText(
    "The table includes all possible payouts.",
  );
  await expect(
    dialog.getByText(
      /Projected plan · 330\.00% retained RTP · 30\.00% retained hits/,
    ),
  ).toBeVisible();
  const apply = button(dialog, "Apply");
  await expect(apply).toBeEnabled();
  await apply.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/Lines · 3×2/)).toBeVisible();
}

function seedOrder(packed: string) {
  const bytes = Buffer.from(packed, "base64");
  return Array.from({ length: bytes.length / 4 }, (_, index) =>
    bytes.readUInt32BE(index * 4),
  );
}

const displaySeed = (seed: number) => seed.toLocaleString("en-US");

async function lookUpSeed(page: Page, seed: number) {
  const lookup = page.getByRole("textbox", { name: "Find seed", exact: true });
  await lookup.fill(String(seed));
  await lookup.press("Enter");
}

async function checkViewport(page: Page) {
  const { clientWidth, scrollWidth } = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(scrollWidth).toBe(clientWidth);
}
test("authors, edits, compares and revisits a custom Lines study", async ({
  page,
}) => {
  test.slow();
  await test.step("Configure and review the custom Lines model", async () => {
    await createSymbolGame(page, study.title);
    await checkHelp(page);
    await configureLines(page);
  });

  const generated = responseFor(page, "runs");
  const generate = button(page, "Generate");
  await expect(generate).toBeEnabled();
  await generate.press("Enter");
  const originalResponse = await generated;
  expect(originalResponse.status()).toBe(200);
  const spec = studyPayload(
    "RunSpec",
    originalResponse.request().postDataJSON(),
  );
  const original = studyPayload("Run", await originalResponse.json());
  expect(spec).toMatchObject({
    seed: study.seed,
    budget: study.budget,
    poolSize: study.pool,
    volatility: "low",
    model: {
      ...study.grid,
      rules: { mode: "lines", direction: "both", paths: study.paths },
    },
  });
  expect(
    spec.model.symbols.map(({ name, weight, tiers }) => ({
      name,
      weight,
      tiers,
    })),
  ).toEqual(
    study.symbols.map((name) => ({
      name,
      weight: study.weight,
      tiers: [
        {
          count: 3,
          award:
            100 * (name === "Cherry" ? study.cherryAward : study.otherAward),
        },
      ],
    })),
  );
  expect(original.plan.forecast.method).toBe("exact");
  expect(original.plan.estimatedDraws).toBe(study.sourceEstimate);
  expect(original.retained.count).toBe(study.retained);

  const picker = runPicker(page);
  await expect(
    picker.getByRole("option", { name: /^Run 1 · Symbols/ }),
  ).toBeAttached();
  const sourceId = await picker.inputValue();
  const { retainedSeed, replacementSeed } = study.swap;
  const retainedLabel = displaySeed(retainedSeed);
  const replacementLabel = displaySeed(replacementSeed);

  const edit =
    await test.step("Diagnose the shortfall and swap two 10× seeds", async () => {
      const drawSlider = page.getByRole("slider", { name: "Candidate draw" });
      await drawSlider.press("End");
      await expect(
        page.getByText(`Budget exhausted · ${study.missing} seeds missing.`),
      ).toBeVisible();
      await button(page, "Review shortfall and edit targets").press("Enter");
      await expect(
        page.getByRole("list", { name: "Bucket deficits" }),
      ).toHaveText(`${study.limitingPayout} needs ${study.missing} more`);
      await expect(
        page.getByRole("spinbutton", { name: "Candidate budget" }),
      ).toBeFocused();
      await picker.selectOption(sourceId);
      await runView(page, "Buckets").press("Enter");

      await lookUpSeed(page, retainedSeed);
      await button(page, `Inspect seed ${retainedLabel}`).press("Enter");
      const kept = page.getByRole("region", {
        name: `Seed ${retainedLabel} · ${study.swapPayout}`,
      });
      await expect(
        kept.getByRole("list", { name: "Winning components" }),
      ).toContainText("Lemon · Path 2 from the left");
      await button(page, `Select retained seed ${retainedLabel}`).press(
        "Enter",
      );

      await lookUpSeed(page, replacementSeed);
      await button(page, `Inspect seed ${replacementLabel}`).press("Enter");
      const discarded = page.getByRole("region", {
        name: `Seed ${replacementLabel} · ${study.swapPayout}`,
      });
      await expect(
        discarded
          .getByRole("table", { name: "Draw grid" })
          .getByRole("cell", { name: /winning cell/ }),
      ).toHaveCount(3);
      await expect(
        discarded.getByRole("list", { name: "Winning components" }),
      ).toContainText("Star · Path 1 from the left");
      await button(page, `Select discarded seed ${replacementLabel}`).press(
        "Enter",
      );
      const swapped = responseFor(page, "swaps");
      await button(page, "Swap seeds").press("Enter");
      const response = await swapped;
      expect(response.status()).toBe(200);
      expect(response.request().postDataJSON() as unknown).toEqual({
        spec,
        swaps: [study.swap],
      });
      const edited = studyPayload("SwapResult", await response.json());
      const order = seedOrder(original.shuffledSeeds);
      expect(order).toContain(retainedSeed);
      expect(order).not.toContain(replacementSeed);
      expect(seedOrder(edited.shuffledSeeds)).toEqual(
        order.map((seed) => (seed === retainedSeed ? replacementSeed : seed)),
      );
      await expect(discarded).toContainText("Retained in the current pool");
      await checkViewport(page);
      return edited;
    });

  await test.step("Search from the original inputs and compare the linked variant", async () => {
    await runView(page, "Overview").press("Enter");
    await button(page, "Start experiment").press("Enter");
    const confirm = page.getByRole("alertdialog", {
      name: "Search from the original run?",
    });
    await expect(button(confirm, "Cancel")).toBeFocused();
    const searched = responseFor(page, "search");
    await button(confirm, "Use original run for search").press("Enter");
    const response = await searched;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON() as unknown).toEqual({
      ...spec,
      quotas: { mode: "explicit", counts: original.plan.quotas },
    });
    expect((await response.json()) as unknown).toMatchObject({
      source: { estimatedDraws: study.sourceEstimate },
    });
    const step = page.getByRole("combobox", { name: "Select step" });
    await step.selectOption(String(study.trial));
    await expect(
      page
        .getByRole("table", { name: "Symbol weights" })
        .getByRole("row", { name: "Cherry 10 11 +1" }),
    ).toBeVisible();
    await expect(
      page.getByText("69 fewer estimated draws.", { exact: false }),
    ).toBeVisible();

    const variantGenerated = responseFor(page, "runs");
    await button(page, "Generate separate variant").press("Enter");
    const variantResponse = await variantGenerated;
    expect(variantResponse.status()).toBe(200);
    const variantSpec = studyPayload(
      "RunSpec",
      variantResponse.request().postDataJSON(),
    );
    expect(variantSpec).toEqual({
      ...spec,
      model: {
        ...spec.model,
        symbols: spec.model.symbols.map((symbol) =>
          symbol.name === "Cherry"
            ? { ...symbol, weight: study.trialCherryWeight }
            : symbol,
        ),
      },
      quotas: { mode: "explicit", counts: original.plan.quotas },
      fitBasis: {
        weights: spec.model.symbols.map(({ id, weight }) => ({ id, weight })),
        quotas: original.plan.quotas,
      },
    });
    const variant = studyPayload("Run", await variantResponse.json());
    expect(variant.plan.estimatedDraws).toBe(study.variantEstimate);
    expect(variant.retained.count).toBe(study.retained);
    await expect(picker.getByRole("option")).toHaveCount(2);
    await expect(picker).not.toHaveValue(sourceId);

    const compared = responseFor(page, "compare");
    await runView(page, "Compare").press("Enter");
    const baseline = page.getByRole("combobox", { name: "Baseline run" });
    await expect(baseline).toHaveValue(sourceId);
    await expect(
      baseline.getByRole("option", {
        name: /Edited.*Source run/,
        selected: true,
      }),
    ).toBeAttached();
    await baseline.scrollIntoViewIfNeeded();
    await expect(baseline).toBeInViewport({ ratio: 1 });
    const comparison = await compared;
    expect(comparison.status()).toBe(200);
    const comparisonInput: unknown = comparison.request().postDataJSON();
    expect(comparisonInput).toMatchObject({
      active: { apiVersion: 2, spec: variantSpec, swaps: [] },
      baseline: { apiVersion: 2, spec, swaps: [study.swap] },
    });
    const results = page.getByRole("group", { name: "Key results" });
    await expect(results).toContainText(
      `${study.sharedAfterSwap} of ${study.retained} active retained seeds`,
    );
    await expect(
      results.getByText(`${study.missing} seeds short`, { exact: true }),
    ).toHaveCount(2);
    await checkViewport(page);
  });

  await test.step("Verify the edited export without disturbing paused personal playback", async () => {
    await picker.selectOption(sourceId);
    await runView(page, "Checks").press("Enter");
    const download = page.waitForEvent("download");
    await button(page, "Export diagnostic JSON").press("Enter");
    const file: unknown = JSON.parse(
      await readFile(await (await download).path(), "utf8"),
    );
    const exported = studyPayload("Bundle", file);
    expect(exported).toMatchObject({
      bundleVersion: 2,
      kind: "diagnostic",
      spec,
      swaps: [study.swap],
      fingerprint: edit.fingerprint,
      shuffledSeeds: edit.shuffledSeeds,
    });

    await runView(page, "Playback").press("Enter");
    const draw = page.getByRole("textbox", { name: "Go to draw" });
    await draw.fill(String(study.pausedDraw));
    await draw.press("Enter");
    const slider = page.getByRole("slider", { name: "Candidate draw" });
    const resume = button(page, "Resume");
    const tour = button(page, "Guided tour");
    const openReplay = button(page, "Open replay");
    const entryUrl = page.url();

    async function expectRestored() {
      await expect(
        page.getByRole("heading", { name: study.title, exact: true }),
      ).toBeVisible();
      await expect(picker).toHaveValue(sourceId);
      await expect(picker.getByRole("option")).toHaveCount(2);
      await expect(picker.locator("option:checked")).toContainText("Edited");
      await expect(runView(page, "Playback")).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(page).toHaveURL(entryUrl);
      await expect(slider).toHaveValue(String(study.pausedDraw));
      await expect(resume).toBeVisible();
      await expect(page.getByText(/Pre-swap playback/)).toBeVisible();
    }

    await expect(slider).toHaveValue(String(study.pausedDraw));
    await expect(resume).toBeVisible();
    await tour.press("Enter");
    await page
      .getByRole("menuitem", { name: "Take the full tour" })
      .press("Enter");
    const card = page.locator(".tour-card");
    await expect(
      card.getByRole("heading", { name: "Design how a slot pays" }),
    ).toBeVisible();
    await button(card, "What are we making?").press("Enter");
    await expect(
      card.getByRole("heading", { name: "Make a pool of results" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tour).toBeFocused();
    await expectRestored();

    await runView(page, "Checks").press("Enter");
    await openReplay.press("Enter");
    const verified = responseFor(page, "replay");
    // A different game ID exercises the read-only path with the same verified evidence.
    await page.getByLabel("Emotiona JSON file").setInputFiles({
      name: "foreign-lines-study.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({ ...exported, gameId: randomUUID() }),
      ),
    });
    const response = await verified;
    expect(response.status()).toBe(200);
    const replay = studyPayload("ReplayResult", await response.json());
    expect(replay.fingerprint).toBe(edit.fingerprint);
    expect(replay.swaps).toEqual([study.swap]);
    const foreign = page.getByRole("dialog", { name: `${study.title} replay` });
    await expect(foreign).toContainText("Read-only replay");
    await foreign
      .getByRole("textbox", { name: "Inspect seed" })
      .fill(String(replacementSeed));
    await button(foreign, "Find seed").press("Enter");
    await expect(
      foreign.getByRole("table", { name: "Draw grid" }),
    ).toBeVisible();
    await expect(
      foreign.getByText(/Retained at sampling position/),
    ).toBeVisible();
    await button(foreign, "Return").press("Enter");
    await expect(openReplay).toBeFocused();
    await runView(page, "Playback").press("Enter");
    await expectRestored();

    await runView(page, "Buckets").press("Enter");
    await lookUpSeed(page, replacementSeed);
    await button(page, `Inspect seed ${replacementLabel}`).press("Enter");
    const inspection = page.getByRole("region", {
      name: `Seed ${replacementLabel} · ${study.swapPayout}`,
    });
    await expect(inspection).toContainText("Retained in the current pool");
    const undo = button(page, "Undo last swap");
    await expect(undo).toBeVisible();
    const undone = responseFor(page, "swaps");
    await undo.press("Enter");
    const undoResponse = await undone;
    expect(undoResponse.status()).toBe(200);
    expect(
      studyPayload("SwapResult", await undoResponse.json()).shuffledSeeds,
    ).toBe(original.shuffledSeeds);
    await expect(inspection).toContainText("already full");
    await expect(picker.getByRole("option", { name: /Edited/ })).toHaveCount(0);
    await checkViewport(page);
  });
});

test("labels exact and estimated Any Pays forecasts with their limits", async ({
  page,
}) => {
  await createSymbolGame(page, "Any Pays forecast study");
  await button(page, "Configure symbols").press("Enter");
  const dialog = editor(page);
  await expect(forecast(dialog)).toContainText(
    "Estimated · 100,000 whole grids",
  );
  const exact = responseFor(page, "forecast");
  await dialog
    .getByRole("combobox", { name: "Payout mode" })
    .selectOption("any-pays");
  const exactResponse = await exact;
  expect(exactResponse.status()).toBe(200);
  expect(exactResponse.request().postDataJSON() as unknown).toMatchObject({
    model: { ...anyPaysStudy.starter, rules: { mode: "any" } },
  });
  expect((await exactResponse.json()) as unknown).toMatchObject({
    method: "exact",
    sampleSize: null,
    everyGridPays: false,
  });
  await expect(forecast(dialog)).toContainText(
    "The table includes all possible payouts.",
  );
  await expect(forecast(dialog)).toContainText("Exact candidate RTP");

  await dialog.getByText(/^Grid geometry · 5×3/).press("Enter");
  const estimated = responseFor(page, "forecast");
  await resize(dialog, anyPaysStudy.larger);
  const estimateResponse = await estimated;
  expect(estimateResponse.status()).toBe(200);
  expect(estimateResponse.request().postDataJSON() as unknown).toMatchObject({
    model: { ...anyPaysStudy.larger, rules: { mode: "any" } },
  });
  expect((await estimateResponse.json()) as unknown).toMatchObject({
    method: "estimated",
    sampleSize: 100_000,
    everyGridPays: true,
  });
  await expect(forecast(dialog)).toContainText(
    "Estimated · 100,000 whole grids",
  );
  await expect(forecast(dialog)).toContainText("Rare payouts can be missed.");
  await expect(forecast(dialog)).toContainText("Exact candidate RTP");
  await expect(dialog.getByText(/Every grid pays\./)).toBeVisible();
  await button(dialog, "Review").press("Enter");
  await expect(button(dialog, "Apply")).toBeDisabled();
  await checkViewport(page);
});
