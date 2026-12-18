import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

test.use({
  storageState: { cookies: [], origins: [] },
});

async function signInTourMember(page: Page, isMobile: boolean) {
  await page.goto("/");
  await page
    .getByLabel("Username")
    .fill(isMobile ? "tour-phone" : "tour-desktop");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /Quick Tour\s+Guided · ~50s/u }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Full Tour\s+Interactive · ~10m/u }),
  ).toBeVisible();
}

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
  const popoverStyle = await popover.evaluate((element) => {
    const computed = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      backgroundColor: computed.backgroundColor,
      height: rect.height,
      viewportHeight: window.innerHeight,
    };
  });
  expect(popoverStyle.backgroundColor).toBe("rgb(19, 25, 35)");
  expect(popoverStyle.height).toBeLessThanOrEqual(462);
  expect(popoverStyle.height).toBeLessThan(popoverStyle.viewportHeight);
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
    await signInTourMember(page, isMobile);
    await assertNoHorizontalOverflow(page, 320);

    await page
      .getByRole("button", { name: /Full Tour\s+Interactive · ~10m/u })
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
    await expect(dockedCard).toContainText("Inspect a symbol from the grid");
    await expect(dockedCard).toContainText("Completed ✓");
    await assertNoHorizontalOverflow(page, 320);

    // Clicking Next from the docked sheet automatically closes the sheet so Shuffle grid is clickable.
    await dockedCard.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Shuffle the preview draw");
    await sandbox.locator('[data-tour="overview-shuffle"]').click();
    await expect(card).toContainText("Completed ✓");

    await card.getByRole("button", { name: "Back" }).click();
    await expect(card).toContainText("Inspect a symbol from the grid");
    await expect(card).toContainText("Completed ✓");

    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Shuffle the preview draw");

    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Open Symbols");

    await card.getByRole("button", { name: "End tour" }).click();
    await expect(sandbox).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Full Tour\s+Interactive · ~10m/u }),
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
    await expect(dockedCard).toContainText("Your turn");
    await expect(
      dockedCard.getByRole("button", { name: "Skip step" }),
    ).toHaveClass(/tour-v1-btn-quiet/);
    await assertNoHorizontalOverflow(page, 320);
    const sheetInspector = page.locator('[data-tour="paytable-inspector"]');
    await expect(sheetInspector).toHaveAttribute(
      "data-tour-target-active",
      "action",
    );
    await sheetInspector
      .getByRole("button", { name: "Enter exact award" })
      .click();
    await sheetInspector.getByRole("button", { name: "Apply & lock" }).click();
    await expect(dockedCard).toContainText("Completed ✓");
    await expect(sheetInspector).not.toHaveAttribute(
      "data-tour-target-active",
      "action",
    );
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
  await signInTourMember(page, isMobile);

  const takeTour = page.getByRole("button", {
    name: /Full Tour\s+Interactive · ~10m/u,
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
  await expect(
    page.locator(".react-joyride__spotlight path.tour-v1-spotlight-explain"),
  ).toHaveCount(1);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a symbol from the grid");
  await expect(card).toContainText("Your turn");
  await expect(card.getByRole("button", { name: "Skip step" })).toHaveClass(
    /tour-v1-btn-quiet/,
  );
  await expect(card.locator(".tour-v1-btn-primary")).toHaveCount(0);
  const actionRing = page.locator(
    ".react-joyride__spotlight path.tour-v1-spotlight-action",
  );
  await expect(actionRing).toHaveCount(1);
  await expect(actionRing).toHaveAttribute("stroke", "#ffc384");
  await expect(
    card.getByRole("button", { name: "Go to control" }),
  ).toBeVisible();
  await sandbox.locator('[data-tour="overview-grid"] button').first().click();

  await expect(card).toContainText("Inspect a symbol from the grid");
  await expect(card).toContainText("Completed ✓");
  await expect(
    page.locator(".react-joyride__spotlight path.tour-v1-spotlight-completed"),
  ).toHaveCount(1);
  // User can keep clicking another tile before clicking Next.
  await sandbox.locator('[data-tour="overview-grid"] button').nth(3).click();
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Shuffle the preview draw");
  await card.getByRole("button", { name: "Back" }).click();
  await expect(card).toContainText("Inspect a symbol from the grid");
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Shuffle the preview draw");
  await sandbox.locator('[data-tour="overview-shuffle"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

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
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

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
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a stop or reel header");
  await sandbox.locator('[data-tour="reels-stop"]').first().click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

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
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Paylines
  await expect(card).toContainText("Open Paylines");
  await sandbox.locator('[data-tour="game-tab-paylines"]').click();

  // 5. Paylines
  await expect(card).toContainText("Visualize payline paths and coverage");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Toggle the All overlay or a payline");
  await sandbox
    .locator('[data-tour="paylines-editor"]')
    .getByRole("button", { name: "Coverage" })
    .click();
  await expect(card).toContainText("Completed ✓");
  await sandbox.locator('[data-tour="paylines-overlay-toggle"]').click();
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Win Rules
  await expect(card).toContainText("Open Win Rules");
  await sandbox.locator('[data-tour="game-tab-win-rules"]').click();

  // 6. Win Rules
  await expect(card).toContainText("Test rules on a manual scenario grid");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Click a rule card or paint a cell");
  await sandbox
    .locator('[data-tour="win-rules-workspace"]')
    .getByRole("button", { name: "Paint Cherry" })
    .click();
  await sandbox.locator('[data-tour="win-rules-grid"] button').first().click();
  await expect(card).toContainText("Completed ✓");
  await sandbox.locator('[data-tour="win-rules-cards"] button').first().click();
  await card.getByRole("button", { name: "Next" }).click();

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
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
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
  await signInTourMember(page, isMobile);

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
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Switch to Feature contributions");
  await sandbox.locator('[data-tour="targets-feature-tab"]').click();

  await expect(card).toContainText(
    "Feature split, feasibility, and max return",
  );
  await card.getByRole("button", { name: "Continue to Optimize" }).click();

  // 2. Optimize tour (ephemeral lines-optimizer-v2 GA + Holdout Verification)
  await expect(card).toContainText(
    "Co-evolve real-game math with Holdout Verification",
  );
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Choose an evolution priority");
  await page
    .locator('[data-tour="optimize-priority"]')
    .getByRole("button", { name: "Prioritize fewer edits" })
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Run an ephemeral evolution");
  const runButton = sandbox.locator('[data-tour="optimize-run"]');
  await expect(runButton).toBeVisible();
  await runButton.click();

  await expect(card).toContainText("Watch and scrub the evolution playback", {
    timeout: 60_000,
  });
  await expect(
    sandbox.locator('[data-tour="optimize-card"] .opt-vcr'),
  ).toBeVisible();
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a holdout-verified champion");
  await sandbox
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Apply the verified champion");
  const applyButton = page.locator('[data-tour="optimize-apply"]');
  await expect(applyButton).toBeEnabled({ timeout: 15_000 });
  await applyButton.click();

  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Continue to Generate" }).click();

  // 3. Generate tour (canonical reset + ephemeral 10,000-seed Standard job + live simulation)
  await expect(card).toContainText("Frozen snapshots and Standard budgets");
  await expect(
    page.locator('[data-tour="generate-budget"] button[aria-pressed="true"]'),
  ).toHaveAccessibleName("Standard");
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Start a deterministic Standard search");
  await page.locator('[data-tour="generate-start"]').click();

  await expect(card).toContainText(
    "Watch and replay the discovery simulation",
    {
      timeout: 45_000,
    },
  );
  await expect(
    sandbox.locator('[data-tour="generate-discovery"] .generation-vcr'),
  ).toBeVisible();
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a filled payout vessel");
  await sandbox
    .locator('[data-tour="generate-vessels"] button')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Select the completed run");
  await page
    .locator('[data-tour="generate-saved-results"] ul.generation-saved button')
    .first()
    .click();

  await expect(card).toContainText("Open Pattern Weights", { timeout: 15_000 });
  await page.locator('[data-tour="generate-weights-toggle"]').click();

  await expect(card).toContainText(
    "Refine variety without altering payout math",
  );
  await card.getByRole("button", { name: "Done" }).click();

  // Verify complete isolation: sandbox gone, prior draft intact, storage/URL identical, history untouched
  await expect(sandbox).toHaveCount(0);
  expect(await readStorageEntries(page)).toEqual(beforeDraft);
  expect(await readGenerationHistoryIds(page)).toEqual(beforeHistory);
});

test("walks the complete Full Tour from Welcome across all 6 stages through the wrap-up card", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(180_000);
  const width = isMobile ? 320 : 1280;
  await page.setViewportSize({ width, height: isMobile ? 640 : 840 });
  await signInTourMember(page, isMobile);
  await assertNoHorizontalOverflow(page, width);

  const beforeWelcome = await readStorageEntries(page);
  const beforeHistory = await readGenerationHistoryIds(page);

  const takeTour = page.getByRole("button", {
    name: /Full Tour\s+Interactive · ~10m/u,
  });
  await takeTour.click();

  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');

  // Welcome intro
  await expect(card).toContainText("Welcome to the Studio guided tour");
  await card.getByRole("button", { name: "Start tour" }).click();

  // Stage 1: Game (all 7 subsections)
  await expect(card).toContainText("Meet the live 5×3 Game overview");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Inspect a symbol from the grid");
  await sandbox.locator('[data-tour="overview-grid"] button').first().click();
  await expect(card).toContainText("Completed ✓");
  if (isMobile) {
    // Docked card inside PhonePanelsSheet on 320px phone
    await expect(
      page.locator('[data-tour-card="active"][data-tour-docked="true"]'),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, width);
  }
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Shuffle the preview draw");
  await sandbox.locator('[data-tour="overview-shuffle"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Symbols");
  await sandbox.locator('[data-tour="game-tab-symbols"]').click();

  await expect(card).toContainText("Review the symbol library");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Inspect a featured symbol");
  await sandbox.locator('[data-tour="symbol-row-star"]').click();
  await expect(card).toContainText("Nudge Weight or Clustering");
  await page
    .locator('[data-tour="symbol-inspector-sliders"] button')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Reels");
  await sandbox.locator('[data-tour="game-tab-reels"]').click();

  await expect(card).toContainText("Read cyclic reel strips and seams");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Scrub or step a reel strip");
  await sandbox
    .locator(
      '[data-tour="reels-scrubber"] button[aria-label="Next center stop"]',
    )
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Inspect a stop or reel header");
  await sandbox.locator('[data-tour="reels-stop"]').first().click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Paytable");
  await sandbox.locator('[data-tour="game-tab-paytable"]').click();

  await expect(card).toContainText("Explore the paytable matrix");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Select an award cell");
  await sandbox.locator('[data-tour="paytable-cell"]').first().click();
  await expect(card).toContainText("Edit or lock an award");
  const fullPayInspector = page.locator('[data-tour="paytable-inspector"]');
  await fullPayInspector
    .getByRole("button", { name: "Enter exact award" })
    .click();
  await fullPayInspector.getByRole("button", { name: "Apply & lock" }).click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Paylines");
  await sandbox.locator('[data-tour="game-tab-paylines"]').click();

  await expect(card).toContainText("Visualize payline paths and coverage");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Toggle the All overlay or a payline");
  await sandbox.locator('[data-tour="paylines-overlay-toggle"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Win Rules");
  await sandbox.locator('[data-tour="game-tab-win-rules"]').click();

  await expect(card).toContainText("Test rules on a manual scenario grid");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Click a rule card or paint a cell");
  await sandbox.locator('[data-tour="win-rules-cards"] button').first().click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Features");
  await sandbox.locator('[data-tour="game-tab-features"]').click();

  await expect(card).toContainText("Map the Free Spins flow");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Open the Feature Test view");
  await sandbox.locator('[data-tour="features-test-tab"]').click();
  await expect(card).toContainText("Step through a Free Spins round");
  await sandbox.locator('[data-tour="features-test-step"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Stage bridge: Game -> Targets (pinned bottom toolbar on 320px phone)
  await expect(card).toContainText("Move to Targets");
  await assertNoHorizontalOverflow(page, width);
  await sandbox.locator('[data-tour="stage-targets"]').click();

  // Stage 2: Targets
  await expect(card).toContainText("Plan your payout mix and RTP");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Select a winning payout range");
  await sandbox.locator('[data-tour="targets-row-1"]').click();
  await expect(card).toContainText("Adjust share or lock a range");
  await page.locator('[data-tour="targets-lock-button"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Switch to Feature contributions");
  await sandbox.locator('[data-tour="targets-feature-tab"]').click();
  await expect(card).toContainText(
    "Feature split, feasibility, and max return",
  );
  await card.getByRole("button", { name: "Next" }).click();

  // Stage bridge: Targets -> Optimize
  await expect(card).toContainText("Move to Optimize");
  await sandbox.locator('[data-tour="stage-optimize"]').click();

  // Stage 3: Optimize (ephemeral Rust GA + Holdout Verification)
  await expect(card).toContainText(
    "Co-evolve real-game math with Holdout Verification",
  );
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Choose an evolution priority");
  await page
    .locator('[data-tour="optimize-priority"]')
    .getByRole("button", { name: "Prioritize fewer edits" })
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Run an ephemeral evolution");
  await sandbox.locator('[data-tour="optimize-run"]').click();
  await expect(card).toContainText("Watch and scrub the evolution playback", {
    timeout: 60_000,
  });
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Inspect a holdout-verified champion");
  await sandbox
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Apply the verified champion");
  const fullApply = page.locator('[data-tour="optimize-apply"]');
  await expect(fullApply).toBeEnabled({ timeout: 15_000 });
  await fullApply.click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Stage bridge: Optimize -> Generate
  await expect(card).toContainText("Move to Generate");
  await sandbox.locator('[data-tour="stage-generate"]').click();

  // Stage 4: Generate
  await expect(card).toContainText("Frozen snapshots and Standard budgets");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Start a deterministic Standard search");
  await page.locator('[data-tour="generate-start"]').click();
  await expect(card).toContainText(
    "Watch and replay the discovery simulation",
    {
      timeout: 45_000,
    },
  );
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Inspect a filled payout vessel");
  await sandbox
    .locator('[data-tour="generate-vessels"] button')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Select the completed run");
  await page
    .locator('[data-tour="generate-saved-results"] ul.generation-saved button')
    .first()
    .click();
  await expect(card).toContainText("Open Pattern Weights", { timeout: 15_000 });
  await page.locator('[data-tour="generate-weights-toggle"]').click();
  await expect(card).toContainText(
    "Refine variety without altering payout math",
  );
  await card.getByRole("button", { name: "Next" }).click();

  // Stage bridge: Generate -> Analyze
  await expect(card).toContainText("Move to Analyze");
  await sandbox.locator('[data-tour="stage-analyze"]').click();

  // Stage 5: Analyze — first verify stepping Back across stage boundary without auto-bouncing!
  await expect(card).toContainText(
    "Inspect Overview KPIs and the Range Inspector",
    { timeout: 30_000 },
  );
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Back" }).click();
  await expect(card).toContainText("Move to Analyze");
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText(
    "Inspect Overview KPIs and the Range Inspector",
    { timeout: 30_000 },
  );

  // Analyze › Results
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Open Distribution");
  await sandbox.locator('[data-tour="analyze-nav-distribution"]').click();

  await expect(card).toContainText("Switch between Chance, RTP, and Variance");
  await sandbox
    .locator('[data-tour="analyze-metric-switch"] button[aria-pressed="false"]')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Sessions");
  await sandbox.locator('[data-tour="analyze-nav-sessions"]').click();

  await expect(card).toContainText("Scrub through a simulated session", {
    timeout: 20_000,
  });
  const sessionSlider = sandbox.locator(
    '[data-tour="analyze-sessions-controls"] input[type="range"]',
  );
  await sessionSlider.fill("10");
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Analyze › Breakdowns
  await expect(card).toContainText("Open Breakdowns");
  await sandbox.locator('[data-tour="analyze-nav-symbols-lines"]').click();

  await expect(card).toContainText("Explore Symbols & Lines attribution", {
    timeout: 20_000,
  });
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Features breakdown");
  await sandbox.locator('[data-tour="analyze-nav-features"]').click();

  await expect(card).toContainText("Inspect Features and Pool Diversity", {
    timeout: 20_000,
  });
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Analyze › Experiments
  await expect(card).toContainText("Open Experiments");
  await sandbox.locator('[data-tour="analyze-nav-convergence"]').click();

  await expect(card).toContainText(
    "Track RTP convergence and confidence intervals",
    { timeout: 20_000 },
  );
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Open Parameter Sweep");
  await sandbox.locator('[data-tour="analyze-nav-parameter-sweep"]').click();

  await expect(card).toContainText("Test unlocked awards with Parameter Sweep");
  await card.getByRole("button", { name: "Next" }).click();

  // Stage bridge: Analyze -> Export
  await expect(card).toContainText("Move to Export");
  await sandbox.locator('[data-tour="stage-export"]').click();

  // Stage 6: Export › Readiness
  await expect(card).toContainText("Review Export readiness and settings", {
    timeout: 30_000,
  });
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  await expect(card).toContainText("Expand a verification check");
  await sandbox.locator('[data-tour="export-checks"] summary').first().click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Export › Package
  await expect(card).toContainText("Open Package");
  await sandbox.locator('[data-tour="export-tab-package"]').click();

  await expect(card).toContainText("Inspect a package file preview");
  await sandbox
    .locator('[data-tour="export-package-files"] button[aria-pressed="false"]')
    .first()
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Bridge -> Export › Round replay
  await expect(card).toContainText("Open Round replay");
  await sandbox.locator('[data-tour="export-tab-replay"]').click();

  await expect(card).toContainText("Step through a recorded Free Spins round", {
    timeout: 20_000,
  });
  await sandbox.locator('[data-tour="export-replay-next"]').click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Full tour wrap-up card offers destination choices
  await expect(card).toContainText("You’ve completed the Studio guided tour");
  await expect(
    card.getByRole("button", { name: "Explore demo sandbox" }),
  ).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Back to welcome" }),
  ).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Return to my game" }),
  ).toHaveCount(0);
  await expect(card.getByRole("button", { name: /^Continue to/u })).toHaveCount(
    0,
  );
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Explore demo sandbox" }).click();

  // Choosing "Explore demo sandbox" dismisses the tour card while keeping the sandbox open.
  await expect(card).toHaveCount(0);
  await expect(sandbox).toHaveCount(1);
  await sandbox.getByRole("button", { name: "Exit sandbox" }).click();

  // Clean exit back to Welcome with zero leaks
  await expect(sandbox).toHaveCount(0);
  await expect(takeTour).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeWelcome);
  expect(await readGenerationHistoryIds(page)).toEqual(beforeHistory);
});

test("runs standalone Analyze › Breakdowns and Export › Round replay with cached run reuse, 404 expiry fallback, and off-track recovery", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(150_000);
  const width = isMobile ? 320 : 1280;
  await page.setViewportSize({ width, height: isMobile ? 640 : 840 });
  await signInTourMember(page, isMobile);

  // Open a real draft and navigate to Targets with an unsaved edit to prove full restoration.
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Continue to Targets" }).click();
  await expect(
    page.getByRole("heading", { name: "Targets", level: 1 }),
  ).toBeVisible();
  await page.locator('[data-tour="targets-row-1"]').click();
  await page.locator('[data-tour="targets-lock-button"]').click();
  if (isMobile) {
    const closePanels = page.getByRole("button", { name: "Close panels" });
    if (await closePanels.isVisible()) await closePanels.click();
  }
  await assertNoHorizontalOverflow(page, width);

  const beforeDraft = await readStorageEntries(page);
  const beforeHistory = await readGenerationHistoryIds(page);

  const submittedJobIds: string[] = [];
  page.on("response", (response) => {
    if (
      response.request().method() === "POST" &&
      response.url().endsWith("/api/generation/jobs") &&
      response.ok()
    ) {
      const payload = response.request().postDataJSON() as {
        id?: string;
        ephemeral?: boolean;
      } | null;
      if (payload?.id && payload.ephemeral === true) {
        submittedJobIds.push(payload.id);
      }
    }
  });

  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');

  // 1. Standalone Analyze › Breakdowns bootstraps one cached ephemeral run and supports off-track recovery.
  await openTourFromHelp(page, "Breakdowns", { expand: "Analyze subsections" });
  await expect(card).toContainText("Explore Symbols & Lines attribution", {
    timeout: 45_000,
  });
  await assertNoHorizontalOverflow(page, width);
  expect(submittedJobIds).toHaveLength(1);
  const firstRunId = submittedJobIds[0]!;

  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("Open Features breakdown");

  // Navigate off-track via keyboard inside Analyze and recover via "Return to step".
  const overviewNav = sandbox.locator('[data-tour="analyze-nav-overview"]');
  await overviewNav.focus();
  await page.keyboard.press("Enter");
  await expect(card).toContainText("You navigated away from this step.");
  await card.getByRole("button", { name: "Return to step" }).click();
  await expect(card).toContainText("Open Features breakdown");
  await expect(card).not.toContainText("You navigated away from this step.");

  await sandbox.locator('[data-tour="analyze-nav-features"]').click();
  await expect(card).toContainText("Inspect Features and Pool Diversity", {
    timeout: 20_000,
  });
  await card.getByRole("button", { name: "Done" }).click();
  await expect(sandbox).toHaveCount(0);

  // 2. Standalone Export › Round replay reuses the cached ephemeral run without resubmitting.
  await openTourFromHelp(page, "Round replay", {
    expand: "Export subsections",
  });
  await expect(card).toContainText("Step through a recorded Free Spins round", {
    timeout: 30_000,
  });
  await assertNoHorizontalOverflow(page, width);
  expect(submittedJobIds).toHaveLength(1);

  await sandbox.locator('[data-tour="export-replay-next"]').click();
  await expect(card).toContainText("Completed ✓");
  await expect(card.getByRole("button", { name: "Done" })).toBeVisible();
  await expect(card.getByRole("button", { name: /^Continue to/u })).toHaveCount(
    0,
  );
  await card.getByRole("button", { name: "Done" }).click();
  await expect(sandbox).toHaveCount(0);

  // 3. Simulate 10-minute ephemeral TTL expiry (404 for cached run ID) and verify automatic re-run recovery.
  let expiredIntercepts = 0;
  const expiryPattern = `**/api/generation/jobs/${firstRunId}**`;
  await page.route(expiryPattern, async (route) => {
    expiredIntercepts += 1;
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "not_found", message: "Generation job expired." },
      }),
    });
  });

  await openTourFromHelp(page, "Round replay", {
    expand: "Export subsections",
  });
  await expect(card).toContainText("Step through a recorded Free Spins round", {
    timeout: 45_000,
  });
  await page.unroute(expiryPattern);

  expect(expiredIntercepts).toBeGreaterThan(0);
  expect(submittedJobIds).toHaveLength(2);
  expect(submittedJobIds[1]).not.toBe(firstRunId);

  await card.getByRole("button", { name: "Skip step" }).click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Done" }).click();

  // 4. Verify complete isolation: edited personal draft restored, storage/URL identical, history untouched.
  await expect(sandbox).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Targets", level: 1 }),
  ).toBeVisible();
  expect(await readStorageEntries(page)).toEqual(beforeDraft);
  expect(await readGenerationHistoryIds(page)).toEqual(beforeHistory);
  await assertNoHorizontalOverflow(page, width);
});

