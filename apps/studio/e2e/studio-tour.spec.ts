import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

function readStorageEntries(page: Page) {
  return page.evaluate(() => {
    const dump = (storage: Storage) => {
      const entries: [string, string][] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key !== null) entries.push([key, storage.getItem(key) ?? ""]);
      }
      entries.sort(([a], [b]) => a.localeCompare(b));
      return entries;
    };
    return {
      local: dump(localStorage),
      session: dump(sessionStorage),
      href: window.location.href,
    };
  });
}

async function assertNoHorizontalOverflow(page: Page, width: number) {
  const scrollWidth = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  expect(scrollWidth).toBeLessThanOrEqual(width);
}

async function readGenerationHistoryIds(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const response = await fetch("/api/generation/history");
    if (!response.ok) {
      throw new Error(`Unexpected history status: ${response.status}`);
    }
    const payload = (await response.json()) as {
      runs?: Array<{ id?: string }>;
    };
    return (payload.runs ?? [])
      .map((run) => run.id)
      .filter((id): id is string => typeof id === "string");
  });
}

async function openTourFromHelp(
  page: Page,
  buttonName: string | RegExp,
  options?: { readonly expand?: string },
) {
  await page.getByRole("button", { name: "Help" }).click();
  const popover = page.getByRole("dialog", { name: "Guided tours" });
  await expect(popover).toBeVisible();
  if (options?.expand) {
    const toggle = popover.getByRole("button", { name: options.expand });
    if ((await toggle.getAttribute("aria-expanded")) !== "true") {
      await toggle.click();
    }
  }
  await popover.getByRole("button", { name: buttonName }).click();
}

