import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  closePhonePanelSheet,
  isPhoneViewport,
  openStage,
  openUtilityPanel,
} from "./studio-panels";
import { setMaximumReturnPolicy } from "./targets-controls";

async function openOptimizeTuning(page: Page) {
  const genetic = page.getByRole("button", {
    name: "Genetic (GA)",
    exact: true,
  });
  if (await genetic.isVisible()) return;
  const editTuning = page.getByRole("button", {
    name: "Edit search tuning",
    exact: true,
  });
  if (await editTuning.isVisible()) {
    await editTuning.click();
    return;
  }
  const tuningTab = page
    .getByRole("group", { name: "Inspector views" })
    .getByRole("button", { name: "Tuning", exact: true });
  if (await tuningTab.isVisible()) {
    await tuningTab.click();
    return;
  }
  await closePhonePanelSheet(page);
  await page.locator('[data-tour="optimize-priorities-trigger"]').click();
}

test("optimizes Free Spins under Pool exclusion via inspector shortcut, verifies holdout, and applies + undoes", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();

  // Enable Free Spins and set Maximum Return Policy to Pool exclusion.
  await page.getByRole("button", { name: "Features", exact: true }).click();
  await page.getByRole("button", { name: "Enable Free Spins" }).click();
  await openStage(page, "Targets");
  await setMaximumReturnPolicy(page, "pool-exclusion");

  // Contextual Paytable inspector Fit button is unblocked on Free Spins + Pool exclusion.
  await openStage(page, "Game");
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  const paytableInspector = await openUtilityPanel(page, "Inspector");
  const fitRowBtn = paytableInspector.getByRole("button", {
    name: "Fit this paytable row",
    exact: true,
  });
  await expect(fitRowBtn).toBeEnabled();
  await fitRowBtn.click();

  // Optimize opens in Genetic mode with Pool exclusion policy pill visible.
  await expect(
    page
      .locator('[data-tour="optimize-card"]')
      .getByText("Pool exclusion", { exact: true }),
  ).toBeVisible();

  await openOptimizeTuning(page);
  const fsRulesBox = page.getByRole("checkbox", { name: /Free Spins rules/u });
  await expect(fsRulesBox).toBeVisible();
  await expect(fsRulesBox).not.toBeChecked();
  await fsRulesBox.check();

  // Use Quick preset for fast real-API run.
  await page.getByRole("button", { name: /Quick/u }).click();
  await closePhonePanelSheet(page);

  // Run live lines-optimizer-v2 job and wait for Holdout-verified Champion A.
  await page.locator('[data-tour="optimize-run"]').click();
  const champA = page
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first();
  await expect(champA).toBeVisible({ timeout: 60_000 });
  await expect(
    page.locator('[data-tour="optimize-card"]').getByText(/Holdout verified/u),
  ).toBeVisible({ timeout: 60_000 });

  await champA.click();
  const changes = page.getByRole("region", {
    name: "Candidate changes",
    exact: true,
  });
  await expect(changes).toBeVisible();
  await expect(page.locator('[data-tour="optimize-apply"]')).toBeEnabled({
    timeout: 20_000,
  });
  await page.locator('[data-tour="optimize-apply"]').click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByText(/Draft updated in one undoable revision/u),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo fit", exact: true }).click();
  await expect(
    page.getByText(/Draft updated in one undoable revision/u),
  ).toHaveCount(0);
});

test("co-evolves Ways Win Rules and Grid Effects refill + Collect coin weights cleanly", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();

  // Configure Ways win rule.
  await page.getByRole("button", { name: "Win rules", exact: true }).click();
  await page.getByText("Configure win rules", { exact: true }).click();
  await page.getByRole("button", { name: "Enable custom layout" }).click();
  await page.getByText("rule-1 · Line", { exact: true }).click();
  await page.getByLabel("Match type").selectOption("ways");
  await page.getByRole("button", { name: "Apply win rules" }).click();

  // Enable Grid Effects and add a Collect coin action.
  await page.getByRole("button", { name: "Features", exact: true }).click();
  await page.getByRole("button", { name: "Enable Grid Effects" }).click();
  await page.getByRole("button", { name: "Rules", exact: true }).click();
  await page.getByRole("button", { name: "Add action", exact: true }).click();
  const second = page.getByRole("group", { name: "2. Mystery replacement" });
  await second
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("collect");
  await second
    .getByRole("combobox", { name: "Select cells", exact: true })
    .selectOption("symbol");
  await second
    .getByRole("combobox", { name: "Matching symbol", exact: true })
    .selectOption("cherry");
  await second.getByRole("button", { name: "Apply action" }).click();
  await expect(
    page.getByRole("group", { name: "2. Collect weighted coins" }),
  ).toBeVisible();

  await openStage(page, "Optimize");
  await openOptimizeTuning(page);
  await expect(
    page.getByRole("checkbox", { name: /Win rule awards/u }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /Grid refill weights/u }),
  ).toBeChecked();
  const coinBox = page.getByRole("checkbox", { name: /Collect coin weights/u });
  await expect(coinBox).toBeVisible();
  await coinBox.check();

  await page.getByRole("button", { name: /Quick/u }).click();
  await closePhonePanelSheet(page);
  await page.locator('[data-tour="optimize-run"]').click();

  const champA = page
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first();
  await expect(champA).toBeVisible({ timeout: 60_000 });
  await champA.click();
  await expect(page.locator('[data-tour="optimize-apply"]')).toBeEnabled({
    timeout: 20_000,
  });
  await page.locator('[data-tour="optimize-apply"]').click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByText(/Draft updated in one undoable revision/u),
  ).toBeVisible();
});