test("walks the Guided Quick Tour (~50s) from Welcome through live Optimize, Generate, and Export replay to Full Tour handoff", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(120_000);
  const width = isMobile ? 320 : 1280;
  await page.setViewportSize({ width, height: isMobile ? 640 : 840 });
  await signInTourMember(page, isMobile);
  await assertNoHorizontalOverflow(page, width);

  const beforeWelcome = await readStorageEntries(page);
  const beforeHistory = await readGenerationHistoryIds(page);

  await page
    .getByRole("button", { name: /Quick Tour\s+Guided · ~50s/u })
    .click();

  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');

  // Step 1: Game Overview
  await expect(card).toContainText("Quick tour · Step 1 of 10 · ~50s left");
  await expect(card).toContainText("Author real slot math visually");
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  // Step 2: Targets
  await expect(card).toContainText("Quick tour · Step 2 of 10 · ~44s left");
  await expect(card).toContainText("Balance exact payout targets");
  await card.getByRole("button", { name: "Next" }).click();

  // Step 3: Optimize - interactive Run evolution click
  await expect(card).toContainText("Quick tour · Step 3 of 10 · ~38s left");
  await expect(card).toContainText("Start a live genetic evolution");
  await expect(card).toContainText("Your turn");
  await sandbox.locator('[data-tour="optimize-run"]').click();

  // Step 4: Optimize - live Evolution Cockpit playback
  await expect(card).toContainText("Quick tour · Step 4 of 10 · ~32s left", {
    timeout: 60_000,
  });
  await expect(card).toContainText("Watch populations evolve and verify live");
  await expect(
    sandbox.locator('[data-tour="optimize-card"] .opt-vcr'),
  ).toBeVisible();
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  // Step 5: Generate - interactive Start search click
  await expect(card).toContainText("Quick tour · Step 5 of 10 · ~25s left");
  await expect(card).toContainText("Start a live Rust seed search");
  await expect(card).toContainText("Your turn");
  await page.locator('[data-tour="generate-start"]').click();

  // Step 6: Generate - live vessel simulation
  await expect(card).toContainText("Quick tour · Step 6 of 10 · ~19s left", {
    timeout: 45_000,
  });
  await expect(card).toContainText("Watch payout vessels saturate live");
  await assertNoHorizontalOverflow(page, width);
  await card.getByRole("button", { name: "Next" }).click();

  // Step 7: Analyze - interactive Distribution metric toggle
  await expect(card).toContainText("Quick tour · Step 7 of 10 · ~13s left", {
    timeout: 30_000,
  });
  await expect(card).toContainText("Compare Chance, RTP, and Variance");
  await expect(card).toContainText("Your turn");
  await sandbox
    .locator('[data-tour="analyze-metric-switch"]')
    .getByRole("button", { name: "Variance" })
    .click();
  await expect(card).toContainText("Completed ✓");
  await card.getByRole("button", { name: "Next" }).click();

  // Step 8: Export Readiness
  await expect(card).toContainText("Quick tour · Step 8 of 10 · ~8s left", {
    timeout: 30_000,
  });
  await expect(card).toContainText("Verify every math and replay gate");
  await card.getByRole("button", { name: "Next" }).click();

  // Step 9: Export Round Replay
  await expect(card).toContainText("Quick tour · Step 9 of 10 · ~4s left", {
    timeout: 30_000,
  });
  await expect(card).toContainText("Replay any recorded round step-by-step");
  await sandbox.locator('[data-tour="export-replay-next"]').click();
  await card.getByRole("button", { name: "Next" }).click();

  // Step 10: Analyze Generated Run Statistics
  await expect(card).toContainText("Quick tour · Step 10 of 10 · ~2s left", {
    timeout: 30_000,
  });
  await expect(card).toContainText("Review generated run statistics");
  await card.getByRole("button", { name: "Next" }).click();

  // Wrap-up modal with one-click handoff to Full Tour
  await expect(card).toContainText("Quick tour · Complete");
  await expect(card).toContainText("Quick tour complete");
  await expect(
    card.getByRole("button", { name: "Take Full Interactive Tour (~10m)" }),
  ).toBeVisible();
  await card
    .getByRole("button", { name: "Take Full Interactive Tour (~10m)" })
    .click();

  // Switches cleanly into the Full Tour welcome intro
  await expect(card).toContainText("Welcome to the Studio guided tour");
  await card.getByRole("button", { name: "End tour" }).click();

  await expect(sandbox).toHaveCount(0);
  expect(await readStorageEntries(page)).toEqual(beforeWelcome);
  expect(await readGenerationHistoryIds(page)).toEqual(beforeHistory);
  await assertNoHorizontalOverflow(page, width);
});