test("walks the full Game tour across every sub-tab and runs standalone Paytable and Features tours", async ({
  page,
  isMobile,
}) => {
  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    await assertNoHorizontalOverflow(page, 320);

    await page
      .getByRole("button", { name: "Take the tour", exact: true })
      .click();
    const sandbox = page.locator('[data-tour-sandbox="true"]');
    const card = page.locator('[data-tour-card="active"]');
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Start tour" }).click();

    await expect(card).toContainText("Meet the live 5×3 Game overview");
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Inspect a symbol from the grid");

    await sandbox.locator('[data-tour="overview-grid"] button').first().click();

    const dockedCard = page.locator(
      '[data-tour-card="active"][data-tour-docked="true"]',
    );
    await expect(dockedCard).toBeVisible();
    await expect(dockedCard).toContainText("Shuffle the preview draw");
    await assertNoHorizontalOverflow(page, 320);

    await dockedCard.getByRole("button", { name: "Back" }).click();
    await expect(dockedCard).toContainText("Inspect a symbol from the grid");
    await expect(dockedCard).toContainText("Completed ✓");

    await dockedCard.getByRole("button", { name: "Next" }).click();
    await expect(dockedCard).toContainText("Shuffle the preview draw");

    await dockedCard.getByRole("button", { name: "Skip step" }).click();
    await expect(dockedCard).toContainText("Open Symbols");

    await dockedCard.getByRole("button", { name: "End tour" }).click();
    await expect(sandbox).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Take the tour", exact: true }),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, 320);

    await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
    await assertNoHorizontalOverflow(page, 320);

    // Standalone Paytable on phone (including interacting inside PhonePanelsSheet)
    await openTourFromHelp(page, "Paytable");

    await expect(card).toContainText("Explore the paytable matrix");
    await assertNoHorizontalOverflow(page, 320);
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Select an award cell");
    await sandbox.locator('[data-tour="paytable-cell"]').first().click();

    await expect(dockedCard).toBeVisible();
    await expect(dockedCard).toContainText("Edit or lock an award");
    await assertNoHorizontalOverflow(page, 320);
    const sheetInspector = page.locator('[data-tour="paytable-inspector"]');
    await sheetInspector
      .getByRole("button", { name: "Enter exact award" })
      .click();
    await sheetInspector.getByRole("button", { name: "Apply & lock" }).click();
    await expect(dockedCard).toContainText("Completed ✓");
    await dockedCard.getByRole("button", { name: "Done" }).click();
    await expect(sandbox).toHaveCount(0);

    // Standalone Features on phone
    await openTourFromHelp(page, "Features");

    await expect(card).toContainText("Map the Free Spins flow");
    await assertNoHorizontalOverflow(page, 320);
    await card.getByRole("button", { name: "Next" }).click();
    await sandbox.locator('[data-tour="features-test-tab"]').click();
    await expect(card).toContainText("Step through a Free Spins round");
    await sandbox.locator('[data-tour="features-test-step"]').click();
    await expect(card).toContainText("Completed ✓");
    await card.getByRole("button", { name: "Done" }).click();

    await expect(sandbox).toHaveCount(0);
    await assertNoHorizontalOverflow(page, 320);
    return;
  }

  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto("/");

  const takeTour = page.getByRole("button", {
    name: "Take the tour",
    exact: true,
  });
  await expect(takeTour).toBeVisible();
  await assertNoHorizontalOverflow(page, 1280);

  const beforeWelcome = await readStorageEntries(page);
  await takeTour.click();

  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');

  // Intro card
  await expect(card).toBeVisible();
  await expect(card).toContainText("Welcome to the Studio guided tour");
  await card.getByRole("button", { name: "Start tour" }).click();

  // 1. Overview
  await expect(card).toContainText("Meet the live 5×3 Game overview");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a symbol from the grid");
  await expect(
    card.getByRole("button", { name: "Go to control" }),
  ).toBeVisible();
  await sandbox.locator('[data-tour="overview-grid"] button').first().click();

  await expect(card).toContainText("Shuffle the preview draw");
  await card.getByRole("button", { name: "Back" }).click();
  await expect(card).toContainText("Inspect a symbol from the grid");
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Shuffle the preview draw");
  await sandbox.locator('[data-tour="overview-shuffle"]').click();

  // Bridge -> Symbols
  await expect(card).toContainText("Open Symbols");
  await sandbox.locator('[data-tour="game-tab-symbols"]').click();

  // 2. Symbols
  await expect(card).toContainText("Review the symbol library");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a featured symbol");
  await sandbox.locator('[data-tour="symbol-row-star"]').click();

  await expect(card).toContainText("Nudge Weight or Clustering");
  const weightSlider = sandbox.locator('[data-tour="symbol-weight-slider"]');
  await expect(weightSlider).toBeVisible();
  const currentWeight = Number(await weightSlider.inputValue());
  await weightSlider.fill(String(currentWeight + 1));

  // Bridge -> Reels
  await expect(card).toContainText("Open Reels");
  await sandbox.locator('[data-tour="game-tab-reels"]').click();

  // 3. Reels
  await expect(card).toContainText("Read cyclic reel strips and seams");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Scrub or step a reel strip");
  await sandbox
    .locator(
      '[data-tour="reels-scrubber"] button[aria-label="Next center stop"]',
    )
    .click();

  await expect(card).toContainText("Inspect a stop or reel header");
  await sandbox.locator('[data-tour="reels-stop"]').first().click();

  // Bridge -> Paytable
  await expect(card).toContainText("Open Paytable");
  await sandbox.locator('[data-tour="game-tab-paytable"]').click();

  // 4. Paytable
  await expect(card).toContainText("Explore the paytable matrix");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Select an award cell");
  await sandbox.locator('[data-tour="paytable-cell"]').first().click();

  await expect(card).toContainText("Edit or lock an award");
  const payInspector = sandbox.locator('[data-tour="paytable-inspector"]');
  await payInspector.getByRole("button", { name: "Enter exact award" }).click();
  await payInspector.getByRole("button", { name: "Apply & lock" }).click();

  // Bridge -> Paylines
  await expect(card).toContainText("Open Paylines");
  await sandbox.locator('[data-tour="game-tab-paylines"]').click();

  // 5. Paylines
  await expect(card).toContainText("Visualize payline paths and coverage");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Toggle the All overlay or a payline");
  await sandbox.locator('[data-tour="paylines-overlay-toggle"]').click();

  // Bridge -> Win Rules
  await expect(card).toContainText("Open Win Rules");
  await sandbox.locator('[data-tour="game-tab-win-rules"]').click();

  // 6. Win Rules
  await expect(card).toContainText("Test rules on a manual scenario grid");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Click a rule card or paint a cell");
  await sandbox.locator('[data-tour="win-rules-cards"] button').first().click();

  // Bridge -> Features
  await expect(card).toContainText("Open Features");
  await sandbox.locator('[data-tour="game-tab-features"]').click();

  // 7. Features
  await expect(card).toContainText("Map the Free Spins flow");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open the Feature Test view");
  await sandbox.locator('[data-tour="features-test-tab"]').click();

  await expect(card).toContainText("Step through a Free Spins round");
  await sandbox.locator('[data-tour="features-test-step"]').click();
  await expect(card).toContainText("Move to Targets");
  await card.getByRole("button", { name: "End tour" }).click();

  await expect(sandbox).toHaveCount(0);
  await expect(takeTour).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeWelcome);

  // Open an edited draft at 1100px condensed width and launch standalone Paytable & Features tours
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Continue to Targets" }).click();
  await assertNoHorizontalOverflow(page, 1100);

  const beforeDraft = await readStorageEntries(page);

  // Standalone Paytable launch
  await openTourFromHelp(page, "Paytable", { expand: "Game subsections" });

  await expect(card).toContainText("Explore the paytable matrix");
  await card.getByRole("button", { name: "Next" }).click();
  await sandbox.locator('[data-tour="paytable-cell"]').first().click();
  await expect(card).toContainText("Edit or lock an award");
  await payInspector.getByRole("button", { name: "Enter exact award" }).click();
  await payInspector.getByRole("button", { name: "Apply & lock" }).click();
  await expect(card).toContainText("Completed ✓");
  await expect(
    card.getByRole("button", { name: "Continue to Game › Paylines" }),
  ).toBeVisible();
  await card.getByRole("button", { name: "Done" }).click();

  await expect(sandbox).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Targets", level: 1 }),
  ).toBeVisible();

  // Standalone Features launch
  await openTourFromHelp(page, "Features", { expand: "Game subsections" });

  await expect(card).toContainText("Map the Free Spins flow");
  await card.getByRole("button", { name: "Next" }).click();
  await sandbox.locator('[data-tour="features-test-tab"]').click();
  await expect(card).toContainText("Step through a Free Spins round");
  await sandbox.locator('[data-tour="features-test-step"]').click();
  await expect(card).toContainText("Completed ✓");
  await expect(
    card.getByRole("button", { name: "Continue to Targets" }),
  ).toBeVisible();
  await card.getByRole("button", { name: "Done" }).click();

  await expect(sandbox).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Targets", level: 1 }),
  ).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeDraft);
});

