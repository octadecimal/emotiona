import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  closePhonePanelSheet,
  confirmCandidatePayoutWarning,
  expectUndoDisabled,
  isPhoneViewport,
  openStage,
} from "./studio-panels";

async function openOrchardOptimize(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: /Orchard Free Spins/i })
    .first()
    .click();
  await openStage(page, "Optimize");
  await expect(page.locator('[data-tour="optimize-card"]')).toBeVisible();
}

test("verifies Evolution Cockpit live GA + Holdout Verification, Apply + Undo, and viewport ergonomics", async ({
  page,
  isMobile,
}) => {
  if (isMobile) {
    await openOrchardOptimize(page);

    // Idle phone launch bar visible with zero horizontal overflow
    await expect(
      page.locator(".studio-shell-dock [data-tour=optimize-run]"),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);

    // Sheet stays closed passively on mount; opens on explicit Tuning tap
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.locator('[data-tour="optimize-priorities-trigger"]').click();
    const sheet = page.getByRole("dialog", { name: "Optimize tuning" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("radio", { name: /Quick/i }).click();
    await closePhonePanelSheet(page);

    // Run GA evolution and verify idle launch bar hides while active/reported
    await page.locator('[data-tour="optimize-run"]').click();
    await expect(
      page.locator(".studio-shell-dock [data-tour=optimize-run]"),
    ).toHaveCount(0);

    await expect(page.locator(".opt-cmd-phase")).toHaveText(
      /Verified|Best in scope/u,
      { timeout: 60_000 },
    );
    await expect(
      page.locator(".studio-shell-dock [data-tour=optimize-run]"),
    ).toHaveCount(0);

    // Every visible interactive control inside the cockpit meets >= 44px touch target height
    const phoneAudit = await page.evaluate(() => {
      const controls = Array.from(
        document.querySelectorAll(".studio-fit button, .opt-playback input"),
      ).filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      const under44 = controls
        .map((el) => ({
          label: (
            el.textContent?.trim() ||
            el.getAttribute("aria-label") ||
            el.tagName
          ).slice(0, 32),
          height: Math.round(el.getBoundingClientRect().height),
        }))
        .filter((item) => item.height < 44);
      return {
        scrollW: document.documentElement.scrollWidth,
        under44,
      };
    });
    expect(phoneAudit.scrollW).toBeLessThanOrEqual(320);
    expect(phoneAudit.under44).toEqual([]);

    // Tapping Champion A opens InspectorSheet directly to Candidate A, Apply + Undo works
    await page
      .locator(
        '[data-tour="optimize-candidates"] button.studio-fit-row-trigger',
      )
      .first()
      .click();
    const candSheet = page.getByRole("dialog", { name: "Candidate A" });
    await expect(candSheet).toBeVisible();
    await expect(
      candSheet.locator('[data-tour="optimize-apply"]'),
    ).toBeEnabled();
    await candSheet.locator('[data-tour="optimize-apply"]').click();
    await confirmCandidatePayoutWarning(
      page,
      page.getByText(/Draft updated in one undoable revision · canonical/u),
    );
    await closePhonePanelSheet(page);
    await expect(
      page.getByText(/Draft updated in one undoable revision · canonical/u),
    ).toBeVisible();
    await page.getByRole("button", { name: "Undo fit", exact: true }).click();
    await expectUndoDisabled(page);
    await page.getByRole("button", { name: "Apply Champion A" }).click();
    await confirmCandidatePayoutWarning(
      page,
      page.getByRole("button", { name: "Continue to Generate" }),
    );
    return;
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await openOrchardOptimize(page);

  // 1. Idle zero-scroll check + single status region + opt-in chimes off
  const idleLayout = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    scrollH: document.documentElement.scrollHeight,
    statusCount:
      document
        .querySelector('[data-tour="optimize-card"]')
        ?.querySelectorAll('[role="status"]').length ?? 0,
  }));
  expect(idleLayout.scrollW).toBeLessThanOrEqual(1280);
  expect(idleLayout.scrollH).toBeLessThanOrEqual(800);
  expect(idleLayout.statusCount).toBe(1);

  // Verify stable data-tour anchors for Optimize Evolution Cockpit
  for (const anchor of [
    "optimize-card",
    "optimize-scope",
    "optimize-priority",
    "optimize-run",
  ]) {
    await expect(page.locator(`[data-tour="${anchor}"]`)).toBeVisible();
  }

  // Composable scope defaults to Awards + Base Reel Counts + Free Spins Weights on Orchard Free Spins
  const rail = page.getByRole("complementary", { name: "Optimize tuning" });
  await expect(
    rail.getByRole("checkbox", { name: /Paytable awards/u }),
  ).toBeChecked();
  await expect(
    rail.getByRole("checkbox", { name: /Base reel counts/u }),
  ).toBeChecked();
  await expect(
    rail.getByRole("checkbox", { name: /Free Spins weights/u }),
  ).toBeChecked();

  // 2. Run real Rust lines-optimizer-v2 GA (Quick preset for crisp CI runtime)
  await rail.getByRole("radio", { name: /Quick/i }).click();
  const gaRequest = page.waitForRequest(
    (req) =>
      req.method() === "POST" &&
      new URL(req.url()).pathname === "/api/generation/jobs" &&
      (req.postData() ?? "").includes('"driver":"lines-optimizer-v2"'),
  );
  await page.locator('[data-tour="optimize-run"]').click();
  await gaRequest;

  // Wait for independent Holdout Verification completion
  await expect(page.locator(".opt-cmd-phase")).toHaveText(
    /Verified|Best in scope/u,
    { timeout: 60_000 },
  );
  for (const anchor of [
    "optimize-swarm",
    "optimize-ribbon",
    "optimize-genome",
    "optimize-candidates",
  ]) {
    await expect(page.locator(`[data-tour="${anchor}"]`)).toBeVisible();
  }
  // Chime toggle starts off (opt-in)
  await expect(page.getByRole("button", { name: /^Chimes /u })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.getByRole("button", { name: "Jump to end" }).click();

  // Zero-scroll invariant holds after report renders at 1280×800
  const holdout1280 = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    scrollH: document.documentElement.scrollHeight,
  }));
  expect(holdout1280.scrollW).toBeLessThanOrEqual(1280);
  expect(holdout1280.scrollH).toBeLessThanOrEqual(800);

  // 3. Roving tabindex keyboard navigation on Swarm dots & accessible scrubber
  const swarmDots = page.locator('[data-tour="optimize-swarm"] .opt-swarm-dot');
  expect(await swarmDots.count()).toBeGreaterThanOrEqual(2);
  await expect(swarmDots.first()).toHaveAttribute("tabindex", "0");
  await expect(swarmDots.nth(1)).toHaveAttribute("tabindex", "-1");
  await swarmDots.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(swarmDots.nth(1)).toHaveAttribute("tabindex", "0");
  await expect(swarmDots.first()).toHaveAttribute("tabindex", "-1");
  await page.keyboard.press("Home");
  await expect(swarmDots.first()).toHaveAttribute("tabindex", "0");

  const scrubber = page.getByRole("slider", { name: "Scrub generation" });
  await expect(scrubber).toBeVisible();
  await scrubber.fill("0");
  await expect(page.locator(".opt-cmd-cursor")).toContainText("Gen 0");
  await page.getByRole("button", { name: "Jump to end" }).click();

  // 4. Inspect holdout-verified Champion A + check 1280×800 & 1440×900 zero scroll
  await page
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first()
    .click();
  const candRail = page.getByRole("complementary", { name: "Candidate A" });
  await expect(
    candRail.getByRole("heading", { name: "Champion A" }),
  ).toBeVisible();
  await expect(candRail.getByText("✓ Verified")).toBeVisible();
  await expect(candRail.getByText("Verified RTP")).toBeVisible();
  await expect(page.locator('[data-tour="optimize-apply"]')).toBeEnabled();

  const inspect1280 = await page.evaluate(
    () => document.documentElement.scrollHeight,
  );
  expect(inspect1280).toBeLessThanOrEqual(800);

  await page.setViewportSize({ width: 1440, height: 900 });
  const holdout1440 = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    scrollH: document.documentElement.scrollHeight,
  }));
  expect(holdout1440.scrollW).toBeLessThanOrEqual(1440);
  expect(holdout1440.scrollH).toBeLessThanOrEqual(900);

  await expectUndoDisabled(page);
  await expect(
    page.locator(".studio-shell-actions .button-primary"),
  ).toHaveText("Apply Champion A");
  await expect(page.locator(".opt-figures")).toContainText("was ");
  await expect(page.locator(".opt-figures")).toContainText("target ");
  // 5. Apply Champion A & Undo fit round-trip
  await page.locator('[data-tour="optimize-apply"]').click();
  await confirmCandidatePayoutWarning(
    page,
    page.getByText(/Draft updated in one undoable revision · canonical/u),
  );
  await page.getByRole("button", { name: "Undo fit", exact: true }).click();
  await expectUndoDisabled(page);
  await expect(page.locator(".opt-cmd-cursor")).toHaveText("Gen 16 / 16");
  await expect(page.locator(".opt-leader-label")).toHaveText("A");
  await page
    .locator('[data-tour="optimize-candidates"] [data-rank="2"]')
    .click();
  await page.getByRole("button", { name: "Apply Champion B" }).click();
  await confirmCandidatePayoutWarning(
    page,
    page.getByText(/Draft updated in one undoable revision · canonical/u),
  );
  await expect(page.locator(".opt-cmd-phase")).toHaveText("Applied Champion B");
  await page.getByRole("button", { name: "Undo fit" }).click();
  await page
    .locator('[data-tour="optimize-candidates"] [data-rank="1"]')
    .click();
  await page.getByRole("button", { name: "Apply Champion A" }).click();
  await confirmCandidatePayoutWarning(
    page,
    page.getByRole("button", { name: "Continue to Generate" }),
  );

  // 6. Stage-switch non-regression: Optimize compaction does not leak to Game/Targets/Generate
  await page.setViewportSize({ width: 1280, height: 800 });
  const studioShell = page.locator("main.studio-preview.studio-shell");
  await openStage(page, "Game");
  await expect(studioShell).toHaveAttribute("data-stage", "game");
  await openStage(page, "Targets");
  await expect(studioShell).toHaveAttribute("data-stage", "targets");
  await openStage(page, "Generate");
  await expect(studioShell).toHaveAttribute("data-stage", "generate");
  await openStage(page, "Optimize");
  await expect(studioShell).toHaveAttribute("data-stage", "optimize");
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight),
  ).toBeLessThanOrEqual(800);
});