test("launches each stage tour from Welcome Feature Showcase and returns to the same slide with zero storage drift", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(90_000);
  const width = isMobile ? 320 : 1280;
  await page.setViewportSize({ width, height: isMobile ? 640 : 840 });
  await signInTourMember(page, isMobile);

  const beforeWelcome = await readStorageEntries(page);
  const stages = [
    { tab: /Reels/i, tourId: "game", expectedHeading: "Game" },
    { tab: /Targets/i, tourId: "targets", expectedHeading: "Targets" },
    { tab: /Genetic/i, tourId: "optimize", expectedHeading: "Optimize" },
    { tab: /Generate/i, tourId: "generate", expectedHeading: "Generate" },
    { tab: /Export/i, tourId: "export", expectedHeading: "Export" },
  ] as const;

  const sandbox = page.locator('[data-tour-sandbox="true"]');
  const card = page.locator('[data-tour-card="active"]');

  for (const stage of stages) {
    const tab = page.getByRole("tab", { name: stage.tab });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");

    const tourBtn = page.getByRole("button", { name: /Tour this stage/i });
    await expect(tourBtn).toHaveAttribute("data-tour-stage", stage.tourId);
    await tourBtn.click();

    await expect(card).toBeVisible({ timeout: 35_000 });
    await expect(card).toContainText(stage.expectedHeading, {
      timeout: 35_000,
    });

    await card.getByRole("button", { name: "End tour" }).click();
    await expect(sandbox).toHaveCount(0);

    // Must return to the exact same showcase slide.
    await expect(page.getByRole("tab", { name: stage.tab })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await readStorageEntries(page)).toEqual(beforeWelcome);
  }
});