test("runs Targets, Optimize, and Generate tours against the live API without leaking into history", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(120_000);
  const width = isMobile ? 320 : 1280;
  await page.setViewportSize({ width, height: isMobile ? 640 : 840 });
  await page.goto("/");

  // Open a real draft so we can launch stage tours from ? Help and verify zero workspace/storage leak.
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  const beforeDraft = await readStorageEntries(page);
  const beforeHistory = await readGenerationHistoryIds(page);

  const card = page.locator('[data-tour-card="active"]');
  const sandbox = page.locator('[data-tour-sandbox="true"]');

  // 1. Targets tour
  await openTourFromHelp(page, /^Targets/u);
  await expect(card).toContainText("Plan your payout mix and RTP");
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Select a winning payout range");
  await sandbox.locator('[data-tour="targets-row-1"]').click();

  await expect(card).toContainText("Adjust share or lock a range");
  const lockButton = page.locator('[data-tour="targets-lock-button"]');
  await expect(lockButton).toBeVisible();
  await lockButton.click();

  await expect(card).toContainText("Switch to Feature contributions");
  await sandbox.locator('[data-tour="targets-feature-tab"]').click();

  await expect(card).toContainText(
    "Feature split, feasibility, and max return",
  );
  await card.getByRole("button", { name: "Continue to Optimize" }).click();

  // 2. Optimize tour (ephemeral lines-optimizer-v1 job)
  await expect(card).toContainText("Optional parameter fitting");
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Choose a ranking priority");
  await card.getByRole("button", { name: "Skip step" }).click();

  await expect(card).toContainText("Run an ephemeral comparison");
  const runButton = isMobile
    ? page.getByRole("button", { name: "Compare fits" })
    : page.locator('[data-tour="optimize-run"]').first();
  await expect(runButton).toBeVisible();
  await runButton.click();

  await expect(card).toContainText("Inspect a ranked candidate", {
    timeout: 45_000,
  });
  await sandbox
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first()
    .click();

  await expect(card).toContainText("Apply the candidate to the draft");
  const applyButton = page.locator('[data-tour="optimize-apply"]');
  await expect(applyButton).toBeEnabled({ timeout: 15_000 });
  await applyButton.click();

  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Continue to Generate" }).click();

  // 3. Generate tour (canonical reset + ephemeral 512/512 Preview job)
  await expect(card).toContainText("Frozen snapshots and Preview budgets");
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Start a deterministic Preview search");
  await sandbox.locator('[data-tour="generate-start"]').click();

  await expect(card).toContainText("Inspect a filled payout vessel", {
    timeout: 45_000,
  });
  await sandbox
    .locator('[data-tour="generate-vessels"] button')
    .first()
    .click();

  await expect(card).toContainText("Select the completed run");
  await sandbox
    .locator('[data-tour="generate-saved-results"] ul.generation-saved button')
    .first()
    .click();

  await expect(card).toContainText("Open Pattern Weights", { timeout: 15_000 });
  await sandbox.locator('[data-tour="generate-weights-toggle"]').click();

  await expect(card).toContainText(
    "Refine variety without altering payout math",
  );
  await card.getByRole("button", { name: "Done" }).click();

  // Verify complete isolation: sandbox gone, prior draft intact, storage/URL identical, history untouched
  await expect(sandbox).toHaveCount(0);
  expect(await readStorageEntries(page)).toEqual(beforeDraft);
  expect(await readGenerationHistoryIds(page)).toEqual(beforeHistory);
});