test("supports clean Lattice (BFS) mode coexistence alongside Genetic (GA)", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await openStage(page, "Optimize");

  if (isPhoneViewport(page)) {
    await page.locator('[data-tour="optimize-priorities-trigger"]').click();
  }
  await page.getByRole("radio", { name: "Step search", exact: true }).click();
  await closePhonePanelSheet(page);

  await expect(
    page.getByRole("region", { name: "Optimization summary" }),
  ).toBeVisible();

  await page.locator('[data-tour="optimize-run"]').click();
  await expect(
    page
      .locator(
        '[data-tour="optimize-candidates"] button.studio-fit-row-trigger',
      )
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  for (const name of ["Trial space", "Lattice convergence", "Ranked trials"]) {
    await expect(page.getByRole("region", { name })).toBeVisible();
  }

  // Switch cleanly back to Genetic (GA)
  if (isPhoneViewport(page)) {
    await page.locator('[data-tour="optimize-priorities-trigger"]').click();
  } else {
    await page
      .getByRole("tablist", { name: "Inspector views" })
      .getByRole("tab", { name: "Tuning", exact: true })
      .click();
  }
  await page
    .getByRole("radio", { name: "Evolve (genetic)", exact: true })
    .click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("region", { name: "Optimization summary" }),
  ).toBeVisible();
});