test("preserves zero-scroll desktop height budgets and 44px phone touch targets in the Evolution Cockpit", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await openStage(page, "Optimize");
  await expect(page.locator('[data-tour="optimize-card"]')).toBeVisible();

  if (isPhoneViewport(page)) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const metrics = await page.evaluate(() => {
      const overflowX = document.documentElement.scrollWidth > innerWidth;
      const runBtn = document.querySelector<HTMLElement>(
        ".opt-phone-launch button.studio-preview-primary",
      );
      const tuningBtn = document.querySelector<HTMLElement>(
        ".opt-phone-launch button.studio-preview-outline",
      );
      return {
        overflowX,
        runHeight: runBtn?.getBoundingClientRect().height ?? 0,
        tuningHeight: tuningBtn?.getBoundingClientRect().height ?? 0,
      };
    });
    expect(metrics.overflowX).toBe(false);
    expect(metrics.runHeight).toBeGreaterThanOrEqual(44);
    expect(metrics.tuningHeight).toBeGreaterThanOrEqual(44);

    // M4: Verify Tuning gene checkbox labels themselves meet the 44px touch target on 390px phone.
    await page
      .locator(".opt-phone-launch button.studio-preview-outline")
      .click();
    const labelHeights = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>(".opt-check-item label"),
      ).map((el) => el.getBoundingClientRect().height),
    );
    expect(labelHeights.length).toBeGreaterThan(0);
    for (const h of labelHeights) {
      expect(h).toBeGreaterThanOrEqual(44);
    }
    await closePhonePanelSheet(page);
  } else {
    for (const [width, height] of [
      [1280, 800],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(100);
      const layout = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth);
      expect(layout.scrollHeight).toBeLessThanOrEqual(layout.innerHeight);
    }
  }
});

test("co-evolves Hold & Spin and overridden Free Spins per-mode genes, shows per-mode diffs, and keeps viewport budgets", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();

  // Enable Hold & Spin alongside Free Spins, and override Free Spins Paytable (leaving FS Reels inherited).
  await page.getByRole("button", { name: "Features", exact: true }).click();
  await page.getByRole("button", { name: "Enable Hold & Spin" }).click();
  await page.getByRole("button", { name: "Enable Free Spins" }).click();
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Game mode" })
    .selectOption("free-spins");
  await page
    .getByRole("region", { name: "Free Spins inheritance" })
    .getByRole("button", { name: "Override", exact: true })
    .click();

  await openStage(page, "Optimize");
  await expect(page.locator('[data-tour="optimize-card"]')).toBeVisible();
  await openOptimizeTuning(page);

  // Conditional per-mode toggles appear for overridden FS Paytable + Hold & Spin coins/rules,
  // while inherited FS Reel counts remain hidden.
  const fsPayBox = page.getByRole("checkbox", { name: /FS paytable awards/u });
  await expect(fsPayBox).toBeVisible();
  await expect(fsPayBox).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /FS reel counts/u }),
  ).toHaveCount(0);

  const hsCoinBox = page.getByRole("checkbox", {
    name: /Hold & Spin coin weights/u,
  });
  await expect(hsCoinBox).toBeVisible();
  await expect(hsCoinBox).toBeChecked();

  const hsRulesBox = page.getByRole("checkbox", {
    name: /Hold & Spin rules/u,
  });
  await expect(hsRulesBox).toBeVisible();
  await expect(hsRulesBox).not.toBeChecked();
  await hsRulesBox.check();

  // Verify responsive invariants with per-mode gene groups active.
  if (isPhoneViewport(page)) {
    const labelHeights = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          ".opt-mode-gene-group .opt-check-item label",
        ),
      ).map((el) => el.getBoundingClientRect().height),
    );
    expect(labelHeights.length).toBeGreaterThanOrEqual(3);
    for (const h of labelHeights) {
      expect(h).toBeGreaterThanOrEqual(44);
    }
  } else {
    for (const [width, height] of [
      [1280, 800],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(100);
      const layout = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth);
      expect(layout.scrollHeight).toBeLessThanOrEqual(layout.innerHeight);
    }
  }

  // Uncheck base-mode genes so Champion A is guaranteed to evolve per-mode genes
  // and render per-mode before → after diffs in Candidate changes.
  const basePayBox = page.getByRole("checkbox", { name: /^Paytable awards/u });
  if (await basePayBox.isChecked()) {
    await basePayBox.uncheck();
  }
  const baseReelsBox = page.getByRole("checkbox", {
    name: /^Base reel counts/u,
  });
  if (await baseReelsBox.isChecked()) {
    await baseReelsBox.uncheck();
  }

  // Run live Quick GA job optimizing per-mode genes, verify Holdout Champion A, inspect per-mode diffs & apply.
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
  const changes = page.getByRole("region", {
    name: "Candidate changes",
    exact: true,
  });
  await expect(changes).toBeVisible();
  await expect(
    changes
      .locator(".opt-diff-row")
      .filter({ hasText: /Free Spins|Hold & Spin|H&S|FS/u })
      .filter({ hasText: /→/u })
      .first(),
  ).toBeVisible();
  await expect(page.locator('[data-tour="optimize-apply"]')).toBeEnabled({
    timeout: 20_000,
  });
  await page.locator('[data-tour="optimize-apply"]').click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByText(/Draft updated in one undoable revision/u),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo fit", exact: true }).click();
  await expect(
    page.getByText(/Draft updated in one undoable revision/u),
  ).toHaveCount(0);
});