test("supports Until target mode with editable tolerances, Swarm target zone, and Stop & verify", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await openStage(page, "Optimize");

  if (isPhoneViewport(page)) {
    await page.locator('[data-tour="optimize-priorities-trigger"]').click();
  }
  const rail = isPhoneViewport(page)
    ? page.getByRole("dialog", { name: "Optimize tuning" })
    : page.getByRole("complementary", { name: "Optimize tuning" });
  await rail.getByRole("radio", { name: /Until target/u }).click();

  const rtpTol = rail.getByLabel("RTP tolerance in percentage points");
  const hitTol = rail.getByLabel("Hit rate tolerance in percentage points");
  await expect(rtpTol).toHaveValue("0.2");
  await expect(hitTol).toHaveValue("0.5");
  if (isPhoneViewport(page)) {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const toggles = rail.locator(".opt-threshold-toggle");
      await expect(toggles).toHaveCount(2);
      for (const toggle of await toggles.all()) {
        const box = await toggle.boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(44);
        expect(box?.width).toBeGreaterThanOrEqual(44);
      }
    }
  }

  await closePhonePanelSheet(page);
  await page.locator('[data-tour="optimize-run"]').click();
  await expect(page.locator(".opt-target-zone")).toBeVisible();

  if (!isPhoneViewport(page)) {
    await page.setViewportSize({ width: 1280, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBeLessThanOrEqual(800);
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBeLessThanOrEqual(900);
  }
});
